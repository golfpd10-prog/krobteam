import MainLayout from "@/components/layout/MainLayout";
import NewTaskForm from "@/components/tasks/NewTaskForm";
import PageHeader from "@/components/ui/PageHeader";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

type Tenant = {
  id: number;
  tenant_name: string;
};

async function getActiveTenants(): Promise<Tenant[]> {
  const result = await db.query<Tenant>(`
    SELECT id, tenant_name
    FROM tenants
    WHERE status = 'active'
    ORDER BY tenant_name ASC;
  `);

  return result.rows;
}

export default async function NewTaskPage() {
  const tenants = await getActiveTenants();

  return (
    <MainLayout>
      <div className="min-h-full bg-slate-100 px-6 py-8 lg:px-8">
        <div className="mx-auto max-w-3xl">
          <PageHeader
            eyebrow="Task Engine"
            title="New Task"
            description="สร้างงานใหม่และมอบหมายผู้จัดการ"
          />

          <div className="mt-6">
            {tenants.length === 0 ? (
              <div className="rounded-2xl border border-amber-200 bg-amber-50 p-6">
                <p className="text-sm font-bold text-amber-950">
                  ไม่พบ Tenant ที่พร้อมใช้งาน
                </p>
              </div>
            ) : (
              <NewTaskForm tenants={tenants} />
            )}
          </div>
        </div>
      </div>
    </MainLayout>
  );
}
