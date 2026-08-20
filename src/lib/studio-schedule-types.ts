// Client-safe types for Studio's "ตั้งเวลา" (schedule) action and the
// Agenda CMO page that lists what it saved -- same split reasoning as
// commerce-types.ts/brand-identity-types.ts.

export type ScheduledPostReviewStatus = "pending" | "approved";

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
};
