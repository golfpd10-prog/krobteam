import AdminPreviewNotice from "@/components/layout/AdminPreviewNotice";
import MarketingView from "@/components/marketing/MarketingView";
import { requireOwnerUser } from "@/lib/owner-auth";

export const dynamic = "force-dynamic";

export default async function MarketingPage() {
  const user = await requireOwnerUser();

  if (user.tenantId === null) {
    return <AdminPreviewNotice />;
  }

  return <MarketingView tenantId={user.tenantId} />;
}
