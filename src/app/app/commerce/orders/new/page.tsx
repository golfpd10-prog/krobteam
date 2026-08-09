import Link from "next/link";
import { notFound } from "next/navigation";

import ManualOrderForm from "@/components/commerce/ManualOrderForm";
import { requireOwnerUser } from "@/lib/owner-auth";

export const dynamic = "force-dynamic";

export default async function NewManualOrderPage() {
  const user = await requireOwnerUser();

  // Same reasoning as /app/customers/new -- an Admin session with no
  // tenant has nowhere real to save this.
  if (user.tenantId === null) {
    notFound();
  }

  return (
    <div className="px-7 py-6">
      <Link
        href="/app/commerce"
        prefetch={false}
        className="mb-3.5 inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-owner-brand-dark"
      >
        ← กลับไปหน้า Commerce
      </Link>

      <div className="rounded-[14px] border border-owner-border bg-owner-surface px-5 py-4.5">
        <div className="text-[15px] font-bold text-owner-ink">
          สร้างออเดอร์ด้วยตนเอง
        </div>
        <div className="mb-4 text-[12.5px] text-owner-ink-2">
          สำหรับออเดอร์ที่มาจากแชท Facebook/LINE หรือช่องทางที่ยังไม่ได้เชื่อมต่อระบบ
        </div>

        <ManualOrderForm />
      </div>
    </div>
  );
}
