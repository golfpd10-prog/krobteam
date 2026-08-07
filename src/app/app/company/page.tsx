import Link from "next/link";

import CompanyTabs from "@/components/company/CompanyTabs";
import AdminPreviewNotice from "@/components/layout/AdminPreviewNotice";
import { getOwnKnowledgeBases } from "@/lib/owner-knowledge-bases";
import { requireOwnerUser } from "@/lib/owner-auth";
import { getCompanyInfo } from "@/lib/owner-tenant";

export const dynamic = "force-dynamic";

export default async function OwnerCompanyPage() {
  const user = await requireOwnerUser();

  if (user.tenantId === null) {
    return <AdminPreviewNotice />;
  }

  const [companyInfo, knowledgeBases] = await Promise.all([
    getCompanyInfo(user.tenantId),
    getOwnKnowledgeBases(user.tenantId),
  ]);

  if (!companyInfo) {
    return (
      <div className="mx-auto max-w-2xl px-6 py-16 text-center">
        <h1 className="text-xl font-bold text-owner-ink">
          ข้อมูลบริษัท
        </h1>
        <p className="mt-3 text-sm leading-6 text-owner-ink-2">
          ไม่พบข้อมูลร้านของคุณ กรุณาลองใหม่อีกครั้งค่ะ
        </p>
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-[1180px] px-4 py-6 sm:px-7 sm:py-8 lg:px-[clamp(20px,4vw,54px)] lg:py-[42px] lg:pb-[72px]">
      <div className="rounded-[18px] border border-owner-border bg-owner-surface px-5 py-5 shadow-[0_10px_30px_rgba(16,25,54,0.04)] sm:px-6 sm:py-6">
        <div className="text-[15px] font-bold text-owner-ink">
          ข้อมูลบริษัท
        </div>
        <div className="mb-4 text-[12.5px] text-owner-ink-2">
          ข้อมูลนี้มะลิจะใช้อ้างอิงเวลาทำงานให้ร้านของคุณ และใช้แสดงในระบบ
        </div>

        <CompanyTabs
          companyInfo={companyInfo}
          knowledgeBase={knowledgeBases[0] ?? null}
        />

        <hr className="my-5 border-owner-grid" />

        <p className="text-[12.5px] text-owner-ink-2">
          ข้อมูลสินค้า เมนู ราคา และโปรโมชั่น ย้ายไปอยู่ที่หน้า{" "}
          <Link
            href="/app/products"
            prefetch={false}
            className="font-semibold text-owner-brand-dark"
          >
            &quot;สินค้า&quot;
          </Link>{" "}
          แยกต่างหากแล้ว →
        </p>
      </div>
    </div>
  );
}
