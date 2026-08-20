import { createHash } from "crypto";

import { db } from "@/lib/db";
import type { PoolClient } from "pg";

// Agenda CMO auto-publish worker, Round 4 (2026-08-25): shared consent
// primitives used by both the new-schedule create flow
// (studio-schedule.ts) and the legacy-reconfirmation routes. One place
// that ever writes auto_publish_authorized_at/_by/_consent_version and
// logs the matching audit event(s), so the two call sites can never
// drift on what "granting consent" durably means.
//
// Bumped only when the consent dialog's copy changes in a way that would
// matter to re-verify (e.g. what the warning says, what the checkbox
// commits to) -- lets a future audit distinguish "agreed under the
// current copy" from "agreed under an older version". Not tied to app
// version or git commit; a plain, human-readable version tag.
export const CONSENT_COPY_VERSION = "2026-08-25-v1";

// Round 4 corrective audit (2026-08-26): consent versions the worker will
// still honor. Only the current copy is supported today -- there is no
// deprecation/grandfathering policy defined anywhere in this codebase, so
// the safe, fail-closed default is "exactly the current version, nothing
// else". A row consented under a version not in this set is blocked
// (event 'consent_mismatch', reason 'unsupported_consent_version') rather
// than posted -- re-confirming through the current dialog/screen grants a
// fresh fingerprint under CONSENT_COPY_VERSION and clears the block. If a
// real deprecation window is ever needed (e.g. "-v1 still honored for 30
// days after -v2 ships"), that is a product decision for the Owner to
// make explicitly, not something to guess here.
export const SUPPORTED_CONSENT_VERSIONS: ReadonlySet<string> = new Set([
  CONSENT_COPY_VERSION,
]);

type DbOrClient = Pick<typeof db, "query"> | PoolClient;

// Deterministic, testable rule for "significant caption change" (Round 4
// explicitly authorizes defining one where none existed rather than
// guessing vaguely at edit time): trimmed exact-string inequality. Purely
// cosmetic whitespace differences (leading/trailing) do not revoke
// consent; any change to the actual text does. No fuzzy-similarity
// scoring -- a simple, auditable, testable rule beats an unverifiable
// heuristic. Also the SAME normalization the fingerprint uses for its own
// caption field (normalizeCaptionForFingerprint below) -- the two can
// never disagree about what counts as "the same caption".
function normalizeCaption(value: string | null): string {
  return (value ?? "").trim();
}

export function isSignificantCaptionChange(
  oldCaption: string | null,
  newCaption: string | null,
): boolean {
  return normalizeCaption(oldCaption) !== normalizeCaption(newCaption);
}

// Round 4 corrective audit (2026-08-26): the consent fingerprint binds a
// granted consent to the exact facts the user was shown and agreed to.
// Canonical, fixed field order (a plain object literal written directly
// in source -- JSON.stringify always serializes an object literal's own
// keys in the order they're declared, so this is deterministic without
// needing a manual key-sort step). SHA-256 over that canonical JSON
// string. Deliberately excludes anything secret: no access token, no
// signed URL, no credential of any kind -- platform/social_account_id/
// studio_asset_id are opaque identifiers, not secrets, same as everywhere
// else this table already stores them in plain columns.
export type ConsentFingerprintInput = {
  tenantId: number;
  scheduledPostId: number;
  studioAssetId: number;
  caption: string | null;
  platform: "facebook" | "instagram";
  socialAccountId: number;
  // ISO-8601 UTC instant (e.g. new Date(scheduledAt).toISOString()) --
  // TIMESTAMPTZ is already an unambiguous instant; UTC is simply the one
  // fixed serialization used so the same instant always canonicalizes to
  // the same string regardless of caller-local formatting.
  scheduledAtUtc: string;
  // IANA timezone name the client reported at the moment of consent (see
  // the migration's own comment) -- descriptive, not itself a security
  // boundary, but part of what the user was actually shown.
  timezone: string;
  consentVersion: string;
};

function canonicalFingerprintPayload(input: ConsentFingerprintInput): string {
  return JSON.stringify({
    tenantId: input.tenantId,
    scheduledPostId: input.scheduledPostId,
    studioAssetId: input.studioAssetId,
    caption: normalizeCaption(input.caption),
    platform: input.platform,
    socialAccountId: input.socialAccountId,
    scheduledAtUtc: input.scheduledAtUtc,
    timezone: input.timezone,
    consentVersion: input.consentVersion,
  });
}

export function computeConsentFingerprint(input: ConsentFingerprintInput): string {
  return createHash("sha256").update(canonicalFingerprintPayload(input)).digest("hex");
}

export type ConsentIntegrityFailureReason =
  | "missing_fingerprint"
  | "fingerprint_mismatch"
  | "unsupported_consent_version";

export type ConsentIntegrityResult =
  | { ok: true }
  | { ok: false; reason: ConsentIntegrityFailureReason };

// The worker's own re-check, called with the row's CURRENT values
// (never the values captured at grant time -- there is no separate
// snapshot table; the row's current columns ARE the snapshot for every
// field except timezone, which is why timezone has its own stored
// column) immediately before the row would be claimed or, defense in
// depth, immediately before a Provider is ever called. Any drift in
// caption/platform/account/asset/schedule/tenant/version since consent
// was granted changes the recomputed hash and fails this check -- the
// fingerprint itself is NEVER "fixed up" or recomputed-and-overwritten to
// make a mismatch pass; only a fresh, real consent grant (through the
// consent dialog or legacy-reconfirmation screen) can clear one.
export function evaluateConsentIntegrity(params: {
  current: ConsentFingerprintInput;
  storedFingerprint: string | null;
}): ConsentIntegrityResult {
  if (!SUPPORTED_CONSENT_VERSIONS.has(params.current.consentVersion)) {
    return { ok: false, reason: "unsupported_consent_version" };
  }

  if (!params.storedFingerprint) {
    return { ok: false, reason: "missing_fingerprint" };
  }

  const recomputed = computeConsentFingerprint(params.current);

  return recomputed === params.storedFingerprint
    ? { ok: true }
    : { ok: false, reason: "fingerprint_mismatch" };
}

// Server-authoritative: timestamp and actor are NEVER taken from the
// caller's request body anywhere in this codebase -- actorUserId must be
// the session user's own id (see every call site), NOW() is the
// database's own clock, and CONSENT_COPY_VERSION is this file's own
// constant. This function has no parameter through which a caller could
// smuggle a different timestamp/actor/version even by mistake. `executor`
// must be a client already inside the caller's own transaction (see each
// call site in studio-schedule.ts) -- this function issues no BEGIN/COMMIT
// of its own, so the UPDATE and the audit-log INSERT(s) it performs are
// only atomic with each other, and with whatever else the caller does to
// the same row, if the caller's transaction makes them so.
//
// isLegacy additionally sets legacy_reconfirmed_at (a separate,
// descriptive fact -- see the migration's own comment) and logs a second,
// distinct 'legacy_reconfirmed' event alongside 'consent_granted' -- the
// two facts stay independently auditable.
export async function grantAutoPublishConsent(
  executor: DbOrClient,
  params: {
    scheduledPostId: number;
    tenantId: number;
    actorUserId: number;
    socialAccountId: number;
    studioAssetId: number;
    caption: string | null;
    platform: "facebook" | "instagram";
    scheduledAt: string;
    timezone: string;
    isLegacy: boolean;
  },
): Promise<void> {
  const timezone = params.timezone.trim();

  if (!timezone) {
    throw new Error("grantAutoPublishConsent requires a non-empty timezone");
  }

  const scheduledAtUtc = new Date(params.scheduledAt).toISOString();

  const fingerprint = computeConsentFingerprint({
    tenantId: params.tenantId,
    scheduledPostId: params.scheduledPostId,
    studioAssetId: params.studioAssetId,
    caption: params.caption,
    platform: params.platform,
    socialAccountId: params.socialAccountId,
    scheduledAtUtc,
    timezone,
    consentVersion: CONSENT_COPY_VERSION,
  });

  await executor.query(
    `
      UPDATE studio_scheduled_posts
      SET auto_publish_authorized_at = NOW(),
          auto_publish_authorized_by = $1,
          auto_publish_consent_version = $2,
          auto_publish_consent_fingerprint = $5,
          auto_publish_consent_timezone = $6
          ${params.isLegacy ? ", legacy_reconfirmed_at = NOW()" : ""}
      WHERE id = $3 AND tenant_id = $4;
    `,
    [
      params.actorUserId,
      CONSENT_COPY_VERSION,
      params.scheduledPostId,
      params.tenantId,
      fingerprint,
      timezone,
    ],
  );

  await executor.query(
    `
      INSERT INTO scheduled_post_events (scheduled_post_id, tenant_id, event_type, detail)
      VALUES ($1, $2, 'consent_granted', $3::jsonb);
    `,
    [
      params.scheduledPostId,
      params.tenantId,
      JSON.stringify({
        actorUserId: params.actorUserId,
        consentVersion: CONSENT_COPY_VERSION,
        isLegacy: params.isLegacy,
        socialAccountId: params.socialAccountId,
        scheduledAt: params.scheduledAt,
        timezone,
        fingerprint,
      }),
    ],
  );

  if (params.isLegacy) {
    await executor.query(
      `
        INSERT INTO scheduled_post_events (scheduled_post_id, tenant_id, event_type, detail)
        VALUES ($1, $2, 'legacy_reconfirmed', $3::jsonb);
      `,
      [
        params.scheduledPostId,
        params.tenantId,
        JSON.stringify({ actorUserId: params.actorUserId, consentVersion: CONSENT_COPY_VERSION }),
      ],
    );
  }
}

// Clears consent (never partially -- all five columns together, they
// only ever mean something as a set) and logs why. Deliberately does NOT
// touch legacy_reconfirmed_at -- "was this row ever reviewed as legacy"
// stays true even if consent is later revoked by an edit; re-consenting
// afterward does not need to go through the legacy screen a second time
// (it's still the SAME row, its legacy-review history doesn't change).
// Same transaction-boundary contract as grantAutoPublishConsent -- pass a
// client already inside the caller's own transaction.
export async function revokeAutoPublishConsent(
  executor: DbOrClient,
  params: {
    scheduledPostId: number;
    tenantId: number;
    actorUserId: number;
    reason: "caption_changed" | "scheduled_at_changed";
  },
): Promise<void> {
  await executor.query(
    `
      UPDATE studio_scheduled_posts
      SET auto_publish_authorized_at = NULL,
          auto_publish_authorized_by = NULL,
          auto_publish_consent_version = NULL,
          auto_publish_consent_fingerprint = NULL,
          auto_publish_consent_timezone = NULL
      WHERE id = $1 AND tenant_id = $2;
    `,
    [params.scheduledPostId, params.tenantId],
  );

  await executor.query(
    `
      INSERT INTO scheduled_post_events (scheduled_post_id, tenant_id, event_type, detail)
      VALUES ($1, $2, 'consent_revoked', $3::jsonb);
    `,
    [
      params.scheduledPostId,
      params.tenantId,
      JSON.stringify({ actorUserId: params.actorUserId, reason: params.reason }),
    ],
  );
}

// The 15-minute overdue rule (mirrors agenda-cmo-worker.ts's
// OVERDUE_THRESHOLD_MS, duplicated here as a plain constant rather than
// importing that module -- agenda-cmo-worker.ts pulls in the full worker
// dependency graph, which this consent module, reachable from ordinary
// request-time API routes, has no reason to load). A legacy schedule
// more than this many milliseconds overdue cannot be reconfirmed for
// auto-publish -- only post-now/reschedule/cancel are offered, matching
// the worker's own block-instead-of-claim rule so the two can never
// disagree about what "too late" means.
export const LEGACY_OVERDUE_THRESHOLD_MS = 15 * 60 * 1000;

export function isPastOverdueThreshold(scheduledAt: string, now: Date = new Date()): boolean {
  return now.getTime() - new Date(scheduledAt).getTime() > LEGACY_OVERDUE_THRESHOLD_MS;
}
