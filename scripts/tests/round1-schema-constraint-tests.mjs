// Automated tests for Round 1's new schema constraints/enums (Agenda CMO
// auto-publish worker), per the Owner's requirement: every new schema
// constraint and enum/status must have automated tests. No test
// framework (jest/vitest/etc.) exists in this repo -- proposing one
// wasn't authorized this round, so this is a standalone script, same
// pattern already used and accepted for this session's other DB-level
// verification (e.g. the post_groups transaction-boundary tests).
//
// Requires an ISOLATED, schema-only clone of the real database -- never
// run this against the real "n8n" database. To recreate the clone this
// was validated against (2026-08-22):
//
//   docker exec n8n-postgres psql -U n8n -d postgres -c \
//     "CREATE DATABASE n8n_round1_test TEMPLATE template0 ENCODING 'UTF8' LC_COLLATE 'en_US.utf8' LC_CTYPE 'en_US.utf8';"
//   docker exec n8n-postgres sh -c "pg_dump -U n8n -d n8n --schema-only" > /tmp/n8n-schema-only.sql
//   docker cp /tmp/n8n-schema-only.sql n8n-postgres:/tmp/n8n-schema-only.sql
//   docker exec n8n-postgres psql -U n8n -d n8n_round1_test -f /tmp/n8n-schema-only.sql
//
// Then apply every database/migrations/20260822_*.sql file (in filename
// order) against n8n_round1_test, then run this script from inside the
// app container (needs the `pg` package, already a real dependency):
//
//   docker exec goblin-web-admin sh -c \
//     "cp <this file> /app/round1-schema-constraint-tests.mjs && cd /app && node round1-schema-constraint-tests.mjs"
//
// Drop the test database when done: DROP DATABASE n8n_round1_test;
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
  // --- Fixture setup (minimal rows to satisfy NOT NULL FKs) ---
  const tenant = await db.query(
    `INSERT INTO tenants (tenant_id, tenant_name) VALUES ('round1-test', 'Round 1 Test') RETURNING id;`,
  );
  const tenantId = tenant.rows[0].id;

  const user = await db.query(
    `INSERT INTO users (email, password_hash, role, tenant_id) VALUES ('round1-test@example.com', 'x', 'owner', $1) RETURNING id;`,
    [tenantId],
  );
  const userId = user.rows[0].id;

  const account = await db.query(
    `INSERT INTO social_accounts (tenant_id, page_id, page_name, access_token_ciphertext, access_token_iv, connected_by)
     VALUES ($1, 'fixture-page', 'Fixture Page', 'x', 'x', $2) RETURNING id;`,
    [tenantId, userId],
  );
  const accountId = account.rows[0].id;

  const asset = await db.query(
    `INSERT INTO studio_assets (tenant_id, type, file_url, source) VALUES ($1, 'image', '/media/x.png', 'upload') RETURNING id;`,
    [tenantId],
  );
  const assetId = asset.rows[0].id;

  // === studio_scheduled_posts.status ===
  const validScheduleStatuses = ['scheduled','claimed','publishing','published','partially_failed','failed','cancelled','blocked'];

  // Default value: omit status entirely, expect 'scheduled'.
  const defaultRow = await db.query(
    `INSERT INTO studio_scheduled_posts (tenant_id, social_account_id, studio_asset_id, scheduled_at)
     VALUES ($1, $2, $3, NOW() + interval '1 hour') RETURNING status;`,
    [tenantId, accountId, assetId],
  );
  assert("studio_scheduled_posts.status defaults to 'scheduled'", defaultRow.rows[0].status === 'scheduled');

  for (const status of validScheduleStatuses) {
    const r = await db.query(
      `INSERT INTO studio_scheduled_posts (tenant_id, social_account_id, studio_asset_id, scheduled_at, status)
       VALUES ($1, $2, $3, NOW() + interval '1 hour', $4) RETURNING status;`,
      [tenantId, accountId, assetId, status],
    );
    assert(`studio_scheduled_posts.status accepts '${status}'`, r.rows[0].status === status);
  }

  await assertRejects("studio_scheduled_posts.status rejects an invalid value", () =>
    db.query(
      `INSERT INTO studio_scheduled_posts (tenant_id, social_account_id, studio_asset_id, scheduled_at, status)
       VALUES ($1, $2, $3, NOW() + interval '1 hour', 'not_a_real_status') RETURNING id;`,
      [tenantId, accountId, assetId],
    ),
  );

  // legacy_reconfirmed_at / post_group_id nullable, no default -- confirm NULL is fine
  const nullableCheck = await db.query(
    `INSERT INTO studio_scheduled_posts (tenant_id, social_account_id, studio_asset_id, scheduled_at)
     VALUES ($1, $2, $3, NOW() + interval '1 hour') RETURNING post_group_id, legacy_reconfirmed_at, claimed_at, attempt_count;`,
    [tenantId, accountId, assetId],
  );
  assert("post_group_id nullable, defaults NULL", nullableCheck.rows[0].post_group_id === null);
  assert("legacy_reconfirmed_at nullable, defaults NULL", nullableCheck.rows[0].legacy_reconfirmed_at === null);
  assert("claimed_at nullable, defaults NULL", nullableCheck.rows[0].claimed_at === null);
  assert("attempt_count defaults to 0", nullableCheck.rows[0].attempt_count === 0);

  // Index existence
  const idx = await db.query(
    `SELECT indexname FROM pg_indexes WHERE tablename = 'studio_scheduled_posts' AND indexname = 'studio_scheduled_posts_status_scheduled_at_idx';`,
  );
  assert("studio_scheduled_posts_status_scheduled_at_idx exists", idx.rows.length === 1);

  // post_group_id FK ON DELETE SET NULL -- verify it references post_groups correctly
  const fkCheck = await db.query(
    `SELECT confdeltype FROM pg_constraint WHERE conname = 'studio_scheduled_posts_post_group_id_fkey';`,
  );
  assert("post_group_id FK is ON DELETE SET NULL", fkCheck.rows[0]?.confdeltype === 'n');

  // === scheduled_post_events.event_type ===
  const scheduledPostForEvents = await db.query(
    `INSERT INTO studio_scheduled_posts (tenant_id, social_account_id, studio_asset_id, scheduled_at)
     VALUES ($1, $2, $3, NOW() + interval '1 hour') RETURNING id;`,
    [tenantId, accountId, assetId],
  );
  const scheduledPostId = scheduledPostForEvents.rows[0].id;

  const validEventTypes = [
    'claimed','blocked','publish_attempt','job_posted','job_needs_review',
    'job_failed','retried_auto','retried_manual','cancelled','manual_action',
  ];

  for (const eventType of validEventTypes) {
    const r = await db.query(
      `INSERT INTO scheduled_post_events (scheduled_post_id, tenant_id, event_type) VALUES ($1, $2, $3) RETURNING event_type;`,
      [scheduledPostId, tenantId, eventType],
    );
    assert(`scheduled_post_events.event_type accepts '${eventType}'`, r.rows[0].event_type === eventType);
  }

  await assertRejects("scheduled_post_events.event_type rejects an invalid value", () =>
    db.query(
      `INSERT INTO scheduled_post_events (scheduled_post_id, tenant_id, event_type) VALUES ($1, $2, 'not_a_real_event') RETURNING id;`,
      [scheduledPostId, tenantId],
    ),
  );

  await assertRejects("scheduled_post_events rejects an invalid scheduled_post_id (FK)", () =>
    db.query(
      `INSERT INTO scheduled_post_events (scheduled_post_id, tenant_id, event_type) VALUES (999999999, $1, 'claimed') RETURNING id;`,
      [tenantId],
    ),
  );

  // Cascade delete: deleting the schedule row should delete its events
  const beforeCount = await db.query(`SELECT COUNT(*)::int AS c FROM scheduled_post_events WHERE scheduled_post_id = $1;`, [scheduledPostId]);
  assert("events exist before delete", beforeCount.rows[0].c > 0);
  await db.query(`DELETE FROM studio_scheduled_posts WHERE id = $1;`, [scheduledPostId]);
  const afterCount = await db.query(`SELECT COUNT(*)::int AS c FROM scheduled_post_events WHERE scheduled_post_id = $1;`, [scheduledPostId]);
  assert("scheduled_post_events cascade-deletes with its parent schedule", afterCount.rows[0].c === 0);

  // === system_settings ===
  const settings = await db.query(`SELECT key, value FROM system_settings WHERE key = 'auto_publish_mode';`);
  assert("system_settings seeds exactly one auto_publish_mode row", settings.rows.length === 1);
  assert("auto_publish_mode defaults to 'disabled'", settings.rows[0]?.value === 'disabled');

  const settingsCount = await db.query(`SELECT COUNT(*)::int AS c FROM system_settings;`);
  assert("system_settings has exactly one row total (scoped narrowly, per design)", settingsCount.rows[0].c === 1);

  // Re-running the seed INSERT (ON CONFLICT DO NOTHING) must not duplicate or overwrite
  await db.query(`INSERT INTO system_settings (key, value) VALUES ('auto_publish_mode', 'disabled') ON CONFLICT (key) DO NOTHING;`);
  const settingsAfterReseed = await db.query(`SELECT COUNT(*)::int AS c FROM system_settings WHERE key = 'auto_publish_mode';`);
  assert("re-running the seed insert does not duplicate the row", settingsAfterReseed.rows[0].c === 1);

  // === publishing_jobs.status widened for needs_review ===
  const jobGroup = await db.query(
    `INSERT INTO post_groups (tenant_id, caption, media_url, media_type, created_by)
     VALUES ($1, 'test', '/media/x.png', 'image', $2) RETURNING id;`,
    [tenantId, userId],
  );
  const groupId = jobGroup.rows[0].id;

  const validJobStatuses = ['pending', 'retrying', 'posted', 'failed', 'needs_review'];
  for (const status of validJobStatuses) {
    const r = await db.query(
      `INSERT INTO publishing_jobs (tenant_id, social_account_id, post_group_id, media_type, status, created_by)
       VALUES ($1, $2, $3, 'image', $4, $5) RETURNING status;`,
      [tenantId, accountId, groupId, status, userId],
    );
    assert(`publishing_jobs.status accepts '${status}'`, r.rows[0].status === status);
  }

  await assertRejects("publishing_jobs.status still rejects an invalid value", () =>
    db.query(
      `INSERT INTO publishing_jobs (tenant_id, social_account_id, post_group_id, media_type, status, created_by)
       VALUES ($1, $2, $3, 'image', 'not_a_real_status', $4) RETURNING id;`,
      [tenantId, accountId, groupId, userId],
    ),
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
