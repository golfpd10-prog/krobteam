import Link from "next/link";

import AdminPreviewNotice from "@/components/layout/AdminPreviewNotice";
import CompanyInfoForm from "@/components/company/CompanyInfoForm";
import { requireOwnerUser } from "@/lib/owner-auth";
import { getCompanyInfo } from "@/lib/owner-tenant";

export const dynamic = "force-dynamic";

export default async function OwnerCompanyPage() {
  const user = await requireOwnerUser();

  if (user.tenantId === null) {
    return <AdminPreviewNotice />;
  }

  const companyInfo = await getCompanyInfo(user.tenantId);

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
    <div className="px-7 py-6">
      <div className="rounded-[14px] border border-owner-border bg-owner-surface px-5 py-4.5">
        <div className="text-[15px] font-bold text-owner-ink">
          ข้อมูลบริษัท
        </div>
        <div className="mb-4 text-[12.5px] text-owner-ink-2">
          ข้อมูลนี้มะลิจะใช้อ้างอิงเวลาทำงานให้ร้านของคุณ และใช้แสดงในระบบ
        </div>

        <CompanyInfoForm initial={companyInfo} />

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
