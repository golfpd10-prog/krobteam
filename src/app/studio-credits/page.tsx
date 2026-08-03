import MainLayout from "@/components/layout/MainLayout";
import PageHeader from "@/components/ui/PageHeader";
import AdminCreditTopUpForm from "@/components/studio/AdminCreditTopUpForm";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

type TenantOption = {
  id: number;
  tenantName: string;
  balance: number;
};

async function getTenantsWithBalance(): Promise<TenantOption[]> {
  const result = await db.query<{
    id: string;
    tenant_name: string;
    balance: number | null;
  }>(`
    SELECT tenants.id, tenants.tenant_name, tenant_credits.balance
    FROM tenants
    LEFT JOIN tenant_credits ON tenant_credits.tenant_id = tenants.id
    WHERE tenants.status = 'active'
    ORDER BY tenants.tenant_name ASC;
  `);

  return result.rows.map((row) => ({
    id: Number(row.id),
    tenantName: row.tenant_name,
    balance: row.balance ?? 0,
  }));
}

// Manual, Admin-only credit top-up -- no payment processing exists yet
// (see src/lib/credits.ts's addCredits/deductCredits, built for the
// KrobStudio Phase 0 foundation). Deliberately NOT an Owner-facing
// self-service request/approval flow: that would need a new approval_type
// wired into the existing workflow_approvals table/UI (which is shaped
// around workflow_id/workflow_type, an awkward fit for "top up N credits")
// plus a full Owner-request + Admin-review UI on both ends -- meaningfully
// more surface area than this, for a need that's just "give this tenant
// credits" until real billing exists. This page lives outside /app/* on
// purpose, so proxy.ts's default Admin-realm gate (role === 'admin')
// applies automatically -- an Owner session can't reach it at all, unlike
// a page under /app/studio/* would be.
export default async function StudioCreditsAdminPage() {
  const tenants = await getTenantsWithBalance();

  return (
    <MainLayout>
      <div className="min-h-full bg-slate-100 px-6 py-8 lg:px-8">
        <div className="mx-auto max-w-3xl">
          <PageHeader
            eyebrow="KrobStudio"
            title="เติมเครดิต (Manual)"
            description="เติมเครดิต KrobStudio ให้ tenant โดยตรง -- ชั่วคราวจนกว่าจะมีระบบชำระเงินจริง"
          />

          <section className="mt-6 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="border-b border-slate-200 px-6 py-5">
              <h2 className="text-lg font-bold text-slate-950">
                เติมเครดิต
              </h2>
              <p className="mt-1 text-sm text-slate-600">
                เลือก tenant และจำนวนเครดิตที่จะเติม บันทึกลง
                credit_transactions (type: topup) ทันที
              </p>
            </div>

            <div className="px-6 py-5">
              <AdminCreditTopUpForm tenants={tenants} />
            </div>
          </section>
        </div>
      </div>
    </MainLayout>
  );
}
