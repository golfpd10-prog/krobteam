import {
  evaluateConsentIntegrity,
  type ConsentIntegrityFailureReason,
} from "@/lib/agenda-cmo-consent";
import { db } from "@/lib/db";
import {
  executeClaimedSchedule,
  recoverStaleJobClaims,
  resumeStalePublishingSchedules,
  runRetrySweep,
} from "@/lib/agenda-cmo-schedule-runner";
import { createNotification, getScheduleNotificationContext } from "@/lib/notifications";

// Round 7 (2026-08-30): same "swallow, never throw" contract as
// agenda-cmo-publish-execution.ts's own notifySafely -- a notification
// failure must never fail an otherwise-successful worker sweep.
async function notifySafely(fn: () => Promise<void>): Promise<void> {
  try {
    await fn();
  } catch {
    // Deliberately swallowed.
  }
}

// Agenda CMO auto-publish worker -- Round 2 (2026-08-22, corrective audit
// applied same day) added the claim mechanism. Round 3 (2026-08-23) adds
// everything after a successful claim: post_groups/publishing_jobs
// creation, the actual Facebook/Instagram provider fan-out, outcome
// classification, retry, and crash recovery -- see
// agenda-cmo-publish-execution.ts (channel-level primitives) and
// agenda-cmo-schedule-runner.ts (per-schedule orchestration + the two
// Round 3 crash-recovery sweeps) for that logic. Business logic lives
// here, separate from the route handler, specifically so it's testable
// without going through HTTP.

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

// Moved up from its original spot near runRetrySweep's call site
// (Corrective audit, 2026-08-22 second pass) so evaluateDryRun's
// retryEligible preview can share the exact same batch size live's
// runRetrySweep uses, instead of guessing at or duplicating the number.
const RETRY_SWEEP_BATCH_SIZE = 20;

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
// unless it carries explicit auto-publish consent. Round 4 (2026-08-25)
// gives that consent its real, permanent column: this originally checked
// legacy_reconfirmed_at (Round 1's placeholder, flagged in the Round 2
// corrective-audit report as unsuitable for brand-new schedules too, and
// never renamed until now). Round 4's investigation confirmed two
// genuinely separate facts were being conflated: "the Owner authorized
// auto-publish for this row" vs "this pre-existing row was reviewed via
// the legacy-reconfirmation screen". studio_scheduled_posts now has both,
// set independently -- see 20260825_add_consent_fields_to_studio_
// scheduled_posts.sql. auto_publish_authorized_at is the real gate, set
// only by a human confirming either the new-schedule consent dialog or
// the legacy-reconfirmation screen (both set it; legacy reconfirmation
// additionally sets legacy_reconfirmed_at as a separate, purely
// descriptive fact). Still no special-case exemption for a schedule
// created after this migration -- the gate is `auto_publish_authorized_at
// IS NOT NULL`, full stop, for every row regardless of when it was
// created; nothing is implicitly consented.
//
// Round 8 corrective audit (2026-09-08): split out from ELIGIBILITY_WHERE_SQL
// below so the dry_run preview can identify due-but-unconsented rows (for
// its blockedByConsent "missing_consent" category) using the SAME time+
// status predicate the real claim query uses, without duplicating it by
// hand. $1 = overdue threshold in milliseconds.
//
// Root-cause bug fix (Round 8 corrective audit, 2026-09-08): every column
// here is qualified to studio_scheduled_posts's "ssp" alias. It was NOT
// qualified before, which was silently safe only as long as every query
// this constant was interpolated into joined nothing else with a same-
// named column. That stopped being true the moment claimDueSchedules
// joined social_accounts (which has its own status column, added
// 2026-08-01 -- BEFORE Round 2 ever shipped this constant) -- "status =
// 'scheduled'" unqualified is genuinely ambiguous the instant both tables
// are in scope. Confirmed via EXPLAIN against an isolated clone: Postgres
// rejects it outright with "column reference \"status\" is ambiguous"
// (42702), a parse-time error independent of data, so this was not a
// theoretical risk -- claimDueSchedules has thrown on EVERY invocation
// since Round 2 shipped (2026-08-22), meaning live mode has never
// successfully claimed a single row. It went undetected because
// round2-worker-tests.mjs's hand-maintained mirror queried
// studio_scheduled_posts alone (no join), so the mirror never reproduced
// the real query's ambiguity. Every consumer of this constant must alias
// studio_scheduled_posts as "ssp" (both do; see claimDueSchedules and
// evaluateDryRun below).
const DUE_WINDOW_WHERE_SQL = `
  ssp.status = 'scheduled'
  AND ssp.scheduled_at <= NOW()
  AND ssp.scheduled_at >= NOW() - ($1 || ' milliseconds')::interval
`;

// Shared VERBATIM between the real claim query and dry_run's read-only
// preview (corrective audit item 1: "ใช้ eligibility query เดียวกับ Live")
// so the two can never drift apart. $1 = overdue threshold in
// milliseconds, $2 = batch size.
const ELIGIBILITY_WHERE_SQL = `
  ${DUE_WINDOW_WHERE_SQL}
  AND ssp.auto_publish_authorized_at IS NOT NULL
`;
const ELIGIBILITY_ORDER_LIMIT_SQL = `ORDER BY ssp.scheduled_at ASC LIMIT $2`;

export type EligibleSchedule = {
  id: number;
  tenantId: number;
};

type DueScheduleRow = {
  id: string;
  tenant_id: string;
  social_account_id: string;
  studio_asset_id: string;
  caption: string | null;
  scheduled_at: string;
  platform: "facebook" | "instagram";
  account_tenant_id: string;
  auto_publish_consent_fingerprint: string | null;
  auto_publish_consent_timezone: string | null;
  auto_publish_consent_version: string | null;
};

// The claim itself: one transaction, one checked-out client, no external
// call inside it. SELECT ... FOR UPDATE OF ssp SKIP LOCKED first
// (concurrent workers never double-pick the same rows; OF ssp so the join
// to social_accounts is read-only and never blocks/is-blocked-by
// anything else touching that table), THEN, Round 4 corrective audit
// (2026-08-26): before any row is claimed, its consent fingerprint and
// consent version are re-verified against its CURRENT column values --
// see agenda-cmo-consent.ts's evaluateConsentIntegrity. A row that fails
// (its caption/platform/account/asset/schedule/tenant drifted since
// consent was granted, its consent version is no longer supported, or its
// social_account_id somehow no longer belongs to its own tenant_id) is
// never claimed -- it's blocked instead, in the SAME transaction, with a
// 'consent_mismatch' audit event, and excluded from what this function
// returns (so it can never reach executeClaimedSchedule, and therefore
// never reach a Provider call). The fingerprint itself is never
// recomputed-and-overwritten to make a mismatch pass -- only a fresh,
// real consent grant clears one. Only rows that pass are claimed: an
// UPDATE scoped to exactly those ids with a WHERE status='scheduled'
// re-check (defense in depth), THEN one 'claimed' audit-log INSERT per
// row, using the SAME tenant_id the SELECT/UPDATE just read/wrote.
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

    const dueRows = await client.query<DueScheduleRow>(
      `
        SELECT ssp.id, ssp.tenant_id, ssp.social_account_id, ssp.studio_asset_id,
               ssp.caption, ssp.scheduled_at, sa.platform,
               sa.tenant_id AS account_tenant_id,
               ssp.auto_publish_consent_fingerprint,
               ssp.auto_publish_consent_timezone,
               ssp.auto_publish_consent_version
        FROM studio_scheduled_posts ssp
        JOIN social_accounts sa ON sa.id = ssp.social_account_id
        WHERE ${ELIGIBILITY_WHERE_SQL}
        ${ELIGIBILITY_ORDER_LIMIT_SQL}
        FOR UPDATE OF ssp SKIP LOCKED;
      `,
      [params.overdueThresholdMs, params.batchSize],
    );

    if (dueRows.rows.length === 0) {
      await client.query("COMMIT");
      return [];
    }

    const validIds: string[] = [];

    for (const row of dueRows.rows) {
      const accountTenantMismatch = Number(row.account_tenant_id) !== Number(row.tenant_id);

      const integrity = accountTenantMismatch
        ? ({ ok: false, reason: "cross_tenant_account" } as const)
        : evaluateConsentIntegrity({
            current: {
              tenantId: Number(row.tenant_id),
              scheduledPostId: Number(row.id),
              studioAssetId: Number(row.studio_asset_id),
              caption: row.caption,
              platform: row.platform,
              socialAccountId: Number(row.social_account_id),
              scheduledAtUtc: new Date(row.scheduled_at).toISOString(),
              timezone: row.auto_publish_consent_timezone ?? "",
              consentVersion: row.auto_publish_consent_version ?? "",
            },
            storedFingerprint: row.auto_publish_consent_fingerprint,
          });

      if (integrity.ok) {
        validIds.push(row.id);
        continue;
      }

      const blockedRow = await client.query(
        `
          UPDATE studio_scheduled_posts
          SET status = 'blocked', error_message = $1
          WHERE id = $2 AND status = 'scheduled'
          RETURNING id;
        `,
        [`consent_${integrity.reason}`, row.id],
      );

      if (blockedRow.rowCount && blockedRow.rowCount > 0) {
        await client.query(
          `
            INSERT INTO scheduled_post_events (scheduled_post_id, tenant_id, event_type, detail)
            VALUES ($1, $2, 'consent_mismatch', $3::jsonb);
          `,
          [row.id, row.tenant_id, JSON.stringify({ reason: integrity.reason, workerId: params.workerId })],
        );
      }
    }

    if (validIds.length === 0) {
      await client.query("COMMIT");
      return [];
    }

    const claimedRows = await client.query<{ id: string; tenant_id: string }>(
      `
        UPDATE studio_scheduled_posts
        SET status = 'claimed', claimed_at = NOW(), claimed_by = $1,
            attempt_count = attempt_count + 1
        WHERE id = ANY($2::bigint[]) AND status = 'scheduled'
        RETURNING id, tenant_id;
      `,
      [params.workerId, validIds],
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

    // Round 7 (2026-08-30): event ids captured here, notifications created
    // AFTER commit (below) -- see that block's own comment for why.
    const eventIds: number[] = [];

    for (const row of blockedRows.rows) {
      const eventRow = await client.query<{ id: string }>(
        `
          INSERT INTO scheduled_post_events (scheduled_post_id, tenant_id, event_type, detail)
          VALUES ($1, $2, 'blocked', $3::jsonb)
          RETURNING id;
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

      eventIds.push(Number(eventRow.rows[0].id));
    }

    await client.query("COMMIT");

    const blocked = blockedRows.rows.map((row) => ({
      id: Number(row.id),
      tenantId: Number(row.tenant_id),
    }));

    // Notification creation happens strictly AFTER the COMMIT above and
    // through the plain db pool (not this function's own transaction
    // client) -- the block itself must never roll back because a
    // notification write failed (requirement E11, generalized here beyond
    // just "post result" to any otherwise-successful worker action).
    for (let i = 0; i < blocked.length; i += 1) {
      const schedule = blocked[i];
      const eventId = eventIds[i];

      await notifySafely(async () => {
        const context = await getScheduleNotificationContext(schedule.tenantId, schedule.id);
        if (!context) return;

        await createNotification(db, {
          tenantId: schedule.tenantId,
          data: { type: "schedule_blocked_overdue", pageName: context.pageName },
          targetUrl: `/app/agenda-cmo/${schedule.id}`,
          scheduledPostId: schedule.id,
          socialAccountId: context.socialAccountId,
          dedupKey: `schedule_blocked_overdue:${schedule.id}:${eventId}`,
        });
      });
    }

    return blocked;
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

export type ConsentBlockReason = ConsentIntegrityFailureReason | "missing_consent" | "cross_tenant_account";

export type PreviewBlockedByConsent = {
  id: number;
  tenantId: number;
  reason: ConsentBlockReason;
  timezone: string | null;
};

export type PreviewBlockedByPlan = {
  id: number;
  tenantId: number;
  tenantStatus: string;
  timezone: string | null;
};

export type PreviewBlockedByConnection = {
  id: number;
  tenantId: number;
  reason: "account_inactive" | "connection_expired";
  timezone: string | null;
};

export type PreviewRetryEligible = {
  jobId: number;
  scheduledPostId: number | null;
  tenantId: number | null;
};

export type PreviewNeedsReview = {
  id: number;
  tenantId: number;
};

export type DryRunPreview = {
  wouldClaim: EligibleSchedule[];
  wouldBlockOverdue: EligibleSchedule[];
  blockedByConsent: PreviewBlockedByConsent[];
  blockedByPlan: PreviewBlockedByPlan[];
  blockedByConnection: PreviewBlockedByConnection[];
  retryEligible: PreviewRetryEligible[];
  needsReview: PreviewNeedsReview[];
};

type DueWindowCandidateRow = {
  id: string;
  tenant_id: string;
  social_account_id: string;
  studio_asset_id: string;
  caption: string | null;
  scheduled_at: string;
  platform: "facebook" | "instagram";
  account_tenant_id: string;
  account_status: "active" | "expiring_soon" | "inactive";
  expires_at: string | null;
  tenant_status: string;
  auto_publish_consent_fingerprint: string | null;
  auto_publish_consent_timezone: string | null;
  auto_publish_consent_version: string | null;
};

// Corrective audit item 1, revised (2026-08-22, second pass): dry_run
// performs ZERO database writes -- not even an audit-log INSERT. The
// first corrective pass still logged a 'dry_run_evaluated' event per row
// considered, reasoning that an audit-log row isn't "workflow state" --
// flagged back as a real contradiction with "strictly read-only", and
// correctly so: it was still a write on every poll, unbounded by how
// often the worker runs. This function is SELECTs only, never writes.
//
// Round 8 corrective audit (2026-09-08): the original two-SELECT version
// only reproduced claimDueSchedules's own gate (ELIGIBILITY_WHERE_SQL) and
// blockOverdueSchedules's gate. It never reflected the SECOND gate live
// applies to a freshly-claimed row inside the SAME worker invocation --
// executeClaimedSchedule's tenant_status/account_status/expiry pre-flight
// (agenda-cmo-schedule-runner.ts) -- so wouldClaim could over-report rows
// that live would actually claim-then-immediately-block. Root-cause fix:
// this function now re-derives, in the SAME order live actually applies
// them, what would happen to every row in the real claim batch:
//   1. consent integrity (claimDueSchedules's own check, reused verbatim
//      via evaluateConsentIntegrity -- never reimplemented by hand here)
//   2. tenant_status !== 'active' (executeClaimedSchedule's plan-lapse
//      proxy)
//   3. account_status === 'inactive' or past expiry
//      (executeClaimedSchedule's connection check)
// A row failing none of these is wouldClaim; the first one it fails
// decides its bucket, matching live's own precedence exactly (consent is
// checked at claim time, before tenant/account are ever reached).
//
// A second, disjoint query covers due-window rows that never even enter
// the claim batch because they lack consent entirely
// (auto_publish_authorized_at IS NULL) -- these are not part of
// ELIGIBILITY_WHERE_SQL's result set at all (live's own WHERE excludes
// them before any LIMIT/batch-size consideration), so they are reported
// separately, unbounded by batchSize, under the same blockedByConsent
// category with reason "missing_consent". This is also where legacy
// (pre-consent) rows surface -- confirming item "ข้อมูลเก่า (ก่อนมี
// consent) ต้องไม่ถูกเลือกอัตโนมัติ": they are never in wouldClaim, and
// this query is exactly how the preview proves it, per-row, per-tenant.
//
// wouldBlockOverdue root-cause fix: the original query capped itself at
// LIMIT $2 (batchSize), but blockOverdueSchedules's real UPDATE has no
// LIMIT at all -- it blocks every overdue row in one pass, unbounded.
// The previous preview could therefore under-report how many rows a live
// run would actually block whenever more than batchSize rows were
// overdue at once. Fixed by removing the LIMIT so the preview matches
// blockOverdueSchedules's real, unbounded scope exactly.
//
// retryEligible reuses runRetrySweep's own eligibility query verbatim
// (agenda-cmo-schedule-runner.ts), including its RETRY_SWEEP_BATCH_SIZE
// batch size, so the preview can never drift from what a live run would
// actually pick up on its retry sweep. needsReview is a plain snapshot of
// existing terminal needs_review rows -- nothing is "evaluated" here,
// since no automated logic ever resolves that status; it exists purely
// for operational visibility, per the task's own requirement.
//
// Every row returned carries only id/tenantId/reason/tenantStatus/
// timezone -- never caption, media_url, or any token/credential (none of
// which any of these queries even select).
async function evaluateDryRun(params: {
  batchSize: number;
  overdueThresholdMs: number;
}): Promise<DryRunPreview> {
  const candidates = await db.query<DueWindowCandidateRow>(
    `
      SELECT ssp.id, ssp.tenant_id, ssp.social_account_id, ssp.studio_asset_id,
             ssp.caption, ssp.scheduled_at, sa.platform,
             sa.tenant_id AS account_tenant_id,
             sa.status AS account_status, sa.expires_at,
             t.status AS tenant_status,
             ssp.auto_publish_consent_fingerprint,
             ssp.auto_publish_consent_timezone,
             ssp.auto_publish_consent_version
      FROM studio_scheduled_posts ssp
      JOIN social_accounts sa ON sa.id = ssp.social_account_id
      JOIN tenants t ON t.id = ssp.tenant_id
      WHERE ${ELIGIBILITY_WHERE_SQL}
      ${ELIGIBILITY_ORDER_LIMIT_SQL};
    `,
    [params.overdueThresholdMs, params.batchSize],
  );

  const wouldClaim: EligibleSchedule[] = [];
  const blockedByConsent: PreviewBlockedByConsent[] = [];
  const blockedByPlan: PreviewBlockedByPlan[] = [];
  const blockedByConnection: PreviewBlockedByConnection[] = [];

  for (const row of candidates.rows) {
    const id = Number(row.id);
    const tenantId = Number(row.tenant_id);
    const timezone = row.auto_publish_consent_timezone;

    const accountTenantMismatch = Number(row.account_tenant_id) !== tenantId;

    const integrity = accountTenantMismatch
      ? ({ ok: false, reason: "cross_tenant_account" } as const)
      : evaluateConsentIntegrity({
          current: {
            tenantId,
            scheduledPostId: id,
            studioAssetId: Number(row.studio_asset_id),
            caption: row.caption,
            platform: row.platform,
            socialAccountId: Number(row.social_account_id),
            scheduledAtUtc: new Date(row.scheduled_at).toISOString(),
            timezone: row.auto_publish_consent_timezone ?? "",
            consentVersion: row.auto_publish_consent_version ?? "",
          },
          storedFingerprint: row.auto_publish_consent_fingerprint,
        });

    if (!integrity.ok) {
      blockedByConsent.push({ id, tenantId, reason: integrity.reason, timezone });
      continue;
    }

    if (row.tenant_status !== "active") {
      blockedByPlan.push({ id, tenantId, tenantStatus: row.tenant_status, timezone });
      continue;
    }

    const isPastExpiry =
      row.expires_at !== null && new Date(row.expires_at).getTime() <= Date.now();

    if (row.account_status === "inactive" || isPastExpiry) {
      blockedByConnection.push({
        id,
        tenantId,
        reason: row.account_status === "inactive" ? "account_inactive" : "connection_expired",
        timezone,
      });
      continue;
    }

    wouldClaim.push({ id, tenantId });
  }

  const missingConsent = await db.query<{
    id: string;
    tenant_id: string;
  }>(
    `
      SELECT ssp.id, ssp.tenant_id
      FROM studio_scheduled_posts ssp
      WHERE ${DUE_WINDOW_WHERE_SQL}
        AND ssp.auto_publish_authorized_at IS NULL
      ORDER BY ssp.scheduled_at ASC;
    `,
    [params.overdueThresholdMs],
  );

  for (const row of missingConsent.rows) {
    blockedByConsent.push({
      id: Number(row.id),
      tenantId: Number(row.tenant_id),
      reason: "missing_consent",
      timezone: null,
    });
  }

  const overdue = await db.query<{ id: string; tenant_id: string }>(
    `
      SELECT id, tenant_id
      FROM studio_scheduled_posts
      WHERE status = 'scheduled'
        AND scheduled_at < NOW() - ($1 || ' milliseconds')::interval
      ORDER BY scheduled_at ASC;
    `,
    [params.overdueThresholdMs],
  );

  const retrySweepCandidates = await db.query<{
    id: string;
    scheduled_post_id: string | null;
    tenant_id: string | null;
  }>(
    `
      SELECT pj.id, ssp.id AS scheduled_post_id, pg.tenant_id
      FROM publishing_jobs pj
      JOIN post_groups pg ON pg.id = pj.post_group_id
      LEFT JOIN studio_scheduled_posts ssp ON ssp.post_group_id = pg.id
      WHERE pj.status = 'failed'
        AND pj.retry_disposition = 'retriable'
        AND pj.attempt_count < 3
        AND (pj.next_retry_at IS NULL OR pj.next_retry_at <= NOW())
      ORDER BY pj.next_retry_at ASC NULLS FIRST
      LIMIT $1;
    `,
    [RETRY_SWEEP_BATCH_SIZE],
  );

  const needsReview = await db.query<{ id: string; tenant_id: string }>(
    `
      SELECT id, tenant_id
      FROM studio_scheduled_posts
      WHERE status = 'needs_review'
      ORDER BY scheduled_at ASC;
    `,
  );

  return {
    wouldClaim,
    wouldBlockOverdue: overdue.rows.map((row) => ({ id: Number(row.id), tenantId: Number(row.tenant_id) })),
    blockedByConsent,
    blockedByPlan,
    blockedByConnection,
    retryEligible: retrySweepCandidates.rows.map((row) => ({
      jobId: Number(row.id),
      scheduledPostId: row.scheduled_post_id !== null ? Number(row.scheduled_post_id) : null,
      tenantId: row.tenant_id !== null ? Number(row.tenant_id) : null,
    })),
    needsReview: needsReview.rows.map((row) => ({ id: Number(row.id), tenantId: Number(row.tenant_id) })),
  };
}

// Round 3 crash-recovery thresholds. STALE_CLAIM_THRESHOLD_MS (10min,
// Round 2) already covers a stale 'claimed' row; these two are the new
// analogues for the two new stuck-states Round 3 introduces.
export const STALE_PUBLISHING_THRESHOLD_MS = 10 * 60 * 1000;
export const STALE_JOB_CLAIM_THRESHOLD_MS = 10 * 60 * 1000;

export type ExecutedSchedule = {
  id: number;
  outcome: string;
};

export type WorkerRunResult = {
  mode: AutoPublishMode;
  blocked: BlockedSchedule[];
  recovered: RecoveredSchedule[];
  claimed: EligibleSchedule[];
  executed: ExecutedSchedule[];
  resumedPublishingCount: number;
  recoveredJobClaimsCount: number;
  retriedCount: number;
  wouldClaim: EligibleSchedule[];
  wouldBlockOverdue: EligibleSchedule[];
  blockedByConsent: PreviewBlockedByConsent[];
  blockedByPlan: PreviewBlockedByPlan[];
  blockedByConnection: PreviewBlockedByConnection[];
  retryEligible: PreviewRetryEligible[];
  needsReview: PreviewNeedsReview[];
  // Human-readable summary, safe to return verbatim in an HTTP response
  // (never includes caption/media/token content).
  message: string;
};

// Top-level entry point. Mode dispatch (Round 3, 2026-08-23 -- extends
// the corrective-audit dispatch from 2026-08-22):
// - 'disabled': nothing runs at all -- no overdue sweep, no recovery, no
//   claim, no fan-out, no status change of any kind.
// - 'dry_run': ZERO database writes, UNCHANGED from Round 2's corrective
//   audit. Runs evaluateDryRun() only -- two SELECTs reporting what would
//   be claimed and what would be blocked as overdue. Deliberately does
//   NOT preview Round 3's fan-out/retry/resume -- doing so live would
//   require the same real writes it's trying to avoid, so dry_run's
//   scope stays exactly what Round 2 shipped.
// - 'live': the only mode that mutates anything, or calls a provider.
//   Runs, in order: (1) blockOverdueSchedules, (2) recoverStaleClaims
//   (Round 2, stale 'claimed' -> 'scheduled'), (3) recoverStaleJobClaims
//   (Round 3, stale 'retrying' publishing_jobs -> 'failed'), (4)
//   resumeStalePublishingSchedules (Round 3, stale 'publishing' schedules
//   -- resumes in place, never reverts to 'scheduled'), (5) runRetrySweep
//   (Round 3, confirmed-retriable failures whose backoff has elapsed),
//   (6) claimDueSchedules (Round 2, the real new claim), (7)
//   executeClaimedSchedule per freshly-claimed row (Round 3, the actual
//   fan-out: prepare group/job -> call the provider -> classify -> log
//   -> aggregate). Steps 3-5 run before step 6 so a worker run always
//   clears existing stuck/retriable work before picking up anything new.
export async function runAutoPublishWorker(params: {
  batchSize?: number;
  workerId: string;
  appBaseUrl: string;
}): Promise<WorkerRunResult> {
  const mode = await readAutoPublishMode();
  const batchSize = clampBatchSize(params.batchSize);

  if (mode === "disabled") {
    return {
      mode,
      blocked: [],
      recovered: [],
      claimed: [],
      executed: [],
      resumedPublishingCount: 0,
      recoveredJobClaimsCount: 0,
      retriedCount: 0,
      wouldClaim: [],
      wouldBlockOverdue: [],
      blockedByConsent: [],
      blockedByPlan: [],
      blockedByConnection: [],
      retryEligible: [],
      needsReview: [],
      message: "Auto-publish worker is disabled (auto_publish_mode = 'disabled'). Nothing was read, claimed, or modified.",
    };
  }

  if (mode === "dry_run") {
    const preview = await evaluateDryRun({
      batchSize,
      overdueThresholdMs: OVERDUE_THRESHOLD_MS,
    });

    return {
      mode,
      blocked: [],
      recovered: [],
      claimed: [],
      executed: [],
      resumedPublishingCount: 0,
      recoveredJobClaimsCount: 0,
      retriedCount: 0,
      wouldClaim: preview.wouldClaim,
      wouldBlockOverdue: preview.wouldBlockOverdue,
      blockedByConsent: preview.blockedByConsent,
      blockedByPlan: preview.blockedByPlan,
      blockedByConnection: preview.blockedByConnection,
      retryEligible: preview.retryEligible,
      needsReview: preview.needsReview,
      message: `Dry run: would claim ${preview.wouldClaim.length} schedule(s), would block ${preview.wouldBlockOverdue.length} as overdue, ${preview.blockedByConsent.length} blocked by consent, ${preview.blockedByPlan.length} blocked by plan, ${preview.blockedByConnection.length} blocked by connection, ${preview.retryEligible.length} retry-eligible job(s), ${preview.needsReview.length} needing review. Zero database writes -- no schedule was modified, no event was logged, no provider was called.`,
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

  const recoveredJobClaims = await recoverStaleJobClaims({
    staleThresholdMs: STALE_JOB_CLAIM_THRESHOLD_MS,
    workerId: params.workerId,
  });

  const resumedPublishing = await resumeStalePublishingSchedules({
    staleThresholdMs: STALE_PUBLISHING_THRESHOLD_MS,
    appBaseUrl: params.appBaseUrl,
    workerId: params.workerId,
  });

  const retrySweep = await runRetrySweep({
    appBaseUrl: params.appBaseUrl,
    workerId: params.workerId,
    batchSize: RETRY_SWEEP_BATCH_SIZE,
  });

  const claimed = await claimDueSchedules({
    mode,
    batchSize,
    overdueThresholdMs: OVERDUE_THRESHOLD_MS,
    workerId: params.workerId,
  });

  const executed: ExecutedSchedule[] = [];

  for (const schedule of claimed) {
    const result = await executeClaimedSchedule({
      scheduledPostId: schedule.id,
      appBaseUrl: params.appBaseUrl,
      workerId: params.workerId,
    });

    executed.push({ id: schedule.id, outcome: result.outcome });
  }

  return {
    mode,
    blocked,
    recovered,
    claimed,
    executed,
    resumedPublishingCount: resumedPublishing.resumed,
    recoveredJobClaimsCount: recoveredJobClaims.recovered,
    retriedCount: retrySweep.attempted,
    wouldClaim: [],
    wouldBlockOverdue: [],
    blockedByConsent: [],
    blockedByPlan: [],
    blockedByConnection: [],
    retryEligible: [],
    needsReview: [],
    message: `Blocked ${blocked.length} overdue schedule(s), recovered ${recovered.length} stale claim(s), recovered ${recoveredJobClaims.recovered} stale job claim(s), resumed ${resumedPublishing.resumed} stale publishing schedule(s), retried ${retrySweep.attempted} job(s), claimed and executed ${claimed.length} new schedule(s).`,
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
