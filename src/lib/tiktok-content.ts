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
function isSandboxModeEnabled(): boolean {
  return process.env.TIKTOK_CONTENT_USE_SANDBOX?.trim().toLowerCase() !== "false";
}

function requireCredentials(): { clientKey: string; clientSecret: string } {
  const sandbox = isSandboxModeEnabled();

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

// CORRECTION (2026-09-03): this was originally called unconditionally
// before every TikTok post, on the mistaken belief that TikTok requires
// it as a pre-check for every Content Posting API flow. It doesn't --
// confirmed against TikTok's own docs, this endpoint is scoped to
// video.publish specifically (it renders the Direct Post "Export to
// TikTok" privacy/duet/stitch options screen before a PUBLIC post), and
// TikTok's own draft-to-inbox guide never calls it, going straight to
// video/init. publishing-job.ts's draft-to-inbox flow no longer calls
// this -- an app holding only video.upload scope (no Direct Post) gets
// scope_not_authorized here on every single call, unconditionally,
// regardless of consent or token freshness (root-caused live, see that
// file's own comment). Kept here, unused for now, for a future Direct
// Post (video.publish) flow, which is the one case this genuinely is a
// required pre-check for.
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

// TikTok's own hard ceiling for a single video via the Content Posting
// API (FILE_UPLOAD or PULL_FROM_URL) -- confirmed against TikTok's Media
// Transfer Guide, 2026-09-03. Not enforced here as a throw -- this app's
// own MAX_FILE_SIZE (publishing/post/route.ts) is far below it (200MB),
// so TikTok's 4GB ceiling is never actually the binding constraint;
// exported only so a future caller can reference the real number instead
// of a guess if that app-level cap is ever raised again.
export const TIKTOK_MAX_VIDEO_SIZE_BYTES = 4 * 1024 * 1024 * 1024;

const MIN_CHUNK_SIZE_BYTES = 5 * 1024 * 1024;
const MAX_CHUNK_SIZE_BYTES = 64 * 1024 * 1024;

type ChunkPlan = { chunkSize: number; totalChunkCount: number };

// TikTok's own chunking rules (Media Transfer Guide): each chunk must be
// 5MB-64MB, except the final chunk, which may run up to 128MB to absorb
// the remainder (the 5MB MINIMUM still applies to the final chunk too --
// the exception only relaxes the upper bound); a video no larger than
// one chunk (<=64MB, not just the <5MB some third-party guides describe)
// is uploaded whole, as a single chunk equal to the video's own size.
//
// CORRECTION (2026-09-03): the original version of this function used
// Math.floor() here, on the (wrong) assumption that total_chunk_count
// would always come out >=2 in this branch. It doesn't, whenever
// videoSizeBytes falls in (chunkSize, 2*chunkSize) -- e.g. a 88.4MB
// file: floor(92,714,927 / 67,108,864) = 1, which collided with (but
// didn't satisfy) the single-whole-chunk case above: chunk_size was
// still declared as 67,108,864 while the real file is 92,714,927 bytes.
// TikTok rejected the resulting init call with "The chunk size is
// invalid" -- root-caused live against that exact failing request.
// Math.ceil() is the correct formula; verified by hand against several
// sizes (video/init did not exist to unit-test against, so no automated
// test was added for this one pure function -- see this commit's own
// message for the by-hand verification table).
function planChunks(videoSizeBytes: number): ChunkPlan {
  if (videoSizeBytes <= MAX_CHUNK_SIZE_BYTES) {
    return { chunkSize: videoSizeBytes, totalChunkCount: 1 };
  }

  let totalChunkCount = Math.ceil(videoSizeBytes / MAX_CHUNK_SIZE_BYTES);
  const remainder = videoSizeBytes - (totalChunkCount - 1) * MAX_CHUNK_SIZE_BYTES;

  // A too-small final chunk (e.g. a 68MB file naively splits into
  // 64MB + 4MB, and 4MB < TikTok's 5MB floor) is folded into the
  // second-to-last chunk instead -- one fewer chunk, whose new final
  // chunk (remainder + one more MAX_CHUNK_SIZE_BYTES) is always well
  // under TikTok's 128MB final-chunk ceiling. videoSizeBytes >
  // MAX_CHUNK_SIZE_BYTES here (the <= case already returned above), so
  // Math.ceil() always starts this at >=2 -- this can only bring it down
  // to >=1, never to/below 0.
  if (remainder < MIN_CHUNK_SIZE_BYTES) {
    totalChunkCount -= 1;
  }

  if (totalChunkCount === 1) {
    // Collapsed to a single chunk by the merge above -- same rule as the
    // <=64MB branch: total_chunk_count = 1 requires chunk_size to equal
    // the video's exact byte size, not the 64MB constant.
    return { chunkSize: videoSizeBytes, totalChunkCount: 1 };
  }

  return { chunkSize: MAX_CHUNK_SIZE_BYTES, totalChunkCount };
}

export type InboxVideoInitResult = {
  publishId: string;
  uploadUrl: string | null;
  chunkSize: number;
  totalChunkCount: number;
};

// Draft-to-inbox upload (video.upload scope) -- NOT Direct Post. Lands in
// the creator's TikTok inbox for them to review/edit/post themselves
// inside the TikTok app; no post_info (title/privacy_level/duet/stitch)
// is sent because inbox uploads don't publish anything themselves.
//
// FILE_UPLOAD only (see this module's own top comment for why: PULL_FROM_
// URL needs confirmed domain verification, not yet confirmed as of this
// build).
export async function initInboxVideoUpload(args: {
  accessToken: string;
  videoSizeBytes: number;
}): Promise<InboxVideoInitResult> {
  const { chunkSize, totalChunkCount } = planChunks(args.videoSizeBytes);

  const data = await apiPost<{
    publish_id?: string;
    upload_url?: string;
  }>("/post/publish/inbox/video/init/", args.accessToken, {
    source_info: {
      source: "FILE_UPLOAD",
      video_size: args.videoSizeBytes,
      chunk_size: chunkSize,
      total_chunk_count: totalChunkCount,
    },
  });

  if (!data.publish_id || !data.upload_url) {
    throw new TikTokContentError(
      "TikTok inbox video/init response missing publish_id/upload_url",
      data,
    );
  }

  return {
    publishId: data.publish_id,
    uploadUrl: data.upload_url,
    chunkSize,
    totalChunkCount,
  };
}

// PUTs the file to the SAME upload_url video/init returned, split into
// exactly the chunkSize/totalChunkCount plan that call computed (via
// planChunks) -- TikTok expects every chunk of one upload session PUT to
// that one url, each scoped to its own byte range via Content-Range.
// Sequential, not parallel -- nothing here is latency-sensitive enough to
// justify the added complexity/risk of concurrent PUTs against the same
// upload session (a partial failure mid-chunk is also far easier to
// reason about/retry as a whole when chunks go out one at a time).
export async function uploadVideoChunks(args: {
  uploadUrl: string;
  fileBuffer: Buffer;
  mimeType: string;
  chunkSize: number;
  totalChunkCount: number;
}): Promise<void> {
  const totalSize = args.fileBuffer.byteLength;

  for (let index = 0; index < args.totalChunkCount; index += 1) {
    const start = index * args.chunkSize;
    // Last chunk absorbs whatever remains (see planChunks' own comment
    // for why that's always < 2*chunkSize) -- every other chunk is
    // exactly chunkSize.
    const isLastChunk = index === args.totalChunkCount - 1;
    const end = isLastChunk ? totalSize : start + args.chunkSize;
    const chunk = args.fileBuffer.subarray(start, end);

    const response = await fetch(args.uploadUrl, {
      method: "PUT",
      headers: {
        "Content-Type": args.mimeType,
        "Content-Length": String(chunk.byteLength),
        "Content-Range": `bytes ${start}-${end - 1}/${totalSize}`,
      },
      body: new Uint8Array(chunk),
    });

    if (!response.ok) {
      const bodyText = await response.text().catch(() => "");

      throw new TikTokContentError(
        `TikTok video chunk upload failed on chunk ${index + 1}/${args.totalChunkCount} (${response.status}): ${bodyText}`,
        undefined,
        { status: response.status },
      );
    }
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
