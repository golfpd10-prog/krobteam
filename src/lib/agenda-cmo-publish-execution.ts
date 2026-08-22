import { randomBytes } from "node:crypto";

import { db } from "@/lib/db";
import { hashIdempotencyPayload, isUniqueViolationOn } from "@/lib/idempotency";
import { createNotification, getScheduleNotificationContext } from "@/lib/notifications";
import { describePublishError, publishToChannel } from "@/lib/publishing-job";
import { classifyPublishError } from "@/lib/provider-outcome-classification";
import { decryptToken } from "@/lib/token-encryption";

// Round 7 (2026-08-30): a notification failure must never roll back or
// throw out of an otherwise-successful pipeline step (requirement E11) --
// every notify*() call site in this file wraps createNotification in this
// helper instead of awaiting it bare, so a broken notifications table (or
// any other unexpected error) never surfaces as a publish-pipeline
// failure to the worker/manual-recovery caller above it.
async function notifySafely(fn: () => Promise<void>): Promise<void> {
  try {
    await fn();
  } catch {
    // Deliberately swallowed -- see the comment above.
  }
}

// post_groups.created_by / publishing_jobs.created_by are NOT NULL FKs to
// users, but studio_scheduled_posts carries no user/creator column at
// all -- confirmed with the Owner (2026-08-23) before this was written:
// attribute every auto-published post to a dedicated, per-tenant system
// user (role='owner', tenant_id required by users_role_tenant_check),
// created lazily the first time a tenant's schedule is actually
// executed, reused on every subsequent run. status='disabled' blocks
// login outright (see src/app/api/auth/login/route.ts's own status
// check, which runs BEFORE the password comparison) -- password_hash is
// therefore never actually compared against for this user, so a random
// placeholder is safe. Deterministic email per tenant so a concurrent
// double-create is caught by the existing users_email_key UNIQUE
// constraint rather than ever producing two system users for one tenant.
function systemUserEmailForTenant(tenantId: number): string {
  return `agenda-cmo-worker+${tenantId}@system.internal`;
}

type SystemUserRow = { id: string; tenant_id: string | null; role: string; status: string };

// Corrective audit (2026-08-24): the first pass looked up `WHERE email =
// $1` with no tenant scope at all. Confirmed as a real cross-tenant risk,
// not hypothetical -- signup's email validation had no domain
// restriction, so anyone could register the exact email
// agenda-cmo-worker+13@system.internal as a REAL, login-capable account
// (under their OWN tenant, since signup always creates a fresh tenant --
// see insertTenantWithUniqueSlug). The unscoped lookup would then match
// that row for ANY tenant whose id happened to be in the email, silently
// attributing that tenant's auto-published posts' created_by to a
// stranger's account, possibly under a completely different tenant_id.
// Signup now rejects the @system.internal domain outright (see
// src/app/api/auth/signup/route.ts's RESERVED_EMAIL_DOMAIN check) --
// this function's own tenant-scoped lookup + shape check is defense in
// depth for any row that predates that fix or reaches this some other
// way.
function assertLooksLikeSystemUser(row: SystemUserRow, tenantId: number): void {
  if (
    row.role !== "owner" ||
    row.status !== "disabled" ||
    row.tenant_id === null ||
    Number(row.tenant_id) !== tenantId
  ) {
    throw new Error(
      `getOrCreateSystemUserForTenant: a users row already exists at the reserved system-user email for tenant ${tenantId}, but it does not match the expected system-user shape (role/status/tenant_id) -- refusing to attribute posts to it. This indicates the email was claimed by something other than this function (a real signup, a data issue, or a manual DB edit) and needs manual investigation before auto-publish can proceed for this tenant.`,
    );
  }
}

export async function getOrCreateSystemUserForTenant(tenantId: number): Promise<number> {
  const email = systemUserEmailForTenant(tenantId);

  const existing = await db.query<SystemUserRow>(
    `SELECT id, tenant_id, role, status FROM users WHERE email = $1 AND tenant_id = $2;`,
    [email, tenantId],
  );

  if (existing.rows[0]) {
    assertLooksLikeSystemUser(existing.rows[0], tenantId);
    return Number(existing.rows[0].id);
  }

  try {
    const inserted = await db.query<{ id: string }>(
      `
        INSERT INTO users (email, password_hash, role, tenant_id, status, email_verified)
        VALUES ($1, $2, 'owner', $3, 'disabled', true)
        RETURNING id;
      `,
      [email, randomBytes(32).toString("hex"), tenantId],
    );

    return Number(inserted.rows[0].id);
  } catch (error) {
    if (!isUniqueViolationOn(error, "users_email_key")) {
      throw error;
    }

    // Either a race against another worker instance creating the SAME
    // tenant's system user (the common, benign case -- the winner's row
    // will match this tenant_id), or the email was claimed by something
    // else entirely for a DIFFERENT tenant_id (the risk this function
    // guards against) -- assertLooksLikeSystemUser distinguishes them.
    // The lookup here is deliberately NOT tenant-scoped (unlike the
    // first SELECT above): a unique-violation on email means some row
    // holds this exact email regardless of its tenant_id, and we need to
    // see that row (whichever tenant it belongs to) to correctly refuse
    // it if it doesn't belong to this tenant.
    const winner = await db.query<SystemUserRow>(
      `SELECT id, tenant_id, role, status FROM users WHERE email = $1;`,
      [email],
    );

    if (!winner.rows[0]) {
      throw error;
    }

    assertLooksLikeSystemUser(winner.rows[0], tenantId);
    return Number(winner.rows[0].id);
  }
}

// Agenda CMO auto-publish worker, Round 3 (2026-08-23): provider
// fan-out, retry, and crash recovery for a schedule the worker has
// already claimed (Round 2's claimDueSchedules). Reuses publishToChannel
// / describePublishError from publishing-job.ts verbatim -- the same
// module Post-now and the manual retry endpoint already share -- so
// there is exactly one place that ever calls Facebook/Instagram, never a
// second copy.
//
// Architecture note (confirmed with the Owner, 2026-08-23, before this
// file was written): studio_scheduled_posts is one row PER CHANNEL, not
// one row per multi-channel schedule (confirmed against the real schema
// and the architecture plan's own §1 finding: "a 3-channel schedule
// submission = 3 rows, no parent grouping row"). So THIS worker's
// "fan-out" is 1 claimed row -> 1 post_group -> 1 publishing_job -> 1
// provider call -- never N accounts per claim. "Dedupe account IDs"
// (Round 3's own instructions) is therefore a no-op for the real claim
// path in this round (a single social_account_id can't contain
// duplicates), and `partially_failed` can never be reached by
// auto-publish specifically, only by Post-now's own multi-channel
// fan-out (unchanged, untouched by this file). computeAggregateParentStatus
// below is still written and tested as a genuine N-job function (not
// hardcoded to N=1) so the precedence rules themselves are correct and
// reusable if a future round changes the claim to span multiple rows.

export const AUTO_RETRY_MAX_ATTEMPTS = 3;

// 1min, 5min base delays (architecture plan §6) indexed by the attempt
// number that just failed -- 1st failure -> 1min before attempt 2, 2nd
// failure -> 5min before attempt 3. There is deliberately NO 3rd entry:
// corrective audit (2026-08-24) removed the original 20min value after
// it was flagged as unreachable and misleading -- attemptChannelPublish
// only ever calls this function when attemptCount < AUTO_RETRY_MAX_ATTEMPTS
// (i.e. attemptCount is 1 or 2), since a 3rd failure is exhausted and
// schedules no further attempt at all (next_retry_at stays NULL). Under
// a hard 3-attempt cap, a "delay before attempt 4" can never legitimately
// exist. +/- up to 30s jitter, tested as a range (not an exact value)
// since jitter is random by design -- see round3-worker-tests.mjs's
// backoff tests.
const BACKOFF_BASE_MS = [60_000, 5 * 60_000];
const BACKOFF_JITTER_MAX_MS = 30_000;

// failedAttemptCount must be 1 or 2 in practice (see above) -- accepts
// only that range; anything else is a caller bug, not a value to guess a
// sensible fallback for.
export function computeBackoffMs(
  failedAttemptCount: 1 | 2,
  randomJitterMs: number = Math.random() * BACKOFF_JITTER_MAX_MS,
): number {
  return BACKOFF_BASE_MS[failedAttemptCount - 1] + randomJitterMs;
}

// Deterministic per schedule row -- the SAME schedule id always produces
// the SAME key, so a crash-and-resume of the same row always replays
// into the same post_groups row via the existing unique-constraint-based
// replay logic (preparePostGroupAndJobs's pattern, reused below), rather
// than a fresh UUID that a resume could never reproduce. Editing a
// schedule's content is out of this round's scope (no edit endpoint is
// touched here), so content-based key derivation (what Post-now/the
// manual schedule-creation endpoint do) isn't needed here -- the row's
// own id is already immutable and unique.
export function buildScheduleIdempotencyKey(scheduledPostId: number): string {
  return `agenda-cmo:schedule:${scheduledPostId}`;
}

export type JobStatusForAggregate =
  | "pending"
  | "retrying"
  | "posted"
  | "failed"
  | "needs_review";

export type RetryDisposition = "retriable" | "permanent" | "ambiguous" | null;

export type JobOutcomeForAggregate = {
  status: JobStatusForAggregate;
  attemptCount: number;
  retryDisposition: RetryDisposition;
};

export type ParentAggregateStatus =
  | "publishing"
  | "published"
  | "partially_failed"
  | "failed"
  | "needs_review";

// Pure function, no I/O -- general over N jobs (see this file's top
// comment for why the real auto-publish claim path only ever passes
// exactly 1). Precedence, most-blocking-first:
//   1. any 'needs_review' -> 'needs_review' (never allow a resolved-looking
//      status to hide an unconfirmed channel -- Round 3 corrective
//      requirement: parent must not imply completion)
//   2. any job still not terminal (pending/retrying, or failed with
//      retry_disposition='retriable' and attempts remaining) ->
//      'publishing' (not done yet, don't summarize as a permanent
//      failure before the retry rules finish -- see Round 3's own
//      explicit requirement)
//   3. every job 'posted' -> 'published'
//   4. every job exhausted-'failed' -> 'failed'
//   5. otherwise (a genuine posted+exhausted-failed mix) -> 'partially_failed'
// Deterministic and idempotent: calling this again with the same job list
// always returns the same result -- no hidden state, no clock reads.
// "Retries remaining" is now determined by retry_disposition (an
// explicit classification), never by attempt_count alone -- corrective
// audit (2026-08-24): the first pass fabricated attempt_count=3 for a
// permanent failure specifically so this same attempt_count<3 check
// would treat it as exhausted; retry_disposition removes the need for
// that fabrication entirely.
export function computeAggregateParentStatus(
  jobs: JobOutcomeForAggregate[],
): ParentAggregateStatus {
  if (jobs.length === 0) {
    // No job exists at all for this group yet -- treat as still in
    // progress rather than asserting; callers only invoke this once at
    // least one job row exists.
    return "publishing";
  }

  if (jobs.some((job) => job.status === "needs_review")) {
    return "needs_review";
  }

  const stillOpen = jobs.some(
    (job) =>
      job.status === "pending" ||
      job.status === "retrying" ||
      (job.status === "failed" &&
        job.retryDisposition === "retriable" &&
        job.attemptCount < AUTO_RETRY_MAX_ATTEMPTS),
  );

  if (stillOpen) {
    return "publishing";
  }

  const postedCount = jobs.filter((job) => job.status === "posted").length;
  const failedCount = jobs.filter((job) => job.status === "failed").length;

  if (postedCount === jobs.length) {
    return "published";
  }

  if (failedCount === jobs.length) {
    return "failed";
  }

  return "partially_failed";
}

// Round 7 (2026-08-30): now RETURNING id -- notification hook sites derive
// their dedup_key from this specific event row's id, so a genuinely new
// occurrence of the same event_type for the same schedule (e.g. 'failed'
// reached a second time after a manual retry) gets its own distinct key
// rather than colliding with the earlier notification.
async function logEvent(params: {
  scheduledPostId: number;
  tenantId: number;
  eventType: string;
  detail: Record<string, unknown>;
}): Promise<number> {
  const result = await db.query<{ id: string }>(
    `INSERT INTO scheduled_post_events (scheduled_post_id, tenant_id, event_type, detail) VALUES ($1, $2, $3, $4::jsonb) RETURNING id;`,
    [params.scheduledPostId, params.tenantId, params.eventType, JSON.stringify(params.detail)],
  );

  return Number(result.rows[0].id);
}

export type PreparedPostGroup = {
  postGroupId: number;
  jobId: number;
  resumed: boolean;
};

// Reuses publishing/post/route.ts's preparePostGroupAndJobs pattern
// exactly (one transaction, one checked-out client, unique-violation ->
// rollback -> read-the-winner) -- the one structural difference is the
// idempotency key: deterministic from the schedule row (see above)
// instead of a client-supplied UUID, and exactly one publishing_jobs row
// (this schedule's own social_account_id) instead of N.
//
// "resumed: true" means an existing post_groups/publishing_jobs pair was
// found (this is the SAME schedule row being processed again -- a
// worker crash-and-restart, or the stale-'publishing' recovery sweep) --
// the caller must NOT treat this as a fresh execution; no new provider
// call happens here, that's attemptChannelPublish's job, and it already
// no-ops on a job that isn't in a claimable state (e.g. already
// 'posted').
export async function preparePostGroupForSchedule(params: {
  scheduledPostId: number;
  tenantId: number;
  socialAccountId: number;
  studioAssetId: number | null;
  caption: string | null;
  mediaUrl: string;
  mediaType: "image" | "video";
  createdBy: number;
}): Promise<PreparedPostGroup> {
  const idempotencyKey = buildScheduleIdempotencyKey(params.scheduledPostId);
  const payloadHash = hashIdempotencyPayload({
    scheduledPostId: params.scheduledPostId,
    socialAccountId: params.socialAccountId,
    caption: params.caption,
    mediaUrl: params.mediaUrl,
    mediaType: params.mediaType,
  });

  const client = await db.connect();

  try {
    await client.query("BEGIN");

    let postGroupId: number;

    try {
      const groupResult = await client.query<{ id: string }>(
        `
          INSERT INTO post_groups (
            tenant_id, caption, media_url, media_type, created_by,
            studio_asset_id, idempotency_key, payload_hash
          )
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
          RETURNING id;
        `,
        [
          params.tenantId,
          params.caption,
          params.mediaUrl,
          params.mediaType,
          params.createdBy,
          params.studioAssetId,
          idempotencyKey,
          payloadHash,
        ],
      );

      postGroupId = Number(groupResult.rows[0].id);
    } catch (insertError) {
      await client.query("ROLLBACK");

      if (
        !isUniqueViolationOn(insertError, "post_groups_tenant_idempotency_key_unique")
      ) {
        throw insertError;
      }

      const existingGroup = await db.query<{ id: string; payload_hash: string | null }>(
        `SELECT id, payload_hash FROM post_groups WHERE tenant_id = $1 AND idempotency_key = $2;`,
        [params.tenantId, idempotencyKey],
      );

      const existing = existingGroup.rows[0];

      if (!existing) {
        // Lost the race, but the winner's row is somehow gone by the
        // time we look -- should not happen (nothing in this pipeline
        // deletes a post_groups row), but fail loudly rather than
        // silently creating a duplicate.
        throw insertError;
      }

      if (existing.payload_hash !== payloadHash) {
        // Same schedule id, different content -- can only happen if
        // something outside this round's scope edited the schedule
        // between attempts (no edit endpoint is touched by Round 3).
        // Surfaced as a hard error rather than silently posting
        // mismatched content.
        throw new Error(
          `preparePostGroupForSchedule: idempotency key ${idempotencyKey} already exists with different content (payload_hash mismatch) -- refusing to reuse or duplicate it.`,
        );
      }

      const existingJob = await db.query<{ id: string }>(
        `SELECT id FROM publishing_jobs WHERE post_group_id = $1 LIMIT 1;`,
        [Number(existing.id)],
      );

      if (!existingJob.rows[0]) {
        // The group exists but its one job doesn't -- a prior crash
        // landed between the group INSERT and the job INSERT inside the
        // SAME transaction below, which should be impossible (both are
        // in one transaction, so either both commit or neither does).
        // Fail loudly; this would indicate the transaction guarantee
        // itself was violated.
        throw new Error(
          `preparePostGroupForSchedule: post_groups row ${existing.id} exists with no publishing_jobs row -- invariant violated.`,
        );
      }

      return {
        postGroupId: Number(existing.id),
        jobId: Number(existingJob.rows[0].id),
        resumed: true,
      };
    }

    const jobResult = await client.query<{ id: string }>(
      `
        INSERT INTO publishing_jobs (
          tenant_id, social_account_id, post_group_id, caption, media_url,
          media_type, status, created_by
        )
        VALUES ($1, $2, $3, $4, $5, $6, 'pending', $7)
        RETURNING id;
      `,
      [
        params.tenantId,
        params.socialAccountId,
        postGroupId,
        params.caption,
        params.mediaUrl,
        params.mediaType,
        params.createdBy,
      ],
    );

    await client.query("COMMIT");

    return {
      postGroupId,
      jobId: Number(jobResult.rows[0].id),
      resumed: false,
    };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export type ChannelAttemptOutcome =
  | { claimed: false }
  | { claimed: true; outcome: "posted"; externalPostId: string }
  | { claimed: true; outcome: "needs_review" }
  | { claimed: true; outcome: "failed_permanent" }
  | { claimed: true; outcome: "failed_retry_scheduled"; nextRetryAt: string }
  | { claimed: true; outcome: "failed_exhausted" };

// The one place a job actually gets attempted, whether this is the
// job's FIRST attempt (called right after preparePostGroupForSchedule)
// or an automatic retry (called by the retry sweep) or a resume after a
// crash (called by the stale-'publishing' recovery sweep) -- all three
// paths funnel through this same atomic claim + call + classify +
// record sequence, so "two workers can never call the provider twice for
// the same job" is a single structural guarantee, not three separately-
// maintained ones.
//
// Corrective audit (2026-08-24), TWO-PHASE claim -- closes a real
// duplicate-post risk in the first pass, where a single UPDATE both
// claimed the job AND incremented attempt_count, so a process crash
// during the provider call left no way to tell "never actually called
// the provider" apart from "provider was called, outcome unknown" (both
// looked identical: status='retrying', attempt_count already bumped).
//
// Phase 1 (claim): status -> 'retrying', retry_claimed_at = NOW(). Reuses
// 'retrying' as the universal in-flight state for both a first attempt
// (from 'pending') and a subsequent retry (from 'failed' with
// retry_disposition='retriable' and attempts remaining) -- same meaning
// the existing manual-retry endpoint already gives it. attempt_count is
// NOT touched here.
//
// Phase 2 (provider-call marker): ONE atomic UPDATE sets
// provider_call_started_at = NOW() AND increments attempt_count,
// immediately before publishToChannel() is called. This is the durable,
// committed signal a stale-claim sweep uses to tell the two crash
// windows apart:
//   - crash between phase 1 and phase 2: provider_call_started_at is
//     still NULL, attempt_count was never incremented -- nothing was
//     attempted, safe to simply retry (see recoverStaleJobClaims).
//   - crash during/after phase 2 (provider call in flight, or resolved
//     but the process died before this function's own outcome UPDATE
//     ran): provider_call_started_at is set -- the provider may have
//     already created the post. recoverStaleJobClaims sends this
//     straight to 'needs_review' and NEVER reverts it to a retryable
//     'failed', full stop -- a duplicate real post is a worse outcome
//     than a false-positive needs_review, so this deliberately errs
//     toward the safer, more conservative classification.
export async function attemptChannelPublish(params: {
  jobId: number;
  scheduledPostId: number;
  tenantId: number;
  platform: "facebook" | "instagram";
  pageId: string;
  pageAccessTokenCiphertext: string;
  pageAccessTokenIv: string;
  caption: string;
  fileBuffer: Buffer;
  fileName: string;
  mimeType: string;
  isVideo: boolean;
  absoluteMediaUrl: string;
  workerId: string;
}): Promise<ChannelAttemptOutcome> {
  const claim = await db.query(
    `
      UPDATE publishing_jobs
      SET status = 'retrying', retry_claimed_at = NOW()
      WHERE id = $1
        AND (
          status = 'pending'
          OR (status = 'failed' AND retry_disposition = 'retriable' AND attempt_count < $2 AND (next_retry_at IS NULL OR next_retry_at <= NOW()))
        )
      RETURNING id;
    `,
    [params.jobId, AUTO_RETRY_MAX_ATTEMPTS],
  );

  if (claim.rowCount === 0) {
    return { claimed: false };
  }

  // Phase 2: durable marker + the ONLY place attempt_count is
  // incremented, written in one atomic statement immediately before the
  // real network call. If the process dies right after this commits but
  // before publishToChannel() resolves, attempt_count correctly reflects
  // that a real attempt happened (or is happening), and
  // provider_call_started_at correctly flags that outcome as unconfirmed.
  const started = await db.query<{ attempt_count: number }>(
    `
      UPDATE publishing_jobs
      SET attempt_count = attempt_count + 1, provider_call_started_at = NOW()
      WHERE id = $1 AND status = 'retrying'
      RETURNING attempt_count;
    `,
    [params.jobId],
  );

  const attemptCount = started.rows[0].attempt_count;

  await logEvent({
    scheduledPostId: params.scheduledPostId,
    tenantId: params.tenantId,
    eventType: "channel_attempted",
    detail: { jobId: params.jobId, platform: params.platform, attemptCount, workerId: params.workerId },
  });

  const pageAccessToken = decryptToken(
    params.pageAccessTokenCiphertext,
    params.pageAccessTokenIv,
  );

  try {
    const result = await publishToChannel({
      platform: params.platform,
      pageId: params.pageId,
      pageAccessToken,
      caption: params.caption,
      fileBuffer: params.fileBuffer,
      fileName: params.fileName,
      mimeType: params.mimeType,
      isVideo: params.isVideo,
      absoluteMediaUrl: params.absoluteMediaUrl,
    });

    if (result.outcome === "processing") {
      // TikTok Content async processing (2026-09-03) is NOT wired into
      // the Agenda CMO auto-publish worker -- deliberately out of scope
      // (TikTok schedules are already hard-blocked at createScheduledPost,
      // studio-schedule.ts), and this worker is itself fully dormant (no
      // cron trigger, kill switch defaults to 'disabled', see
      // system_settings). This whole function should be unreachable for
      // platform='tiktok' today. Thrown (not silently ignored) so a
      // future change that DID start routing TikTok through this worker
      // without updating it for the async outcome fails loudly via the
      // existing retry/needs_review classification below, rather than
      // being misrecorded as a plain failure.
      throw new Error(
        "attemptChannelPublish: TikTok's 'processing' outcome is not supported by the Agenda CMO worker yet",
      );
    }

    const externalPostId = result.externalPostId;

    await db.query(
      `
        UPDATE publishing_jobs
        SET status = 'posted', facebook_post_id = $1, posted_at = NOW(),
            error_message = NULL, retry_claimed_at = NULL, provider_call_started_at = NULL
        WHERE id = $2 AND status = 'retrying';
      `,
      [externalPostId, params.jobId],
    );

    await logEvent({
      scheduledPostId: params.scheduledPostId,
      tenantId: params.tenantId,
      eventType: "channel_published",
      detail: { jobId: params.jobId, platform: params.platform, attemptCount, workerId: params.workerId },
    });

    return { claimed: true, outcome: "posted", externalPostId };
  } catch (error) {
    const classification = classifyPublishError(error);
    const message = describePublishError(params.platform, error);

    if (classification === "ambiguous") {
      await db.query(
        `
          UPDATE publishing_jobs
          SET status = 'needs_review', error_message = $1, retry_disposition = 'ambiguous',
              retry_claimed_at = NULL, provider_call_started_at = NULL
          WHERE id = $2 AND status = 'retrying';
        `,
        [message, params.jobId],
      );

      await logEvent({
        scheduledPostId: params.scheduledPostId,
        tenantId: params.tenantId,
        eventType: "channel_needs_review",
        detail: { jobId: params.jobId, platform: params.platform, attemptCount, workerId: params.workerId },
      });

      return { claimed: true, outcome: "needs_review" };
    }

    if (classification === "permanent") {
      // attempt_count is left exactly as incremented above (the real
      // number of attempts, 1 in the overwhelmingly common case) --
      // corrective audit (2026-08-24) removed the earlier "fabricate
      // attempt_count = 3" trick. retry_disposition = 'permanent' alone
      // is what excludes this job from the retry sweep now.
      await db.query(
        `
          UPDATE publishing_jobs
          SET status = 'failed', error_message = $1, retry_disposition = 'permanent',
              next_retry_at = NULL, retry_claimed_at = NULL, provider_call_started_at = NULL
          WHERE id = $2 AND status = 'retrying';
        `,
        [message, params.jobId],
      );

      await logEvent({
        scheduledPostId: params.scheduledPostId,
        tenantId: params.tenantId,
        eventType: "channel_failed",
        detail: { jobId: params.jobId, platform: params.platform, attemptCount, reason: "permanent", workerId: params.workerId },
      });

      return { claimed: true, outcome: "failed_permanent" };
    }

    // classification === "retriable"
    if (attemptCount < AUTO_RETRY_MAX_ATTEMPTS) {
      const backoffMs = computeBackoffMs(attemptCount as 1 | 2);
      const nextRetryAt = new Date(Date.now() + backoffMs);

      await db.query(
        `
          UPDATE publishing_jobs
          SET status = 'failed', error_message = $1, retry_disposition = 'retriable', next_retry_at = $2,
              retry_claimed_at = NULL, provider_call_started_at = NULL
          WHERE id = $3 AND status = 'retrying';
        `,
        [message, nextRetryAt.toISOString(), params.jobId],
      );

      await logEvent({
        scheduledPostId: params.scheduledPostId,
        tenantId: params.tenantId,
        eventType: "channel_retry_scheduled",
        detail: {
          jobId: params.jobId,
          platform: params.platform,
          attemptCount,
          nextRetryAt: nextRetryAt.toISOString(),
          backoffMs,
          workerId: params.workerId,
        },
      });

      return { claimed: true, outcome: "failed_retry_scheduled", nextRetryAt: nextRetryAt.toISOString() };
    }

    // Retriable in principle, but the 3-attempt cap is exhausted.
    // retry_disposition is still 'retriable' (the classification of THIS
    // failure was genuinely a confirmed not-posted outcome) -- it's
    // attempt_count reaching the cap, not the disposition, that stops
    // this from being picked up again. Kept accurate rather than
    // rewritten to something like 'exhausted', since retry_disposition
    // describes the FAILURE, and attempt_count independently describes
    // how many times it's been tried -- conflating the two into one
    // field is exactly the kind of fabrication this audit removed.
    await db.query(
      `
        UPDATE publishing_jobs
        SET status = 'failed', error_message = $1, retry_disposition = 'retriable', next_retry_at = NULL,
            retry_claimed_at = NULL, provider_call_started_at = NULL
        WHERE id = $2 AND status = 'retrying';
      `,
      [message, params.jobId],
    );

    await logEvent({
      scheduledPostId: params.scheduledPostId,
      tenantId: params.tenantId,
      eventType: "channel_failed",
      detail: { jobId: params.jobId, platform: params.platform, attemptCount, reason: "retries_exhausted", workerId: params.workerId },
    });

    return { claimed: true, outcome: "failed_exhausted" };
  }
}

export type FinalizeResult = {
  terminal: boolean;
  aggregate: ParentAggregateStatus;
};

// Idempotent by construction: re-running this against the same
// post_group_id after it has already reached a terminal parent status
// that isn't 'needs_review' is a no-op (the UPDATE's WHERE clause only
// matches status IN ('publishing', 'needs_review'), so a second call
// finds nothing to update and returns the same aggregate it would have
// computed either way).
//
// Round 5 (2026-08-27) widened the WHERE clause to also match FROM
// 'needs_review' -- previously 'publishing' only. Reason: once a
// schedule's aggregate reaches 'needs_review' (Round 3), it's a real,
// stored status, not a transient one -- but resolving the ambiguous job
// (Round 5's manual confirm-posted/confirm-not-posted actions,
// agenda-cmo-manual-recovery.ts) needs this function to be able to
// re-settle the schedule a SECOND time once that job's own status
// changes. Callers that reopen an already-terminal ('failed'/
// 'partially_failed') schedule back to 'publishing' first (see
// reopenScheduleIfTerminal in agenda-cmo-manual-recovery.ts) still rely
// on the original 'publishing' branch; 'needs_review' is the one
// terminal-ish status that can transition again WITHOUT that reopen
// step, since a manual resolution of its own blocking job is itself the
// trigger.
export async function finalizeScheduleAggregate(params: {
  scheduledPostId: number;
  tenantId: number;
  postGroupId: number;
  workerId: string;
}): Promise<FinalizeResult> {
  const jobsResult = await db.query<{
    status: JobStatusForAggregate;
    attempt_count: number;
    retry_disposition: RetryDisposition;
  }>(
    `SELECT status, attempt_count, retry_disposition FROM publishing_jobs WHERE post_group_id = $1;`,
    [params.postGroupId],
  );

  const jobs: JobOutcomeForAggregate[] = jobsResult.rows.map((row) => ({
    status: row.status,
    attemptCount: row.attempt_count,
    retryDisposition: row.retry_disposition,
  }));

  const aggregate = computeAggregateParentStatus(jobs);

  if (aggregate === "publishing") {
    return { terminal: false, aggregate };
  }

  // Corrective audit, Round 7 (2026-08-31): "AND status IS DISTINCT FROM
  // $1" added -- root-cause fix for the disclosed needs_review-self-
  // transition risk. Before this, a needs_review aggregate re-evaluating
  // to needs_review AGAIN (schedule already at 'needs_review', nothing
  // about ITS OWN value changing) still matched the WHERE clause via the
  // 'needs_review' branch, writing the SAME value and firing a fresh
  // audit event + notification for no real change. This condition makes
  // the UPDATE (and therefore the audit event + notification below) only
  // fire on a genuine value change: 'publishing' -> needs_review/
  // published/failed/partially_failed always qualifies (a real
  // transition), and needs_review -> needs_review is now correctly
  // suppressed as a no-op. A schedule that's genuinely reopened and
  // retried (reopenScheduleIfTerminal resets it to 'publishing' first)
  // and lands back on needs_review still fires -- that IS a real,
  // distinct value change ('publishing' -> 'needs_review'), exactly the
  // "edited/retried for real" case the audit says must still notify.
  const updated = await db.query(
    `
      UPDATE studio_scheduled_posts
      SET status = $1, completed_at = NOW()
      WHERE id = $2 AND status IN ('publishing', 'needs_review') AND status IS DISTINCT FROM $1;
    `,
    [aggregate, params.scheduledPostId],
  );

  if (updated.rowCount && updated.rowCount > 0) {
    const eventId = await logEvent({
      scheduledPostId: params.scheduledPostId,
      tenantId: params.tenantId,
      eventType: aggregate === "partially_failed" ? "publishing_partially_failed" : "publishing_completed",
      detail: { aggregateStatus: aggregate, jobCount: jobs.length, workerId: params.workerId },
    });

    // Covers 4 of the 11 required events (schedule_published,
    // schedule_partially_failed, schedule_failed, schedule_needs_review)
    // from ONE hook, regardless of whether the automatic worker or a
    // manual-recovery action (confirm-posted/confirm-not-posted/manual
    // retry) triggered this settle -- both paths funnel through this same
    // function. dedup_key is tied to the fresh scheduled_post_events row
    // just inserted above, which only happens once per real UPDATE
    // (guarded by the WHERE clause / rowCount check), so a crash-retry of
    // the SAME settle never double-notifies for the three terminal
    // aggregates (published/failed/partially_failed, which can each only
    // be reached once per schedule lifetime absent an explicit reopen).
    // needs_review is a disclosed exception -- see this function's own
    // Round 5 comment on why its WHERE clause allows a self-transition;
    // a crash between this INSERT and the notification below could in
    // theory produce an extra (still contextually correct, non-corrupting)
    // needs_review notification on retry. Documented, not solved here.
    await notifySafely(async () => {
      const context = await getScheduleNotificationContext(params.tenantId, params.scheduledPostId);
      if (!context) return;

      const targetUrl = `/app/agenda-cmo/${params.scheduledPostId}`;
      const dedupKey = `schedule_finalize:${params.scheduledPostId}:${eventId}`;

      if (aggregate === "published") {
        await createNotification(db, {
          tenantId: params.tenantId,
          data: { type: "schedule_published", pageName: context.pageName },
          targetUrl,
          scheduledPostId: params.scheduledPostId,
          socialAccountId: context.socialAccountId,
          dedupKey,
        });
      } else if (aggregate === "partially_failed") {
        const failedCount = jobs.filter((job) => job.status === "failed").length;
        await createNotification(db, {
          tenantId: params.tenantId,
          data: {
            type: "schedule_partially_failed",
            pageName: context.pageName,
            failedCount,
            totalCount: jobs.length,
          },
          targetUrl,
          scheduledPostId: params.scheduledPostId,
          socialAccountId: context.socialAccountId,
          dedupKey,
        });
      } else if (aggregate === "failed") {
        await createNotification(db, {
          tenantId: params.tenantId,
          data: { type: "schedule_failed", pageName: context.pageName },
          targetUrl,
          scheduledPostId: params.scheduledPostId,
          socialAccountId: context.socialAccountId,
          dedupKey,
        });
      } else if (aggregate === "needs_review") {
        await createNotification(db, {
          tenantId: params.tenantId,
          data: { type: "schedule_needs_review", pageName: context.pageName },
          targetUrl,
          scheduledPostId: params.scheduledPostId,
          socialAccountId: context.socialAccountId,
          dedupKey,
        });
      }
    });
  }

  return { terminal: true, aggregate };
}
