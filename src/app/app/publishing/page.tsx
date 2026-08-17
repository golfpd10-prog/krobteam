import AdminPreviewNotice from "@/components/layout/AdminPreviewNotice";
import AppReviewNotice from "@/components/publishing/AppReviewNotice";
import ConnectionsManager from "@/components/publishing/ConnectionsManager";
import PublishingStatusBanner from "@/components/publishing/PublishingStatusBanner";
import { db } from "@/lib/db";
import { requireOwnerUser } from "@/lib/owner-auth";
import { getPageEngagementStats } from "@/lib/publishing-engagement";

export const dynamic = "force-dynamic";

type SocialAccountRow = {
  id: string;
  page_id: string;
  page_name: string;
  connected_at: string;
  expires_at: string | null;
  status: "active" | "expiring_soon" | "inactive";
};

// Round 4 C3 (Owner decision, 2026-08-08): this page used to have its own
// one-off Facebook post composer (PublishingManager.tsx). Removed --
// StudioPostTab.tsx (/app/studio -> โพสต์) already does the same job
// better (pulls from the Studio content library, lets you tag a related
// product, has a free AI caption assist) and already reuses the exact same
// backend (/api/app/publishing/post, /api/app/publishing/accounts) this
// page's composer called, so nothing backend-side needed to change.
// PublishingManager.tsx itself was deleted -- this page.tsx was its only
// importer. This page is now purely what /app/publishing/connect already
// was (ConnectionsManager, same data/component) -- connect/page.tsx now
// redirects here instead of duplicating the same content in two places.
export default async function PublishingPage() {
  const user = await requireOwnerUser();

  if (user.tenantId === null) {
    return <AdminPreviewNotice />;
  }

  const accountsResult = await db.query<SocialAccountRow>(
    `
      SELECT id, page_id, page_name, connected_at, expires_at, status
      FROM social_accounts
      WHERE tenant_id = $1 AND platform = 'facebook'
      ORDER BY connected_at DESC;
    `,
    [user.tenantId],
  );

  const accounts = await Promise.all(
    accountsResult.rows.map(async (row) => {
      const stats = await getPageEngagementStats(Number(row.id));

      return {
        id: Number(row.id),
        pageId: row.page_id,
        pageName: row.page_name,
        connectedAt: row.connected_at,
        expiresAt: row.expires_at,
        status: row.status,
        followerCount: stats?.followersCount ?? stats?.fanCount ?? null,
      };
    }),
  );

  return (
    <div className="mx-auto w-full max-w-[1180px] px-4 py-6 sm:px-7 sm:py-8 lg:px-[clamp(20px,4vw,54px)] lg:py-[42px] lg:pb-[72px]">
      <AppReviewNotice />
      <PublishingStatusBanner />
      <ConnectionsManager initialAccounts={accounts} variant="facebookOnly" />
    </div>
  );
}
