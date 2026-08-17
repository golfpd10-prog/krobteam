// Client-safe types for Studio's "ตั้งเวลา" (schedule) action and the
// Agenda CMO page that lists what it saved -- same split reasoning as
// commerce-types.ts/brand-identity-types.ts.

export type ScheduledPostReviewStatus = "pending" | "approved";

export type ScheduledPost = {
  id: number;
  tenantId: number;
  socialAccountId: number;
  pageName: string;
  studioAssetId: number;
  assetFileUrl: string;
  studioProductId: number | null;
  productName: string | null;
  caption: string | null;
  scheduledAt: string;
  createdAt: string;
  reviewStatus: ScheduledPostReviewStatus;
};
