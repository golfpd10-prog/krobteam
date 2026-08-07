import Link from "next/link";
import { notFound } from "next/navigation";

import ProductForm from "@/components/products/ProductForm";
import { requireOwnerUser } from "@/lib/owner-auth";

export const dynamic = "force-dynamic";

export default async function NewOwnerProductPage() {
  const user = await requireOwnerUser();

  // No Admin-preview concept for creating data that belongs to a specific
  // shop -- an Admin session with no tenant has nowhere real to save this.
  if (user.tenantId === null) {
    notFound();
  }

  return (
    <div className="mx-auto w-full max-w-[1180px] px-4 py-6 sm:px-7 sm:py-8 lg:px-[clamp(20px,4vw,54px)] lg:py-[42px] lg:pb-[72px]">
      <Link
        href="/app/products"
        prefetch={false}
        className="mb-3.5 inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-owner-brand-dark"
      >
        ← กลับไปหน้าสินค้า
      </Link>

      <div className="rounded-[18px] border border-owner-border bg-owner-surface px-5 py-5 shadow-[0_10px_30px_rgba(16,25,54,0.04)] sm:px-6 sm:py-6">
        <div className="text-[15px] font-bold text-owner-ink">
          เพิ่มสินค้าใหม่
        </div>
        <div className="mb-4 text-[12.5px] text-owner-ink-2">
          กรอกข้อมูลสินค้าให้ครบแล้วกดเพิ่มสินค้าได้เลยค่ะ
        </div>

        <ProductForm mode="create" />
      </div>
    </div>
  );
}
