import { randomBytes } from "node:crypto";

import { db } from "@/lib/db";
import { hashIdempotencyPayload, isUniqueViolationOn } from "@/lib/idempotency";
import { describePublishError, publishToChannel } from "@/lib/publishing-job";
import { classifyPublishError } from "@/lib/provider-outcome-classification";
import { decryptToken } from "@/lib/token-encryption";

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

export async function getOrCreateSystemUserForTenant(tenantId: number): Promise<number> {
  const email = systemUserEmailForTenant(tenantId);

  const existing = await db.query<{ id: string }>(
    `SELECT id FROM users WHERE email = $1;`,
    [email],
  );

  if (existing.rows[0]) {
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

    // Lost a create race against another worker instance -- read the
    // winner's row instead of erroring.
    const winner = await db.query<{ id: string }>(
      `SELECT id FROM users WHERE email = $1;`,
      [email],
    );

    if (!winner.rows[0]) {
      throw error;
    }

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

// 1min, 5min, 20min base delays (architecture plan §6) indexed by the
// attempt number that just failed (1st failure -> 1min before attempt 2,
// 2nd failure -> 5min before attempt 3; a 3rd failure never schedules
// another attempt, see attemptChannelPublish). +/- up to 30s jitter,
// tested as a range (not an exact value) since jitter is random by
// design -- see round3-worker-tests.mjs's backoff tests.
const BACKOFF_BASE_MS = [60_000, 5 * 60_000, 20 * 60_000];
const BACKOFF_JITTER_MAX_MS = 30_000;

export function computeBackoffMs(
  failedAttemptCount: number,
  randomJitterMs: number = Math.random() * BACKOFF_JITTER_MAX_MS,
): number {
  const index = Math.min(
    Math.max(failedAttemptCount, 1) - 1,
    BACKOFF_BASE_MS.length - 1,
  );

  return BACKOFF_BASE_MS[index] + randomJitterMs;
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

export type JobOutcomeForAggregate = {
  status: JobStatusForAggregate;
  attemptCount: number;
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
//      retries remaining) -> 'publishing' (not done yet, don't summarize
//      as a permanent failure before the retry rules finish -- see
//      Round 3's own explicit requirement)
//   3. every job 'posted' -> 'published'
//   4. every job exhausted-'failed' -> 'failed'
//   5. otherwise (a genuine posted+exhausted-failed mix) -> 'partially_failed'
// Deterministic and idempotent: calling this again with the same job list
// always returns the same result -- no hidden state, no clock reads.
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
      (job.status === "failed" && job.attemptCount < AUTO_RETRY_MAX_ATTEMPTS),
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

async function logEvent(params: {
  scheduledPostId: number;
  tenantId: number;
  eventType: string;
  detail: Record<string, unknown>;
}): Promise<void> {
  await db.query(
    `INSERT INTO scheduled_post_events (scheduled_post_id, tenant_id, event_type, detail) VALUES ($1, $2, $3, $4::jsonb);`,
    [params.scheduledPostId, params.tenantId, params.eventType, JSON.stringify(params.detail)],
  );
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
// Claim reuses 'retrying' as the universal in-flight state for BOTH a
// first attempt (from 'pending') and a subsequent retry (from 'failed'
// with attempts remaining) -- publishing_jobs.status has no separate
// "attempting" value, and 'retrying' already means exactly this
// ("provider call in flight for this job right now") for the existing
// manual-retry endpoint. attempt_count increments as PART of the claim
// (not after the outcome resolves) -- same reasoning as
// marketing-workflow-retry.ts: a crash between the claim and the outcome
// UPDATE must still count as a real attempt on resume, not be retried
// for free.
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
  const claim = await db.query<{ attempt_count: number }>(
    `
      UPDATE publishing_jobs
      SET status = 'retrying', attempt_count = attempt_count + 1, retry_claimed_at = NOW()
      WHERE id = $1
        AND (
          status = 'pending'
          OR (status = 'failed' AND attempt_count < $2 AND (next_retry_at IS NULL OR next_retry_at <= NOW()))
        )
      RETURNING attempt_count;
    `,
    [params.jobId, AUTO_RETRY_MAX_ATTEMPTS],
  );

  if (claim.rowCount === 0) {
    return { claimed: false };
  }

  const attemptCount = claim.rows[0].attempt_count;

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
    const { externalPostId } = await publishToChannel({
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

    await db.query(
      `
        UPDATE publishing_jobs
        SET status = 'posted', facebook_post_id = $1, posted_at = NOW(),
            error_message = NULL, retry_claimed_at = NULL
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
          SET status = 'needs_review', error_message = $1, retry_claimed_at = NULL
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
      // Deliberately forced to the attempt cap even though only one real
      // attempt happened this time -- see this column's own migration
      // comment for why: it excludes this job from the retry sweep's
      // "attempt_count < 3" predicate without a second column. A
      // permanent failure is never eligible for auto-retry regardless of
      // how many attempts were actually made.
      await db.query(
        `
          UPDATE publishing_jobs
          SET status = 'failed', error_message = $1, attempt_count = GREATEST(attempt_count, $2),
              next_retry_at = NULL, retry_claimed_at = NULL
          WHERE id = $3 AND status = 'retrying';
        `,
        [message, AUTO_RETRY_MAX_ATTEMPTS, params.jobId],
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
      const backoffMs = computeBackoffMs(attemptCount);
      const nextRetryAt = new Date(Date.now() + backoffMs);

      await db.query(
        `
          UPDATE publishing_jobs
          SET status = 'failed', error_message = $1, next_retry_at = $2, retry_claimed_at = NULL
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
    await db.query(
      `
        UPDATE publishing_jobs
        SET status = 'failed', error_message = $1, next_retry_at = NULL, retry_claimed_at = NULL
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
// post_group_id after it has already reached a terminal parent status is
// a no-op (the UPDATE's WHERE clause only matches status = 'publishing',
// so a second call finds nothing to update and returns the same
// aggregate it would have computed either way).
export async function finalizeScheduleAggregate(params: {
  scheduledPostId: number;
  tenantId: number;
  postGroupId: number;
  workerId: string;
}): Promise<FinalizeResult> {
  const jobsResult = await db.query<{ status: JobStatusForAggregate; attempt_count: number }>(
    `SELECT status, attempt_count FROM publishing_jobs WHERE post_group_id = $1;`,
    [params.postGroupId],
  );

  const jobs: JobOutcomeForAggregate[] = jobsResult.rows.map((row) => ({
    status: row.status,
    attemptCount: row.attempt_count,
  }));

  const aggregate = computeAggregateParentStatus(jobs);

  if (aggregate === "publishing") {
    return { terminal: false, aggregate };
  }

  const updated = await db.query(
    `
      UPDATE studio_scheduled_posts
      SET status = $1, completed_at = NOW()
      WHERE id = $2 AND status = 'publishing';
    `,
    [aggregate, params.scheduledPostId],
  );

  if (updated.rowCount && updated.rowCount > 0) {
    await logEvent({
      scheduledPostId: params.scheduledPostId,
      tenantId: params.tenantId,
      eventType: aggregate === "partially_failed" ? "publishing_partially_failed" : "publishing_completed",
      detail: { aggregateStatus: aggregate, jobCount: jobs.length, workerId: params.workerId },
    });
  }

  return { terminal: true, aggregate };
}
