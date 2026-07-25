import Link from "next/link";
import { notFound } from "next/navigation";

import CustomerForm from "@/components/customers/CustomerForm";
import { requireOwnerUser } from "@/lib/owner-auth";

export const dynamic = "force-dynamic";

export default async function NewOwnerCustomerPage() {
  const user = await requireOwnerUser();

  // Same reasoning as /app/products/new -- an Admin session with no tenant
  // has nowhere real to save this.
  if (user.tenantId === null) {
    notFound();
  }

  return (
    <div className="px-7 py-6">
      <Link
        href="/app/customers"
        prefetch={false}
        className="mb-3.5 inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-owner-brand-dark"
      >
        ← กลับไปหน้าลูกค้า
      </Link>

      <div className="rounded-[14px] border border-owner-border bg-owner-surface px-5 py-4.5">
        <div className="text-[15px] font-bold text-owner-ink">
          เพิ่มลูกค้าใหม่
        </div>
        <div className="mb-4 text-[12.5px] text-owner-ink-2">
          กรอกข้อมูลลูกค้าให้ครบแล้วกดเพิ่มลูกค้าได้เลยค่ะ
        </div>

        <CustomerForm />
      </div>
    </div>
  );
}
