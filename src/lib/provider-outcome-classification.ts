import { FacebookGraphError } from "@/lib/facebook-graph";
import { InstagramGraphError } from "@/lib/instagram-graph";

// Agenda CMO auto-publish worker, Round 3 (2026-08-23). Classifies a
// failed publishToChannel() call into the three-way split the
// architecture plan's §6 requires: a schedule may only auto-retry a
// CONFIRMED not-posted outcome, must never retry a confirmed permanent
// failure, and -- the case that actually matters for safety -- must
// never guess that an ambiguous outcome means "not posted", because
// guessing wrong risks a real duplicate post on the platform. When in
// doubt, this always resolves to "ambiguous", never "retriable".
export type PublishOutcomeClassification = "retriable" | "permanent" | "ambiguous";

// Meta error codes/types that reliably indicate an auth/permission
// problem (expired or revoked token, insufficient permission, page
// unpublished) rather than a transient issue -- confirmed against Meta's
// own published Graph API error-code documentation. Not exhaustive (Meta
// has many undocumented subcodes) -- anything not on this list falls
// through to "retriable" per the plan's explicit instruction ("a clean
// validation error from Meta... auto-retry eligible" -- decision 8 draws
// the permanent/retriable line specifically at auth/permission, nothing
// broader), capped at 3 attempts either way so a persistent non-auth
// error still stops retrying rather than looping forever.
const PERMANENT_OAUTH_ERROR_TYPES = new Set(["OAuthException"]);
const PERMANENT_ERROR_CODES = new Set([190, 200, 10]);
const PERMANENT_HTTP_STATUSES = new Set([401, 403, 404]);

type GraphErrorBody = {
  error?: {
    type?: string;
    code?: number;
    error_subcode?: number;
  };
};

function isPermanentGraphResponse(graphResponse: unknown): boolean {
  const body = graphResponse as GraphErrorBody | undefined;
  const error = body?.error;

  if (!error) {
    return false;
  }

  if (typeof error.type === "string" && PERMANENT_OAUTH_ERROR_TYPES.has(error.type)) {
    return true;
  }

  if (typeof error.code === "number" && PERMANENT_ERROR_CODES.has(error.code)) {
    return true;
  }

  return false;
}

/**
 * Classification table (this round's contribution -- no prior
 * classification of any kind existed in this codebase before Round 3;
 * FacebookGraphError/InstagramGraphError previously carried only a
 * message + raw response body, no HTTP status, no kind discriminator).
 *
 * | Signal                                                          | Classification |
 * |------------------------------------------------------------------|------------|
 * | Not a FacebookGraphError/InstagramGraphError at all (fetch() itself threw: connection reset, DNS failure, TLS error, AbortError/timeout) | ambiguous |
 * | HTTP error response, status 401/403/404, or `error.type === "OAuthException"`, or `error.code` in {190, 200, 10} | permanent |
 * | HTTP error response, any other status (400, 429, 5xx, etc.)     | retriable |
 * | `kind === "missing_id"` (2xx response, but no post id in body -- confirmed HTTP success, content of the response is malformed/incomplete) | ambiguous |
 * | `kind === "container_error"` (Instagram container reached ERROR/EXPIRED -- a confirmed terminal outcome from Instagram's own async processing) | permanent |
 * | `kind === "container_timeout"` (Instagram container polling exhausted with no terminal status -- genuinely unknown whether it ever finished) | ambiguous |
 *
 * Never guesses "not posted" from the absence of a response. A network
 * error or a timeout gives no information about whether the provider
 * received/processed the request, so it can never be safely retried
 * automatically -- see the architecture plan's §6, decision 8.
 */
export function classifyPublishError(error: unknown): PublishOutcomeClassification {
  if (error instanceof FacebookGraphError) {
    if (error.kind === "missing_id") {
      return "ambiguous";
    }

    if (error.kind === "http_error") {
      if (
        (typeof error.status === "number" && PERMANENT_HTTP_STATUSES.has(error.status)) ||
        isPermanentGraphResponse(error.graphResponse)
      ) {
        return "permanent";
      }

      return "retriable";
    }

    // A FacebookGraphError with neither kind set (e.g. missing app
    // credentials, thrown before any HTTP call was even made) -- no
    // provider interaction happened at all, so this is definitively NOT
    // ambiguous about what the provider did (it did nothing) and not
    // something a retry could ever fix either -- permanent.
    return "permanent";
  }

  if (error instanceof InstagramGraphError) {
    if (error.kind === "missing_id" || error.kind === "container_timeout") {
      return "ambiguous";
    }

    if (error.kind === "container_error") {
      return "permanent";
    }

    if (error.kind === "http_error") {
      if (
        (typeof error.status === "number" && PERMANENT_HTTP_STATUSES.has(error.status)) ||
        isPermanentGraphResponse(error.graphResponse)
      ) {
        return "permanent";
      }

      return "retriable";
    }

    return "permanent";
  }

  // Anything else -- a raw network-level exception from fetch() itself
  // (connection reset, DNS failure, TLS error, AbortError from a
  // timeout), or any other unexpected throw -- carries no confirmation
  // either way from the provider. Always ambiguous, never guessed as
  // retriable.
  return "ambiguous";
}
