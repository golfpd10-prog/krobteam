import { redactSensitiveFields } from "@/lib/redact-secrets";

// Thin fetch() wrapper over the Meta Graph API -- no SDK dependency
// (facebook-nodejs-business-sdk etc. are unnecessary for the handful of
// endpoints the Publishing Department MVP needs: OAuth token exchange,
// listing owned Pages, and posting a photo/video to one Page).
const GRAPH_API_VERSION = "v21.0";
const GRAPH_API_BASE = `https://graph.facebook.com/${GRAPH_API_VERSION}`;

export class FacebookGraphError extends Error {
  graphResponse?: unknown;
  // Agenda CMO auto-publish worker, Round 3 (2026-08-23): the HTTP status
  // and a coarse "what kind of failure was this" tag, both set at the
  // existing throw sites below -- purely additive metadata on the SAME
  // error class every caller (Post-now, manual retry, and now the
  // auto-publish worker) already catches, not a second copy of the
  // posting logic. See src/lib/provider-outcome-classification.ts for
  // what reads these fields.
  status?: number;
  kind?: "http_error" | "missing_id";

  constructor(
    message: string,
    graphResponse?: unknown,
    meta?: { status?: number; kind?: "http_error" | "missing_id" },
  ) {
    super(message);
    this.name = "FacebookGraphError";
    // Redacted at construction time -- same fix as LazadaApiError in
    // lazada-open-platform.ts, applied here defensively even though no
    // current caller here attaches a body containing a live access_token
    // (see redact-secrets.ts's top comment for the incident that prompted
    // auditing every external-API error class in this codebase, not just
    // the one that actually leaked).
    this.graphResponse = redactSensitiveFields(graphResponse);
    this.status = meta?.status;
    this.kind = meta?.kind;
  }
}

function requireAppCredentials(): {
  appId: string;
  appSecret: string;
} {
  const appId = process.env.FACEBOOK_APP_ID?.trim();
  const appSecret = process.env.FACEBOOK_APP_SECRET?.trim();

  if (!appId || !appSecret) {
    throw new FacebookGraphError(
      "FACEBOOK_APP_ID/FACEBOOK_APP_SECRET is not configured",
    );
  }

  return { appId, appSecret };
}

export function buildFacebookOAuthDialogUrl(args: {
  redirectUri: string;
  state: string;
}): string {
  const { appId } = requireAppCredentials();

  const params = new URLSearchParams({
    client_id: appId,
    redirect_uri: args.redirectUri,
    state: args.state,
    response_type: "code",
    // pages_read_engagement is used by fetchPageEngagementStats() below
    // (follower count shown on Company's "การเชื่อมต่อ" tab) -- do not
    // request it unless something actually calls that. Nothing else requested --
    // no ads, no messaging, no insights beyond follower count.
    scope:
      "pages_show_list,pages_manage_posts,pages_read_engagement",
  });

  return `https://www.facebook.com/${GRAPH_API_VERSION}/dialog/oauth?${params.toString()}`;
}

async function graphGet<T>(
  path: string,
  params: Record<string, string>,
): Promise<T> {
  const url = new URL(`${GRAPH_API_BASE}${path}`);

  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, value);
  }

  const response = await fetch(url.toString());
  const body = (await response.json()) as {
    error?: { message?: string };
  };

  if (!response.ok) {
    throw new FacebookGraphError(
      typeof body?.error?.message === "string"
        ? body.error.message
        : `Graph API request failed (${response.status})`,
      body,
      { status: response.status, kind: "http_error" },
    );
  }

  return body as T;
}

export async function exchangeCodeForUserToken(args: {
  code: string;
  redirectUri: string;
}): Promise<{ accessToken: string }> {
  const { appId, appSecret } = requireAppCredentials();

  const result = await graphGet<{ access_token: string }>(
    "/oauth/access_token",
    {
      client_id: appId,
      client_secret: appSecret,
      redirect_uri: args.redirectUri,
      code: args.code,
    },
  );

  return { accessToken: result.access_token };
}

export async function exchangeForLongLivedUserToken(
  shortLivedToken: string,
): Promise<{ accessToken: string }> {
  const { appId, appSecret } = requireAppCredentials();

  const result = await graphGet<{ access_token: string }>(
    "/oauth/access_token",
    {
      grant_type: "fb_exchange_token",
      client_id: appId,
      client_secret: appSecret,
      fb_exchange_token: shortLivedToken,
    },
  );

  return { accessToken: result.access_token };
}

export type FacebookPage = {
  id: string;
  name: string;
  accessToken: string;
};

export async function fetchOwnedPages(
  userAccessToken: string,
): Promise<FacebookPage[]> {
  // Page access tokens returned here inherit the long-lived-ness of the
  // user token used to fetch them -- exchangeForLongLivedUserToken must
  // run first, or these expire in ~1-2h like the short-lived user token.
  const result = await graphGet<{
    data: {
      id: string;
      name: string;
      access_token: string;
    }[];
  }>("/me/accounts", { access_token: userAccessToken });

  return result.data.map((page) => ({
    id: page.id,
    name: page.name,
    accessToken: page.access_token,
  }));
}

export type TokenDebugInfo = {
  expiresAt: Date | null;
  isValid: boolean;
};

/**
 * Calls Graph API's /debug_token to find out when a token actually
 * expires, per Facebook's own bookkeeping -- used at connect-confirm time
 * (facebook/select/route.ts) to set social_accounts.expires_at. Page
 * tokens derived from a long-lived user token are the common case where
 * Facebook reports expires_at: 0 ("does not expire" from Facebook's side)
 * -- the caller is expected to apply our own 365-day retention policy in
 * that case, this function only reports what Facebook actually said.
 *
 * Uses the App Access Token (`{app-id}|{app-secret}`, a well-documented
 * Graph API literal format -- not a separate token that needs fetching)
 * to inspect the Page token, since a Page token cannot reliably inspect
 * itself.
 */
export async function debugToken(
  inputToken: string,
): Promise<TokenDebugInfo> {
  const { appId, appSecret } = requireAppCredentials();
  const appAccessToken = `${appId}|${appSecret}`;

  const result = await graphGet<{
    data: {
      expires_at?: number;
      is_valid?: boolean;
    };
  }>("/debug_token", {
    input_token: inputToken,
    access_token: appAccessToken,
  });

  const expiresAtUnix = result.data.expires_at;

  return {
    expiresAt:
      typeof expiresAtUnix === "number" &&
      expiresAtUnix > 0
        ? new Date(expiresAtUnix * 1000)
        : null,
    isValid: result.data.is_valid ?? true,
  };
}

export type PageEngagementStats = {
  fanCount: number | null;
  followersCount: number | null;
};

/**
 * fan_count is Meta's legacy "likes" metric and is being phased out for
 * newer Pages (often absent from the response); followers_count is the
 * current replacement. Fetch both and let the caller prefer whichever is
 * present -- this is the one endpoint that needs pages_read_engagement.
 */
export async function fetchPageEngagementStats(
  pageId: string,
  pageAccessToken: string,
): Promise<PageEngagementStats> {
  const result = await graphGet<{
    fan_count?: number;
    followers_count?: number;
  }>(`/${pageId}`, {
    fields: "fan_count,followers_count",
    access_token: pageAccessToken,
  });

  return {
    fanCount:
      typeof result.fan_count === "number"
        ? result.fan_count
        : null,
    followersCount:
      typeof result.followers_count === "number"
        ? result.followers_count
        : null,
  };
}

async function graphPostMultipart(args: {
  path: string;
  pageAccessToken: string;
  fileBuffer: Buffer;
  fileName: string;
  mimeType: string;
  sourceFieldName: string;
  captionFieldName: string;
  caption: string;
}): Promise<{ id: string }> {
  const form = new FormData();
  form.set("access_token", args.pageAccessToken);

  if (args.caption) {
    form.set(args.captionFieldName, args.caption);
  }

  const blob = new Blob(
    [new Uint8Array(args.fileBuffer)],
    { type: args.mimeType },
  );

  form.set(args.sourceFieldName, blob, args.fileName);

  const response = await fetch(
    `${GRAPH_API_BASE}${args.path}`,
    { method: "POST", body: form },
  );

  const body = (await response.json()) as {
    error?: { message?: string };
    id?: string;
  };

  if (!response.ok) {
    throw new FacebookGraphError(
      typeof body?.error?.message === "string"
        ? body.error.message
        : `Graph API publish failed (${response.status})`,
      body,
      { status: response.status, kind: "http_error" },
    );
  }

  if (typeof body.id !== "string") {
    throw new FacebookGraphError(
      "Graph API publish response missing post id",
      body,
      { status: response.status, kind: "missing_id" },
    );
  }

  return { id: body.id };
}

export async function postPhotoToPage(args: {
  pageId: string;
  pageAccessToken: string;
  fileBuffer: Buffer;
  fileName: string;
  mimeType: string;
  caption: string;
}): Promise<{ id: string }> {
  return graphPostMultipart({
    path: `/${args.pageId}/photos`,
    pageAccessToken: args.pageAccessToken,
    fileBuffer: args.fileBuffer,
    fileName: args.fileName,
    mimeType: args.mimeType,
    sourceFieldName: "source",
    captionFieldName: "caption",
    caption: args.caption,
  });
}

export async function postVideoToPage(args: {
  pageId: string;
  pageAccessToken: string;
  fileBuffer: Buffer;
  fileName: string;
  mimeType: string;
  caption: string;
}): Promise<{ id: string }> {
  // /{page-id}/videos uses "description", not "caption" -- the one field
  // name that differs from the photos endpoint.
  return graphPostMultipart({
    path: `/${args.pageId}/videos`,
    pageAccessToken: args.pageAccessToken,
    fileBuffer: args.fileBuffer,
    fileName: args.fileName,
    mimeType: args.mimeType,
    sourceFieldName: "source",
    captionFieldName: "description",
    caption: args.caption,
  });
}
