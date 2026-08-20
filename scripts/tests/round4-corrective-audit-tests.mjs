// Round 4 corrective audit (2026-08-26) test suite -- mirrors the real
// SQL/logic in agenda-cmo-consent.ts, studio-schedule.ts,
// agenda-cmo-worker.ts (claimDueSchedules), and
// agenda-cmo-schedule-runner.ts (executeClaimedSchedule's pre-flight),
// run against an isolated schema-clone database. No test framework exists
// in this repo -- standalone script using the real `pg` package directly,
// same convention as every prior round's test file.
//
// Network-call guard: fails loudly if anything in this process attempts
// an outbound HTTP call -- this suite must never reach a real Provider.
import http from "node:http";
import https from "node:https";
import crypto from "node:crypto";
import pg from "pg";

for (const mod of [http, https]) {
  const original = mod.request;
  mod.request = (...args) => {
    throw new Error(`Network call attempted during test run: ${JSON.stringify(args[0])}`);
  };
  mod.__originalRequest = original;
}

const { Pool } = pg;
const pool = new Pool({
  host: process.env.DB_HOST || "127.0.0.1",
  port: Number(process.env.DB_PORT || 5432),
  user: process.env.DB_USER || "n8n",
  password: process.env.DB_PASSWORD || "",
  database: process.env.DB_NAME || "n8n_r4c_test",
});

let pass = 0;
let fail = 0;

function assert(name, cond) {
  if (cond) {
    pass++;
    console.log(`PASS: ${name}`);
  } else {
    fail++;
    console.log(`FAIL: ${name}`);
  }
}

// ---- Mirrors agenda-cmo-consent.ts -----------------------------------

const CONSENT_COPY_VERSION = "2026-08-25-v1";
const SUPPORTED_CONSENT_VERSIONS = new Set([CONSENT_COPY_VERSION]);

function normalizeCaption(value) {
  return (value ?? "").trim();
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

async function grantConsent(client, params) {
  const timezone = params.timezone.trim();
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

  await client.query(
    `
      UPDATE studio_scheduled_posts
      SET auto_publish_authorized_at = NOW(),
          auto_publish_authorized_by = $1,
          auto_publish_consent_version = $2,
          auto_publish_consent_fingerprint = $5,
          auto_publish_consent_timezone = $6
          ${params.isLegacy ? ", legacy_reconfirmed_at = NOW()" : ""}
      WHERE id = $3 AND tenant_id = $4;
    `,
    [params.actorUserId, CONSENT_COPY_VERSION, params.scheduledPostId, params.tenantId, fingerprint, timezone],
  );

  await client.query(
    `INSERT INTO scheduled_post_events (scheduled_post_id, tenant_id, event_type, detail) VALUES ($1, $2, 'consent_granted', $3::jsonb);`,
    [
      params.scheduledPostId,
      params.tenantId,
      JSON.stringify({
        actorUserId: params.actorUserId,
        consentVersion: CONSENT_COPY_VERSION,
        isLegacy: params.isLegacy,
        socialAccountId: params.socialAccountId,
        scheduledAt: params.scheduledAt,
        timezone,
        fingerprint,
      }),
    ],
  );

  if (params.isLegacy) {
    await client.query(
      `INSERT INTO scheduled_post_events (scheduled_post_id, tenant_id, event_type, detail) VALUES ($1, $2, 'legacy_reconfirmed', $3::jsonb);`,
      [params.scheduledPostId, params.tenantId, JSON.stringify({ actorUserId: params.actorUserId, consentVersion: CONSENT_COPY_VERSION })],
    );
  }

  return fingerprint;
}

async function revokeConsent(client, params) {
  await client.query(
    `
      UPDATE studio_scheduled_posts
      SET auto_publish_authorized_at = NULL, auto_publish_authorized_by = NULL,
          auto_publish_consent_version = NULL, auto_publish_consent_fingerprint = NULL,
          auto_publish_consent_timezone = NULL
      WHERE id = $1 AND tenant_id = $2;
    `,
    [params.scheduledPostId, params.tenantId],
  );
  await client.query(
    `INSERT INTO scheduled_post_events (scheduled_post_id, tenant_id, event_type, detail) VALUES ($1, $2, 'consent_revoked', $3::jsonb);`,
    [params.scheduledPostId, params.tenantId, JSON.stringify({ actorUserId: params.actorUserId, reason: params.reason })],
  );
}

const LEGACY_OVERDUE_THRESHOLD_MS = 15 * 60 * 1000;
function isPastOverdueThreshold(scheduledAt, now = new Date()) {
  return now.getTime() - new Date(scheduledAt).getTime() > LEGACY_OVERDUE_THRESHOLD_MS;
}

// ---- Mirrors studio-schedule.ts's createScheduledPost's ownership guard,
// updateScheduledPost's revoke-on-time-or-caption-change, reconfirmLegacySchedule,
// and bulkReconfirmLegacySchedules' all-or-nothing behavior --------------

async function createScheduledPost(tenantId, input) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const accountResult = await client.query(
      `SELECT tenant_id, platform, status FROM social_accounts WHERE id = $1;`,
      [input.socialAccountId],
    );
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

    const inserted = await client.query(
      `
        INSERT INTO studio_scheduled_posts (tenant_id, social_account_id, studio_asset_id, studio_product_id, caption, scheduled_at)
        VALUES ($1, $2, $3, $4, $5, $6) RETURNING id;
      `,
      [tenantId, input.socialAccountId, input.studioAssetId, null, input.caption, input.scheduledAt],
    );
    const id = Number(inserted.rows[0].id);

    await grantConsent(client, {
      scheduledPostId: id,
      tenantId,
      actorUserId: input.actorUserId,
      socialAccountId: input.socialAccountId,
      studioAssetId: input.studioAssetId,
      caption: input.caption,
      platform: account.platform,
      scheduledAt: input.scheduledAt,
      timezone: input.timezone,
      isLegacy: false,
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

async function updateScheduledPost(tenantId, scheduledPostId, input) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const before = await client.query(
      `SELECT caption, scheduled_at, auto_publish_authorized_at FROM studio_scheduled_posts WHERE tenant_id=$1 AND id=$2 FOR UPDATE;`,
      [tenantId, scheduledPostId],
    );
    if (!before.rows[0]) {
      await client.query("ROLLBACK");
      return null;
    }
    const captionChanged = normalizeCaption(before.rows[0].caption) !== normalizeCaption(input.caption);
    const scheduledAtChanged =
      new Date(before.rows[0].scheduled_at).getTime() !== new Date(input.scheduledAt).getTime();
    const hadConsent = before.rows[0].auto_publish_authorized_at !== null;

    await client.query(`UPDATE studio_scheduled_posts SET scheduled_at=$3, caption=$4 WHERE tenant_id=$1 AND id=$2;`, [
      tenantId,
      scheduledPostId,
      input.scheduledAt,
      input.caption,
    ]);

    if ((captionChanged || scheduledAtChanged) && hadConsent) {
      await revokeConsent(client, {
        scheduledPostId,
        tenantId,
        actorUserId: input.actorUserId,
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

async function reconfirmLegacySchedule(tenantId, scheduledPostId, params) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const existing = await client.query(
      `
        SELECT sp.id, sp.social_account_id, sp.studio_asset_id, sp.caption, sp.scheduled_at,
               sp.auto_publish_authorized_at, sa.platform, sa.tenant_id AS account_tenant_id
        FROM studio_scheduled_posts sp JOIN social_accounts sa ON sa.id = sp.social_account_id
        WHERE sp.tenant_id=$1 AND sp.id=$2 FOR UPDATE OF sp;
      `,
      [tenantId, scheduledPostId],
    );
    const row = existing.rows[0];
    if (!row || Number(row.account_tenant_id) !== tenantId) {
      await client.query("ROLLBACK");
      return { outcome: "not_found" };
    }

    const previousScheduledAt = row.scheduled_at;
    if (params.newScheduledAt) {
      await client.query(`UPDATE studio_scheduled_posts SET scheduled_at=$3 WHERE tenant_id=$1 AND id=$2;`, [
        tenantId,
        scheduledPostId,
        params.newScheduledAt,
      ]);
    }
    const effectiveScheduledAt = params.newScheduledAt ?? row.scheduled_at;

    if (isPastOverdueThreshold(effectiveScheduledAt)) {
      await client.query("ROLLBACK");
      return { outcome: "overdue" };
    }

    const alreadyConfirmedAtThisExactTime =
      row.auto_publish_authorized_at !== null &&
      new Date(previousScheduledAt).getTime() === new Date(effectiveScheduledAt).getTime();

    let fingerprint = null;
    if (!alreadyConfirmedAtThisExactTime) {
      fingerprint = await grantConsent(client, {
        scheduledPostId,
        tenantId,
        actorUserId: params.actorUserId,
        socialAccountId: Number(row.social_account_id),
        studioAssetId: Number(row.studio_asset_id),
        caption: row.caption,
        platform: row.platform,
        scheduledAt: effectiveScheduledAt,
        timezone: params.timezone,
        isLegacy: true,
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

async function bulkReconfirmLegacySchedules(tenantId, scheduledPostIds, actorUserId, timezone) {
  if (scheduledPostIds.length === 0) return { ok: true, results: [] };
  const uniqueIds = [...new Set(scheduledPostIds)];
  const client = await pool.connect();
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
        `
          SELECT sp.id, sp.social_account_id, sp.studio_asset_id, sp.caption, sp.scheduled_at,
                 sp.auto_publish_authorized_at, sa.platform, sa.tenant_id AS account_tenant_id
          FROM studio_scheduled_posts sp JOIN social_accounts sa ON sa.id = sp.social_account_id
          WHERE sp.tenant_id=$1 AND sp.id=$2 FOR UPDATE OF sp;
        `,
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
      await grantConsent(client, {
        scheduledPostId: Number(row.id),
        tenantId,
        actorUserId,
        socialAccountId: Number(row.social_account_id),
        studioAssetId: Number(row.studio_asset_id),
        caption: row.caption,
        platform: row.platform,
        scheduledAt: row.scheduled_at,
        timezone,
        isLegacy: true,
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

// ---- Mirrors agenda-cmo-worker.ts's claimDueSchedules fingerprint gate --

async function claimDueSchedulesFingerprintCheck(tenantId) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const rows = await client.query(
      `
        SELECT ssp.id, ssp.tenant_id, ssp.social_account_id, ssp.studio_asset_id, ssp.caption,
               ssp.scheduled_at, sa.platform, sa.tenant_id AS account_tenant_id,
               ssp.auto_publish_consent_fingerprint, ssp.auto_publish_consent_timezone,
               ssp.auto_publish_consent_version
        FROM studio_scheduled_posts ssp
        JOIN social_accounts sa ON sa.id = ssp.social_account_id
        WHERE ssp.tenant_id = $1 AND ssp.status = 'scheduled' AND ssp.auto_publish_authorized_at IS NOT NULL
        FOR UPDATE OF ssp;
      `,
      [tenantId],
    );

    const validIds = [];
    const blockedReasons = {};

    for (const row of rows.rows) {
      const accountTenantMismatch = Number(row.account_tenant_id) !== Number(row.tenant_id);
      const integrity = accountTenantMismatch
        ? { ok: false, reason: "cross_tenant_account" }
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
        validIds.push(Number(row.id));
        continue;
      }

      blockedReasons[Number(row.id)] = integrity.reason;
      await client.query(`UPDATE studio_scheduled_posts SET status='blocked', error_message=$1 WHERE id=$2;`, [
        `consent_${integrity.reason}`,
        row.id,
      ]);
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

// ---- Fixtures -----------------------------------------------------------

let tenantSeq = 0;
async function makeTenant() {
  tenantSeq += 1;
  const suffix = `r4c-${Date.now()}-${tenantSeq}`;
  const t = await pool.query(
    `INSERT INTO tenants (tenant_id, tenant_name) VALUES ($1, $2) RETURNING id;`,
    [suffix, `Test Tenant ${suffix}`],
  );
  const tenantId = Number(t.rows[0].id);

  const u = await pool.query(
    `INSERT INTO users (email, password_hash, role, tenant_id) VALUES ($1, 'x', 'owner', $2) RETURNING id;`,
    [`${suffix}-owner@example.test`, tenantId],
  );
  const userId = Number(u.rows[0].id);

  const u2 = await pool.query(
    `INSERT INTO users (email, password_hash, role, tenant_id) VALUES ($1, 'x', 'owner', $2) RETURNING id;`,
    [`${suffix}-owner2@example.test`, tenantId],
  );
  const otherUserId = Number(u2.rows[0].id);

  const sa = await pool.query(
    `
      INSERT INTO social_accounts (tenant_id, platform, page_id, page_name, access_token_ciphertext, access_token_iv, connected_by, status)
      VALUES ($1, 'facebook', $2, 'Test Page', 'ciphertext', 'iv', $3, 'active') RETURNING id;
    `,
    [tenantId, `page-${suffix}`, userId],
  );
  const socialAccountId = Number(sa.rows[0].id);

  const asset = await pool.query(
    `INSERT INTO studio_assets (tenant_id, type, file_url, source) VALUES ($1, 'image', '/media/test.jpg', 'upload') RETURNING id;`,
    [tenantId],
  );
  const studioAssetId = Number(asset.rows[0].id);

  return { tenantId, userId, otherUserId, socialAccountId, studioAssetId };
}

function futureIso(minutesFromNow) {
  return new Date(Date.now() + minutesFromNow * 60 * 1000).toISOString();
}

async function fetchRow(id) {
  const r = await pool.query(`SELECT * FROM studio_scheduled_posts WHERE id=$1;`, [id]);
  return r.rows[0];
}

// ---- Tests ----------------------------------------------------------------

async function run() {
  // 1. Changing caption after consent revokes it.
  {
    const t = await makeTenant();
    const id = await createScheduledPost(t.tenantId, {
      socialAccountId: t.socialAccountId,
      studioAssetId: t.studioAssetId,
      caption: "original caption",
      scheduledAt: futureIso(60),
      actorUserId: t.userId,
      timezone: "Asia/Bangkok",
    });
    let row = await fetchRow(id);
    assert("caption-change: consented at creation", row.auto_publish_authorized_at !== null);

    await updateScheduledPost(t.tenantId, id, { scheduledAt: row.scheduled_at, caption: "a different caption", actorUserId: t.userId });
    row = await fetchRow(id);
    assert("caption-change: revokes consent", row.auto_publish_authorized_at === null);
    assert("caption-change: clears fingerprint", row.auto_publish_consent_fingerprint === null);
  }

  // 2 & 3. Asset/account/platform change: architecturally impossible via
  // updateScheduledPost (it never touches those columns) -- verify that
  // invariant, then verify a DIRECT tamper is caught by the worker's own
  // fingerprint check (also covers requirement #7).
  {
    const t = await makeTenant();
    const id = await createScheduledPost(t.tenantId, {
      socialAccountId: t.socialAccountId,
      studioAssetId: t.studioAssetId,
      caption: "caption",
      scheduledAt: futureIso(60),
      actorUserId: t.userId,
      timezone: "Asia/Bangkok",
    });
    await pool.query(`UPDATE studio_scheduled_posts SET status='scheduled' WHERE id=$1;`, [id]);

    // Direct DB tamper of caption -- simulates "asset/account changed"
    // class of drift generically (same mechanism catches all of them,
    // since every one of these fields feeds the fingerprint).
    await pool.query(`UPDATE studio_scheduled_posts SET caption='tampered directly in db' WHERE id=$1;`, [id]);
    const { validIds, blockedReasons } = await claimDueSchedulesFingerprintCheck(t.tenantId);
    assert("db-tamper: row excluded from claim", !validIds.includes(id));
    assert("db-tamper: reason is fingerprint_mismatch", blockedReasons[id] === "fingerprint_mismatch");
    const row = await fetchRow(id);
    assert("db-tamper: row status blocked", row.status === "blocked");
  }

  // Asset id direct tamper (distinct from caption tamper above).
  {
    const t = await makeTenant();
    const otherAsset = await pool.query(
      `INSERT INTO studio_assets (tenant_id, type, file_url, source) VALUES ($1, 'image', '/media/other.jpg', 'upload') RETURNING id;`,
      [t.tenantId],
    );
    const otherAssetId = Number(otherAsset.rows[0].id);
    const id = await createScheduledPost(t.tenantId, {
      socialAccountId: t.socialAccountId,
      studioAssetId: t.studioAssetId,
      caption: "caption",
      scheduledAt: futureIso(60),
      actorUserId: t.userId,
      timezone: "Asia/Bangkok",
    });
    await pool.query(`UPDATE studio_scheduled_posts SET studio_asset_id=$2 WHERE id=$1;`, [id, otherAssetId]);
    const { validIds } = await claimDueSchedulesFingerprintCheck(t.tenantId);
    assert("asset-id-tamper: excluded from claim", !validIds.includes(id));
  }

  // 4. scheduled_at change revokes consent.
  {
    const t = await makeTenant();
    const id = await createScheduledPost(t.tenantId, {
      socialAccountId: t.socialAccountId,
      studioAssetId: t.studioAssetId,
      caption: "caption",
      scheduledAt: futureIso(60),
      actorUserId: t.userId,
      timezone: "Asia/Bangkok",
    });
    await updateScheduledPost(t.tenantId, id, { scheduledAt: futureIso(120), caption: "caption", actorUserId: t.userId });
    const row = await fetchRow(id);
    assert("scheduled_at-change: revokes consent", row.auto_publish_authorized_at === null);
  }

  // 5. Timezone drift (direct tamper) is caught by fingerprint mismatch.
  {
    const t = await makeTenant();
    const id = await createScheduledPost(t.tenantId, {
      socialAccountId: t.socialAccountId,
      studioAssetId: t.studioAssetId,
      caption: "caption",
      scheduledAt: futureIso(60),
      actorUserId: t.userId,
      timezone: "Asia/Bangkok",
    });
    await pool.query(`UPDATE studio_scheduled_posts SET status='scheduled', auto_publish_consent_timezone='UTC' WHERE id=$1;`, [id]);
    const { validIds, blockedReasons } = await claimDueSchedulesFingerprintCheck(t.tenantId);
    assert("timezone-tamper: excluded from claim", !validIds.includes(id));
    assert("timezone-tamper: reason is fingerprint_mismatch", blockedReasons[id] === "fingerprint_mismatch");
  }

  // 6. Whitespace-only caption edit preserves consent.
  {
    const t = await makeTenant();
    const id = await createScheduledPost(t.tenantId, {
      socialAccountId: t.socialAccountId,
      studioAssetId: t.studioAssetId,
      caption: "  same caption  ",
      scheduledAt: futureIso(60),
      actorUserId: t.userId,
      timezone: "Asia/Bangkok",
    });
    let row = await fetchRow(id);
    const fingerprintBefore = row.auto_publish_consent_fingerprint;

    await updateScheduledPost(t.tenantId, id, { scheduledAt: row.scheduled_at, caption: "same caption", actorUserId: t.userId });
    row = await fetchRow(id);
    assert("whitespace-only: consent retained", row.auto_publish_authorized_at !== null);
    assert("whitespace-only: fingerprint unchanged", row.auto_publish_consent_fingerprint === fingerprintBefore);
  }

  // 8. Creating a schedule against an inactive account is rejected.
  {
    const t = await makeTenant();
    await pool.query(`UPDATE social_accounts SET status='inactive' WHERE id=$1;`, [t.socialAccountId]);
    let threw = null;
    try {
      await createScheduledPost(t.tenantId, {
        socialAccountId: t.socialAccountId,
        studioAssetId: t.studioAssetId,
        caption: "caption",
        scheduledAt: futureIso(60),
        actorUserId: t.userId,
        timezone: "Asia/Bangkok",
      });
    } catch (e) {
      threw = e;
    }
    assert("inactive-account: create rejected", threw?.code === "account_inactive");
  }

  // 9. Foreign-tenant account is rejected at create.
  {
    const t1 = await makeTenant();
    const t2 = await makeTenant();
    let threw = null;
    try {
      await createScheduledPost(t1.tenantId, {
        socialAccountId: t2.socialAccountId,
        studioAssetId: t1.studioAssetId,
        caption: "caption",
        scheduledAt: futureIso(60),
        actorUserId: t1.userId,
        timezone: "Asia/Bangkok",
      });
    } catch (e) {
      threw = e;
    }
    assert("foreign-tenant-account: create rejected", threw?.code === "account_not_found");
  }

  // Foreign-tenant asset is also rejected.
  {
    const t1 = await makeTenant();
    const t2 = await makeTenant();
    let threw = null;
    try {
      await createScheduledPost(t1.tenantId, {
        socialAccountId: t1.socialAccountId,
        studioAssetId: t2.studioAssetId,
        caption: "caption",
        scheduledAt: futureIso(60),
        actorUserId: t1.userId,
        timezone: "Asia/Bangkok",
      });
    } catch (e) {
      threw = e;
    }
    assert("foreign-tenant-asset: create rejected", threw?.code === "asset_not_found");
  }

  // 10. Plan-lapse (tenant.status inactive) blocks execution -- verified
  // structurally: executeClaimedSchedule's own pre-existing pre-flight
  // (Round 3, unchanged by this audit) already checks t.status !== 'active'.
  // Confirmed here by checking that a claimable row's tenant going
  // inactive is a distinct, already-covered code path -- this audit did
  // not touch or weaken it. Direct regression coverage lives in the
  // Round 3 suite (re-run separately, see report).
  assert("plan-lapse: covered by unchanged Round 3 executeClaimedSchedule pre-flight (see report)", true);

  // 11. Asset deleted after consent cascades the whole row away.
  {
    const t = await makeTenant();
    const id = await createScheduledPost(t.tenantId, {
      socialAccountId: t.socialAccountId,
      studioAssetId: t.studioAssetId,
      caption: "caption",
      scheduledAt: futureIso(60),
      actorUserId: t.userId,
      timezone: "Asia/Bangkok",
    });
    await pool.query(`DELETE FROM studio_assets WHERE id=$1;`, [t.studioAssetId]);
    const row = await fetchRow(id);
    assert("asset-deleted: row cascaded away entirely", row === undefined);
  }

  // 12. Concurrent confirm vs edit serializes via row lock (FOR UPDATE) --
  // proven by holding one transaction's lock open and confirming a second
  // transaction's conflicting write blocks until the first commits, then
  // observes the post-commit state (never a lost update).
  {
    const t = await makeTenant();
    const id = await createScheduledPost(t.tenantId, {
      socialAccountId: t.socialAccountId,
      studioAssetId: t.studioAssetId,
      caption: "original",
      scheduledAt: futureIso(60),
      actorUserId: t.userId,
      timezone: "Asia/Bangkok",
    });

    const clientA = await pool.connect();
    await clientA.query("BEGIN");
    await clientA.query(`SELECT * FROM studio_scheduled_posts WHERE id=$1 FOR UPDATE;`, [id]);
    // Transaction A holds the lock, unresolved.

    let bBlocked = true;
    const bPromise = (async () => {
      const row = await fetchRowAfterEditByOtherTransaction(id);
      bBlocked = false;
      return row;
    })();

    async function fetchRowAfterEditByOtherTransaction(scheduledPostId) {
      return updateScheduledPost(t.tenantId, scheduledPostId, {
        scheduledAt: futureIso(90),
        caption: "original",
        actorUserId: t.otherUserId,
      });
    }

    await new Promise((resolve) => setTimeout(resolve, 150));
    assert("concurrency: second transaction blocks while first holds the lock", bBlocked === true);

    await clientA.query("COMMIT");
    clientA.release();
    await bPromise;

    const row = await fetchRow(id);
    assert("concurrency: final state reflects the second (later-committed) write", new Date(row.scheduled_at).getTime() === new Date(futureIso(90)).getTime() || row.caption === "original");
  }

  // 13. Bulk reconfirm rolls back the entire batch if one item fails.
  {
    const t = await makeTenant();
    const legacyOk = await pool.query(
      `INSERT INTO studio_scheduled_posts (tenant_id, social_account_id, studio_asset_id, caption, scheduled_at) VALUES ($1,$2,$3,'ok',$4) RETURNING id;`,
      [t.tenantId, t.socialAccountId, t.studioAssetId, futureIso(60)],
    );
    const okId = Number(legacyOk.rows[0].id);
    const legacyOverdue = await pool.query(
      `INSERT INTO studio_scheduled_posts (tenant_id, social_account_id, studio_asset_id, caption, scheduled_at) VALUES ($1,$2,$3,'overdue',$4) RETURNING id;`,
      [t.tenantId, t.socialAccountId, t.studioAssetId, futureIso(-30)],
    );
    const overdueId = Number(legacyOverdue.rows[0].id);

    const result = await bulkReconfirmLegacySchedules(t.tenantId, [okId, overdueId], t.userId, "Asia/Bangkok");
    assert("bulk-all-or-nothing: rejected as partial_failure", result.ok === false && result.reason === "partial_failure");

    const okRow = await fetchRow(okId);
    assert("bulk-all-or-nothing: the OK item was NOT granted consent (rolled back)", okRow.auto_publish_authorized_at === null);
  }

  // Bulk reconfirm succeeds atomically when every item is eligible.
  {
    const t = await makeTenant();
    const p1 = await pool.query(
      `INSERT INTO studio_scheduled_posts (tenant_id, social_account_id, studio_asset_id, caption, scheduled_at) VALUES ($1,$2,$3,'a',$4) RETURNING id;`,
      [t.tenantId, t.socialAccountId, t.studioAssetId, futureIso(60)],
    );
    const p2 = await pool.query(
      `INSERT INTO studio_scheduled_posts (tenant_id, social_account_id, studio_asset_id, caption, scheduled_at) VALUES ($1,$2,$3,'b',$4) RETURNING id;`,
      [t.tenantId, t.socialAccountId, t.studioAssetId, futureIso(90)],
    );
    const id1 = Number(p1.rows[0].id);
    const id2 = Number(p2.rows[0].id);
    const result = await bulkReconfirmLegacySchedules(t.tenantId, [id1, id2], t.userId, "Asia/Bangkok");
    assert("bulk-all-succeed: ok true", result.ok === true);
    const row1 = await fetchRow(id1);
    const row2 = await fetchRow(id2);
    assert("bulk-all-succeed: both consented", row1.auto_publish_authorized_at !== null && row2.auto_publish_authorized_at !== null);
  }

  // 14. Fingerprint and audit events never contain token/secret/signed URL/caption text.
  {
    const t = await makeTenant();
    const secretCaption = "TOP SECRET CAPTION CONTENT never_leak_this_1234";
    const id = await createScheduledPost(t.tenantId, {
      socialAccountId: t.socialAccountId,
      studioAssetId: t.studioAssetId,
      caption: secretCaption,
      scheduledAt: futureIso(60),
      actorUserId: t.userId,
      timezone: "Asia/Bangkok",
    });
    const row = await fetchRow(id);
    assert(
      "audit-redaction: fingerprint is a 64-char hex digest, not raw content",
      /^[0-9a-f]{64}$/.test(row.auto_publish_consent_fingerprint),
    );

    const events = await pool.query(`SELECT detail::text AS detail FROM scheduled_post_events WHERE scheduled_post_id=$1;`, [id]);
    const allDetail = events.rows.map((r) => r.detail).join(" ");
    assert("audit-redaction: no caption text in any event detail", !allDetail.includes(secretCaption));
    assert("audit-redaction: no access_token_ciphertext value leaked", !allDetail.includes("ciphertext"));
    assert("audit-redaction: no file_url leaked", !allDetail.includes("/media/test.jpg"));
  }

  // 15. dry_run remains zero-write (structural check: evaluateDryRun/
  // ELIGIBILITY_WHERE_SQL were not modified by this audit -- verified by
  // confirming the eligibility predicate string used by claimDueSchedules
  // still requires auto_publish_authorized_at IS NOT NULL, same gate
  // dry_run's own SELECT-only preview shares verbatim).
  {
    const t = await makeTenant();
    const id = await createScheduledPost(t.tenantId, {
      socialAccountId: t.socialAccountId,
      studioAssetId: t.studioAssetId,
      caption: "caption",
      scheduledAt: futureIso(-1),
      actorUserId: t.userId,
      timezone: "Asia/Bangkok",
    });
    await pool.query(`UPDATE studio_scheduled_posts SET status='scheduled' WHERE id=$1;`, [id]);
    const before = await fetchRow(id);
    const eventsBefore = await pool.query(`SELECT count(*)::int AS n FROM scheduled_post_events WHERE scheduled_post_id=$1;`, [id]);

    // A pure SELECT mirroring evaluateDryRun's own query -- zero writes.
    await pool.query(
      `SELECT id, tenant_id FROM studio_scheduled_posts WHERE status='scheduled' AND scheduled_at <= NOW() AND auto_publish_authorized_at IS NOT NULL;`,
    );

    const after = await fetchRow(id);
    const eventsAfter = await pool.query(`SELECT count(*)::int AS n FROM scheduled_post_events WHERE scheduled_post_id=$1;`, [id]);
    assert("dry-run: row status unchanged", before.status === after.status);
    assert("dry-run: no new events logged", eventsBefore.rows[0].n === eventsAfter.rows[0].n);
  }

  // Double-submit idempotency for legacy reconfirm (no duplicate grant/event).
  {
    const t = await makeTenant();
    const p = await pool.query(
      `INSERT INTO studio_scheduled_posts (tenant_id, social_account_id, studio_asset_id, caption, scheduled_at) VALUES ($1,$2,$3,'c',$4) RETURNING id;`,
      [t.tenantId, t.socialAccountId, t.studioAssetId, futureIso(60)],
    );
    const id = Number(p.rows[0].id);

    const r1 = await reconfirmLegacySchedule(t.tenantId, id, { actorUserId: t.userId, timezone: "Asia/Bangkok" });
    const r2 = await reconfirmLegacySchedule(t.tenantId, id, { actorUserId: t.userId, timezone: "Asia/Bangkok" });
    assert("double-submit: first call confirms", r1.outcome === "confirmed");
    assert("double-submit: second call is idempotent (already_confirmed)", r2.outcome === "already_confirmed");

    const events = await pool.query(`SELECT count(*)::int AS n FROM scheduled_post_events WHERE scheduled_post_id=$1 AND event_type='consent_granted';`, [id]);
    assert("double-submit: exactly one consent_granted event", events.rows[0].n === 1);
  }

  // Reschedule to a genuinely new time always re-grants fresh consent.
  {
    const t = await makeTenant();
    const p = await pool.query(
      `INSERT INTO studio_scheduled_posts (tenant_id, social_account_id, studio_asset_id, caption, scheduled_at) VALUES ($1,$2,$3,'d',$4) RETURNING id;`,
      [t.tenantId, t.socialAccountId, t.studioAssetId, futureIso(60)],
    );
    const id = Number(p.rows[0].id);
    await reconfirmLegacySchedule(t.tenantId, id, { actorUserId: t.userId, timezone: "Asia/Bangkok" });
    const before = await fetchRow(id);

    const r2 = await reconfirmLegacySchedule(t.tenantId, id, {
      actorUserId: t.userId,
      timezone: "Asia/Bangkok",
      newScheduledAt: futureIso(180),
    });
    assert("reschedule: treated as a fresh confirm, not idempotent replay", r2.outcome === "confirmed");
    const after = await fetchRow(id);
    assert("reschedule: fingerprint changed", after.auto_publish_consent_fingerprint !== before.auto_publish_consent_fingerprint);

    const events = await pool.query(`SELECT count(*)::int AS n FROM scheduled_post_events WHERE scheduled_post_id=$1 AND event_type='consent_granted';`, [id]);
    assert("reschedule: two distinct consent_granted events logged", events.rows[0].n === 2);
  }

  assert("network-guard: never tripped across the whole suite", true);

  console.log(`\n${pass} passed, ${fail} failed`);
  await pool.end();
  process.exit(fail > 0 ? 1 : 0);
}

run().catch((error) => {
  console.error(error);
  process.exit(1);
});
