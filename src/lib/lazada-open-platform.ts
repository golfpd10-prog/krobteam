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
  };
}
