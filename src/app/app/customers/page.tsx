import { requireOwnerUser } from "@/lib/owner-auth";

export const dynamic = "force-dynamic";

// There is no real shop-customer data source yet (no customers table, no
// POS/channel integration) -- the Admin "Customers" page tracks AI chat
// session participants, a different concept, not shop customers, so it
// must not be reused here. Phase F builds the real version starting with
// manual entry (see docs/owner-mode-mockup-v3.html's customers empty-note).
export default async function OwnerCustomersPage() {
  await requireOwnerUser();

  return (
    <div className="mx-auto max-w-2xl px-6 py-16 text-center">
      <h1 className="text-xl font-bold text-owner-ink">ลูกค้า</h1>

      <p className="mt-3 text-sm leading-6 text-owner-ink-2">
        ตอนนี้ยังไม่มีระบบบันทึกข้อมูลลูกค้าอัตโนมัติ —
        เร็วๆ นี้จะเปิดให้เพิ่มลูกค้าด้วยตนเองได้ก่อน
        แล้วค่อยเชื่อมต่อช่องทางขายอัตโนมัติในภายหลัง
      </p>
    </div>
  );
}
