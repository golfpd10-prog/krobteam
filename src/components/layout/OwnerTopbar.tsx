"use client";

import { usePathname } from "next/navigation";

import { useMobileSidebar } from "@/components/layout/MobileSidebarProvider";
import NotificationBell from "@/components/layout/NotificationBell";
import { resolveCompanyLogo } from "@/lib/company-logo";

// Mirrors docs/owner-mode-mockup-v3.html's `titles` object exactly -- the
// mockup's topbar title/subtitle is always derived from which page you're
// on, never from a specific record (even Task Detail just shows the
// generic "รายละเอียดงาน" / "บทสนทนาและไฟล์ที่เกี่ยวข้อง" -- the real task
// title lives inside the page body, not the topbar).
const PAGE_TITLES: {
  match: (pathname: string) => boolean;
  title: string;
  subtitle: string;
}[] = [
  {
    match: (p) => p === "/app",
    title: "แดชบอร์ด",
    subtitle: "ภาพรวมร้านของคุณวันนี้",
  },
  {
    match: (p) => p === "/app/activity",
    title: "กิจกรรมทั้งหมด",
    subtitle: "งานทั้งหมดที่มะลิและทีมกำลังดูแลให้",
  },
  {
    match: (p) => /^\/app\/tasks\/\d+$/.test(p),
    title: "รายละเอียดงาน",
    subtitle: "บทสนทนาและไฟล์ที่เกี่ยวข้อง",
  },
  {
    match: (p) => p === "/app/customers",
    title: "ลูกค้า",
    subtitle: "ข้อมูลลูกค้าของร้านคุณ",
  },
  {
    match: (p) => p === "/app/company",
    title: "ข้อมูลบริษัท",
    subtitle: "ข้อมูลร้านที่มะลิใช้อ้างอิงตอนทำงาน",
  },
  {
    match: (p) => p === "/app/products",
    title: "สินค้า",
    subtitle: "ข้อมูลสินค้า เมนู ราคา และโปรโมชั่น",
  },
  {
    match: (p) => /^\/app\/products\/\d+$/.test(p),
    title: "รายละเอียดสินค้า",
    subtitle: "ดูและแก้ไขข้อมูลสินค้า",
  },
];

const DEFAULT_TITLE = {
  title: "KrobTeam",
  subtitle: "สำหรับเจ้าของร้าน",
};

export default function OwnerTopbar({
  tenantName,
  email,
  logoKey,
  logoUrl,
  tenantId,
}: {
  tenantName: string | null;
  email: string;
  logoKey: string | null;
  logoUrl: string | null;
  tenantId: number | null;
}) {
  const pathname = usePathname();
  const matched = PAGE_TITLES.find((entry) =>
    entry.match(pathname),
  );
  const { title, subtitle } = matched ?? DEFAULT_TITLE;
  const { toggle: toggleMobileSidebar } = useMobileSidebar();

  const logo = resolveCompanyLogo(logoKey);

  return (
    <header className="flex h-[64px] items-center justify-between border-b border-owner-border bg-owner-surface px-4 md:h-[74px] md:px-[clamp(20px,4vw,54px)]">
      <div className="flex items-center gap-3">
        {/* md:hidden -- OwnerSidebar.tsx is back in normal sticky flow
            above that breakpoint, so there's nothing to toggle. color is
            inline -- see StudioEntityModal.tsx's palette note: globals.css's
            unlayered `button { color: inherit }` beats any Tailwind
            text-* class on a <button>. */}
        <button
          type="button"
          onClick={toggleMobileSidebar}
          aria-label="เปิดเมนู"
          className="shrink-0 rounded-lg border border-owner-border p-2 text-[18px] leading-none md:hidden"
          style={{ color: "#101936" }}
        >
          ☰
        </button>

        <div>
          {/* fontWeight is inline -- see src/app/app/page.tsx's note on
              why: this is the one heading rendered on every /app/* page,
              so if the font-bold utility isn't reliably winning here it's
              the highest-impact place to guarantee it directly rather than
              rely on the class. */}
          <h1
            className="m-0 text-[19px] text-owner-ink"
            style={{ fontWeight: 700 }}
          >
            {title}
          </h1>
          <p className="m-0 mt-0.5 text-[12.5px] text-owner-ink-2">
            {subtitle}
          </p>
        </div>
      </div>

      <div className="flex min-w-0 items-center gap-2.5">
        <NotificationBell tenantId={tenantId} />

        <div className="min-w-0 text-right text-[12.5px] text-owner-ink-2">
          <b className="block truncate text-[13px] text-owner-ink">
            {tenantName ?? "โหมดพรีวิวแอดมิน"}
          </b>
          <span className="block truncate">{email}</span>
        </div>

        {logoUrl ? (
          <img
            src={logoUrl}
            alt="โลโก้บริษัท"
            className="h-8 w-8 shrink-0 rounded-full object-cover"
          />
        ) : (
          <div
            className="flex h-8 w-8 items-center justify-center rounded-full text-sm"
            style={{ background: logo.color }}
          >
            {logo.emoji}
          </div>
        )}
      </div>
    </header>
  );
}
