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
  // Lazada's own TOP-family `code` field (e.g. "141011"), when the
  // response carried one -- lets callers branch on a specific known error
  // (see LAZADA_REAUTH_REQUIRED_CODE/isLazadaReauthRequiredError below)
  // without re-parsing `response` or pattern-matching `message`.
  code?: string;

  constructor(message: string, response?: unknown, code?: string) {
    super(message);
    this.name = "LazadaApiError";
    // Redacted at construction time, not left to each console.error call
    // site to remember -- see redact-secrets.ts's top comment for the
    // incident this fixes. response is for debugging shape/error-code
    // mismatches, never for recovering a token from a log.
    this.response = redactSensitiveFields(response);
    this.code = code;
  }
}

// Confirmed against a real production failure (2026-08-24, Lazada TH
// seller, via /auth/token/refresh): Lazada rejects a refresh_token grant
// for some seller/app authorization combinations outright, with code
// "141011" and message "can only be authorized by market, not support
// refresh" -- this is a PERMANENT property of that grant, not a transient
// failure, so retrying refresh again next sync run just fails the same
// way forever until the Owner does a full OAuth re-authorization.
// isLazadaReauthRequiredError() also matches on the message text as a
// fallback in case Lazada ever returns this same condition under a
// different code -- both checks are conservative (only ever broaden which
// errors get the "please reconnect" treatment, never suppress a real
// error).
export const LAZADA_REAUTH_REQUIRED_CODE = "141011";

export function isLazadaReauthRequiredError(error: unknown): boolean {
  if (!(error instanceof LazadaApiError)) {
    return false;
  }

  return (
    error.code === LAZADA_REAUTH_REQUIRED_CODE ||
    /not support refresh/i.test(error.message)
  );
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

export type LazadaTokenResponse = {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  refresh_expires_in?: number;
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
      body.code,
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

/**
 * Rotates a stored refresh_token for a fresh access_token/refresh_token
 * pair. Called reactively by syncLazadaOrders() (src/lib/commerce-sync.ts)
 * when an API call's stored access_token has gone stale, and the caller
 * MUST persist the returned refresh_token immediately -- Lazada's refresh
 * tokens are single-use, so failing to save the new one strands the
 * connection needing a full reconnect.
 *
 * Domain UNCONFIRMED against a real expired token as of 2026-08-12: the
 * stored token for the shop this was built against was still valid
 * (expires ~2026-08-18), so the site-mismatch-vs-global question that bit
 * /seller/get (ticket #57704) couldn't be tested for real here the way
 * that one was. Tries the global AUTH_BASE first (matches
 * /auth/token/create, which IS confirmed global) and falls back to the
 * site-specific business host on any non-zero code. Watch for the "global
 * ... refresh failed" warning below the first time this actually runs
 * against a real expired token -- if it logs and then succeeds, this
 * fallback was necessary and should stay; if the first attempt always
 * succeeds, the fallback is dead code worth deleting later.
 */
export async function refreshAccessToken(args: {
  refreshToken: string;
  country: string | undefined;
}): Promise<{
  raw: LazadaTokenResponse;
  accessToken: string;
  refreshToken: string;
  country: string | undefined;
}> {
  const { appKey, appSecret } = requireAppCredentials();
  const apiPath = "/auth/token/refresh";

  async function attempt(base: string) {
    const params: Record<string, string> = {
      app_key: appKey,
      sign_method: "sha256",
      timestamp: String(Date.now()),
      refresh_token: args.refreshToken,
    };

    const sign = signRequest(apiPath, params, appSecret);
    const url = new URL(`${base}/rest${apiPath}`);

    for (const [key, value] of Object.entries({ ...params, sign })) {
      url.searchParams.set(key, value);
    }

    const response = await fetch(url.toString());
    const body = (await response.json()) as LazadaTokenResponse;

    return { response, body };
  }

  let { response, body } = await attempt(AUTH_BASE);
  let usedHost = AUTH_BASE;

  if (body.code && body.code !== "0") {
    console.warn(
      `refreshAccessToken: global ${AUTH_BASE} refresh failed (code=${body.code}, message=${body.message}), retrying against site-specific host`,
    );

    usedHost = getBusinessApiBase(args.country);
    ({ response, body } = await attempt(usedHost));
  }

  if (!response.ok || (body.code && body.code !== "0")) {
    throw new LazadaApiError(
      typeof body?.message === "string"
        ? body.message
        : `Lazada token refresh failed (${response.status})`,
      body,
      body.code,
    );
  }

  if (!body.access_token || !body.refresh_token) {
    throw new LazadaApiError(
      "Lazada token refresh response missing access_token/refresh_token",
      body,
    );
  }

  console.log(
    `refreshAccessToken: succeeded against ${usedHost === AUTH_BASE ? "global auth host" : "site-specific host"}`,
  );

  return {
    raw: body,
    accessToken: body.access_token,
    refreshToken: body.refresh_token,
    country: extractLazadaCountry(body) ?? args.country,
  };
}

// Confirmed against a real response (shop id=9, 2026-08-12): order-level
// status lives in `statuses` (an array -- Lazada orders can have
// per-item status divergence on partial shipment/cancellation, e.g.
// ["shipped"]), not a singular `status` field. `price` is the
// platform-computed order total (string, e.g. "129.00"), preferred over
// summing item_price client-side. /orders/get itself does NOT include
// line items -- see fetchLazadaOrderItems below.
export type LazadaOrderRow = {
  order_id: number;
  order_number?: number;
  created_at?: string;
  updated_at?: string;
  statuses?: string[];
  price?: string;
  // Lazada's own enum (COD/PROMPTPAY/PAY_LATER/MIXEDCARD/... -- see
  // orders.payment_method's column comment in the 20260814 migration for
  // the full confirmed value list) -- stored verbatim by commerce-sync.ts,
  // not normalized here.
  payment_method?: string;
  items_count?: number;
  customer_first_name?: string;
  customer_last_name?: string;
  address_shipping?: {
    phone?: string;
    phone2?: string;
    address1?: string;
    address2?: string;
    address3?: string;
    address4?: string;
    address5?: string;
    city?: string;
    post_code?: string;
  };
};

type LazadaOrdersGetResponse = {
  code?: string;
  message?: string;
  data?: {
    count?: number;
    countTotal?: number;
    orders?: LazadaOrderRow[];
  };
};

/**
 * /orders/get -- max 100 per page (limit), either created_after or
 * update_after is required by the endpoint. sort_by is derived from
 * whichever dateFilter.field is active so pagination walks a stable order
 * matching the filter in use.
 */
export async function fetchLazadaOrders(args: {
  accessToken: string;
  country: string | undefined;
  limit: number;
  offset: number;
  dateFilter: { field: "created_after" | "update_after"; value: string };
}): Promise<LazadaOrdersGetResponse> {
  const { appKey, appSecret } = requireAppCredentials();
  const apiPath = "/orders/get";
  const sortBy = args.dateFilter.field === "created_after" ? "created_at" : "updated_at";

  const params: Record<string, string> = {
    app_key: appKey,
    sign_method: "sha256",
    timestamp: String(Date.now()),
    access_token: args.accessToken,
    limit: String(args.limit),
    offset: String(args.offset),
    sort_by: sortBy,
    sort_direction: "ASC",
    [args.dateFilter.field]: args.dateFilter.value,
  };

  const sign = signRequest(apiPath, params, appSecret);
  const url = new URL(`${getBusinessApiBase(args.country)}/rest${apiPath}`);

  for (const [key, value] of Object.entries({ ...params, sign })) {
    url.searchParams.set(key, value);
  }

  const response = await fetch(url.toString());

  return (await response.json()) as LazadaOrdersGetResponse;
}

// Confirmed against a real response (shop id=9, 2026-08-12): there is NO
// `quantity` field anywhere -- a 2-unit line item comes back as two
// duplicate rows (same sku/shop_sku/name/variation/item_price, different
// order_item_id). Quantity must be derived by grouping rows on
// (shop_sku, variation) -- see buildOrderItems in commerce-sync.ts.
// buyer_id lives here (item level), not on the order row, and is the only
// stable per-customer id Lazada exposes. shipment_provider/tracking_code
// are the real courier/tracking fields -- also item-level, not order-level.
export type LazadaOrderItemRow = {
  order_item_id: number;
  order_id: number;
  name?: string;
  sku?: string;
  shop_sku?: string;
  variation?: string;
  item_price?: number;
  // The amount the buyer actually paid for this unit (item_price minus
  // vouchers) -- see orders.net_amount's column comment in the 20260814
  // migration and sumNetAmount() below for the confirmed field behavior.
  // Lazada returns this as either a number or a numeric string depending
  // on the response, hence the defensive typeof check in sumNetAmount().
  paid_price?: number | string;
  status?: string;
  buyer_id?: number;
  shipment_provider?: string;
  tracking_code?: string;
  // Confirmed against a real response (shop id=9, 2026-08-13): a real
  // CDN URL (th-live-01.slatic.net), same image the buyer saw when they
  // bought it. `sku` (not shop_sku, which is Lazada's own composite id)
  // is what should ever be matched against this app's own products.sku
  // -- see buildOrderItems/fillMissingItemImages in commerce-sync.ts and
  // commerce.ts.
  product_main_image?: string;
};

type LazadaOrderItemsGetResponse = {
  code?: string;
  message?: string;
  data?: {
    order_id: number;
    order_number?: number;
    order_items?: LazadaOrderItemRow[];
  }[];
};

/**
 * /orders/items/get (plural) -- the batch endpoint, up to 50 order_ids
 * per call (confirmed via Lazada's own doc, not yet needed to test the
 * 50-cap for real since no single sync page has hit it). Distinct from
 * the singular /order/items/get, which only takes one order_id and would
 * turn a 100-order page into 100 calls instead of ~2.
 */
export async function fetchLazadaOrderItems(args: {
  accessToken: string;
  country: string | undefined;
  orderIds: number[];
}): Promise<LazadaOrderItemsGetResponse> {
  const { appKey, appSecret } = requireAppCredentials();
  const apiPath = "/orders/items/get";

  const params: Record<string, string> = {
    app_key: appKey,
    sign_method: "sha256",
    timestamp: String(Date.now()),
    access_token: args.accessToken,
    order_ids: JSON.stringify(args.orderIds),
  };

  const sign = signRequest(apiPath, params, appSecret);
  const url = new URL(`${getBusinessApiBase(args.country)}/rest${apiPath}`);

  for (const [key, value] of Object.entries({ ...params, sign })) {
    url.searchParams.set(key, value);
  }

  const response = await fetch(url.toString());

  return (await response.json()) as LazadaOrderItemsGetResponse;
}

// Confirmed against a real response (shop id=9, 2026-08-13, 31 products):
// /products/get needs no extra permission beyond what /orders/get already
// uses -- same app_key, same access_token, code "0" came back on the
// first try. Each product's `skus` array is 1 entry for a product with no
// real variants (16/31 in the confirmed sample) or several (the rest, up
// to 8 seen) -- SellerSku is the seller's own per-SKU code (matches
// products.sku/product_variants.sku the same way order items do), SkuId
// is Lazada's own immutable numeric id (see product_variants.lazada_sku_id
// -- more durable than SellerSku for re-import matching, since SellerSku
// is seller-editable). saleProp carries the variant's option name(s)/
// value(s) as free-form key/value pairs (e.g. {"ตัวเลือก": "..."}), same
// shape buildVariantCombinations already flattens locally. Per-SKU Images
// exist but product_variants has no image column of its own (see
// fillMissingItemImages's comment in commerce.ts) -- only the top-level
// product.images[] (product-level, up to several) is stored, same
// "variant falls back to parent" convention already established. No
// Barcode field was present on any sku in the confirmed sample.
export type LazadaProductSkuRow = {
  SkuId: number;
  SellerSku?: string;
  Status?: string;
  price?: number;
  special_price?: number;
  quantity?: number;
  saleProp?: Record<string, string>;
  Images?: string[];
};

export type LazadaProductRow = {
  item_id: number;
  status?: string;
  primary_category?: number;
  images?: string[];
  attributes?: {
    name?: string;
    name_en?: string;
    description?: string;
    brand?: string;
  };
  skus?: LazadaProductSkuRow[];
};

type LazadaProductsGetResponse = {
  code?: string;
  message?: string;
  data?: {
    total_products?: number;
    products?: LazadaProductRow[];
  };
};

/**
 * /products/get -- the seller's product catalog (name/SKUs/images/price/
 * stock/Lazada ids), distinct from /orders/get's per-order snapshot.
 * `filter: "all"` (not just "live") so a paused/inactive listing still
 * shows up for import rather than silently vanishing. Paginated the same
 * shape as fetchLazadaOrders -- caller walks offset using the returned
 * total_products.
 */
export async function fetchLazadaProducts(args: {
  accessToken: string;
  country: string | undefined;
  limit: number;
  offset: number;
}): Promise<LazadaProductsGetResponse> {
  const { appKey, appSecret } = requireAppCredentials();
  const apiPath = "/products/get";

  const params: Record<string, string> = {
    app_key: appKey,
    sign_method: "sha256",
    timestamp: String(Date.now()),
    access_token: args.accessToken,
    filter: "all",
    limit: String(args.limit),
    offset: String(args.offset),
  };

  const sign = signRequest(apiPath, params, appSecret);
  const url = new URL(`${getBusinessApiBase(args.country)}/rest${apiPath}`);

  for (const [key, value] of Object.entries({ ...params, sign })) {
    url.searchParams.set(key, value);
  }

  const response = await fetch(url.toString());

  return (await response.json()) as LazadaProductsGetResponse;
}
