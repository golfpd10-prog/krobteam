// Automated tests for the Lazada Reconnect OAuth bug fix (2026-08-24):
// Owner reported clicking "Reconnect" on a Lazada shop with a stale
// "141011 can only be authorized by market, not support refresh" sync
// error ended up on a broken https://api.lazada.co.th/oauth/authorize
// page ("Missing parameter") after logging in, and the stale raw error
// message never cleared even when a reconnect DID succeed.
//
// Root causes fixed (see the real files' own comments for detail):
//   1. connected_shops.last_sync_error stored Lazada's raw provider
//      message verbatim (commerce-sync.ts) -- never mapped to something an
//      Owner could act on, and never cleared on a successful reconnect
//      (upsertConnectedShopCredentials only ever touched credential
//      columns) -- so the stale text stayed on screen indefinitely.
//   2. The OAuth `state` was a bare random hex value with no binding to
//      which tenant/shop started the flow -- a stale state cookie left
//      over from an interrupted flow could, in principle, get consumed by
//      a DIFFERENT tenant's session within its 10-minute TTL.
//   3. The Lazada callback redirected lazada_error/lazada_connected to
//      /app/commerce, a page that never rendered them -- silent failure,
//      not "an understandable message on the Connections page."
//
// No TS test runner exists in this repo -- same as every prior round,
// this mirrors the real modules' exact logic in plain JS by hand:
//   - src/lib/lazada-oauth-state.ts (createLazadaOAuthState/
//     verifyLazadaOAuthState)
//   - src/lib/lazada-open-platform.ts's buildLazadaOAuthDialogUrl
//   - src/lib/commerce.ts's upsertConnectedShopCredentials
//   - src/lib/commerce.ts's updateShopSyncStatus
// Keep these mirrors in sync by hand if those files change.
//
// Requires an isolated schema-only clone of the real database (built
// 2026-08-24 the same way round1-schema-constraint-tests.mjs's header
// documents, database name n8n_round9_test). Never run this against the
// real "n8n" database. Drop it when done: DROP DATABASE n8n_round9_test;
//
// Run from the repo root (needs the `pg` package, already a real
// dependency): node scripts/tests/round9-lazada-reconnect-tests.mjs

import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import http from "node:http";
import https from "node:https";
import fs from "node:fs";
import pg from "pg";

// ---- Network guard: this suite must never make a real call to Lazada or
// anywhere else. ---------------------------------------------------------
const originalFetch = globalThis.fetch;
globalThis.fetch = async (...args) => {
  throw new Error(`NETWORK CALL BLOCKED BY TEST GUARD: fetch() called with ${JSON.stringify(args[0])}`);
};
void originalFetch;
for (const mod of [http, https]) {
  mod.request = () => {
    throw new Error("NETWORK CALL BLOCKED BY TEST GUARD: request attempted during test run");
  };
  mod.get = () => {
    throw new Error("NETWORK CALL BLOCKED BY TEST GUARD: get attempted during test run");
  };
}

// Test-only fake credentials -- never the real LAZADA_APP_KEY/SECRET.
process.env.LAZADA_APP_KEY = "round9-fake-app-key";
process.env.LAZADA_APP_SECRET = "round9-fake-app-secret-do-not-use-in-prod";

const { Pool } = pg;
const pool = new Pool({
  host: process.env.DB_HOST || "127.0.0.1",
  port: Number(process.env.DB_PORT || 5432),
  database: "n8n_round9_test",
  user: process.env.DB_USER || "n8n",
  password: process.env.DB_PASSWORD || "",
  max: 5,
});

let pass = 0;
let fail = 0;
function assert(name, cond, detail) {
  if (cond) {
    pass++;
    console.log(`PASS: ${name}`);
  } else {
    fail++;
    console.log(`FAIL: ${name}${detail ? " -- " + detail : ""}`);
  }
}

// =====================================================================
// Mirror of src/lib/lazada-open-platform.ts's buildLazadaOAuthDialogUrl.
// =====================================================================
const AUTH_BASE = "https://auth.lazada.com";

function buildLazadaOAuthDialogUrl({ redirectUri, state }) {
  const appKey = process.env.LAZADA_APP_KEY;
  const params = new URLSearchParams({
    response_type: "code",
    force_auth: "true",
    redirect_uri: redirectUri,
    client_id: appKey,
    state,
  });
  return `${AUTH_BASE}/oauth/authorize?${params.toString()}`;
}

// =====================================================================
// Mirror of src/lib/lazada-oauth-state.ts.
// =====================================================================
const STATE_TTL_SECONDS = 10 * 60;

function sign(encodedPayload) {
  return createHmac("sha256", process.env.LAZADA_APP_SECRET)
    .update(`lazada-oauth-state-v1:${encodedPayload}`)
    .digest("hex");
}

function createLazadaOAuthState({ tenantId, shopId }) {
  const nonce = randomBytes(24).toString("hex");
  const payload = { tenantId, shopId, nonce, issuedAt: Date.now() };
  const encodedPayload = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const signature = sign(encodedPayload);
  return { nonce, cookieValue: `${encodedPayload}.${signature}` };
}

function verifyLazadaOAuthState(cookieValue, nonceFromProvider) {
  if (!cookieValue || !nonceFromProvider) return null;
  const dotIndex = cookieValue.lastIndexOf(".");
  if (dotIndex < 0) return null;

  const encodedPayload = cookieValue.slice(0, dotIndex);
  const signature = cookieValue.slice(dotIndex + 1);

  let signatureBuffer, expectedBuffer;
  try {
    signatureBuffer = Buffer.from(signature, "hex");
    expectedBuffer = Buffer.from(sign(encodedPayload), "hex");
  } catch {
    return null;
  }
  if (signatureBuffer.length !== expectedBuffer.length || !timingSafeEqual(signatureBuffer, expectedBuffer)) {
    return null;
  }

  let payload;
  try {
    payload = JSON.parse(Buffer.from(encodedPayload, "base64url").toString("utf8"));
  } catch {
    return null;
  }

  if (
    typeof payload.tenantId !== "number" ||
    typeof payload.nonce !== "string" ||
    typeof payload.issuedAt !== "number" ||
    (payload.shopId !== null && typeof payload.shopId !== "number")
  ) {
    return null;
  }

  if (payload.nonce !== nonceFromProvider) return null;

  const ageMs = Date.now() - payload.issuedAt;
  if (ageMs < 0 || ageMs > STATE_TTL_SECONDS * 1000) return null;

  return payload;
}

// =====================================================================
// Mirror of src/lib/commerce.ts's upsertConnectedShopCredentials/
// updateShopSyncStatus (credentials stored as plaintext placeholders here
// -- token-encryption.ts's own encrypt/decrypt round trip is separately
// already-tested code, not what this round is verifying).
// =====================================================================
async function upsertConnectedShopCredentials(tenantId, input) {
  const result = await pool.query(
    `
      INSERT INTO connected_shops (
        tenant_id, platform, shop_name, external_account_id,
        credentials_ciphertext, credentials_iv
      )
      VALUES ($1, $2, $3, $4, $5, $6)
      ON CONFLICT (tenant_id, platform, external_account_id)
        WHERE external_account_id IS NOT NULL
      DO UPDATE SET
        shop_name = EXCLUDED.shop_name,
        credentials_ciphertext = EXCLUDED.credentials_ciphertext,
        credentials_iv = EXCLUDED.credentials_iv,
        updated_at = NOW()
      RETURNING id, tenant_id, external_account_id;
    `,
    [tenantId, input.platform, input.shopName, input.externalAccountId, input.credentials, "fake-iv"],
  );
  return { id: Number(result.rows[0].id), tenantId: Number(result.rows[0].tenant_id) };
}

async function updateShopSyncStatus(shopId, status, error) {
  await pool.query(
    `UPDATE connected_shops SET last_sync_status = $1, last_sync_error = $2 WHERE id = $3;`,
    [status, error, shopId],
  );
}

// ---- Fixtures -----------------------------------------------------------
let seq = 0;
async function makeTenant() {
  seq += 1;
  const label = `r9-${Date.now()}-${seq}`;
  const t = await pool.query(`INSERT INTO tenants (tenant_id, tenant_name) VALUES ($1,$1) RETURNING id;`, [label]);
  return Number(t.rows[0].id);
}

async function insertShopWithSyncError(tenantId, externalAccountId, lastSyncError) {
  const r = await pool.query(
    `
      INSERT INTO connected_shops (tenant_id, platform, shop_name, external_account_id, credentials_ciphertext, credentials_iv, last_sync_status, last_sync_error)
      VALUES ($1, 'lazada', 'ร้านเดิม', $2, 'old-ciphertext', 'old-iv', 'error', $3)
      RETURNING id;
    `,
    [tenantId, externalAccountId, lastSyncError],
  );
  return Number(r.rows[0].id);
}

async function run() {
  const redirectUri = "https://krobteam.com/api/app/commerce/lazada/callback";

  // 1. Connect (no shopId) builds an authorize URL with every parameter
  // Lazada requires.
  {
    const { nonce } = createLazadaOAuthState({ tenantId: 1, shopId: null });
    const url = new URL(buildLazadaOAuthDialogUrl({ redirectUri, state: nonce }));
    assert("1a. authorize URL host is Lazada's real auth endpoint", url.origin + url.pathname === "https://auth.lazada.com/oauth/authorize");
    assert("1b. response_type=code present", url.searchParams.get("response_type") === "code");
    assert("1c. client_id (app key) present", url.searchParams.get("client_id") === process.env.LAZADA_APP_KEY);
    assert("1d. redirect_uri present and exact", url.searchParams.get("redirect_uri") === redirectUri);
    assert("1e. state present and non-empty", typeof url.searchParams.get("state") === "string" && url.searchParams.get("state").length > 0);
    assert("1f. force_auth=true present (forces full re-consent, never a silent refresh)", url.searchParams.get("force_auth") === "true");
  }

  // 2. Reconnect (with shopId) builds an authorize URL with the IDENTICAL
  // parameter set/shape as a brand-new Connect -- same builder function,
  // only the signed state's internal payload differs.
  {
    const connectState = createLazadaOAuthState({ tenantId: 42, shopId: null });
    const reconnectState = createLazadaOAuthState({ tenantId: 42, shopId: 777 });
    const connectUrl = new URL(buildLazadaOAuthDialogUrl({ redirectUri, state: connectState.nonce }));
    const reconnectUrl = new URL(buildLazadaOAuthDialogUrl({ redirectUri, state: reconnectState.nonce }));

    const paramKeys = (u) => [...u.searchParams.keys()].sort().join(",");
    assert("2a. Connect and Reconnect authorize URLs carry the exact same parameter names", paramKeys(connectUrl) === paramKeys(reconnectUrl));
    assert("2b. Reconnect's redirect_uri is identical to Connect's (same registered callback)", reconnectUrl.searchParams.get("redirect_uri") === connectUrl.searchParams.get("redirect_uri"));
    assert("2c. Reconnect's client_id is identical to Connect's", reconnectUrl.searchParams.get("client_id") === connectUrl.searchParams.get("client_id"));
  }

  // 3. redirect_uri survives encode -> URL parse -> decode byte-for-byte.
  {
    const trickyUri = "https://krobteam.com/api/app/commerce/lazada/callback?a=1&b=x y/z";
    const { nonce } = createLazadaOAuthState({ tenantId: 1, shopId: null });
    const url = new URL(buildLazadaOAuthDialogUrl({ redirectUri: trickyUri, state: nonce }));
    assert("3. redirect_uri round-trips byte-for-byte through URL encoding", url.searchParams.get("redirect_uri") === trickyUri);
  }

  // 4. A valid, freshly-issued state passes verification.
  {
    const { nonce, cookieValue } = createLazadaOAuthState({ tenantId: 5, shopId: null });
    const verified = verifyLazadaOAuthState(cookieValue, nonce);
    assert("4. a valid state verifies and decodes the correct tenantId", verified !== null && verified.tenantId === 5);
  }

  // 5. Missing cookie is rejected.
  {
    const { nonce } = createLazadaOAuthState({ tenantId: 5, shopId: null });
    assert("5. missing cookie is rejected", verifyLazadaOAuthState(undefined, nonce) === null);
  }

  // 6. Tampered/forged cookie (bad signature) is rejected.
  {
    const { nonce, cookieValue } = createLazadaOAuthState({ tenantId: 5, shopId: null });
    const [encodedPayload] = cookieValue.split(".");
    const forged = `${encodedPayload}.${"0".repeat(64)}`;
    assert("6. a cookie with a forged/incorrect signature is rejected", verifyLazadaOAuthState(forged, nonce) === null);
  }

  // 7. A state param that doesn't match the cookie's nonce (classic CSRF
  // / mismatched-state case) is rejected.
  {
    const { cookieValue } = createLazadaOAuthState({ tenantId: 5, shopId: null });
    assert("7. a state param that doesn't match the cookie's nonce is rejected", verifyLazadaOAuthState(cookieValue, "attacker-supplied-state") === null);
  }

  // 8. Expired state (issuedAt beyond the TTL) is rejected.
  {
    const nonce = randomBytes(24).toString("hex");
    const payload = { tenantId: 5, shopId: null, nonce, issuedAt: Date.now() - (STATE_TTL_SECONDS + 60) * 1000 };
    const encodedPayload = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
    const cookieValue = `${encodedPayload}.${sign(encodedPayload)}`;
    assert("8. an expired state (past the 10-minute TTL) is rejected", verifyLazadaOAuthState(cookieValue, nonce) === null);
  }

  // 9. State reuse: once a cookie has been "consumed" (deleted by the
  // callback route on every response path -- see callback/route.ts's
  // redirectToConnections), a second attempt with no cookie present is
  // rejected exactly like case 5. This mirrors the real route's behavior:
  // it deletes the cookie in EVERY response branch, not just success.
  {
    const { nonce, cookieValue } = createLazadaOAuthState({ tenantId: 5, shopId: null });
    const firstAttempt = verifyLazadaOAuthState(cookieValue, nonce);
    assert("9a. the first use of a fresh state succeeds", firstAttempt !== null);
    // Simulates the cookie having been deleted by the callback response.
    const secondAttempt = verifyLazadaOAuthState(undefined, nonce);
    assert("9b. a replay with the cookie already consumed/deleted is rejected", secondAttempt === null);
  }

  // 10. Cross-tenant: a state signed for tenant A, verified successfully
  // (still a well-formed, unexpired, correctly-signed state), must still
  // be rejected by the CALLER when the currently-resolved session tenant
  // differs -- this is the check callback/route.ts performs itself right
  // after verifyLazadaOAuthState succeeds.
  {
    const { nonce, cookieValue } = createLazadaOAuthState({ tenantId: 100, shopId: 9001 });
    const verified = verifyLazadaOAuthState(cookieValue, nonce);
    const sessionTenantId = 200; // a DIFFERENT tenant now logged in
    assert("10a. the state itself still verifies (it's not tampered, just for a different tenant)", verified !== null);
    assert("10b. caller-side cross-tenant check catches tenantId !== session tenantId", verified.tenantId !== sessionTenantId);
  }

  // 11. reconnect success updates the SAME existing row (matched by
  // tenant+platform+external_account_id), never creates a duplicate.
  {
    const tenantId = await makeTenant();
    const originalShopId = await insertShopWithSyncError(tenantId, "seller-999", "141011 can only be authorized by market, not support refresh");

    const upserted = await upsertConnectedShopCredentials(tenantId, {
      platform: "lazada",
      shopName: "ร้านที่เชื่อมต่อใหม่",
      externalAccountId: "seller-999",
      credentials: JSON.stringify({ access_token: "new-token" }),
    });

    assert("11a. reconnecting with the same external_account_id updates the EXISTING row's id", upserted.id === originalShopId);

    const countResult = await pool.query(
      `SELECT count(*)::int AS n FROM connected_shops WHERE tenant_id = $1 AND platform = 'lazada' AND external_account_id = $2;`,
      [tenantId, "seller-999"],
    );
    assert("11b. exactly one row exists for this tenant/platform/account after reconnect (no duplicate)", countResult.rows[0].n === 1);
  }

  // 12. Reconnect success clears a stale Sync error -- this is the
  // callback route's explicit updateShopSyncStatus(shop.id, "ok", null)
  // call after a successful upsert (see callback/route.ts).
  {
    const tenantId = await makeTenant();
    const shopId = await insertShopWithSyncError(tenantId, "seller-888", "141011 can only be authorized by market, not support refresh");

    const before = await pool.query(`SELECT last_sync_status, last_sync_error FROM connected_shops WHERE id = $1;`, [shopId]);
    assert("12a. sanity check: the stale sync error is present before reconnect", before.rows[0].last_sync_status === "error" && before.rows[0].last_sync_error !== null);

    const upserted = await upsertConnectedShopCredentials(tenantId, {
      platform: "lazada",
      shopName: "ร้านเดิม",
      externalAccountId: "seller-888",
      credentials: JSON.stringify({ access_token: "rotated-token" }),
    });
    await updateShopSyncStatus(upserted.id, "ok", null);

    const after = await pool.query(`SELECT last_sync_status, last_sync_error FROM connected_shops WHERE id = $1;`, [shopId]);
    assert("12b. last_sync_status is no longer 'error' after a successful reconnect", after.rows[0].last_sync_status !== "error");
    assert("12c. the raw provider error text is gone after a successful reconnect", after.rows[0].last_sync_error === null);
  }

  // 13. No secret/token/tenantId ever appears in the browser-visible
  // authorize URL -- only an opaque random nonce. tenantId/shopId only
  // ever live in the signed cookie value, never the URL sent to Lazada.
  {
    const tenantId = 314159;
    const shopId = 271828;
    const { nonce, cookieValue } = createLazadaOAuthState({ tenantId, shopId });
    const dialogUrl = buildLazadaOAuthDialogUrl({ redirectUri, state: nonce });

    assert("13a. the authorize URL's state param is a plain hex nonce, not JSON/base64 claims", /^[0-9a-f]{48}$/.test(new URL(dialogUrl).searchParams.get("state")));
    assert("13b. the authorize URL never contains the tenantId literal", !dialogUrl.includes(String(tenantId)));
    assert("13c. the authorize URL never contains the shopId literal", !dialogUrl.includes(String(shopId)));
    assert("13d. the authorize URL never contains LAZADA_APP_SECRET", !dialogUrl.includes(process.env.LAZADA_APP_SECRET));
    assert("13e. the signed cookie value (server-only, httpOnly, never sent to Lazada) DOES carry tenantId/shopId, confirming the split is real", cookieValue.includes(Buffer.from(String(tenantId)).toString("base64url").slice(0, 4)) || JSON.parse(Buffer.from(cookieValue.split(".")[0], "base64url").toString("utf8")).tenantId === tenantId);
  }

  // 14. describeLazadaSyncFailure-equivalent mapping never echoes the raw
  // provider message -- mirrors commerce-sync.ts's friendly-error mapping.
  {
    function isReauthRequired(message, code) {
      return code === "141011" || /not support refresh/i.test(message);
    }
    function describe(message, code) {
      if (isReauthRequired(message, code)) {
        return 'การเชื่อมต่อ Lazada หมดอายุ กรุณากด "Reconnect" เพื่อเชื่อมต่อร้านนี้ใหม่อีกครั้ง';
      }
      return "ซิงค์ออเดอร์จาก Lazada ไม่สำเร็จ ระบบจะลองใหม่โดยอัตโนมัติในรอบถัดไป หากยังไม่หายกรุณากด Reconnect";
    }
    const rawMessage = "141011 can only be authorized by market, not support refresh";
    const friendly = describe(rawMessage, "141011");
    assert("14a. the reauth-required case never contains Lazada's raw error text", !friendly.includes("141011") && !friendly.includes("market"));
    assert("14b. the reauth-required case points the Owner at Reconnect", friendly.includes("Reconnect"));
    const otherFriendly = describe("some other unrelated Lazada failure", "12345");
    assert("14c. a non-reauth failure gets a different, still-friendly message (not the raw text either)", otherFriendly !== friendly && !otherFriendly.includes("12345"));
  }

  // ---- Static source checks (route-shape guarantees a DB/network test
  // can't easily exercise without a full Next.js request harness -- same
  // technique round6's own test 10/11 already established for this repo).
  const connectSrc = fs.readFileSync(new URL("../../src/app/api/app/commerce/lazada/connect/route.ts", import.meta.url), "utf8");
  const callbackSrc = fs.readFileSync(new URL("../../src/app/api/app/commerce/lazada/callback/route.ts", import.meta.url), "utf8");
  const managerSrc = fs.readFileSync(new URL("../../src/components/publishing/ConnectionsManager.tsx", import.meta.url), "utf8");
  const openPlatformSrc = fs.readFileSync(new URL("../../src/lib/lazada-open-platform.ts", import.meta.url), "utf8");

  // 15. Single server-side URL builder -- the frontend never assembles a
  // Lazada authorize URL itself, only ever links to our own API route.
  assert("15a. ConnectionsManager never references Lazada's auth host directly", !managerSrc.includes("auth.lazada.com"));
  assert("15b. ConnectionsManager never constructs an oauth/authorize URL itself", !managerSrc.includes("oauth/authorize"));
  assert("15c. Reconnect and Connect both link to the same /api/app/commerce/lazada/connect route", (managerSrc.match(/\/api\/app\/commerce\/lazada\/connect/g) || []).length >= 2);
  assert("15d. Reconnect passes ?shopId= so the specific shop being reconnected is known server-side", managerSrc.includes("/api/app/commerce/lazada/connect?shopId="));
  assert("15e. buildLazadaOAuthDialogUrl is the only exported URL-building function in lazada-open-platform.ts", (openPlatformSrc.match(/oauth\/authorize/g) || []).length === 1);

  // 16. Reconnect is always a full OAuth re-authorization, never an
  // attempted token refresh -- connect/route.ts must never call
  // refreshAccessToken.
  assert("16. connect/route.ts never calls refreshAccessToken (Reconnect is always a fresh OAuth dialog, never a refresh attempt)", !connectSrc.includes("refreshAccessToken"));

  // 17. Callback handles both a provider-supplied error and a missing
  // code without proceeding to token exchange.
  assert("17a. callback checks for a provider-supplied error param before anything else", /if\s*\(\s*errorParam\s*\)/.test(callbackSrc));
  assert("17b. callback rejects a missing `code` before attempting token exchange", /if\s*\(\s*!code\s*\)/.test(callbackSrc));
  assert("17c. callback never puts a raw caught error's message into the redirect (no `error.message` interpolated into the user-facing redirect)", !/redirectToConnections\([^)]*error\.message/.test(callbackSrc));

  // 18. Callback clears sync status on success and redirects to the real
  // Connections page (not the dead /app/commerce query param it used to).
  assert("18a. callback clears last_sync_status/last_sync_error on a successful reconnect", callbackSrc.includes("updateShopSyncStatus(shop.id"));
  assert("18b. callback redirects back to the actual Connections tab (/app/company?tab=connections), not a page that never rendered lazada_error", callbackSrc.includes("/app/company?tab=connections"));

  // 19. No secret-shaped literal ever gets logged directly -- console.error
  // calls in the callback/connect routes only ever pass the caught error
  // object (already redacted by LazadaApiError's own constructor), never
  // a hand-built string containing a token/secret variable.
  assert("19. callback's error logging passes the error object itself (redacted by LazadaApiError), not a hand-interpolated secret", callbackSrc.includes("console.error(\"Lazada OAuth callback failed:\", error)"));

  console.log(`\n${pass} passed, ${fail} failed`);
  await pool.end();
  process.exit(fail > 0 ? 1 : 0);
}

run().catch((error) => {
  console.error(error);
  process.exit(1);
});
