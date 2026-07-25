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
    <div className="px-7 py-6">
      <div className="rounded-[14px] border border-owner-border bg-owner-surface px-5 py-4.5">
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
