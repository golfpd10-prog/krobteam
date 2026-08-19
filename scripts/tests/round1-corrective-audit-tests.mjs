// Automated tests for Round 1's corrective-audit migrations (Agenda CMO
// auto-publish worker): the auto_publish_mode CHECK, the attempt_count
// non-negative CHECK, and the composite (scheduled_post_id, tenant_id)
// FK. Same isolated-clone setup as round1-schema-constraint-tests.mjs --
// see that file's header for how to recreate n8n_round1_test. Run this
// AFTER applying all 7 of the 20260822_*.sql migrations in filename
// order (the 4 original Round 1 ones, then the 3 corrective-audit ones).
import pg from "pg";
const { Pool } = pg;

const db = new Pool({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT),
  database: "n8n_round1_test",
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  max: 5,
});

let pass = 0, fail = 0;
function assert(name, cond) {
  if (cond) { pass++; console.log(`PASS: ${name}`); }
  else { fail++; console.log(`FAIL: ${name}`); }
}
async function assertRejects(name, fn) {
  try {
    await fn();
    fail++; console.log(`FAIL: ${name} (expected rejection, got success)`);
  } catch (e) {
    pass++; console.log(`PASS: ${name} (rejected: ${e.code})`);
  }
}

async function main() {
  // --- Fixture: two DISTINCT tenants, needed specifically for the
  // cross-tenant test cases this round adds. ---
  const tenantA = await db.query(
    `INSERT INTO tenants (tenant_id, tenant_name) VALUES ('round1-corrective-a', 'Tenant A') RETURNING id;`,
  );
  const tenantAId = tenantA.rows[0].id;

  const tenantB = await db.query(
    `INSERT INTO tenants (tenant_id, tenant_name) VALUES ('round1-corrective-b', 'Tenant B') RETURNING id;`,
  );
  const tenantBId = tenantB.rows[0].id;

  const userA = await db.query(
    `INSERT INTO users (email, password_hash, role, tenant_id) VALUES ('round1-corrective-a@example.com', 'x', 'owner', $1) RETURNING id;`,
    [tenantAId],
  );
  const userAId = userA.rows[0].id;

  const accountA = await db.query(
    `INSERT INTO social_accounts (tenant_id, page_id, page_name, access_token_ciphertext, access_token_iv, connected_by)
     VALUES ($1, 'fixture-page-a', 'Fixture Page A', 'x', 'x', $2) RETURNING id;`,
    [tenantAId, userAId],
  );
  const accountAId = accountA.rows[0].id;

  const assetA = await db.query(
    `INSERT INTO studio_assets (tenant_id, type, file_url, source) VALUES ($1, 'image', '/media/a.png', 'upload') RETURNING id;`,
    [tenantAId],
  );
  const assetAId = assetA.rows[0].id;

  const scheduleA = await db.query(
    `INSERT INTO studio_scheduled_posts (tenant_id, social_account_id, studio_asset_id, scheduled_at)
     VALUES ($1, $2, $3, NOW() + interval '1 hour') RETURNING id;`,
    [tenantAId, accountAId, assetAId],
  );
  const scheduleAId = scheduleA.rows[0].id;

  // =========================================================
  // Fix 1: system_settings.auto_publish_mode DB-level CHECK
  // =========================================================
  const validModes = ["disabled", "dry_run", "live"];
  for (const mode of validModes) {
    await db.query(`UPDATE system_settings SET value = $1 WHERE key = 'auto_publish_mode';`, [mode]);
    const r = await db.query(`SELECT value FROM system_settings WHERE key = 'auto_publish_mode';`);
    assert(`auto_publish_mode accepts '${mode}'`, r.rows[0].value === mode);
  }
  // restore seeded default before continuing
  await db.query(`UPDATE system_settings SET value = 'disabled' WHERE key = 'auto_publish_mode';`);
  const seeded = await db.query(`SELECT value FROM system_settings WHERE key = 'auto_publish_mode';`);
  assert("seeded default is 'disabled'", seeded.rows[0].value === "disabled");

  await assertRejects("auto_publish_mode rejects an invalid value (UPDATE)", () =>
    db.query(`UPDATE system_settings SET value = 'not_a_real_mode' WHERE key = 'auto_publish_mode';`),
  );

  // key is the PRIMARY KEY, so a second INSERT for 'auto_publish_mode'
  // itself isn't a meaningful test (it would fail on the PK, not the
  // CHECK) -- the meaningful INSERT-path test is a DIFFERENT key
  // entirely, which the CHECK's `key <> 'auto_publish_mode' OR ...`
  // clause must leave completely unconstrained.
  const otherKeyRow = await db.query(
    `INSERT INTO system_settings (key, value) VALUES ('some_other_setting', 'literally anything goes here') RETURNING value;`,
  );
  assert("a different settings key is unconstrained by the auto_publish_mode CHECK", otherKeyRow.rows[0].value === "literally anything goes here");
  await db.query(`DELETE FROM system_settings WHERE key = 'some_other_setting';`);

  // =========================================================
  // Fix 2: studio_scheduled_posts.attempt_count >= 0
  // =========================================================
  const zeroRow = await db.query(
    `UPDATE studio_scheduled_posts SET attempt_count = 0 WHERE id = $1 RETURNING attempt_count;`,
    [scheduleAId],
  );
  assert("attempt_count accepts 0", zeroRow.rows[0].attempt_count === 0);

  const positiveRow = await db.query(
    `UPDATE studio_scheduled_posts SET attempt_count = 3 WHERE id = $1 RETURNING attempt_count;`,
    [scheduleAId],
  );
  assert("attempt_count accepts a positive value", positiveRow.rows[0].attempt_count === 3);

  await assertRejects("attempt_count rejects a negative value", () =>
    db.query(`UPDATE studio_scheduled_posts SET attempt_count = -1 WHERE id = $1;`, [scheduleAId]),
  );
  await assertRejects("attempt_count rejects a negative value on INSERT too", () =>
    db.query(
      `INSERT INTO studio_scheduled_posts (tenant_id, social_account_id, studio_asset_id, scheduled_at, attempt_count)
       VALUES ($1, $2, $3, NOW() + interval '1 hour', -5);`,
      [tenantAId, accountAId, assetAId],
    ),
  );
  await db.query(`UPDATE studio_scheduled_posts SET attempt_count = 0 WHERE id = $1;`, [scheduleAId]);

  // =========================================================
  // Fix 3: scheduled_post_events composite (scheduled_post_id, tenant_id) FK
  // =========================================================

  // Case 1: event + schedule same tenant -> passes
  const sameTenantEvent = await db.query(
    `INSERT INTO scheduled_post_events (scheduled_post_id, tenant_id, event_type) VALUES ($1, $2, 'claimed') RETURNING id;`,
    [scheduleAId, tenantAId],
  );
  assert("Case 1: event + schedule same tenant -> accepted", sameTenantEvent.rows.length === 1);

  // Case 2: real scheduled_post_id, but WRONG tenant_id (tenant B's id,
  // even though the schedule belongs to tenant A) -> must be rejected by
  // the database itself.
  await assertRejects(
    "Case 2: real scheduled_post_id but another tenant's tenant_id -> rejected by DB",
    () =>
      db.query(
        `INSERT INTO scheduled_post_events (scheduled_post_id, tenant_id, event_type) VALUES ($1, $2, 'claimed');`,
        [scheduleAId, tenantBId],
      ),
  );

  // Case 3: scheduled_post_id doesn't exist at all -> rejected
  await assertRejects("Case 3: nonexistent scheduled_post_id -> rejected", () =>
    db.query(
      `INSERT INTO scheduled_post_events (scheduled_post_id, tenant_id, event_type) VALUES (999999999, $1, 'claimed');`,
      [tenantAId],
    ),
  );

  // Case 4: deleting the schedule cascades to delete its events
  const scheduleForDelete = await db.query(
    `INSERT INTO studio_scheduled_posts (tenant_id, social_account_id, studio_asset_id, scheduled_at)
     VALUES ($1, $2, $3, NOW() + interval '1 hour') RETURNING id;`,
    [tenantAId, accountAId, assetAId],
  );
  const scheduleForDeleteId = scheduleForDelete.rows[0].id;
  await db.query(
    `INSERT INTO scheduled_post_events (scheduled_post_id, tenant_id, event_type) VALUES ($1, $2, 'claimed');`,
    [scheduleForDeleteId, tenantAId],
  );
  const beforeDelete = await db.query(`SELECT COUNT(*)::int AS c FROM scheduled_post_events WHERE scheduled_post_id = $1;`, [scheduleForDeleteId]);
  assert("Case 4 setup: event exists before schedule delete", beforeDelete.rows[0].c === 1);
  await db.query(`DELETE FROM studio_scheduled_posts WHERE id = $1;`, [scheduleForDeleteId]);
  const afterDelete = await db.query(`SELECT COUNT(*)::int AS c FROM scheduled_post_events WHERE scheduled_post_id = $1;`, [scheduleForDeleteId]);
  assert("Case 4: deleting the schedule cascades to delete its event(s)", afterDelete.rows[0].c === 0);

  // Case 5: deleting a tenant leaves no orphaned events for that tenant
  // (via the tenants -> studio_scheduled_posts -> scheduled_post_events
  // cascade chain, and/or the direct tenants -> scheduled_post_events FK).
  const tenantC = await db.query(
    `INSERT INTO tenants (tenant_id, tenant_name) VALUES ('round1-corrective-c', 'Tenant C (to be deleted)') RETURNING id;`,
  );
  const tenantCId = tenantC.rows[0].id;
  const userC = await db.query(
    `INSERT INTO users (email, password_hash, role, tenant_id) VALUES ('round1-corrective-c@example.com', 'x', 'owner', $1) RETURNING id;`,
    [tenantCId],
  );
  const accountC = await db.query(
    `INSERT INTO social_accounts (tenant_id, page_id, page_name, access_token_ciphertext, access_token_iv, connected_by)
     VALUES ($1, 'fixture-page-c', 'Fixture Page C', 'x', 'x', $2) RETURNING id;`,
    [tenantCId, userC.rows[0].id],
  );
  const assetC = await db.query(
    `INSERT INTO studio_assets (tenant_id, type, file_url, source) VALUES ($1, 'image', '/media/c.png', 'upload') RETURNING id;`,
    [tenantCId],
  );
  const scheduleC = await db.query(
    `INSERT INTO studio_scheduled_posts (tenant_id, social_account_id, studio_asset_id, scheduled_at)
     VALUES ($1, $2, $3, NOW() + interval '1 hour') RETURNING id;`,
    [tenantCId, accountC.rows[0].id, assetC.rows[0].id],
  );
  await db.query(
    `INSERT INTO scheduled_post_events (scheduled_post_id, tenant_id, event_type) VALUES ($1, $2, 'claimed');`,
    [scheduleC.rows[0].id, tenantCId],
  );
  // Neither users.tenant_id nor social_accounts.connected_by has ON
  // DELETE CASCADE (both pre-existing, unrelated to this round's
  // migrations -- confirmed via pg_get_constraintdef) -- a full tenant
  // teardown has to respect that ordering: the social_accounts row
  // (whose deletion cascades to studio_scheduled_posts, which in turn
  // cascades to scheduled_post_events via this round's own composite FK)
  // must go before the user that connected it, which must go before the
  // tenant itself.
  await db.query(`DELETE FROM social_accounts WHERE id = $1;`, [accountC.rows[0].id]);
  await db.query(`DELETE FROM users WHERE id = $1;`, [userC.rows[0].id]);
  await db.query(`DELETE FROM tenants WHERE id = $1;`, [tenantCId]);
  const orphanCheck = await db.query(`SELECT COUNT(*)::int AS c FROM scheduled_post_events WHERE tenant_id = $1;`, [tenantCId]);
  assert("Case 5: deleting a tenant leaves zero orphaned events for it", orphanCheck.rows[0].c === 0);
  const orphanScheduleCheck = await db.query(`SELECT COUNT(*)::int AS c FROM studio_scheduled_posts WHERE tenant_id = $1;`, [tenantCId]);
  assert("Case 5: deleting a tenant leaves zero orphaned schedules for it", orphanScheduleCheck.rows[0].c === 0);

  // Confirm the redundant single-column scheduled_post_id FK is really
  // gone, and the composite one is what's actually enforcing this now.
  const constraintCheck = await db.query(
    `SELECT conname FROM pg_constraint WHERE conrelid = 'scheduled_post_events'::regclass AND contype = 'f' ORDER BY conname;`,
  );
  const fkNames = constraintCheck.rows.map((r) => r.conname);
  assert(
    "old single-column scheduled_post_id FK is gone",
    !fkNames.includes("scheduled_post_events_scheduled_post_id_fkey"),
  );
  assert(
    "composite (scheduled_post_id, tenant_id) FK is present",
    fkNames.includes("scheduled_post_events_scheduled_post_tenant_fkey"),
  );
  assert(
    "direct tenant_id -> tenants FK is still present (kept deliberately)",
    fkNames.includes("scheduled_post_events_tenant_id_fkey"),
  );

  console.log(`\n${pass} passed, ${fail} failed`);
  await db.end();
  process.exit(fail === 0 ? 0 : 1);
}

main().catch(async (e) => {
  console.error("FATAL:", e);
  await db.end();
  process.exit(1);
});
