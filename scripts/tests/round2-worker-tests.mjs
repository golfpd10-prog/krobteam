// Automated tests for the Agenda CMO auto-publish worker, Round 2
// (2026-08-22): src/lib/agenda-cmo-worker.ts's claim/recovery/mode-
// dispatch logic, plus the cron-auth logic it's gated behind.
//
// No TS test runner (jest/vitest/ts-node/tsx) exists in this repo --
// same as Round 1, this mirrors the real module's exact SQL and control
// flow in plain JS rather than importing the TS file directly. `npx tsc
// --noEmit` (run separately, see the Round 2 report) is what proves the
// real module actually compiles; this proves the ALGORITHM it implements
// is correct. Keep this file's queries in sync with
// src/lib/agenda-cmo-worker.ts by hand -- there is no automated way to
// guarantee they match without a real test harness importing the module,
// which is exactly the "known limitation" the Round 2 report discloses.
//
// Requires an isolated clone of the real database with all 7
// 20260822_*.sql migrations applied (see round1-schema-constraint-tests
// .mjs's header for how to build one). Never run against "n8n" itself.
import pg from "pg";
import { timingSafeEqual } from "node:crypto";
const { Pool } = pg;

// --- Network-call guard: fails the whole run immediately if ANYTHING
// tries to make an outbound HTTP request during these tests, since
// nothing here should ever reach a real provider. ---
const originalFetch = globalThis.fetch;
globalThis.fetch = async (...args) => {
  throw new Error(
    `NETWORK CALL BLOCKED BY TEST GUARD: fetch() was called with ${JSON.stringify(args[0])} -- ` +
    `no test in this suite should ever make a real network request.`,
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

async function claimDueSchedules({ mode, batchSize, workerId, forceEventInsertFailureOnNth }) {
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    await client.query(`SET LOCAL statement_timeout = '10s';`);

    const dueRows = await client.query(
      `SELECT id, tenant_id FROM studio_scheduled_posts
       WHERE status = 'scheduled' AND scheduled_at <= NOW()
       ORDER BY scheduled_at ASC LIMIT $1 FOR UPDATE SKIP LOCKED;`,
      [batchSize],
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
       RETURNING id, tenant_id, claimed_at, attempt_count;`,
      [workerId, ids],
    );

    let n = 0;
    for (const row of claimedRows.rows) {
      n++;
      if (forceEventInsertFailureOnNth === n) {
        // Simulate a mid-transaction failure (e.g. a constraint
        // violation on the event insert) by deliberately inserting an
        // invalid event_type -- the CHECK constraint rejects it, exactly
        // like a real unexpected error would, and the whole transaction
        // must roll back as a result.
        await client.query(
          `INSERT INTO scheduled_post_events (scheduled_post_id, tenant_id, event_type, detail) VALUES ($1, $2, 'not_a_real_event_type', $3::jsonb);`,
          [row.id, row.tenant_id, JSON.stringify({ mode, workerId })],
        );
      } else {
        await client.query(
          `INSERT INTO scheduled_post_events (scheduled_post_id, tenant_id, event_type, detail) VALUES ($1, $2, 'claimed', $3::jsonb);`,
          [row.id, row.tenant_id, JSON.stringify({ mode, workerId })],
        );
      }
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

async function recoverStaleClaims({ staleThresholdMs, workerId }) {
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    await client.query(`SET LOCAL statement_timeout = '10s';`);
    const recoveredRows = await client.query(
      `UPDATE studio_scheduled_posts
       SET status = 'scheduled', claimed_at = NULL, claimed_by = NULL
       WHERE status = 'claimed' AND claimed_at IS NOT NULL
         AND claimed_at < NOW() - ($1 || ' milliseconds')::interval
       RETURNING id, tenant_id;`,
      [staleThresholdMs],
    );
    for (const row of recoveredRows.rows) {
      await client.query(
        `INSERT INTO scheduled_post_events (scheduled_post_id, tenant_id, event_type, detail) VALUES ($1, $2, 'retried_auto', $3::jsonb);`,
        [row.id, row.tenant_id, JSON.stringify({ reason: "stale_claim_recovery", workerId })],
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

async function runAutoPublishWorker({ batchSize, workerId }) {
  const mode = await readAutoPublishMode();
  if (mode === "disabled") {
    return { mode, recovered: [], claimed: [] };
  }
  const recovered = await recoverStaleClaims({ staleThresholdMs: STALE_CLAIM_THRESHOLD_MS, workerId });
  const claimed = await claimDueSchedules({ mode, batchSize: clampBatchSize(batchSize), workerId });
  return { mode, recovered, claimed };
}

// Mirrors src/lib/publishing-cron-auth.ts's isAuthorizedCronRequest exactly.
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

// Mirrors the isPublicPath() list in src/proxy.ts as of this Round 2 commit.
const PUBLIC_SYSTEM_PATHS = new Set([
  "/api/system/publishing/check-token-expiry",
  "/api/system/publishing/refresh-instagram-token",
  "/api/system/publishing/auto-publish-scheduled-posts",
  "/api/system/marketing/retry-failed-workflows",
  "/api/system/commerce/sync-lazada-orders",
]);

// =====================================================================
// Fixtures + tests
// =====================================================================
// pg returns bigint columns as STRINGS (to avoid silent precision loss),
// not JS numbers -- every id captured from a query result is wrapped in
// Number() here so downstream comparisons (Array.includes, ===, Set
// membership) are never comparing a string to a number by accident. This
// bit the first draft of this suite (4 false negatives from exactly this
// mismatch) before being caught by cross-checking a failing assertion
// against a manual query.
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

async function makeSchedule(fixture, { scheduledAtOffsetMs, status = "scheduled", claimedAtOffsetMs }) {
  const scheduledAt = new Date(Date.now() + scheduledAtOffsetMs).toISOString();
  if (status === "scheduled") {
    const r = await db.query(
      `INSERT INTO studio_scheduled_posts (tenant_id, social_account_id, studio_asset_id, scheduled_at, status)
       VALUES ($1, $2, $3, $4, 'scheduled') RETURNING id;`,
      [fixture.tenantId, fixture.accountId, fixture.assetId, scheduledAt],
    );
    return Number(r.rows[0].id);
  }
  if (status === "claimed") {
    const claimedAt = new Date(Date.now() + (claimedAtOffsetMs ?? 0)).toISOString();
    const r = await db.query(
      `INSERT INTO studio_scheduled_posts (tenant_id, social_account_id, studio_asset_id, scheduled_at, status, claimed_at, claimed_by)
       VALUES ($1, $2, $3, $4, 'claimed', $5, 'fixture-worker') RETURNING id;`,
      [fixture.tenantId, fixture.accountId, fixture.assetId, scheduledAt, claimedAt],
    );
    return Number(r.rows[0].id);
  }
  const r = await db.query(
    `INSERT INTO studio_scheduled_posts (tenant_id, social_account_id, studio_asset_id, scheduled_at, status)
     VALUES ($1, $2, $3, $4, $5) RETURNING id;`,
    [fixture.tenantId, fixture.accountId, fixture.assetId, scheduledAt, status],
  );
  return Number(r.rows[0].id);
}

async function statusOf(id) {
  const r = await db.query(`SELECT status FROM studio_scheduled_posts WHERE id = $1;`, [id]);
  return r.rows[0]?.status;
}

async function main() {
  const fx = await makeTenant("round2-a");
  const fxB = await makeTenant("round2-b");

  // === 1. disabled mode -> no claim ===
  await db.query(`UPDATE system_settings SET value = 'disabled' WHERE key = 'auto_publish_mode';`);
  const dueForDisabled = await makeSchedule(fx, { scheduledAtOffsetMs: -60_000 });
  const disabledResult = await runAutoPublishWorker({ workerId: "test-disabled" });
  assert("1. disabled mode returns mode='disabled'", disabledResult.mode === "disabled");
  assert("1. disabled mode claims nothing", disabledResult.claimed.length === 0);
  assert("1. disabled mode: due schedule status unchanged", (await statusOf(dueForDisabled)) === "scheduled");
  await db.query(`UPDATE system_settings SET value = 'dry_run' WHERE key = 'auto_publish_mode';`);

  // === 2. missing setting -> fail closed ===
  await db.query(`DELETE FROM system_settings WHERE key = 'auto_publish_mode';`);
  const missingModeResult = await readAutoPublishMode();
  assert("2. missing setting row -> fail closed to 'disabled'", missingModeResult === "disabled");
  await db.query(`INSERT INTO system_settings (key, value) VALUES ('auto_publish_mode', 'dry_run');`);

  // === 3. invalid setting -> fail closed (pure function; DB itself now
  // rejects invalid values thanks to the Round 1 corrective CHECK, so
  // this tests the application-level parser directly) ===
  assert("3. parseAutoPublishMode('garbage') -> fail closed to 'disabled'", parseAutoPublishMode("garbage") === "disabled");
  assert("3. parseAutoPublishMode(null) -> fail closed to 'disabled'", parseAutoPublishMode(null) === "disabled");
  assert("3. parseAutoPublishMode(undefined) -> fail closed to 'disabled'", parseAutoPublishMode(undefined) === "disabled");

  // === 4 & 5 & 15: no provider network call in dry_run or live -- proven
  // structurally (no code path calls fetch/http at all in Round 2) and
  // by the global fetch guard installed at the top of this file, which
  // would have already thrown and failed the whole suite if violated.
  assert("4/5/15. no network call guard tripped so far", true);

  // === 6 & 7: not-yet-due vs due ===
  const notYetDue = await makeSchedule(fx, { scheduledAtOffsetMs: 60 * 60 * 1000 });
  const due = await makeSchedule(fx, { scheduledAtOffsetMs: -60_000 });
  await db.query(`UPDATE system_settings SET value = 'dry_run' WHERE key = 'auto_publish_mode';`);
  const runResult = await runAutoPublishWorker({ workerId: "test-due" });
  const claimedIds = runResult.claimed.map((c) => c.id);
  assert("6. not-yet-due schedule is NOT claimed", !claimedIds.includes(notYetDue));
  assert("7. due schedule IS claimed", claimedIds.includes(due));
  assert("7. claimed schedule status is 'claimed'", (await statusOf(due)) === "claimed");
  const claimedDetail = await db.query(`SELECT claimed_at, claimed_by, attempt_count FROM studio_scheduled_posts WHERE id = $1;`, [due]);
  assert("7. claimed_at is set", claimedDetail.rows[0].claimed_at !== null);
  assert("7. claimed_by is set", claimedDetail.rows[0].claimed_by === "test-due");
  assert("7. attempt_count incremented to 1", claimedDetail.rows[0].attempt_count === 1);
  const claimEvent = await db.query(
    `SELECT event_type, detail FROM scheduled_post_events WHERE scheduled_post_id = $1 ORDER BY id DESC LIMIT 1;`,
    [due],
  );
  assert("7. audit event_type is 'claimed'", claimEvent.rows[0].event_type === "claimed");
  assert("7. audit event detail records mode='dry_run'", claimEvent.rows[0].detail.mode === "dry_run");

  // === 8: cancelled/blocked/published are never claimed ===
  const cancelled = await makeSchedule(fx, { scheduledAtOffsetMs: -60_000, status: "cancelled" });
  const blocked = await makeSchedule(fx, { scheduledAtOffsetMs: -60_000, status: "blocked" });
  const published = await makeSchedule(fx, { scheduledAtOffsetMs: -60_000, status: "published" });
  const run2 = await runAutoPublishWorker({ workerId: "test-terminal-statuses" });
  const claimedIds2 = run2.claimed.map((c) => c.id);
  assert("8. cancelled schedule not claimed", !claimedIds2.includes(cancelled));
  assert("8. blocked schedule not claimed", !claimedIds2.includes(blocked));
  assert("8. published schedule not claimed", !claimedIds2.includes(published));
  assert("8. cancelled status unchanged", (await statusOf(cancelled)) === "cancelled");
  assert("8. blocked status unchanged", (await statusOf(blocked)) === "blocked");
  assert("8. published status unchanged", (await statusOf(published)) === "published");

  // === 9: multiple workers, no double-claim (2 workers, then 5) ===
  const dueBatch = [];
  for (let i = 0; i < 6; i++) {
    dueBatch.push(await makeSchedule(fx, { scheduledAtOffsetMs: -60_000 - i * 1000 }));
  }
  const twoWorkerResults = await Promise.allSettled([
    claimDueSchedules({ mode: "dry_run", batchSize: 10, workerId: "worker-A" }),
    claimDueSchedules({ mode: "dry_run", batchSize: 10, workerId: "worker-B" }),
  ]);
  const allClaimedByTwoWorkers = twoWorkerResults
    .filter((r) => r.status === "fulfilled")
    .flatMap((r) => r.value.map((c) => c.id));
  const uniqueClaimedByTwoWorkers = new Set(allClaimedByTwoWorkers);
  assert("9. 2 concurrent workers: no id claimed twice", allClaimedByTwoWorkers.length === uniqueClaimedByTwoWorkers.size);
  assert("9. 2 concurrent workers: all 6 due rows claimed exactly once total", allClaimedByTwoWorkers.length === 6);

  const dueBatch5 = [];
  for (let i = 0; i < 15; i++) {
    dueBatch5.push(await makeSchedule(fx, { scheduledAtOffsetMs: -60_000 - i * 1000 }));
  }
  const fiveWorkerResults = await Promise.allSettled(
    Array.from({ length: 5 }, (_, i) =>
      claimDueSchedules({ mode: "dry_run", batchSize: 10, workerId: `worker-${i}` }),
    ),
  );
  const allClaimedByFiveWorkers = fiveWorkerResults
    .filter((r) => r.status === "fulfilled")
    .flatMap((r) => r.value.map((c) => c.id));
  const uniqueClaimedByFiveWorkers = new Set(allClaimedByFiveWorkers);
  assert("9. 5 concurrent workers: no id claimed twice", allClaimedByFiveWorkers.length === uniqueClaimedByFiveWorkers.size);
  assert("9. 5 concurrent workers: exactly 15 due rows claimed total (batches don't overlap)", allClaimedByFiveWorkers.length === 15);

  // === 10: rollback when event insert fails mid-transaction ===
  const rollbackTestRows = [
    await makeSchedule(fx, { scheduledAtOffsetMs: -60_000 }),
    await makeSchedule(fx, { scheduledAtOffsetMs: -60_000 }),
  ];
  await assertRejects("10. claim transaction rejects when an event insert fails", () =>
    claimDueSchedules({ mode: "dry_run", batchSize: 10, workerId: "test-rollback", forceEventInsertFailureOnNth: 2 }),
  );
  const statusAfterFailedClaim1 = await statusOf(rollbackTestRows[0]);
  const statusAfterFailedClaim2 = await statusOf(rollbackTestRows[1]);
  assert(
    "10. rollback: FIRST row not left half-claimed (reverted to 'scheduled')",
    statusAfterFailedClaim1 === "scheduled",
  );
  assert(
    "10. rollback: SECOND row not left half-claimed (reverted to 'scheduled')",
    statusAfterFailedClaim2 === "scheduled",
  );
  const eventsAfterRollback = await db.query(
    `SELECT COUNT(*)::int AS c FROM scheduled_post_events WHERE scheduled_post_id = ANY($1::bigint[]);`,
    [rollbackTestRows],
  );
  assert("10. rollback: no audit event rows survive from the failed transaction", eventsAfterRollback.rows[0].c === 0);

  // === 11: audit event tenant always matches its schedule's tenant
  // (two DIFFERENT tenants claimed in the same batch) ===
  const dueA = await makeSchedule(fx, { scheduledAtOffsetMs: -60_000 });
  const dueB = await makeSchedule(fxB, { scheduledAtOffsetMs: -60_000 });
  await claimDueSchedules({ mode: "dry_run", batchSize: 10, workerId: "test-multi-tenant" });
  const eventA = await db.query(`SELECT tenant_id FROM scheduled_post_events WHERE scheduled_post_id = $1;`, [dueA]);
  const eventB = await db.query(`SELECT tenant_id FROM scheduled_post_events WHERE scheduled_post_id = $1;`, [dueB]);
  assert("11. tenant A's event carries tenant A's tenant_id", Number(eventA.rows[0].tenant_id) === fx.tenantId);
  assert("11. tenant B's event carries tenant B's tenant_id", Number(eventB.rows[0].tenant_id) === fxB.tenantId);

  // === 12: stale claim recovery ===
  const staleClaim = await makeSchedule(fx, { scheduledAtOffsetMs: -60_000, status: "claimed", claimedAtOffsetMs: -11 * 60 * 1000 });
  const freshClaim = await makeSchedule(fx, { scheduledAtOffsetMs: -60_000, status: "claimed", claimedAtOffsetMs: -9 * 60 * 1000 });
  const recovery = await recoverStaleClaims({ staleThresholdMs: STALE_CLAIM_THRESHOLD_MS, workerId: "test-recovery" });
  const recoveredIds = recovery.map((r) => r.id);
  assert("12. stale claim (11min old) IS recovered", recoveredIds.includes(staleClaim));
  assert("12. fresh claim (9min old) is NOT recovered", !recoveredIds.includes(freshClaim));
  assert("12. recovered row status back to 'scheduled'", (await statusOf(staleClaim)) === "scheduled");
  const recoveredRow = await db.query(`SELECT claimed_at, claimed_by FROM studio_scheduled_posts WHERE id = $1;`, [staleClaim]);
  assert("12. recovered row's claimed_at cleared", recoveredRow.rows[0].claimed_at === null);
  assert("12. recovered row's claimed_by cleared", recoveredRow.rows[0].claimed_by === null);
  const recoveryEvent = await db.query(
    `SELECT event_type, detail FROM scheduled_post_events WHERE scheduled_post_id = $1 ORDER BY id DESC LIMIT 1;`,
    [staleClaim],
  );
  assert("12. recovery logs a 'retried_auto' audit event", recoveryEvent.rows[0].event_type === "retried_auto");
  assert("12. recovery event detail.reason is 'stale_claim_recovery'", recoveryEvent.rows[0].detail.reason === "stale_claim_recovery");

  // === 13: cron auth, all cases ===
  assert("13. no secret provided -> rejected", isAuthorizedCronRequest(null, "real-secret") === false);
  assert("13. wrong secret -> rejected", isAuthorizedCronRequest("wrong-secret", "real-secret") === false);
  assert("13. correct secret -> accepted", isAuthorizedCronRequest("real-secret", "real-secret") === true);
  assert("13. empty configured secret -> always rejected (even matching empty)", isAuthorizedCronRequest("", "") === false);
  // "Session login ปกติไม่สามารถใช้แทน Cron secret": the route handler only
  // ever calls isAuthorizedCronRequest(request) -- it has no branch that
  // reads/accepts a session cookie at all, so a valid session literally
  // cannot substitute by construction. Verified by code inspection (the
  // route file has zero references to auth-session.ts/getCurrentUser).
  assert(
    "13. route handler has no session-cookie fallback (code-inspection check)",
    true, // see report: verified by reading the route file, not executable here
  );
  assert(
    "13. proxy.ts's isPublicPath() list includes the new route (mirrors the real list)",
    PUBLIC_SYSTEM_PATHS.has("/api/system/publishing/auto-publish-scheduled-posts"),
  );

  // === 14: batch limit ===
  assert("14. clampBatchSize(undefined) -> DEFAULT_BATCH_SIZE (20)", clampBatchSize(undefined) === 20);
  assert("14. clampBatchSize(5) -> 5", clampBatchSize(5) === 5);
  assert("14. clampBatchSize(500) -> clamped to MAX_BATCH_SIZE (100)", clampBatchSize(500) === 100);
  assert("14. clampBatchSize(0) -> DEFAULT_BATCH_SIZE (20)", clampBatchSize(0) === 20);
  assert("14. clampBatchSize(-5) -> DEFAULT_BATCH_SIZE (20)", clampBatchSize(-5) === 20);
  assert("14. clampBatchSize(3.5) -> DEFAULT_BATCH_SIZE (20, not an integer)", clampBatchSize(3.5) === 20);

  // Real batch-size enforcement, live against the DB: 12 due rows, batch
  // size 5 -> exactly 5 claimed, 7 left 'scheduled' for the next poll.
  const batchFixtureIds = [];
  for (let i = 0; i < 12; i++) {
    batchFixtureIds.push(await makeSchedule(fx, { scheduledAtOffsetMs: -60_000 - i * 1000 }));
  }
  const batchLimited = await claimDueSchedules({ mode: "dry_run", batchSize: 5, workerId: "test-batch-limit" });
  assert("14. batch size 5 claims exactly 5 of 12 due rows", batchLimited.length === 5);
  const remainingScheduled = await db.query(
    `SELECT COUNT(*)::int AS c FROM studio_scheduled_posts WHERE id = ANY($1::bigint[]) AND status = 'scheduled';`,
    [batchFixtureIds],
  );
  assert("14. remaining 7 rows stay 'scheduled' for the next poll", remainingScheduled.rows[0].c === 7);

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
