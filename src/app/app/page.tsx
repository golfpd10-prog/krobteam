import Link from "next/link";

import AdminPreviewNotice from "@/components/layout/AdminPreviewNotice";
import OwnerEmployeeGrid from "@/components/dashboard/OwnerEmployeeGrid";
import OpenChatButton from "@/components/secretary-mali/OpenChatButton";
import {
  describeOwnerActivity,
  getOwnerActivity,
  summarizeOwnerActivity,
} from "@/lib/owner-activity";
import {
  getOwnerEmployeeStatuses,
  getOwnerMonthlyReport,
} from "@/lib/owner-dashboard";
import { requireOwnerUser } from "@/lib/owner-auth";
import { listProducts } from "@/lib/owner-products";
import { getTenantName } from "@/lib/owner-tenant";

export const dynamic = "force-dynamic";

const RECENT_ACTIVITY_LIMIT = 4;

function formatGreetingDate(): string {
  return new Intl.DateTimeFormat("th-TH", {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: "Asia/Bangkok",
  }).format(new Date());
}

export default async function OwnerDashboardPage() {
  const user = await requireOwnerUser();

  if (user.tenantId === null) {
    return <AdminPreviewNotice />;
  }

  const [tenantName, employeeStatuses, monthlyReport, activity, products] =
    await Promise.all([
      getTenantName(user.tenantId),
      getOwnerEmployeeStatuses(user.tenantId),
      getOwnerMonthlyReport(user.tenantId),
      getOwnerActivity(user.tenantId),
      listProducts(user.tenantId),
    ]);

  const busyKeys = new Set(
    (
      Object.entries(employeeStatuses) as [
        keyof typeof employeeStatuses,
        boolean,
      ][]
    )
      .filter(([, isBusy]) => isBusy)
      .map(([key]) => key),
  );

  const stats = summarizeOwnerActivity(activity);
  const recentActivity = activity.slice(0, RECENT_ACTIVITY_LIMIT);

  return (
    <div className="px-7 py-6">
      <div className="mb-4">
        <h2 className="m-0 text-xl font-bold text-owner-ink">
          สวัสดีค่ะ 👋
        </h2>
        <p className="m-0 mt-1 text-[13px] text-owner-ink-2">
          นี่คือสรุปงานของ{tenantName ?? "ร้านคุณ"}วันนี้ —{" "}
          {formatGreetingDate()}
        </p>
      </div>

      {/* 1. ทีมงาน AI ของคุณ */}
      <div className="mb-4 rounded-[14px] border border-owner-border bg-owner-surface px-5 py-4.5">
        <div className="mb-0.5 text-[15px] font-bold text-owner-ink">
          ทีมงาน AI ของคุณ
        </div>
        <div className="mb-4 text-[12.5px] text-owner-ink-2">
          พนักงาน AI ที่ดูแลร้านของคุณอยู่ตอนนี้ — ทักทายคุณทุกครั้งที่เข้าระบบ
        </div>

        <OwnerEmployeeGrid busyKeys={busyKeys} />
      </div>

      {/* 2. รายงานสรุปผลงานเดือนนี้ */}
      <div className="mb-4 rounded-[14px] border border-owner-border bg-owner-surface px-5 py-4.5">
        <div className="mb-2 flex items-baseline justify-between">
          <div className="text-[15px] font-bold text-owner-ink">
            รายงานสรุปผลงานเดือนนี้
          </div>
          <span className="text-xs text-owner-muted">
            {new Intl.DateTimeFormat("th-TH", {
              month: "long",
              year: "numeric",
              timeZone: "Asia/Bangkok",
            }).format(new Date())}
          </span>
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
          <div>
            <div className="mb-1.5 text-[11.5px] text-owner-ink-2">
              ภาพที่ทำ
            </div>
            <div className="text-[23px] font-bold leading-none text-owner-ink">
              {monthlyReport.imagesCount} ภาพ
            </div>
          </div>

          <div>
            <div className="mb-1.5 text-[11.5px] text-owner-ink-2">
              วิดีโอที่ทำ
            </div>
            <div className="text-[23px] font-bold leading-none text-owner-ink">
              {monthlyReport.videosCount} คลิป
            </div>
          </div>

          <div>
            <div className="mb-1.5 text-[11.5px] text-owner-ink-2">
              ลูกค้าใหม่
            </div>
            <div className="text-[23px] font-bold leading-none text-owner-muted">
              —
            </div>
          </div>

          <div>
            <div className="mb-1.5 text-[11.5px] text-owner-ink-2">
              ลูกค้าเก่า
            </div>
            <div className="text-[23px] font-bold leading-none text-owner-muted">
              —
            </div>
          </div>

          <div>
            <div className="mb-1.5 text-[11.5px] text-owner-ink-2">
              ยอดขาย (โดยประมาณ)
            </div>
            <div className="text-[23px] font-bold leading-none text-owner-muted">
              —
            </div>
          </div>
        </div>

        <div className="mt-3.5 rounded-[10px] border border-dashed border-owner-border bg-owner-plane px-3.5 py-3 text-xs text-owner-muted">
          ตัวเลขยอดขายและลูกค้าเป็นข้อมูลตัวอย่าง — จะแม่นยำจริงเมื่อเชื่อมต่อระบบขาย/ช่องทางขายตามที่คุยกันไว้ในหน้าลูกค้า
        </div>
      </div>

      {/* 3. สถานะงาน 4 ช่อง */}
      <div className="mb-4 grid grid-cols-2 gap-3.5 sm:grid-cols-4">
        <Link
          href="/app/activity"
          className="rounded-[14px] border border-owner-border bg-owner-surface px-4 py-3.5 hover:shadow-[0_0_0_2px_var(--color-owner-brand-soft)]"
        >
          <div className="mb-1.5 text-[11.5px] text-owner-ink-2">
            รอคุณตัดสินใจ
          </div>
          <div className="text-[23px] font-bold leading-none text-owner-warning">
            {stats.awaitingDecision}
          </div>
        </Link>

        <Link
          href="/app/activity"
          className="rounded-[14px] border border-owner-border bg-owner-surface px-4 py-3.5 hover:shadow-[0_0_0_2px_var(--color-owner-brand-soft)]"
        >
          <div className="mb-1.5 text-[11.5px] text-owner-ink-2">
            กำลังดำเนินการ
          </div>
          <div className="text-[23px] font-bold leading-none text-owner-ink">
            {stats.inProgress}
          </div>
        </Link>

        <Link
          href="/app/activity"
          className="rounded-[14px] border border-owner-border bg-owner-surface px-4 py-3.5 hover:shadow-[0_0_0_2px_var(--color-owner-brand-soft)]"
        >
          <div className="mb-1.5 text-[11.5px] text-owner-ink-2">
            เสร็จแล้วเดือนนี้
          </div>
          <div className="text-[23px] font-bold leading-none text-owner-ink">
            {stats.doneThisMonth}
          </div>
        </Link>

        <Link
          href="/app/activity"
          className="rounded-[14px] border border-owner-border bg-owner-surface px-4 py-3.5 hover:shadow-[0_0_0_2px_var(--color-owner-brand-soft)]"
        >
          <div className="mb-1.5 text-[11.5px] text-owner-ink-2">
            ถูกปฏิเสธ
          </div>
          <div className="text-[23px] font-bold leading-none text-owner-critical">
            {stats.rejected}
          </div>
        </Link>
      </div>

      {/* 4. กิจกรรมล่าสุด + คุยกับมะลิ/สินค้าขายดี */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1.3fr_1fr] lg:items-start">
        <div className="rounded-[14px] border border-owner-border bg-owner-surface px-5 py-4.5">
          <div className="mb-2 flex items-baseline justify-between">
            <div className="text-[15px] font-bold text-owner-ink">
              กิจกรรมล่าสุด
            </div>
            <Link
              href="/app/activity"
              className="text-[12.5px] font-semibold text-owner-brand-dark"
            >
              ดูทั้งหมด →
            </Link>
          </div>

          {recentActivity.length === 0 ? (
            <p className="py-6 text-sm text-owner-muted">
              ยังไม่มีกิจกรรม
            </p>
          ) : (
            <div>
              {recentActivity.map((row) => {
                const { icon, text } = describeOwnerActivity(row);

                return (
                  <Link
                    key={row.taskId}
                    href={`/app/tasks/${row.taskId}`}
                    className="flex gap-3 border-b border-owner-grid py-2.5 last:border-b-0 hover:bg-owner-brand-soft"
                  >
                    <span className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-[9px] bg-owner-brand-soft text-sm text-owner-brand-dark">
                      {icon}
                    </span>

                    <span className="text-[13px] text-owner-ink">
                      {text}
                    </span>
                  </Link>
                );
              })}
            </div>
          )}
        </div>

        <div>
          <div className="mb-4 flex items-center justify-between gap-4 rounded-[14px] bg-gradient-to-br from-owner-brand to-[#16815a] px-5 py-4.5 text-white">
            <div>
              <h3 className="m-0 mb-1 text-[15px] font-bold">
                คุยกับมะลิ
              </h3>
              <p className="m-0 text-xs opacity-90">
                สั่งงานใหม่หรือถามความคืบหน้าได้เลย
              </p>
            </div>

            <OpenChatButton className="rounded-lg bg-white px-4 py-2 text-[13px] font-bold text-owner-brand-dark">
              เปิดแชท
            </OpenChatButton>
          </div>

          <div className="rounded-[14px] border border-owner-border bg-owner-surface px-5 py-4.5">
            <div className="mb-2 flex items-baseline justify-between">
              <div className="text-[15px] font-bold text-owner-ink">
                5 อันดับสินค้าขายดี
              </div>
              <Link
                href="/app/products"
                className="text-[12.5px] font-semibold text-owner-brand-dark"
              >
                ดูทั้งหมด →
              </Link>
            </div>

            {products.length === 0 ? (
              <p className="py-4 text-[12.5px] leading-6 text-owner-muted">
                ยังไม่มีสินค้าในระบบ — เพิ่มได้ที่หน้า
                <Link
                  href="/app/products"
                  prefetch={false}
                  className="font-semibold text-owner-brand-dark"
                >
                  {" "}
                  สินค้า
                </Link>
              </p>
            ) : (
              // There is still no real "units sold" figure anywhere (no
              // POS/sales-channel integration) -- listing products here
              // under a "bestseller" heading without real sales data would
              // misrepresent them as ranked, so this stays an honest
              // explanation even once products exist (see Phase E notes).
              <p className="py-4 text-[12.5px] leading-6 text-owner-muted">
                มีสินค้าในระบบแล้ว {products.length} รายการ
                แต่ยังไม่มีข้อมูลยอดขายจริง (ยังไม่ได้เชื่อมต่อระบบขาย)
                จึงยังจัดอันดับสินค้าขายดีไม่ได้
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
