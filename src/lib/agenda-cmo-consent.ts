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

type DbOrClient = Pick<typeof db, "query"> | PoolClient;

// Server-authoritative: timestamp and actor are NEVER taken from the
// caller's request body anywhere in this codebase -- actorUserId must be
// the session user's own id (see every call site), NOW() is the
// database's own clock, and CONSENT_COPY_VERSION is this file's own
// constant. This function has no parameter through which a caller could
// smuggle a different timestamp/actor/version even by mistake.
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
    scheduledAt: string;
    isLegacy: boolean;
  },
): Promise<void> {
  await executor.query(
    `
      UPDATE studio_scheduled_posts
      SET auto_publish_authorized_at = NOW(),
          auto_publish_authorized_by = $1,
          auto_publish_consent_version = $2
          ${params.isLegacy ? ", legacy_reconfirmed_at = NOW()" : ""}
      WHERE id = $3 AND tenant_id = $4;
    `,
    [params.actorUserId, CONSENT_COPY_VERSION, params.scheduledPostId, params.tenantId],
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

// Clears consent (never partially -- all three columns together, they
// only ever mean something as a set) and logs why. Deliberately does NOT
// touch legacy_reconfirmed_at -- "was this row ever reviewed as legacy"
// stays true even if consent is later revoked by an edit; re-consenting
// afterward does not need to go through the legacy screen a second time
// (it's still the SAME row, its legacy-review history doesn't change).
export async function revokeAutoPublishConsent(
  executor: DbOrClient,
  params: {
    scheduledPostId: number;
    tenantId: number;
    actorUserId: number;
    reason: "caption_changed";
  },
): Promise<void> {
  await executor.query(
    `
      UPDATE studio_scheduled_posts
      SET auto_publish_authorized_at = NULL,
          auto_publish_authorized_by = NULL,
          auto_publish_consent_version = NULL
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

// Deterministic, testable rule for "significant caption change" (Round 4
// explicitly authorizes defining one where none existed rather than
// guessing vaguely at edit time): trimmed exact-string inequality. Purely
// cosmetic whitespace differences (leading/trailing) do not revoke
// consent; any change to the actual text does. No fuzzy-similarity
// scoring -- a simple, auditable, testable rule beats an unverifiable
// heuristic.
export function isSignificantCaptionChange(
  oldCaption: string | null,
  newCaption: string | null,
): boolean {
  const normalize = (value: string | null) => (value ?? "").trim();
  return normalize(oldCaption) !== normalize(newCaption);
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
