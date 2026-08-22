// Automated tests for the Round 8 Corrective Audit of the Agenda CMO
// auto-publish worker's dry_run preview (src/lib/agenda-cmo-worker.ts's
// evaluateDryRun, and its two root-cause fixes: (1) wouldClaim now
// re-derives the SAME tenant_status/account_status pre-flight
// agenda-cmo-schedule-runner.ts's executeClaimedSchedule performs, so it
// can never over-report what live would actually claim-and-keep-claimed;
// (2) wouldBlockOverdue is no longer capped at batchSize, matching
// blockOverdueSchedules's real unbounded UPDATE).
//
// No TS test runner exists in this repo -- same as every prior round,
// this mirrors the real module's exact SQL and control flow in plain JS.
// Keep this file's queries in sync with src/lib/agenda-cmo-worker.ts,
// src/lib/agenda-cmo-schedule-runner.ts, and src/lib/agenda-cmo-consent.ts
// by hand.
//
// Requires an isolated schema-only clone of the real database (built
// 2026-09-08 the same way round1-schema-constraint-tests.mjs's header
// documents, database name n8n_round8_test) with every migration through
// 20260830_* already applied (the clone was dumped directly from the
// real "n8n" database's current schema, which already carries all 19
// Round 1-7 migrations). Never run this against "n8n" itself.
//
// Network guard (corrective audit's explicit new requirement): fails
// immediately on ANY http/https request, not just fetch() -- the prior
// rounds' guard only patched fetch. dry_run must never make an external
// call of any kind; this makes that a hard test failure, not just an
// assumption.
import http from "node:http";
import https from "node:https";
import { createHash } from "node:crypto";
import pg from "pg";
const { Pool } = pg;

const originalFetch = globalThis.fetch;
globalThis.fetch = async (...args) => {
  throw new Error(`NETWORK CALL BLOCKED BY TEST GUARD: fetch() called with ${JSON.stringify(args[0])}`);
};
for (const mod of [http, https]) {
  const originalRequest = mod.request;
  const originalGet = mod.get;
  mod.request = (...args) => {
    throw new Error(`NETWORK CALL BLOCKED BY TEST GUARD: ${mod === http ? "http" : "https"}.request() called with ${JSON.stringify(args[0])}`);
  };
  mod.get = (...args) => {
    throw new Error(`NETWORK CALL BLOCKED BY TEST GUARD: ${mod === http ? "http" : "https"}.get() called with ${JSON.stringify(args[0])}`);
  };
  void originalRequest;
  void originalGet;
}

const db = new Pool({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT),
  database: "n8n_round8_test",
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  max: 10,
});

let pass = 0, fail = 0;
function assert(name, cond, detail) {
  if (cond) { pass++; console.log(`PASS: ${name}`); }
  else { fail++; console.log(`FAIL: ${name}${detail ? " -- " + detail : ""}`); }
}

// =====================================================================
// Mirrors of src/lib/agenda-cmo-consent.ts -- keep in sync by hand.
// =====================================================================
const CONSENT_COPY_VERSION = "2026-08-25-v1";
const SUPPORTED_CONSENT_VERSIONS = new Set([CONSENT_COPY_VERSION]);

function normalizeCaption(value) {
  return (value ?? "").trim();
}

function canonicalFingerprintPayload(input) {
  return JSON.stringify({
    tenantId: input.tenantId,
    scheduledPostId: input.scheduledPostId,
    studioAssetId: input.studioAssetId,
    caption: normalizeCaption(input.caption),
    platform: input.platform,
    socialAccountId: input.socialAccountId,
    scheduledAtUtc: input.scheduledAtUtc,
    timezone: input.timezone,
    consentVersion: input.consentVersion,
  });
}

function computeConsentFingerprint(input) {
  return createHash("sha256").update(canonicalFingerprintPayload(input)).digest("hex");
}

function evaluateConsentIntegrity({ current, storedFingerprint }) {
  if (!SUPPORTED_CONSENT_VERSIONS.has(current.consentVersion)) {
    return { ok: false, reason: "unsupported_consent_version" };
  }
  if (!storedFingerprint) {
    return { ok: false, reason: "missing_fingerprint" };
  }
  const recomputed = computeConsentFingerprint(current);
  return recomputed === storedFingerprint ? { ok: true } : { ok: false, reason: "fingerprint_mismatch" };
}

// =====================================================================
// Mirrors of src/lib/agenda-cmo-worker.ts -- keep in sync by hand.
// =====================================================================
const OVERDUE_THRESHOLD_MS = 15 * 60 * 1000;
const RETRY_SWEEP_BATCH_SIZE = 20;

const DUE_WINDOW_WHERE_SQL = `
  ssp.status = 'scheduled'
  AND ssp.scheduled_at <= NOW()
  AND ssp.scheduled_at >= NOW() - ($1 || ' milliseconds')::interval
`;
const ELIGIBILITY_WHERE_SQL = `
  ${DUE_WINDOW_WHERE_SQL}
  AND ssp.auto_publish_authorized_at IS NOT NULL
`;
const ELIGIBILITY_ORDER_LIMIT_SQL = `ORDER BY ssp.scheduled_at ASC LIMIT $2`;

// asOf: optional explicit Date used in place of NOW() for exact boundary
// tests (real wall-clock NOW() drifts by however long the query takes to
// reach postgres -- unusable for testing an exact 14:59/15:00 boundary).
// When omitted, uses the database's own NOW() exactly like production.
async function evaluateDryRunMirror({ batchSize, overdueThresholdMs, asOf }) {
  // Each query below has its own independent $N numbering (a fresh
  // db.query call), so the "now" placeholder's number differs per query
  // depending on how many other params precede it -- nowExpr3 is for the
  // 3-param candidates query ($1=threshold,$2=batchSize,$3=asOf),
  // nowExpr2 is for every 2-param query ($1=threshold or $1=limit,
  // $2=asOf).
  const nowExpr3 = asOf ? "$3::timestamptz" : "NOW()";
  const nowExpr2 = asOf ? "$2::timestamptz" : "NOW()";
  const extraParams = asOf ? [asOf] : [];

  const candidates = await db.query(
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
      WHERE ssp.status = 'scheduled'
        AND ssp.scheduled_at <= ${nowExpr3}
        AND ssp.scheduled_at >= ${nowExpr3} - ($1 || ' milliseconds')::interval
        AND ssp.auto_publish_authorized_at IS NOT NULL
      ORDER BY ssp.scheduled_at ASC LIMIT $2;
    `,
    [overdueThresholdMs, batchSize, ...extraParams],
  );

  const wouldClaim = [];
  const blockedByConsent = [];
  const blockedByPlan = [];
  const blockedByConnection = [];

  for (const row of candidates.rows) {
    const id = Number(row.id);
    const tenantId = Number(row.tenant_id);
    const timezone = row.auto_publish_consent_timezone;
    const accountTenantMismatch = Number(row.account_tenant_id) !== tenantId;

    const integrity = accountTenantMismatch
      ? { ok: false, reason: "cross_tenant_account" }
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
    const isPastExpiry = row.expires_at !== null && new Date(row.expires_at).getTime() <= (asOf ? asOf.getTime() : Date.now());
    if (row.account_status === "inactive" || isPastExpiry) {
      blockedByConnection.push({
        id, tenantId,
        reason: row.account_status === "inactive" ? "account_inactive" : "connection_expired",
        timezone,
      });
      continue;
    }
    wouldClaim.push({ id, tenantId });
  }

  const missingConsent = await db.query(
    `
      SELECT ssp.id, ssp.tenant_id FROM studio_scheduled_posts ssp
      WHERE ssp.status = 'scheduled'
        AND ssp.scheduled_at <= ${nowExpr2}
        AND ssp.scheduled_at >= ${nowExpr2} - ($1 || ' milliseconds')::interval
        AND ssp.auto_publish_authorized_at IS NULL
      ORDER BY ssp.scheduled_at ASC;
    `,
    [overdueThresholdMs, ...extraParams],
  );
  for (const row of missingConsent.rows) {
    blockedByConsent.push({ id: Number(row.id), tenantId: Number(row.tenant_id), reason: "missing_consent", timezone: null });
  }

  const overdue = await db.query(
    `
      SELECT id, tenant_id FROM studio_scheduled_posts
      WHERE status = 'scheduled'
        AND scheduled_at < ${nowExpr2} - ($1 || ' milliseconds')::interval
      ORDER BY scheduled_at ASC;
    `,
    [overdueThresholdMs, ...extraParams],
  );

  const retryEligible = await db.query(
    `
      SELECT pj.id, ssp.id AS scheduled_post_id, pg.tenant_id
      FROM publishing_jobs pj
      JOIN post_groups pg ON pg.id = pj.post_group_id
      LEFT JOIN studio_scheduled_posts ssp ON ssp.post_group_id = pg.id
      WHERE pj.status = 'failed'
        AND pj.retry_disposition = 'retriable'
        AND pj.attempt_count < 3
        AND (pj.next_retry_at IS NULL OR pj.next_retry_at <= ${nowExpr2})
      ORDER BY pj.next_retry_at ASC NULLS FIRST
      LIMIT $1;
    `,
    asOf ? [RETRY_SWEEP_BATCH_SIZE, asOf] : [RETRY_SWEEP_BATCH_SIZE],
  );

  const needsReview = await db.query(
    `SELECT id, tenant_id FROM studio_scheduled_posts WHERE status = 'needs_review' ORDER BY scheduled_at ASC;`,
  );

  return {
    wouldClaim,
    wouldBlockOverdue: overdue.rows.map((r) => ({ id: Number(r.id), tenantId: Number(r.tenant_id) })),
    blockedByConsent,
    blockedByPlan,
    blockedByConnection,
    retryEligible: retryEligible.rows.map((r) => ({
      jobId: Number(r.id),
      scheduledPostId: r.scheduled_post_id !== null ? Number(r.scheduled_post_id) : null,
      tenantId: r.tenant_id !== null ? Number(r.tenant_id) : null,
    })),
    needsReview: needsReview.rows.map((r) => ({ id: Number(r.id), tenantId: Number(r.tenant_id) })),
  };
}

// =====================================================================
// Seed data
// =====================================================================
const T1 = 900001; // primary tenant, active
const T2 = 900002; // suspended tenant (blockedByPlan)
const T3 = 900003; // isolation-test tenant A
const T4 = 900004; // isolation-test tenant B
const T5 = 900005; // "foreign" tenant (cross_tenant_account source)

async function seed() {
  await db.query(`DELETE FROM publishing_jobs WHERE tenant_id = ANY($1);`, [[T1, T2, T3, T4, T5]]);
  await db.query(`DELETE FROM studio_scheduled_posts WHERE tenant_id = ANY($1);`, [[T1, T2, T3, T4, T5]]);
  await db.query(`DELETE FROM post_groups WHERE tenant_id = ANY($1);`, [[T1, T2, T3, T4, T5]]);
  await db.query(`DELETE FROM studio_assets WHERE tenant_id = ANY($1);`, [[T1, T2, T3, T4, T5]]);
  await db.query(`DELETE FROM social_accounts WHERE tenant_id = ANY($1);`, [[T1, T2, T3, T4, T5]]);
  await db.query(`DELETE FROM users WHERE tenant_id = ANY($1);`, [[T1, T2, T3, T4, T5]]);
  await db.query(`DELETE FROM tenants WHERE id = ANY($1);`, [[T1, T2, T3, T4, T5]]);

  for (const [id, status] of [[T1, "active"], [T2, "suspended"], [T3, "active"], [T4, "active"], [T5, "active"]]) {
    await db.query(
      `INSERT INTO tenants (id, tenant_id, tenant_name, status, plan) VALUES ($1, $2, $3, $4, 'starter');`,
      [id, `round8-test-${id}`, `Round 8 Test Tenant ${id}`, status],
    );
    await db.query(
      `INSERT INTO users (id, email, password_hash, role, tenant_id) VALUES ($1, $2, 'x', 'owner', $3);`,
      [id, `round8-test-${id}@example.test`, id],
    );
    await db.query(
      `INSERT INTO studio_assets (id, tenant_id, type, file_url, source) VALUES ($1, $2, 'image', 'https://example.test/a.jpg', 'upload');`,
      [id, id],
    );
  }

  // Social accounts
  const accounts = [
    [900001, T1, "active", null],       // valid account for T1 happy-path rows
    [900002, T1, "inactive", null],     // account_inactive
    [900003, T1, "expiring_soon", new Date(Date.now() - 86400000)], // connection_expired (past expiry, status not 'inactive')
    [900004, T2, "active", null],       // T2's account is fine; tenant itself is suspended
    [900005, T3, "active", null],       // isolation A
    [900006, T4, "active", null],       // isolation B
    [900007, T5, "active", null],       // foreign account (cross_tenant_account source)
    [900008, T1, "active", null],       // retryEligible's social_account_id
  ];
  for (const [id, tenantId, status, expiresAt] of accounts) {
    await db.query(
      `INSERT INTO social_accounts (id, tenant_id, platform, page_id, page_name, access_token_ciphertext, access_token_iv, connected_by, status, expires_at)
       VALUES ($1, $2, 'facebook', $3, $3, 'ciphertext', 'iv', $4, $5, $6);`,
      [id, tenantId, `page-${id}`, tenantId, status, expiresAt],
    );
  }

  const now = Date.now();
  const min = 60 * 1000;

  function validConsent({ tenantId, scheduledPostId, studioAssetId, caption, platform, socialAccountId, scheduledAt, timezone }) {
    const scheduledAtUtc = new Date(scheduledAt).toISOString();
    const consentVersion = CONSENT_COPY_VERSION;
    const fingerprint = computeConsentFingerprint({
      tenantId, scheduledPostId, studioAssetId, caption, platform, socialAccountId, scheduledAtUtc, timezone, consentVersion,
    });
    return { authorizedAt: new Date(now - 3600000), consentVersion, fingerprint, timezone };
  }

  // scheduled_posts rows: [id, tenantId, socialAccountId, studioAssetId, caption, scheduledAtOffsetMs (from now), status, consentSpec]
  // consentSpec: null (no consent at all) | 'valid' | 'missing_fingerprint' | 'fingerprint_mismatch' | 'unsupported_version' | 'skip' (test sets it manually after)
  const rows = [];

  // 1. Happy path -- would claim
  rows.push({ id: 910001, tenantId: T1, socialAccountId: 900001, assetId: T1, caption: "happy path", scheduledOffsetMs: -5 * min, status: "scheduled", consent: "valid" });

  // 2. Overdue, WITH consent -- must land only in wouldBlockOverdue
  rows.push({ id: 910002, tenantId: T1, socialAccountId: 900001, assetId: T1, caption: "overdue with consent", scheduledOffsetMs: -20 * min, status: "scheduled", consent: "valid" });

  // 3. Overdue, WITHOUT consent -- must land only in wouldBlockOverdue (not double-counted under blockedByConsent)
  rows.push({ id: 910003, tenantId: T1, socialAccountId: 900001, assetId: T1, caption: "overdue no consent", scheduledOffsetMs: -20 * min, status: "scheduled", consent: null });

  // 4. Missing consent entirely, due window (legacy pre-consent row) -- blockedByConsent/missing_consent, never wouldClaim
  rows.push({ id: 910004, tenantId: T1, socialAccountId: 900001, assetId: T1, caption: "legacy no consent", scheduledOffsetMs: -5 * min, status: "scheduled", consent: null });

  // 5. missing_fingerprint
  rows.push({ id: 910005, tenantId: T1, socialAccountId: 900001, assetId: T1, caption: "missing fp", scheduledOffsetMs: -5 * min, status: "scheduled", consent: "missing_fingerprint" });

  // 6. fingerprint_mismatch
  rows.push({ id: 910006, tenantId: T1, socialAccountId: 900001, assetId: T1, caption: "mismatch fp", scheduledOffsetMs: -5 * min, status: "scheduled", consent: "fingerprint_mismatch" });

  // 7. unsupported_consent_version
  rows.push({ id: 910007, tenantId: T1, socialAccountId: 900001, assetId: T1, caption: "old version", scheduledOffsetMs: -5 * min, status: "scheduled", consent: "unsupported_version" });

  // 8. cross_tenant_account -- scheduled post belongs to T1 but points at T5's social account
  rows.push({ id: 910008, tenantId: T1, socialAccountId: 900007, assetId: T1, caption: "cross tenant", scheduledOffsetMs: -5 * min, status: "scheduled", consent: "valid" });

  // 9. blockedByPlan -- tenant T2 is suspended, account+consent otherwise fine
  rows.push({ id: 910009, tenantId: T2, socialAccountId: 900004, assetId: T2, caption: "plan lapsed", scheduledOffsetMs: -5 * min, status: "scheduled", consent: "valid" });

  // 10. blockedByConnection -- account_inactive
  rows.push({ id: 910010, tenantId: T1, socialAccountId: 900002, assetId: T1, caption: "account inactive", scheduledOffsetMs: -5 * min, status: "scheduled", consent: "valid" });

  // 11. blockedByConnection -- connection_expired (status not 'inactive', but expires_at past)
  rows.push({ id: 910011, tenantId: T1, socialAccountId: 900003, assetId: T1, caption: "connection expired", scheduledOffsetMs: -5 * min, status: "scheduled", consent: "valid" });

  // 12. needs_review snapshot row (status terminal, no consent needed)
  rows.push({ id: 910012, tenantId: T1, socialAccountId: 900001, assetId: T1, caption: "needs review", scheduledOffsetMs: -60 * min, status: "needs_review", consent: null });

  // 13. stale-claimed row -- must appear in ZERO preview categories (dry_run deliberately never previews claimed rows)
  rows.push({ id: 910013, tenantId: T1, socialAccountId: 900001, assetId: T1, caption: "stale claim", scheduledOffsetMs: -30 * min, status: "claimed", consent: "valid" });

  // 14/15. Cross-tenant isolation pair
  rows.push({ id: 910014, tenantId: T3, socialAccountId: 900005, assetId: T3, caption: "isolation A", scheduledOffsetMs: -5 * min, status: "scheduled", consent: "valid" });
  rows.push({ id: 910015, tenantId: T4, socialAccountId: 900006, assetId: T4, caption: "isolation B", scheduledOffsetMs: -5 * min, status: "scheduled", consent: "valid" });

  // 16/17/18. Boundary rows -- scheduled_at set precisely relative to a fixed asOf reference at test time, not seed time (see boundary test section)

  for (const row of rows) {
    const scheduledAt = new Date(now + row.scheduledOffsetMs);
    let authorizedAt = null, consentVersion = null, fingerprint = null, timezone = null;

    if (row.consent === "valid") {
      const c = validConsent({
        tenantId: row.tenantId, scheduledPostId: row.id, studioAssetId: row.assetId, caption: row.caption,
        platform: "facebook", socialAccountId: row.socialAccountId, scheduledAt, timezone: "Asia/Bangkok",
      });
      authorizedAt = c.authorizedAt; consentVersion = c.consentVersion; fingerprint = c.fingerprint; timezone = c.timezone;
    } else if (row.consent === "missing_fingerprint") {
      authorizedAt = new Date(now - 3600000); consentVersion = CONSENT_COPY_VERSION; fingerprint = null; timezone = "Asia/Bangkok";
    } else if (row.consent === "fingerprint_mismatch") {
      authorizedAt = new Date(now - 3600000); consentVersion = CONSENT_COPY_VERSION; fingerprint = "0".repeat(64); timezone = "Asia/Bangkok";
    } else if (row.consent === "unsupported_version") {
      authorizedAt = new Date(now - 3600000); consentVersion = "2026-01-01-v0"; fingerprint = "0".repeat(64); timezone = "Asia/Bangkok";
    }

    await db.query(
      `INSERT INTO studio_scheduled_posts
        (id, tenant_id, social_account_id, studio_asset_id, caption, scheduled_at, status,
         auto_publish_authorized_at, auto_publish_authorized_by, auto_publish_consent_version,
         auto_publish_consent_fingerprint, auto_publish_consent_timezone, claimed_at, claimed_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14);`,
      [
        row.id, row.tenantId, row.socialAccountId, row.assetId, row.caption, scheduledAt, row.status,
        authorizedAt, authorizedAt ? row.tenantId : null, consentVersion, fingerprint, timezone,
        row.status === "claimed" ? new Date(now - 30 * min) : null,
        row.status === "claimed" ? "stale-worker-id" : null,
      ],
    );
  }

  // retryEligible seed: a post_group + two publishing_jobs (one eligible, one NOT -- negative control)
  await db.query(
    `INSERT INTO post_groups (id, tenant_id, media_url, media_type, created_by) VALUES (920001, $1, 'https://example.test/m.jpg', 'image', $1);`,
    [T1],
  );
  await db.query(
    `INSERT INTO publishing_jobs (id, tenant_id, social_account_id, media_type, status, created_by, post_group_id, attempt_count, retry_disposition, next_retry_at)
     VALUES (930001, $1, 900008, 'image', 'failed', $1, 920001, 1, 'retriable', $2);`,
    [T1, new Date(now - min)],
  );
  // Negative control: attempt_count already at 3 -- must NOT appear as retryEligible
  await db.query(
    `INSERT INTO post_groups (id, tenant_id, media_url, media_type, created_by) VALUES (920002, $1, 'https://example.test/m2.jpg', 'image', $1);`,
    [T1],
  );
  await db.query(
    `INSERT INTO publishing_jobs (id, tenant_id, social_account_id, media_type, status, created_by, post_group_id, attempt_count, retry_disposition, next_retry_at)
     VALUES (930002, $1, 900008, 'image', 'failed', $1, 920002, 3, 'retriable', $2);`,
    [T1, new Date(now - min)],
  );
  // Negative control: disposition permanent -- must NOT appear
  await db.query(
    `INSERT INTO post_groups (id, tenant_id, media_url, media_type, created_by) VALUES (920003, $1, 'https://example.test/m3.jpg', 'image', $1);`,
    [T1],
  );
  await db.query(
    `INSERT INTO publishing_jobs (id, tenant_id, social_account_id, media_type, status, created_by, post_group_id, attempt_count, retry_disposition, next_retry_at)
     VALUES (930003, $1, 900008, 'image', 'failed', $1, 920003, 1, 'permanent', $2);`,
    [T1, new Date(now - min)],
  );
}

async function run() {
  await seed();

  // =====================================================================
  // Root-cause regression: "column reference \"status\" is ambiguous"
  // (Postgres 42702). claimDueSchedules (the REAL live-mode claim query,
  // src/lib/agenda-cmo-worker.ts) joins studio_scheduled_posts (ssp) with
  // social_accounts (sa) -- both have their own "status" column -- and,
  // before this round's fix, referenced the bare, unqualified "status" in
  // its WHERE clause. That is a parse-time ambiguity error independent of
  // data: this query has thrown on EVERY live invocation since Round 2
  // shipped (2026-08-22), meaning live mode has never actually claimed a
  // single row in production. BEFORE proves the exact old, unqualified
  // form really does fail this way; AFTER proves the real fixed query
  // (qualified "ssp.status", run against the FOR UPDATE OF ssp SKIP
  // LOCKED shape claimDueSchedules actually uses) succeeds and returns
  // the expected due/consented row.
  let beforeThrew = false;
  try {
    await db.query(
      `
        SELECT ssp.id
        FROM studio_scheduled_posts ssp
        JOIN social_accounts sa ON sa.id = ssp.social_account_id
        WHERE status = 'scheduled'
          AND scheduled_at <= NOW()
          AND scheduled_at >= NOW() - ($1 || ' milliseconds')::interval
          AND auto_publish_authorized_at IS NOT NULL
        ORDER BY scheduled_at ASC LIMIT $2;
      `,
      [OVERDUE_THRESHOLD_MS, 20],
    );
  } catch (err) {
    beforeThrew = err.code === "42702";
  }
  assert("BEFORE: old unqualified claimDueSchedules-shape query throws ambiguous-column (42702)", beforeThrew);

  let afterOk = false;
  let afterRows = null;
  try {
    const client = await db.connect();
    try {
      await client.query("BEGIN");
      const r = await client.query(
        `
          SELECT ssp.id, ssp.tenant_id
          FROM studio_scheduled_posts ssp
          JOIN social_accounts sa ON sa.id = ssp.social_account_id
          WHERE ${ELIGIBILITY_WHERE_SQL}
          ${ELIGIBILITY_ORDER_LIMIT_SQL}
          FOR UPDATE OF ssp SKIP LOCKED;
        `,
        [OVERDUE_THRESHOLD_MS, 20],
      );
      afterOk = true;
      afterRows = r.rows;
      await client.query("ROLLBACK"); // read-only probe -- never actually claim in this test
    } catch (err) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  } catch {
    afterOk = false;
  }
  assert("AFTER: real (qualified) claimDueSchedules query succeeds with no error", afterOk);
  assert("AFTER: claim-shape query returns the happy-path row 910001", !!afterRows?.some((r) => Number(r.id) === 910001));

  const result = await evaluateDryRunMirror({ batchSize: 100, overdueThresholdMs: OVERDUE_THRESHOLD_MS });

  const byId = (list, id) => list.find((r) => r.id === id || r.jobId === id);

  // --- wouldClaim ---
  assert("1. happy-path row 910001 in wouldClaim", !!byId(result.wouldClaim, 910001));
  assert("wouldClaim excludes overdue-with-consent 910002", !byId(result.wouldClaim, 910002));

  // --- wouldBlockOverdue ---
  assert("2. overdue-with-consent 910002 in wouldBlockOverdue", !!byId(result.wouldBlockOverdue, 910002));
  assert("3. overdue-without-consent 910003 in wouldBlockOverdue", !!byId(result.wouldBlockOverdue, 910003));
  assert("3b. overdue-without-consent 910003 NOT also in blockedByConsent (no double-count)", !byId(result.blockedByConsent, 910003));

  // --- blockedByConsent ---
  assert("4. legacy/missing-consent 910004 in blockedByConsent as missing_consent",
    result.blockedByConsent.find((r) => r.id === 910004)?.reason === "missing_consent");
  assert("4b. legacy row 910004 never in wouldClaim", !byId(result.wouldClaim, 910004));
  assert("5. missing_fingerprint 910005 in blockedByConsent as missing_fingerprint",
    result.blockedByConsent.find((r) => r.id === 910005)?.reason === "missing_fingerprint");
  assert("6. fingerprint_mismatch 910006 in blockedByConsent as fingerprint_mismatch",
    result.blockedByConsent.find((r) => r.id === 910006)?.reason === "fingerprint_mismatch");
  assert("7. unsupported_consent_version 910007 in blockedByConsent as unsupported_consent_version",
    result.blockedByConsent.find((r) => r.id === 910007)?.reason === "unsupported_consent_version");
  assert("8. cross_tenant_account 910008 in blockedByConsent as cross_tenant_account",
    result.blockedByConsent.find((r) => r.id === 910008)?.reason === "cross_tenant_account");

  // --- blockedByPlan ---
  assert("9. plan-lapsed 910009 in blockedByPlan with tenantStatus=suspended",
    result.blockedByPlan.find((r) => r.id === 910009)?.tenantStatus === "suspended");
  assert("9b. plan-lapsed 910009 never in wouldClaim", !byId(result.wouldClaim, 910009));

  // --- blockedByConnection ---
  assert("10. account_inactive 910010 in blockedByConnection as account_inactive",
    result.blockedByConnection.find((r) => r.id === 910010)?.reason === "account_inactive");
  assert("11. connection_expired 910011 in blockedByConnection as connection_expired",
    result.blockedByConnection.find((r) => r.id === 910011)?.reason === "connection_expired");

  // --- needsReview ---
  assert("12. needs_review row 910012 in needsReview", !!byId(result.needsReview, 910012));
  assert("12b. needs_review row 910012 not in any eligibility category", !byId(result.wouldClaim, 910012) && !byId(result.blockedByConsent, 910012));

  // --- stale-claimed row must be invisible to every category ---
  const allCategories = [result.wouldClaim, result.wouldBlockOverdue, result.blockedByConsent, result.blockedByPlan, result.blockedByConnection, result.needsReview];
  assert("13. stale-claimed row 910013 appears in zero preview categories", allCategories.every((list) => !byId(list, 910013)));

  // --- cross-tenant isolation ---
  const isoA = byId(result.wouldClaim, 910014);
  const isoB = byId(result.wouldClaim, 910015);
  assert("14. isolation tenant A row carries correct tenantId", isoA?.tenantId === T3);
  assert("15. isolation tenant B row carries correct tenantId", isoB?.tenantId === T4);
  assert("isolation: no cross-contamination between A and B tenantIds", isoA?.tenantId !== isoB?.tenantId);

  // --- retryEligible ---
  assert("16. eligible retry job 930001 in retryEligible", result.retryEligible.some((r) => r.jobId === 930001));
  assert("16b. tenant-scoped correctly", result.retryEligible.find((r) => r.jobId === 930001)?.tenantId === T1);
  assert("17. attempt_count=3 job 930002 excluded from retryEligible", !result.retryEligible.some((r) => r.jobId === 930002));
  assert("18. permanent-disposition job 930003 excluded from retryEligible", !result.retryEligible.some((r) => r.jobId === 930003));

  // --- no secrets/content leaked ---
  const flat = JSON.stringify(result);
  assert("no caption text leaked anywhere in preview output", !flat.includes("happy path") && !flat.includes("cross tenant"));
  assert("no ciphertext/token leaked anywhere in preview output", !flat.includes("ciphertext") && !flat.includes("access_token"));

  // =====================================================================
  // Boundary tests: 14:59 / 15:00 / >15:00, using an explicit asOf so the
  // boundary is exact rather than subject to real wall-clock drift.
  // =====================================================================
  const asOf = new Date();
  const boundaryTenant = T1;
  const boundaryAccount = 900001;
  const boundaryAsset = T1;

  async function seedBoundaryRow(id, offsetMs) {
    const scheduledAt = new Date(asOf.getTime() + offsetMs);
    const scheduledAtUtc = scheduledAt.toISOString();
    const fingerprint = computeConsentFingerprint({
      tenantId: boundaryTenant, scheduledPostId: id, studioAssetId: boundaryAsset, caption: null,
      platform: "facebook", socialAccountId: boundaryAccount, scheduledAtUtc, timezone: "Asia/Bangkok",
      consentVersion: CONSENT_COPY_VERSION,
    });
    await db.query(
      `INSERT INTO studio_scheduled_posts
        (id, tenant_id, social_account_id, studio_asset_id, caption, scheduled_at, status,
         auto_publish_authorized_at, auto_publish_authorized_by, auto_publish_consent_version,
         auto_publish_consent_fingerprint, auto_publish_consent_timezone)
       VALUES ($1,$2,$3,$4,NULL,$5,'scheduled',$6,$2,$7,$8,'Asia/Bangkok')
       ON CONFLICT (id) DO UPDATE SET scheduled_at = EXCLUDED.scheduled_at;`,
      [id, boundaryTenant, boundaryAccount, boundaryAsset, scheduledAt, new Date(asOf.getTime() - 3600000), CONSENT_COPY_VERSION, fingerprint],
    );
  }

  await seedBoundaryRow(940001, -(14 * 60 + 59) * 1000); // exactly 14:59 overdue -- still eligible, not blocked
  await seedBoundaryRow(940002, -(15 * 60) * 1000);      // exactly 15:00 overdue -- still eligible (inclusive lower bound), not blocked
  await seedBoundaryRow(940003, -(15 * 60 + 1) * 1000);  // 15:00:01 overdue -- blocked, not eligible

  const boundaryResult = await evaluateDryRunMirror({ batchSize: 100, overdueThresholdMs: OVERDUE_THRESHOLD_MS, asOf });

  assert("boundary 14:59 (940001): wouldClaim, not blocked", !!byId(boundaryResult.wouldClaim, 940001) && !byId(boundaryResult.wouldBlockOverdue, 940001));
  assert("boundary 15:00 exact (940002): wouldClaim (inclusive), not blocked", !!byId(boundaryResult.wouldClaim, 940002) && !byId(boundaryResult.wouldBlockOverdue, 940002));
  assert("boundary 15:00:01 (940003): blocked overdue, not wouldClaim", !byId(boundaryResult.wouldClaim, 940003) && !!byId(boundaryResult.wouldBlockOverdue, 940003));

  // =====================================================================
  // Zero-mutation proof: full-row MD5 snapshot before/after 3 dry-run
  // repeats, and after a 5-way concurrent dry-run burst.
  // =====================================================================
  async function snapshotMd5() {
    const tables = ["tenants", "users", "social_accounts", "studio_assets", "studio_scheduled_posts", "post_groups", "publishing_jobs", "scheduled_post_events", "social_account_events"];
    const parts = [];
    for (const table of tables) {
      const r = await db.query(`SELECT * FROM ${table} ORDER BY id;`);
      parts.push(`${table}:${createHash("md5").update(JSON.stringify(r.rows)).digest("hex")}`);
    }
    return createHash("md5").update(parts.join("|")).digest("hex");
  }

  const before = await snapshotMd5();
  const results3 = [];
  for (let i = 0; i < 3; i += 1) {
    results3.push(await evaluateDryRunMirror({ batchSize: 100, overdueThresholdMs: OVERDUE_THRESHOLD_MS, asOf }));
  }
  const after3 = await snapshotMd5();
  assert("3x repeated dry-run: zero DB mutation (MD5 snapshot unchanged)", before === after3, `before=${before} after=${after3}`);
  assert("3x repeated dry-run: identical results every time", JSON.stringify(results3[0]) === JSON.stringify(results3[1]) && JSON.stringify(results3[1]) === JSON.stringify(results3[2]));

  const concurrent = await Promise.all(Array.from({ length: 5 }, () => evaluateDryRunMirror({ batchSize: 100, overdueThresholdMs: OVERDUE_THRESHOLD_MS, asOf })));
  const afterConcurrent = await snapshotMd5();
  assert("5x concurrent dry-run: zero DB mutation", after3 === afterConcurrent);
  assert("5x concurrent dry-run: all results identical (no race)", concurrent.every((r) => JSON.stringify(r) === JSON.stringify(concurrent[0])));

  // =====================================================================
  console.log(`\n${pass} passed, ${fail} failed`);
  await db.end();
  process.exit(fail > 0 ? 1 : 0);
}

run().catch((err) => {
  console.error("FATAL:", err);
  process.exit(1);
});
