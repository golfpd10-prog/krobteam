import AdminPreviewNotice from "@/components/layout/AdminPreviewNotice";
import MarketingView from "@/components/marketing/MarketingView";
import { requireOwnerUser } from "@/lib/owner-auth";

export const dynamic = "force-dynamic";

export default async function MarketingPage() {
  const user = await requireOwnerUser();

  if (user.tenantId === null) {
    return <AdminPreviewNotice />;
  }

  return (
    <div className="px-7 py-6">
      <MarketingView tenantId={user.tenantId} />
    </div>
  );
}
