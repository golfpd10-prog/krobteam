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
    <div className="mx-auto w-full max-w-[1180px] px-4 py-6 sm:px-7 sm:py-8 lg:px-[clamp(20px,4vw,54px)] lg:py-[42px] lg:pb-[72px]">
      <div className="rounded-[18px] border border-owner-border bg-owner-surface px-5 py-5 shadow-[0_10px_30px_rgba(16,25,54,0.04)] sm:px-6 sm:py-6">
        <div className="mb-0.5 flex items-center justify-between">
          <div>
            <div className="mb-0.5 text-[15px] font-bold text-owner-ink">
              กิจกรรมทั้งหมด
            </div>
            <div className="text-xs text-owner-muted">
              คลิกแต่ละงานเพื่อดูบทสนทนาและไฟล์ที่ดาวน์โหลดได้
            </div>
          </div>

          <OpenChatButton className="min-h-[40px] rounded-[10px] bg-owner-brand px-4 text-[13px] font-semibold text-white hover:bg-owner-brand-dark">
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
