import { FacebookGraphError } from "@/lib/facebook-graph";
import { InstagramGraphError } from "@/lib/instagram-graph";

// Agenda CMO auto-publish worker, Round 3 (2026-08-23), corrective audit
// (2026-08-24): classifies a failed publishToChannel() call into the
// three-way split the architecture plan's §6 requires. A schedule may
// only auto-retry a CONFIRMED not-posted outcome, must never retry a
// confirmed permanent failure, and -- the case that actually matters for
// safety -- must never guess that an ambiguous outcome means "not
// posted", because guessing wrong risks a real duplicate post on the
// platform. When in doubt, this always resolves to "ambiguous", never
// "retriable".
export type PublishOutcomeClassification = "retriable" | "permanent" | "ambiguous";

// Meta error codes that reliably indicate a rate-limit/throttling
// condition -- confirmed against Meta's own published Graph API error
// code documentation: 4 (application request limit), 17 (user request
// limit), 32 (page-level throttling), 613 (custom rate limit / calls to
// this API have exceeded the rate limit). Checked BEFORE the
// permission-code set below since a rate-limit response and a
// permission response are mutually exclusive in practice but some of
// these codes can arrive on a 400 as easily as a 429 -- the CODE, not
// the HTTP status, is the authoritative signal here.
const RATE_LIMIT_ERROR_CODES = new Set([4, 17, 32, 613]);

// Meta error codes/types that reliably indicate an auth/permission
// problem (expired or revoked token, insufficient permission, invalid
// session) rather than a transient issue: 190 (invalid/expired OAuth
// token), 200 (generic permission error), 10 (permission denied), 102
// (session key invalid). Not exhaustive (Meta has many undocumented
// subcodes) -- anything not on this list and not otherwise classified
// falls through to the generic 4xx/5xx rules below, never guessed as
// permission-related.
const PERMANENT_OAUTH_ERROR_TYPES = new Set(["OAuthException"]);
const PERMANENT_ERROR_CODES = new Set([190, 200, 10, 102]);

type GraphErrorBody = {
  error?: {
    type?: string;
    code?: number;
    error_subcode?: number;
    message?: string;
  };
};

/**
 * Classification table (corrective audit, 2026-08-24 -- replaces the
 * first pass's overly broad "any other HTTP status -> retriable" rule,
 * which incorrectly lumped 400 validation errors in with genuinely
 * retriable failures). Decided from Meta's own documented Graph API
 * error-code semantics, not guessed from HTTP status alone whenever a
 * structured `error` object is present in the response body.
 *
 * | Signal                                                              | Classification |
 * |------------------------------------------------------------------------|------------|
 * | Not a FacebookGraphError/InstagramGraphError at all (fetch() itself threw: connection reset, DNS failure, TLS error, AbortError/timeout) | ambiguous |
 * | `error.code` in &#123;4, 17, 32, 613&#125; (rate limit / throttling), or HTTP 429 | retriable |
 * | HTTP 401/403, or `error.type === "OAuthException"`, or `error.code` in &#123;190, 200, 10, 102&#125; | permanent |
 * | HTTP 404 (resource/account/media no longer exists)                     | permanent |
 * | HTTP 5xx, with or without a structured `error` object (corrective audit, 2nd pass, 2026-08-24: a structured error body on a 5xx is NOT documented by Meta as proof the request wasn't processed -- treated as ambiguous either way, never guessed retriable) | ambiguous |
 * | Any other 4xx (400 validation, unsupported media, invalid parameter, etc.) not matched above -- a confirmed client-side rejection; retrying identical content fails identically | permanent |
 * | `kind === "missing_id"` (2xx response, but no post id in body -- confirmed HTTP success, content malformed/incomplete) | ambiguous |
 * | `kind === "container_error"` (Instagram container reached ERROR/EXPIRED -- a confirmed terminal outcome from Instagram's own async processing) | permanent |
 * | `kind === "container_timeout"` (Instagram container polling exhausted with no terminal status -- genuinely unknown whether it ever finished) | ambiguous |
 * | An unrecognized/unexpected HTTP status outside 4xx/5xx | ambiguous (fail-safe, never guessed retriable) |
 *
 * Never guesses "not posted" from the absence of a response. A network
 * error or a timeout gives no information about whether the provider
 * received/processed the request, so it can never be safely retried
 * automatically -- see the architecture plan's §6, decision 8.
 */
export function classifyPublishError(error: unknown): PublishOutcomeClassification {
  if (error instanceof FacebookGraphError || error instanceof InstagramGraphError) {
    if (error.kind === "missing_id" || error.kind === "container_timeout") {
      return "ambiguous";
    }

    if (error.kind === "container_error") {
      return "permanent";
    }

    if (error.kind === "http_error") {
      return classifyHttpError(error.status, error.graphResponse);
    }

    // Neither kind set (e.g. missing app credentials, thrown before any
    // HTTP call was even made) -- no provider interaction happened at
    // all, so this is definitively NOT ambiguous about what the
    // provider did (it did nothing), and not something a retry could
    // fix without operator intervention either -- permanent.
    return "permanent";
  }

  // Anything else -- a raw network-level exception from fetch() itself
  // (connection reset, DNS failure, TLS error, AbortError from a
  // timeout), or any other unexpected throw -- carries no confirmation
  // either way from the provider. Always ambiguous, never guessed as
  // retriable.
  return "ambiguous";
}

function classifyHttpError(
  status: number | undefined,
  graphResponse: unknown,
): PublishOutcomeClassification {
  const body = graphResponse as GraphErrorBody | undefined;
  const err = body?.error;
  const code = typeof err?.code === "number" ? err.code : undefined;
  const type = typeof err?.type === "string" ? err.type : undefined;

  if (status === 429 || (code !== undefined && RATE_LIMIT_ERROR_CODES.has(code))) {
    return "retriable";
  }

  if (
    status === 401 ||
    status === 403 ||
    (type !== undefined && PERMANENT_OAUTH_ERROR_TYPES.has(type)) ||
    (code !== undefined && PERMANENT_ERROR_CODES.has(code))
  ) {
    return "permanent";
  }

  if (status === 404) {
    return "permanent";
  }

  if (typeof status === "number" && status >= 500) {
    // Corrective audit (2026-08-24), 2nd pass: the first pass treated a
    // 5xx WITH a structured error body as "confirmed clean failure ->
    // retriable". That assumption isn't actually verifiable -- Meta does
    // not document that returning a structured error object on a 5xx
    // guarantees no server-side write happened first (e.g. the post
    // could have been created and a downstream step, like a webhook or
    // async processing step, failed afterward and surfaced as a 5xx with
    // its own error body). Rate-limit codes are already excluded from
    // this branch (checked above, regardless of status) since THOSE are
    // well-documented as pre-processing throttle rejections. Every other
    // 5xx -- with or without a body -- is ambiguous: per the explicit
    // instruction to never risk a duplicate post when the safety of
    // "confirmed not created" can't actually be verified from Meta's own
    // documentation, this errs toward the conservative answer rather
    // than a plausible-but-unverified one.
    return "ambiguous";
  }

  if (typeof status === "number" && status >= 400 && status < 500) {
    return "permanent";
  }

  return "ambiguous";
}
