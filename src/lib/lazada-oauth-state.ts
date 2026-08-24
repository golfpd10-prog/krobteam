import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

// Structured, signed OAuth state for the Lazada connect/reconnect flow --
// replaces a bare random-hex state string (the pre-existing pattern,
// still used as-is by facebook/connect/route.ts) with one that also binds
// the flow to a specific tenant (and, for Reconnect, a specific existing
// shop), so the callback can reject a session that changed tenant
// mid-flow instead of silently attributing the reconnected shop to
// whichever tenant happens to be logged in when the callback fires. See
// lazada/connect/route.ts and lazada/callback/route.ts for the two call
// sites.
//
// IMPORTANT: the *nonce* (a bare random token, no claims) is the only
// thing ever placed in the `state` URL param sent to Lazada -- the signed
// payload with tenantId/shopId lives ONLY in the httpOnly cookie, which
// never leaves the browser<->this app's own server. Putting tenantId
// directly in the URL sent to a third party (visible in browser history,
// Referer headers, and Lazada's own server logs) was flagged explicitly
// as unacceptable for this flow, hence the split.
const STATE_TTL_SECONDS = 10 * 60;

export { STATE_TTL_SECONDS as LAZADA_OAUTH_STATE_TTL_SECONDS };

function getSigningSecret(): string {
  // Reuses LAZADA_APP_SECRET (already required, server-only, never sent
  // to the browser) rather than introducing a dedicated new env var --
  // this signature only needs to be unforgeable by someone without server
  // access, not tied to Lazada's own credential in any other way.
  const secret = process.env.LAZADA_APP_SECRET?.trim();

  if (!secret) {
    throw new Error("LAZADA_APP_SECRET is not configured");
  }

  return secret;
}

function sign(encodedPayload: string): string {
  return createHmac("sha256", getSigningSecret())
    .update(`lazada-oauth-state-v1:${encodedPayload}`)
    .digest("hex");
}

export type LazadaOAuthStatePayload = {
  tenantId: number;
  // The specific existing shop being reconnected, or null for a brand
  // new "Connect another shop" flow. Reconnect passes this so the
  // callback can double-check the shop still belongs to the resolved
  // tenant even if it was deleted/reassigned mid-flow.
  shopId: number | null;
  nonce: string;
  issuedAt: number;
};

/**
 * Mints a fresh state for one connect/reconnect attempt. The returned
 * `nonce` is what goes into the Lazada authorize URL's `state` param;
 * `cookieValue` is what gets stored (httpOnly) and read back at callback
 * time -- see this file's top comment for why these are two different
 * values instead of one.
 */
export function createLazadaOAuthState(args: {
  tenantId: number;
  shopId: number | null;
}): { nonce: string; cookieValue: string } {
  const nonce = randomBytes(24).toString("hex");
  const payload: LazadaOAuthStatePayload = {
    tenantId: args.tenantId,
    shopId: args.shopId,
    nonce,
    issuedAt: Date.now(),
  };

  const encodedPayload = Buffer.from(JSON.stringify(payload), "utf8").toString(
    "base64url",
  );
  const signature = sign(encodedPayload);

  return { nonce, cookieValue: `${encodedPayload}.${signature}` };
}

/**
 * Verifies a cookie value read back at callback time against the `state`
 * query param Lazada echoed back. Returns null for ANY failure mode
 * (missing cookie, bad signature, malformed payload, nonce mismatch,
 * expired) -- callers don't need to distinguish which, since every case
 * gets the same "start over" treatment (see callback/route.ts).
 */
export function verifyLazadaOAuthState(
  cookieValue: string | undefined,
  nonceFromProvider: string | null,
): LazadaOAuthStatePayload | null {
  if (!cookieValue || !nonceFromProvider) {
    return null;
  }

  const dotIndex = cookieValue.lastIndexOf(".");

  if (dotIndex < 0) {
    return null;
  }

  const encodedPayload = cookieValue.slice(0, dotIndex);
  const signature = cookieValue.slice(dotIndex + 1);

  let signatureBuffer: Buffer;
  let expectedBuffer: Buffer;

  try {
    signatureBuffer = Buffer.from(signature, "hex");
    expectedBuffer = Buffer.from(sign(encodedPayload), "hex");
  } catch {
    return null;
  }

  if (
    signatureBuffer.length !== expectedBuffer.length ||
    !timingSafeEqual(signatureBuffer, expectedBuffer)
  ) {
    return null;
  }

  let payload: LazadaOAuthStatePayload;

  try {
    payload = JSON.parse(
      Buffer.from(encodedPayload, "base64url").toString("utf8"),
    ) as LazadaOAuthStatePayload;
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

  // Classic CSRF check -- the nonce baked into the signed cookie payload
  // must match what Lazada echoed back in the `state` query param.
  if (payload.nonce !== nonceFromProvider) {
    return null;
  }

  const ageMs = Date.now() - payload.issuedAt;

  if (ageMs < 0 || ageMs > STATE_TTL_SECONDS * 1000) {
    return null;
  }

  return payload;
}
