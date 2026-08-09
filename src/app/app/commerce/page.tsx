import AdminPreviewNotice from "@/components/layout/AdminPreviewNotice";
import CommerceView from "@/components/commerce/CommerceView";
import { requireOwnerUser } from "@/lib/owner-auth";
import { getCompanyInfo } from "@/lib/owner-tenant";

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

  // Fetched server-side (same as /app/company's page.tsx) rather than
  // adding a GET /api/app/company route just for this -- the Shipping
  // tab's document-template preview (Round 6) needs real shop
  // name/address/tax ID/logo to render against, same source of truth
  // Company's own profile tab already reads and writes.
  const companyInfo = await getCompanyInfo(user.tenantId);

  return <CommerceView tenantId={user.tenantId} companyInfo={companyInfo} />;
}
