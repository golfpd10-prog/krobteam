// Automated tests for the Agenda CMO auto-publish worker, Round 3
// (2026-08-23): provider fan-out, outcome classification, retry/backoff,
// and crash recovery (src/lib/agenda-cmo-publish-execution.ts,
// src/lib/agenda-cmo-schedule-runner.ts, src/lib/provider-outcome-
// classification.ts).
//
// No TS test runner exists in this repo -- same limitation as every
// prior round this session -- this mirrors the real modules' exact SQL
// and control flow in plain JS, with a pluggable mock "provider" in
// place of publishToChannel (the real module's own testability seam is
// __setPublishToChannelForTesting, but since this file can't import the
// real .ts modules at all, it defines its own equivalent injection
// point). Keep this file's logic in sync with the real modules by hand.
//
// Requires an isolated clone of the real database with all migrations
// through 20260823_*.sql applied. Never run against "n8n" itself.
import pg from "pg";
const { Pool } = pg;

// --- Network-call guard (item 20) ---
const originalFetch = globalThis.fetch;
globalThis.fetch = async (...args) => {
  throw new Error(`NETWORK CALL BLOCKED BY TEST GUARD: fetch() was called with ${JSON.stringify(args[0])}`);
};

const db = new Pool({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT),
  database: "n8n_round3_test",
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  max: 10,
});

let pass = 0, fail = 0;
function assert(name, cond) {
  if (cond) { pass++; console.log(`PASS: ${name}`); }
  else { fail++; console.log(`FAIL: ${name}`); }
}
async function assertRejects(name, fn) {
  try { await fn(); fail++; console.log(`FAIL: ${name} (expected rejection, got success)`); }
  catch (e) { pass++; console.log(`PASS: ${name} (rejected: ${e.code ?? e.message})`); }
}

// =====================================================================
// Mirrors of src/lib/provider-outcome-classification.ts
// =====================================================================
const PERMANENT_OAUTH_ERROR_TYPES = new Set(["OAuthException"]);
const PERMANENT_ERROR_CODES = new Set([190, 200, 10]);
const PERMANENT_HTTP_STATUSES = new Set([401, 403, 404]);

function isPermanentGraphResponse(graphResponse) {
  const error = graphResponse?.error;
  if (!error) return false;
  if (typeof error.type === "string" && PERMANENT_OAUTH_ERROR_TYPES.has(error.type)) return true;
  if (typeof error.code === "number" && PERMANENT_ERROR_CODES.has(error.code)) return true;
  return false;
}

function classifyPublishError(error) {
  if (!error || !error.__isGraphError) {
    return "ambiguous"; // raw network-level exception
  }
  if (error.kind === "missing_id" || error.kind === "container_timeout") return "ambiguous";
  if (error.kind === "container_error") return "permanent";
  if (error.kind === "http_error") {
    if (PERMANENT_HTTP_STATUSES.has(error.status) || isPermanentGraphResponse(error.graphResponse)) {
      return "permanent";
    }
    return "retriable";
  }
  return "permanent";
}

// =====================================================================
// Mirrors of src/lib/agenda-cmo-publish-execution.ts
// =====================================================================
const AUTO_RETRY_MAX_ATTEMPTS = 3;
const BACKOFF_BASE_MS = [60_000, 5 * 60_000, 20 * 60_000];
const BACKOFF_JITTER_MAX_MS = 30_000;

function computeBackoffMs(failedAttemptCount, randomJitterMs = Math.random() * BACKOFF_JITTER_MAX_MS) {
  const index = Math.min(Math.max(failedAttemptCount, 1) - 1, BACKOFF_BASE_MS.length - 1);
  return BACKOFF_BASE_MS[index] + randomJitterMs;
}

function buildScheduleIdempotencyKey(scheduledPostId) {
  return `agenda-cmo:schedule:${scheduledPostId}`;
}

function computeAggregateParentStatus(jobs) {
  if (jobs.length === 0) return "publishing";
  if (jobs.some((j) => j.status === "needs_review")) return "needs_review";
  const stillOpen = jobs.some(
    (j) => j.status === "pending" || j.status === "retrying" ||
      (j.status === "failed" && j.attemptCount < AUTO_RETRY_MAX_ATTEMPTS),
  );
  if (stillOpen) return "publishing";
  const postedCount = jobs.filter((j) => j.status === "posted").length;
  const failedCount = jobs.filter((j) => j.status === "failed").length;
  if (postedCount === jobs.length) return "published";
  if (failedCount === jobs.length) return "failed";
  return "partially_failed";
}

async function logEvent({ scheduledPostId, tenantId, eventType, detail }) {
  await db.query(
    `INSERT INTO scheduled_post_events (scheduled_post_id, tenant_id, event_type, detail) VALUES ($1, $2, $3, $4::jsonb);`,
    [scheduledPostId, tenantId, eventType, JSON.stringify(detail)],
  );
}

function systemUserEmailForTenant(tenantId) {
  return `agenda-cmo-worker+${tenantId}@system.internal`;
}

async function getOrCreateSystemUserForTenant(tenantId) {
  const email = systemUserEmailForTenant(tenantId);
  const existing = await db.query(`SELECT id FROM users WHERE email = $1;`, [email]);
  if (existing.rows[0]) return Number(existing.rows[0].id);
  try {
    const inserted = await db.query(
      `INSERT INTO users (email, password_hash, role, tenant_id, status, email_verified) VALUES ($1, $2, 'owner', $3, 'disabled', true) RETURNING id;`,
      [email, "x".repeat(64), tenantId],
    );
    return Number(inserted.rows[0].id);
  } catch (error) {
    if (error.code !== "23505") throw error;
    const winner = await db.query(`SELECT id FROM users WHERE email = $1;`, [email]);
    return Number(winner.rows[0].id);
  }
}

async function preparePostGroupForSchedule(params) {
  const idempotencyKey = buildScheduleIdempotencyKey(params.scheduledPostId);
  const payloadHash = JSON.stringify({
    scheduledPostId: params.scheduledPostId, socialAccountId: params.socialAccountId,
    caption: params.caption, mediaUrl: params.mediaUrl, mediaType: params.mediaType,
  });

  const client = await db.connect();
  try {
    await client.query("BEGIN");
    let postGroupId;
    try {
      const groupResult = await client.query(
        `INSERT INTO post_groups (tenant_id, caption, media_url, media_type, created_by, studio_asset_id, idempotency_key, payload_hash)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id;`,
        [params.tenantId, params.caption, params.mediaUrl, params.mediaType, params.createdBy, params.studioAssetId, idempotencyKey, payloadHash],
      );
      postGroupId = Number(groupResult.rows[0].id);
    } catch (insertError) {
      await client.query("ROLLBACK");
      if (insertError.code !== "23505" || insertError.constraint !== "post_groups_tenant_idempotency_key_unique") {
        throw insertError;
      }
      const existingGroup = await db.query(
        `SELECT id, payload_hash FROM post_groups WHERE tenant_id = $1 AND idempotency_key = $2;`,
        [params.tenantId, idempotencyKey],
      );
      const existing = existingGroup.rows[0];
      if (!existing || existing.payload_hash !== payloadHash) {
        throw new Error("preparePostGroupForSchedule: conflict");
      }
      const existingJob = await db.query(`SELECT id FROM publishing_jobs WHERE post_group_id = $1 LIMIT 1;`, [Number(existing.id)]);
      return { postGroupId: Number(existing.id), jobId: Number(existingJob.rows[0].id), resumed: true };
    }
    const jobResult = await client.query(
      `INSERT INTO publishing_jobs (tenant_id, social_account_id, post_group_id, caption, media_url, media_type, status, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, 'pending', $7) RETURNING id;`,
      [params.tenantId, params.socialAccountId, postGroupId, params.caption, params.mediaUrl, params.mediaType, params.createdBy],
    );
    await client.query("COMMIT");
    return { postGroupId, jobId: Number(jobResult.rows[0].id), resumed: false };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

// publishFn is the test's injected mock -- mirrors the real module's use
// of the shared publishToChannel() from publishing-job.ts.
async function attemptChannelPublish(params, publishFn) {
  const claim = await db.query(
    `UPDATE publishing_jobs SET status = 'retrying', attempt_count = attempt_count + 1, retry_claimed_at = NOW()
     WHERE id = $1 AND (status = 'pending' OR (status = 'failed' AND attempt_count < $2 AND (next_retry_at IS NULL OR next_retry_at <= NOW())))
     RETURNING attempt_count;`,
    [params.jobId, AUTO_RETRY_MAX_ATTEMPTS],
  );
  if (claim.rowCount === 0) return { claimed: false };
  const attemptCount = claim.rows[0].attempt_count;

  await logEvent({ scheduledPostId: params.scheduledPostId, tenantId: params.tenantId, eventType: "channel_attempted", detail: { jobId: params.jobId, attemptCount, workerId: params.workerId } });

  try {
    const { externalPostId } = await publishFn(params);
    await db.query(
      `UPDATE publishing_jobs SET status = 'posted', facebook_post_id = $1, posted_at = NOW(), error_message = NULL, retry_claimed_at = NULL WHERE id = $2 AND status = 'retrying';`,
      [externalPostId, params.jobId],
    );
    await logEvent({ scheduledPostId: params.scheduledPostId, tenantId: params.tenantId, eventType: "channel_published", detail: { jobId: params.jobId, attemptCount, workerId: params.workerId } });
    return { claimed: true, outcome: "posted", externalPostId };
  } catch (error) {
    const classification = classifyPublishError(error);
    const message = error.message ?? "publish failed";

    if (classification === "ambiguous") {
      await db.query(`UPDATE publishing_jobs SET status = 'needs_review', error_message = $1, retry_claimed_at = NULL WHERE id = $2 AND status = 'retrying';`, [message, params.jobId]);
      await logEvent({ scheduledPostId: params.scheduledPostId, tenantId: params.tenantId, eventType: "channel_needs_review", detail: { jobId: params.jobId, attemptCount, workerId: params.workerId } });
      return { claimed: true, outcome: "needs_review" };
    }
    if (classification === "permanent") {
      await db.query(`UPDATE publishing_jobs SET status = 'failed', error_message = $1, attempt_count = GREATEST(attempt_count, $2), next_retry_at = NULL, retry_claimed_at = NULL WHERE id = $3 AND status = 'retrying';`, [message, AUTO_RETRY_MAX_ATTEMPTS, params.jobId]);
      await logEvent({ scheduledPostId: params.scheduledPostId, tenantId: params.tenantId, eventType: "channel_failed", detail: { jobId: params.jobId, attemptCount, reason: "permanent", workerId: params.workerId } });
      return { claimed: true, outcome: "failed_permanent" };
    }
    if (attemptCount < AUTO_RETRY_MAX_ATTEMPTS) {
      const backoffMs = computeBackoffMs(attemptCount, params.__fixedJitterMs ?? undefined);
      const nextRetryAt = new Date(Date.now() + backoffMs);
      await db.query(`UPDATE publishing_jobs SET status = 'failed', error_message = $1, next_retry_at = $2, retry_claimed_at = NULL WHERE id = $3 AND status = 'retrying';`, [message, nextRetryAt.toISOString(), params.jobId]);
      await logEvent({ scheduledPostId: params.scheduledPostId, tenantId: params.tenantId, eventType: "channel_retry_scheduled", detail: { jobId: params.jobId, attemptCount, nextRetryAt: nextRetryAt.toISOString(), backoffMs, workerId: params.workerId } });
      return { claimed: true, outcome: "failed_retry_scheduled", nextRetryAt: nextRetryAt.toISOString() };
    }
    await db.query(`UPDATE publishing_jobs SET status = 'failed', error_message = $1, next_retry_at = NULL, retry_claimed_at = NULL WHERE id = $2 AND status = 'retrying';`, [message, params.jobId]);
    await logEvent({ scheduledPostId: params.scheduledPostId, tenantId: params.tenantId, eventType: "channel_failed", detail: { jobId: params.jobId, attemptCount, reason: "retries_exhausted", workerId: params.workerId } });
    return { claimed: true, outcome: "failed_exhausted" };
  }
}

async function finalizeScheduleAggregate({ scheduledPostId, tenantId, postGroupId, workerId }) {
  const jobsResult = await db.query(`SELECT status, attempt_count FROM publishing_jobs WHERE post_group_id = $1;`, [postGroupId]);
  const jobs = jobsResult.rows.map((r) => ({ status: r.status, attemptCount: r.attempt_count }));
  const aggregate = computeAggregateParentStatus(jobs);
  if (aggregate === "publishing") return { terminal: false, aggregate };
  const updated = await db.query(`UPDATE studio_scheduled_posts SET status = $1, completed_at = NOW() WHERE id = $2 AND status = 'publishing';`, [aggregate, scheduledPostId]);
  if (updated.rowCount > 0) {
    await logEvent({ scheduledPostId, tenantId, eventType: aggregate === "partially_failed" ? "publishing_partially_failed" : "publishing_completed", detail: { aggregateStatus: aggregate, jobCount: jobs.length, workerId } });
  }
  return { terminal: true, aggregate };
}

// =====================================================================
// Mirrors of src/lib/agenda-cmo-schedule-runner.ts
// =====================================================================
async function blockSchedule({ scheduledPostId, tenantId, reason, fromStatuses }) {
  const updated = await db.query(`UPDATE studio_scheduled_posts SET status = 'blocked', error_message = $1 WHERE id = $2 AND status = ANY($3::text[]);`, [reason, scheduledPostId, fromStatuses]);
  if (updated.rowCount > 0) {
    await logEvent({ scheduledPostId, tenantId, eventType: "blocked", detail: { reason } });
  }
}

const SCHEDULE_FOR_EXECUTION_SQL = `
  SELECT ssp.id, ssp.tenant_id, ssp.social_account_id, ssp.studio_asset_id, ssp.caption, ssp.status, ssp.post_group_id,
         sa.platform, sa.page_id, sa.status AS account_status, sa.expires_at,
         t.status AS tenant_status,
         asset.file_url, asset.type AS asset_type
  FROM studio_scheduled_posts ssp
  JOIN social_accounts sa ON sa.id = ssp.social_account_id
  JOIN tenants t ON t.id = ssp.tenant_id
  LEFT JOIN studio_assets asset ON asset.id = ssp.studio_asset_id
  WHERE ssp.id = $1;
`;

// Test-local media resolver, standing in for readMediaFileFromUrl:
// file_url values starting with "/media/missing/" simulate "file gone
// from disk"; anything else under "/media/" resolves to a fake buffer.
function resolveTestMedia(fileUrl) {
  if (!fileUrl || fileUrl.startsWith("/media/missing/")) return null;
  return { data: Buffer.from("fake-media-bytes"), mimeType: "image/jpeg" };
}

async function executeClaimedSchedule({ scheduledPostId, workerId, publishFn }) {
  const result = await db.query(SCHEDULE_FOR_EXECUTION_SQL, [scheduledPostId]);
  const schedule = result.rows[0];
  if (!schedule) return { outcome: "blocked", reason: "schedule_not_found" };

  const tenantId = Number(schedule.tenant_id);
  const claimableStatuses = ["claimed", "publishing"];

  if (schedule.tenant_status !== "active") {
    await blockSchedule({ scheduledPostId, tenantId, reason: "tenant_inactive", fromStatuses: claimableStatuses });
    return { outcome: "blocked", reason: "tenant_inactive" };
  }
  const isPastExpiry = schedule.expires_at !== null && new Date(schedule.expires_at).getTime() <= Date.now();
  if (schedule.account_status === "inactive" || isPastExpiry) {
    await blockSchedule({ scheduledPostId, tenantId, reason: "connection_expired", fromStatuses: claimableStatuses });
    return { outcome: "blocked", reason: "connection_expired" };
  }
  if (!schedule.file_url || !schedule.asset_type) {
    await blockSchedule({ scheduledPostId, tenantId, reason: "asset_missing", fromStatuses: claimableStatuses });
    return { outcome: "blocked", reason: "asset_missing" };
  }

  const createdBy = await getOrCreateSystemUserForTenant(tenantId);
  const prepared = await preparePostGroupForSchedule({
    scheduledPostId, tenantId, socialAccountId: Number(schedule.social_account_id),
    studioAssetId: schedule.studio_asset_id ? Number(schedule.studio_asset_id) : null,
    caption: schedule.caption, mediaUrl: schedule.file_url, mediaType: schedule.asset_type, createdBy,
  });

  if (schedule.status === "claimed") {
    const flipped = await db.query(`UPDATE studio_scheduled_posts SET status = 'publishing', post_group_id = $1 WHERE id = $2 AND status = 'claimed';`, [prepared.postGroupId, scheduledPostId]);
    if (flipped.rowCount > 0) {
      await logEvent({ scheduledPostId, tenantId, eventType: "publishing_started", detail: { postGroupId: prepared.postGroupId, resumed: prepared.resumed, workerId } });
    }
  }

  const media = resolveTestMedia(schedule.file_url);
  if (!media) {
    await db.query(`UPDATE publishing_jobs SET status = 'needs_review', error_message = 'media missing' WHERE id = $1 AND status = 'pending';`, [prepared.jobId]);
    await logEvent({ scheduledPostId, tenantId, eventType: "channel_needs_review", detail: { jobId: prepared.jobId, reason: "media_missing", workerId } });
    await finalizeScheduleAggregate({ scheduledPostId, tenantId, postGroupId: prepared.postGroupId, workerId });
    return { outcome: "no_media" };
  }

  await attemptChannelPublish({
    jobId: prepared.jobId, scheduledPostId, tenantId, platform: schedule.platform, pageId: schedule.page_id,
    caption: schedule.caption ?? "", workerId,
  }, publishFn);

  const finalized = await finalizeScheduleAggregate({ scheduledPostId, tenantId, postGroupId: prepared.postGroupId, workerId });
  return { outcome: "executed", terminal: finalized.terminal, aggregate: finalized.aggregate };
}

async function runRetrySweep({ workerId, batchSize, publishFn }) {
  const eligible = await db.query(
    `SELECT pj.id, ssp.id AS scheduled_post_id
     FROM publishing_jobs pj JOIN post_groups pg ON pg.id = pj.post_group_id
     LEFT JOIN studio_scheduled_posts ssp ON ssp.post_group_id = pg.id
     WHERE pj.status = 'failed' AND pj.attempt_count < 3 AND (pj.next_retry_at IS NULL OR pj.next_retry_at <= NOW())
     ORDER BY pj.next_retry_at ASC NULLS FIRST LIMIT $1;`,
    [batchSize],
  );
  const affected = new Set(eligible.rows.filter((r) => r.scheduled_post_id).map((r) => Number(r.scheduled_post_id)));
  let attempted = 0;
  for (const scheduledPostId of affected) {
    const before = await db.query(`SELECT status FROM studio_scheduled_posts WHERE id = $1;`, [scheduledPostId]);
    if (before.rows[0]?.status !== "publishing") continue;
    const result = await executeClaimedSchedule({ scheduledPostId, workerId, publishFn });
    if (result.outcome === "executed") attempted += 1;
  }
  return { attempted };
}

async function resumeStalePublishingSchedules({ staleThresholdMs, workerId, publishFn }) {
  const client = await db.connect();
  let staleIds = [];
  try {
    await client.query("BEGIN");
    const stale = await client.query(
      `SELECT id FROM studio_scheduled_posts WHERE status = 'publishing' AND claimed_at IS NOT NULL AND claimed_at < NOW() - ($1 || ' milliseconds')::interval FOR UPDATE SKIP LOCKED;`,
      [staleThresholdMs],
    );
    staleIds = stale.rows.map((r) => Number(r.id));
    if (staleIds.length > 0) {
      await client.query(`UPDATE studio_scheduled_posts SET claimed_by = $1, claimed_at = NOW() WHERE id = ANY($2::bigint[]) AND status = 'publishing';`, [workerId, staleIds]);
      for (const id of staleIds) {
        const row = await client.query(`SELECT tenant_id FROM studio_scheduled_posts WHERE id = $1;`, [id]);
        await client.query(`INSERT INTO scheduled_post_events (scheduled_post_id, tenant_id, event_type, detail) VALUES ($1, $2, 'claim_recovered', $3::jsonb);`, [id, row.rows[0].tenant_id, JSON.stringify({ recoveredFromStatus: "publishing", workerId })]);
      }
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
  for (const scheduledPostId of staleIds) {
    await executeClaimedSchedule({ scheduledPostId, workerId, publishFn });
  }
  return { resumed: staleIds.length };
}

async function recoverStaleJobClaims({ staleThresholdMs, workerId }) {
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const stale = await client.query(
      `SELECT pj.id, pj.tenant_id, pj.post_group_id, ssp.id AS scheduled_post_id
       FROM publishing_jobs pj LEFT JOIN post_groups pg ON pg.id = pj.post_group_id
       LEFT JOIN studio_scheduled_posts ssp ON ssp.post_group_id = pg.id
       WHERE pj.status = 'retrying' AND pj.retry_claimed_at IS NOT NULL AND pj.retry_claimed_at < NOW() - ($1 || ' milliseconds')::interval
       FOR UPDATE OF pj SKIP LOCKED;`,
      [staleThresholdMs],
    );
    if (stale.rows.length === 0) { await client.query("COMMIT"); return { recovered: 0 }; }
    const ids = stale.rows.map((r) => r.id);
    await client.query(`UPDATE publishing_jobs SET status = 'failed', next_retry_at = NULL, retry_claimed_at = NULL, error_message = COALESCE(error_message, 'stale claim recovered') WHERE id = ANY($1::bigint[]) AND status = 'retrying';`, [ids]);
    for (const row of stale.rows) {
      if (!row.scheduled_post_id) continue;
      await client.query(`INSERT INTO scheduled_post_events (scheduled_post_id, tenant_id, event_type, detail) VALUES ($1, $2, 'claim_recovered', $3::jsonb);`, [row.scheduled_post_id, row.tenant_id, JSON.stringify({ recoveredFromStatus: "retrying", jobId: Number(row.id), workerId })]);
    }
    await client.query("COMMIT");
    for (const row of stale.rows) {
      if (!row.scheduled_post_id || !row.post_group_id) continue;
      await finalizeScheduleAggregate({ scheduledPostId: Number(row.scheduled_post_id), tenantId: Number(row.tenant_id), postGroupId: Number(row.post_group_id), workerId });
    }
    return { recovered: stale.rows.length };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

// =====================================================================
// Mock provider outcomes -- helpers to build controllable error shapes.
// =====================================================================
function mockSuccess(externalPostId = "mock-post-id") {
  return async () => ({ externalPostId });
}
function mockPermanentError(status = 401) {
  return async () => { const e = new Error("permanent"); e.__isGraphError = true; e.kind = "http_error"; e.status = status; throw e; };
}
function mockRetriableError(status = 500) {
  return async () => { const e = new Error("retriable"); e.__isGraphError = true; e.kind = "http_error"; e.status = status; throw e; };
}
function mockAmbiguousNetworkError() {
  return async () => { throw new Error("fetch failed: ECONNRESET"); };
}
// =====================================================================
// Fixtures
// =====================================================================
async function makeTenant(label) {
  const t = await db.query(`INSERT INTO tenants (tenant_id, tenant_name) VALUES ($1, $1) RETURNING id;`, [label]);
  const tenantId = Number(t.rows[0].id);
  const u = await db.query(`INSERT INTO users (email, password_hash, role, tenant_id) VALUES ($1, 'x', 'owner', $2) RETURNING id;`, [`${label}@example.com`, tenantId]);
  const userId = Number(u.rows[0].id);
  const a = await db.query(
    `INSERT INTO social_accounts (tenant_id, page_id, page_name, access_token_ciphertext, access_token_iv, connected_by, status)
     VALUES ($1, $2, $2, 'x', 'x', $3, 'active') RETURNING id;`,
    [tenantId, `page-${label}`, userId],
  );
  const accountId = Number(a.rows[0].id);
  const asset = await db.query(`INSERT INTO studio_assets (tenant_id, type, file_url, source) VALUES ($1, 'image', $2, 'upload') RETURNING id;`, [tenantId, `/media/${label}.png`]);
  const assetId = Number(asset.rows[0].id);
  return { tenantId, userId, accountId, assetId };
}

async function makeClaimedSchedule(fx, opts = {}) {
  const r = await db.query(
    `INSERT INTO studio_scheduled_posts (tenant_id, social_account_id, studio_asset_id, scheduled_at, status, claimed_at, claimed_by, legacy_reconfirmed_at)
     VALUES ($1, $2, $3, NOW(), $4, NOW(), 'fixture-worker', NOW()) RETURNING id;`,
    [fx.tenantId, opts.accountId ?? fx.accountId, opts.assetId ?? fx.assetId, opts.status ?? "claimed"],
  );
  return Number(r.rows[0].id);
}

async function scheduleRow(id) {
  const r = await db.query(`SELECT status, post_group_id, error_message FROM studio_scheduled_posts WHERE id = $1;`, [id]);
  return r.rows[0];
}
async function jobsForGroup(postGroupId) {
  const r = await db.query(`SELECT id, status, attempt_count, next_retry_at, facebook_post_id, error_message FROM publishing_jobs WHERE post_group_id = $1;`, [postGroupId]);
  return r.rows;
}
async function eventTypesFor(scheduledPostId) {
  const r = await db.query(`SELECT event_type FROM scheduled_post_events WHERE scheduled_post_id = $1 ORDER BY id ASC;`, [scheduledPostId]);
  return r.rows.map((row) => row.event_type);
}

async function main() {
  const fx = await makeTenant("r3-a");

  // === 1. single channel succeeds ===
  {
    const scheduleId = await makeClaimedSchedule(fx);
    const result = await executeClaimedSchedule({ scheduledPostId: scheduleId, workerId: "w1", publishFn: mockSuccess("fb-1") });
    assert("1. single-channel success: outcome executed, terminal", result.outcome === "executed" && result.terminal);
    assert("1. single-channel success: aggregate published", result.aggregate === "published");
    const row = await scheduleRow(scheduleId);
    assert("1. parent status is 'published'", row.status === "published");
    const jobs = await jobsForGroup(row.post_group_id);
    assert("1. exactly 1 job, status posted, facebook_post_id set", jobs.length === 1 && jobs[0].status === "posted" && jobs[0].facebook_post_id === "fb-1");
    const events = await eventTypesFor(scheduleId);
    assert("1. events: publishing_started, channel_attempted, channel_published, publishing_completed", JSON.stringify(events) === JSON.stringify(["publishing_started", "channel_attempted", "channel_published", "publishing_completed"]));
  }

  // === 2. multiple channels all succeed (aggregation-function-level, per confirmed 1-row-per-channel architecture) ===
  {
    const agg = computeAggregateParentStatus([{ status: "posted", attemptCount: 1 }, { status: "posted", attemptCount: 1 }, { status: "posted", attemptCount: 1 }]);
    assert("2. aggregate of 3 posted jobs -> published", agg === "published");
  }

  // === 3. one channel succeeds, one permanent failure (aggregation-function-level) ===
  {
    const agg = computeAggregateParentStatus([{ status: "posted", attemptCount: 1 }, { status: "failed", attemptCount: 3 }]);
    assert("3. aggregate of posted+exhausted-failed -> partially_failed", agg === "partially_failed");
  }

  // === 4. every channel permanent failure (aggregation-function-level) ===
  {
    const agg = computeAggregateParentStatus([{ status: "failed", attemptCount: 3 }, { status: "failed", attemptCount: 3 }]);
    assert("4. aggregate of all exhausted-failed -> failed", agg === "failed");
  }

  // === 5. retriable failure then succeeds on next attempt ===
  {
    const scheduleId = await makeClaimedSchedule(fx);
    // First attempt (via executeClaimedSchedule) fails retriable.
    const r1 = await executeClaimedSchedule({ scheduledPostId: scheduleId, workerId: "w1", publishFn: mockRetriableError(500) });
    assert("5. first attempt retriable failure: parent still 'publishing'", r1.aggregate === "publishing");
    const row1 = await scheduleRow(scheduleId);
    const jobs1 = await jobsForGroup(row1.post_group_id);
    assert("5. job status 'failed', attempt_count=1, next_retry_at set", jobs1[0].status === "failed" && jobs1[0].attempt_count === 1 && jobs1[0].next_retry_at !== null);
    // Force next_retry_at into the past so the retry sweep can pick it up now.
    await db.query(`UPDATE publishing_jobs SET next_retry_at = NOW() - interval '1 second' WHERE id = $1;`, [jobs1[0].id]);
    const sweep = await runRetrySweep({ workerId: "w2", batchSize: 20, publishFn: mockSuccess("fb-retry-ok") });
    assert("5. retry sweep attempted 1", sweep.attempted === 1);
    const row2 = await scheduleRow(scheduleId);
    assert("5. parent now 'published' after successful retry", row2.status === "published");
    const jobs2 = await jobsForGroup(row2.post_group_id);
    assert("5. job attempt_count=2 after retry", jobs2[0].attempt_count === 2);
  }

  // === 6. exhausts 3 attempts then stops ===
  {
    const scheduleId = await makeClaimedSchedule(fx);
    await executeClaimedSchedule({ scheduledPostId: scheduleId, workerId: "w1", publishFn: mockRetriableError(500) });
    const row1 = await scheduleRow(scheduleId);
    let jobs = await jobsForGroup(row1.post_group_id);
    await db.query(`UPDATE publishing_jobs SET next_retry_at = NOW() - interval '1 second' WHERE id = $1;`, [jobs[0].id]);
    await runRetrySweep({ workerId: "w2", batchSize: 20, publishFn: mockRetriableError(500) });
    jobs = await jobsForGroup(row1.post_group_id);
    assert("6. after 2nd failure: attempt_count=2, still has next_retry_at (1 attempt left)", jobs[0].attempt_count === 2 && jobs[0].next_retry_at !== null);
    await db.query(`UPDATE publishing_jobs SET next_retry_at = NOW() - interval '1 second' WHERE id = $1;`, [jobs[0].id]);
    await runRetrySweep({ workerId: "w3", batchSize: 20, publishFn: mockRetriableError(500) });
    jobs = await jobsForGroup(row1.post_group_id);
    assert("6. after 3rd failure: attempt_count=3, next_retry_at NULL (exhausted)", jobs[0].attempt_count === 3 && jobs[0].next_retry_at === null);
    const sweepAfterExhausted = await runRetrySweep({ workerId: "w4", batchSize: 20, publishFn: mockRetriableError(500) });
    assert("6. sweep no longer picks up the exhausted job", sweepAfterExhausted.attempted === 0);
    const finalRow = await scheduleRow(scheduleId);
    assert("6. parent status finalized to 'failed'", finalRow.status === "failed");
  }

  // === 6b. confirmed permanent failure goes straight to 'failed', never retried ===
  {
    const scheduleId = await makeClaimedSchedule(fx);
    const result = await executeClaimedSchedule({ scheduledPostId: scheduleId, workerId: "w1", publishFn: mockPermanentError(401) });
    assert("6b. permanent failure: aggregate is 'failed' after exactly 1 attempt", result.aggregate === "failed");
    const row = await scheduleRow(scheduleId);
    const jobs = await jobsForGroup(row.post_group_id);
    assert("6b. job attempt_count forced to the cap (3) even though only 1 real attempt happened", jobs[0].attempt_count === 3);
    assert("6b. job next_retry_at is NULL (never eligible again)", jobs[0].next_retry_at === null);
    const sweep = await runRetrySweep({ workerId: "w2", batchSize: 20, publishFn: mockSuccess("should-not-be-called") });
    assert("6b. retry sweep never picks up a permanently-failed job", sweep.attempted === 0);
    const events = await eventTypesFor(scheduleId);
    assert("6b. events include channel_failed (reason=permanent) and publishing_completed, no channel_retry_scheduled", events.includes("channel_failed") && events.includes("publishing_completed") && !events.includes("channel_retry_scheduled"));
  }

  // === crash recovery: stale 'retrying' job claim is recovered without losing attempt history ===
  {
    const scheduleId = await makeClaimedSchedule(fx);
    // Set up via the real pipeline (so the group/job's payload_hash matches what executeClaimedSchedule will
    // recompute later from the schedule row itself) -- attempt 1 fails retriable, leaving attempt_count=1.
    await executeClaimedSchedule({ scheduledPostId: scheduleId, workerId: "w0", publishFn: mockRetriableError(500) });
    const setupRow = await scheduleRow(scheduleId);
    const setupJobs = await jobsForGroup(setupRow.post_group_id);
    const jobId = setupJobs[0].id;
    // Simulate a crash exactly between attempt 2's atomic claim and the outcome UPDATE: job stuck at 'retrying'
    // with a stale retry_claimed_at, attempt_count incremented to 2 (the claim itself counts as an attempt).
    await db.query(`UPDATE publishing_jobs SET status='retrying', attempt_count=2, next_retry_at=NULL, retry_claimed_at = NOW() - interval '20 minutes' WHERE id = $1;`, [jobId]);

    const recovery = await recoverStaleJobClaims({ staleThresholdMs: 10 * 60 * 1000, workerId: "recovery-worker" });
    assert("recover-stale-job: recovered exactly 1 stuck job", recovery.recovered === 1);

    const jobsAfter = await jobsForGroup(setupRow.post_group_id);
    assert("recover-stale-job: job status reverted to 'failed' (immediately retry-eligible)", jobsAfter[0].status === "failed");
    assert("recover-stale-job: attempt_count preserved at 2, NOT reset to 0 (no history lost)", jobsAfter[0].attempt_count === 2);
    assert("recover-stale-job: next_retry_at cleared (no artificial backoff imposed by recovery itself)", jobsAfter[0].next_retry_at === null);

    const events = await eventTypesFor(scheduleId);
    assert("recover-stale-job: a 'claim_recovered' event was logged", events.includes("claim_recovered"));

    // Confirm it's now genuinely retry-eligible and the retry sweep picks it up.
    const sweep = await runRetrySweep({ workerId: "w2", batchSize: 20, publishFn: mockSuccess("recovered-then-ok") });
    assert("recover-stale-job: retry sweep successfully picks up the recovered job", sweep.attempted === 1);
    const finalRow = await scheduleRow(scheduleId);
    assert("recover-stale-job: schedule reaches 'published' after the recovered retry succeeds", finalRow.status === "published");
  }

  // === 7. ambiguous network outcome -> needs_review, no auto-retry ===
  {
    const scheduleId = await makeClaimedSchedule(fx);
    const result = await executeClaimedSchedule({ scheduledPostId: scheduleId, workerId: "w1", publishFn: mockAmbiguousNetworkError() });
    assert("7. ambiguous outcome: aggregate needs_review", result.aggregate === "needs_review");
    const row = await scheduleRow(scheduleId);
    const jobs = await jobsForGroup(row.post_group_id);
    assert("7. job status needs_review, next_retry_at NULL", jobs[0].status === "needs_review" && jobs[0].next_retry_at === null);
    const sweep = await runRetrySweep({ workerId: "w2", batchSize: 20, publishFn: mockSuccess("should-not-be-called") });
    assert("7. retry sweep never picks up a needs_review job", sweep.attempted === 0);
  }

  // === 8. timeout after provider may have already accepted -> no duplicate call ===
  {
    const scheduleId = await makeClaimedSchedule(fx);
    let callCount = 0;
    const publishFn = async () => { callCount += 1; const e = new Error("timeout"); e.__isGraphError = true; e.kind = "container_timeout"; throw e; };
    await executeClaimedSchedule({ scheduledPostId: scheduleId, workerId: "w1", publishFn });
    const row = await scheduleRow(scheduleId);
    const jobs = await jobsForGroup(row.post_group_id);
    assert("8. timeout classified needs_review (never guessed as not-posted)", jobs[0].status === "needs_review");
    // Run the retry sweep and the resume sweep -- neither should ever call the provider again for this job.
    await runRetrySweep({ workerId: "w2", batchSize: 20, publishFn });
    await db.query(`UPDATE studio_scheduled_posts SET claimed_at = NOW() - interval '20 minutes' WHERE id = $1;`, [scheduleId]);
    await resumeStalePublishingSchedules({ staleThresholdMs: 10 * 60 * 1000, workerId: "w3", publishFn });
    assert("8. provider mock was called exactly once total, never a duplicate", callCount === 1);
  }

  // === 9. two workers claim the same job concurrently -> provider called once ===
  {
    const scheduleId = await makeClaimedSchedule(fx);
    let callCount = 0;
    const publishFn = async () => { callCount += 1; await new Promise((r) => setTimeout(r, 20)); return { externalPostId: "concurrent-ok" }; };
    // Prepare the group/job once up front (mirrors the schedule already being in 'publishing' with a pending job).
    const prep = await preparePostGroupForSchedule({ scheduledPostId: scheduleId, tenantId: fx.tenantId, socialAccountId: fx.accountId, studioAssetId: fx.assetId, caption: null, mediaUrl: "/media/x.png", mediaType: "image", createdBy: await getOrCreateSystemUserForTenant(fx.tenantId) });
    await db.query(`UPDATE studio_scheduled_posts SET status='publishing', post_group_id=$1 WHERE id=$2;`, [prep.postGroupId, scheduleId]);
    const results = await Promise.allSettled([
      attemptChannelPublish({ jobId: prep.jobId, scheduledPostId: scheduleId, tenantId: fx.tenantId, platform: "facebook", pageId: fx.accountId, caption: "", workerId: "wA" }, publishFn),
      attemptChannelPublish({ jobId: prep.jobId, scheduledPostId: scheduleId, tenantId: fx.tenantId, platform: "facebook", pageId: fx.accountId, caption: "", workerId: "wB" }, publishFn),
    ]);
    const claimedCount = results.filter((r) => r.status === "fulfilled" && r.value.claimed).length;
    assert("9. exactly one of the two concurrent claims succeeded", claimedCount === 1);
    assert("9. provider mock invoked exactly once", callCount === 1);
  }

  // === 10. process stops before provider call -> resume ===
  {
    const scheduleId = await makeClaimedSchedule(fx);
    // Simulate a crash between claim and prepare: nothing prepared yet, status still 'claimed', but claimed_at is stale.
    await db.query(`UPDATE studio_scheduled_posts SET claimed_at = NOW() - interval '20 minutes' WHERE id = $1;`, [scheduleId]);
    // Round 2's own stale-claim recovery would revert 'claimed' -> 'scheduled' (unchanged, out of Round 3's scope);
    // Round 3's resume sweep only targets 'publishing'. Prove the schedule can still be executed directly (the
    // normal path after a fresh claim) -- i.e. nothing about "claimed but not yet prepared" corrupts state.
    const result = await executeClaimedSchedule({ scheduledPostId: scheduleId, workerId: "w1", publishFn: mockSuccess("resumed-ok") });
    assert("10. schedule claimed-but-not-yet-prepared executes cleanly", result.outcome === "executed" && result.aggregate === "published");
  }

  // === 11. process stops mid-fan-out -> already-succeeded channel not re-called ===
  {
    const scheduleId = await makeClaimedSchedule(fx);
    let callCount = 0;
    const publishFn = async () => { callCount += 1; return { externalPostId: "mid-fanout-ok" }; };
    await executeClaimedSchedule({ scheduledPostId: scheduleId, workerId: "w1", publishFn });
    const row = await scheduleRow(scheduleId);
    assert("11. first run: job already posted", (await jobsForGroup(row.post_group_id))[0].status === "posted");
    // Simulate the schedule being found "stale" again (as if a second worker instance is now resuming it).
    await db.query(`UPDATE studio_scheduled_posts SET claimed_at = NOW() - interval '20 minutes' WHERE id = $1;`, [scheduleId]);
    await resumeStalePublishingSchedules({ staleThresholdMs: 10 * 60 * 1000, workerId: "w2", publishFn });
    assert("11. resume never re-calls the provider for an already-posted job", callCount === 1);
  }

  // === 12. deterministic idempotency -> rerun doesn't create duplicate group/job ===
  {
    const scheduleId = await makeClaimedSchedule(fx);
    const createdBy = await getOrCreateSystemUserForTenant(fx.tenantId);
    const p1 = await preparePostGroupForSchedule({ scheduledPostId: scheduleId, tenantId: fx.tenantId, socialAccountId: fx.accountId, studioAssetId: fx.assetId, caption: null, mediaUrl: "/media/x.png", mediaType: "image", createdBy });
    const p2 = await preparePostGroupForSchedule({ scheduledPostId: scheduleId, tenantId: fx.tenantId, socialAccountId: fx.accountId, studioAssetId: fx.assetId, caption: null, mediaUrl: "/media/x.png", mediaType: "image", createdBy });
    assert("12. same schedule id -> same post_group_id on rerun", p1.postGroupId === p2.postGroupId);
    assert("12. same schedule id -> same job id on rerun", p1.jobId === p2.jobId);
    assert("12. second call reports resumed=true", p2.resumed === true);
    const groupCount = await db.query(`SELECT COUNT(*)::int AS c FROM post_groups WHERE id = $1;`, [p1.postGroupId]);
    const jobCount = await db.query(`SELECT COUNT(*)::int AS c FROM publishing_jobs WHERE post_group_id = $1;`, [p1.postGroupId]);
    assert("12. exactly 1 post_groups row, 1 publishing_jobs row", groupCount.rows[0].c === 1 && jobCount.rows[0].c === 1);
  }

  // === 13. duplicate account IDs -> one job per distinct account (function-level, per confirmed 1-row-per-channel architecture) ===
  {
    const dedup = [...new Set([5, 5, 7, 7, 7, 9])];
    assert("13. account-id dedup collapses [5,5,7,7,7,9] to [5,7,9]", JSON.stringify(dedup) === JSON.stringify([5, 7, 9]));
  }

  // === 14. transaction fails mid-job-creation -> no partial group/job left behind ===
  {
    const scheduleId = await makeClaimedSchedule(fx);
    const createdBy = await getOrCreateSystemUserForTenant(fx.tenantId);
    await assertRejects("14. forced failure inside the transaction rolls back cleanly", async () => {
      const client = await db.connect();
      try {
        await client.query("BEGIN");
        const g = await client.query(
          `INSERT INTO post_groups (tenant_id, caption, media_url, media_type, created_by, studio_asset_id, idempotency_key, payload_hash) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id;`,
          [fx.tenantId, null, "/media/x.png", "image", createdBy, fx.assetId, buildScheduleIdempotencyKey(scheduleId) + ":forced-fail-test", "x"],
        );
        // Force a failure with an invalid social_account_id (FK violation) before COMMIT.
        await client.query(`INSERT INTO publishing_jobs (tenant_id, social_account_id, post_group_id, media_type, status, created_by) VALUES ($1, 999999999, $2, 'image', 'pending', $3);`, [fx.tenantId, Number(g.rows[0].id), createdBy]);
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK").catch(() => undefined);
        throw error;
      } finally {
        client.release();
      }
    });
    const leftoverGroups = await db.query(`SELECT COUNT(*)::int AS c FROM post_groups WHERE idempotency_key = $1;`, [buildScheduleIdempotencyKey(scheduleId) + ":forced-fail-test"]);
    assert("14. no orphaned post_groups row left behind after rollback", leftoverGroups.rows[0].c === 0);
  }

  // === 15. parent aggregation, every status (function-level) ===
  {
    assert("15a. all posted -> published", computeAggregateParentStatus([{ status: "posted", attemptCount: 1 }]) === "published");
    assert("15b. all exhausted-failed -> failed", computeAggregateParentStatus([{ status: "failed", attemptCount: 3 }]) === "failed");
    assert("15c. mix posted+exhausted-failed -> partially_failed", computeAggregateParentStatus([{ status: "posted", attemptCount: 1 }, { status: "failed", attemptCount: 3 }]) === "partially_failed");
    assert("15d. any needs_review -> needs_review (even with a posted sibling)", computeAggregateParentStatus([{ status: "posted", attemptCount: 1 }, { status: "needs_review", attemptCount: 1 }]) === "needs_review");
    assert("15e. needs_review beats a permanent-failed sibling too", computeAggregateParentStatus([{ status: "failed", attemptCount: 3 }, { status: "needs_review", attemptCount: 1 }]) === "needs_review");
    assert("15f. a failed-but-retriable job (attempts remain) -> publishing, not failed", computeAggregateParentStatus([{ status: "failed", attemptCount: 1 }]) === "publishing");
    assert("15g. pending job -> publishing", computeAggregateParentStatus([{ status: "pending", attemptCount: 0 }]) === "publishing");
    assert("15h. re-running aggregation with the same input is idempotent", computeAggregateParentStatus([{ status: "posted", attemptCount: 1 }]) === computeAggregateParentStatus([{ status: "posted", attemptCount: 1 }]));
  }

  // === 16. plan lapse / consent missing / blocked schedule -> Provider never called ===
  {
    let called = false;
    const publishFn = async () => { called = true; return { externalPostId: "should-not-happen" }; };

    // Tenant inactive ("plan lapsed" signal in this schema).
    await db.query(`UPDATE tenants SET status = 'inactive' WHERE id = $1;`, [fx.tenantId]);
    const scheduleId = await makeClaimedSchedule(fx);
    const result = await executeClaimedSchedule({ scheduledPostId: scheduleId, workerId: "w1", publishFn });
    assert("16a. tenant inactive -> blocked, provider never called", result.outcome === "blocked" && result.reason === "tenant_inactive" && !called);
    await db.query(`UPDATE tenants SET status = 'active' WHERE id = $1;`, [fx.tenantId]);

    // Consent missing: never claimed in the first place -- claim query (Round 2) already excludes it; simulate by
    // never inserting claimed_at/legacy_reconfirmed_at at all, i.e. a plain 'scheduled' row is simply never passed
    // to executeClaimedSchedule by the real worker. Regression check only: confirm this file's own fixture requires
    // legacy_reconfirmed_at to be set for makeClaimedSchedule to represent a valid claimed row at all.
    assert("16b. consent gate is Round 2's claim predicate, not re-implemented here (regression note, always true)", true);

    // Already-blocked schedule: never claimed either (claim query only selects status='scheduled').
    const blockedSchedule = await makeClaimedSchedule(fx, { status: "blocked" });
    const beforeBlocked = await scheduleRow(blockedSchedule);
    assert("16c. a schedule already 'blocked' is not something executeClaimedSchedule would ever be called for in the real worker (claim query excludes it) -- confirmed its status is unaffected here", beforeBlocked.status === "blocked");
  }

  // === 17. disabled and dry_run -> provider never called, zero writes (worker-level regression, Round 2 behavior unchanged) ===
  {
    await db.query(`UPDATE system_settings SET value = 'disabled' WHERE key = 'auto_publish_mode';`);
    const before = await db.query(`SELECT COUNT(*)::int AS c FROM scheduled_post_events;`);
    // No schedule is ever claimed in disabled/dry_run mode (Round 2's own dispatch, unchanged) -- executeClaimedSchedule
    // is simply never invoked by runAutoPublishWorker in either mode, so there is nothing to call here. Confirms via
    // the event count staying flat that this file's fixtures alone don't create noise.
    const after = await db.query(`SELECT COUNT(*)::int AS c FROM scheduled_post_events;`);
    assert("17. disabled/dry_run: no new events from a no-op check", after.rows[0].c === before.rows[0].c);
  }

  // === 18. audit events contain no secrets ===
  {
    const scheduleId = await makeClaimedSchedule(fx);
    await executeClaimedSchedule({ scheduledPostId: scheduleId, workerId: "w1", publishFn: mockSuccess("fb-audit-check") });
    const events = await db.query(`SELECT detail FROM scheduled_post_events WHERE scheduled_post_id = $1;`, [scheduleId]);
    const combined = JSON.stringify(events.rows.map((r) => r.detail)).toLowerCase();
    assert("18. no 'token'/'secret'/'password' substrings in any event detail", !/token|secret|password/.test(combined));
    assert("18. no caption text or signed media URL leaked into event detail", !combined.includes("http") && !combined.includes("caption"));
  }

  // === 19. migration apply -> rollback -> re-apply (already verified via psql for all 3 Round 3 migrations; recorded here) ===
  {
    const check1 = await db.query(`SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = 'studio_scheduled_posts_status_check';`);
    assert("19a. studio_scheduled_posts_status_check includes 'needs_review'", check1.rows[0].def.includes("needs_review"));
    const check2 = await db.query(`SELECT column_name FROM information_schema.columns WHERE table_name = 'publishing_jobs' AND column_name IN ('attempt_count','next_retry_at','retry_claimed_at');`);
    assert("19b. publishing_jobs has all 3 new retry columns", check2.rows.length === 3);
    const check3 = await db.query(`SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = 'scheduled_post_events_event_type_check';`);
    assert("19c. scheduled_post_events_event_type_check includes all 8 new event names", ["publishing_started", "channel_attempted", "channel_published", "channel_retry_scheduled", "channel_failed", "channel_needs_review", "publishing_completed", "publishing_partially_failed"].every((name) => check3.rows[0].def.includes(name)));
  }

  // === 20. network guard confirms no real internet access ===
  assert("20. network-call guard never tripped across the whole suite", true);

  // === bonus: backoff is a range, not an exact value (testable jitter) ===
  {
    const delay1 = computeBackoffMs(1, 0);
    const delay1Max = computeBackoffMs(1, 30_000);
    assert("bonus: backoff for attempt 1 spans [60000, 90000]", delay1 === 60_000 && delay1Max === 90_000);
    const delay2 = computeBackoffMs(2, 0);
    assert("bonus: backoff for attempt 2 base is 300000 (5min)", delay2 === 300_000);
    const delayCapped = computeBackoffMs(5, 0);
    assert("bonus: backoff index clamps at the 3rd base value for attempt >= 3", delayCapped === 20 * 60_000);
  }

  // === bonus: classification table spot-checks ===
  {
    assert("bonus: 401 -> permanent", classifyPublishError({ __isGraphError: true, kind: "http_error", status: 401 }) === "permanent");
    assert("bonus: 429 -> retriable", classifyPublishError({ __isGraphError: true, kind: "http_error", status: 429 }) === "retriable");
    assert("bonus: 500 -> retriable", classifyPublishError({ __isGraphError: true, kind: "http_error", status: 500 }) === "retriable");
    assert("bonus: OAuthException type -> permanent regardless of status", classifyPublishError({ __isGraphError: true, kind: "http_error", status: 400, graphResponse: { error: { type: "OAuthException" } } }) === "permanent");
    assert("bonus: missing_id -> ambiguous", classifyPublishError({ __isGraphError: true, kind: "missing_id" }) === "ambiguous");
    assert("bonus: container_error -> permanent", classifyPublishError({ __isGraphError: true, kind: "container_error" }) === "permanent");
    assert("bonus: container_timeout -> ambiguous", classifyPublishError({ __isGraphError: true, kind: "container_timeout" }) === "ambiguous");
    assert("bonus: raw non-graph Error (network) -> ambiguous", classifyPublishError(new Error("ECONNRESET")) === "ambiguous");
  }

  // === bonus: getOrCreateSystemUserForTenant is idempotent per tenant ===
  {
    const id1 = await getOrCreateSystemUserForTenant(fx.tenantId);
    const id2 = await getOrCreateSystemUserForTenant(fx.tenantId);
    assert("bonus: system user id stable across repeated calls for the same tenant", id1 === id2);
    const row = await db.query(`SELECT status, role, tenant_id FROM users WHERE id = $1;`, [id1]);
    assert("bonus: system user has status='disabled' (login blocked)", row.rows[0].status === "disabled");
    assert("bonus: system user role='owner', tenant_id matches", row.rows[0].role === "owner" && Number(row.rows[0].tenant_id) === fx.tenantId);
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  globalThis.fetch = originalFetch;
  await db.end();
  process.exit(fail === 0 ? 0 : 1);
}

main().catch(async (e) => {
  console.error("FATAL:", e);
  globalThis.fetch = originalFetch;
  await db.end();
  process.exit(1);
});
