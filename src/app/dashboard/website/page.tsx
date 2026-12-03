import { redirect } from "next/navigation";

import WebsiteContentForm from "@/components/dashboard/WebsiteContentForm";
import MainLayout from "@/components/layout/MainLayout";
import PageHeader from "@/components/ui/PageHeader";
import { getCurrentUser } from "@/lib/auth-session";
import { readStudioContent } from "@/lib/website-content";

export const dynamic = "force-dynamic";

// proxy.ts already blocks a non-admin session from reaching this path at
// all (everything outside /app/* is the Admin realm, and an Owner session
// gets redirected to /app before this component ever runs) -- this check
// is the same defense-in-depth the plan calls for on the API routes,
// applied here too rather than relying solely on the middleware.
export default async function WebsiteContentPage() {
  const user = await getCurrentUser();

  if (!user || user.role !== "admin") {
    redirect("/app");
  }

  const { payload, version } = await readStudioContent();

  return (
    <MainLayout>
      <div className="min-h-full bg-slate-100 px-6 py-8 lg:px-8">
        <div className="mx-auto max-w-5xl">
          <PageHeader
            eyebrow="Website"
            title="จัดการเว็บไซต์"
            description="แก้ไขเนื้อหาเว็บ agency ที่ krobteam.com"
          />

          <div className="mt-6">
            <WebsiteContentForm
              initialFeaturedPortfolioBrands={
                payload.featuredPortfolioBrands
              }
              initialStudio={payload.studio}
              initialVersion={version}
            />
          </div>
        </div>
      </div>
    </MainLayout>
  );
}
