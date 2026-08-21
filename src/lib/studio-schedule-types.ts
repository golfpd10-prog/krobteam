// Client-safe types for Studio's "ตั้งเวลา" (schedule) action and the
// Agenda CMO page that lists what it saved -- same split reasoning as
// commerce-types.ts/brand-identity-types.ts.

export type ScheduledPostReviewStatus = "pending" | "approved";

// Agenda CMO auto-publish worker, Round 5 (2026-08-27): schedule-level
// worker lifecycle status -- see 20260822_add_status_lifecycle_to_studio_
// scheduled_posts.sql and 20260823_add_needs_review_to_studio_scheduled_
// posts_status.sql for the full CHECK constraint history. Distinct from
// PublishingJobStatus (per-channel).
export type ScheduledPostStatus =
  | "scheduled"
  | "claimed"
  | "publishing"
  | "published"
  | "partially_failed"
  | "failed"
  | "cancelled"
  | "blocked"
  | "needs_review";

// Agenda CMO auto-publish worker, Round 4 (2026-08-25): consent fields,
// client-safe (no actor email/name beyond what the Owner's own session
// already knows -- authorizedByUserId is an id, not exposed as a lookup
// target for other tenants' users). See agenda-cmo-consent.ts for how
// these are written; never client-writable.
export type ScheduledPost = {
  id: number;
  tenantId: number;
  socialAccountId: number;
  pageName: string;
  platform: "facebook" | "instagram";
  accountStatus: "active" | "expiring_soon" | "inactive";
  studioAssetId: number;
  assetFileUrl: string;
  studioProductId: number | null;
  productName: string | null;
  caption: string | null;
  scheduledAt: string;
  createdAt: string;
  reviewStatus: ScheduledPostReviewStatus;
  autoPublishAuthorizedAt: string | null;
  legacyReconfirmedAt: string | null;
  // Agenda CMO auto-publish worker, Round 5 (2026-08-27): worker
  // lifecycle fields -- previously tracked in the database since Round 1
  // but never selected/exposed to the client at all (see
  // studio-schedule.ts's SCHEDULED_POST_SELECT before this round).
  status: ScheduledPostStatus;
  postGroupId: number | null;
  claimedAt: string | null;
  completedAt: string | null;
  // Schedule-level claim/attempt counter (incremented once per worker
  // CLAIM, see agenda-cmo-worker.ts's claimDueSchedules) -- NOT the same
  // thing as a channel's own publishing_jobs.attempt_count (number of
  // real provider attempts for that one channel). Kept distinctly named
  // here so a future reader can't conflate the two when this type and
  // ScheduledPostJobDetail's attemptCount are both in scope at once.
  claimAttemptCount: number;
  errorMessage: string | null;
};

// Agenda CMO auto-publish worker, Round 5 (2026-08-27): per-channel
// publishing_jobs row, client-safe. Never includes access_token_ciphertext/
// access_token_iv or any other secret -- this type is the explicit
// allowlist of what a job detail view may show.
export type PublishingJobStatus =
  | "pending"
  | "retrying"
  | "posted"
  | "failed"
  | "needs_review";

export type ScheduledPostJobDetail = {
  id: number;
  socialAccountId: number;
  pageId: string;
  pageName: string;
  platform: "facebook" | "instagram";
  status: PublishingJobStatus;
  attemptCount: number;
  retryDisposition: "retriable" | "permanent" | "ambiguous" | null;
  nextRetryAt: string | null;
  errorMessage: string | null;
  postedAt: string | null;
  externalPostId: string | null;
};

// Agenda CMO auto-publish worker, Round 5 (2026-08-27): one row of
// scheduled_post_events, client-safe. Every event this table has ever
// logged (Rounds 1-4) is already secret-free by construction at the
// writer -- no caption/token/signed URL/media_url ever goes into
// `detail` -- so this type is a straight passthrough, not a redaction
// step; the redaction discipline lives at every INSERT site, not here.
export type ScheduledPostEventDetail = {
  id: number;
  eventType: string;
  detail: Record<string, unknown>;
  createdAt: string;
};

export type ScheduledPostDetail = ScheduledPost & {
  jobs: ScheduledPostJobDetail[];
  events: ScheduledPostEventDetail[];
};
