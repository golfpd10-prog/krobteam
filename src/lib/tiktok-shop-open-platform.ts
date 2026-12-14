import { createHmac } from "node:crypto";

import { redactSensitiveFields } from "@/lib/redact-secrets";

// Thin fetch() wrapper over TikTok Shop Partner Open API's auth flow --
// mirrors lazada-open-platform.ts's shape (error class, requireAppCredentials(),
// a dialog-URL builder, a code-exchange function, a request-signing
// helper), for the same reasons: no official SDK dependency, one file per
// platform.
//
// CONFIRMED 2026-08-18 against TikTok Shop Partner Center's own "API
// Docs" pages (Authorization overview + Sign your API request -- read via
// an authenticated Partner Center session, not third-party mirrors):
// token/get and token/refresh are GET with query-string params (not POST/
// JSON body); `grant_type=authorized_code` is intentional and correct for
// this endpoint -- it is NOT the standard OAuth `authorization_code` and
// should not be "fixed" to match; the authorize dialog DOES echo `state`
// back on the callback (`{redirect_url}?code=...&state=...`, or
// `code=null&error=auth_denied` on reject); and the signing algorithm
// below (exclude sign+access_token, alphabetical concat, path prefix,
// secret-wrapped both ends, HMAC-SHA256 hex) matches the official Node.js
// sample exactly, including that access_token is never a signed query
// param for the 202309+ API versions this file targets -- it goes only in
// the x-tts-access-token header (see fetchAuthorizedShops below).
//
// Still NOT confirmed against a real authorization (no live test the way
// lazada-open-platform.ts's top comment describes for Lazada -- this is
// doc-verified, not run-verified): whether /authorization/202309/shops is
// still the current version path by the time this actually runs (TikTok
// Shop versions endpoints by date and deprecates old ones on its own
// schedule), and end-to-end behavior against this app's real Partner
// Center registration. access_token_expire_in defaults to ~7 days per the
// docs -- notably shorter than Instagram's 60-day token, so a future
// refresh cron for this platform must NOT reuse Instagram's ~30-day
// staleness threshold (see refresh-instagram-token's REFRESH_WINDOW_DAYS)
// -- something closer to 1-2 days remaining is appropriate here.
const AUTH_BASE = "https://auth.tiktok-shops.com";
const AUTHORIZE_DIALOG_BASE = "https://services.tiktokshop.com";
const BUSINESS_API_BASE = "https://open-api.tiktokglobalshop.com";
const AUTHORIZED_SHOPS_API_VERSION = "202309";

export class TikTokShopApiError extends Error {
  response?: unknown;

  constructor(message: string, response?: unknown) {
    super(message);
    this.name = "TikTokShopApiError";
    // Redacted at construction time -- see redact-secrets.ts's top
    // comment for the incident this fixes (same convention as
    // LazadaApiError/FacebookGraphError).
    this.response = redactSensitiveFields(response);
  }
}

function requireAppCredentials(): { appKey: string; appSecret: string } {
  const appKey = process.env.TIKTOK_APP_KEY?.trim();
  const appSecret = process.env.TIKTOK_APP_SECRET?.trim();

  if (!appKey || !appSecret) {
    throw new TikTokShopApiError(
      "TIKTOK_APP_KEY/TIKTOK_APP_SECRET is not configured",
    );
  }

  return { appKey, appSecret };
}

// Separate from requireAppCredentials(): Service ID is a third credential
// Partner Center issues alongside App Key/App Secret, shown "below the
// app name" in the app's Partner Center page -- only the seller-
// authorization dialog URL needs it, signed business API calls don't.
function requireServiceId(): string {
  const serviceId = process.env.TIKTOK_SERVICE_ID?.trim();

  if (!serviceId) {
    throw new TikTokShopApiError("TIKTOK_SERVICE_ID is not configured");
  }

  return serviceId;
}

export function buildTikTokShopOAuthDialogUrl(args: { state: string }): string {
  const serviceId = requireServiceId();

  const params = new URLSearchParams({
    service_id: serviceId,
    state: args.state,
  });

  return `${AUTHORIZE_DIALOG_BASE}/open/authorize?${params.toString()}`;
}

// TikTok Shop's business-API request signing (distinct from Lazada's
// TOP-family algorithm): sort every param except `sign` (and `access_token`
// -- sent as a header, not signed) by key, concatenate as key+value pairs
// with no separator, prepend the request path, append the raw request
// body bytes for any non-multipart request that has one (exactly as sent
// -- do NOT re-serialize, field order/whitespace changes would change the
// sign), wrap the whole thing with app_secret on BOTH ends, HMAC-SHA256
// with app_secret, lowercase hex digest. NOT used by the auth-host
// endpoints below (token/get, token/refresh) -- those authenticate with a
// plain app_secret query param instead, per TikTok Shop's own docs.
function signRequest(
  apiPath: string,
  params: Record<string, string>,
  appSecret: string,
  rawBody?: string,
): string {
  const sortedKeys = Object.keys(params)
    .filter((key) => key !== "sign" && key !== "access_token")
    .sort();
  const concatenated = sortedKeys
    .map((key) => `${key}${params[key]}`)
    .join("");
  const unwrapped = `${apiPath}${concatenated}${rawBody ?? ""}`;
  const base = `${appSecret}${unwrapped}${appSecret}`;

  return createHmac("sha256", appSecret).update(base).digest("hex");
}

export type TikTokShopTokenResponse = {
  code?: number;
  message?: string;
  request_id?: string;
  data?: {
    access_token?: string;
    access_token_expire_in?: number;
    refresh_token?: string;
    refresh_token_expire_in?: number;
    open_id?: string;
    seller_name?: string;
    seller_base_region?: string;
    user_type?: number;
  };
};

// access_token_expire_in/refresh_token_expire_in are, despite the "_in"
// naming, ABSOLUTE Unix timestamps (seconds), not durations -- confirmed
// 2026-08-18 against this app's own real token (delta from "now" at fetch
// time was ~7.0 days, matching the docs' stated access-token validity;
// treating it as a duration would have been off by orders of magnitude).
function parseExpiresAt(unixSeconds: number | undefined): Date | undefined {
  return typeof unixSeconds === "number"
    ? new Date(unixSeconds * 1000)
    : undefined;
}

export async function exchangeCodeForToken(args: {
  code: string;
}): Promise<{
  raw: TikTokShopTokenResponse;
  accessToken: string;
  refreshToken: string;
  sellerName: string | undefined;
  accessTokenExpiresAt: Date | undefined;
}> {
  const { appKey, appSecret } = requireAppCredentials();

  const url = new URL(`${AUTH_BASE}/api/v2/token/get`);
  url.searchParams.set("app_key", appKey);
  url.searchParams.set("app_secret", appSecret);
  url.searchParams.set("auth_code", args.code);
  // "authorized_code", not the standard OAuth "authorization_code" --
  // confirmed correct for this endpoint per the official docs, do not
  // "fix" to match the OAuth spec's usual spelling.
  url.searchParams.set("grant_type", "authorized_code");

  const response = await fetch(url.toString());
  const body = (await response.json()) as TikTokShopTokenResponse;

  // code 0 means success per TikTok Shop's own response envelope
  // (confirmed shape: {code, message, request_id, data}) -- a non-zero
  // code is an error even on a 200 HTTP status, same family of convention
  // as Lazada's string "0".
  if (!response.ok || (body.code !== undefined && body.code !== 0)) {
    throw new TikTokShopApiError(
      typeof body?.message === "string"
        ? body.message
        : `TikTok Shop token exchange failed (${response.status})`,
      body,
    );
  }

  const data = body.data;

  if (!data?.access_token || !data.refresh_token) {
    throw new TikTokShopApiError(
      "TikTok Shop token response missing access_token/refresh_token",
      body,
    );
  }

  return {
    raw: body,
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    sellerName: data.seller_name,
    accessTokenExpiresAt: parseExpiresAt(data.access_token_expire_in),
  };
}

/**
 * Rotates a stored refresh_token for a fresh access_token/refresh_token
 * pair -- same "caller must persist the new refresh_token immediately"
 * caveat as Lazada's refreshAccessToken (single-use refresh tokens are the
 * norm across both platforms' Open APIs). Called by refreshTikTokShopToken
 * (tiktok-shop.ts), used by the refresh-tiktok-shop-token cron.
 */
export async function refreshAccessToken(args: {
  refreshToken: string;
}): Promise<{
  raw: TikTokShopTokenResponse;
  accessToken: string;
  refreshToken: string;
  accessTokenExpiresAt: Date | undefined;
}> {
  const { appKey, appSecret } = requireAppCredentials();

  const url = new URL(`${AUTH_BASE}/api/v2/token/refresh`);
  url.searchParams.set("app_key", appKey);
  url.searchParams.set("app_secret", appSecret);
  url.searchParams.set("refresh_token", args.refreshToken);
  url.searchParams.set("grant_type", "refresh_token");

  const response = await fetch(url.toString());
  const body = (await response.json()) as TikTokShopTokenResponse;

  if (!response.ok || (body.code !== undefined && body.code !== 0)) {
    throw new TikTokShopApiError(
      typeof body?.message === "string"
        ? body.message
        : `TikTok Shop token refresh failed (${response.status})`,
      body,
    );
  }

  const data = body.data;

  if (!data?.access_token || !data.refresh_token) {
    throw new TikTokShopApiError(
      "TikTok Shop token refresh response missing access_token/refresh_token",
      body,
    );
  }

  return {
    raw: body,
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    accessTokenExpiresAt: parseExpiresAt(data.access_token_expire_in),
  };
}

export type TikTokShopAuthorizedShop = {
  id: string;
  cipher: string;
  code?: string;
  name?: string;
  region?: string;
  seller_type?: string;
};

type TikTokShopAuthorizedShopsResponse = {
  code?: number;
  message?: string;
  request_id?: string;
  data?: {
    shops?: TikTokShopAuthorizedShop[];
  };
};

/**
 * GET /authorization/{version}/shops -- the token exchange response
 * itself carries no shop_id, so this is the only way to learn which
 * shop(s) an authorization grant actually covers. A single grant can
 * cover more than one shop for a cross-border seller; the callback route
 * stores one connected_shops row per shop returned here, not just the
 * first. `cipher` (shop_cipher) is required by most other TikTok Shop
 * business endpoints and has no other source -- stored alongside the
 * token in connected_shops.credentials so it's available without a
 * second round trip later.
 */
export async function fetchAuthorizedShops(
  accessToken: string,
): Promise<TikTokShopAuthorizedShop[]> {
  const { appKey, appSecret } = requireAppCredentials();
  const apiPath = "/authorization/202309/shops";

  // access_token deliberately NOT included here -- confirmed against the
  // official docs that it's a signed-out, header-only credential for
  // 202309+ endpoints (x-tts-access-token below), not a query param the
  // way older API versions used it.
  const params: Record<string, string> = {
    app_key: appKey,
    timestamp: String(Math.floor(Date.now() / 1000)),
    version: AUTHORIZED_SHOPS_API_VERSION,
  };

  const sign = signRequest(apiPath, params, appSecret);

  const url = new URL(`${BUSINESS_API_BASE}${apiPath}`);

  for (const [key, value] of Object.entries({ ...params, sign })) {
    url.searchParams.set(key, value);
  }

  const response = await fetch(url.toString(), {
    headers: {
      "x-tts-access-token": accessToken,
      "content-type": "application/json",
    },
  });

  const body = (await response.json()) as TikTokShopAuthorizedShopsResponse;

  if (!response.ok || (body.code !== undefined && body.code !== 0)) {
    throw new TikTokShopApiError(
      typeof body?.message === "string"
        ? body.message
        : `TikTok Shop authorized-shops lookup failed (${response.status})`,
      body,
    );
  }

  const shops = body.data?.shops ?? [];

  if (shops.length === 0) {
    throw new TikTokShopApiError(
      "TikTok Shop authorization granted no shops",
      body,
    );
  }

  return shops;
}

export type TikTokShopOrderSummary = {
  id: string;
  status?: string;
  create_time?: number;
  update_time?: number;
};

type TikTokShopOrdersSearchResponse = {
  code?: number;
  message?: string;
  request_id?: string;
  data?: {
    orders?: TikTokShopOrderSummary[];
    next_page_token?: string;
    total_count?: number;
  };
};

/**
 * POST /order/202309/orders/search -- shop-level endpoint (needs
 * shop_cipher, unlike fetchAuthorizedShops), built primarily to prove the
 * signing algorithm holds up on a POST-with-body request (the
 * "authorization/shops" endpoint above is GET with no body, so it never
 * exercised signRequest()'s rawBody path). Not called by anything yet --
 * no order-sync job exists for TikTok Shop, same as Lazada's
 * fetchLazadaOrders existing in lazada-open-platform.ts before
 * syncLazadaOrders (commerce-sync.ts) did. Empty-object body ({}) is
 * intentional -- an unfiltered search, not a placeholder.
 */
export async function searchOrders(args: {
  accessToken: string;
  shopCipher: string;
  pageSize?: number;
}): Promise<TikTokShopOrdersSearchResponse> {
  const { appKey, appSecret } = requireAppCredentials();
  const apiPath = "/order/202309/orders/search";

  const params: Record<string, string> = {
    app_key: appKey,
    timestamp: String(Math.floor(Date.now() / 1000)),
    shop_cipher: args.shopCipher,
    page_size: String(args.pageSize ?? 10),
    sort_field: "create_time",
    sort_order: "DESC",
  };

  const rawBody = "{}";
  const sign = signRequest(apiPath, params, appSecret, rawBody);

  const url = new URL(`${BUSINESS_API_BASE}${apiPath}`);

  for (const [key, value] of Object.entries({ ...params, sign })) {
    url.searchParams.set(key, value);
  }

  const response = await fetch(url.toString(), {
    method: "POST",
    headers: {
      "x-tts-access-token": args.accessToken,
      "content-type": "application/json",
    },
    body: rawBody,
  });

  const body = (await response.json()) as TikTokShopOrdersSearchResponse;

  if (!response.ok || (body.code !== undefined && body.code !== 0)) {
    throw new TikTokShopApiError(
      typeof body?.message === "string"
        ? body.message
        : `TikTok Shop order search failed (${response.status})`,
      body,
    );
  }

  return body;
}
