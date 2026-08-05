import AdminPreviewNotice from "@/components/layout/AdminPreviewNotice";
import MarketplaceView from "@/components/marketplace/MarketplaceView";
import { requireOwnerUser } from "@/lib/owner-auth";

export const dynamic = "force-dynamic";

// Auth/gating is entirely proxy.ts's existing
// gatedDepartmentForPath()/planIncludesDepartment() check (unchanged) -- a
// starter-plan tenant never reaches this file at all, it's redirected to
// /app?upgradeRequired=marketplace before the route renders.
export default async function MarketplacePage() {
  const user = await requireOwnerUser();

  if (user.tenantId === null) {
    return <AdminPreviewNotice />;
  }

  return (
    <div className="px-7 py-6">
      <MarketplaceView tenantId={user.tenantId} />
    </div>
  );
}
