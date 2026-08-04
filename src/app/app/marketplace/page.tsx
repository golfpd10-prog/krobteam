import AdminPreviewNotice from "@/components/layout/AdminPreviewNotice";
import { requireOwnerUser } from "@/lib/owner-auth";

export const dynamic = "force-dynamic";

// Temporary placeholder only -- fixes the 404 a business-plan tenant hit
// clicking the (already unlocked, per plan-access.ts) KrobMarketplace row
// on the dashboard (see DepartmentTeamList.tsx). Not the real Marketplace
// UI -- that's a separate, not-yet-scoped build. Auth/gating is entirely
// proxy.ts's existing gatedDepartmentForPath()/planIncludesDepartment()
// check (unchanged) -- a starter-plan tenant never reaches this file at
// all, it's redirected to /app?upgradeRequired=marketplace before the
// route renders. This page only needs to handle the case it's actually
// reached: an unlocked (business-plan) tenant with nothing built yet.
export default async function MarketplacePage() {
  const user = await requireOwnerUser();

  if (user.tenantId === null) {
    return <AdminPreviewNotice />;
  }

  return (
    <div className="px-7 py-6">
      <div className="mx-auto max-w-lg py-16 text-center">
        <h1 className="text-xl font-bold text-owner-ink">KrobMarketplace</h1>
        <p className="mt-3 text-sm leading-6 text-owner-ink-2">
          KrobMarketplace ยังไม่เปิดให้ใช้งาน — อยู่ระหว่างพัฒนา
          จะแจ้งเมื่อพร้อมใช้งานจริง
        </p>
      </div>
    </div>
  );
}
