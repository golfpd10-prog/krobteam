import { db } from "@/lib/db";

// Agenda CMO auto-publish worker -- Round 2 (2026-08-22): the claim
// mechanism only. No post_groups/publishing_jobs creation, no provider
// calls, no aggregate-status computation -- those are later rounds, per
// the plan (docs/architecture/agenda-cmo-auto-publish-worker-plan.md)
// and the Owner's own Round 2 scope. Business logic lives here, separate
// from the route handler, specifically so it's unit/integration-testable
// without going through HTTP.

export type AutoPublishMode = "disabled" | "dry_run" | "live";

const VALID_MODES: ReadonlySet<string> = new Set(["disabled", "dry_run", "live"]);

// Safe bounds on how much work one invocation does -- "กำหนด batch
// boundary ให้ Worker ไม่รันไม่สิ้นสุด". DEFAULT is what a plain poll tick
// uses; MAX is a hard ceiling regardless of what's requested, so even a
// caller bug (or a future misconfigured cron interval) can't ask this to
// process an unbounded number of rows in one HTTP request.
export const DEFAULT_BATCH_SIZE = 20;
export const MAX_BATCH_SIZE = 100;

// Stale-claim recovery threshold -- matches the plan's own §9 monitoring
// recommendation (10 minutes) and the Owner's confirmed decision 9. Only
// ever reclaims rows stuck at 'claimed' -- 'publishing' isn't reachable by
// any code yet (Round 2 has no post_group/provider step), so there is
// nothing here that could recover a job that might genuinely be mid-flight
// with a real provider, per the explicit "ห้าม recovery งานที่อาจกำลังโพสต์กับ
// Provider จริง" instruction. When a later round introduces 'publishing',
// recovering THAT status will need the ambiguous-outcome handling from the
// plan's §6, not this simple time-based sweep.
export const STALE_CLAIM_THRESHOLD_MS = 10 * 60 * 1000;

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
// known strings -- a missing row, a NULL, an unexpected value that
// somehow got in before the Round 1 corrective-audit CHECK constraint
// existed, or a future value this code doesn't know about yet -- is
// treated as 'disabled'. This function never throws for a malformed
// value; only a genuine DB error propagates.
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

export type ClaimedSchedule = {
  id: number;
  tenantId: number;
  claimedAt: string;
  attemptCount: number;
};

// The claim itself: one transaction, one checked-out client, no external
// call inside it (there is none in Round 2 anyway). SELECT ... FOR UPDATE
// SKIP LOCKED first (so concurrent workers never block on or double-pick
// the same rows), THEN an UPDATE scoped to exactly those already-locked
// ids with a WHERE status='scheduled' re-check (defense in depth -- the
// row lock already prevents a real race, this just makes the invariant
// explicit rather than implicit), THEN one audit-log INSERT per claimed
// row, using the SAME tenant_id the SELECT/UPDATE just read/wrote -- an
// event's tenant_id is never sourced from anywhere else, so it can never
// drift from its schedule's actual tenant (the Round 1 corrective-audit
// composite FK is the DB-level backstop for this, this is the
// application-level discipline that makes the backstop unnecessary in
// the first place).
async function claimDueSchedules(params: {
  mode: AutoPublishMode;
  batchSize: number;
  workerId: string;
}): Promise<ClaimedSchedule[]> {
  const client = await db.connect();

  try {
    await client.query("BEGIN");
    // Bounds how long this one transaction is allowed to hold its locks
    // -- "กำหนด timeout/batch boundary ให้ Worker ไม่รันไม่สิ้นสุด". Scoped to
    // this transaction only (SET LOCAL), never leaks to other queries on
    // the same pooled connection after COMMIT/ROLLBACK.
    await client.query(`SET LOCAL statement_timeout = '10s';`);

    const dueRows = await client.query<{ id: string; tenant_id: string }>(
      `
        SELECT id, tenant_id
        FROM studio_scheduled_posts
        WHERE status = 'scheduled' AND scheduled_at <= NOW()
        ORDER BY scheduled_at ASC
        LIMIT $1
        FOR UPDATE SKIP LOCKED;
      `,
      [params.batchSize],
    );

    if (dueRows.rows.length === 0) {
      await client.query("COMMIT");
      return [];
    }

    const ids = dueRows.rows.map((row) => row.id);

    const claimedRows = await client.query<{
      id: string;
      tenant_id: string;
      claimed_at: string;
      attempt_count: number;
    }>(
      `
        UPDATE studio_scheduled_posts
        SET status = 'claimed', claimed_at = NOW(), claimed_by = $1,
            attempt_count = attempt_count + 1
        WHERE id = ANY($2::bigint[]) AND status = 'scheduled'
        RETURNING id, tenant_id, claimed_at, attempt_count;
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
      claimedAt: row.claimed_at,
      attemptCount: row.attempt_count,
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
// threshold is presumed abandoned (the worker that claimed it crashed,
// or was killed, before doing anything else with it) and is put back
// into the claimable pool. Same transaction-wrapped, atomic-per-row
// pattern as the claim itself; the WHERE clause (status='claimed' AND
// claimed_at < cutoff) is what makes this safe under concurrent
// recovery sweeps -- only one sweep's UPDATE can actually match a given
// row, the same row-lock-serializes-concurrent-UPDATEs guarantee used
// throughout this session's other atomic-claim code.
async function recoverStaleClaims(params: {
  staleThresholdMs: number;
  workerId: string;
}): Promise<RecoveredSchedule[]> {
  const client = await db.connect();

  try {
    await client.query("BEGIN");
    await client.query(`SET LOCAL statement_timeout = '10s';`);

    const recoveredRows = await client.query<{ id: string; tenant_id: string }>(
      `
        UPDATE studio_scheduled_posts
        SET status = 'scheduled', claimed_at = NULL, claimed_by = NULL
        WHERE status = 'claimed'
          AND claimed_at IS NOT NULL
          AND claimed_at < NOW() - ($1 || ' milliseconds')::interval
        RETURNING id, tenant_id;
      `,
      [params.staleThresholdMs],
    );

    for (const row of recoveredRows.rows) {
      // Reuses 'retried_auto' rather than adding a tenth event_type --
      // recovering a stale claim so it can be claimed again IS an
      // automatic retry of the claim step itself, and the confirmed
      // event_type set (§9/§12 of the plan) has no dedicated
      // "stale_claim_recovered" value. detail.reason disambiguates it
      // from a channel-level auto-retry (a later round's concern).
      await client.query(
        `
          INSERT INTO scheduled_post_events (scheduled_post_id, tenant_id, event_type, detail)
          VALUES ($1, $2, 'retried_auto', $3::jsonb);
        `,
        [
          row.id,
          row.tenant_id,
          JSON.stringify({
            reason: "stale_claim_recovery",
            workerId: params.workerId,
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

export type WorkerRunResult = {
  mode: AutoPublishMode;
  recovered: RecoveredSchedule[];
  claimed: ClaimedSchedule[];
  // Human-readable summary, safe to return verbatim in an HTTP response
  // (never includes caption/media/token content -- see the route).
  message: string;
};

// Top-level entry point. Mode dispatch:
// - 'disabled': no recovery, no claim, no status change of any kind --
//   the strictest reading of "ไม่ Claim งาน ไม่เปลี่ยนสถานะ ไม่สร้าง Provider
//   call" extends to skipping recovery too, since recovery IS a status
//   change (claimed -> scheduled).
// - 'dry_run' and 'live': in Round 2 these are IDENTICAL in behavior --
//   both recover stale claims, then really claim due rows (real status
//   change to 'claimed', real claimed_at/claimed_by/attempt_count, real
//   audit event). The only difference is the `mode` value recorded on
//   each audit event's `detail` field, which is what makes a dry-run
//   pass distinguishable from a live one in the audit trail (per the
//   plan's own "ต้องมี Event/ผลลัพธ์ที่แยกจาก Live ได้อย่างชัดเจน" requirement).
//   This convergence is deliberate and TEMPORARY: 'live' and 'dry_run'
//   diverge starting whichever round adds post_group creation and the
//   real-vs-simulated provider call -- there is no such branch to speak
//   of yet, because Round 2 doesn't reach that point for either mode.
//   Confirmed with the Owner (2026-08-22): a dry-run claim is left at
//   'claimed' exactly like a live claim would be if the process crashed
//   right after claiming -- it is recovered by the same stale-claim sweep
//   above, not reverted immediately within the same pass.
export async function runAutoPublishWorker(params: {
  batchSize?: number;
  workerId: string;
}): Promise<WorkerRunResult> {
  const mode = await readAutoPublishMode();

  if (mode === "disabled") {
    return {
      mode,
      recovered: [],
      claimed: [],
      message: "Auto-publish worker is disabled (auto_publish_mode = 'disabled'). No schedules were claimed or modified.",
    };
  }

  const recovered = await recoverStaleClaims({
    staleThresholdMs: STALE_CLAIM_THRESHOLD_MS,
    workerId: params.workerId,
  });

  const batchSize = clampBatchSize(params.batchSize);

  const claimed = await claimDueSchedules({
    mode,
    batchSize,
    workerId: params.workerId,
  });

  return {
    mode,
    recovered,
    claimed,
    message:
      mode === "dry_run"
        ? `Dry run: claimed ${claimed.length} schedule(s), recovered ${recovered.length} stale claim(s). No provider calls were made.`
        : `Claimed ${claimed.length} schedule(s), recovered ${recovered.length} stale claim(s). No provider calls were made (Round 2 scope ends at claim).`,
  };
}

// Exported for tests only -- lets a test exercise claim/recovery in
// isolation without going through the mode dispatch above.
export const __testing = {
  claimDueSchedules,
  recoverStaleClaims,
  clampBatchSize,
};
