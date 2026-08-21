import {
  evaluateConsentIntegrity,
  grantAutoPublishConsent,
  revokeAutoPublishConsent,
} from "@/lib/agenda-cmo-consent";
import { AUTO_RETRY_MAX_ATTEMPTS, attemptChannelPublish, finalizeScheduleAggregate } from "@/lib/agenda-cmo-publish-execution";
import { executeClaimedSchedule } from "@/lib/agenda-cmo-schedule-runner";
import { OVERDUE_THRESHOLD_MS } from "@/lib/agenda-cmo-worker";
import { db } from "@/lib/db";
import { readMediaFileFromUrl } from "@/lib/media-storage";
import { createNotification, getScheduleNotificationContext } from "@/lib/notifications";

// Round 7 (2026-08-30): same "swallow, never throw" contract as every
// other hook site this round -- a notification failure must never fail
// an otherwise-successful manual action the Owner just took.
async function notifySafely(fn: () => Promise<void>): Promise<void> {
  try {
    await fn();
  } catch {
    // Deliberately swallowed.
  }
}

// Agenda CMO auto-publish worker, Round 5 (2026-08-27): "Status & Manual
// Recovery UX". Everything in this file is an OWNER-INITIATED action on a
// row the worker itself couldn't (or shouldn't) progress automatically --
// deliberately kept separate from studio-schedule.ts (which stays
// request-time-only: plain CRUD + consent, no worker dependency graph)
// and from agenda-cmo-worker.ts/agenda-cmo-schedule-runner.ts (the
// cron-triggered sweep itself, no session, no per-action audit reason).
// This module is the bridge: it reuses the exact same primitives the
// worker uses (attemptChannelPublish's atomic claim, executeClaimedSchedule's
// resume-safe pipeline, finalizeScheduleAggregate, evaluateConsentIntegrity)
// so a manual action can never take a shortcut the automatic path doesn't
// also have to earn.

export class ManualActionError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "ManualActionError";
    this.status = status;
    this.code = code;
  }
}

async function logEvent(
  executor: Pick<typeof db, "query">,
  params: { scheduledPostId: number; tenantId: number; eventType: string; detail: Record<string, unknown> },
): Promise<number> {
  const result = await executor.query<{ id: string }>(
    `INSERT INTO scheduled_post_events (scheduled_post_id, tenant_id, event_type, detail) VALUES ($1, $2, $3, $4::jsonb) RETURNING id;`,
    [params.scheduledPostId, params.tenantId, params.eventType, JSON.stringify(params.detail)],
  );

  return Number(result.rows[0].id);
}

const OVERDUE_BLOCK_REASON = "overdue_threshold_exceeded";

// Round 5 corrective note (2026-08-27): the reason string a blocked row
// carries when it's overdue -- MUST match agenda-cmo-worker.ts's
// blockOverdueSchedules exactly, or "post now"/"reschedule" would silently
// stop applying to overdue rows the moment either string drifts. Kept as
// one exported constant so a future change to either file breaks the
// other at compile time if anyone ever imports it wrong, rather than
// silently diverging.
export { OVERDUE_BLOCK_REASON };

// =====================================================================
// Cancel (soft) -- Round 5 corrective decision: ONLY for rows already
// 'blocked' or 'needs_review'. The pre-existing "ลบ" button on a
// not-yet-claimed ('scheduled') row stays a hard DELETE, unchanged --
// this function deliberately does NOT accept 'scheduled' as a valid
// FROM-state; that path is studio-schedule.ts's deleteScheduledPost,
// untouched by this round. A soft-cancel keeps the row and its full
// scheduled_post_events audit trail intact (the hard-DELETE path's own
// disclosed limitation -- cascade-deleting the audit trail -- was an
// accepted, Owner-approved tradeoff for THAT path specifically, not
// something this round re-litigates for it).
// =====================================================================
export type CancelResult = { outcome: "cancelled" } | { outcome: "conflict"; currentStatus: string };

export async function cancelSchedule(
  tenantId: number,
  scheduledPostId: number,
  actorUserId: number,
  reason: string | null,
): Promise<CancelResult> {
  const client = await db.connect();

  try {
    await client.query("BEGIN");

    const existing = await client.query<{ status: string }>(
      `SELECT status FROM studio_scheduled_posts WHERE tenant_id = $1 AND id = $2 FOR UPDATE;`,
      [tenantId, scheduledPostId],
    );

    const row = existing.rows[0];

    if (!row) {
      await client.query("ROLLBACK");
      throw new ManualActionError(404, "not_found", "ไม่พบรายการที่ตั้งเวลาไว้");
    }

    // Round 5 corrective audit (2026-08-28): a double-click/retried
    // request landing on an ALREADY-cancelled row is the same intent
    // succeeding twice, not a real conflict -- treated as an idempotent
    // success rather than surfacing an alarming "conflict" for an action
    // that already achieved exactly what was asked. Any OTHER status is
    // still a real conflict (the row moved to a state cancel was never
    // valid for).
    if (row.status === "cancelled") {
      await client.query("ROLLBACK");
      return { outcome: "cancelled" };
    }

    if (row.status !== "blocked" && row.status !== "needs_review") {
      await client.query("ROLLBACK");
      return { outcome: "conflict", currentStatus: row.status };
    }

    const updated = await client.query(
      `
        UPDATE studio_scheduled_posts
        SET status = 'cancelled', completed_at = NOW()
        WHERE id = $1 AND tenant_id = $2 AND status = $3
        RETURNING id;
      `,
      [scheduledPostId, tenantId, row.status],
    );

    if (updated.rowCount === 0) {
      // Row moved between the SELECT and the UPDATE (shouldn't happen
      // under FOR UPDATE within the same transaction, but the WHERE
      // clause stays conditional anyway -- defense in depth, matching
      // every other atomic-conditional-UPDATE in this codebase).
      await client.query("ROLLBACK");
      return { outcome: "conflict", currentStatus: row.status };
    }

    const eventId = await logEvent(client, {
      scheduledPostId,
      tenantId,
      eventType: "cancelled",
      detail: {
        actorUserId,
        reason: reason ?? null,
        previousStatus: row.status,
        nextStatus: "cancelled",
      },
    });

    await client.query("COMMIT");

    await notifySafely(async () => {
      const context = await getScheduleNotificationContext(tenantId, scheduledPostId);
      if (!context) return;

      await createNotification(db, {
        tenantId,
        data: { type: "schedule_cancelled", pageName: context.pageName, reason },
        targetUrl: `/app/agenda-cmo/${scheduledPostId}`,
        scheduledPostId,
        socialAccountId: context.socialAccountId,
        dedupKey: `schedule_cancelled:${scheduledPostId}:${eventId}`,
      });
    });

    return { outcome: "cancelled" };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

// =====================================================================
// "โพสต์ตอนนี้" -- only for a row 'blocked' specifically because it's
// overdue (decision 7). Nothing about WHAT will be posted is changing
// (same caption/asset/channel/time), so this does NOT grant fresh
// consent -- it re-verifies the EXISTING stored fingerprint still
// matches the row's current values (item 6's own requirement: "ก่อน
// 'โพสต์ตอนนี้' ... ต้องยืนยัน fingerprint ล่าสุด"), then hands off to
// the exact same executeClaimedSchedule the worker itself uses.
// =====================================================================
export type PostNowResult =
  | { outcome: "executed"; terminal: boolean; aggregate: string }
  | { outcome: "conflict"; currentStatus: string }
  | { outcome: "consent_invalid"; reason: string };

export async function postScheduleNow(
  tenantId: number,
  scheduledPostId: number,
  actorUserId: number,
  appBaseUrl: string,
  workerId: string,
): Promise<PostNowResult> {
  const client = await db.connect();
  let claimedForExecution = false;

  try {
    await client.query("BEGIN");

    const existing = await client.query<{
      status: string;
      error_message: string | null;
      social_account_id: string;
      studio_asset_id: string;
      caption: string | null;
      scheduled_at: string;
      auto_publish_consent_fingerprint: string | null;
      auto_publish_consent_timezone: string | null;
      auto_publish_consent_version: string | null;
      platform: "facebook" | "instagram";
      account_tenant_id: string;
    }>(
      `
        SELECT sp.status, sp.error_message, sp.social_account_id, sp.studio_asset_id, sp.caption,
               sp.scheduled_at, sp.auto_publish_consent_fingerprint, sp.auto_publish_consent_timezone,
               sp.auto_publish_consent_version, sa.platform, sa.tenant_id AS account_tenant_id
        FROM studio_scheduled_posts sp
        JOIN social_accounts sa ON sa.id = sp.social_account_id
        WHERE sp.tenant_id = $1 AND sp.id = $2
        FOR UPDATE OF sp;
      `,
      [tenantId, scheduledPostId],
    );

    const row = existing.rows[0];

    if (!row || Number(row.account_tenant_id) !== tenantId) {
      await client.query("ROLLBACK");
      throw new ManualActionError(404, "not_found", "ไม่พบรายการที่ตั้งเวลาไว้");
    }

    if (row.status !== "blocked" || row.error_message !== OVERDUE_BLOCK_REASON) {
      await client.query("ROLLBACK");
      return { outcome: "conflict", currentStatus: row.status };
    }

    const integrity = evaluateConsentIntegrity({
      current: {
        tenantId,
        scheduledPostId,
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
      // Never posted -- fail closed. The row stays 'blocked' with its
      // overdue reason; the caller is told exactly why so the UI can
      // point the Owner at re-confirming consent instead (legacy-review
      // style) rather than a generic error.
      await client.query("ROLLBACK");
      return { outcome: "consent_invalid", reason: integrity.reason };
    }

    const claimed = await client.query(
      `UPDATE studio_scheduled_posts SET status = 'claimed', claimed_at = NOW(), claimed_by = $1 WHERE id = $2 AND status = 'blocked' RETURNING id;`,
      [workerId, scheduledPostId],
    );

    if (claimed.rowCount === 0) {
      await client.query("ROLLBACK");
      return { outcome: "conflict", currentStatus: row.status };
    }

    claimedForExecution = true;

    await logEvent(client, {
      scheduledPostId,
      tenantId,
      eventType: "manual_action",
      detail: {
        actorUserId,
        action: "post_now",
        previousStatus: "blocked",
        nextStatus: "claimed",
        reason: "Owner-initiated post-now for an overdue schedule",
      },
    });

    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }

  if (!claimedForExecution) {
    // Unreachable given the branches above always either throw, return,
    // or set this flag before COMMIT -- kept as an explicit guard so a
    // future edit can't accidentally fall through to executing a schedule
    // that was never actually claimed.
    throw new Error("postScheduleNow: reached execution without a successful claim");
  }

  const result = await executeClaimedSchedule({ scheduledPostId, appBaseUrl, workerId });

  if (result.outcome === "blocked") {
    return { outcome: "conflict", currentStatus: "blocked" };
  }

  if (result.outcome === "no_media") {
    return { outcome: "conflict", currentStatus: "needs_review" };
  }

  return { outcome: "executed", terminal: result.terminal, aggregate: result.aggregate };
}

// =====================================================================
// "เลือกเวลาใหม่" -- only for a row 'blocked' because it's overdue.
// Revokes the existing (now-stale, since the time is changing) consent
// and requires a FRESH grant at the new time -- same "reschedule is
// always a new consent decision" rule Round 4's corrective audit
// established for the legacy-review screen's own reschedule action.
// =====================================================================
export type RescheduleBlockedResult =
  | { outcome: "rescheduled" }
  | { outcome: "conflict"; currentStatus: string }
  | { outcome: "overdue"; scheduledAt: string };

export async function rescheduleBlockedSchedule(
  tenantId: number,
  scheduledPostId: number,
  actorUserId: number,
  newScheduledAt: string,
  timezone: string,
): Promise<RescheduleBlockedResult> {
  const client = await db.connect();

  try {
    await client.query("BEGIN");

    const existing = await client.query<{
      status: string;
      error_message: string | null;
      social_account_id: string;
      studio_asset_id: string;
      caption: string | null;
      platform: "facebook" | "instagram";
      account_tenant_id: string;
    }>(
      `
        SELECT sp.status, sp.error_message, sp.social_account_id, sp.studio_asset_id, sp.caption,
               sa.platform, sa.tenant_id AS account_tenant_id
        FROM studio_scheduled_posts sp
        JOIN social_accounts sa ON sa.id = sp.social_account_id
        WHERE sp.tenant_id = $1 AND sp.id = $2
        FOR UPDATE OF sp;
      `,
      [tenantId, scheduledPostId],
    );

    const row = existing.rows[0];

    if (!row || Number(row.account_tenant_id) !== tenantId) {
      await client.query("ROLLBACK");
      throw new ManualActionError(404, "not_found", "ไม่พบรายการที่ตั้งเวลาไว้");
    }

    if (row.status !== "blocked" || row.error_message !== OVERDUE_BLOCK_REASON) {
      await client.query("ROLLBACK");
      return { outcome: "conflict", currentStatus: row.status };
    }

    // The new time itself must not ALSO already be more than 15 minutes
    // overdue -- same rule the legacy-review reschedule flow enforces
    // (isPastOverdueThreshold, mirrored here as a literal constant to
    // avoid pulling agenda-cmo-consent.ts's whole module in just for one
    // comparison already available via agenda-cmo-worker.ts's own export).
    if (Date.now() - new Date(newScheduledAt).getTime() > OVERDUE_THRESHOLD_MS) {
      await client.query("ROLLBACK");
      return { outcome: "overdue", scheduledAt: newScheduledAt };
    }

    await revokeAutoPublishConsent(client, {
      scheduledPostId,
      tenantId,
      actorUserId,
      reason: "scheduled_at_changed",
    });

    const updated = await client.query(
      `
        UPDATE studio_scheduled_posts
        SET status = 'scheduled', scheduled_at = $3, error_message = NULL
        WHERE id = $1 AND tenant_id = $2 AND status = 'blocked'
        RETURNING id;
      `,
      [scheduledPostId, tenantId, newScheduledAt],
    );

    if (updated.rowCount === 0) {
      await client.query("ROLLBACK");
      return { outcome: "conflict", currentStatus: row.status };
    }

    await grantAutoPublishConsent(client, {
      scheduledPostId,
      tenantId,
      actorUserId,
      socialAccountId: Number(row.social_account_id),
      studioAssetId: Number(row.studio_asset_id),
      caption: row.caption,
      platform: row.platform,
      scheduledAt: newScheduledAt,
      timezone,
      isLegacy: false,
    });

    const eventId = await logEvent(client, {
      scheduledPostId,
      tenantId,
      eventType: "manual_action",
      detail: {
        actorUserId,
        action: "reschedule_blocked",
        previousStatus: "blocked",
        nextStatus: "scheduled",
        reason: "Owner rescheduled an overdue-blocked item; consent was revoked and re-granted at the new time",
        newScheduledAt,
      },
    });

    await client.query("COMMIT");

    await notifySafely(async () => {
      const context = await getScheduleNotificationContext(tenantId, scheduledPostId);
      if (!context) return;

      await createNotification(db, {
        tenantId,
        data: { type: "schedule_rescheduled", pageName: context.pageName },
        targetUrl: `/app/agenda-cmo/${scheduledPostId}`,
        scheduledPostId,
        socialAccountId: context.socialAccountId,
        dedupKey: `schedule_rescheduled:${scheduledPostId}:${eventId}`,
      });
    });

    return { outcome: "rescheduled" };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

// =====================================================================
// needs_review resolution + manual retry -- all three share the same
// "reopen the schedule if it's already terminal, then let
// finalizeScheduleAggregate re-settle it" mechanic, since
// finalizeScheduleAggregate's own UPDATE only ever fires FROM status =
// 'publishing'/'needs_review' (Round 5 extends its WHERE clause -- see
// agenda-cmo-publish-execution.ts's own comment on that change). A
// schedule that already reached 'failed'/'partially_failed' needs to be
// explicitly reopened to 'publishing' first, or a resolved job's outcome
// would never propagate back up to the schedule-level status at all.
// =====================================================================

type JobOwnershipRow = {
  id: string;
  tenant_id: string;
  status: string;
  scheduled_post_id: string | null;
  scheduled_post_status: string | null;
};

async function loadOwnedJob(
  client: Pick<typeof db, "query">,
  tenantId: number,
  jobId: number,
): Promise<JobOwnershipRow | null> {
  // Round 5 corrective audit (2026-08-28): the join to
  // studio_scheduled_posts is keyed by post_group_id alone -- pj.tenant_id
  // is already checked directly, but the LEFT JOIN itself carries no
  // tenant condition of its own. Adding ssp.tenant_id = $2 explicitly is
  // defense in depth against the 1:1:1 (schedule:group:job) architectural
  // invariant ever being violated by a bug or direct tamper -- same
  // "belt and suspenders" pattern as every other cross-table ownership
  // check this session (e.g. agenda-cmo-consent.ts's account_tenant_id
  // checks), not a response to any known way to actually trigger it today.
  const result = await client.query<JobOwnershipRow>(
    `
      SELECT pj.id, pj.tenant_id, pj.status, ssp.id AS scheduled_post_id, ssp.status AS scheduled_post_status
      FROM publishing_jobs pj
      LEFT JOIN studio_scheduled_posts ssp ON ssp.post_group_id = pj.post_group_id AND ssp.tenant_id = pj.tenant_id
      WHERE pj.id = $1 AND pj.tenant_id = $2;
    `,
    [jobId, tenantId],
  );

  return result.rows[0] ?? null;
}

async function reopenScheduleIfTerminal(
  client: Pick<typeof db, "query">,
  scheduledPostId: number,
): Promise<void> {
  await client.query(
    `UPDATE studio_scheduled_posts SET status = 'publishing' WHERE id = $1 AND status IN ('failed', 'partially_failed', 'needs_review');`,
    [scheduledPostId],
  );
}

export type ConfirmChannelResult =
  | { outcome: "confirmed" }
  | { outcome: "conflict"; currentStatus: string }
  | { outcome: "not_found" };

// Round 5 corrective audit (2026-08-28): freeform evidence the Owner
// typed in while confirming -- never trusted as a verified fact, only
// recorded as WHAT THE OWNER SAID they saw. Length-capped to keep the
// audit-log detail bounded (same discipline as every other event this
// codebase writes); never validated as a real URL/reachable resource --
// this is a human's claim, not a system-verified one, and the UI/API
// must never present it as if it were.
const EVIDENCE_URL_MAX_LENGTH = 500;
const EVIDENCE_NOTE_MAX_LENGTH = 1000;

export type ConfirmPostedEvidence = { url?: string | null; note?: string | null };

function normalizeEvidence(evidence: ConfirmPostedEvidence | null | undefined): {
  hasEvidence: boolean;
  evidenceUrl: string | null;
  evidenceNote: string | null;
} {
  const url = evidence?.url?.trim().slice(0, EVIDENCE_URL_MAX_LENGTH) || null;
  const note = evidence?.note?.trim().slice(0, EVIDENCE_NOTE_MAX_LENGTH) || null;

  return { hasEvidence: Boolean(url || note), evidenceUrl: url, evidenceNote: note };
}

// Owner manually verified on the platform that the post IS live.
// Deliberately does NOT set facebook_post_id -- there was never a
// confirmed provider response to read one from (that's the whole reason
// this job is needs_review in the first place); recording a fabricated
// id would be worse than recording none. The manual_action event is what
// distinguishes "the worker confirmed this" (a channel_published event)
// from "the Owner confirmed this by checking themselves" (this event) --
// a future reader of the audit trail can always tell which happened, and
// evidence (a pasted URL and/or a note) is recorded as exactly that: what
// the Owner said, not a system-verified fact. hasEvidence is recorded
// explicitly even when both fields are empty, so "confirmed with no
// evidence provided" is its own distinguishable, honestly-labeled state
// rather than being indistinguishable from "confirmed with evidence".
export async function confirmChannelPosted(
  tenantId: number,
  jobId: number,
  actorUserId: number,
  workerId: string,
  evidence: ConfirmPostedEvidence | null,
): Promise<ConfirmChannelResult> {
  const client = await db.connect();

  try {
    await client.query("BEGIN");

    const job = await loadOwnedJob(client, tenantId, jobId);

    if (!job || !job.scheduled_post_id) {
      await client.query("ROLLBACK");
      return { outcome: "not_found" };
    }

    // Round 5 corrective audit (2026-08-28): a job can still show
    // 'needs_review' after its OWN schedule was already cancelled --
    // cancelSchedule only ever touches studio_scheduled_posts, never the
    // underlying publishing_jobs row, so the two can drift apart. Once
    // the schedule is cancelled, no further job-state mutation through
    // this action is valid; reject outright rather than silently
    // resurrecting a cancelled schedule's job.
    if (job.scheduled_post_status === "cancelled") {
      await client.query("ROLLBACK");
      return { outcome: "conflict", currentStatus: "cancelled" };
    }

    if (job.status !== "needs_review") {
      await client.query("ROLLBACK");
      return { outcome: "conflict", currentStatus: job.status };
    }

    const updated = await client.query(
      `UPDATE publishing_jobs SET status = 'posted', posted_at = NOW(), error_message = NULL WHERE id = $1 AND status = 'needs_review';`,
      [jobId],
    );

    if (updated.rowCount === 0) {
      await client.query("ROLLBACK");
      return { outcome: "conflict", currentStatus: job.status };
    }

    const scheduledPostId = Number(job.scheduled_post_id);
    const { hasEvidence, evidenceUrl, evidenceNote } = normalizeEvidence(evidence);

    const eventId = await logEvent(client, {
      scheduledPostId,
      tenantId,
      eventType: "manual_action",
      detail: {
        actorUserId,
        action: "confirmed_posted",
        jobId,
        previousStatus: "needs_review",
        nextStatus: "posted",
        reason: "Owner manually verified the post is live on the platform",
        hasEvidence,
        evidenceUrl,
        evidenceNote,
      },
    });

    await reopenScheduleIfTerminal(client, scheduledPostId);

    await client.query("COMMIT");

    // Distinct from finalizeScheduleAggregate's own schedule_published
    // notification below (event #1 in this round's list, "post
    // succeeded") -- this one is event #9, "user confirmed posted": the
    // fact that a HUMAN made this determination, not the automated
    // pipeline. Both are required, both fire, on separate dedup keys.
    await notifySafely(async () => {
      const context = await getScheduleNotificationContext(tenantId, scheduledPostId);
      if (!context) return;

      await createNotification(db, {
        tenantId,
        data: { type: "schedule_confirmed_posted", pageName: context.pageName },
        targetUrl: `/app/agenda-cmo/${scheduledPostId}`,
        scheduledPostId,
        socialAccountId: context.socialAccountId,
        dedupKey: `schedule_confirmed_posted:${scheduledPostId}:${eventId}`,
      });
    });

    const postGroup = await db.query<{ post_group_id: string }>(
      `SELECT post_group_id FROM studio_scheduled_posts WHERE id = $1;`,
      [scheduledPostId],
    );

    if (postGroup.rows[0]?.post_group_id) {
      await finalizeScheduleAggregate({
        scheduledPostId,
        tenantId,
        postGroupId: Number(postGroup.rows[0].post_group_id),
        workerId,
      });
    }

    return { outcome: "confirmed" };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

// Owner manually verified on the platform that the post is NOT there --
// safe to retry. Flips to 'failed'/'retriable' with next_retry_at
// cleared (immediately eligible) -- attempt_count is left completely
// untouched (item 4's own explicit requirement), so the existing
// automatic sweep's cap still applies exactly as it would for any other
// retriable failure; this action only ever unblocks the ambiguity, never
// grants extra attempts.
export async function confirmChannelNotPosted(
  tenantId: number,
  jobId: number,
  actorUserId: number,
  workerId: string,
): Promise<ConfirmChannelResult> {
  const client = await db.connect();

  try {
    await client.query("BEGIN");

    const job = await loadOwnedJob(client, tenantId, jobId);

    if (!job || !job.scheduled_post_id) {
      await client.query("ROLLBACK");
      return { outcome: "not_found" };
    }

    // Same cancelled-schedule guard as confirmChannelPosted -- see its
    // own comment.
    if (job.scheduled_post_status === "cancelled") {
      await client.query("ROLLBACK");
      return { outcome: "conflict", currentStatus: "cancelled" };
    }

    if (job.status !== "needs_review") {
      await client.query("ROLLBACK");
      return { outcome: "conflict", currentStatus: job.status };
    }

    const updated = await client.query(
      `
        UPDATE publishing_jobs
        SET status = 'failed', retry_disposition = 'retriable', next_retry_at = NULL,
            error_message = 'ยืนยันโดยผู้ใช้ว่าไม่พบโพสต์บนแพลตฟอร์ม -- พร้อมลองใหม่'
        WHERE id = $1 AND status = 'needs_review';
      `,
      [jobId],
    );

    if (updated.rowCount === 0) {
      await client.query("ROLLBACK");
      return { outcome: "conflict", currentStatus: job.status };
    }

    const scheduledPostId = Number(job.scheduled_post_id);

    const eventId = await logEvent(client, {
      scheduledPostId,
      tenantId,
      eventType: "manual_action",
      detail: {
        actorUserId,
        action: "confirmed_not_posted",
        jobId,
        previousStatus: "needs_review",
        nextStatus: "failed",
        reason: "Owner manually verified no post exists on the platform; marked retriable, not retried automatically",
      },
    });

    await reopenScheduleIfTerminal(client, scheduledPostId);

    await client.query("COMMIT");

    await notifySafely(async () => {
      const context = await getScheduleNotificationContext(tenantId, scheduledPostId);
      if (!context) return;

      await createNotification(db, {
        tenantId,
        data: { type: "schedule_confirmed_not_posted", pageName: context.pageName },
        targetUrl: `/app/agenda-cmo/${scheduledPostId}`,
        scheduledPostId,
        socialAccountId: context.socialAccountId,
        dedupKey: `schedule_confirmed_not_posted:${scheduledPostId}:${eventId}`,
      });
    });

    const postGroup = await db.query<{ post_group_id: string }>(
      `SELECT post_group_id FROM studio_scheduled_posts WHERE id = $1;`,
      [scheduledPostId],
    );

    if (postGroup.rows[0]?.post_group_id) {
      await finalizeScheduleAggregate({
        scheduledPostId,
        tenantId,
        postGroupId: Number(postGroup.rows[0].post_group_id),
        workerId,
      });
    }

    return { outcome: "confirmed" };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export type ManualRetryResult =
  | { outcome: "attempted"; jobOutcome: string }
  | { outcome: "not_eligible"; currentStatus: string }
  | { outcome: "consent_invalid"; reason: string }
  | { outcome: "not_found" };

// Manual "ลองใหม่" -- Round 5 corrective decision: reuses
// attemptChannelPublish EXACTLY as the automatic sweep does, same
// attempt_count < 3 cap, same next_retry_at backoff gate, same
// retry_disposition = 'retriable' requirement, same exclusion of
// 'needs_review' (its claim predicate never matches that status). This
// means a manual click during an active backoff wait, or past the
// 3-attempt cap, is a clean no-op ("not_eligible") rather than a
// bypass -- disclosed, deliberate consistency with the automatic path,
// not an oversight.
export async function manualRetryJob(
  tenantId: number,
  jobId: number,
  actorUserId: number,
  appBaseUrl: string,
  workerId: string,
): Promise<ManualRetryResult> {
  const jobRow = await db.query<{
    id: string;
    tenant_id: string;
    status: string;
    social_account_id: string;
    caption: string | null;
    scheduled_post_id: string | null;
    scheduled_post_status: string | null;
    scheduled_post_studio_asset_id: string | null;
    scheduled_post_scheduled_at: string | null;
    auto_publish_consent_fingerprint: string | null;
    auto_publish_consent_timezone: string | null;
    auto_publish_consent_version: string | null;
    platform: "facebook" | "instagram";
    page_id: string;
    access_token_ciphertext: string;
    access_token_iv: string;
    file_url: string | null;
    asset_type: "image" | "video" | null;
    post_group_id: string | null;
  }>(
    `
      SELECT pj.id, pj.tenant_id, pj.status, pj.social_account_id, pj.caption,
             ssp.id AS scheduled_post_id, ssp.status AS scheduled_post_status,
             ssp.studio_asset_id AS scheduled_post_studio_asset_id,
             ssp.scheduled_at AS scheduled_post_scheduled_at,
             ssp.auto_publish_consent_fingerprint, ssp.auto_publish_consent_timezone,
             ssp.auto_publish_consent_version,
             sa.platform, sa.page_id, sa.access_token_ciphertext, sa.access_token_iv,
             asset.file_url, asset.type AS asset_type,
             pj.post_group_id
      FROM publishing_jobs pj
      JOIN social_accounts sa ON sa.id = pj.social_account_id
      LEFT JOIN studio_scheduled_posts ssp ON ssp.post_group_id = pj.post_group_id AND ssp.tenant_id = pj.tenant_id
      LEFT JOIN studio_assets asset ON asset.id = ssp.studio_asset_id
      WHERE pj.id = $1 AND pj.tenant_id = $2;
    `,
    [jobId, tenantId],
  );

  const row = jobRow.rows[0];

  if (!row || !row.scheduled_post_id) {
    return { outcome: "not_found" };
  }

  const scheduledPostId = Number(row.scheduled_post_id);

  // Round 5 corrective audit (2026-08-28): the schedule this job belongs
  // to must itself be in a state where a retry is meaningful --
  // specifically NOT 'cancelled'. cancelSchedule only ever touches
  // studio_scheduled_posts, never the underlying publishing_jobs row, so
  // a job can still show 'failed'+retriable (retry-eligible by its OWN
  // status alone) after its schedule was already cancelled. Without this
  // check, a stale UI tab or a direct API call against that job id could
  // reach a REAL Provider call for a schedule the Owner already cancelled
  // -- exactly the class of bug this audit was asked to find. The
  // allowlist mirrors reopenScheduleIfTerminal's own FROM-states plus
  // 'publishing' (already-open, no reopen needed).
  const RETRY_ELIGIBLE_SCHEDULE_STATUSES = new Set(["publishing", "failed", "partially_failed", "needs_review"]);

  if (!row.scheduled_post_status || !RETRY_ELIGIBLE_SCHEDULE_STATUSES.has(row.scheduled_post_status)) {
    return { outcome: "not_eligible", currentStatus: row.scheduled_post_status ?? "unknown" };
  }

  // Same fingerprint re-check as post-now/reschedule -- item 9's own
  // general requirement ("ตรวจ plan/consent/fingerprint ก่อน action ที่
  // อาจโพสต์จริง") applies to every action that might reach a Provider,
  // not only the two named explicitly in item 6.
  const integrity = evaluateConsentIntegrity({
    current: {
      tenantId,
      scheduledPostId,
      studioAssetId: Number(row.scheduled_post_studio_asset_id),
      caption: row.caption,
      platform: row.platform,
      socialAccountId: Number(row.social_account_id),
      scheduledAtUtc: new Date(row.scheduled_post_scheduled_at ?? 0).toISOString(),
      timezone: row.auto_publish_consent_timezone ?? "",
      consentVersion: row.auto_publish_consent_version ?? "",
    },
    storedFingerprint: row.auto_publish_consent_fingerprint,
  });

  if (!integrity.ok) {
    return { outcome: "consent_invalid", reason: integrity.reason };
  }

  if (!row.file_url || !row.asset_type || !row.post_group_id) {
    return { outcome: "not_eligible", currentStatus: row.status };
  }

  await reopenScheduleIfTerminal(db, scheduledPostId);

  const media = await readMediaFileFromUrl(row.file_url);

  if (!media) {
    return { outcome: "not_eligible", currentStatus: row.status };
  }

  const outcome = await attemptChannelPublish({
    jobId,
    scheduledPostId,
    tenantId,
    platform: row.platform,
    pageId: row.page_id,
    pageAccessTokenCiphertext: row.access_token_ciphertext,
    pageAccessTokenIv: row.access_token_iv,
    caption: row.caption ?? "",
    fileBuffer: media.data,
    fileName: row.file_url.split("/").pop() ?? "scheduled-media",
    mimeType: media.mimeType,
    isVideo: row.asset_type === "video",
    absoluteMediaUrl: `${appBaseUrl}${row.file_url}`,
    workerId,
  });

  if (!outcome.claimed) {
    return { outcome: "not_eligible", currentStatus: row.status };
  }

  const retriedEventResult = await db.query<{ id: string }>(
    `INSERT INTO scheduled_post_events (scheduled_post_id, tenant_id, event_type, detail) VALUES ($1, $2, 'retried_manual', $3::jsonb) RETURNING id;`,
    [
      scheduledPostId,
      tenantId,
      JSON.stringify({
        actorUserId,
        jobId,
        previousStatus: row.status,
        nextStatus: outcome.outcome,
        reason: "Owner-initiated manual retry",
      }),
    ],
  );
  const retriedEventId = Number(retriedEventResult.rows[0].id);

  // Event #11 ("user triggered retry") -- distinct from whatever terminal
  // notification finalizeScheduleAggregate below fires if this retry
  // resolves the schedule, same "both fire, separate dedup keys" pattern
  // as confirmChannelPosted.
  await notifySafely(async () => {
    const context = await getScheduleNotificationContext(tenantId, scheduledPostId);
    if (!context) return;

    await createNotification(db, {
      tenantId,
      data: { type: "schedule_retried_manually", pageName: context.pageName, outcome: outcome.outcome },
      targetUrl: `/app/agenda-cmo/${scheduledPostId}`,
      scheduledPostId,
      socialAccountId: context.socialAccountId,
      dedupKey: `schedule_retried_manually:${scheduledPostId}:${retriedEventId}`,
    });
  });

  await finalizeScheduleAggregate({
    scheduledPostId,
    tenantId,
    postGroupId: Number(row.post_group_id),
    workerId,
  });

  return { outcome: "attempted", jobOutcome: outcome.outcome };
}

// Re-exported for callers that need to distinguish the sweep's own cap
// from a hypothetical future config value -- not otherwise used in this
// file (attemptChannelPublish already has this baked into its own SQL).
export { AUTO_RETRY_MAX_ATTEMPTS };
