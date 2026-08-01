import AdminPreviewNotice from "@/components/layout/AdminPreviewNotice";
import ConnectionsManager from "@/components/publishing/ConnectionsManager";
import { db } from "@/lib/db";
import { requireOwnerUser } from "@/lib/owner-auth";

export const dynamic = "force-dynamic";

type SocialAccountRow = {
  id: string;
  page_id: string;
  page_name: string;
  connected_at: string;
};

export default async function PublishingConnectPage() {
  const user = await requireOwnerUser();

  if (user.tenantId === null) {
    return <AdminPreviewNotice />;
  }

  const accountsResult = await db.query<SocialAccountRow>(
    `
      SELECT id, page_id, page_name, connected_at
      FROM social_accounts
      WHERE tenant_id = $1 AND platform = 'facebook'
      ORDER BY connected_at DESC;
    `,
    [user.tenantId],
  );

  return (
    <div className="px-7 py-6">
      <ConnectionsManager
        initialAccounts={accountsResult.rows.map(
          (row) => ({
            id: Number(row.id),
            pageId: row.page_id,
            pageName: row.page_name,
            connectedAt: row.connected_at,
          }),
        )}
      />
    </div>
  );
}
