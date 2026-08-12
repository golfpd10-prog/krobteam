import { createHmac } from "node:crypto";

import { redactSensitiveFields } from "@/lib/redact-secrets";

// Thin fetch() wrapper over Lazada Open Platform's REST auth flow --
// mirrors facebook-graph.ts's shape (error class, requireAppCredentials(),
// a dialog-URL builder, a code-exchange function).
//
// CONFIRMED against a real registered app + a real seller authorization on
// 2026-08-11 (Owner's own Lazada TH account): the authorize dialog does
// echo `state` back, the /auth/token/create endpoint and HMAC-SHA256
// TOP-family signing below are correct, and `code: "0"` does mean success.
// The one thing that was wrong the first time round -- expecting a
// top-level `account_id` field that the real response never sends -- is
// fixed in exchangeCodeForToken() below (see its comment). Not yet
// confirmed: behavior for a seller with multiple country markets in one
// grant (country_user_info had exactly one entry in the confirmed case).
const AUTH_BASE = "https://auth.lazada.com";
const REST_API_PATH = "/auth/token/create";
// Lazada's business (non-auth) REST API gateway, distinct host from
// AUTH_BASE above -- and, unlike AUTH_BASE, site-specific: a token
// authorized against Thailand only works against api.lazada.co.th, not
// the global api.lazada.com. Confirmed the hard way (2026-08-11/12, this
// app's real TH token): api.lazada.com accepted the signed request but
// returned "InsufficientPermission" for /seller/get, which read like a
// permissions problem and sent us to Lazada support over ticket #57704 --
// support's answer was that /seller/get and /orders/get need the
// site-specific host matching the token's authorized country, confirmed
// by curl: the exact same token/signature against api.lazada.com now
// returns "IllegalAccessToken" (permission was in fact granted in the
// meantime) while api.lazada.co.th returns code "0" with real seller
// data. getBusinessApiBase() below picks the host from the token's own
// country_user_info instead of hardcoding one.
const BUSINESS_API_BASE_FALLBACK = "https://api.lazada.com";

// Lazada Open Platform's per-site business API hosts. Only the markets
// this app has reason to support are listed here (source: Lazada's public
// Open Platform docs) -- an unrecognized/missing country falls back to
// the global host above, which is wrong for any real seller but at least
// fails the same "InsufficientPermission/IllegalAccessToken"-shaped way
// this bug already did, rather than throwing somewhere unexpected.
const BUSINESS_API_BASE_BY_COUNTRY: Record<string, string> = {
  th: "https://api.lazada.co.th",
  sg: "https://api.lazada.sg",
  my: "https://api.lazada.com.my",
  vn: "https://api.lazada.vn",
  ph: "https://api.lazada.com.ph",
  id: "https://api.lazada.co.id",
};

/**
 * Resolves the business-API host for a seller's authorized country.
 * country is whatever exchangeCodeForToken()/a stored token's
 * country_user_info carries -- lowercased before lookup since Lazada's
 * own responses have been observed lowercase ("th") but nothing
 * guarantees that stays true. Exported so future call sites (e.g.
 * syncLazadaOrders() reading a stored token back out of connected_shops)
 * can reuse the same mapping instead of re-deriving it.
 */
export function getBusinessApiBase(country: string | undefined): string {
  if (!country) {
    return BUSINESS_API_BASE_FALLBACK;
  }

  return (
    BUSINESS_API_BASE_BY_COUNTRY[country.toLowerCase()] ??
    BUSINESS_API_BASE_FALLBACK
  );
}

/**
 * Pulls the authorized country out of a Lazada token response, whether
 * it's a fresh exchangeCodeForToken() result or a stored token's raw JSON
 * decrypted back out of connected_shops -- both shapes are the same
 * LazadaTokenResponse. Top-level `country` has been observed present on
 * real responses, but country_user_info[0].country is the field this
 * file already trusted for accountId (see exchangeCodeForToken), so it's
 * kept as the fallback rather than the other way around.
 */
export function extractLazadaCountry(
  raw: LazadaTokenResponse,
): string | undefined {
  return raw.country ?? raw.country_user_info?.[0]?.country;
}

export class LazadaApiError extends Error {
  response?: unknown;

  constructor(message: string, response?: unknown) {
    super(message);
    this.name = "LazadaApiError";
    // Redacted at construction time, not left to each console.error call
    // site to remember -- see redact-secrets.ts's top comment for the
    // incident this fixes. response is for debugging shape/error-code
    // mismatches, never for recovering a token from a log.
    this.response = redactSensitiveFields(response);
  }
}

function requireAppCredentials(): {
  appKey: string;
  appSecret: string;
} {
  const appKey = process.env.LAZADA_APP_KEY?.trim();
  const appSecret = process.env.LAZADA_APP_SECRET?.trim();

  if (!appKey || !appSecret) {
    throw new LazadaApiError(
      "LAZADA_APP_KEY/LAZADA_APP_SECRET is not configured",
    );
  }

  return { appKey, appSecret };
}

export function buildLazadaOAuthDialogUrl(args: {
  redirectUri: string;
  state: string;
}): string {
  const { appKey } = requireAppCredentials();

  const params = new URLSearchParams({
    response_type: "code",
    force_auth: "true",
    redirect_uri: args.redirectUri,
    client_id: appKey,
    state: args.state,
  });

  return `${AUTH_BASE}/oauth/authorize?${params.toString()}`;
}

// TOP-family request signing: sort every param (excluding `sign` itself)
// by key, concatenate as key+value pairs with no separator, prepend the
// API path, HMAC-SHA256 with app_secret, uppercase hex digest.
function signRequest(
  apiPath: string,
  params: Record<string, string>,
  appSecret: string,
): string {
  const sortedKeys = Object.keys(params).sort();
  const concatenated = sortedKeys
    .map((key) => `${key}${params[key]}`)
    .join("");

  return createHmac("sha256", appSecret)
    .update(apiPath + concatenated)
    .digest("hex")
    .toUpperCase();
}

type LazadaTokenResponse = {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  account?: string;
  account_id?: string;
  country?: string;
  country_user_info?: { country?: string; seller_id?: string }[];
  code?: string;
  message?: string;
};

export async function exchangeCodeForToken(args: {
  code: string;
}): Promise<{
  raw: LazadaTokenResponse;
  accountId: string;
  accessToken: string;
  shopName: string;
  country: string | undefined;
}> {
  const { appKey, appSecret } = requireAppCredentials();

  const params: Record<string, string> = {
    app_key: appKey,
    sign_method: "sha256",
    timestamp: String(Date.now()),
    code: args.code,
  };

  const sign = signRequest(REST_API_PATH, params, appSecret);

  const url = new URL(`${AUTH_BASE}/rest${REST_API_PATH}`);

  for (const [key, value] of Object.entries({ ...params, sign })) {
    url.searchParams.set(key, value);
  }

  const response = await fetch(url.toString());
  const body = (await response.json()) as LazadaTokenResponse;

  // Lazada's REST API reports errors via a `code` field in a 200 response
  // (not necessarily a non-2xx HTTP status) -- "0" means success, anything
  // else is an error per the TOP-family convention this endpoint follows.
  if (!response.ok || (body.code && body.code !== "0")) {
    throw new LazadaApiError(
      typeof body?.message === "string"
        ? body.message
        : `Lazada token exchange failed (${response.status})`,
      body,
    );
  }

  // Confirmed empirically against a real successful exchange (2026-08-11,
  // Owner's own Lazada TH seller account, request_id
  // 2140eb1017864283160821309): the endpoint/signing above are correct,
  // but the response never includes a top-level `account_id` -- only
  // `country_user_info[].seller_id`. The earlier version of this function
  // required top-level account_id and threw the real token away for every
  // real auth attempt. Falls back to the first entry since a seller
  // authorizing from one storefront click grants exactly one country's
  // access per grant in practice; a seller with multiple country markets
  // would need to reconnect once per market, same as Lazada's own console
  // treats it.
  const accountId =
    body.account_id ?? body.country_user_info?.[0]?.seller_id;

  if (!body.access_token || !accountId) {
    throw new LazadaApiError(
      "Lazada token response missing access_token/account_id",
      body,
    );
  }

  return {
    raw: body,
    accountId,
    accessToken: body.access_token,
    shopName: body.account ?? accountId,
    country: extractLazadaCountry(body),
  };
}

type LazadaSellerResponse = {
  code?: string;
  message?: string;
  // Confirmed 2026-08-12 against a real code:"0" response (once the
  // site-mismatch bug above was fixed): every field the earlier guess
  // expected at the top level actually lives one level down, under
  // `data`. name_company added since it's the only field that's an
  // actual company/legal name rather than a storefront display name.
  data?: {
    name?: string;
    short_code?: string;
    company?: string;
    seller_name?: string;
    name_company?: string;
  };
};

/**
 * Best-effort real shop name, to replace exchangeCodeForToken()'s
 * `account` fallback (usually the seller's login email, not a real shop
 * name -- see connected_shops.id=7's "pdlyo01@gmail.com" for the exact
 * problem this exists to fix). NEVER throws -- every failure path returns
 * null so a Seller API problem can never break the OAuth connect flow
 * itself; the caller falls back to the `account` value it already has.
 *
 * country picks the business-API host via getBusinessApiBase() -- pass
 * whatever exchangeCodeForToken() returned alongside this same token
 * (see ticket #57704: hitting the wrong site host is what earlier looked
 * like a permissions problem here, not an actual permissions problem).
 *
 * Response shape confirmed 2026-08-12 against a real code:"0" response
 * (Owner's TH seller, api.lazada.co.th, request_id
 * 210176f717865172261021786) once the site-mismatch bug was fixed --
 * `name` ("LYO_StoreTH") is a real storefront name, preferred over
 * `name_company` (the legal company name) for that reason.
 */
export async function fetchSellerName(
  accessToken: string,
  country: string | undefined,
): Promise<string | null> {
  let appKey: string;
  let appSecret: string;

  try {
    ({ appKey, appSecret } = requireAppCredentials());
  } catch {
    return null;
  }

  const apiPath = "/seller/get";
  const params: Record<string, string> = {
    app_key: appKey,
    timestamp: String(Date.now()),
    sign_method: "sha256",
    access_token: accessToken,
  };

  const sign = signRequest(apiPath, params, appSecret);
  const url = new URL(`${getBusinessApiBase(country)}/rest${apiPath}`);

  for (const [key, value] of Object.entries({ ...params, sign })) {
    url.searchParams.set(key, value);
  }

  let body: LazadaSellerResponse;

  try {
    const response = await fetch(url.toString());
    body = (await response.json()) as LazadaSellerResponse;
  } catch {
    return null;
  }

  if (body.code && body.code !== "0") {
    return null;
  }

  const data = body.data;
  const name =
    data?.name ?? data?.short_code ?? data?.company ?? data?.seller_name ?? data?.name_company;

  return typeof name === "string" && name.trim() ? name.trim() : null;
}
