import AdminPreviewNotice from "@/components/layout/AdminPreviewNotice";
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

export default async function PublishingConnectPage() {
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
      const stats = await getPageEngagementStats(
        Number(row.id),
      );

      return {
        id: Number(row.id),
        pageId: row.page_id,
        pageName: row.page_name,
        connectedAt: row.connected_at,
        expiresAt: row.expires_at,
        status: row.status,
        followerCount:
          stats?.followersCount ??
          stats?.fanCount ??
          null,
      };
    }),
  );

  return (
    <div className="mx-auto w-full max-w-[1180px] px-4 py-6 sm:px-7 sm:py-8 lg:px-[clamp(20px,4vw,54px)] lg:py-[42px] lg:pb-[72px]">
      <PublishingStatusBanner />
      <ConnectionsManager initialAccounts={accounts} />
    </div>
  );
}
