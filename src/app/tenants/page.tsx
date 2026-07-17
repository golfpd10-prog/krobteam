import MainLayout from "@/components/layout/MainLayout";
import PageHeader from "@/components/ui/PageHeader";
import StatCard from "@/components/ui/StatCard";
import StatusBadge from "@/components/ui/StatusBadge";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

type Tenant = {
  tenant_id: string;
  tenant_name: string;
  business_type: string;
  status: "active" | "trial" | "inactive";
  created_at: string;
};

async function getTenants(): Promise<Tenant[]> {
  const result = await db.query(`
    SELECT
      tenant_id,
      tenant_name,
      business_type,
      status,
      created_at
    FROM tenants
    ORDER BY created_at DESC;
  `);

  return result.rows;
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat("th-TH", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Bangkok",
  }).format(new Date(value));
}

export default async function TenantsPage() {
  const tenants = await getTenants();

  const totalTenants = tenants.length;

  const activeTenants = tenants.filter(
    (tenant) => tenant.status === "active",
  ).length;

  const trialTenants = tenants.filter(
    (tenant) => tenant.status === "trial",
  ).length;

  return (
    <MainLayout>
      <div className="min-h-full bg-slate-100 px-6 py-8 lg:px-8">
        <div className="mx-auto max-w-7xl">
          <PageHeader
            eyebrow="Tenant Management"
            title="Tenants"
            description="จัดการบริษัทลูกค้าที่เชื่อมต่อกับ Goblin AI"
          />

          <section className="mt-6 grid gap-4 sm:grid-cols-3">
            <StatCard
              label="Total Tenants"
              value={totalTenants}
            />

            <StatCard
              label="Active Tenants"
              value={activeTenants}
              tone="success"
            />

            <StatCard
              label="Trial Tenants"
              value={trialTenants}
            />
          </section>

          <section className="mt-6 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="border-b border-slate-200 px-6 py-5">
              <h2 className="text-lg font-bold text-slate-950">
                Tenant List
              </h2>

              <p className="mt-1 text-sm text-slate-600">
                รายการบริษัทลูกค้าในระบบ
              </p>
            </div>

            {tenants.length === 0 ? (
              <div className="px-6 py-16 text-center">
                <p className="text-sm font-medium text-slate-600">
                  No tenants found
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="min-w-full divide-y divide-slate-200">
                  <thead className="bg-slate-100">
                    <tr>
                      <th className="px-6 py-3 text-left text-xs font-bold uppercase tracking-wider text-slate-700">
                        Tenant
                      </th>

                      <th className="px-6 py-3 text-left text-xs font-bold uppercase tracking-wider text-slate-700">
                        Business Type
                      </th>

                      <th className="px-6 py-3 text-left text-xs font-bold uppercase tracking-wider text-slate-700">
                        Status
                      </th>

                      <th className="px-6 py-3 text-left text-xs font-bold uppercase tracking-wider text-slate-700">
                        Created
                      </th>
                    </tr>
                  </thead>

                  <tbody className="divide-y divide-slate-200 bg-white">
                    {tenants.map((tenant) => (
                      <tr
                        key={tenant.tenant_id}
                        className="transition-colors hover:bg-emerald-50/50"
                      >
                        <td className="px-6 py-4">
                          <p className="text-sm font-bold text-slate-950">
                            {tenant.tenant_name}
                          </p>

                          <p className="mt-1 text-xs font-medium text-slate-500">
                            {tenant.tenant_id}
                          </p>
                        </td>

                        <td className="whitespace-nowrap px-6 py-4 text-sm font-semibold text-slate-800">
                          {tenant.business_type}
                        </td>

                        <td className="whitespace-nowrap px-6 py-4">
                          <StatusBadge
                            status={tenant.status}
                          />
                        </td>

                        <td className="whitespace-nowrap px-6 py-4 text-sm font-semibold text-slate-700">
                          {formatDate(tenant.created_at)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      </div>
    </MainLayout>
  );
}