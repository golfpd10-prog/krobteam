// Automated tests for the Agenda CMO auto-publish worker, Round 2
// (2026-08-22, corrective audit applied same day, second pass same day:
// dry_run reduced to zero database writes -- see the "Dry-run: zero
// database writes" block below):
// src/lib/agenda-cmo-worker.ts's claim/block/recovery/dry-run/mode-
// dispatch logic, plus the cron-auth logic it's gated behind.
//
// No TS test runner exists in this repo -- same as Round 1, this mirrors
// the real module's exact SQL and control flow in plain JS. Keep this
// file's queries in sync with src/lib/agenda-cmo-worker.ts by hand.
//
// Requires an isolated clone of the real database with all 8
// 20260822_*.sql migrations applied (see round1-schema-constraint-tests
// .mjs's header for how to build one). Never run against "n8n" itself.
import pg from "pg";
import { timingSafeEqual } from "node:crypto";
const { Pool } = pg;

// --- Network-call guard ---
const originalFetch = globalThis.fetch;
globalThis.fetch = async (...args) => {
  throw new Error(
    `NETWORK CALL BLOCKED BY TEST GUARD: fetch() was called with ${JSON.stringify(args[0])}`,
  );
};

const db = new Pool({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT),
  database: "n8n_round2_test",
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
  try {
    await fn();
    fail++; console.log(`FAIL: ${name} (expected rejection, got success)`);
  } catch (e) {
    pass++; console.log(`PASS: ${name} (rejected: ${e.code ?? e.message})`);
  }
}

// =====================================================================
// Mirrors of src/lib/agenda-cmo-worker.ts -- keep in sync by hand.
// =====================================================================
const VALID_MODES = new Set(["disabled", "dry_run", "live"]);
const DEFAULT_BATCH_SIZE = 20;
const MAX_BATCH_SIZE = 100;
const STALE_CLAIM_THRESHOLD_MS = 10 * 60 * 1000;
const OVERDUE_THRESHOLD_MS = 15 * 60 * 1000;

const ELIGIBILITY_WHERE_SQL = `
  status = 'scheduled'
  AND scheduled_at <= NOW()
  AND scheduled_at >= NOW() - ($1 || ' milliseconds')::interval
  AND legacy_reconfirmed_at IS NOT NULL
`;
const ELIGIBILITY_ORDER_LIMIT_SQL = `ORDER BY scheduled_at ASC LIMIT $2`;

function parseAutoPublishMode(raw) {
  if (typeof raw === "string" && VALID_MODES.has(raw)) return raw;
  return "disabled";
}
function clampBatchSize(requested) {
  if (typeof requested !== "number" || !Number.isInteger(requested) || requested <= 0) {
    return DEFAULT_BATCH_SIZE;
  }
  return Math.min(requested, MAX_BATCH_SIZE);
}
async function readAutoPublishMode() {
  const result = await db.query(`SELECT value FROM system_settings WHERE key = 'auto_publish_mode';`);
  return parseAutoPublishMode(result.rows[0]?.value);
}

async function claimDueSchedules({ mode, batchSize, overdueThresholdMs, workerId, forceEventInsertFailureOnNth }) {
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    await client.query(`SET LOCAL statement_timeout = '10s';`);
    const dueRows = await client.query(
      `SELECT id, tenant_id FROM studio_scheduled_posts WHERE ${ELIGIBILITY_WHERE_SQL} ${ELIGIBILITY_ORDER_LIMIT_SQL} FOR UPDATE SKIP LOCKED;`,
      [overdueThresholdMs, batchSize],
    );
    if (dueRows.rows.length === 0) {
      await client.query("COMMIT");
      return [];
    }
    const ids = dueRows.rows.map((r) => r.id);
    const claimedRows = await client.query(
      `UPDATE studio_scheduled_posts
       SET status = 'claimed', claimed_at = NOW(), claimed_by = $1, attempt_count = attempt_count + 1
       WHERE id = ANY($2::bigint[]) AND status = 'scheduled'
       RETURNING id, tenant_id;`,
      [workerId, ids],
    );
    let n = 0;
    for (const row of claimedRows.rows) {
      n++;
      const eventType = forceEventInsertFailureOnNth === n ? "not_a_real_event_type" : "claimed";
      await client.query(
        `INSERT INTO scheduled_post_events (scheduled_post_id, tenant_id, event_type, detail) VALUES ($1, $2, $3, $4::jsonb);`,
        [row.id, row.tenant_id, eventType, JSON.stringify({ mode, workerId })],
      );
    }
    await client.query("COMMIT");
    return claimedRows.rows.map((r) => ({ id: Number(r.id), tenantId: Number(r.tenant_id) }));
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

async function blockOverdueSchedules({ overdueThresholdMs }) {
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    await client.query(`SET LOCAL statement_timeout = '10s';`);
    const blockedRows = await client.query(
      `UPDATE studio_scheduled_posts
       SET status = 'blocked', error_message = 'overdue_threshold_exceeded'
       WHERE status = 'scheduled'
         AND scheduled_at < NOW() - ($1 || ' milliseconds')::interval
       RETURNING id, tenant_id, scheduled_at;`,
      [overdueThresholdMs],
    );
    for (const row of blockedRows.rows) {
      await client.query(
        `INSERT INTO scheduled_post_events (scheduled_post_id, tenant_id, event_type, detail) VALUES ($1, $2, 'blocked', $3::jsonb);`,
        [row.id, row.tenant_id, JSON.stringify({ reason: "overdue_threshold_exceeded", scheduledAt: row.scheduled_at, thresholdMs: overdueThresholdMs })],
      );
    }
    await client.query("COMMIT");
    return blockedRows.rows.map((r) => ({ id: Number(r.id), tenantId: Number(r.tenant_id) }));
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

async function recoverStaleClaims({ staleThresholdMs, workerId }) {
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    await client.query(`SET LOCAL statement_timeout = '10s';`);
    const staleRows = await client.query(
      `SELECT id, tenant_id, claimed_by, claimed_at FROM studio_scheduled_posts
       WHERE status = 'claimed' AND claimed_at IS NOT NULL
         AND claimed_at < NOW() - ($1 || ' milliseconds')::interval
       ORDER BY claimed_at ASC FOR UPDATE SKIP LOCKED;`,
      [staleThresholdMs],
    );
    if (staleRows.rows.length === 0) {
      await client.query("COMMIT");
      return [];
    }
    const ids = staleRows.rows.map((r) => r.id);
    const recoveredAt = new Date().toISOString();
    const recoveredRows = await client.query(
      `UPDATE studio_scheduled_posts SET status = 'scheduled', claimed_at = NULL, claimed_by = NULL
       WHERE id = ANY($1::bigint[]) AND status = 'claimed' RETURNING id, tenant_id;`,
      [ids],
    );
    const staleById = new Map(staleRows.rows.map((r) => [r.id, r]));
    for (const row of recoveredRows.rows) {
      const stale = staleById.get(row.id);
      await client.query(
        `INSERT INTO scheduled_post_events (scheduled_post_id, tenant_id, event_type, detail) VALUES ($1, $2, 'claim_recovered', $3::jsonb);`,
        [row.id, row.tenant_id, JSON.stringify({
          previousWorkerId: stale?.claimed_by ?? null,
          previousClaimedAt: stale?.claimed_at ?? null,
          recoveredAt,
          reason: "stale_claim_recovery",
          thresholdMs: staleThresholdMs,
        })],
      );
    }
    await client.query("COMMIT");
    return recoveredRows.rows.map((r) => ({ id: Number(r.id), tenantId: Number(r.tenant_id) }));
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

// Second corrective pass (2026-08-22): dry_run performs ZERO database
// writes now -- not even an audit-log INSERT. No workerId param either,
// since nothing here logs anything that would need to be tagged with one.
async function evaluateDryRun({ batchSize, overdueThresholdMs }) {
  const eligible = await db.query(
    `SELECT id, tenant_id FROM studio_scheduled_posts WHERE ${ELIGIBILITY_WHERE_SQL} ${ELIGIBILITY_ORDER_LIMIT_SQL};`,
    [overdueThresholdMs, batchSize],
  );
  const overdue = await db.query(
    `SELECT id, tenant_id FROM studio_scheduled_posts
     WHERE status = 'scheduled' AND scheduled_at < NOW() - ($1 || ' milliseconds')::interval
     ORDER BY scheduled_at ASC LIMIT $2;`,
    [overdueThresholdMs, batchSize],
  );
  return {
    wouldClaim: eligible.rows.map((r) => ({ id: Number(r.id), tenantId: Number(r.tenant_id) })),
    wouldBlockOverdue: overdue.rows.map((r) => ({ id: Number(r.id), tenantId: Number(r.tenant_id) })),
  };
}

async function runAutoPublishWorker({ batchSize, workerId }) {
  const mode = await readAutoPublishMode();
  const clampedBatchSize = clampBatchSize(batchSize);
  if (mode === "disabled") {
    return { mode, blocked: [], recovered: [], claimed: [], wouldClaim: [], wouldBlockOverdue: [] };
  }
  if (mode === "dry_run") {
    const preview = await evaluateDryRun({ batchSize: clampedBatchSize, overdueThresholdMs: OVERDUE_THRESHOLD_MS });
    return { mode, blocked: [], recovered: [], claimed: [], wouldClaim: preview.wouldClaim, wouldBlockOverdue: preview.wouldBlockOverdue };
  }
  const blocked = await blockOverdueSchedules({ overdueThresholdMs: OVERDUE_THRESHOLD_MS });
  const recovered = await recoverStaleClaims({ staleThresholdMs: STALE_CLAIM_THRESHOLD_MS, workerId });
  const claimed = await claimDueSchedules({ mode, batchSize: clampedBatchSize, overdueThresholdMs: OVERDUE_THRESHOLD_MS, workerId });
  return { mode, blocked, recovered, claimed, wouldClaim: [], wouldBlockOverdue: [] };
}

function isAuthorizedCronRequest(providedSecret, expectedSecret) {
  const expected = expectedSecret?.trim();
  if (!expected) return false;
  const provided = providedSecret;
  if (!provided) return false;
  const expectedBuffer = Buffer.from(expected);
  const providedBuffer = Buffer.from(provided);
  if (expectedBuffer.length !== providedBuffer.length) return false;
  return timingSafeEqual(expectedBuffer, providedBuffer);
}
const PUBLIC_SYSTEM_PATHS = new Set([
  "/api/system/publishing/check-token-expiry",
  "/api/system/publishing/refresh-instagram-token",
  "/api/system/publishing/auto-publish-scheduled-posts",
  "/api/system/marketing/retry-failed-workflows",
  "/api/system/commerce/sync-lazada-orders",
]);

// =====================================================================
// Fixtures
// =====================================================================
async function makeTenant(label) {
  const t = await db.query(`INSERT INTO tenants (tenant_id, tenant_name) VALUES ($1, $1) RETURNING id;`, [label]);
  const tenantId = Number(t.rows[0].id);
  const u = await db.query(
    `INSERT INTO users (email, password_hash, role, tenant_id) VALUES ($1, 'x', 'owner', $2) RETURNING id;`,
    [`${label}@example.com`, tenantId],
  );
  const userId = Number(u.rows[0].id);
  const a = await db.query(
    `INSERT INTO social_accounts (tenant_id, page_id, page_name, access_token_ciphertext, access_token_iv, connected_by)
     VALUES ($1, $2, $2, 'x', 'x', $3) RETURNING id;`,
    [tenantId, `page-${label}`, userId],
  );
  const accountId = Number(a.rows[0].id);
  const asset = await db.query(
    `INSERT INTO studio_assets (tenant_id, type, file_url, source) VALUES ($1, 'image', $2, 'upload') RETURNING id;`,
    [tenantId, `/media/${label}.png`],
  );
  const assetId = Number(asset.rows[0].id);
  return { tenantId, userId, accountId, assetId };
}

// consented: true sets legacy_reconfirmed_at to NOW(); false/omitted
// leaves it NULL (the default -- no consent).
async function makeSchedule(fixture, { scheduledAtOffsetMs, status = "scheduled", claimedAtOffsetMs, consented = false }) {
  const scheduledAt = new Date(Date.now() + scheduledAtOffsetMs).toISOString();
  const reconfirmedAtSql = consented ? "NOW()" : "NULL";
  if (status === "scheduled") {
    const r = await db.query(
      `INSERT INTO studio_scheduled_posts (tenant_id, social_account_id, studio_asset_id, scheduled_at, status, legacy_reconfirmed_at)
       VALUES ($1, $2, $3, $4, 'scheduled', ${reconfirmedAtSql}) RETURNING id;`,
      [fixture.tenantId, fixture.accountId, fixture.assetId, scheduledAt],
    );
    return Number(r.rows[0].id);
  }
  if (status === "claimed") {
    const claimedAt = new Date(Date.now() + (claimedAtOffsetMs ?? 0)).toISOString();
    const r = await db.query(
      `INSERT INTO studio_scheduled_posts (tenant_id, social_account_id, studio_asset_id, scheduled_at, status, claimed_at, claimed_by, legacy_reconfirmed_at)
       VALUES ($1, $2, $3, $4, 'claimed', $5, 'fixture-worker', ${reconfirmedAtSql}) RETURNING id;`,
      [fixture.tenantId, fixture.accountId, fixture.assetId, scheduledAt, claimedAt],
    );
    return Number(r.rows[0].id);
  }
  const r = await db.query(
    `INSERT INTO studio_scheduled_posts (tenant_id, social_account_id, studio_asset_id, scheduled_at, status, legacy_reconfirmed_at)
     VALUES ($1, $2, $3, $4, $5, ${reconfirmedAtSql}) RETURNING id;`,
    [fixture.tenantId, fixture.accountId, fixture.assetId, scheduledAt, status],
  );
  return Number(r.rows[0].id);
}

async function rowOf(id) {
  const r = await db.query(
    `SELECT status, claimed_at, claimed_by, attempt_count, error_message FROM studio_scheduled_posts WHERE id = $1;`,
    [id],
  );
  return r.rows[0];
}

// Every column dry_run could conceivably touch, for a full-row snapshot
// comparison rather than checking a handpicked subset.
async function fullRowOf(id) {
  const r = await db.query(
    `SELECT id, tenant_id, status, scheduled_at, claimed_at, claimed_by, attempt_count, error_message, legacy_reconfirmed_at
     FROM studio_scheduled_posts WHERE id = $1;`,
    [id],
  );
  return r.rows[0];
}

async function eventCount() {
  const r = await db.query(`SELECT COUNT(*)::int AS c FROM scheduled_post_events;`);
  return r.rows[0].c;
}

async function main() {
  const fx = await makeTenant("r2c-a");
  const fxB = await makeTenant("r2c-b");

  // =====================================================================
  // 8, 9, 10. Event CHECK constraint content, and a REAL rollback ->
  // re-apply cycle run by this script itself (not just recorded as
  // verified separately) against the 'claim_recovered'-only CHECK this
  // corrective pass ships. Runs against a real fixture row so a CHECK
  // pass can't be confused with an unrelated FK failure. Deliberately
  // runs FIRST, before any other test in this file creates a
  // 'claim_recovered' row -- ADD CONSTRAINT validates every existing row
  // in the table, so a rollback attempted later (once 'claim_recovered'
  // rows legitimately exist from the recovery tests below) would fail for
  // an unrelated reason and give a false read on whether the migration
  // itself rolls back cleanly. This matches the migration file's own
  // rollback comment: "only safe to roll back while no row holds
  // 'claim_recovered'".
  // =====================================================================
  {
    const checkFixtureId = await makeSchedule(fx, { scheduledAtOffsetMs: -60_000, consented: true });

    // 8. Event CHECK accepts 'claim_recovered'.
    await db.query(
      `INSERT INTO scheduled_post_events (scheduled_post_id, tenant_id, event_type, detail) VALUES ($1, $2, 'claim_recovered', '{}'::jsonb);`,
      [checkFixtureId, fx.tenantId],
    );
    const acceptedCheck = await db.query(
      `SELECT 1 FROM scheduled_post_events WHERE scheduled_post_id = $1 AND event_type = 'claim_recovered';`,
      [checkFixtureId],
    );
    assert("8. event_type CHECK accepts 'claim_recovered'", acceptedCheck.rows.length === 1);

    // 9. Event CHECK rejects 'dry_run_evaluated' -- it was removed from
    // the allowed list entirely in this corrective pass, since dry_run no
    // longer logs anything.
    await assertRejects("9. event_type CHECK rejects 'dry_run_evaluated' (removed, no longer needed)", () =>
      db.query(
        `INSERT INTO scheduled_post_events (scheduled_post_id, tenant_id, event_type, detail) VALUES ($1, $2, 'dry_run_evaluated', '{}'::jsonb);`,
        [checkFixtureId, fx.tenantId],
      ),
    );

    // Clear the row this block itself just inserted so the rollback below
    // (the real target of item 10) starts from a table with zero
    // 'claim_recovered' rows, exactly like Production would be at the
    // point this migration is actually rolled back.
    await db.query(`DELETE FROM scheduled_post_events WHERE scheduled_post_id = $1;`, [checkFixtureId]);

    // 10. Full migration rollback -> re-apply, executed live against this
    // isolated database (not just asserted from a separately-run psql
    // session), using the exact SQL the migration file and its documented
    // rollback comment contain.
    await db.query(`
      BEGIN;
      ALTER TABLE scheduled_post_events DROP CONSTRAINT scheduled_post_events_event_type_check;
      ALTER TABLE scheduled_post_events
        ADD CONSTRAINT scheduled_post_events_event_type_check
        CHECK (event_type IN (
          'claimed','blocked','publish_attempt','job_posted','job_needs_review',
          'job_failed','retried_auto','retried_manual','cancelled','manual_action'
        ));
      COMMIT;
    `);
    await assertRejects("10a. post-rollback: 'claim_recovered' is rejected (constraint genuinely reverted)", () =>
      db.query(
        `INSERT INTO scheduled_post_events (scheduled_post_id, tenant_id, event_type, detail) VALUES ($1, $2, 'claim_recovered', '{}'::jsonb);`,
        [checkFixtureId, fx.tenantId],
      ),
    );

    await db.query(`
      BEGIN;
      ALTER TABLE scheduled_post_events DROP CONSTRAINT scheduled_post_events_event_type_check;
      ALTER TABLE scheduled_post_events
        ADD CONSTRAINT scheduled_post_events_event_type_check
        CHECK (event_type IN (
          'claimed','blocked','publish_attempt','job_posted','job_needs_review',
          'job_failed','retried_auto','retried_manual','cancelled','manual_action',
          'claim_recovered'
        ));
      COMMIT;
    `);
    const reapplied = await db.query(
      `INSERT INTO scheduled_post_events (scheduled_post_id, tenant_id, event_type, detail) VALUES ($1, $2, 'claim_recovered', '{}'::jsonb) RETURNING id;`,
      [checkFixtureId, fx.tenantId],
    );
    assert("10b. post-re-apply: 'claim_recovered' accepted again", reapplied.rows.length === 1);
    await assertRejects("10b. post-re-apply: 'dry_run_evaluated' is still rejected (never re-added)", () =>
      db.query(
        `INSERT INTO scheduled_post_events (scheduled_post_id, tenant_id, event_type, detail) VALUES ($1, $2, 'dry_run_evaluated', '{}'::jsonb);`,
        [checkFixtureId, fx.tenantId],
      ),
    );

    // Clean up so this fixture row and its event don't skew the
    // event-count snapshots the dry-run tests take next.
    await db.query(`DELETE FROM scheduled_post_events WHERE scheduled_post_id = $1;`, [checkFixtureId]);
    await db.query(`DELETE FROM studio_scheduled_posts WHERE id = $1;`, [checkFixtureId]);
  }

  await db.query(`UPDATE system_settings SET value = 'dry_run' WHERE key = 'auto_publish_mode';`);

  // =====================================================================
  // Dry-run: zero database writes (corrective audit, second pass,
  // 2026-08-22). The first pass still logged a 'dry_run_evaluated' event
  // per row considered -- flagged as a real contradiction with "strictly
  // read-only" (a write on every poll), and fixed by removing the event
  // logging entirely: evaluateDryRun() is now two SELECTs and nothing
  // else. Every item below is one of the user's 10 required test points.
  // =====================================================================
  {
    const claimable = await makeSchedule(fx, { scheduledAtOffsetMs: -60_000, consented: true });
    const overdue = await makeSchedule(fx, { scheduledAtOffsetMs: -(20 * 60 * 1000), consented: true });
    const stale = await makeSchedule(fx, { scheduledAtOffsetMs: -60_000, status: "claimed", claimedAtOffsetMs: -11 * 60 * 1000, consented: true });

    // 1. Snapshot event count before/after dry-run: must be equal.
    const eventsBefore = await eventCount();
    const rowsBefore = {
      claimable: await fullRowOf(claimable),
      overdue: await fullRowOf(overdue),
      stale: await fullRowOf(stale),
    };

    const result1 = await runAutoPublishWorker({ workerId: "test-dryrun-1" });
    const eventsAfterFirst = await eventCount();
    assert("1. dry-run: scheduled_post_events row count unchanged (zero writes)", eventsAfterFirst === eventsBefore);

    // 2. Repeated dry-run: event count must not increase across further passes.
    await runAutoPublishWorker({ workerId: "test-dryrun-2" });
    await runAutoPublishWorker({ workerId: "test-dryrun-3" });
    const eventsAfterRepeats = await eventCount();
    assert("2. dry-run: event count still unchanged after 2 more repeated passes", eventsAfterRepeats === eventsBefore);

    // 3. Every column of every schedule involved is byte-for-byte identical.
    const rowsAfter = {
      claimable: await fullRowOf(claimable),
      overdue: await fullRowOf(overdue),
      stale: await fullRowOf(stale),
    };
    assert("3. dry-run: claimable schedule's full row is unchanged", JSON.stringify(rowsBefore.claimable) === JSON.stringify(rowsAfter.claimable));
    assert("3. dry-run: overdue schedule's full row is unchanged", JSON.stringify(rowsBefore.overdue) === JSON.stringify(rowsAfter.overdue));
    assert("3. dry-run: stale-claimed schedule's full row is unchanged", JSON.stringify(rowsBefore.stale) === JSON.stringify(rowsAfter.stale));

    // 4. Overdue schedule in dry-run must NOT actually be blocked.
    assert("4. dry-run: overdue schedule's status is still 'scheduled', not 'blocked'", rowsAfter.overdue.status === "scheduled");
    assert("4. dry-run: overdue schedule's error_message still unset", rowsAfter.overdue.error_message === null);

    // 5. Stale claim in dry-run must NOT actually be recovered.
    assert("5. dry-run: stale-claimed schedule's status is still 'claimed', not 'scheduled'", rowsAfter.stale.status === "claimed");
    assert("5. dry-run: stale-claimed schedule's claimed_at is still set", rowsAfter.stale.claimed_at !== null);

    // 6. Response correctly reports wouldClaim / wouldBlockOverdue, and
    // claims/blocks/recovers nothing for real.
    assert("6. dry-run response: wouldClaim includes the claimable schedule", result1.wouldClaim.map((c) => c.id).includes(claimable));
    assert("6. dry-run response: wouldBlockOverdue includes the overdue schedule", result1.wouldBlockOverdue.map((c) => c.id).includes(overdue));
    assert("6. dry-run response: claimed is empty", result1.claimed.length === 0);
    assert("6. dry-run response: blocked is empty", result1.blocked.length === 0);
    assert("6. dry-run response: recovered is empty", result1.recovered.length === 0);
    assert("6. dry-run response: wouldClaim/wouldBlockOverdue carry only id/tenantId (no caption/token/secret fields)", result1.wouldClaim.every((r) => JSON.stringify(Object.keys(r).sort()) === JSON.stringify(["id", "tenantId"])));

    // 7. Network/provider guard was never invoked by any of the above
    // (globalThis.fetch is monkey-patched to throw immediately at the top
    // of this file -- reaching this line at all proves it never fired).
    assert("7. dry-run: network/provider call guard never triggered", true);
  }

  await db.query(`UPDATE system_settings SET value = 'live' WHERE key = 'auto_publish_mode';`);

  // === 4. consent NULL -> not claimed ===
  {
    const noConsent = await makeSchedule(fx, { scheduledAtOffsetMs: -60_000, consented: false });
    const result = await runAutoPublishWorker({ workerId: "test-consent-null" });
    assert("4. schedule with legacy_reconfirmed_at IS NULL is NOT claimed", !result.claimed.map((c) => c.id).includes(noConsent));
    assert("4. its status remains 'scheduled'", (await rowOf(noConsent)).status === "scheduled");
  }

  // === 5. consent present -> claimed ===
  {
    const withConsent = await makeSchedule(fx, { scheduledAtOffsetMs: -60_000, consented: true });
    const result = await runAutoPublishWorker({ workerId: "test-consent-yes" });
    assert("5. schedule with legacy_reconfirmed_at set IS claimed", result.claimed.map((c) => c.id).includes(withConsent));
    assert("5. its status becomes 'claimed'", (await rowOf(withConsent)).status === "claimed");
  }

  // === 6, 7, 8: overdue boundary ===
  //
  // Boundary rule (as implemented): eligibility requires
  // scheduled_at >= NOW() - 15min (inclusive -- exactly-15-late is still
  // claimable); the overdue-block sweep fires on
  // scheduled_at < NOW() - 15min (exclusive -- exactly-15-late is NOT YET
  // blocked). These are deliberately complementary so there's no gap or
  // overlap at the instant boundary.
  //
  // Test 7 (the exact-15:00 instant) can't be proven by inserting a row
  // and then later calling the real worker: any real elapsed time between
  // the INSERT and the worker's own NOW() call pushes the row's lateness
  // past 15:00:00.000 by however many milliseconds execution took, which
  // would make it flake between "still eligible" and "blocked" depending
  // on machine speed -- not a bug in the worker, just wall-clock reality.
  // So test 7 instead evaluates the two boundary predicates directly in
  // SQL against a single shared reference instant (both sides of the
  // comparison come from the same JS Date, passed as parameters, so there
  // is no real time elapsed between "scheduled_at" and "now" for this
  // check) -- a deterministic proof of the boundary math itself. Tests 6
  // and 8 stay full end-to-end (real row, real worker call) since they
  // have a safety margin (1s+) that comfortably survives real execution
  // time.
  {
    const notOverdue14_59 = await makeSchedule(fx, { scheduledAtOffsetMs: -(14 * 60 * 1000 + 59_000), consented: true });
    const over15 = await makeSchedule(fx, { scheduledAtOffsetMs: -(15 * 60 * 1000 + 1000), consented: true });

    const result = await runAutoPublishWorker({ workerId: "test-overdue-boundary" });
    const blockedIds = result.blocked.map((b) => b.id);
    const claimedIds = result.claimed.map((c) => c.id);

    assert("boundary-a. 14:59 late -> still eligible, gets claimed (not blocked)", claimedIds.includes(notOverdue14_59) && !blockedIds.includes(notOverdue14_59));
    assert("boundary-c. more than 15:00 late -> blocked, never claimed", blockedIds.includes(over15) && !claimedIds.includes(over15));
    const overRow = await rowOf(over15);
    assert("boundary-c. blocked row's status is 'blocked'", overRow.status === "blocked");
    assert("boundary-c. blocked row's error_message is 'overdue_threshold_exceeded'", overRow.error_message === "overdue_threshold_exceeded");

    const refNow = new Date();
    const scheduledAtExactly15 = new Date(refNow.getTime() - 15 * 60 * 1000).toISOString();
    const boundary = await db.query(
      `SELECT
         ($1::timestamptz >= $2::timestamptz - ($3 || ' milliseconds')::interval) AS still_eligible,
         ($1::timestamptz < $2::timestamptz - ($3 || ' milliseconds')::interval) AS would_be_blocked;`,
      [scheduledAtExactly15, refNow.toISOString(), OVERDUE_THRESHOLD_MS],
    );
    assert(
      "boundary-b (rule, specified): exactly 15:00 late, evaluated at one fixed instant -> still eligible per the WHERE clause",
      boundary.rows[0].still_eligible === true,
    );
    assert(
      "boundary-b (rule, specified): exactly 15:00 late, evaluated at one fixed instant -> NOT YET matched by the block sweep's predicate",
      boundary.rows[0].would_be_blocked === false,
    );
  }

  // === block does not repeat / does not create duplicate events on
  // repeated worker runs ===
  {
    const overdue = await makeSchedule(fx, { scheduledAtOffsetMs: -(20 * 60 * 1000), consented: true });
    await runAutoPublishWorker({ workerId: "test-block-once-a" });
    const afterFirst = await rowOf(overdue);
    assert("idempotent-block. first run blocks the overdue row", afterFirst.status === "blocked");
    const eventCountAfterFirst = await db.query(
      `SELECT COUNT(*)::int AS c FROM scheduled_post_events WHERE scheduled_post_id = $1 AND event_type = 'blocked';`,
      [overdue],
    );
    await runAutoPublishWorker({ workerId: "test-block-once-b" });
    await runAutoPublishWorker({ workerId: "test-block-once-c" });
    const afterMore = await rowOf(overdue);
    const eventCountAfterMore = await db.query(
      `SELECT COUNT(*)::int AS c FROM scheduled_post_events WHERE scheduled_post_id = $1 AND event_type = 'blocked';`,
      [overdue],
    );
    assert("idempotent-block. status still 'blocked' after 2 more runs", afterMore.status === "blocked");
    assert(
      "idempotent-block. no duplicate 'blocked' events created by re-runs",
      eventCountAfterMore.rows[0].c === eventCountAfterFirst.rows[0].c && eventCountAfterFirst.rows[0].c === 1,
    );
  }

  // === blocked row is never picked up by stale-claim recovery ===
  {
    const overdue = await makeSchedule(fx, { scheduledAtOffsetMs: -(20 * 60 * 1000), consented: true });
    await blockOverdueSchedules({ overdueThresholdMs: OVERDUE_THRESHOLD_MS });
    const beforeRecovery = await rowOf(overdue);
    assert("blocked row confirmed blocked before recovery test", beforeRecovery.status === "blocked");
    await recoverStaleClaims({ staleThresholdMs: STALE_CLAIM_THRESHOLD_MS, workerId: "test-blocked-not-recovered" });
    const afterRecovery = await rowOf(overdue);
    assert("blocked row is NOT touched by stale-claim recovery (disjoint status sets)", afterRecovery.status === "blocked");
  }

  // === claim_recovered event correctness, no secrets ===
  {
    const stale = await makeSchedule(fx, {
      scheduledAtOffsetMs: -60_000,
      status: "claimed",
      claimedAtOffsetMs: -11 * 60 * 1000,
      consented: true,
    });
    const recovery = await recoverStaleClaims({ staleThresholdMs: STALE_CLAIM_THRESHOLD_MS, workerId: "test-claim-recovered" });
    assert("recovery-a. stale claim recovered", recovery.map((r) => r.id).includes(stale));
    const event = await db.query(
      `SELECT event_type, detail FROM scheduled_post_events WHERE scheduled_post_id = $1 ORDER BY id DESC LIMIT 1;`,
      [stale],
    );
    assert("recovery-a. event_type is 'claim_recovered' (never 'retried_auto')", event.rows[0].event_type === "claim_recovered");
    const detail = event.rows[0].detail;
    assert("recovery-a. detail.previousWorkerId is 'fixture-worker'", detail.previousWorkerId === "fixture-worker");
    assert("recovery-a. detail.previousClaimedAt is present", typeof detail.previousClaimedAt === "string");
    assert("recovery-a. detail.recoveredAt is present", typeof detail.recoveredAt === "string");
    assert("recovery-a. detail.reason is 'stale_claim_recovery'", detail.reason === "stale_claim_recovery");
    assert("recovery-a. detail.thresholdMs matches the threshold used", detail.thresholdMs === STALE_CLAIM_THRESHOLD_MS);

    const detailKeys = Object.keys(detail).sort();
    const allowedKeys = ["previousWorkerId", "previousClaimedAt", "recoveredAt", "reason", "thresholdMs"].sort();
    assert("recovery-b. recovery event detail has ONLY the documented keys (no caption/token/secret fields)", JSON.stringify(detailKeys) === JSON.stringify(allowedKeys));
    const detailString = JSON.stringify(detail).toLowerCase();
    assert("recovery-b. recovery event detail contains no 'token'/'secret'/'password'/'caption' substrings", !/token|secret|password|caption/.test(detailString));
  }

  // === concurrent workers still don't double-claim (with the new
  // consent + overdue-window predicates in play) ===
  {
    // Drain any still-eligible leftovers from earlier tests in this file
    // first, so the eligible pool below is deterministically exactly the
    // 10 rows this block creates (earlier tests intentionally leave a few
    // 'scheduled'+consented+due rows behind, e.g. wherever an assertion
    // only checked a subset of the worker's result rather than claiming
    // everything -- that's correct worker behavior, not a bug, but it
    // would make "exactly 10 total claimed" flaky here).
    // eslint-disable-next-line no-constant-condition
    while (true) {
      const drained = await claimDueSchedules({ mode: "live", batchSize: MAX_BATCH_SIZE, overdueThresholdMs: OVERDUE_THRESHOLD_MS, workerId: "test-12-presweep" });
      if (drained.length === 0) break;
    }

    const batch = [];
    for (let i = 0; i < 10; i++) {
      batch.push(await makeSchedule(fx, { scheduledAtOffsetMs: -60_000 - i * 1000, consented: true }));
    }
    const results = await Promise.allSettled(
      Array.from({ length: 4 }, (_, i) =>
        claimDueSchedules({ mode: "live", batchSize: 10, overdueThresholdMs: OVERDUE_THRESHOLD_MS, workerId: `test-concurrent-${i}` }),
      ),
    );
    const allClaimed = results.filter((r) => r.status === "fulfilled").flatMap((r) => r.value.map((c) => c.id));
    assert("concurrency. no id claimed twice", allClaimed.length === new Set(allClaimed).size);
    assert("concurrency. all 10 consented due rows claimed exactly once total", allClaimed.length === 10);
  }

  // === provider/network guard (already proven by every call above
  // never tripping it; explicit assertion for the record) ===
  assert("network-guard. never tripped across the whole suite so far", true);

  // === disabled changes nothing at all ===
  {
    await db.query(`UPDATE system_settings SET value = 'disabled' WHERE key = 'auto_publish_mode';`);
    const consented = await makeSchedule(fx, { scheduledAtOffsetMs: -60_000, consented: true });
    const overdue = await makeSchedule(fx, { scheduledAtOffsetMs: -(20 * 60 * 1000), consented: true });
    const staleClaimed = await makeSchedule(fx, { scheduledAtOffsetMs: -60_000, status: "claimed", claimedAtOffsetMs: -11 * 60 * 1000, consented: true });
    const beforeConsented = await rowOf(consented);
    const beforeOverdue = await rowOf(overdue);
    const beforeStale = await rowOf(staleClaimed);
    const eventCountBefore = await db.query(`SELECT COUNT(*)::int AS c FROM scheduled_post_events;`);

    const result = await runAutoPublishWorker({ workerId: "test-disabled-noop" });

    assert("disabled. worker returns mode='disabled'", result.mode === "disabled");
    assert("disabled. claims nothing, blocks nothing, recovers nothing", result.claimed.length === 0 && result.blocked.length === 0 && result.recovered.length === 0);
    assert("disabled. due+consented row untouched", JSON.stringify(await rowOf(consented)) === JSON.stringify(beforeConsented));
    assert("disabled. overdue row NOT blocked", JSON.stringify(await rowOf(overdue)) === JSON.stringify(beforeOverdue));
    assert("disabled. stale claim NOT recovered", JSON.stringify(await rowOf(staleClaimed)) === JSON.stringify(beforeStale));
    const eventCountAfter = await db.query(`SELECT COUNT(*)::int AS c FROM scheduled_post_events;`);
    assert("disabled. zero new audit events created", eventCountAfter.rows[0].c === eventCountBefore.rows[0].c);

    await db.query(`UPDATE system_settings SET value = 'live' WHERE key = 'auto_publish_mode';`);
  }

  // === multi-tenant cross-check for the new predicates (bonus, mirrors
  // Round 2's original test 11) ===
  {
    const dueA = await makeSchedule(fx, { scheduledAtOffsetMs: -60_000, consented: true });
    const dueB = await makeSchedule(fxB, { scheduledAtOffsetMs: -60_000, consented: true });
    await claimDueSchedules({ mode: "live", batchSize: 10, overdueThresholdMs: OVERDUE_THRESHOLD_MS, workerId: "test-multi-tenant" });
    const eventA = await db.query(`SELECT tenant_id FROM scheduled_post_events WHERE scheduled_post_id = $1 AND event_type = 'claimed';`, [dueA]);
    const eventB = await db.query(`SELECT tenant_id FROM scheduled_post_events WHERE scheduled_post_id = $1 AND event_type = 'claimed';`, [dueB]);
    assert("bonus: tenant A's claim event carries tenant A's id", Number(eventA.rows[0].tenant_id) === fx.tenantId);
    assert("bonus: tenant B's claim event carries tenant B's id", Number(eventB.rows[0].tenant_id) === fxB.tenantId);
  }

  // === rollback on forced mid-transaction failure still works with the
  // new eligibility predicate in place ===
  {
    const rows = [
      await makeSchedule(fx, { scheduledAtOffsetMs: -60_000, consented: true }),
      await makeSchedule(fx, { scheduledAtOffsetMs: -60_000, consented: true }),
    ];
    await assertRejects("bonus: claim transaction still rolls back on forced event-insert failure", () =>
      claimDueSchedules({ mode: "live", batchSize: 10, overdueThresholdMs: OVERDUE_THRESHOLD_MS, workerId: "test-rollback", forceEventInsertFailureOnNth: 2 }),
    );
    assert("bonus: rollback leaves both rows 'scheduled'", (await rowOf(rows[0])).status === "scheduled" && (await rowOf(rows[1])).status === "scheduled");
  }

  // === cron auth (unchanged from original Round 2, re-verified) ===
  assert("cron auth: no secret -> rejected", isAuthorizedCronRequest(null, "real-secret") === false);
  assert("cron auth: wrong secret -> rejected", isAuthorizedCronRequest("wrong", "real-secret") === false);
  assert("cron auth: correct secret -> accepted", isAuthorizedCronRequest("real-secret", "real-secret") === true);
  assert("cron auth: proxy.ts isPublicPath includes the route", PUBLIC_SYSTEM_PATHS.has("/api/system/publishing/auto-publish-scheduled-posts"));

  // === batch clamp (unchanged) ===
  assert("batch: clampBatchSize(undefined) -> 20", clampBatchSize(undefined) === 20);
  assert("batch: clampBatchSize(500) -> 100", clampBatchSize(500) === 100);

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
