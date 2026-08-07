import AdminPreviewNotice from "@/components/layout/AdminPreviewNotice";
import MarketingView from "@/components/marketing/MarketingView";
import { db } from "@/lib/db";
import { requireOwnerUser } from "@/lib/owner-auth";

export const dynamic = "force-dynamic";

// Same one-line query already duplicated in proxy.ts, /api/app/studio/credits,
// and the Dashboard's getTenantPlanForDashboard -- not worth a shared export
// for a single SELECT, per existing precedent in this codebase.
async function getTenantPlanForMarketing(tenantId: number): Promise<string> {
  const result = await db.query<{ plan: string }>(
    `SELECT plan FROM tenants WHERE id = $1;`,
    [tenantId],
  );

  return result.rows[0]?.plan ?? "starter";
}

export default async function MarketingPage() {
  const user = await requireOwnerUser();

  if (user.tenantId === null) {
    return <AdminPreviewNotice />;
  }

  const plan = await getTenantPlanForMarketing(user.tenantId);

  return <MarketingView tenantId={user.tenantId} plan={plan} />;
}
