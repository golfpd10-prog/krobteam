import AdminPreviewNotice from "@/components/layout/AdminPreviewNotice";
import CustomerList from "@/components/customers/CustomerList";
import { requireOwnerUser } from "@/lib/owner-auth";
import { listCustomers } from "@/lib/owner-customers";

export const dynamic = "force-dynamic";

export default async function OwnerCustomersPage() {
  const user = await requireOwnerUser();

  if (user.tenantId === null) {
    return <AdminPreviewNotice />;
  }

  const customers = await listCustomers(user.tenantId);

  return (
    <div className="mx-auto w-full max-w-[1180px] px-4 py-6 sm:px-7 sm:py-8 lg:px-[clamp(20px,4vw,54px)] lg:py-[42px] lg:pb-[72px]">
      <div className="rounded-[18px] border border-owner-border bg-owner-surface px-5 py-5 shadow-[0_10px_30px_rgba(16,25,54,0.04)] sm:px-6 sm:py-6">
        <div className="mb-0.5 text-[15px] font-bold text-owner-ink">
          ลูกค้าของร้าน
        </div>
        <div className="mb-4 text-[12.5px] text-owner-ink-2">
          ข้อมูลลูกค้าประจำที่ร้านบันทึกไว้กับมะลิ
        </div>

        <CustomerList customers={customers} />
      </div>
    </div>
  );
}
