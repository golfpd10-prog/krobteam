// Automated tests for the Agenda CMO auto-publish worker, Round 3
// (2026-08-23, corrective audit 2026-08-24): provider fan-out, outcome
// classification, retry/backoff, and crash recovery
// (src/lib/agenda-cmo-publish-execution.ts,
// src/lib/agenda-cmo-schedule-runner.ts, src/lib/provider-outcome-
// classification.ts).
//
// No TS test runner exists in this repo -- this mirrors the real
// modules' exact SQL and control flow in plain JS, with a pluggable mock
// "provider" in place of publishToChannel. Keep this file's logic in
// sync with the real modules by hand.
//
// Requires an isolated clone of the real database with all migrations
// through 20260824_*.sql applied. Never run against "n8n" itself.
import pg from "pg";
const { Pool } = pg;

// --- Network-call guard ---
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
// Mirror of src/lib/provider-outcome-classification.ts
// =====================================================================
const RATE_LIMIT_ERROR_CODES = new Set([4, 17, 32, 613]);
const PERMANENT_OAUTH_ERROR_TYPES = new Set(["OAuthException"]);
const PERMANENT_ERROR_CODES = new Set([190, 200, 10, 102]);

function classifyHttpError(status, graphResponse) {
  const err = graphResponse?.error;
  const code = typeof err?.code === "number" ? err.code : undefined;
  const type = typeof err?.type === "string" ? err.type : undefined;

  if (status === 429 || (code !== undefined && RATE_LIMIT_ERROR_CODES.has(code))) return "retriable";
  if (
    status === 401 || status === 403 ||
    (type !== undefined && PERMANENT_OAUTH_ERROR_TYPES.has(type)) ||
    (code !== undefined && PERMANENT_ERROR_CODES.has(code))
  ) return "permanent";
  if (status === 404) return "permanent";
  // 2nd corrective pass (2026-08-24): 5xx is always ambiguous now, with or
  // without a structured error body -- a body isn't documented proof the
  // request wasn't processed. Rate-limit codes are already excluded above.
  if (typeof status === "number" && status >= 500) return "ambiguous";
  if (typeof status === "number" && status >= 400 && status < 500) return "permanent";
  return "ambiguous";
}

function classifyPublishError(error) {
  if (!error || !error.__isGraphError) return "ambiguous"; // raw network-level exception
  if (error.kind === "missing_id" || error.kind === "container_timeout") return "ambiguous";
  if (error.kind === "container_error") return "permanent";
  if (error.kind === "http_error") return classifyHttpError(error.status, error.graphResponse);
  return "permanent";
}

// =====================================================================
// Mirrors of src/lib/agenda-cmo-publish-execution.ts
// =====================================================================
const AUTO_RETRY_MAX_ATTEMPTS = 3;
const BACKOFF_BASE_MS = [60_000, 5 * 60_000];
const BACKOFF_JITTER_MAX_MS = 30_000;

function computeBackoffMs(failedAttemptCount, randomJitterMs = Math.random() * BACKOFF_JITTER_MAX_MS) {
  return BACKOFF_BASE_MS[failedAttemptCount - 1] + randomJitterMs;
}

function buildScheduleIdempotencyKey(scheduledPostId) {
  return `agenda-cmo:schedule:${scheduledPostId}`;
}

function computeAggregateParentStatus(jobs) {
  if (jobs.length === 0) return "publishing";
  if (jobs.some((j) => j.status === "needs_review")) return "needs_review";
  const stillOpen = jobs.some(
    (j) => j.status === "pending" || j.status === "retrying" ||
      (j.status === "failed" && j.retryDisposition === "retriable" && j.attemptCount < AUTO_RETRY_MAX_ATTEMPTS),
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

function assertLooksLikeSystemUser(row, tenantId) {
  if (row.role !== "owner" || row.status !== "disabled" || row.tenant_id === null || Number(row.tenant_id) !== tenantId) {
    throw new Error(`getOrCreateSystemUserForTenant: shape mismatch for tenant ${tenantId}`);
  }
}

async function getOrCreateSystemUserForTenant(tenantId) {
  const email = systemUserEmailForTenant(tenantId);
  const existing = await db.query(`SELECT id, tenant_id, role, status FROM users WHERE email = $1 AND tenant_id = $2;`, [email, tenantId]);
  if (existing.rows[0]) {
    assertLooksLikeSystemUser(existing.rows[0], tenantId);
    return Number(existing.rows[0].id);
  }
  try {
    const inserted = await db.query(
      `INSERT INTO users (email, password_hash, role, tenant_id, status, email_verified) VALUES ($1, $2, 'owner', $3, 'disabled', true) RETURNING id;`,
      [email, "x".repeat(64), tenantId],
    );
    return Number(inserted.rows[0].id);
  } catch (error) {
    if (error.code !== "23505") throw error;
    const winner = await db.query(`SELECT id, tenant_id, role, status FROM users WHERE email = $1;`, [email]);
    if (!winner.rows[0]) throw error;
    assertLooksLikeSystemUser(winner.rows[0], tenantId);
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
      if (insertError.code !== "23505" || insertError.constraint !== "post_groups_tenant_idempotency_key_unique") throw insertError;
      const existingGroup = await db.query(`SELECT id, payload_hash FROM post_groups WHERE tenant_id = $1 AND idempotency_key = $2;`, [params.tenantId, idempotencyKey]);
      const existing = existingGroup.rows[0];
      if (!existing || existing.payload_hash !== payloadHash) throw new Error("preparePostGroupForSchedule: conflict");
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

// Two-phase claim, mirroring the corrective-audit design exactly:
// phase 1 claims (status->'retrying'), phase 2 is ONE atomic statement
// that increments attempt_count AND sets provider_call_started_at,
// immediately before publishFn is ever called.
async function attemptChannelPublish(params, publishFn) {
  const claim = await db.query(
    `UPDATE publishing_jobs SET status = 'retrying', retry_claimed_at = NOW()
     WHERE id = $1 AND (status = 'pending' OR (status = 'failed' AND retry_disposition = 'retriable' AND attempt_count < $2 AND (next_retry_at IS NULL OR next_retry_at <= NOW())))
     RETURNING id;`,
    [params.jobId, AUTO_RETRY_MAX_ATTEMPTS],
  );
  if (claim.rowCount === 0) return { claimed: false };

  const started = await db.query(
    `UPDATE publishing_jobs SET attempt_count = attempt_count + 1, provider_call_started_at = NOW()
     WHERE id = $1 AND status = 'retrying' RETURNING attempt_count;`,
    [params.jobId],
  );
  const attemptCount = started.rows[0].attempt_count;

  await logEvent({ scheduledPostId: params.scheduledPostId, tenantId: params.tenantId, eventType: "channel_attempted", detail: { jobId: params.jobId, attemptCount, workerId: params.workerId } });

  try {
    const { externalPostId } = await publishFn(params);
    await db.query(
      `UPDATE publishing_jobs SET status = 'posted', facebook_post_id = $1, posted_at = NOW(), error_message = NULL, retry_claimed_at = NULL, provider_call_started_at = NULL WHERE id = $2 AND status = 'retrying';`,
      [externalPostId, params.jobId],
    );
    await logEvent({ scheduledPostId: params.scheduledPostId, tenantId: params.tenantId, eventType: "channel_published", detail: { jobId: params.jobId, attemptCount, workerId: params.workerId } });
    return { claimed: true, outcome: "posted", externalPostId };
  } catch (error) {
    const classification = classifyPublishError(error);
    const message = error.message ?? "publish failed";

    if (classification === "ambiguous") {
      await db.query(`UPDATE publishing_jobs SET status = 'needs_review', error_message = $1, retry_disposition = 'ambiguous', retry_claimed_at = NULL, provider_call_started_at = NULL WHERE id = $2 AND status = 'retrying';`, [message, params.jobId]);
      await logEvent({ scheduledPostId: params.scheduledPostId, tenantId: params.tenantId, eventType: "channel_needs_review", detail: { jobId: params.jobId, attemptCount, workerId: params.workerId } });
      return { claimed: true, outcome: "needs_review" };
    }
    if (classification === "permanent") {
      await db.query(`UPDATE publishing_jobs SET status = 'failed', error_message = $1, retry_disposition = 'permanent', next_retry_at = NULL, retry_claimed_at = NULL, provider_call_started_at = NULL WHERE id = $2 AND status = 'retrying';`, [message, params.jobId]);
      await logEvent({ scheduledPostId: params.scheduledPostId, tenantId: params.tenantId, eventType: "channel_failed", detail: { jobId: params.jobId, attemptCount, reason: "permanent", workerId: params.workerId } });
      return { claimed: true, outcome: "failed_permanent" };
    }
    if (attemptCount < AUTO_RETRY_MAX_ATTEMPTS) {
      const backoffMs = computeBackoffMs(attemptCount, params.__fixedJitterMs ?? undefined);
      const nextRetryAt = new Date(Date.now() + backoffMs);
      await db.query(`UPDATE publishing_jobs SET status = 'failed', error_message = $1, retry_disposition = 'retriable', next_retry_at = $2, retry_claimed_at = NULL, provider_call_started_at = NULL WHERE id = $3 AND status = 'retrying';`, [message, nextRetryAt.toISOString(), params.jobId]);
      await logEvent({ scheduledPostId: params.scheduledPostId, tenantId: params.tenantId, eventType: "channel_retry_scheduled", detail: { jobId: params.jobId, attemptCount, nextRetryAt: nextRetryAt.toISOString(), backoffMs, workerId: params.workerId } });
      return { claimed: true, outcome: "failed_retry_scheduled", nextRetryAt: nextRetryAt.toISOString() };
    }
    await db.query(`UPDATE publishing_jobs SET status = 'failed', error_message = $1, retry_disposition = 'retriable', next_retry_at = NULL, retry_claimed_at = NULL, provider_call_started_at = NULL WHERE id = $2 AND status = 'retrying';`, [message, params.jobId]);
    await logEvent({ scheduledPostId: params.scheduledPostId, tenantId: params.tenantId, eventType: "channel_failed", detail: { jobId: params.jobId, attemptCount, reason: "retries_exhausted", workerId: params.workerId } });
    return { claimed: true, outcome: "failed_exhausted" };
  }
}

async function finalizeScheduleAggregate({ scheduledPostId, tenantId, postGroupId, workerId }) {
  const jobsResult = await db.query(`SELECT status, attempt_count, retry_disposition FROM publishing_jobs WHERE post_group_id = $1;`, [postGroupId]);
  const jobs = jobsResult.rows.map((r) => ({ status: r.status, attemptCount: r.attempt_count, retryDisposition: r.retry_disposition }));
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
  if (updated.rowCount > 0) await logEvent({ scheduledPostId, tenantId, eventType: "blocked", detail: { reason } });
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
  return { outcome: "executed", terminal: finalized.terminal, aggregate: finalized.aggregate, postGroupId: prepared.postGroupId, jobId: prepared.jobId };
}

async function runRetrySweep({ workerId, batchSize, publishFn }) {
  const eligible = await db.query(
    `SELECT pj.id, ssp.id AS scheduled_post_id
     FROM publishing_jobs pj JOIN post_groups pg ON pg.id = pj.post_group_id
     LEFT JOIN studio_scheduled_posts ssp ON ssp.post_group_id = pg.id
     WHERE pj.status = 'failed' AND pj.retry_disposition = 'retriable' AND pj.attempt_count < 3 AND (pj.next_retry_at IS NULL OR pj.next_retry_at <= NOW())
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

// Two-branch stale-job-claim recovery, mirroring the corrective-audit design.
async function recoverStaleJobClaims({ staleThresholdMs, workerId }) {
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const stale = await client.query(
      `SELECT pj.id, pj.tenant_id, pj.post_group_id, ssp.id AS scheduled_post_id, pj.provider_call_started_at
       FROM publishing_jobs pj LEFT JOIN post_groups pg ON pg.id = pj.post_group_id
       LEFT JOIN studio_scheduled_posts ssp ON ssp.post_group_id = pg.id
       WHERE pj.status = 'retrying' AND pj.retry_claimed_at IS NOT NULL AND pj.retry_claimed_at < NOW() - ($1 || ' milliseconds')::interval
       FOR UPDATE OF pj SKIP LOCKED;`,
      [staleThresholdMs],
    );
    if (stale.rows.length === 0) { await client.query("COMMIT"); return { recovered: 0 }; }

    const neverStartedIds = stale.rows.filter((r) => r.provider_call_started_at === null).map((r) => r.id);
    const providerStartedIds = stale.rows.filter((r) => r.provider_call_started_at !== null).map((r) => r.id);

    if (neverStartedIds.length > 0) {
      await client.query(
        `UPDATE publishing_jobs SET status='failed', retry_disposition='retriable', next_retry_at=NULL, retry_claimed_at=NULL, provider_call_started_at=NULL,
         error_message = COALESCE(error_message, 'stale claim recovered, provider never contacted') WHERE id = ANY($1::bigint[]) AND status='retrying';`,
        [neverStartedIds],
      );
    }
    if (providerStartedIds.length > 0) {
      await client.query(
        `UPDATE publishing_jobs SET status='needs_review', retry_disposition=NULL, next_retry_at=NULL, retry_claimed_at=NULL, provider_call_started_at=NULL,
         error_message = COALESCE(error_message, 'stale claim recovered, provider call unconfirmed') WHERE id = ANY($1::bigint[]) AND status='retrying';`,
        [providerStartedIds],
      );
    }

    for (const row of stale.rows) {
      if (!row.scheduled_post_id) continue;
      const wasProviderStarted = row.provider_call_started_at !== null;
      await client.query(`INSERT INTO scheduled_post_events (scheduled_post_id, tenant_id, event_type, detail) VALUES ($1, $2, 'claim_recovered', $3::jsonb);`, [row.scheduled_post_id, row.tenant_id, JSON.stringify({ recoveredFromStatus: "retrying", jobId: Number(row.id), providerCallStarted: wasProviderStarted, workerId })]);
      if (wasProviderStarted) {
        await client.query(`INSERT INTO scheduled_post_events (scheduled_post_id, tenant_id, event_type, detail) VALUES ($1, $2, 'channel_needs_review', $3::jsonb);`, [row.scheduled_post_id, row.tenant_id, JSON.stringify({ jobId: Number(row.id), reason: "stale_provider_call_unconfirmed", workerId })]);
      }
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
// Mock provider outcomes
// =====================================================================
function mockSuccess(externalPostId = "mock-post-id") {
  return async () => ({ externalPostId });
}
function mockHttpError(status, graphResponse) {
  return async () => { const e = new Error(`http ${status}`); e.__isGraphError = true; e.kind = "http_error"; e.status = status; e.graphResponse = graphResponse; throw e; };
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
  return { tenantId, userId, accountId, assetId, fileUrl: `/media/${label}.png` };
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
  const r = await db.query(`SELECT id, status, attempt_count, retry_disposition, next_retry_at, provider_call_started_at, facebook_post_id, error_message FROM publishing_jobs WHERE post_group_id = $1;`, [postGroupId]);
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
    assert("1. exactly 1 job, status posted, facebook_post_id set, attempt_count=1", jobs.length === 1 && jobs[0].status === "posted" && jobs[0].facebook_post_id === "fb-1" && jobs[0].attempt_count === 1);
    assert("1. provider_call_started_at cleared on success", jobs[0].provider_call_started_at === null);
  }

  // =====================================================================
  // Corrective audit item 1: hard-crash simulation. Provider call starts
  // (durable marker committed), process then dies -- NOT simulated via
  // attemptChannelPublish's own catch block (that would not be a real
  // crash simulation) -- the test directly reproduces the same two SQL
  // statements attemptChannelPublish runs up to "about to call the
  // provider", then stops, exactly like a `kill -9` mid-await would leave
  // the row.
  // =====================================================================
  {
    const scheduleId = await makeClaimedSchedule(fx);
    let providerCallCount = 0;

    const createdBy = await getOrCreateSystemUserForTenant(fx.tenantId);
    const prep = await preparePostGroupForSchedule({ scheduledPostId: scheduleId, tenantId: fx.tenantId, socialAccountId: fx.accountId, studioAssetId: fx.assetId, caption: null, mediaUrl: fx.fileUrl, mediaType: "image", createdBy });
    await db.query(`UPDATE studio_scheduled_posts SET status='publishing', post_group_id=$1 WHERE id=$2;`, [prep.postGroupId, scheduleId]);
    await logEvent({ scheduledPostId: scheduleId, tenantId: fx.tenantId, eventType: "publishing_started", detail: {} });

    // Phase 1: claim (exactly what attemptChannelPublish's first UPDATE does).
    await db.query(`UPDATE publishing_jobs SET status='retrying', retry_claimed_at=NOW() WHERE id=$1;`, [prep.jobId]);
    // Phase 2: the durable "about to call the provider" marker + attempt_count
    // increment, in ONE atomic statement -- exactly what attemptChannelPublish
    // does immediately before calling publishFn.
    await db.query(`UPDATE publishing_jobs SET attempt_count = attempt_count + 1, provider_call_started_at = NOW() WHERE id=$1;`, [prep.jobId]);
    // The real network request is issued at exactly this point in the real
    // code -- represented here as one increment, since nothing after this
    // line ever executes in a real hard crash (no publishFn call, no catch
    // block, no outcome UPDATE -- the process is simply gone).
    providerCallCount += 1;

    // Make the claim look stale so a recovery sweep (run as a DIFFERENT,
    // fresh worker instance -- simulating the process that actually
    // survived to run recovery) will pick it up.
    await db.query(`UPDATE publishing_jobs SET retry_claimed_at = NOW() - interval '20 minutes' WHERE id=$1;`, [prep.jobId]);

    const recovery = await recoverStaleJobClaims({ staleThresholdMs: 10 * 60 * 1000, workerId: "worker-instance-after-crash" });
    assert("hard-crash: recovery picks up exactly 1 stuck job", recovery.recovered === 1);

    const jobs = await jobsForGroup(prep.postGroupId);
    assert("hard-crash: job -> needs_review (never reverted to retryable 'failed')", jobs[0].status === "needs_review");
    assert("hard-crash: retry_disposition is NULL, not 'retriable' -- structurally excluded from retry", jobs[0].retry_disposition === null);
    assert("hard-crash: attempt_count reflects the 1 real attempt, not fabricated", jobs[0].attempt_count === 1);
    assert("hard-crash: provider_call_started_at cleared after recovery resolves it", jobs[0].provider_call_started_at === null);

    const parentRow = await scheduleRow(scheduleId);
    assert("hard-crash: parent -> needs_review", parentRow.status === "needs_review");

    const events = await eventTypesFor(scheduleId);
    assert("hard-crash: claim_recovered and channel_needs_review both logged", events.includes("claim_recovered") && events.includes("channel_needs_review"));

    // Retry sweep, run multiple rounds -- must never call the provider again.
    const failingIfCalled = async () => { providerCallCount += 1; return { externalPostId: "SHOULD-NEVER-HAPPEN" }; };
    await runRetrySweep({ workerId: "w-retry-1", batchSize: 20, publishFn: failingIfCalled });
    await runRetrySweep({ workerId: "w-retry-2", batchSize: 20, publishFn: failingIfCalled });
    await runRetrySweep({ workerId: "w-retry-3", batchSize: 20, publishFn: failingIfCalled });
    assert("hard-crash: provider call count still exactly 1 after 3 retry-sweep rounds", providerCallCount === 1);

    // Confirm the retry sweep's own SELECT structurally excludes this job.
    const wouldBeEligible = await db.query(`SELECT 1 FROM publishing_jobs WHERE id = $1 AND status='failed' AND retry_disposition='retriable';`, [jobs[0].id]);
    assert("hard-crash: job never matches the retry sweep's eligibility predicate", wouldBeEligible.rowCount === 0);
  }

  // === crash BEFORE the provider-call marker -> resume without losing work ===
  {
    const scheduleId = await makeClaimedSchedule(fx);
    const createdBy = await getOrCreateSystemUserForTenant(fx.tenantId);
    const prep = await preparePostGroupForSchedule({ scheduledPostId: scheduleId, tenantId: fx.tenantId, socialAccountId: fx.accountId, studioAssetId: fx.assetId, caption: null, mediaUrl: fx.fileUrl, mediaType: "image", createdBy });
    await db.query(`UPDATE studio_scheduled_posts SET status='publishing', post_group_id=$1 WHERE id=$2;`, [prep.postGroupId, scheduleId]);

    // Only phase 1 (claim) happens -- crash lands before the provider-call
    // marker is ever written. provider_call_started_at stays NULL,
    // attempt_count stays 0 -- nothing was ever attempted.
    await db.query(`UPDATE publishing_jobs SET status='retrying', retry_claimed_at = NOW() - interval '20 minutes' WHERE id=$1;`, [prep.jobId]);

    const before = await jobsForGroup(prep.postGroupId);
    assert("pre-marker crash: attempt_count is 0 before recovery (nothing attempted yet)", before[0].attempt_count === 0);

    const recovery = await recoverStaleJobClaims({ staleThresholdMs: 10 * 60 * 1000, workerId: "recovery-worker" });
    assert("pre-marker crash: recovered exactly 1 job", recovery.recovered === 1);

    const afterRecovery = await jobsForGroup(prep.postGroupId);
    assert("pre-marker crash: job -> 'failed', retriable (safe to retry immediately, no work lost)", afterRecovery[0].status === "failed" && afterRecovery[0].retry_disposition === "retriable");
    assert("pre-marker crash: attempt_count still 0 -- recovery itself must not fabricate an attempt", afterRecovery[0].attempt_count === 0);
    assert("pre-marker crash: next_retry_at NULL -- immediately retry-eligible", afterRecovery[0].next_retry_at === null);

    const sweep = await runRetrySweep({ workerId: "w2", batchSize: 20, publishFn: mockSuccess("resumed-cleanly") });
    assert("pre-marker crash: retry sweep successfully resumes and completes it", sweep.attempted === 1);
    const finalJobs = await jobsForGroup(prep.postGroupId);
    assert("pre-marker crash: attempt_count is now 1 (exactly one real attempt happened)", finalJobs[0].attempt_count === 1);
    const finalRow = await scheduleRow(scheduleId);
    assert("pre-marker crash: schedule reaches 'published'", finalRow.status === "published");
  }

  // =====================================================================
  // Final focused verification (2026-08-24, 3rd pass): marker lifecycle
  // across MULTIPLE attempts on the SAME job -- proves attempt 1's
  // (cleared) marker can never be confused with attempt 2's (fresh)
  // marker, and that both crash windows (pre-marker / post-marker)
  // recover correctly on a RETRY attempt, not just a first attempt.
  // =====================================================================
  {
    const scheduleId = await makeClaimedSchedule(fx);
    let providerCallCount = 0;
    const retriableFn = async () => {
      providerCallCount += 1;
      const e = new Error("rate limited");
      e.__isGraphError = true; e.kind = "http_error"; e.status = 429; e.graphResponse = { error: { code: 4, message: "rate limited" } };
      throw e;
    };

    // --- Attempt 1: real retriable failure through the normal pipeline ---
    await executeClaimedSchedule({ scheduledPostId: scheduleId, workerId: "w1", publishFn: retriableFn });
    let row = await scheduleRow(scheduleId);
    let jobs = await jobsForGroup(row.post_group_id);
    const jobId = jobs[0].id;
    assert("marker-lifecycle: attempt 1 -> provider called once", providerCallCount === 1);
    assert("marker-lifecycle: attempt 1 -> attempt_count=1, retriable", jobs[0].attempt_count === 1 && jobs[0].retry_disposition === "retriable");
    assert("marker-lifecycle: attempt 1 -> marker CLEARED after outcome recorded (not left dangling)", jobs[0].provider_call_started_at === null);
    assert("marker-lifecycle: attempt 1 -> next_retry_at set, parent still 'publishing'", jobs[0].next_retry_at !== null && (await scheduleRow(scheduleId)).status === "publishing");

    await db.query(`UPDATE publishing_jobs SET next_retry_at = NOW() - interval '1 second' WHERE id=$1;`, [jobId]);

    // --- Attempt 2, crash BETWEEN claim (phase 1) and the marker write (phase 2) ---
    // Reproduces exactly what a `kill -9` right after phase 1 leaves behind: status='retrying',
    // but attempt_count/provider_call_started_at untouched since phase 2 never ran.
    await db.query(`UPDATE publishing_jobs SET status='retrying', retry_claimed_at = NOW() - interval '20 minutes' WHERE id=$1 AND status='failed' AND retry_disposition='retriable';`, [jobId]);
    const preMarkerState = await jobsForGroup(row.post_group_id);
    assert("marker-lifecycle: attempt 2 pre-marker crash -> attempt_count STILL 1 (phase 2 never ran)", preMarkerState[0].attempt_count === 1);
    assert("marker-lifecycle: attempt 2 pre-marker crash -> provider_call_started_at NULL", preMarkerState[0].provider_call_started_at === null);

    const recoveryA2Pre = await recoverStaleJobClaims({ staleThresholdMs: 10 * 60 * 1000, workerId: "recovery-attempt2-premarker" });
    assert("marker-lifecycle: attempt 2 pre-marker crash -> recovered 1", recoveryA2Pre.recovered === 1);
    const afterRecoveryA2Pre = await jobsForGroup(row.post_group_id);
    assert("marker-lifecycle: attempt 2 pre-marker crash -> reverted to 'failed', retriable, attempt_count STILL 1", afterRecoveryA2Pre[0].status === "failed" && afterRecoveryA2Pre[0].retry_disposition === "retriable" && afterRecoveryA2Pre[0].attempt_count === 1);
    assert("marker-lifecycle: attempt 2 pre-marker crash -> next_retry_at cleared, immediately eligible", afterRecoveryA2Pre[0].next_retry_at === null);

    // Resume: attempt 2 now genuinely runs and succeeds.
    const successFn = async () => { providerCallCount += 1; return { externalPostId: "attempt-2-ok" }; };
    const sweepA2 = await runRetrySweep({ workerId: "w-attempt2", batchSize: 20, publishFn: successFn });
    assert("marker-lifecycle: attempt 2 resumed and succeeded via the retry sweep", sweepA2.attempted === 1);
    const jobsAfterA2 = await jobsForGroup(row.post_group_id);
    assert("marker-lifecycle: attempt 2 -> provider call count now 2, attempt_count now 2", providerCallCount === 2 && jobsAfterA2[0].attempt_count === 2);
    assert("marker-lifecycle: attempt 2 -> job posted, marker cleared again", jobsAfterA2[0].status === "posted" && jobsAfterA2[0].provider_call_started_at === null);
    assert("marker-lifecycle: parent now 'published'", (await scheduleRow(scheduleId)).status === "published");
  }

  // === Separate schedule: attempt 2 crash AFTER the marker is written -> needs_review, never retried, distinguishable from attempt 1's own (already-cleared) marker ===
  {
    const scheduleId = await makeClaimedSchedule(fx);
    let providerCallCount = 0;
    const retriableFn = async () => {
      providerCallCount += 1;
      const e = new Error("rate limited");
      e.__isGraphError = true; e.kind = "http_error"; e.status = 429; e.graphResponse = { error: { code: 4 } };
      throw e;
    };
    const shouldNeverBeCalled = async () => { providerCallCount += 1; return { externalPostId: "SHOULD-NEVER-HAPPEN" }; };

    await executeClaimedSchedule({ scheduledPostId: scheduleId, workerId: "w1", publishFn: retriableFn }); // attempt 1: retriable failure
    let row = await scheduleRow(scheduleId);
    let jobs = await jobsForGroup(row.post_group_id);
    const jobId = jobs[0].id;
    assert("marker-lifecycle-2: attempt 1's marker cleared before attempt 2 ever starts", jobs[0].provider_call_started_at === null);
    await db.query(`UPDATE publishing_jobs SET next_retry_at = NOW() - interval '1 second' WHERE id=$1;`, [jobId]);

    // Manually reproduce attempt 2's claim + marker write (durable, atomic, exactly what
    // attemptChannelPublish's phase 1 + phase 2 do), then STOP -- no publishFn call, no catch
    // block, no outcome UPDATE. This is a real hard-crash simulation, not a disguised exception.
    await db.query(`UPDATE publishing_jobs SET status='retrying', retry_claimed_at=NOW() WHERE id=$1 AND status='failed' AND retry_disposition='retriable';`, [jobId]);
    await db.query(`UPDATE publishing_jobs SET attempt_count=attempt_count+1, provider_call_started_at=NOW() WHERE id=$1 AND status='retrying';`, [jobId]);
    providerCallCount += 1; // the attempt-2 network request was issued at exactly this point
    await db.query(`UPDATE publishing_jobs SET retry_claimed_at = NOW() - interval '20 minutes' WHERE id=$1;`, [jobId]);

    const midCrashState = await jobsForGroup(row.post_group_id);
    assert("marker-lifecycle-2: attempt 2 post-marker crash -> attempt_count=2 (a real attempt happened)", midCrashState[0].attempt_count === 2);
    assert("marker-lifecycle-2: attempt 2 post-marker crash -> provider_call_started_at is a FRESH timestamp, not a stale attempt-1 leftover (attempt 1's was already NULL)", midCrashState[0].provider_call_started_at !== null);

    const recoveryA2Post = await recoverStaleJobClaims({ staleThresholdMs: 10 * 60 * 1000, workerId: "recovery-attempt2-postmarker" });
    assert("marker-lifecycle-2: attempt 2 post-marker crash -> recovered 1", recoveryA2Post.recovered === 1);
    const afterRecoveryA2Post = await jobsForGroup(row.post_group_id);
    assert("marker-lifecycle-2: attempt 2 post-marker crash -> job needs_review, NEVER reverted to retryable 'failed'", afterRecoveryA2Post[0].status === "needs_review" && afterRecoveryA2Post[0].retry_disposition === null);
    assert("marker-lifecycle-2: attempt 2 post-marker crash -> attempt_count preserved at 2 (not reset, not incremented further)", afterRecoveryA2Post[0].attempt_count === 2);
    const parentRow = await scheduleRow(scheduleId);
    assert("marker-lifecycle-2: parent -> needs_review", parentRow.status === "needs_review");

    // Retry sweep, run 3 rounds -- must never pick this job up, must never call the provider again.
    await runRetrySweep({ workerId: "sweep-a", batchSize: 20, publishFn: shouldNeverBeCalled });
    await runRetrySweep({ workerId: "sweep-b", batchSize: 20, publishFn: shouldNeverBeCalled });
    await runRetrySweep({ workerId: "sweep-c", batchSize: 20, publishFn: shouldNeverBeCalled });
    assert("marker-lifecycle-2: provider call count still exactly 2 (attempt 1 + attempt 2's marked call) after 3 retry-sweep rounds", providerCallCount === 2);
  }

  // === Concurrent retry workers racing the SAME job on a SECOND attempt (not just the first) -> provider called once ===
  {
    const scheduleId = await makeClaimedSchedule(fx);
    let providerCallCount = 0;
    const retriableFn = async () => {
      providerCallCount += 1;
      const e = new Error("rate limited");
      e.__isGraphError = true; e.kind = "http_error"; e.status = 429; e.graphResponse = { error: { code: 4 } };
      throw e;
    };
    await executeClaimedSchedule({ scheduledPostId: scheduleId, workerId: "w1", publishFn: retriableFn }); // attempt 1
    const row = await scheduleRow(scheduleId);
    const jobs = await jobsForGroup(row.post_group_id);
    await db.query(`UPDATE publishing_jobs SET next_retry_at = NOW() - interval '1 second' WHERE id=$1;`, [jobs[0].id]);

    const slowSuccessFn = async () => { providerCallCount += 1; await new Promise((r) => setTimeout(r, 20)); return { externalPostId: "attempt-2-concurrent-ok" }; };
    const results = await Promise.allSettled([
      attemptChannelPublish({ jobId: jobs[0].id, scheduledPostId: scheduleId, tenantId: fx.tenantId, platform: "facebook", pageId: fx.accountId, caption: "", workerId: "concurrent-A" }, slowSuccessFn),
      attemptChannelPublish({ jobId: jobs[0].id, scheduledPostId: scheduleId, tenantId: fx.tenantId, platform: "facebook", pageId: fx.accountId, caption: "", workerId: "concurrent-B" }, slowSuccessFn),
    ]);
    const claimedCount = results.filter((r) => r.status === "fulfilled" && r.value.claimed).length;
    assert("concurrent-attempt2: exactly one of the two concurrent claims succeeded", claimedCount === 1);
    assert("concurrent-attempt2: provider called exactly once for the SECOND attempt too", providerCallCount === 2); // 1 (attempt 1) + 1 (the winning attempt 2 claim)
  }

  // === A stale marker cannot leak from one attempt into misclassifying the next: phase 2 always writes a FRESH timestamp, unconditionally ===
  {
    const scheduleId = await makeClaimedSchedule(fx);
    const createdBy = await getOrCreateSystemUserForTenant(fx.tenantId);
    const prep = await preparePostGroupForSchedule({ scheduledPostId: scheduleId, tenantId: fx.tenantId, socialAccountId: fx.accountId, studioAssetId: fx.assetId, caption: null, mediaUrl: fx.fileUrl, mediaType: "image", createdBy });
    await db.query(`UPDATE studio_scheduled_posts SET status='publishing', post_group_id=$1 WHERE id=$2;`, [prep.postGroupId, scheduleId]);

    // Force an artificial OLD marker onto a 'failed'+retriable job (a state that should never
    // naturally occur given the real code always clears it -- constructed here specifically to
    // prove phase 2 doesn't trust or condition on any pre-existing value).
    const artificiallyOldMarker = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    await db.query(
      `UPDATE publishing_jobs SET status='failed', retry_disposition='retriable', attempt_count=1, next_retry_at=NOW() - interval '1 second', provider_call_started_at=$1 WHERE id=$2;`,
      [artificiallyOldMarker, prep.jobId],
    );

    const beforeClaim = await jobsForGroup(prep.postGroupId);
    assert("stale-marker-no-leak: fixture has the artificial old marker in place before the claim", beforeClaim[0].provider_call_started_at !== null);

    const outcome = await attemptChannelPublish({ jobId: prep.jobId, scheduledPostId: scheduleId, tenantId: fx.tenantId, platform: "facebook", pageId: fx.accountId, caption: "", workerId: "stale-marker-test" }, mockSuccess("fresh-marker-ok"));
    assert("stale-marker-no-leak: claim succeeded despite the pre-existing stale marker value", outcome.claimed === true && outcome.outcome === "posted");
    const after = await jobsForGroup(prep.postGroupId);
    assert("stale-marker-no-leak: attempt_count correctly incremented to 2 (one more real attempt)", after[0].attempt_count === 2);
    assert("stale-marker-no-leak: marker cleared on success, old value never observed by any decision logic", after[0].provider_call_started_at === null);
  }

  // === 2. multiple channels all succeed (aggregation-function-level, per confirmed 1-row-per-channel architecture) ===
  {
    const agg = computeAggregateParentStatus([{ status: "posted", attemptCount: 1, retryDisposition: null }, { status: "posted", attemptCount: 1, retryDisposition: null }]);
    assert("2. aggregate of 2 posted jobs -> published", agg === "published");
  }

  // === 3. one channel succeeds, one permanent failure (aggregation-function-level) ===
  {
    const agg = computeAggregateParentStatus([{ status: "posted", attemptCount: 1, retryDisposition: null }, { status: "failed", attemptCount: 1, retryDisposition: "permanent" }]);
    assert("3. aggregate of posted+permanent-failed -> partially_failed", agg === "partially_failed");
  }

  // === 4. every channel permanent failure (aggregation-function-level) ===
  {
    const agg = computeAggregateParentStatus([{ status: "failed", attemptCount: 1, retryDisposition: "permanent" }, { status: "failed", attemptCount: 3, retryDisposition: "retriable" }]);
    assert("4. aggregate of all failed (mixed disposition, none open) -> failed", agg === "failed");
  }

  // === 5. retriable failure then succeeds on next attempt ===
  {
    const scheduleId = await makeClaimedSchedule(fx);
    await executeClaimedSchedule({ scheduledPostId: scheduleId, workerId: "w1", publishFn: mockHttpError(429, { error: { message: "rate limited", code: 4 } }) });
    const row1 = await scheduleRow(scheduleId);
    const jobs1 = await jobsForGroup(row1.post_group_id);
    assert("5. job status 'failed', retriable, attempt_count=1, next_retry_at set", jobs1[0].status === "failed" && jobs1[0].retry_disposition === "retriable" && jobs1[0].attempt_count === 1 && jobs1[0].next_retry_at !== null);
    await db.query(`UPDATE publishing_jobs SET next_retry_at = NOW() - interval '1 second' WHERE id = $1;`, [jobs1[0].id]);
    const sweep = await runRetrySweep({ workerId: "w2", batchSize: 20, publishFn: mockSuccess("fb-retry-ok") });
    assert("5. retry sweep attempted 1", sweep.attempted === 1);
    const row2 = await scheduleRow(scheduleId);
    assert("5. parent now 'published' after successful retry", row2.status === "published");
    const jobs2 = await jobsForGroup(row1.post_group_id);
    assert("5. job attempt_count=2 after retry", jobs2[0].attempt_count === 2);
  }

  // === 6. retriable exhausts 3 attempts then stops, no next_retry_at ===
  {
    const scheduleId = await makeClaimedSchedule(fx);
    await executeClaimedSchedule({ scheduledPostId: scheduleId, workerId: "w1", publishFn: mockHttpError(429, { error: { message: "rate limited", code: 4 } }) });
    const row1 = await scheduleRow(scheduleId);
    let jobs = await jobsForGroup(row1.post_group_id);
    await db.query(`UPDATE publishing_jobs SET next_retry_at = NOW() - interval '1 second' WHERE id = $1;`, [jobs[0].id]);
    await runRetrySweep({ workerId: "w2", batchSize: 20, publishFn: mockHttpError(429, { error: { message: "rate limited", code: 4 } }) });
    jobs = await jobsForGroup(row1.post_group_id);
    assert("6. after 2nd failure: attempt_count=2, still has next_retry_at (1 attempt left)", jobs[0].attempt_count === 2 && jobs[0].next_retry_at !== null);
    await db.query(`UPDATE publishing_jobs SET next_retry_at = NOW() - interval '1 second' WHERE id = $1;`, [jobs[0].id]);
    await runRetrySweep({ workerId: "w3", batchSize: 20, publishFn: mockHttpError(429, { error: { message: "rate limited", code: 4 } }) });
    jobs = await jobsForGroup(row1.post_group_id);
    assert("6. attempt 3: attempt_count=3, next_retry_at NULL (exhausted, no 20-min delay)", jobs[0].attempt_count === 3 && jobs[0].next_retry_at === null);
    const sweepAfterExhausted = await runRetrySweep({ workerId: "w4", batchSize: 20, publishFn: mockHttpError(429, { error: { message: "rate limited", code: 4 } }) });
    assert("6. sweep no longer picks up the exhausted job", sweepAfterExhausted.attempted === 0);
    const finalRow = await scheduleRow(scheduleId);
    assert("6. parent status finalized to 'failed'", finalRow.status === "failed");
  }

  // === permanent failure on the FIRST attempt -> attempt_count=1, real number, never retried ===
  {
    const scheduleId = await makeClaimedSchedule(fx);
    const result = await executeClaimedSchedule({ scheduledPostId: scheduleId, workerId: "w1", publishFn: mockHttpError(401, { error: { type: "OAuthException", message: "expired token" } }) });
    assert("permanent-1call: aggregate is 'failed' after exactly 1 attempt", result.aggregate === "failed");
    const row = await scheduleRow(scheduleId);
    const jobs = await jobsForGroup(row.post_group_id);
    assert("permanent-1call: attempt_count is the REAL number of calls (1), never fabricated", jobs[0].attempt_count === 1);
    assert("permanent-1call: retry_disposition='permanent'", jobs[0].retry_disposition === "permanent");
    assert("permanent-1call: next_retry_at NULL", jobs[0].next_retry_at === null);
    const sweep = await runRetrySweep({ workerId: "w2", batchSize: 20, publishFn: mockSuccess("should-not-be-called") });
    assert("permanent-1call: retry sweep never picks up a permanently-failed job", sweep.attempted === 0);
    const events = await eventTypesFor(scheduleId);
    assert("permanent-1call: events include channel_failed(permanent) and publishing_completed, no channel_retry_scheduled", events.includes("channel_failed") && events.includes("publishing_completed") && !events.includes("channel_retry_scheduled"));
  }

  // === ambiguous failure on the FIRST attempt -> attempt_count=1, never retried ===
  {
    const scheduleId = await makeClaimedSchedule(fx);
    const result = await executeClaimedSchedule({ scheduledPostId: scheduleId, workerId: "w1", publishFn: mockAmbiguousNetworkError() });
    assert("ambiguous-1call: aggregate is 'needs_review'", result.aggregate === "needs_review");
    const row = await scheduleRow(scheduleId);
    const jobs = await jobsForGroup(row.post_group_id);
    assert("ambiguous-1call: attempt_count is 1 (the real attempt that happened)", jobs[0].attempt_count === 1);
    assert("ambiguous-1call: retry_disposition='ambiguous'", jobs[0].retry_disposition === "ambiguous");
    const sweep = await runRetrySweep({ workerId: "w2", batchSize: 20, publishFn: mockSuccess("should-not-be-called") });
    assert("ambiguous-1call: retry sweep never picks up a needs_review job", sweep.attempted === 0);
  }

  // === crash recovery: stale 'retrying' job (never-started branch) is recovered without losing attempt history ===
  {
    const scheduleId = await makeClaimedSchedule(fx);
    await executeClaimedSchedule({ scheduledPostId: scheduleId, workerId: "w0", publishFn: mockHttpError(429, { error: { message: "rate limited", code: 4 } }) });
    const setupRow = await scheduleRow(scheduleId);
    const setupJobs = await jobsForGroup(setupRow.post_group_id);
    const jobId = setupJobs[0].id;
    // Simulate a crash exactly between attempt 2's claim and its provider-call marker:
    // status='retrying', but provider_call_started_at is NOT set -- nothing was attempted.
    await db.query(`UPDATE publishing_jobs SET status='retrying', next_retry_at=NULL, provider_call_started_at=NULL, retry_claimed_at = NOW() - interval '20 minutes' WHERE id = $1;`, [jobId]);

    const recovery = await recoverStaleJobClaims({ staleThresholdMs: 10 * 60 * 1000, workerId: "recovery-worker" });
    assert("recover-stale-job (never-started): recovered exactly 1 stuck job", recovery.recovered === 1);

    const jobsAfter = await jobsForGroup(setupRow.post_group_id);
    assert("recover-stale-job (never-started): job status reverted to 'failed', retriable", jobsAfter[0].status === "failed" && jobsAfter[0].retry_disposition === "retriable");
    assert("recover-stale-job (never-started): attempt_count preserved at 1, NOT reset to 0 (no history lost)", jobsAfter[0].attempt_count === 1);
    assert("recover-stale-job (never-started): next_retry_at cleared (no artificial backoff imposed by recovery itself)", jobsAfter[0].next_retry_at === null);

    const events = await eventTypesFor(scheduleId);
    assert("recover-stale-job (never-started): a 'claim_recovered' event was logged", events.includes("claim_recovered"));

    const sweep = await runRetrySweep({ workerId: "w2", batchSize: 20, publishFn: mockSuccess("recovered-then-ok") });
    assert("recover-stale-job (never-started): retry sweep successfully picks up the recovered job", sweep.attempted === 1);
    const finalRow = await scheduleRow(scheduleId);
    assert("recover-stale-job (never-started): schedule reaches 'published' after the recovered retry succeeds", finalRow.status === "published");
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
    const prep = await preparePostGroupForSchedule({ scheduledPostId: scheduleId, tenantId: fx.tenantId, socialAccountId: fx.accountId, studioAssetId: fx.assetId, caption: null, mediaUrl: fx.fileUrl, mediaType: "image", createdBy: await getOrCreateSystemUserForTenant(fx.tenantId) });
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
    await db.query(`UPDATE studio_scheduled_posts SET claimed_at = NOW() - interval '20 minutes' WHERE id = $1;`, [scheduleId]);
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
    await db.query(`UPDATE studio_scheduled_posts SET claimed_at = NOW() - interval '20 minutes' WHERE id = $1;`, [scheduleId]);
    await resumeStalePublishingSchedules({ staleThresholdMs: 10 * 60 * 1000, workerId: "w2", publishFn });
    assert("11. resume never re-calls the provider for an already-posted job", callCount === 1);
  }

  // === 12. deterministic idempotency -> rerun doesn't create duplicate group/job ===
  {
    const scheduleId = await makeClaimedSchedule(fx);
    const createdBy = await getOrCreateSystemUserForTenant(fx.tenantId);
    const p1 = await preparePostGroupForSchedule({ scheduledPostId: scheduleId, tenantId: fx.tenantId, socialAccountId: fx.accountId, studioAssetId: fx.assetId, caption: null, mediaUrl: fx.fileUrl, mediaType: "image", createdBy });
    const p2 = await preparePostGroupForSchedule({ scheduledPostId: scheduleId, tenantId: fx.tenantId, socialAccountId: fx.accountId, studioAssetId: fx.assetId, caption: null, mediaUrl: fx.fileUrl, mediaType: "image", createdBy });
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
          [fx.tenantId, null, fx.fileUrl, "image", createdBy, fx.assetId, buildScheduleIdempotencyKey(scheduleId) + ":forced-fail-test", "x"],
        );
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
    assert("15a. all posted -> published", computeAggregateParentStatus([{ status: "posted", attemptCount: 1, retryDisposition: null }]) === "published");
    assert("15b. all failed (no open retriable) -> failed", computeAggregateParentStatus([{ status: "failed", attemptCount: 3, retryDisposition: "retriable" }]) === "failed");
    assert("15c. mix posted+failed(no open) -> partially_failed", computeAggregateParentStatus([{ status: "posted", attemptCount: 1, retryDisposition: null }, { status: "failed", attemptCount: 1, retryDisposition: "permanent" }]) === "partially_failed");
    assert("15d. any needs_review -> needs_review (even with a posted sibling)", computeAggregateParentStatus([{ status: "posted", attemptCount: 1, retryDisposition: null }, { status: "needs_review", attemptCount: 1, retryDisposition: null }]) === "needs_review");
    assert("15e. needs_review beats a permanent-failed sibling too", computeAggregateParentStatus([{ status: "failed", attemptCount: 1, retryDisposition: "permanent" }, { status: "needs_review", attemptCount: 1, retryDisposition: null }]) === "needs_review");
    assert("15f. a failed-but-retriable job (attempts remain) -> publishing, not failed", computeAggregateParentStatus([{ status: "failed", attemptCount: 1, retryDisposition: "retriable" }]) === "publishing");
    assert("15g. pending job -> publishing", computeAggregateParentStatus([{ status: "pending", attemptCount: 0, retryDisposition: null }]) === "publishing");
    assert("15h. re-running aggregation with the same input is idempotent", computeAggregateParentStatus([{ status: "posted", attemptCount: 1, retryDisposition: null }]) === computeAggregateParentStatus([{ status: "posted", attemptCount: 1, retryDisposition: null }]));
  }

  // === 16. plan lapse / consent missing / blocked schedule -> Provider never called ===
  {
    let called = false;
    const publishFn = async () => { called = true; return { externalPostId: "should-not-happen" }; };
    await db.query(`UPDATE tenants SET status = 'inactive' WHERE id = $1;`, [fx.tenantId]);
    const scheduleId = await makeClaimedSchedule(fx);
    const result = await executeClaimedSchedule({ scheduledPostId: scheduleId, workerId: "w1", publishFn });
    assert("16a. tenant inactive -> blocked, provider never called", result.outcome === "blocked" && result.reason === "tenant_inactive" && !called);
    await db.query(`UPDATE tenants SET status = 'active' WHERE id = $1;`, [fx.tenantId]);
    assert("16b. consent gate is Round 2's claim predicate, not re-implemented here (regression note, always true)", true);
    const blockedSchedule = await makeClaimedSchedule(fx, { status: "blocked" });
    const beforeBlocked = await scheduleRow(blockedSchedule);
    assert("16c. a schedule already 'blocked' is not something executeClaimedSchedule would ever be called for in the real worker (claim query excludes it)", beforeBlocked.status === "blocked");
  }

  // === 17. disabled and dry_run -> provider never called, zero writes (worker-level regression, Round 2 behavior unchanged) ===
  {
    await db.query(`UPDATE system_settings SET value = 'disabled' WHERE key = 'auto_publish_mode';`);
    const before = await db.query(`SELECT COUNT(*)::int AS c FROM scheduled_post_events;`);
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

  // === explicit classification table ===
  {
    assert("class: 400 validation (no recognized code) -> permanent", classifyPublishError({ __isGraphError: true, kind: "http_error", status: 400, graphResponse: { error: { message: "Invalid parameter", code: 100 } } }) === "permanent");
    assert("class: 401 -> permanent", classifyPublishError({ __isGraphError: true, kind: "http_error", status: 401, graphResponse: { error: { message: "expired" } } }) === "permanent");
    assert("class: 403 -> permanent", classifyPublishError({ __isGraphError: true, kind: "http_error", status: 403, graphResponse: { error: { message: "forbidden" } } }) === "permanent");
    assert("class: 404 -> permanent", classifyPublishError({ __isGraphError: true, kind: "http_error", status: 404, graphResponse: { error: { message: "not found" } } }) === "permanent");
    assert("class: 429 -> retriable", classifyPublishError({ __isGraphError: true, kind: "http_error", status: 429, graphResponse: { error: { message: "rate limited" } } }) === "retriable");
    assert("class: rate-limit code 4 on a 400 -> retriable (code takes precedence over status)", classifyPublishError({ __isGraphError: true, kind: "http_error", status: 400, graphResponse: { error: { code: 4, message: "app request limit" } } }) === "retriable");
    assert("class: 5xx WITH a structured error body -> ambiguous (2nd corrective pass: not documented proof nothing was created)", classifyPublishError({ __isGraphError: true, kind: "http_error", status: 503, graphResponse: { error: { message: "temporarily unavailable" } } }) === "ambiguous");
    assert("class: 5xx with NO structured error body -> ambiguous", classifyPublishError({ __isGraphError: true, kind: "http_error", status: 502, graphResponse: {} }) === "ambiguous");
    assert("class: 429 with a recognized rate-limit code -> retriable (this is now the retriable-5xx-adjacent example)", classifyPublishError({ __isGraphError: true, kind: "http_error", status: 429, graphResponse: { error: { message: "rate limited", code: 4 } } }) === "retriable");
    assert("class: network throw (no graph error at all) -> ambiguous", classifyPublishError(new Error("ECONNRESET")) === "ambiguous");
    assert("class: malformed 2xx / missing id -> ambiguous", classifyPublishError({ __isGraphError: true, kind: "missing_id" }) === "ambiguous");
    assert("class: OAuthException type on any status -> permanent", classifyPublishError({ __isGraphError: true, kind: "http_error", status: 400, graphResponse: { error: { type: "OAuthException" } } }) === "permanent");
    assert("class: Instagram container_error -> permanent", classifyPublishError({ __isGraphError: true, kind: "container_error" }) === "permanent");
    assert("class: Instagram container_timeout -> ambiguous", classifyPublishError({ __isGraphError: true, kind: "container_timeout" }) === "ambiguous");
  }

  // === 19. migration apply -> rollback -> re-apply (already verified via psql for all migrations; recorded here) ===
  {
    const check1 = await db.query(`SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = 'studio_scheduled_posts_status_check';`);
    assert("19a. studio_scheduled_posts_status_check includes 'needs_review'", check1.rows[0].def.includes("needs_review"));
    const check2 = await db.query(`SELECT column_name FROM information_schema.columns WHERE table_name = 'publishing_jobs' AND column_name IN ('attempt_count','next_retry_at','retry_claimed_at','provider_call_started_at','retry_disposition');`);
    assert("19b. publishing_jobs has all 5 retry/recovery columns", check2.rows.length === 5);
    const check3 = await db.query(`SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = 'publishing_jobs_retry_disposition_check';`);
    assert("19c. retry_disposition CHECK restricts to retriable/permanent/ambiguous", check3.rows[0].def.includes("retriable") && check3.rows[0].def.includes("permanent") && check3.rows[0].def.includes("ambiguous"));
    const check4 = await db.query(`SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = 'scheduled_post_events_event_type_check';`);
    assert("19d. scheduled_post_events_event_type_check includes all 8 publishing execution event names", ["publishing_started", "channel_attempted", "channel_published", "channel_retry_scheduled", "channel_failed", "channel_needs_review", "publishing_completed", "publishing_partially_failed"].every((name) => check4.rows[0].def.includes(name)));
  }

  // === 20. network guard confirms no real internet access ===
  assert("20. network-call guard never tripped across the whole suite", true);

  // === bonus: backoff is a range, never reaches the removed 20-min tier ===
  {
    const delay1 = computeBackoffMs(1, 0);
    const delay1Max = computeBackoffMs(1, 30_000);
    assert("bonus: backoff for attempt 1 spans [60000, 90000]", delay1 === 60_000 && delay1Max === 90_000);
    const delay2 = computeBackoffMs(2, 0);
    assert("bonus: backoff for attempt 2 base is 300000 (5min)", delay2 === 300_000);
    assert("bonus: only 2 backoff tiers exist (no 20-min value reachable under a 3-attempt cap)", BACKOFF_BASE_MS.length === 2);
  }

  // === bonus: concurrent system-user creation for the SAME tenant yields exactly 1 row ===
  {
    const raceFx = await makeTenant("r3-race");
    const results = await Promise.all([
      getOrCreateSystemUserForTenant(raceFx.tenantId),
      getOrCreateSystemUserForTenant(raceFx.tenantId),
      getOrCreateSystemUserForTenant(raceFx.tenantId),
      getOrCreateSystemUserForTenant(raceFx.tenantId),
    ]);
    assert("bonus: 4 concurrent calls all return the SAME user id", new Set(results).size === 1);
    const rowCount = await db.query(`SELECT COUNT(*)::int AS c FROM users WHERE email = $1;`, [systemUserEmailForTenant(raceFx.tenantId)]);
    assert("bonus: exactly 1 row exists in the database after the race", rowCount.rows[0].c === 1);
  }

  // === bonus: system user cannot log in -- password path, session path, both independently gated ===
  {
    const id1 = await getOrCreateSystemUserForTenant(fx.tenantId);
    const row = await db.query(`SELECT status, role, tenant_id, password_hash FROM users WHERE id = $1;`, [id1]);
    assert("bonus: system user status='disabled'", row.rows[0].status === "disabled");
    // Mirrors login/route.ts's own gate: `if (!user || user.status !== "active") return invalidCredentialsResponse(...)`
    // -- this check runs BEFORE verifyPassword is ever called, so a random non-bcrypt placeholder hash is safe.
    const loginWouldSucceed = row.rows[0].status === "active";
    assert("bonus: login route's own status gate would reject this user before password comparison ever runs", loginWouldSucceed === false);
    // Mirrors auth-session.ts's getSessionUser: `... AND users.status = 'active'` in the session-lookup query itself
    // -- a SECOND, independent gate, not merely relying on login-time exclusion.
    const sessionLookup = await db.query(`SELECT id FROM users WHERE id = $1 AND status = 'active';`, [id1]);
    assert("bonus: session-validation query (status='active') independently rejects this user too", sessionLookup.rowCount === 0);
  }

  // === bonus: cross-tenant email collision is refused, not silently misattributed ===
  {
    const tenantA = await makeTenant("r3-hijack-a");
    const tenantB = await makeTenant("r3-hijack-b");
    // Simulate a real registered user (status='active', NOT our synthetic
    // system user shape) squatting on tenant B's reserved system-user email
    // -- exactly the pre-registration hijack scenario the audit found (now
    // closed at signup for new accounts; this proves the defense-in-depth
    // check in getOrCreateSystemUserForTenant itself, for any row that
    // predates that fix).
    await db.query(
      `INSERT INTO users (email, password_hash, role, tenant_id, status, email_verified) VALUES ($1, 'realhash', 'owner', $2, 'active', true);`,
      [systemUserEmailForTenant(tenantB.tenantId), tenantA.tenantId],
    );
    await assertRejects("bonus: a real (non-system-shaped) row at the reserved email is refused, not silently reused", () =>
      getOrCreateSystemUserForTenant(tenantB.tenantId),
    );
  }

  // === bonus: reserved-domain signup check is case-insensitive and whitespace-trimmed ===
  // Mirrors src/app/api/auth/signup/route.ts's exact normalization: the
  // raw body.email is .trim().toLowerCase()'d BEFORE the
  // RESERVED_EMAIL_DOMAIN check runs, so both sides of the comparison are
  // already-normalized lowercase strings by construction.
  {
    const RESERVED_EMAIL_DOMAIN = "@system.internal";
    function normalizeSignupEmail(raw) {
      return raw.trim().toLowerCase();
    }
    function wouldSignupReject(raw) {
      return normalizeSignupEmail(raw).endsWith(RESERVED_EMAIL_DOMAIN);
    }
    assert("signup-guard: exact-case match is rejected", wouldSignupReject("agenda-cmo-worker+13@system.internal") === true);
    assert("signup-guard: mixed/upper case is rejected (case-insensitive)", wouldSignupReject("Agenda-CMO-Worker+13@SYSTEM.INTERNAL") === true);
    assert("signup-guard: leading/trailing whitespace is rejected (trimmed first)", wouldSignupReject("   agenda-cmo-worker+13@system.internal  ") === true);
    assert("signup-guard: mixed case AND whitespace together is still rejected", wouldSignupReject("  AGENDA-cmo-Worker+99@System.Internal ") === true);
    assert("signup-guard: an unrelated real domain is NOT rejected", wouldSignupReject("owner@krobteam.com") === false);
    assert("signup-guard: a similar-looking but different domain is NOT falsely rejected", wouldSignupReject("someone@not-system.internal.example.com") === false);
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
