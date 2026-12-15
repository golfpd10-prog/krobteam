import { redirect } from "next/navigation";

import LeadsManager from "@/components/dashboard/LeadsManager";
import MainLayout from "@/components/layout/MainLayout";
import PageHeader from "@/components/ui/PageHeader";
import { getCurrentUser } from "@/lib/auth-session";

export const dynamic = "force-dynamic";

// Same defense-in-depth role check as /dashboard/website: proxy.ts already
// keeps non-admin sessions out of the Admin realm.
export default async function LeadsPage() {
  const user = await getCurrentUser();

  if (!user || user.role !== "admin") {
    redirect("/app");
  }

  return (
    <MainLayout>
      <div className="min-h-full bg-slate-100 px-4 py-6 sm:px-6 sm:py-8 lg:px-8">
        <div className="mx-auto max-w-6xl">
          <PageHeader
            eyebrow="Leads"
            title="ผู้สนใจ"
            description="รายชื่อผู้ที่ส่งฟอร์มติดต่อจากเว็บ krobteam.com เรียงจากใหม่สุด"
          />

          <div className="mt-6">
            <LeadsManager />
          </div>
        </div>
      </div>
    </MainLayout>
  );
}
