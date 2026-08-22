import { redactSensitiveFields } from "@/lib/redact-secrets";

// TikTok Content Posting API + Login Kit -- "Connect TikTok" in Studio.
// Fully independent of tiktok-shop.ts/tiktok-shop-open-platform.ts: a
// different TikTok for Developers app, different client key/secret
// (TIKTOK_CONTENT_CLIENT_KEY/SECRET, not TIKTOK_APP_KEY/SECRET), different
// scopes (user.info.basic, video.upload), no shared code path.
//
// CORRECTION (2026-09-02): the earlier assumption here -- "no separate
// sandbox host, sandbox vs. production is just a Target-User restriction
// TikTok enforces, same credentials either way" -- was wrong. Confirmed
// via a real unauthorized_client error against this app: TikTok Sandbox
// mode issues its OWN client_key/client_secret pair, entirely separate
// from the app's Production pair, not merely a restricted view of the
// same one. TIKTOK_CONTENT_USE_SANDBOX picks which pair every one of
// this module's three credentialed calls (authorize URL, code exchange,
// refresh) uses -- see requireCredentials() below, the single place this
// is decided so the three calls can never drift onto different pairs.
// API host/endpoints are still shared (only the credential PAIR differs),
// so AUTHORIZE_URL/TOKEN_URL/API_BASE below are unaffected.
const AUTHORIZE_URL = "https://www.tiktok.com/v2/auth/authorize/";
const TOKEN_URL = "https://open.tiktokapis.com/v2/oauth/token/";
const API_BASE = "https://open.tiktokapis.com/v2";

export class TikTokContentError extends Error {
  status?: number;
  tiktokErrorCode?: string;
  response?: unknown;

  constructor(
    message: string,
    response?: unknown,
    meta?: { status?: number; tiktokErrorCode?: string },
  ) {
    super(message);
    this.name = "TikTokContentError";
    // Same discipline as FacebookGraphError/InstagramGraphError/
    // LazadaApiError -- see redact-secrets.ts's top comment for the
    // incident that made this mandatory for every external-API error
    // class in this codebase.
    this.response = redactSensitiveFields(response);
    this.status = meta?.status;
    this.tiktokErrorCode = meta?.tiktokErrorCode;
  }
}

// Default true ("for now", per the Owner) -- an unset/missing var means
// sandbox, not production, so a misconfigured deploy fails closed toward
// the credential pair that can only ever reach Target-User test accounts
// rather than the one that can post to real sellers' TikTok accounts.
// Only the literal string "false" (case-insensitive) opts into production.
function useSandboxCredentials(): boolean {
  return process.env.TIKTOK_CONTENT_USE_SANDBOX?.trim().toLowerCase() !== "false";
}

function requireCredentials(): { clientKey: string; clientSecret: string } {
  const sandbox = useSandboxCredentials();

  const clientKey = (
    sandbox
      ? process.env.TIKTOK_CONTENT_SANDBOX_CLIENT_KEY
      : process.env.TIKTOK_CONTENT_CLIENT_KEY
  )?.trim();
  const clientSecret = (
    sandbox
      ? process.env.TIKTOK_CONTENT_SANDBOX_CLIENT_SECRET
      : process.env.TIKTOK_CONTENT_CLIENT_SECRET
  )?.trim();

  if (!clientKey || !clientSecret) {
    const prefix = sandbox ? "TIKTOK_CONTENT_SANDBOX_CLIENT" : "TIKTOK_CONTENT_CLIENT";

    throw new TikTokContentError(
      `${prefix}_KEY/${prefix}_SECRET is not configured (TIKTOK_CONTENT_USE_SANDBOX=${sandbox})`,
    );
  }

  return { clientKey, clientSecret };
}

export function buildTikTokContentOAuthDialogUrl(args: {
  redirectUri: string;
  state: string;
}): string {
  const { clientKey } = requireCredentials();

  const params = new URLSearchParams({
    client_key: clientKey,
    redirect_uri: args.redirectUri,
    state: args.state,
    response_type: "code",
    // Draft-to-inbox only in this phase -- no Direct Post, so no
    // video.publish scope requested.
    scope: "user.info.basic,video.upload",
  });

  return `${AUTHORIZE_URL}?${params.toString()}`;
}

type TokenResponse = {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  refresh_expires_in?: number;
  open_id?: string;
  error?: string;
  error_description?: string;
};

export type TikTokTokenResult = {
  accessToken: string;
  refreshToken: string;
  openId: string;
  // Seconds from now, per TikTok's own response -- caller converts to an
  // absolute Date. Access tokens are short-lived (~24h); refresh tokens
  // are long-lived (~365 days) but rotate on every use.
  expiresInSeconds: number;
  refreshExpiresInSeconds: number;
};

async function postForm(
  url: string,
  body: Record<string, string>,
): Promise<TokenResponse> {
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      "Cache-Control": "no-cache",
    },
    body: new URLSearchParams(body).toString(),
  });

  const json = (await response.json()) as TokenResponse;

  if (!response.ok || json.error) {
    throw new TikTokContentError(
      json.error_description || json.error || `TikTok token request failed (${response.status})`,
      json,
      { status: response.status, tiktokErrorCode: json.error },
    );
  }

  return json;
}

function toTokenResult(json: TokenResponse): TikTokTokenResult {
  if (!json.access_token || !json.refresh_token || !json.open_id) {
    throw new TikTokContentError(
      "TikTok token response missing access_token/refresh_token/open_id",
      json,
    );
  }

  return {
    accessToken: json.access_token,
    refreshToken: json.refresh_token,
    openId: json.open_id,
    expiresInSeconds: json.expires_in ?? 0,
    refreshExpiresInSeconds: json.refresh_expires_in ?? 0,
  };
}

export async function exchangeCodeForTikTokToken(args: {
  code: string;
  redirectUri: string;
}): Promise<TikTokTokenResult> {
  const { clientKey, clientSecret } = requireCredentials();

  const json = await postForm(TOKEN_URL, {
    client_key: clientKey,
    client_secret: clientSecret,
    code: args.code,
    grant_type: "authorization_code",
    redirect_uri: args.redirectUri,
  });

  return toTokenResult(json);
}

// Called by the refresh cron (refresh-tiktok-content-token/route.ts)
// before the access token's 24h expiry. TikTok returns a NEW
// refresh_token every time -- the caller must persist it (overwriting the
// old one), not just the new access_token, or the next refresh will fail
// with an already-consumed refresh_token.
export async function refreshTikTokToken(
  refreshToken: string,
): Promise<TikTokTokenResult> {
  const { clientKey, clientSecret } = requireCredentials();

  const json = await postForm(TOKEN_URL, {
    client_key: clientKey,
    client_secret: clientSecret,
    grant_type: "refresh_token",
    refresh_token: refreshToken,
  });

  return toTokenResult(json);
}

async function apiPost<T>(
  path: string,
  accessToken: string,
  body: Record<string, unknown>,
): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json; charset=UTF-8",
    },
    body: JSON.stringify(body),
  });

  const json = (await response.json()) as {
    data?: T;
    error?: { code?: string; message?: string; log_id?: string };
  };

  const errorCode = json.error?.code;

  if (!response.ok || (errorCode && errorCode !== "ok")) {
    throw new TikTokContentError(
      json.error?.message || `TikTok API request failed (${response.status})`,
      json,
      { status: response.status, tiktokErrorCode: errorCode },
    );
  }

  return json.data as T;
}

export type TikTokUserInfo = {
  openId: string;
  displayName: string;
  avatarUrl: string | null;
};

export async function fetchTikTokUserInfo(
  accessToken: string,
): Promise<TikTokUserInfo> {
  const response = await fetch(
    `${API_BASE}/user/info/?fields=open_id,display_name,avatar_url`,
    { headers: { Authorization: `Bearer ${accessToken}` } },
  );

  const json = (await response.json()) as {
    data?: {
      user?: { open_id?: string; display_name?: string; avatar_url?: string };
    };
    error?: { code?: string; message?: string };
  };

  const user = json.data?.user;
  const errorCode = json.error?.code;

  if (!response.ok || (errorCode && errorCode !== "ok") || !user?.open_id || !user.display_name) {
    throw new TikTokContentError(
      json.error?.message || `TikTok user/info request failed (${response.status})`,
      json,
      { status: response.status, tiktokErrorCode: errorCode },
    );
  }

  return {
    openId: user.open_id,
    displayName: user.display_name,
    avatarUrl: user.avatar_url ?? null,
  };
}

// TikTok requires this pre-check before every single post attempt (not
// just at connect time) -- creator_info can change between posts (privacy
// options, whether the creator disabled duet/stitch, an unaudited app's
// max post duration). This phase doesn't act on most of these fields
// (draft-to-inbox has no post_info at all -- see initInboxVideoUpload
// below), but the call itself is still mandatory per TikTok's own docs,
// and a non-ok response here is the first place an unauthorized/expired
// token or a creator who revoked access shows up.
export async function queryCreatorInfo(
  accessToken: string,
): Promise<{ creatorUsername: string; creatorNickname: string }> {
  const data = await apiPost<{
    creator_username?: string;
    creator_nickname?: string;
  }>("/post/publish/creator_info/query/", accessToken, {});

  return {
    creatorUsername: data.creator_username ?? "",
    creatorNickname: data.creator_nickname ?? "",
  };
}

export type InboxVideoInitResult = {
  publishId: string;
  uploadUrl: string | null;
};

// Draft-to-inbox upload (video.upload scope) -- NOT Direct Post. Lands in
// the creator's TikTok inbox for them to review/edit/post themselves
// inside the TikTok app; no post_info (title/privacy_level/duet/stitch)
// is sent because inbox uploads don't publish anything themselves.
//
// FILE_UPLOAD only (see this module's own top comment for why: PULL_FROM_
// URL needs confirmed domain verification, not yet confirmed as of this
// build). TikTok requires chunk_size between 5MB-64MB and, for a single
// chunk, video_size === chunk_size with total_chunk_count = 1 -- valid
// for any file up to 64MB. This app's own publish route already caps
// uploads at 50MB (MAX_FILE_SIZE in publishing/post/route.ts), so every
// call here is always single-chunk; multi-chunk upload is intentionally
// not implemented since nothing in this codebase can produce a file large
// enough to need it.
export async function initInboxVideoUpload(args: {
  accessToken: string;
  videoSizeBytes: number;
}): Promise<InboxVideoInitResult> {
  const data = await apiPost<{
    publish_id?: string;
    upload_url?: string;
  }>("/post/publish/inbox/video/init/", args.accessToken, {
    source_info: {
      source: "FILE_UPLOAD",
      video_size: args.videoSizeBytes,
      chunk_size: args.videoSizeBytes,
      total_chunk_count: 1,
    },
  });

  if (!data.publish_id || !data.upload_url) {
    throw new TikTokContentError(
      "TikTok inbox video/init response missing publish_id/upload_url",
      data,
    );
  }

  return { publishId: data.publish_id, uploadUrl: data.upload_url };
}

// PUT the whole file as a single chunk to the upload_url video/init
// returned -- see initInboxVideoUpload's comment for the single-chunk
// constraint this relies on.
export async function uploadVideoChunk(args: {
  uploadUrl: string;
  fileBuffer: Buffer;
  mimeType: string;
}): Promise<void> {
  const response = await fetch(args.uploadUrl, {
    method: "PUT",
    headers: {
      "Content-Type": args.mimeType,
      "Content-Length": String(args.fileBuffer.byteLength),
      "Content-Range": `bytes 0-${args.fileBuffer.byteLength - 1}/${args.fileBuffer.byteLength}`,
    },
    body: new Uint8Array(args.fileBuffer),
  });

  if (!response.ok) {
    const bodyText = await response.text().catch(() => "");

    throw new TikTokContentError(
      `TikTok video chunk upload failed (${response.status}): ${bodyText}`,
      undefined,
      { status: response.status },
    );
  }
}

type PublishStatusResponse = {
  status?: string;
  fail_reason?: string;
};

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Same poll-with-cap shape as instagram-graph.ts's waitForContainerReady
// -- TERMINAL_SUCCESS/TERMINAL_FAILURE are confirmed outcomes;running out
// of attempts is a distinct "still don't know" outcome the caller (
// publishing-job.ts) surfaces differently, same as Instagram's
// container_timeout vs container_error split.
const PUBLISH_STATUS_POLL_INTERVAL_MS = 3_000;
const PUBLISH_STATUS_POLL_MAX_ATTEMPTS = 20;

export async function waitForInboxVideoResolved(args: {
  accessToken: string;
  publishId: string;
}): Promise<void> {
  for (
    let attempt = 0;
    attempt < PUBLISH_STATUS_POLL_MAX_ATTEMPTS;
    attempt += 1
  ) {
    const data = await apiPost<PublishStatusResponse>(
      "/post/publish/status/fetch/",
      args.accessToken,
      { publish_id: args.publishId },
    );

    // SEND_TO_USER_INBOX is the terminal success state for an inbox
    // (draft) upload -- distinct from PUBLISH_COMPLETE, which only
    // applies to Direct Post.
    if (data.status === "SEND_TO_USER_INBOX") {
      return;
    }

    if (data.status === "FAILED") {
      throw new TikTokContentError(
        `TikTok inbox video upload ${args.publishId} failed: ${data.fail_reason ?? "unknown reason"}`,
        data,
        { tiktokErrorCode: "publish_failed" },
      );
    }

    if (attempt < PUBLISH_STATUS_POLL_MAX_ATTEMPTS - 1) {
      await sleep(PUBLISH_STATUS_POLL_INTERVAL_MS);
    }
  }

  throw new TikTokContentError(
    `TikTok inbox video upload ${args.publishId} did not resolve within ${(PUBLISH_STATUS_POLL_MAX_ATTEMPTS * PUBLISH_STATUS_POLL_INTERVAL_MS) / 1000}s`,
    { publishId: args.publishId },
    { tiktokErrorCode: "publish_timeout" },
  );
}
