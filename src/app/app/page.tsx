import Link from "next/link";

import AdminPreviewNotice from "@/components/layout/AdminPreviewNotice";
import DepartmentTeamList from "@/components/dashboard/DepartmentTeamList";
import SecretaryMaliChat from "@/components/secretary-mali/SecretaryMaliChat";
import { db } from "@/lib/db";
import {
  describeOwnerActivity,
  getOwnerActivity,
  summarizeOwnerActivity,
} from "@/lib/owner-activity";
import { getOwnerMonthlyReport } from "@/lib/owner-dashboard";
import { getOwnKnowledgeBases } from "@/lib/owner-knowledge-bases";
import { requireOwnerUser } from "@/lib/owner-auth";
import { listProducts } from "@/lib/owner-products";
import { getTenantName } from "@/lib/owner-tenant";
import { getTeamDepartmentStatuses } from "@/lib/team-departments-server";

// Chat panel's fixed height, independent of the department list's own
// (now much shorter, content-driven) height -- previously this was
// GOBLIN_COMPANY_EMBEDDED_HEIGHT, computed from the old 5-floor building's
// height so the two side-by-side boxes matched. That building is gone
// (see DepartmentTeamList.tsx); a plain constant replaces the computed
// value since nothing needs the two columns to match height anymore.
const TEAM_CHAT_PANEL_HEIGHT = 420;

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

// Same one-line query already duplicated in proxy.ts and
// /api/app/studio/credits -- not worth a shared export for a single SELECT,
// per existing precedent in this codebase.
async function getTenantPlanForDashboard(tenantId: number): Promise<string> {
  const result = await db.query<{ plan: string }>(
    `SELECT plan FROM tenants WHERE id = $1;`,
    [tenantId],
  );

  return result.rows[0]?.plan ?? "starter";
}

// Same table /api/app/studio/credits already reads (tenant_credits.balance)
// -- one more one-line query alongside getTenantPlanForDashboard rather
// than a shared export, same precedent as that function's own comment.
async function getTenantCreditBalance(tenantId: number): Promise<number> {
  const result = await db.query<{ balance: number }>(
    `SELECT balance FROM tenant_credits WHERE tenant_id = $1;`,
    [tenantId],
  );

  return result.rows[0]?.balance ?? 0;
}

const PLAN_LABEL: Record<string, string> = {
  starter: "Starter",
  growth: "Growth",
  business: "Business",
};

export default async function OwnerDashboardPage() {
  const user = await requireOwnerUser();

  if (user.tenantId === null) {
    return <AdminPreviewNotice />;
  }

  const [
    tenantName,
    plan,
    creditBalance,
    monthlyReport,
    activity,
    products,
    knowledgeBases,
  ] = await Promise.all([
    getTenantName(user.tenantId),
    getTenantPlanForDashboard(user.tenantId),
    getTenantCreditBalance(user.tenantId),
    getOwnerMonthlyReport(user.tenantId),
    getOwnerActivity(user.tenantId),
    listProducts(user.tenantId),
    getOwnKnowledgeBases(user.tenantId),
  ]);

  const departments = await getTeamDepartmentStatuses(user.tenantId, plan);

  const stats = summarizeOwnerActivity(activity);
  const recentActivity = activity.slice(0, RECENT_ACTIVITY_LIMIT);

  return (
    <div className="mx-auto w-full max-w-[1180px] px-4 py-6 sm:px-7 sm:py-8 lg:px-[clamp(20px,4vw,54px)] lg:py-[42px] lg:pb-[72px]">
      {/* eyebrow + h1 + subtitle -- same 3-part heading hierarchy as the
          mockup's .page-heading (docs/mockup-reference/globals.css
          .eyebrow/h1/p) applied to this page's own real greeting copy;
          OwnerTopbar.tsx already renders its own generic page title above
          this in the shared shell, unrelated -- not touched here. */}
      <div className="mb-6 lg:mb-8">
        {/* fontWeight is inline, not the font-extrabold/font-bold Tailwind
            classes -- live-verified (2026-08-08) that those utilities were
            not winning here despite no reproducible selector conflict found
            in globals.css; this codebase already has one confirmed
            mechanism for exactly this failure mode (globals.css's unlayered
            `button { color: inherit }`, see StudioEntityModal.tsx's palette
            note) where a plain, unlayered CSS rule beats any Tailwind
            utility regardless of specificity. Inline style always wins
            regardless of cascade layers, so it's used here directly rather
            than chasing the exact conflicting selector. */}
        <p
          className="m-0 mb-1.5 text-[11px] uppercase tracking-[0.7px] text-owner-brand-dark"
          style={{ fontWeight: 800 }}
        >
          ภาพรวมร้านของคุณ
        </p>
        <h1
          className="m-0 text-[26px] leading-[1.15] tracking-tight text-owner-ink sm:text-[32px]"
          style={{ fontWeight: 700 }}
        >
          สวัสดีค่ะ 👋
        </h1>
        <p className="m-0 mt-2 text-[13px] text-owner-ink-2">
          นี่คือสรุปงานของ {tenantName ?? "ร้านคุณ"} วันนี้ —{" "}
          {formatGreetingDate()}
        </p>
      </div>

      {/* Credit/package summary -- same gradient hero-card pattern as
          Billing's own "เครดิตของคุณ" card (src/components/billing/
          BillingView.tsx), reused verbatim rather than inventing new
          copy/styling, plus the current plan tier since this card covers
          both credit balance and package per the Owner's ask. Links to
          Billing for the full breakdown/upgrade flow. */}
      <Link
        href="/app/billing"
        className="relative mb-5 flex flex-wrap items-center justify-between gap-4 overflow-hidden rounded-[18px] px-6 py-6 lg:mb-8"
        style={{
          background:
            "radial-gradient(circle at 85% 15%, #6557e8 0%, transparent 34%), linear-gradient(120deg, #071c67 0%, #075bdc 58%, #3f3bcf 100%)",
        }}
      >
        <div>
          <div
            className="mb-1.5 text-[10.5px] font-bold uppercase tracking-[0.06em]"
            style={{ color: "#b9d9d2" }}
          >
            เครดิตของคุณ
          </div>
          <div
            className="text-[32px] leading-none text-white"
            style={{ fontFamily: "monospace", fontWeight: 700 }}
          >
            {creditBalance.toLocaleString("th-TH")}{" "}
            <span
              className="text-[14px] font-normal"
              style={{ color: "#d9e7e4" }}
            >
              เครดิต
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          <span
            className="rounded-full px-3.5 py-1.5 text-[12.5px] font-semibold text-white"
            style={{ background: "rgba(255,255,255,0.14)" }}
          >
            แพ็กเกจปัจจุบัน: {PLAN_LABEL[plan] ?? plan}
          </span>
          <span
            className="inline-flex items-center gap-1 rounded-[10px] bg-white px-4 py-2.5 text-[13px] font-semibold"
            style={{ color: "#173a9f" }}
          >
            เติมเครดิต / ดูแพ็กเกจ <span aria-hidden>→</span>
          </span>
        </div>
      </Link>

      {/* 0. แผนกในทีมของคุณ (การ์ดระดับแผนก -- ไม่มีชื่อบุคคล/persona ในหน้านี้
          เลย, มะลิ/ขนมหวาน/แต้ม ฯลฯ โผล่เฉพาะตอนเข้าไปแชทจริงในแต่ละแผนก)
          แทนที่ตึก 5 ชั้นเดิม (GoblinCompanyBuilding.tsx) ทั้งหมด, อยู่ในกล่อง
          เดียวกับแชทมะลิเหมือนเดิม แต่ไม่ยืดความสูงเท่ากันอีกต่อไป -- ฝั่ง
          แผนกสั้นกะทัดรัดตามเนื้อหาจริง ไม่ผูกกับความสูงตึกเดิมที่หายไปแล้ว */}
      <div className="mb-5 flex flex-col gap-4 rounded-[18px] border border-owner-border bg-owner-surface p-5 shadow-[0_10px_30px_rgba(16,25,54,0.04)] lg:flex-row">
        <div className="lg:w-[280px] lg:shrink-0">
          <div className="mb-2 px-1 text-[15px] font-bold text-owner-ink">
            แผนกในทีมของคุณ
          </div>
          <DepartmentTeamList initialDepartments={departments} />
        </div>

        {knowledgeBases.length === 0 ? (
          // Hero card, not the chat embed -- there's nothing for มะลิ to
          // answer from yet (no Knowledge Base), so SecretaryMaliChat's own
          // generic "มะลิยังไม่พร้อมใช้งาน" empty state undersold this as a
          // dead end instead of an entry point. Links to /app/onboarding,
          // the real 3-step wizard (OnboardingWizard.tsx: business
          // description -> shipping policy -> FAQ) that already exists and
          // already redirects back to /app once
          // tenants.onboarding_completed_at is set -- not a placeholder.
          <Link
            href="/app/onboarding"
            className="relative flex flex-1 flex-col justify-between overflow-hidden rounded-[18px] px-6 py-6"
            style={{
              minHeight: TEAM_CHAT_PANEL_HEIGHT,
              background:
                "radial-gradient(circle at 82% 12%, #6557e8 0%, transparent 34%), linear-gradient(135deg, #071c67 0%, #075bdc 55%, #3f3bcf 100%)",
            }}
          >
            <div>
              <div className="mb-3 flex items-center gap-2">
                <span
                  className="flex h-9 w-9 items-center justify-center rounded-[10px] text-[15px]"
                  style={{ background: "rgba(255,255,255,0.12)", color: "#f2d58c" }}
                >
                  ✦
                </span>
                <span
                  className="text-[10.5px] font-bold uppercase tracking-[0.06em]"
                  style={{ color: "#b9d9d2" }}
                >
                  ผู้ช่วย AI ของร้าน
                </span>
              </div>

              <h2
                className="mb-2 max-w-[80%] text-[21px] leading-[1.25] text-white"
                style={{ fontWeight: 700 }}
              >
                มาช่วยให้มะลิรู้จักร้านคุณ
              </h2>

              <p
                className="max-w-[85%] text-[12.5px] leading-[1.6]"
                style={{ color: "#d9e7e4" }}
              >
                เพิ่มข้อมูลธุรกิจเพียง 3 ขั้นตอน แล้วเริ่มสั่งงานมะลิได้เลย
              </p>
            </div>

            <span
              className="relative z-10 inline-flex w-fit items-center gap-1.5 rounded-[10px] bg-white px-4 py-2.5 text-[13px] font-semibold"
              style={{ color: "#173a9f" }}
            >
              เริ่มตั้งค่า <span aria-hidden>→</span>
            </span>

            {/* Decorative มะลิ avatar graphic, bottom-right -- matches the
                mockup's .mali-orb treatment. aria-hidden, purely visual. */}
            <div
              aria-hidden
              className="absolute flex items-center justify-center rounded-full"
              style={{
                width: 132,
                height: 132,
                right: -6,
                bottom: -8,
                background:
                  "radial-gradient(circle at 35% 28%, #c7fbff, #00cbe9 30%, #1a62ff 60%, #5b38e4 82%)",
                border: "8px solid rgba(255,255,255,0.1)",
              }}
            >
              <span
                className="rounded-full px-2.5 py-1 text-[10px] font-bold"
                style={{ background: "rgba(255,255,255,0.65)", color: "#3b5550" }}
              >
                มะลิ
              </span>
            </div>
          </Link>
        ) : (
          <div
            className="flex flex-1 flex-col overflow-hidden rounded-[10px] border border-owner-border"
            style={{ height: TEAM_CHAT_PANEL_HEIGHT }}
          >
            <div className="flex items-center gap-2.5 border-b border-owner-border px-4 py-3">
              <div className="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-full bg-owner-brand text-[13px] font-bold text-white">
                ม
              </div>
              <b className="text-sm text-owner-ink">
                มะลิ — เลขาฯ AI ของร้าน
              </b>
            </div>

            <div className="min-h-0 flex-1">
              <SecretaryMaliChat
                knowledgeBases={knowledgeBases}
                hideTechnicalDetails
                variant="widget"
              />
            </div>
          </div>
        )}
      </div>

      {/* 2. รายงานสรุปผลงานเดือนนี้ */}
      <div className="mb-5 rounded-[18px] border border-owner-border bg-owner-surface px-5 py-5 shadow-[0_10px_30px_rgba(16,25,54,0.04)] sm:px-6 sm:py-6">
        <div className="mb-3 flex items-baseline justify-between">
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

        {/* lg not sm -- see the same note on OwnerEmployeeGrid; the chat
            panel's ~50vw width commonly leaves main content between those
            two breakpoints, and 5 stat columns get uncomfortably tight
            there well before a 2-column fallback would. */}
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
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

      {/* 3. สถานะงาน 4 ช่อง -- icon-box + label/number pattern matches the
          mockup's .activity-stats article (docs/mockup-reference/
          globals.css ~line 101-105), lg not sm for the column breakpoint,
          same reason as above. */}
      <div className="mb-5 grid grid-cols-2 gap-3.5 lg:grid-cols-4">
        <Link
          href="/app/activity?status=awaitingDecision"
          prefetch={false}
          className="flex items-center gap-3 rounded-[15px] border border-owner-border bg-owner-surface p-4 shadow-[0_10px_30px_rgba(16,25,54,0.04)] hover:shadow-[0_0_0_2px_var(--color-owner-brand-soft)]"
        >
          <span className="flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-[11px] bg-owner-warning-bg text-[15px] text-owner-warning">
            ◎
          </span>
          <span>
            <span className="block text-[11.5px] text-owner-ink-2">
              รออนุมัติ
            </span>
            <span className="block text-[23px] font-bold leading-none text-owner-warning">
              {stats.awaitingDecision}
            </span>
          </span>
        </Link>

        <Link
          href="/app/activity?status=inProgress"
          prefetch={false}
          className="flex items-center gap-3 rounded-[15px] border border-owner-border bg-owner-surface p-4 shadow-[0_10px_30px_rgba(16,25,54,0.04)] hover:shadow-[0_0_0_2px_var(--color-owner-brand-soft)]"
        >
          <span className="flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-[11px] bg-owner-brand-soft text-[15px] text-owner-brand-dark">
            ↻
          </span>
          <span>
            <span className="block text-[11.5px] text-owner-ink-2">
              กำลังดำเนินการ
            </span>
            <span className="block text-[23px] font-bold leading-none text-owner-ink">
              {stats.inProgress}
            </span>
          </span>
        </Link>

        <Link
          href="/app/activity?status=doneThisMonth"
          prefetch={false}
          className="flex items-center gap-3 rounded-[15px] border border-owner-border bg-owner-surface p-4 shadow-[0_10px_30px_rgba(16,25,54,0.04)] hover:shadow-[0_0_0_2px_var(--color-owner-brand-soft)]"
        >
          <span className="flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-[11px] bg-owner-good-bg text-[15px] text-owner-good">
            ✓
          </span>
          <span>
            <span className="block text-[11.5px] text-owner-ink-2">
              เสร็จแล้วเดือนนี้
            </span>
            <span className="block text-[23px] font-bold leading-none text-owner-good">
              {stats.doneThisMonth}
            </span>
          </span>
        </Link>

        <Link
          href="/app/activity?status=rejected"
          prefetch={false}
          className="flex items-center gap-3 rounded-[15px] border border-owner-border bg-owner-surface p-4 shadow-[0_10px_30px_rgba(16,25,54,0.04)] hover:shadow-[0_0_0_2px_var(--color-owner-brand-soft)]"
        >
          <span className="flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-[11px] bg-owner-critical-bg text-[15px] text-owner-critical">
            ✕
          </span>
          <span>
            <span className="block text-[11.5px] text-owner-ink-2">
              ถูกปฏิเสธ
            </span>
            <span className="block text-[23px] font-bold leading-none text-owner-critical">
              {stats.rejected}
            </span>
          </span>
        </Link>
      </div>

      {/* 4. กิจกรรมล่าสุด + คุยกับมะลิ/สินค้าขายดี */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[1.3fr_1fr] lg:items-start">
        <div className="rounded-[18px] border border-owner-border bg-owner-surface px-5 py-5 shadow-[0_10px_30px_rgba(16,25,54,0.04)] sm:px-6 sm:py-6">
          <div className="mb-3 flex items-baseline justify-between">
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
                const isRejected = row.statusKey === "rejected";

                return (
                  <Link
                    key={row.taskId}
                    href={`/app/tasks/${row.taskId}`}
                    className="flex gap-3 border-b border-owner-grid py-2.5 last:border-b-0 hover:bg-owner-brand-soft"
                  >
                    <span
                      className={[
                        "flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-[9px] border text-sm",
                        isRejected
                          ? "border-owner-critical bg-owner-critical-bg text-owner-critical"
                          : "border-transparent bg-owner-brand-soft text-owner-brand-dark",
                      ].join(" ")}
                    >
                      {isRejected ? "✕" : icon}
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
          {/* "คุยกับมะลิ" used to have its own small card here with an
              "เปิดแชท" button -- removed as a duplicate now that the chat
              panel at the top of the page (next to "แผนกในทีมของคุณ") is
              the one, single entry point to มะลิ, with the command box
              embedded directly in it. */}
          <div className="rounded-[18px] border border-owner-border bg-owner-surface px-5 py-5 shadow-[0_10px_30px_rgba(16,25,54,0.04)] sm:px-6 sm:py-6">
            <div className="mb-3 flex items-baseline justify-between">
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
              <div className="py-4 text-[12.5px] leading-6 text-owner-muted">
                <p>ยังไม่มีสินค้าในระบบ</p>
                <Link
                  href="/app/products"
                  prefetch={false}
                  className="mt-1.5 inline-flex items-center gap-1 font-semibold text-owner-brand-dark hover:underline"
                >
                  + เพิ่มสินค้าแล้วเริ่มใช้ Studio →
                </Link>
              </div>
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
