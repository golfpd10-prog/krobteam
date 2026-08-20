import { db } from "@/lib/db";

// Agenda CMO auto-publish worker -- Round 2 (2026-08-22, corrective audit
// applied same day). Claim mechanism only. No post_groups/publishing_jobs
// creation, no provider calls, no aggregate-status computation -- those
// are later rounds. Business logic lives here, separate from the route
// handler, specifically so it's testable without going through HTTP.

export type AutoPublishMode = "disabled" | "dry_run" | "live";

const VALID_MODES: ReadonlySet<string> = new Set(["disabled", "dry_run", "live"]);

// Safe bounds on how much work one invocation does -- "กำหนด batch
// boundary ให้ Worker ไม่รันไม่สิ้นสุด". DEFAULT is what a plain poll tick
// uses; MAX is a hard ceiling regardless of what's requested.
export const DEFAULT_BATCH_SIZE = 20;
export const MAX_BATCH_SIZE = 100;

// Stale-claim recovery threshold -- matches the plan's own §9 monitoring
// recommendation (10 minutes) and the Owner's confirmed decision 9. Only
// ever reclaims rows stuck at 'claimed' -- 'publishing' isn't reachable by
// any code yet, so there is nothing here that could recover a job that
// might genuinely be mid-flight with a real provider.
export const STALE_CLAIM_THRESHOLD_MS = 10 * 60 * 1000;

// Corrective audit item 3 (2026-08-22): a schedule more than this many
// milliseconds overdue is blocked instead of claimed, ever. Boundary is
// deliberately EXCLUSIVE on the "overdue" side and INCLUSIVE on the
// "still eligible" side: a row overdue by EXACTLY 15:00 is treated as
// NOT YET exceeded (still claimable this instant, not blocked) -- the
// eligibility window's own lower bound (`scheduled_at >= NOW() -
// threshold`) and the block sweep's condition (`scheduled_at < NOW() -
// threshold`) are complementary by construction, so there is no gap or
// overlap between "claimable" and "blocked" at the exact boundary.
export const OVERDUE_THRESHOLD_MS = 15 * 60 * 1000;

function clampBatchSize(requested: number | undefined): number {
  if (
    typeof requested !== "number" ||
    !Number.isInteger(requested) ||
    requested <= 0
  ) {
    return DEFAULT_BATCH_SIZE;
  }
  return Math.min(requested, MAX_BATCH_SIZE);
}

// Fail-closed by design: anything other than exactly one of the three
// known strings -- a missing row, a NULL, or an unexpected value -- is
// treated as 'disabled'. Never throws for a malformed value; only a
// genuine DB error propagates.
export function parseAutoPublishMode(raw: string | null | undefined): AutoPublishMode {
  if (typeof raw === "string" && VALID_MODES.has(raw)) {
    return raw as AutoPublishMode;
  }
  return "disabled";
}

export async function readAutoPublishMode(): Promise<AutoPublishMode> {
  const result = await db.query<{ value: string }>(
    `SELECT value FROM system_settings WHERE key = 'auto_publish_mode';`,
  );
  return parseAutoPublishMode(result.rows[0]?.value);
}

// Corrective audit item 2 (2026-08-22): a schedule may never be claimed
// unless it carries explicit auto-publish consent. The only field that
// exists for this today is studio_scheduled_posts.legacy_reconfirmed_at
// (added in Round 1 for the launch-time re-confirmation sweep, decision
// 11). Deliberately NOT assuming a schedule created after this migration
// has implicit consent -- per the explicit instruction, a NEW schedule
// gets NO special-case exemption; the gate is `legacy_reconfirmed_at IS
// NOT NULL`, full stop, for every row regardless of when it was created.
// In practice this means NO schedule can be claimed until something
// explicitly sets this column -- there is no such UI yet (that's Round
// 4's job: a real consent screen, for both new and legacy schedules,
// which may also rename this column -- see the Round 2 corrective-audit
// report for the naming concern raised about reusing a "legacy_"-prefixed
// column as the general consent gate for brand-new schedules too).
//
// Shared VERBATIM between the real claim query and dry_run's read-only
// preview (corrective audit item 1: "ใช้ eligibility query เดียวกับ Live")
// so the two can never drift apart. $1 = overdue threshold in
// milliseconds, $2 = batch size.
const ELIGIBILITY_WHERE_SQL = `
  status = 'scheduled'
  AND scheduled_at <= NOW()
  AND scheduled_at >= NOW() - ($1 || ' milliseconds')::interval
  AND legacy_reconfirmed_at IS NOT NULL
`;
const ELIGIBILITY_ORDER_LIMIT_SQL = `ORDER BY scheduled_at ASC LIMIT $2`;

export type EligibleSchedule = {
  id: number;
  tenantId: number;
};

// The claim itself: one transaction, one checked-out client, no external
// call inside it. SELECT ... FOR UPDATE SKIP LOCKED first (concurrent
// workers never double-pick the same rows), THEN an UPDATE scoped to
// exactly those locked ids with a WHERE status='scheduled' re-check
// (defense in depth), THEN one 'claimed' audit-log INSERT per row, using
// the SAME tenant_id the SELECT/UPDATE just read/wrote.
async function claimDueSchedules(params: {
  mode: AutoPublishMode;
  batchSize: number;
  overdueThresholdMs: number;
  workerId: string;
}): Promise<EligibleSchedule[]> {
  const client = await db.connect();

  try {
    await client.query("BEGIN");
    await client.query(`SET LOCAL statement_timeout = '10s';`);

    const dueRows = await client.query<{ id: string; tenant_id: string }>(
      `
        SELECT id, tenant_id
        FROM studio_scheduled_posts
        WHERE ${ELIGIBILITY_WHERE_SQL}
        ${ELIGIBILITY_ORDER_LIMIT_SQL}
        FOR UPDATE SKIP LOCKED;
      `,
      [params.overdueThresholdMs, params.batchSize],
    );

    if (dueRows.rows.length === 0) {
      await client.query("COMMIT");
      return [];
    }

    const ids = dueRows.rows.map((row) => row.id);

    const claimedRows = await client.query<{ id: string; tenant_id: string }>(
      `
        UPDATE studio_scheduled_posts
        SET status = 'claimed', claimed_at = NOW(), claimed_by = $1,
            attempt_count = attempt_count + 1
        WHERE id = ANY($2::bigint[]) AND status = 'scheduled'
        RETURNING id, tenant_id;
      `,
      [params.workerId, ids],
    );

    for (const row of claimedRows.rows) {
      await client.query(
        `
          INSERT INTO scheduled_post_events (scheduled_post_id, tenant_id, event_type, detail)
          VALUES ($1, $2, 'claimed', $3::jsonb);
        `,
        [
          row.id,
          row.tenant_id,
          JSON.stringify({ mode: params.mode, workerId: params.workerId }),
        ],
      );
    }

    await client.query("COMMIT");

    return claimedRows.rows.map((row) => ({
      id: Number(row.id),
      tenantId: Number(row.tenant_id),
    }));
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export type BlockedSchedule = {
  id: number;
  tenantId: number;
};

// Corrective audit item 3: a schedule more than OVERDUE_THRESHOLD_MS
// overdue is blocked -- atomically, before the normal claim step ever
// runs -- instead of ever being claimed or posted late. Only ever
// touches status='scheduled' rows, so a row already 'blocked' from a
// previous run's sweep is simply excluded from this UPDATE's WHERE
// clause on every subsequent run: no duplicate 'blocked' events, no
// re-processing. Never touches 'claimed' rows either, so this can never
// interact with (or be confused with) stale-claim recovery -- the two
// sweeps operate on disjoint status values by construction.
async function blockOverdueSchedules(params: {
  overdueThresholdMs: number;
}): Promise<BlockedSchedule[]> {
  const client = await db.connect();

  try {
    await client.query("BEGIN");
    await client.query(`SET LOCAL statement_timeout = '10s';`);

    const blockedRows = await client.query<{
      id: string;
      tenant_id: string;
      scheduled_at: string;
    }>(
      `
        UPDATE studio_scheduled_posts
        SET status = 'blocked', error_message = 'overdue_threshold_exceeded'
        WHERE status = 'scheduled'
          AND scheduled_at < NOW() - ($1 || ' milliseconds')::interval
        RETURNING id, tenant_id, scheduled_at;
      `,
      [params.overdueThresholdMs],
    );

    for (const row of blockedRows.rows) {
      await client.query(
        `
          INSERT INTO scheduled_post_events (scheduled_post_id, tenant_id, event_type, detail)
          VALUES ($1, $2, 'blocked', $3::jsonb);
        `,
        [
          row.id,
          row.tenant_id,
          JSON.stringify({
            reason: "overdue_threshold_exceeded",
            scheduledAt: row.scheduled_at,
            thresholdMs: params.overdueThresholdMs,
          }),
        ],
      );
    }

    await client.query("COMMIT");

    return blockedRows.rows.map((row) => ({
      id: Number(row.id),
      tenantId: Number(row.tenant_id),
    }));
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export type RecoveredSchedule = {
  id: number;
  tenantId: number;
};

// Stale-claim recovery: a row stuck at 'claimed' for longer than the
// threshold is presumed abandoned and put back into the claimable pool.
// SELECT ... FOR UPDATE SKIP LOCKED first -- this both provides the same
// multi-worker safety as the claim step AND captures the row's PRE-
// recovery claimed_by/claimed_at (an UPDATE...RETURNING only ever
// returns POST-update values, so there is no other way to record what
// the stale claim actually was in the audit event). Corrective audit
// item 4: the audit event_type is 'claim_recovered' (a new, additive
// migration value), never 'retried_auto' -- nothing has been retried at
// this point, only the claim itself is being released.
async function recoverStaleClaims(params: {
  staleThresholdMs: number;
  workerId: string;
}): Promise<RecoveredSchedule[]> {
  const client = await db.connect();

  try {
    await client.query("BEGIN");
    await client.query(`SET LOCAL statement_timeout = '10s';`);

    const staleRows = await client.query<{
      id: string;
      tenant_id: string;
      claimed_by: string | null;
      claimed_at: string | null;
    }>(
      `
        SELECT id, tenant_id, claimed_by, claimed_at
        FROM studio_scheduled_posts
        WHERE status = 'claimed'
          AND claimed_at IS NOT NULL
          AND claimed_at < NOW() - ($1 || ' milliseconds')::interval
        ORDER BY claimed_at ASC
        FOR UPDATE SKIP LOCKED;
      `,
      [params.staleThresholdMs],
    );

    if (staleRows.rows.length === 0) {
      await client.query("COMMIT");
      return [];
    }

    const ids = staleRows.rows.map((row) => row.id);
    const recoveredAt = new Date().toISOString();

    const recoveredRows = await client.query<{ id: string; tenant_id: string }>(
      `
        UPDATE studio_scheduled_posts
        SET status = 'scheduled', claimed_at = NULL, claimed_by = NULL
        WHERE id = ANY($1::bigint[]) AND status = 'claimed'
        RETURNING id, tenant_id;
      `,
      [ids],
    );

    const staleById = new Map(staleRows.rows.map((row) => [row.id, row]));

    for (const row of recoveredRows.rows) {
      const stale = staleById.get(row.id);
      // Detail is deliberately limited to non-secret, non-content
      // fields: previous worker id (a diagnostic string, never a
      // token), previous claimed_at, the recovery timestamp, the
      // reason, and the threshold used -- never caption, media_url, or
      // any token/credential (none of which this query even selects).
      await client.query(
        `
          INSERT INTO scheduled_post_events (scheduled_post_id, tenant_id, event_type, detail)
          VALUES ($1, $2, 'claim_recovered', $3::jsonb);
        `,
        [
          row.id,
          row.tenant_id,
          JSON.stringify({
            previousWorkerId: stale?.claimed_by ?? null,
            previousClaimedAt: stale?.claimed_at ?? null,
            recoveredAt,
            reason: "stale_claim_recovery",
            thresholdMs: params.staleThresholdMs,
          }),
        ],
      );
    }

    await client.query("COMMIT");

    return recoveredRows.rows.map((row) => ({
      id: Number(row.id),
      tenantId: Number(row.tenant_id),
    }));
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export type DryRunPreview = {
  wouldClaim: EligibleSchedule[];
  wouldBlockOverdue: EligibleSchedule[];
};

// Corrective audit item 1: dry_run is now fully read-only with respect
// to studio_scheduled_posts -- no status change, no claimed_at/claimed_by,
// no attempt_count increment, no post_group/publishing_job, no provider
// call. It uses the EXACT SAME eligibility predicate as the real claim
// (ELIGIBILITY_WHERE_SQL, verbatim) to report what a live run would
// claim, and the same overdue predicate blockOverdueSchedules uses to
// report what would be blocked -- but only ever SELECTs, never UPDATEs,
// so nothing about the schedule's own row is ever touched. Deliberately
// does NOT preview stale-claim recovery (item 5: dry_run must not call
// the mutating recovery function at all; a read-only recovery preview
// was considered and left out of this round's scope rather than added
// speculatively).
//
// Audit trail: one 'dry_run_evaluated' event per row considered, tagged
// with which outcome it would have had -- these INSERTs are the only
// writes dry_run performs, and they never touch studio_scheduled_posts
// itself (an audit-log row is not "workflow state" in the sense item 1
// means it).
async function evaluateDryRun(params: {
  batchSize: number;
  overdueThresholdMs: number;
  workerId: string;
}): Promise<DryRunPreview> {
  const eligible = await db.query<{ id: string; tenant_id: string }>(
    `
      SELECT id, tenant_id
      FROM studio_scheduled_posts
      WHERE ${ELIGIBILITY_WHERE_SQL}
      ${ELIGIBILITY_ORDER_LIMIT_SQL};
    `,
    [params.overdueThresholdMs, params.batchSize],
  );

  const overdue = await db.query<{ id: string; tenant_id: string }>(
    `
      SELECT id, tenant_id
      FROM studio_scheduled_posts
      WHERE status = 'scheduled'
        AND scheduled_at < NOW() - ($1 || ' milliseconds')::interval
      ORDER BY scheduled_at ASC
      LIMIT $2;
    `,
    [params.overdueThresholdMs, params.batchSize],
  );

  for (const row of eligible.rows) {
    await db.query(
      `INSERT INTO scheduled_post_events (scheduled_post_id, tenant_id, event_type, detail) VALUES ($1, $2, 'dry_run_evaluated', $3::jsonb);`,
      [row.id, row.tenant_id, JSON.stringify({ wouldClaim: true, workerId: params.workerId })],
    );
  }
  for (const row of overdue.rows) {
    await db.query(
      `INSERT INTO scheduled_post_events (scheduled_post_id, tenant_id, event_type, detail) VALUES ($1, $2, 'dry_run_evaluated', $3::jsonb);`,
      [row.id, row.tenant_id, JSON.stringify({ wouldBlockOverdue: true, workerId: params.workerId })],
    );
  }

  return {
    wouldClaim: eligible.rows.map((row) => ({ id: Number(row.id), tenantId: Number(row.tenant_id) })),
    wouldBlockOverdue: overdue.rows.map((row) => ({ id: Number(row.id), tenantId: Number(row.tenant_id) })),
  };
}

export type WorkerRunResult = {
  mode: AutoPublishMode;
  blocked: BlockedSchedule[];
  recovered: RecoveredSchedule[];
  claimed: EligibleSchedule[];
  wouldClaim: EligibleSchedule[];
  wouldBlockOverdue: EligibleSchedule[];
  // Human-readable summary, safe to return verbatim in an HTTP response
  // (never includes caption/media/token content).
  message: string;
};

// Top-level entry point. Mode dispatch (corrective audit, 2026-08-22):
// - 'disabled': nothing runs at all -- no overdue sweep, no recovery, no
//   claim, no status change of any kind.
// - 'dry_run': READ-ONLY. Runs evaluateDryRun() only -- reports what
//   would be claimed and what would be blocked as overdue, writes only
//   'dry_run_evaluated' audit events, never touches
//   studio_scheduled_posts's own columns, never calls recovery.
// - 'live': the only mode that mutates anything. Runs, in order:
//   (1) blockOverdueSchedules -- so an overdue row is never claimed:,
//   (2) recoverStaleClaims -- so an abandoned claim rejoins the pool,
//   (3) claimDueSchedules -- the real claim, gated by the consent
//   column (legacy_reconfirmed_at IS NOT NULL) and the same 15-minute
//   window blockOverdueSchedules enforces. No provider call exists
//   anywhere in this file -- Round 2's scope ends at claim.
export async function runAutoPublishWorker(params: {
  batchSize?: number;
  workerId: string;
}): Promise<WorkerRunResult> {
  const mode = await readAutoPublishMode();
  const batchSize = clampBatchSize(params.batchSize);

  if (mode === "disabled") {
    return {
      mode,
      blocked: [],
      recovered: [],
      claimed: [],
      wouldClaim: [],
      wouldBlockOverdue: [],
      message: "Auto-publish worker is disabled (auto_publish_mode = 'disabled'). Nothing was read, claimed, or modified.",
    };
  }

  if (mode === "dry_run") {
    const preview = await evaluateDryRun({
      batchSize,
      overdueThresholdMs: OVERDUE_THRESHOLD_MS,
      workerId: params.workerId,
    });

    return {
      mode,
      blocked: [],
      recovered: [],
      claimed: [],
      wouldClaim: preview.wouldClaim,
      wouldBlockOverdue: preview.wouldBlockOverdue,
      message: `Dry run: would claim ${preview.wouldClaim.length} schedule(s), would block ${preview.wouldBlockOverdue.length} as overdue. No schedule was modified, no provider was called.`,
    };
  }

  // mode === "live"
  const blocked = await blockOverdueSchedules({
    overdueThresholdMs: OVERDUE_THRESHOLD_MS,
  });

  const recovered = await recoverStaleClaims({
    staleThresholdMs: STALE_CLAIM_THRESHOLD_MS,
    workerId: params.workerId,
  });

  const claimed = await claimDueSchedules({
    mode,
    batchSize,
    overdueThresholdMs: OVERDUE_THRESHOLD_MS,
    workerId: params.workerId,
  });

  return {
    mode,
    blocked,
    recovered,
    claimed,
    wouldClaim: [],
    wouldBlockOverdue: [],
    message: `Blocked ${blocked.length} overdue schedule(s), recovered ${recovered.length} stale claim(s), claimed ${claimed.length} schedule(s). No provider calls were made (Round 2 scope ends at claim).`,
  };
}

// Exported for tests only.
export const __testing = {
  claimDueSchedules,
  blockOverdueSchedules,
  recoverStaleClaims,
  evaluateDryRun,
  clampBatchSize,
};
