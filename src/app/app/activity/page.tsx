import AdminPreviewNotice from "@/components/layout/AdminPreviewNotice";
import OpenChatButton from "@/components/secretary-mali/OpenChatButton";
import OwnerActivityTable from "@/components/tasks/OwnerActivityTable";
import { getOwnerActivity } from "@/lib/owner-activity";
import { requireOwnerUser } from "@/lib/owner-auth";

export const dynamic = "force-dynamic";

type PageProps = {
  searchParams: Promise<{
    status?: string;
  }>;
};

export default async function OwnerActivityPage({
  searchParams,
}: PageProps) {
  const user = await requireOwnerUser();
  const { status } = await searchParams;

  if (user.tenantId === null) {
    return <AdminPreviewNotice />;
  }

  const rows = await getOwnerActivity(user.tenantId);

  return (
    <div className="px-7 py-6">
      <div className="rounded-[14px] border border-owner-border bg-owner-surface px-5 py-4.5">
        <div className="mb-0.5 flex items-center justify-between">
          <div>
            <div className="mb-0.5 text-[15px] font-bold text-owner-ink">
              กิจกรรมทั้งหมด
            </div>
            <div className="text-xs text-owner-muted">
              คลิกแต่ละงานเพื่อดูบทสนทนาและไฟล์ที่ดาวน์โหลดได้
            </div>
          </div>

          <OpenChatButton className="rounded-lg bg-owner-brand px-4 py-2 text-[13px] font-semibold text-white hover:bg-owner-brand-dark">
            + สั่งงานใหม่
          </OpenChatButton>
        </div>

        <div className="mt-4">
          <OwnerActivityTable
            rows={rows}
            tenantId={user.tenantId}
            initialStatus={status}
          />
        </div>
      </div>
    </div>
  );
}
