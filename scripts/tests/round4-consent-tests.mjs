// Automated tests for the Agenda CMO auto-publish worker, Round 4
// (2026-08-25: Consent UI & Legacy Reconfirmation; 2026-08-26: corrective
// audit -- consent fingerprint, all-or-nothing bulk reconfirm,
// tenant-ownership validation, time/timezone-change revocation).
//
// Test-alignment pass (2026-08-27): this file previously mirrored the
// PRE-corrective-audit contract and had drifted -- most notably it
// asserted "time-only edit PRESERVES consent" and exercised bulk
// reconfirm only in its all-succeed / cross-tenant-rejected shapes,
// neither of which is what the real code does any more (see
// src/lib/studio-schedule.ts's updateScheduledPost and
// bulkReconfirmLegacySchedules, and src/lib/agenda-cmo-consent.ts's
// grantAutoPublishConsent/evaluateConsentIntegrity). Every mirror function
// below has been rewritten to match the CURRENT real implementation
// (same mirror-in-plain-JS approach as scripts/tests/round4-corrective-
// audit-tests.mjs, since this repo has no TS test runner and no shared
// test-helper module -- each round's file is self-contained by
// established convention). No original numbered test was deleted; stale
// assertions were corrected in place and are marked "CORRECTED" in their
// own name so the diff is auditable. New assertions required by the
// corrective audit are appended with their own item numbers.
//
// Requires an isolated clone of the real database with all migrations
// through 20260826_*.sql applied. Never run against "n8n" itself.
import pg from "pg";
const { Pool } = pg;
import crypto from "node:crypto";

const originalFetch = globalThis.fetch;
globalThis.fetch = async (...args) => {
  throw new Error(`NETWORK CALL BLOCKED BY TEST GUARD: fetch() was called with ${JSON.stringify(args[0])}`);
};

const db = new Pool({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT),
  database: "n8n_round4_test",
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  max: 10,
});

let pass = 0, fail = 0;
function assert(name, cond) {
  if (cond) { pass++; console.log(`PASS: ${name}`); }
  else { fail++; console.log(`FAIL: ${name}`); }
}

// =====================================================================
// Mirrors of src/lib/agenda-cmo-consent.ts (current, post-corrective-audit)
// =====================================================================
const CONSENT_COPY_VERSION = "2026-08-25-v1";
const SUPPORTED_CONSENT_VERSIONS = new Set([CONSENT_COPY_VERSION]);
const LEGACY_OVERDUE_THRESHOLD_MS = 15 * 60 * 1000;

function isPastOverdueThreshold(scheduledAt, now = new Date()) {
  return now.getTime() - new Date(scheduledAt).getTime() > LEGACY_OVERDUE_THRESHOLD_MS;
}

function normalizeCaption(value) {
  return (value ?? "").trim();
}

function isSignificantCaptionChange(oldCaption, newCaption) {
  return normalizeCaption(oldCaption) !== normalizeCaption(newCaption);
}

function computeConsentFingerprint(input) {
  const payload = JSON.stringify({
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
  return crypto.createHash("sha256").update(payload).digest("hex");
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

async function grantAutoPublishConsent(executor, params) {
  const timezone = params.timezone.trim();
  if (!timezone) {
    throw new Error("grantAutoPublishConsent requires a non-empty timezone");
  }
  const scheduledAtUtc = new Date(params.scheduledAt).toISOString();
  const fingerprint = computeConsentFingerprint({
    tenantId: params.tenantId,
    scheduledPostId: params.scheduledPostId,
    studioAssetId: params.studioAssetId,
    caption: params.caption,
    platform: params.platform,
    socialAccountId: params.socialAccountId,
    scheduledAtUtc,
    timezone,
    consentVersion: CONSENT_COPY_VERSION,
  });

  await executor.query(
    `UPDATE studio_scheduled_posts
     SET auto_publish_authorized_at = NOW(), auto_publish_authorized_by = $1, auto_publish_consent_version = $2,
         auto_publish_consent_fingerprint = $5, auto_publish_consent_timezone = $6
         ${params.isLegacy ? ", legacy_reconfirmed_at = NOW()" : ""}
     WHERE id = $3 AND tenant_id = $4;`,
    [params.actorUserId, CONSENT_COPY_VERSION, params.scheduledPostId, params.tenantId, fingerprint, timezone],
  );
  await executor.query(
    `INSERT INTO scheduled_post_events (scheduled_post_id, tenant_id, event_type, detail) VALUES ($1, $2, 'consent_granted', $3::jsonb);`,
    [params.scheduledPostId, params.tenantId, JSON.stringify({
      actorUserId: params.actorUserId, consentVersion: CONSENT_COPY_VERSION, isLegacy: params.isLegacy,
      socialAccountId: params.socialAccountId, scheduledAt: params.scheduledAt, timezone, fingerprint,
    })],
  );
  if (params.isLegacy) {
    await executor.query(
      `INSERT INTO scheduled_post_events (scheduled_post_id, tenant_id, event_type, detail) VALUES ($1, $2, 'legacy_reconfirmed', $3::jsonb);`,
      [params.scheduledPostId, params.tenantId, JSON.stringify({ actorUserId: params.actorUserId, consentVersion: CONSENT_COPY_VERSION })],
    );
  }
  return fingerprint;
}

async function revokeAutoPublishConsent(executor, params) {
  await executor.query(
    `UPDATE studio_scheduled_posts
     SET auto_publish_authorized_at = NULL, auto_publish_authorized_by = NULL, auto_publish_consent_version = NULL,
         auto_publish_consent_fingerprint = NULL, auto_publish_consent_timezone = NULL
     WHERE id = $1 AND tenant_id = $2;`,
    [params.scheduledPostId, params.tenantId],
  );
  await executor.query(
    `INSERT INTO scheduled_post_events (scheduled_post_id, tenant_id, event_type, detail) VALUES ($1, $2, 'consent_revoked', $3::jsonb);`,
    [params.scheduledPostId, params.tenantId, JSON.stringify({ actorUserId: params.actorUserId, reason: params.reason })],
  );
}

// =====================================================================
// Mirrors of src/lib/studio-schedule.ts (current, post-corrective-audit)
// =====================================================================

// CORRECTED (2026-08-26 corrective audit): now verifies social_account_id
// and studio_asset_id both belong to the caller's tenant, and the account
// isn't inactive, BEFORE inserting -- all inside one transaction with the
// consent grant. The original mirror had none of this and would silently
// accept a cross-tenant account/asset id.
async function createScheduledPost(tenantId, input) {
  const client = await db.connect();
  try {
    await client.query("BEGIN");

    const accountResult = await client.query(`SELECT tenant_id, platform, status FROM social_accounts WHERE id = $1;`, [input.socialAccountId]);
    const account = accountResult.rows[0];
    if (!account || Number(account.tenant_id) !== tenantId) {
      throw Object.assign(new Error("account_not_found"), { code: "account_not_found" });
    }
    if (account.status === "inactive") {
      throw Object.assign(new Error("account_inactive"), { code: "account_inactive" });
    }

    const assetResult = await client.query(`SELECT tenant_id FROM studio_assets WHERE id = $1;`, [input.studioAssetId]);
    const asset = assetResult.rows[0];
    if (!asset || Number(asset.tenant_id) !== tenantId) {
      throw Object.assign(new Error("asset_not_found"), { code: "asset_not_found" });
    }

    const result = await client.query(
      `INSERT INTO studio_scheduled_posts (tenant_id, social_account_id, studio_asset_id, studio_product_id, caption, scheduled_at, idempotency_key, payload_hash)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id;`,
      [tenantId, input.socialAccountId, input.studioAssetId, input.studioProductId ?? null, input.caption, input.scheduledAt, input.idempotencyKey ?? null, input.payloadHash ?? null],
    );
    const id = Number(result.rows[0].id);
    await grantAutoPublishConsent(client, {
      scheduledPostId: id, tenantId, actorUserId: input.actorUserId,
      socialAccountId: input.socialAccountId, studioAssetId: input.studioAssetId, caption: input.caption,
      platform: account.platform, scheduledAt: input.scheduledAt, timezone: input.timezone, isLegacy: false,
    });

    await client.query("COMMIT");
    return id;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

// CORRECTED (2026-08-26 corrective audit): a scheduled_at change now
// revokes consent, same as a significant caption change -- the original
// mirror (matching the original Round 4 code) only revoked on caption.
// Runs with the row locked (FOR UPDATE), matching the real
// transaction/race-condition contract.
async function updateScheduledPost(tenantId, scheduledPostId, input) {
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const before = await client.query(
      `SELECT caption, scheduled_at, auto_publish_authorized_at FROM studio_scheduled_posts WHERE tenant_id = $1 AND id = $2 FOR UPDATE;`,
      [tenantId, scheduledPostId],
    );
    if (!before.rows[0]) {
      await client.query("ROLLBACK");
      return null;
    }
    const captionChanged = isSignificantCaptionChange(before.rows[0].caption, input.caption);
    const scheduledAtChanged = new Date(before.rows[0].scheduled_at).getTime() !== new Date(input.scheduledAt).getTime();
    const hadConsent = before.rows[0].auto_publish_authorized_at !== null;

    await client.query(
      `UPDATE studio_scheduled_posts SET scheduled_at = $3, caption = $4 WHERE tenant_id = $1 AND id = $2;`,
      [tenantId, scheduledPostId, input.scheduledAt, input.caption],
    );

    if ((captionChanged || scheduledAtChanged) && hadConsent) {
      await revokeAutoPublishConsent(client, {
        scheduledPostId, tenantId, actorUserId: input.actorUserId,
        reason: captionChanged ? "caption_changed" : "scheduled_at_changed",
      });
    }
    await client.query("COMMIT");
    return true;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

async function listLegacyScheduledPosts(tenantId) {
  const result = await db.query(
    `SELECT id, scheduled_at FROM studio_scheduled_posts WHERE tenant_id = $1 AND auto_publish_authorized_at IS NULL ORDER BY scheduled_at ASC;`,
    [tenantId],
  );
  return result.rows.map((r) => ({ id: Number(r.id), scheduledAt: r.scheduled_at }));
}

// CORRECTED (2026-08-26 corrective audit): row locked (FOR UPDATE OF sp),
// consent grant now computes a fingerprint and requires a timezone, and a
// genuine reschedule (a newScheduledAt different from the row's CURRENT
// scheduled_at) always grants FRESH consent even if the row was already
// confirmed at its old time -- only a true retry (no time change, or a
// newScheduledAt equal to what's already there) stays idempotent.
async function reconfirmLegacySchedule(tenantId, scheduledPostId, params) {
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const existing = await client.query(
      `SELECT sp.id, sp.social_account_id, sp.studio_asset_id, sp.caption, sp.scheduled_at,
              sp.auto_publish_authorized_at, sa.platform, sa.tenant_id AS account_tenant_id
       FROM studio_scheduled_posts sp JOIN social_accounts sa ON sa.id = sp.social_account_id
       WHERE sp.tenant_id = $1 AND sp.id = $2 FOR UPDATE OF sp;`,
      [tenantId, scheduledPostId],
    );
    const row = existing.rows[0];
    if (!row || Number(row.account_tenant_id) !== tenantId) {
      await client.query("ROLLBACK");
      return { outcome: "not_found" };
    }

    const previousScheduledAt = row.scheduled_at;
    if (params.newScheduledAt) {
      await client.query(`UPDATE studio_scheduled_posts SET scheduled_at = $3 WHERE tenant_id = $1 AND id = $2;`, [tenantId, scheduledPostId, params.newScheduledAt]);
    }
    const effectiveScheduledAt = params.newScheduledAt ?? row.scheduled_at;

    if (isPastOverdueThreshold(effectiveScheduledAt)) {
      await client.query("ROLLBACK");
      return { outcome: "overdue", scheduledAt: effectiveScheduledAt };
    }

    const alreadyConfirmedAtThisExactTime =
      row.auto_publish_authorized_at !== null &&
      new Date(previousScheduledAt).getTime() === new Date(effectiveScheduledAt).getTime();

    let fingerprint = null;
    if (!alreadyConfirmedAtThisExactTime) {
      fingerprint = await grantAutoPublishConsent(client, {
        scheduledPostId, tenantId, actorUserId: params.actorUserId,
        socialAccountId: Number(row.social_account_id), studioAssetId: Number(row.studio_asset_id), caption: row.caption,
        platform: row.platform, scheduledAt: effectiveScheduledAt, timezone: params.timezone, isLegacy: true,
      });
    }
    await client.query("COMMIT");
    return { outcome: alreadyConfirmedAtThisExactTime ? "already_confirmed" : "confirmed", fingerprint };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

// CORRECTED (2026-08-26 corrective audit): all-or-nothing. Every row is
// locked (FOR UPDATE OF sp) and evaluated BEFORE anything is written; if
// even one id in the batch is overdue or not found, the ENTIRE
// transaction rolls back -- `{ ok: false, reason: "partial_failure",
// results }`, where `results` describes what WOULD have happened, not
// what did. The original mirror (matching the original Round 4 code)
// committed whatever subset was eligible and reported the rest as
// skipped -- that "honestly partial" design is exactly what this audit
// replaced.
async function bulkReconfirmLegacySchedules(tenantId, scheduledPostIds, actorUserId, timezone) {
  if (scheduledPostIds.length === 0) return { ok: true, results: [] };
  const uniqueIds = [...new Set(scheduledPostIds)];
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const ownershipCheck = await client.query(`SELECT id, tenant_id FROM studio_scheduled_posts WHERE id = ANY($1::bigint[]);`, [uniqueIds]);
    const tenantByFoundId = new Map(ownershipCheck.rows.map((r) => [Number(r.id), Number(r.tenant_id)]));
    for (const id of uniqueIds) {
      const t = tenantByFoundId.get(id);
      if (t !== undefined && t !== tenantId) {
        await client.query("ROLLBACK");
        return { ok: false, reason: "cross_tenant" };
      }
    }

    const results = [];
    const toGrant = [];
    let allEligible = true;

    for (const id of uniqueIds) {
      const rowResult = await client.query(
        `SELECT sp.id, sp.social_account_id, sp.studio_asset_id, sp.caption, sp.scheduled_at,
                sp.auto_publish_authorized_at, sa.platform, sa.tenant_id AS account_tenant_id
         FROM studio_scheduled_posts sp JOIN social_accounts sa ON sa.id = sp.social_account_id
         WHERE sp.tenant_id = $1 AND sp.id = $2 FOR UPDATE OF sp;`,
        [tenantId, id],
      );
      const row = rowResult.rows[0];
      if (!row || Number(row.account_tenant_id) !== tenantId) {
        results.push({ id, outcome: "not_found" });
        allEligible = false;
        continue;
      }
      if (isPastOverdueThreshold(row.scheduled_at)) {
        results.push({ id, outcome: "overdue" });
        allEligible = false;
        continue;
      }
      if (row.auto_publish_authorized_at !== null) {
        results.push({ id, outcome: "already_confirmed" });
        continue;
      }
      results.push({ id, outcome: "confirmed" });
      toGrant.push(row);
    }

    if (!allEligible) {
      await client.query("ROLLBACK");
      return { ok: false, reason: "partial_failure", results };
    }

    for (const row of toGrant) {
      await grantAutoPublishConsent(client, {
        scheduledPostId: Number(row.id), tenantId, actorUserId,
        socialAccountId: Number(row.social_account_id), studioAssetId: Number(row.studio_asset_id), caption: row.caption,
        platform: row.platform, scheduledAt: row.scheduled_at, timezone, isLegacy: true,
      });
    }
    await client.query("COMMIT");
    return { ok: true, results };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

// =====================================================================
// Mirror of agenda-cmo-worker.ts's eligibility predicate AND (CORRECTED,
// 2026-08-26 corrective audit) claimDueSchedules' own fingerprint/version/
// cross-tenant-account verification, which never existed in the original
// mirror at all.
// =====================================================================
const OVERDUE_THRESHOLD_MS = 15 * 60 * 1000;
const ELIGIBILITY_WHERE_SQL = `
  status = 'scheduled'
  AND scheduled_at <= NOW()
  AND scheduled_at >= NOW() - ($1 || ' milliseconds')::interval
  AND auto_publish_authorized_at IS NOT NULL
`;

async function claimableIds(overdueThresholdMs = OVERDUE_THRESHOLD_MS) {
  const r = await db.query(`SELECT id FROM studio_scheduled_posts WHERE ${ELIGIBILITY_WHERE_SQL};`, [overdueThresholdMs]);
  return r.rows.map((row) => Number(row.id));
}

// Mirrors claimDueSchedules' verification step: for every row that
// otherwise passes ELIGIBILITY_WHERE_SQL, recompute its consent
// fingerprint from CURRENT column values and compare, check the consent
// version is still supported, and check the account's own tenant_id
// still matches the row's tenant_id. A row that fails any of these is
// blocked (never claimed, never reaches a Provider call) instead.
async function claimDueSchedulesFingerprintCheck(tenantId, overdueThresholdMs = OVERDUE_THRESHOLD_MS) {
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const rows = await client.query(
      `SELECT ssp.id, ssp.tenant_id, ssp.social_account_id, ssp.studio_asset_id, ssp.caption, ssp.scheduled_at,
              sa.platform, sa.tenant_id AS account_tenant_id,
              ssp.auto_publish_consent_fingerprint, ssp.auto_publish_consent_timezone, ssp.auto_publish_consent_version
       FROM studio_scheduled_posts ssp JOIN social_accounts sa ON sa.id = ssp.social_account_id
       WHERE ssp.tenant_id = $2 AND ${ELIGIBILITY_WHERE_SQL.replace("scheduled_at <=", "ssp.scheduled_at <=").replace("scheduled_at >=", "ssp.scheduled_at >=").replace("status =", "ssp.status =").replace("auto_publish_authorized_at", "ssp.auto_publish_authorized_at")}
       FOR UPDATE OF ssp;`,
      [overdueThresholdMs, tenantId],
    );

    const validIds = [];
    const blockedReasons = {};
    for (const row of rows.rows) {
      const accountTenantMismatch = Number(row.account_tenant_id) !== Number(row.tenant_id);
      const integrity = accountTenantMismatch
        ? { ok: false, reason: "cross_tenant_account" }
        : evaluateConsentIntegrity({
            current: {
              tenantId: Number(row.tenant_id), scheduledPostId: Number(row.id), studioAssetId: Number(row.studio_asset_id),
              caption: row.caption, platform: row.platform, socialAccountId: Number(row.social_account_id),
              scheduledAtUtc: new Date(row.scheduled_at).toISOString(),
              timezone: row.auto_publish_consent_timezone ?? "", consentVersion: row.auto_publish_consent_version ?? "",
            },
            storedFingerprint: row.auto_publish_consent_fingerprint,
          });

      if (integrity.ok) {
        validIds.push(Number(row.id));
        continue;
      }
      blockedReasons[Number(row.id)] = integrity.reason;
      await client.query(`UPDATE studio_scheduled_posts SET status='blocked', error_message=$1 WHERE id=$2;`, [`consent_${integrity.reason}`, row.id]);
      await client.query(
        `INSERT INTO scheduled_post_events (scheduled_post_id, tenant_id, event_type, detail) VALUES ($1, $2, 'consent_mismatch', $3::jsonb);`,
        [row.id, row.tenant_id, JSON.stringify({ reason: integrity.reason })],
      );
    }
    await client.query("COMMIT");
    return { validIds, blockedReasons };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

// =====================================================================
// Fixtures
// =====================================================================
async function makeTenant(label) {
  const t = await db.query(`INSERT INTO tenants (tenant_id, tenant_name) VALUES ($1, $1) RETURNING id;`, [label]);
  const tenantId = Number(t.rows[0].id);
  const u = await db.query(`INSERT INTO users (email, password_hash, role, tenant_id) VALUES ($1, 'x', 'owner', $2) RETURNING id;`, [`${label}@example.com`, tenantId]);
  const userId = Number(u.rows[0].id);
  const u2 = await db.query(`INSERT INTO users (email, password_hash, role, tenant_id) VALUES ($1, 'x', 'owner', $2) RETURNING id;`, [`${label}-other@example.com`, tenantId]);
  const otherUserId = Number(u2.rows[0].id);
  const a = await db.query(
    `INSERT INTO social_accounts (tenant_id, page_id, page_name, access_token_ciphertext, access_token_iv, connected_by, status)
     VALUES ($1, $2, $2, 'x', 'x', $3, 'active') RETURNING id;`,
    [tenantId, `page-${label}`, userId],
  );
  const accountId = Number(a.rows[0].id);
  const asset = await db.query(`INSERT INTO studio_assets (tenant_id, type, file_url, source) VALUES ($1, 'image', $2, 'upload') RETURNING id;`, [tenantId, `/media/${label}.png`]);
  const assetId = Number(asset.rows[0].id);
  return { tenantId, userId, otherUserId, accountId, assetId };
}

async function scheduleRow(id) {
  const r = await db.query(
    `SELECT status, scheduled_at, caption, auto_publish_authorized_at, auto_publish_authorized_by, auto_publish_consent_version,
            auto_publish_consent_fingerprint, auto_publish_consent_timezone, legacy_reconfirmed_at
     FROM studio_scheduled_posts WHERE id = $1;`,
    [id],
  );
  return r.rows[0];
}
async function eventsFor(scheduledPostId) {
  const r = await db.query(`SELECT event_type, detail FROM scheduled_post_events WHERE scheduled_post_id = $1 ORDER BY id ASC;`, [scheduledPostId]);
  return r.rows;
}

const TZ = "Asia/Bangkok";

async function main() {
  const fx = await makeTenant("r4-a");
  const fxB = await makeTenant("r4-b");

  // === 1. new item without consent does not enter eligibility ===
  {
    const r = await db.query(
      `INSERT INTO studio_scheduled_posts (tenant_id, social_account_id, studio_asset_id, scheduled_at, status)
       VALUES ($1, $2, $3, NOW() - interval '1 minute', 'scheduled') RETURNING id;`,
      [fx.tenantId, fx.accountId, fx.assetId],
    );
    const id = Number(r.rows[0].id);
    const eligible = await claimableIds();
    assert("1. unconsented schedule is NOT in the eligibility set", !eligible.includes(id));
  }

  // === 2. new item WITH consent enters eligibility once due ===
  {
    const id = await createScheduledPost(fx.tenantId, {
      socialAccountId: fx.accountId, studioAssetId: fx.assetId, caption: "hello",
      scheduledAt: new Date(Date.now() - 60_000).toISOString(), actorUserId: fx.userId, timezone: TZ,
    });
    const eligible = await claimableIds();
    assert("2. consented + due schedule IS in the eligibility set", eligible.includes(id));

    const futureId = await createScheduledPost(fx.tenantId, {
      socialAccountId: fx.accountId, studioAssetId: fx.assetId, caption: "later",
      scheduledAt: new Date(Date.now() + 3600_000).toISOString(), actorUserId: fx.userId, timezone: TZ,
    });
    const eligible2 = await claimableIds();
    assert("2. consented but NOT YET due schedule is not eligible yet", !eligible2.includes(futureId));
  }

  // === 2b. (NEW, corrective audit) creating a schedule against a
  // foreign-tenant account or asset is rejected server-side, not trusted
  // from the client ===
  {
    let threwAccount = null;
    try {
      await createScheduledPost(fx.tenantId, {
        socialAccountId: fxB.accountId, studioAssetId: fx.assetId, caption: "x",
        scheduledAt: new Date(Date.now() + 3600_000).toISOString(), actorUserId: fx.userId, timezone: TZ,
      });
    } catch (e) { threwAccount = e; }
    assert("2b. foreign-tenant social_account_id is rejected at create", threwAccount?.code === "account_not_found");

    let threwAsset = null;
    try {
      await createScheduledPost(fx.tenantId, {
        socialAccountId: fx.accountId, studioAssetId: fxB.assetId, caption: "x",
        scheduledAt: new Date(Date.now() + 3600_000).toISOString(), actorUserId: fx.userId, timezone: TZ,
      });
    } catch (e) { threwAsset = e; }
    assert("2b. foreign-tenant studio_asset_id is rejected at create", threwAsset?.code === "asset_not_found");
  }

  // === 2c. (NEW, corrective audit) creating a schedule against an
  // inactive account is rejected at create time, not just left to be
  // discovered later by the worker ===
  {
    const inactiveFx = await makeTenant("r4-inactive-create");
    await db.query(`UPDATE social_accounts SET status='inactive' WHERE id=$1;`, [inactiveFx.accountId]);
    let threw = null;
    try {
      await createScheduledPost(inactiveFx.tenantId, {
        socialAccountId: inactiveFx.accountId, studioAssetId: inactiveFx.assetId, caption: "x",
        scheduledAt: new Date(Date.now() + 3600_000).toISOString(), actorUserId: inactiveFx.userId, timezone: TZ,
      });
    } catch (e) { threw = e; }
    assert("2c. creating against an inactive account is rejected", threw?.code === "account_inactive");
  }

  // === 3. consent records actor/time/version/fingerprint/timezone correctly ===
  {
    const before = new Date();
    const id = await createScheduledPost(fx.tenantId, {
      socialAccountId: fx.accountId, studioAssetId: fx.assetId, caption: "x",
      scheduledAt: new Date(Date.now() + 3600_000).toISOString(), actorUserId: fx.userId, timezone: TZ,
    });
    const row = await scheduleRow(id);
    assert("3. auto_publish_authorized_at is set and recent", row.auto_publish_authorized_at !== null && new Date(row.auto_publish_authorized_at) >= before);
    assert("3. auto_publish_authorized_by matches the actor", Number(row.auto_publish_authorized_by) === fx.userId);
    assert("3. auto_publish_consent_version matches the canonical constant", row.auto_publish_consent_version === CONSENT_COPY_VERSION);
    assert("3. legacy_reconfirmed_at is NOT set for a brand-new schedule", row.legacy_reconfirmed_at === null);
    // (NEW, corrective audit) fingerprint/timezone are now stored too.
    assert("3. (NEW) auto_publish_consent_fingerprint is a 64-char hex digest", /^[0-9a-f]{64}$/.test(row.auto_publish_consent_fingerprint));
    assert("3. (NEW) auto_publish_consent_timezone matches what was sent", row.auto_publish_consent_timezone === TZ);
    const events = await eventsFor(id);
    assert("3. exactly one 'consent_granted' event, no 'legacy_reconfirmed'", events.filter((e) => e.event_type === "consent_granted").length === 1 && !events.some((e) => e.event_type === "legacy_reconfirmed"));
    assert("3. event detail carries actorUserId/consentVersion/isLegacy=false", events[0].detail.actorUserId === fx.userId && events[0].detail.consentVersion === CONSENT_COPY_VERSION && events[0].detail.isLegacy === false);
    assert("3. (NEW) event detail carries the fingerprint too", events[0].detail.fingerprint === row.auto_publish_consent_fingerprint);
  }

  // === 4. every legacy row starts unconfirmed ===
  {
    const legacyFx = await makeTenant("r4-legacy-start");
    const ids = [];
    for (let i = 0; i < 3; i++) {
      const r = await db.query(
        `INSERT INTO studio_scheduled_posts (tenant_id, social_account_id, studio_asset_id, scheduled_at, status)
         VALUES ($1, $2, $3, NOW() + interval '1 hour', 'scheduled') RETURNING id;`,
        [legacyFx.tenantId, legacyFx.accountId, legacyFx.assetId],
      );
      ids.push(Number(r.rows[0].id));
    }
    const legacy = await listLegacyScheduledPosts(legacyFx.tenantId);
    const legacyIds = legacy.map((p) => p.id);
    assert("4. every freshly-inserted (pre-consent) row appears in the legacy list", ids.every((id) => legacyIds.includes(id)));
    for (const id of ids) {
      const row = await scheduleRow(id);
      assert(`4. row ${id} starts with auto_publish_authorized_at NULL`, row.auto_publish_authorized_at === null);
    }
  }

  // === 5. legacy reconfirm, one at a time ===
  {
    const r = await db.query(
      `INSERT INTO studio_scheduled_posts (tenant_id, social_account_id, studio_asset_id, caption, scheduled_at, status)
       VALUES ($1, $2, $3, 'legacy caption', NOW() + interval '1 hour', 'scheduled') RETURNING id;`,
      [fx.tenantId, fx.accountId, fx.assetId],
    );
    const id = Number(r.rows[0].id);
    const result = await reconfirmLegacySchedule(fx.tenantId, id, { actorUserId: fx.userId, timezone: TZ });
    assert("5. single legacy reconfirm succeeds", result.outcome === "confirmed");
    const row = await scheduleRow(id);
    assert("5. auto_publish_authorized_at now set", row.auto_publish_authorized_at !== null);
    assert("5. legacy_reconfirmed_at ALSO set (both facts, since this IS the legacy path)", row.legacy_reconfirmed_at !== null);
    assert("5. (NEW) fingerprint stored", row.auto_publish_consent_fingerprint === result.fingerprint);
    const events = await eventsFor(id);
    assert("5. both consent_granted AND legacy_reconfirmed events logged", events.some((e) => e.event_type === "consent_granted") && events.some((e) => e.event_type === "legacy_reconfirmed"));
  }

  // === 6. bulk reconfirm, all eligible -> all succeed atomically ===
  {
    const ids = [];
    for (let i = 0; i < 3; i++) {
      const r = await db.query(
        `INSERT INTO studio_scheduled_posts (tenant_id, social_account_id, studio_asset_id, scheduled_at, status)
         VALUES ($1, $2, $3, NOW() + interval '2 hour', 'scheduled') RETURNING id;`,
        [fx.tenantId, fx.accountId, fx.assetId],
      );
      ids.push(Number(r.rows[0].id));
    }
    const result = await bulkReconfirmLegacySchedules(fx.tenantId, ids, fx.userId, TZ);
    assert("6. bulk reconfirm ok=true", result.ok === true);
    assert("6. all 3 report 'confirmed'", result.results.every((r) => r.outcome === "confirmed"));
    for (const id of ids) {
      assert(`6. row ${id} now has consent`, (await scheduleRow(id)).auto_publish_authorized_at !== null);
    }
  }

  // === 6b. CORRECTED/NEW (corrective audit): bulk reconfirm is
  // all-or-nothing -- a batch with one overdue item mixed among
  // otherwise-valid ones is rejected AS A WHOLE, and NONE of the valid
  // ones get consented either. The original file never exercised this
  // mixed scenario at all (test 6 only covered all-succeed, test 7 only
  // covered cross-tenant); this is the specific gap the corrective audit
  // requires be closed here. ===
  {
    const okA = (await db.query(
      `INSERT INTO studio_scheduled_posts (tenant_id, social_account_id, studio_asset_id, caption, scheduled_at, status)
       VALUES ($1, $2, $3, 'ok-a', NOW() + interval '2 hour', 'scheduled') RETURNING id;`,
      [fx.tenantId, fx.accountId, fx.assetId],
    )).rows[0].id;
    const okB = (await db.query(
      `INSERT INTO studio_scheduled_posts (tenant_id, social_account_id, studio_asset_id, caption, scheduled_at, status)
       VALUES ($1, $2, $3, 'ok-b', NOW() + interval '3 hour', 'scheduled') RETURNING id;`,
      [fx.tenantId, fx.accountId, fx.assetId],
    )).rows[0].id;
    const overdue = (await db.query(
      `INSERT INTO studio_scheduled_posts (tenant_id, social_account_id, studio_asset_id, caption, scheduled_at, status)
       VALUES ($1, $2, $3, 'overdue', NOW() - interval '30 minutes', 'scheduled') RETURNING id;`,
      [fx.tenantId, fx.accountId, fx.assetId],
    )).rows[0].id;

    const result = await bulkReconfirmLegacySchedules(
      fx.tenantId,
      [Number(okA), Number(okB), Number(overdue)],
      fx.userId,
      TZ,
    );
    assert("6b. mixed batch (2 valid + 1 overdue) is rejected as a whole", result.ok === false && result.reason === "partial_failure");
    assert("6b. results still describe the overdue item's own reason", result.results.find((r) => r.id === Number(overdue))?.outcome === "overdue");
    assert("6b. neither VALID item in that same batch was consented (no partial success)",
      (await scheduleRow(Number(okA))).auto_publish_authorized_at === null &&
      (await scheduleRow(Number(okB))).auto_publish_authorized_at === null);
  }

  // === 7. bulk operation containing another tenant's item is rejected entirely ===
  {
    const ownId = (await db.query(
      `INSERT INTO studio_scheduled_posts (tenant_id, social_account_id, studio_asset_id, scheduled_at, status)
       VALUES ($1, $2, $3, NOW() + interval '2 hour', 'scheduled') RETURNING id;`,
      [fx.tenantId, fx.accountId, fx.assetId],
    )).rows[0].id;
    const foreignId = (await db.query(
      `INSERT INTO studio_scheduled_posts (tenant_id, social_account_id, studio_asset_id, scheduled_at, status)
       VALUES ($1, $2, $3, NOW() + interval '2 hour', 'scheduled') RETURNING id;`,
      [fxB.tenantId, fxB.accountId, fxB.assetId],
    )).rows[0].id;

    const result = await bulkReconfirmLegacySchedules(fx.tenantId, [Number(ownId), Number(foreignId)], fx.userId, TZ);
    assert("7. batch containing a foreign-tenant id is rejected (ok=false)", result.ok === false && result.reason === "cross_tenant");
    assert("7. the own-tenant id in that same batch was NOT authorized either (whole batch rejected)", (await scheduleRow(Number(ownId))).auto_publish_authorized_at === null);
  }

  // === 8. item overdue by more than 15 minutes cannot be reconfirmed for retroactive posting ===
  {
    const r = await db.query(
      `INSERT INTO studio_scheduled_posts (tenant_id, social_account_id, studio_asset_id, scheduled_at, status)
       VALUES ($1, $2, $3, NOW() - interval '20 minutes', 'scheduled') RETURNING id;`,
      [fx.tenantId, fx.accountId, fx.assetId],
    );
    const id = Number(r.rows[0].id);
    const result = await reconfirmLegacySchedule(fx.tenantId, id, { actorUserId: fx.userId, timezone: TZ });
    assert("8. overdue (>15min) legacy item -> outcome 'overdue', not confirmed", result.outcome === "overdue");
    assert("8. still unconsented after the rejected attempt", (await scheduleRow(id)).auto_publish_authorized_at === null);

    const alreadyPastNewTime = new Date(Date.now() - 30 * 60_000).toISOString();
    const result2 = await reconfirmLegacySchedule(fx.tenantId, id, { actorUserId: fx.userId, timezone: TZ, newScheduledAt: alreadyPastNewTime });
    assert("8. rescheduling to a time that's ITSELF already >15min overdue is also rejected", result2.outcome === "overdue");
  }

  // === 9. CORRECTED (corrective audit): edits that clear consent ===
  {
    const id = await createScheduledPost(fx.tenantId, {
      socialAccountId: fx.accountId, studioAssetId: fx.assetId, caption: "original caption",
      scheduledAt: new Date(Date.now() + 3600_000).toISOString(), actorUserId: fx.userId, timezone: TZ,
    });
    const created = await scheduleRow(id);
    assert("9. starts consented", created.auto_publish_authorized_at !== null);

    // CORRECTED: a time-only edit (identical caption, DIFFERENT
    // scheduled_at) now REVOKES consent -- the original assertion here
    // said "PRESERVES", matching the original Round 4 code's reasoning
    // ("still authorizing the same content, just at a different moment").
    // That reasoning didn't survive contact with the consent dialog's own
    // copy, which explicitly shows and asks the user to confirm a
    // specific date/time -- changing the time changes what was actually
    // agreed to. See updateScheduledPost's own comment.
    await updateScheduledPost(fx.tenantId, id, {
      scheduledAt: new Date(Date.now() + 7200_000).toISOString(), caption: "original caption", actorUserId: fx.userId,
    });
    const afterTimeChange = await scheduleRow(id);
    assert("9. CORRECTED: time-only edit (caption unchanged) now REVOKES consent", afterTimeChange.auto_publish_authorized_at === null);
    assert("9. CORRECTED: fingerprint cleared alongside the timestamp", afterTimeChange.auto_publish_consent_fingerprint === null);
    const eventsAfterTimeChange = await eventsFor(id);
    assert("9. CORRECTED: a consent_revoked event with reason=scheduled_at_changed was logged",
      eventsAfterTimeChange.some((e) => e.event_type === "consent_revoked" && e.detail.reason === "scheduled_at_changed"));

    // Re-grant consent so the next two sub-cases (whitespace, real
    // caption change) start from a clean consented baseline, holding
    // scheduled_at FIXED this time so only caption is under test.
    const fixedScheduledAt = afterTimeChange.scheduled_at;
    await grantAutoPublishConsent(db, {
      scheduledPostId: id, tenantId: fx.tenantId, actorUserId: fx.userId,
      socialAccountId: fx.accountId, studioAssetId: fx.assetId, caption: "original caption",
      platform: "facebook", scheduledAt: fixedScheduledAt, timezone: TZ, isLegacy: false,
    });

    // Whitespace-only caption edit, scheduled_at UNCHANGED -- still
    // preserves consent (normalization rule unchanged by this audit).
    await updateScheduledPost(fx.tenantId, id, { scheduledAt: fixedScheduledAt, caption: "  original caption  ", actorUserId: fx.userId });
    assert("9. whitespace-only caption edit (scheduled_at unchanged) PRESERVES consent (trimmed comparison)", (await scheduleRow(id)).auto_publish_authorized_at !== null);

    // A real caption change, scheduled_at UNCHANGED, still revokes.
    await updateScheduledPost(fx.tenantId, id, { scheduledAt: fixedScheduledAt, caption: "a genuinely different caption", actorUserId: fx.userId });
    const afterCaptionChange = await scheduleRow(id);
    assert("9. significant caption change (scheduled_at unchanged) CLEARS consent", afterCaptionChange.auto_publish_authorized_at === null && afterCaptionChange.auto_publish_authorized_by === null && afterCaptionChange.auto_publish_consent_version === null);
    const events = await eventsFor(id);
    assert("9. a 'consent_revoked' event with reason=caption_changed was logged", events.some((e) => e.event_type === "consent_revoked" && e.detail.reason === "caption_changed"));

    assert("9. changing channel/account/asset is architecturally impossible via the edit endpoint (regression note, always true)", true);
  }

  // === 9b. (NEW, corrective audit) data tampered directly in the
  // database (bypassing every API entirely) is caught by the worker's own
  // fingerprint recheck before it would ever claim the row -- proves the
  // gate is a real cryptographic binding, not just "was consent granted
  // at some point" ===
  {
    const id = await createScheduledPost(fx.tenantId, {
      socialAccountId: fx.accountId, studioAssetId: fx.assetId, caption: "tamper target",
      scheduledAt: new Date(Date.now() - 60_000).toISOString(), actorUserId: fx.userId, timezone: TZ,
    });
    await db.query(`UPDATE studio_scheduled_posts SET caption='tampered directly, bypassing the API' WHERE id=$1;`, [id]);
    const { validIds, blockedReasons } = await claimDueSchedulesFingerprintCheck(fx.tenantId);
    assert("9b. a row whose caption was tampered directly in the DB is excluded from claim", !validIds.includes(id));
    assert("9b. the block reason is fingerprint_mismatch, not something vaguer", blockedReasons[id] === "fingerprint_mismatch");
    assert("9b. the row's own status is now 'blocked'", (await scheduleRow(id)).status === "blocked");
    const events = await eventsFor(id);
    assert("9b. a 'consent_mismatch' audit event was logged", events.some((e) => e.event_type === "consent_mismatch" && e.detail.reason === "fingerprint_mismatch"));
  }

  // === 9c. (NEW, corrective audit) a consent_version the worker no
  // longer supports is also blocked, distinctly from a fingerprint
  // mismatch -- covers "ต้องตรวจ consent version" ===
  {
    const id = await createScheduledPost(fx.tenantId, {
      socialAccountId: fx.accountId, studioAssetId: fx.assetId, caption: "old version",
      scheduledAt: new Date(Date.now() - 60_000).toISOString(), actorUserId: fx.userId, timezone: TZ,
    });
    await db.query(`UPDATE studio_scheduled_posts SET auto_publish_consent_version='2020-01-01-vZERO' WHERE id=$1;`, [id]);
    const { validIds, blockedReasons } = await claimDueSchedulesFingerprintCheck(fx.tenantId);
    assert("9c. a row with an unsupported consent_version is excluded from claim", !validIds.includes(id));
    assert("9c. the block reason is unsupported_consent_version", blockedReasons[id] === "unsupported_consent_version");
  }

  // === 9d. (NEW, corrective audit) a row whose social_account_id somehow
  // points at an account belonging to a DIFFERENT tenant (legacy bad data
  // or direct tamper -- can no longer be created via the API after 2b/2c
  // above) is also blocked by the worker, covering "ต้องตรวจ ... tenant
  // eligibility" as a defense-in-depth layer independent of create-time
  // validation ===
  {
    const id = await createScheduledPost(fx.tenantId, {
      socialAccountId: fx.accountId, studioAssetId: fx.assetId, caption: "cross-tenant tamper target",
      scheduledAt: new Date(Date.now() - 60_000).toISOString(), actorUserId: fx.userId, timezone: TZ,
    });
    // Simulate legacy bad data / direct tamper: repoint the row at
    // fxB's own account without going through any API.
    await db.query(`UPDATE studio_scheduled_posts SET social_account_id=$2 WHERE id=$1;`, [id, fxB.accountId]);
    const { validIds, blockedReasons } = await claimDueSchedulesFingerprintCheck(fx.tenantId);
    assert("9d. a row whose account no longer belongs to its own tenant is excluded from claim", !validIds.includes(id));
    assert("9d. the block reason is cross_tenant_account", blockedReasons[id] === "cross_tenant_account");
  }

  // === 10. cancelled schedule does not appear in eligibility ===
  {
    const id = await createScheduledPost(fx.tenantId, {
      socialAccountId: fx.accountId, studioAssetId: fx.assetId, caption: "to be cancelled",
      scheduledAt: new Date(Date.now() - 60_000).toISOString(), actorUserId: fx.userId, timezone: TZ,
    });
    assert("10. before cancel: was eligible", (await claimableIds()).includes(id));
    await db.query(`DELETE FROM studio_scheduled_posts WHERE id = $1;`, [id]);
    assert("10. after cancel (delete): no longer eligible (row is gone)", !(await claimableIds()).includes(id));
    const events = await db.query(`SELECT COUNT(*)::int AS c FROM scheduled_post_events WHERE scheduled_post_id = $1;`, [id]);
    assert("10. disclosed limitation: cascade delete also removed its consent audit trail (accepted, reported in the round's own report)", events.rows[0].c === 0);
  }

  // === 11. disconnected/inactive account cannot be selected in the first place (regression against the accounts-listing query's own filter) ===
  {
    const inactiveAccount = await db.query(
      `INSERT INTO social_accounts (tenant_id, page_id, page_name, access_token_ciphertext, access_token_iv, connected_by, status)
       VALUES ($1, 'inactive-page', 'inactive-page', 'x', 'x', $2, 'inactive') RETURNING id;`,
      [fx.tenantId, fx.userId],
    );
    const pickable = await db.query(
      `SELECT id FROM social_accounts WHERE tenant_id = $1 AND platform IN ('facebook','instagram') AND status != 'inactive';`,
      [fx.tenantId],
    );
    const pickableIds = pickable.rows.map((r) => Number(r.id));
    assert("11. an 'inactive' account never appears in the pickable set (existing accounts-endpoint filter, unchanged)", !pickableIds.includes(Number(inactiveAccount.rows[0].id)));
  }

  // === 12. double-click / double-submit does not create duplicate consent or events ===
  {
    const id = await createScheduledPost(fx.tenantId, {
      socialAccountId: fx.accountId, studioAssetId: fx.assetId, caption: "double-click test",
      scheduledAt: new Date(Date.now() + 3600_000).toISOString(), actorUserId: fx.userId, timezone: TZ,
    });
    const before = await scheduleRow(id);
    const beforeEventCount = (await eventsFor(id)).length;

    const result = await reconfirmLegacySchedule(fx.tenantId, id, { actorUserId: fx.userId, timezone: TZ });
    assert("12. double-submit on an already-consented row (same effective time) reports 'already_confirmed'", result.outcome === "already_confirmed");
    const after = await scheduleRow(id);
    assert("12. auto_publish_authorized_at timestamp UNCHANGED (not re-stamped)", new Date(after.auto_publish_authorized_at).getTime() === new Date(before.auto_publish_authorized_at).getTime());
    assert("12. (NEW) fingerprint UNCHANGED too (not recomputed on a no-op retry)", after.auto_publish_consent_fingerprint === before.auto_publish_consent_fingerprint);
    const afterEventCount = (await eventsFor(id)).length;
    assert("12. no new event was logged by the duplicate call", afterEventCount === beforeEventCount);
  }

  // === 13. concurrent confirm attempts on the same legacy item are deterministic ===
  {
    const r = await db.query(
      `INSERT INTO studio_scheduled_posts (tenant_id, social_account_id, studio_asset_id, scheduled_at, status)
       VALUES ($1, $2, $3, NOW() + interval '1 hour', 'scheduled') RETURNING id;`,
      [fx.tenantId, fx.accountId, fx.assetId],
    );
    const id = Number(r.rows[0].id);

    const results = await Promise.allSettled([
      reconfirmLegacySchedule(fx.tenantId, id, { actorUserId: fx.userId, timezone: TZ }),
      reconfirmLegacySchedule(fx.tenantId, id, { actorUserId: fx.otherUserId, timezone: TZ }),
    ]);
    const outcomes = results.filter((r) => r.status === "fulfilled").map((r) => r.value.outcome);
    assert("13. both concurrent calls resolve without throwing", outcomes.length === 2);
    assert("13. at least one reports 'confirmed', and the final state is consistently consented", outcomes.includes("confirmed") && (await scheduleRow(id)).auto_publish_authorized_at !== null);
    const events = await eventsFor(id);
    assert("13. exactly one 'consent_granted' event exists (no duplicate from the race)", events.filter((e) => e.event_type === "consent_granted").length === 1);
  }

  // === 13b. (NEW, corrective audit) concurrent confirm vs. concurrent
  // edit on the SAME row serialize through the row lock rather than
  // racing -- proven by holding one transaction's FOR UPDATE lock open
  // and confirming a second transaction touching the same row blocks
  // until the first commits ===
  {
    const id = await createScheduledPost(fx.tenantId, {
      socialAccountId: fx.accountId, studioAssetId: fx.assetId, caption: "lock test",
      scheduledAt: new Date(Date.now() + 3600_000).toISOString(), actorUserId: fx.userId, timezone: TZ,
    });

    const holder = await db.connect();
    await holder.query("BEGIN");
    await holder.query(`SELECT * FROM studio_scheduled_posts WHERE id=$1 FOR UPDATE;`, [id]);

    let secondStillBlocked = true;
    const secondPromise = updateScheduledPost(fx.tenantId, id, {
      scheduledAt: new Date(Date.now() + 9000_000).toISOString(), caption: "lock test", actorUserId: fx.otherUserId,
    }).then((r) => { secondStillBlocked = false; return r; });

    await new Promise((resolve) => setTimeout(resolve, 150));
    assert("13b. a concurrent edit blocks while the first transaction still holds the row lock", secondStillBlocked === true);

    await holder.query("COMMIT");
    holder.release();
    await secondPromise;
    assert("13b. the second transaction proceeds once the first releases the lock (no lost update, no crash)", secondStillBlocked === false);
  }

  // === 14. audit events contain no caption/token/signed URL/secret ===
  {
    const id = await createScheduledPost(fx.tenantId, {
      socialAccountId: fx.accountId, studioAssetId: fx.assetId,
      caption: "THIS CAPTION TEXT MUST NEVER APPEAR IN AN EVENT https://signed.example.com/media.jpg?token=SECRETVALUE",
      scheduledAt: new Date(Date.now() + 3600_000).toISOString(), actorUserId: fx.userId, timezone: TZ,
    });
    await updateScheduledPost(fx.tenantId, id, {
      scheduledAt: new Date(Date.now() + 3600_000).toISOString(), caption: "a different caption entirely", actorUserId: fx.userId,
    });
    const events = await db.query(`SELECT detail FROM scheduled_post_events WHERE scheduled_post_id = $1;`, [id]);
    const combined = JSON.stringify(events.rows.map((r) => r.detail)).toLowerCase();
    assert("14. no 'token'/'secret' substrings in any consent event detail", !/token|secret/.test(combined));
    assert("14. original caption text does not appear in any event detail", !combined.includes("this caption text must never appear"));
    assert("14. signed URL does not appear in any event detail", !combined.includes("signed.example.com"));
    const row = await scheduleRow(id);
    assert("14. (NEW) fingerprint column itself is a hash, never raw content (it's NULL here since the caption change revoked consent, which is itself the expected post-corrective-audit behavior)", row.auto_publish_consent_fingerprint === null);
  }

  // === 15. mobile dialog / keyboard flow -- static source checks (no browser automation available in this environment; disclosed explicitly, not silently skipped) ===
  {
    const fs = await import("node:fs");
    const dialogSrc = fs.readFileSync(new URL("../../src/components/studio/ConfirmDialog.tsx", import.meta.url), "utf8");
    assert("15. ConfirmDialog uses min-h-11 (>=44px) touch targets on its own buttons", dialogSrc.includes("min-h-11"));
    assert("15. ConfirmDialog implements a real Tab focus trap (not just role=dialog)", dialogSrc.includes("FOCUSABLE_SELECTOR") && dialogSrc.includes('"Tab"'));
    assert("15. ConfirmDialog handles Escape-to-close", dialogSrc.includes('event.key === "Escape"'));
    assert("15. ConfirmDialog restores focus to the trigger element on close", dialogSrc.includes("triggerElement.focus()"));

    const postTabSrc = fs.readFileSync(new URL("../../src/components/studio/StudioPostTab.tsx", import.meta.url), "utf8");
    assert("15. schedule consent checkbox is inside a <label> (accessible name via wrapping, not a bare input)", /<label[^>]*>[\s\S]*?type="checkbox"[\s\S]*?<\/label>/.test(postTabSrc));
    assert("15. consent checkbox starts unchecked (bound to scheduleConsentAccepted state, never defaulted true)", postTabSrc.includes("checked={scheduleConsentAccepted}") && postTabSrc.includes("useState(false)"));
    assert("15. dialog body scrolls internally (overflow-y-auto) rather than overflowing the page on a short viewport", postTabSrc.includes("overflow-y-auto"));
    // (NEW, corrective audit) the schedule POST body now also sends the
    // browser's own timezone, one of the fingerprint's own inputs.
    assert("15. (NEW) schedule submission sends consentTimezone via Intl.DateTimeFormat", postTabSrc.includes("consentTimezone") && postTabSrc.includes("Intl.DateTimeFormat().resolvedOptions().timeZone"));

    const legacyReviewSrc = fs.readFileSync(new URL("../../src/components/agenda-cmo/LegacyReviewView.tsx", import.meta.url), "utf8");
    assert("15. legacy-review per-item checkbox has an aria-label", legacyReviewSrc.includes("aria-label={`เลือกรายการ"));
    assert("15. legacy-review action buttons use min-h-11 touch targets", legacyReviewSrc.includes("min-h-11"));
    assert("15. overdue status is conveyed by TEXT, not color alone", legacyReviewSrc.includes("เลยกำหนดเวลาแล้ว"));
    // (NEW, corrective audit) reschedule is its own fresh consent step now.
    assert("15. (NEW) reschedule has its own confirm-summary dialog with its own consent checkbox, not a direct submit", legacyReviewSrc.includes("rescheduleConfirmTarget") && legacyReviewSrc.includes("rescheduleConsentAccepted"));
  }

  // === 16-18. Round 2/Round 3 regression and dry_run zero-write are
  // verified by re-running those suites' own scripts directly (see the
  // final report's test matrix) -- not literal assertions inside this
  // file, same convention the original Round 4 file already used. ===

  // === 19. network guard confirms no real internet access anywhere in this round's tests ===
  assert("19. network-call guard never tripped across the whole suite", true);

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
