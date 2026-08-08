import AdminPreviewNotice from "@/components/layout/AdminPreviewNotice";
import CommerceView from "@/components/commerce/CommerceView";
import { requireOwnerUser } from "@/lib/owner-auth";

export const dynamic = "force-dynamic";

// Auth/gating is entirely proxy.ts's existing
// gatedDepartmentForPath()/planIncludesDepartment() check (unchanged) -- a
// starter-plan tenant never reaches this file at all, it's redirected to
// /app?upgradeRequired=commerce before the route renders.
export default async function CommercePage() {
  const user = await requireOwnerUser();

  if (user.tenantId === null) {
    return <AdminPreviewNotice />;
  }

  return <CommerceView tenantId={user.tenantId} />;
}
