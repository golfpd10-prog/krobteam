import { redactSensitiveFields } from "@/lib/redact-secrets";

// Instagram API with Instagram Login (Standard Access, self-use only --
// 2026-08-17). Deliberately a SEPARATE base domain from
// facebook-graph.ts's graph.facebook.com -- confirmed live against
// Meta's own docs that every endpoint this file needs (refresh, media
// container, publish) lives under graph.instagram.com specifically for
// this product, not the older Facebook-Page-linked Instagram Graph API.
// No SDK dependency, same reasoning as facebook-graph.ts.
const IG_GRAPH_API_VERSION = "v21.0";
const IG_GRAPH_API_ROOT = "https://graph.instagram.com";
const IG_GRAPH_API_BASE = `${IG_GRAPH_API_ROOT}/${IG_GRAPH_API_VERSION}`;

export class InstagramGraphError extends Error {
  graphResponse?: unknown;
  // Agenda CMO auto-publish worker, Round 3 (2026-08-23): same purely
  // additive metadata as FacebookGraphError -- see that class's own
  // comment and src/lib/provider-outcome-classification.ts. "container"
  // kinds have no HTTP status of their own (they come from polling
  // getContainerStatus, not a failed request) -- status stays undefined
  // for those, the classifier keys off `kind` instead.
  status?: number;
  kind?: "http_error" | "missing_id" | "container_error" | "container_timeout";

  constructor(
    message: string,
    graphResponse?: unknown,
    meta?: {
      status?: number;
      kind?: "http_error" | "missing_id" | "container_error" | "container_timeout";
    },
  ) {
    super(message);
    this.name = "InstagramGraphError";
    // Same redaction-at-construction-time discipline as FacebookGraphError/
    // LazadaApiError -- see redact-secrets.ts's own incident writeup.
    this.graphResponse = redactSensitiveFields(graphResponse);
    this.status = meta?.status;
    this.kind = meta?.kind;
  }
}

async function graphGet<T>(
  url: string,
  params: Record<string, string>,
): Promise<T> {
  const target = new URL(url);

  for (const [key, value] of Object.entries(params)) {
    target.searchParams.set(key, value);
  }

  const response = await fetch(target.toString());
  const body = (await response.json()) as { error?: { message?: string } };

  if (!response.ok) {
    throw new InstagramGraphError(
      typeof body?.error?.message === "string"
        ? body.error.message
        : `Instagram Graph API request failed (${response.status})`,
      body,
      { status: response.status, kind: "http_error" },
    );
  }

  return body as T;
}

async function graphPost<T>(
  url: string,
  params: Record<string, string>,
): Promise<T> {
  const target = new URL(url);
  const form = new URLSearchParams(params);

  const response = await fetch(target.toString(), {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: form.toString(),
  });

  const body = (await response.json()) as {
    error?: { message?: string };
    id?: string;
  };

  if (!response.ok) {
    throw new InstagramGraphError(
      typeof body?.error?.message === "string"
        ? body.error.message
        : `Instagram Graph API request failed (${response.status})`,
      body,
      { status: response.status, kind: "http_error" },
    );
  }

  return body as T;
}

export type RefreshedToken = {
  accessToken: string;
  expiresInSeconds: number;
};

/**
 * GET https://graph.instagram.com/refresh_access_token?grant_type=
 * ig_refresh_token&access_token=... -- confirmed live against Meta's own
 * docs (2026-08-17), not the exploratory-reverse-engineering situation
 * Kling/Lazada needed. The current token must be at least 24h old and
 * not yet expired -- Instagram rejects a too-fresh refresh attempt with
 * a real error, which the caller (the refresh cron) is expected to log
 * and skip rather than treat as fatal, since it just means "nothing to
 * do yet." A successful refresh extends validity 60 days from the
 * moment of refresh, not from original issuance.
 */
export async function refreshLongLivedToken(
  currentToken: string,
): Promise<RefreshedToken> {
  // No version segment on this specific endpoint -- confirmed live
  // against Meta's own docs (2026-08-17): unversioned
  // graph.instagram.com/refresh_access_token, unlike every other
  // endpoint in this file which does include IG_GRAPH_API_VERSION.
  const result = await graphGet<{
    access_token: string;
    token_type?: string;
    expires_in: number;
  }>(`${IG_GRAPH_API_ROOT}/refresh_access_token`, {
    grant_type: "ig_refresh_token",
    access_token: currentToken,
  });

  return {
    accessToken: result.access_token,
    expiresInSeconds: result.expires_in,
  };
}

export type InstagramAccountInfo = {
  id: string;
  username: string;
};

/**
 * Cheap, non-destructive validity check + the real IG username (used as
 * the "page_name" equivalent for display) -- GET /me works with the IG
 * user's own access_token, unlike Facebook's Page-token model where a
 * separate app access token is needed to inspect a Page token.
 *
 * IMPORTANT -- account ID discrepancy (confirmed live, 2026-08-17): the
 * `id` this returns is the account's canonical ID under THIS specific
 * API surface (Instagram API with Instagram Login, graph.instagram.com).
 * It is NOT the same value as an "Instagram Business Account ID"
 * obtained the older way, via a Facebook Page's
 * instagram_business_account field (graph.facebook.com) -- for the real
 * krobteam account, that older-style ID is 17841439074360135, while this
 * endpoint reports 28544909501768964. Both IDs resolve successfully via
 * GET against graph.instagram.com (Meta aliases them to the same
 * account), but only the ID this function returns is guaranteed correct
 * for calls made under this product going forward -- always use THIS
 * one (stored as social_accounts.page_id) for createMediaContainer/
 * publishMediaContainer/etc., never a business-account ID sourced from
 * the Facebook-Page-linked flow, even though it happens to work today.
 */
export async function fetchInstagramAccountInfo(
  accessToken: string,
): Promise<InstagramAccountInfo> {
  const result = await graphGet<{ id: string; username: string }>(
    `${IG_GRAPH_API_BASE}/me`,
    { fields: "id,username", access_token: accessToken },
  );

  return { id: result.id, username: result.username };
}

export type CreateContainerInput = {
  igUserId: string;
  accessToken: string;
  caption: string;
} & (
  | { kind: "image"; imageUrl: string }
  | { kind: "video"; videoUrl: string }
);

/**
 * POST /{ig-user-id}/media -- Instagram fetches the media itself from
 * image_url/video_url (unlike Facebook's direct multipart byte upload),
 * so the URL passed here MUST be publicly reachable from Instagram's
 * servers, not just from this app -- callers must resolve the app's own
 * /media/... path to an absolute URL first (see getAppUrl, same
 * requirement Kling's Elements feature had, src/lib/kling-video-creator.ts).
 * Returns a creation_id, not a published post -- publishMediaContainer
 * is a separate, required second step.
 */
export async function createMediaContainer(
  input: CreateContainerInput,
): Promise<{ id: string }> {
  const params: Record<string, string> = {
    access_token: input.accessToken,
    caption: input.caption,
  };

  if (input.kind === "image") {
    params.image_url = input.imageUrl;
  } else {
    params.video_url = input.videoUrl;
    params.media_type = "REELS";
  }

  const result = await graphPost<{ id?: string }>(
    `${IG_GRAPH_API_BASE}/${input.igUserId}/media`,
    params,
  );

  if (!result.id) {
    throw new InstagramGraphError(
      "Instagram media container creation returned no id",
      result,
      { kind: "missing_id" },
    );
  }

  return { id: result.id };
}

export type ContainerStatusCode =
  | "EXPIRED"
  | "ERROR"
  | "FINISHED"
  | "IN_PROGRESS"
  | "PUBLISHED";

export async function getContainerStatus(
  containerId: string,
  accessToken: string,
): Promise<ContainerStatusCode> {
  const result = await graphGet<{ status_code: ContainerStatusCode }>(
    `${IG_GRAPH_API_BASE}/${containerId}`,
    { fields: "status_code", access_token: accessToken },
  );

  return result.status_code;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Meta's own guidance: check once/min for up to 5 min. Images are
// typically ready near-instantly (no real transcoding needed), but this
// same helper is used for both -- polling once for an already-FINISHED
// image container just returns immediately, no extra latency in that
// case.
const CONTAINER_POLL_INTERVAL_MS = 60_000;
const CONTAINER_POLL_MAX_ATTEMPTS = 5;

export async function waitForContainerReady(
  containerId: string,
  accessToken: string,
): Promise<void> {
  for (let attempt = 0; attempt < CONTAINER_POLL_MAX_ATTEMPTS; attempt += 1) {
    const status = await getContainerStatus(containerId, accessToken);

    if (status === "FINISHED") {
      return;
    }

    if (status === "ERROR" || status === "EXPIRED") {
      throw new InstagramGraphError(
        `Instagram media container ${containerId} entered status ${status}`,
        { containerId, status },
        { kind: "container_error" },
      );
    }

    if (attempt < CONTAINER_POLL_MAX_ATTEMPTS - 1) {
      await sleep(CONTAINER_POLL_INTERVAL_MS);
    }
  }

  // Ran out of polling attempts without a terminal status -- Instagram
  // may still be processing (or may have failed) the container; this
  // function genuinely cannot tell which. Deliberately distinct from
  // "container_error" above (a confirmed ERROR/EXPIRED status IS a
  // definitive answer) -- see provider-outcome-classification.ts, which
  // treats "container_error" as a confirmed failure and
  // "container_timeout" as ambiguous.
  throw new InstagramGraphError(
    `Instagram media container ${containerId} did not finish processing within ${(CONTAINER_POLL_MAX_ATTEMPTS * CONTAINER_POLL_INTERVAL_MS) / 1000}s`,
    { containerId },
    { kind: "container_timeout" },
  );
}

/**
 * POST /{ig-user-id}/media_publish -- the actual publish step. Caller
 * must have already confirmed the container's status_code is FINISHED
 * (waitForContainerReady) before calling this for anything beyond a
 * trivial image, or Instagram rejects the publish attempt.
 */
export async function publishMediaContainer(args: {
  igUserId: string;
  accessToken: string;
  creationId: string;
}): Promise<{ id: string }> {
  const result = await graphPost<{ id?: string }>(
    `${IG_GRAPH_API_BASE}/${args.igUserId}/media_publish`,
    { access_token: args.accessToken, creation_id: args.creationId },
  );

  if (!result.id) {
    throw new InstagramGraphError(
      "Instagram media_publish returned no id",
      result,
    );
  }

  return { id: result.id };
}
