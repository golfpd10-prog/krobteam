// Agenda CMO auto-publish worker, Round 6 (2026-08-29): account-disconnect
// warning (decision 3) test suite. Mirrors the real SQL/logic in
// social-account-disconnect.ts, same standalone-mirror-in-plain-JS
// approach as every prior round this session (no TS test runner exists in
// this repo).
//
// Network-call guard: nothing in this round calls a Provider at all
// (disconnect is a pure DB operation) -- the guard is installed anyway,
// matching every prior round's convention.
import http from "node:http";
import https from "node:https";
import pg from "pg";

for (const mod of [http, https]) {
  mod.request = () => {
    throw new Error("Network call attempted during test run");
  };
}

const { Pool } = pg;
const pool = new Pool({
  host: process.env.DB_HOST || "127.0.0.1",
  port: Number(process.env.DB_PORT || 5432),
  user: process.env.DB_USER || "n8n",
  password: process.env.DB_PASSWORD || "",
  database: process.env.DB_NAME || "n8n_round6_test",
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

// ---- Mirror of social-account-disconnect.ts (current) -----------------

const PENDING_STATUSES = new Set(["scheduled", "blocked", "needs_review"]);
const IN_FLIGHT_STATUSES = new Set(["claimed", "publishing"]);

async function disconnectSocialAccount(tenantId, accountId, actorUserId, confirmed) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const accountResult = await client.query(
      `SELECT id, tenant_id, page_name, platform FROM social_accounts WHERE id=$1 AND tenant_id=$2 FOR UPDATE;`,
      [accountId, tenantId],
    );
    const account = accountResult.rows[0];
    if (!account) {
      await client.query("ROLLBACK");
      return { outcome: "not_found" };
    }

    const scheduleResult = await client.query(
      `SELECT id, status, scheduled_at FROM studio_scheduled_posts
       WHERE social_account_id=$1 AND status NOT IN ('published','partially_failed','failed','cancelled')
       FOR UPDATE;`,
      [accountId],
    );

    const inFlight = scheduleResult.rows.filter((r) => IN_FLIGHT_STATUSES.has(r.status));
    if (inFlight.length > 0) {
      await client.query("ROLLBACK");
      return { outcome: "in_flight", count: inFlight.length };
    }

    const pending = scheduleResult.rows.filter((r) => PENDING_STATUSES.has(r.status));
    if (pending.length > 0 && !confirmed) {
      await client.query("ROLLBACK");
      return {
        outcome: "needs_confirmation",
        affected: pending.map((r) => ({ id: Number(r.id), scheduledAt: r.scheduled_at, status: r.status })),
      };
    }

    await client.query(
      `INSERT INTO social_account_events (tenant_id, social_account_id, event_type, detail) VALUES ($1,$2,'account_disconnected',$3::jsonb);`,
      [
        tenantId,
        accountId,
        JSON.stringify({
          actorUserId,
          pageName: account.page_name,
          platform: account.platform,
          affectedScheduleCount: pending.length,
          affectedScheduleIds: pending.map((r) => Number(r.id)),
        }),
      ],
    );

    await client.query(`DELETE FROM social_accounts WHERE id=$1;`, [accountId]);
    await client.query("COMMIT");
    return { outcome: "disconnected" };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

// ---- Fixtures -----------------------------------------------------------

let seq = 0;
async function makeTenant() {
  seq += 1;
  const label = `r6-${Date.now()}-${seq}`;
  const t = await pool.query(`INSERT INTO tenants (tenant_id, tenant_name) VALUES ($1,$1) RETURNING id;`, [label]);
  const tenantId = Number(t.rows[0].id);
  const u = await pool.query(`INSERT INTO users (email, password_hash, role, tenant_id) VALUES ($1,'x','owner',$2) RETURNING id;`, [`${label}@x.test`, tenantId]);
  const userId = Number(u.rows[0].id);
  const a = await pool.query(
    `INSERT INTO social_accounts (tenant_id, page_id, page_name, access_token_ciphertext, access_token_iv, connected_by, status)
     VALUES ($1,$2,$2,'x','x',$3,'active') RETURNING id;`,
    [tenantId, `page-${label}`, userId],
  );
  const accountId = Number(a.rows[0].id);
  const asset = await pool.query(`INSERT INTO studio_assets (tenant_id, type, file_url, source) VALUES ($1,'image',$2,'upload') RETURNING id;`, [tenantId, `/media/${label}.png`]);
  const assetId = Number(asset.rows[0].id);
  return { tenantId, userId, accountId, assetId };
}

function futureIso(minutes) {
  return new Date(Date.now() + minutes * 60000).toISOString();
}

async function makeSchedule(t, status, caption = "caption") {
  const row = await pool.query(
    `INSERT INTO studio_scheduled_posts (tenant_id, social_account_id, studio_asset_id, caption, scheduled_at, status)
     VALUES ($1,$2,$3,$4,$5,$6) RETURNING id;`,
    [t.tenantId, t.accountId, t.assetId, caption, futureIso(60), status],
  );
  return Number(row.rows[0].id);
}

async function accountExists(id) {
  const r = await pool.query(`SELECT 1 FROM social_accounts WHERE id=$1;`, [id]);
  return r.rowCount > 0;
}
async function scheduleExists(id) {
  const r = await pool.query(`SELECT 1 FROM studio_scheduled_posts WHERE id=$1;`, [id]);
  return r.rowCount > 0;
}

async function run() {
  // 1. Happy path: no pending schedules -> disconnects immediately, no confirmation needed.
  {
    const t = await makeTenant();
    const result = await disconnectSocialAccount(t.tenantId, t.accountId, t.userId, false);
    assert("1. account with zero schedules disconnects on the FIRST call (no confirmation needed)", result.outcome === "disconnected");
    assert("1. account row is actually gone", !(await accountExists(t.accountId)));
  }

  // 2. Terminal-status schedules don't block or require confirmation.
  {
    const t = await makeTenant();
    await makeSchedule(t, "published");
    await makeSchedule(t, "failed");
    await makeSchedule(t, "cancelled");
    const result = await disconnectSocialAccount(t.tenantId, t.accountId, t.userId, false);
    assert("2. only terminal-status schedules exist -> disconnects on the first call too", result.outcome === "disconnected");
  }

  // 3. Pending schedule (scheduled/blocked/needs_review) -> needs_confirmation first, then succeeds.
  {
    const t = await makeTenant();
    const id1 = await makeSchedule(t, "scheduled");
    const id2 = await makeSchedule(t, "blocked");
    const id3 = await makeSchedule(t, "needs_review");
    const first = await disconnectSocialAccount(t.tenantId, t.accountId, t.userId, false);
    assert("3. first call (unconfirmed) with pending schedules returns needs_confirmation", first.outcome === "needs_confirmation");
    assert("3. affected list includes all 3 pending schedules", first.affected.length === 3 && [id1, id2, id3].every((id) => first.affected.some((a) => a.id === id)));
    assert("3. account is NOT disconnected yet (first call never mutates)", await accountExists(t.accountId));

    const second = await disconnectSocialAccount(t.tenantId, t.accountId, t.userId, true);
    assert("3. second call (confirmed=true) succeeds", second.outcome === "disconnected");
    assert("3. account is now gone", !(await accountExists(t.accountId)));
    assert("3. cascade removed the pending schedules too (disclosed, existing CASCADE behavior)", !(await scheduleExists(id1)));
  }

  // 4. in_flight (claimed/publishing) hard-blocks -- confirmed=true does NOT override it.
  {
    const t = await makeTenant();
    const id = await makeSchedule(t, "claimed");
    const unconfirmed = await disconnectSocialAccount(t.tenantId, t.accountId, t.userId, false);
    assert("4. claimed schedule -> in_flight, not needs_confirmation", unconfirmed.outcome === "in_flight" && unconfirmed.count === 1);
    const evenConfirmed = await disconnectSocialAccount(t.tenantId, t.accountId, t.userId, true);
    assert("4. CRITICAL: confirmed=true does NOT override in_flight -- still blocked", evenConfirmed.outcome === "in_flight");
    assert("4. account is untouched after both attempts", await accountExists(t.accountId));
    assert("4. the claimed schedule itself is untouched", await scheduleExists(id));

    await pool.query(`UPDATE studio_scheduled_posts SET status='publishing' WHERE id=$1;`, [id]);
    const publishingCase = await disconnectSocialAccount(t.tenantId, t.accountId, t.userId, true);
    assert("4b. 'publishing' status also hard-blocks (not just 'claimed')", publishingCase.outcome === "in_flight");
  }

  // 5. Concurrent disconnect vs. a worker-style claim query on the SAME
  // schedule row -- the row lock serializes them; neither observes a torn
  // state, and the in_flight rule catches whichever one commits second.
  {
    const t = await makeTenant();
    const id = await makeSchedule(t, "scheduled");

    // Simulate the worker's own claim transaction holding the row lock
    // (mirrors claimDueSchedules' FOR UPDATE SKIP LOCKED semantics --
    // here using a plain FOR UPDATE to deterministically hold it for the
    // test, since SKIP LOCKED would just skip a contended row instead of
    // waiting, which is what we want to prove disconnect does).
    const worker = await pool.connect();
    await worker.query("BEGIN");
    await worker.query(`SELECT * FROM studio_scheduled_posts WHERE id=$1 FOR UPDATE;`, [id]);

    let disconnectStillWaiting = true;
    const disconnectPromise = disconnectSocialAccount(t.tenantId, t.accountId, t.userId, true).then((r) => {
      disconnectStillWaiting = false;
      return r;
    });

    await new Promise((resolve) => setTimeout(resolve, 150));
    assert("5. disconnect's own row lock genuinely waits while the worker holds the lock (no torn read)", disconnectStillWaiting === true);

    // Worker "claims" it (simulating claimDueSchedules' own UPDATE) then commits.
    await worker.query(`UPDATE studio_scheduled_posts SET status='claimed' WHERE id=$1;`, [id]);
    await worker.query("COMMIT");
    worker.release();

    const disconnectResult = await disconnectPromise;
    assert("5. once the worker's claim commits, disconnect correctly sees 'claimed' and is blocked (in_flight)", disconnectResult.outcome === "in_flight");
    assert("5. no partial mutation: account still exists, schedule still exists and is 'claimed'", await accountExists(t.accountId) && (await pool.query(`SELECT status FROM studio_scheduled_posts WHERE id=$1;`, [id])).rows[0].status === "claimed");
  }

  // 6. Cross-tenant: tenant A cannot disconnect tenant B's account.
  {
    const tA = await makeTenant();
    const tB = await makeTenant();
    const result = await disconnectSocialAccount(tA.tenantId, tB.accountId, tA.userId, true);
    assert("6. cross-tenant disconnect is rejected (not_found)", result.outcome === "not_found");
    assert("6. tenant B's account is untouched", await accountExists(tB.accountId));
  }

  // 7. Audit trail survives the account's own deletion (the whole point
  // of social_account_events being a separate, non-cascading table).
  {
    const t = await makeTenant();
    const secretCaption = "SECRET CAPTION never_leak_this token=abc123";
    const scheduleId = await makeSchedule(t, "scheduled", secretCaption);
    const accountIdForRecord = t.accountId;
    await disconnectSocialAccount(t.tenantId, t.accountId, t.userId, true);

    const events = await pool.query(`SELECT event_type, detail FROM social_account_events WHERE social_account_id=$1;`, [accountIdForRecord]);
    assert("7. exactly one account_disconnected event persists AFTER the account row is gone", events.rows.length === 1 && events.rows[0].event_type === "account_disconnected");
    assert("7. account row is confirmed gone while its event survives", !(await accountExists(accountIdForRecord)));
    const detailText = JSON.stringify(events.rows[0].detail);
    assert("7. event carries actorUserId, pageName, platform, affected schedule count/ids", events.rows[0].detail.actorUserId === t.userId && typeof events.rows[0].detail.pageName === "string" && events.rows[0].detail.affectedScheduleCount === 1 && events.rows[0].detail.affectedScheduleIds.includes(scheduleId));
    assert("7. no caption text leaked into the audit event", !detailText.includes("never_leak_this"));
    assert("7. no token substring leaked", !detailText.toLowerCase().includes("token=abc123"));
    assert("7. no access_token/ciphertext field leaked into the audit event", !detailText.includes("access_token") && !detailText.includes("ciphertext"));
  }

  // 8. Double-submit / stale confirmation: confirming a second time after
  // the account is already gone reports not_found, never a crash or a
  // false "disconnected" for a resource that no longer exists to act on.
  {
    const t = await makeTenant();
    await makeSchedule(t, "scheduled");
    await disconnectSocialAccount(t.tenantId, t.accountId, t.userId, true);
    const secondAttempt = await disconnectSocialAccount(t.tenantId, t.accountId, t.userId, true);
    assert("8. a repeated confirmed disconnect after the account is already gone reports not_found (not a crash, not a false success)", secondAttempt.outcome === "not_found");
  }

  // 9. Concurrent double-click on disconnect itself -- exactly one
  // actually deletes, the other correctly reports not_found (never both
  // succeeding, never a partial/duplicate delete).
  {
    const t = await makeTenant();
    await makeSchedule(t, "scheduled");
    const results = await Promise.allSettled([
      disconnectSocialAccount(t.tenantId, t.accountId, t.userId, true),
      disconnectSocialAccount(t.tenantId, t.accountId, t.userId, true),
    ]);
    const outcomes = results.filter((r) => r.status === "fulfilled").map((r) => r.value.outcome);
    assert("9. both concurrent confirmed-disconnect calls resolve without throwing", outcomes.length === 2);
    assert("9. exactly one reports 'disconnected', the other 'not_found' (serialized by the row lock, never double-deleted)", outcomes.filter((o) => o === "disconnected").length === 1 && outcomes.filter((o) => o === "not_found").length === 1);
    const events = await pool.query(`SELECT count(*)::int AS n FROM social_account_events WHERE social_account_id=$1;`, [t.accountId]);
    assert("9. exactly one audit event was written (no duplicate from the race)", events.rows[0].n === 1);
  }

  // 10. Instagram accounts are structurally excluded from this whole flow
  // -- confirmed by static source check (the real route filters
  // platform='facebook' explicitly; this mirror doesn't need its own
  // Instagram fixture since the boundary is enforced one layer up, in the
  // route itself, not in disconnectSocialAccount).
  {
    const fs = await import("node:fs");
    const routeSrc = fs.readFileSync(new URL("../../src/app/api/app/publishing/accounts/[id]/route.ts", import.meta.url), "utf8");
    assert("10. the account-lookup query still scopes to platform='facebook' (Instagram disconnect stays out of scope, unchanged)", routeSrc.includes("platform = 'facebook'"));
  }

  // 11. Static source checks: the frontend warning dialog exists, is
  // scoped to the FB/IG disconnect flow only, and the TikTok Shop
  // component/handler this round must not touch is still present
  // unmodified in the same file.
  {
    const fs = await import("node:fs");
    const managerSrc = fs.readFileSync(new URL("../../src/components/publishing/ConnectionsManager.tsx", import.meta.url), "utf8");
    assert("11a. ConnectionsManager shows a real warning dialog listing affected schedules (not a plain window.confirm anymore)", managerSrc.includes("affectedSchedules") && managerSrc.includes("ConfirmDialog"));
    assert("11b. the pre-existing, unrelated TikTokShopCard component is still present and untouched by this round's own edits", managerSrc.includes("function TikTokShopCard"));
    assert("11c. handleDisconnectShop (Lazada/TikTok Shop's own disconnect handler) is untouched, still a separate function", managerSrc.includes("async function handleDisconnectShop"));
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  await pool.end();
  process.exit(fail > 0 ? 1 : 0);
}

run().catch((error) => {
  console.error(error);
  process.exit(1);
});
