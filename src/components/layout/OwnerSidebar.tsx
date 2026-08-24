"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import LogoutButton from "@/components/auth/LogoutButton";
import { useMobileSidebar } from "@/components/layout/MobileSidebarProvider";
import { useChatWidget } from "@/components/secretary-mali/ChatWidgetProvider";
import { tenantHasModule, type ModuleId } from "@/lib/module-access";
import { planShowsModuleInSidebar } from "@/lib/plan-access";

const navigationItems: { label: string; href: string; icon: string; moduleId: ModuleId }[] = [
  { label: "แดชบอร์ด", href: "/app", icon: "⌂", moduleId: "dashboard" },
  { label: "กิจกรรมทั้งหมด", href: "/app/activity", icon: "◷", moduleId: "activity" },
  { label: "ลูกค้า", href: "/app/customers", icon: "♙", moduleId: "customers" },
  { label: "ข้อมูลบริษัท", href: "/app/company", icon: "▣", moduleId: "company" },
  { label: "สินค้า", href: "/app/products", icon: "◇", moduleId: "products" },
  // "คลังความรู้" removed as its own nav item (Round 6, Owner confirmed):
  // Knowledge Base management moved into "ข้อมูลบริษัท"'s own tab
  // (CompanyTabs.tsx), /app/knowledge-bases now just redirects there.
  // "Commerce" -- Owner's explicit naming choice (2026-08-08, dropped
  // "Marketplace" repo-wide) to avoid confusion with "Marketing" in the
  // same list. Same /app/commerce route as the Dashboard's Commerce
  // department card; both entry points to the same page is intentional,
  // matches the mockup.
  { label: "Commerce", href: "/app/commerce", icon: "▦", moduleId: "commerce" },
  // "Publishing" removed as its own nav item (Facebook App Review passed,
  // Owner confirmed): the Facebook/Instagram connection UI it hosted is
  // now Company's "การเชื่อมต่อ" tab only -- /app/publishing itself just
  // redirects there now (see its page.tsx).
  { label: "Marketing", href: "/app/marketing", icon: "✦", moduleId: "marketing" },
  { label: "Studio", href: "/app/studio", icon: "✣", moduleId: "studio" },
  // Round 6 P1-2 correction: new page, not gated by plan (same reasoning
  // as Studio itself -- see plan-access.ts's gatedDepartmentForPath
  // comment) since it just lists what Studio's "ตั้งเวลา" action saved.
  { label: "Agenda CMO", href: "/app/agenda-cmo", icon: "▤", moduleId: "agenda-cmo" },
  { label: "เติมเครดิต/แพ็กเกจ", href: "/app/billing", icon: "◉", moduleId: "billing" },
];

export default function OwnerSidebar({
  tenantName,
  enabledModules,
  plan,
}: {
  tenantName: string | null;
  // null = unrestricted, every item shows (every tenant today) -- see
  // module-access.ts's own comment for the full contract. Hiding a link
  // here is a UX convenience only; src/proxy.ts is what actually
  // enforces this server-side.
  enabledModules: ModuleId[] | null;
  // Drives the real menu-visibility gate now (src/lib/plan-access.ts's
  // planShowsModuleInSidebar) -- independent of, and stacking with,
  // enabledModules above. Hiding a link here is still a UX convenience
  // only; src/proxy.ts's plan gate is what actually enforces this
  // server-side.
  plan: string;
}) {
  const pathname = usePathname();
  const visibleItems = navigationItems.filter(
    (item) =>
      tenantHasModule(enabledModules, item.moduleId) &&
      planShowsModuleInSidebar(plan, item.moduleId),
  );
  const { isOpen: isChatOpen } = useChatWidget();
  const { isOpen: isMobileOpen, close: closeMobileSidebar } =
    useMobileSidebar();

  // The chat drawer widens into real layout space (not a floating overlay)
  // when open -- the sidebar gets out of the way entirely rather than
  // competing for the same now-scarcer width, per Owner request.
  if (isChatOpen) {
    return null;
  }

  return (
    <aside
      className={[
        "flex h-screen w-[244px] shrink-0 flex-col gap-[22px] overflow-y-auto px-4 pt-[25px] pb-[18px] text-white transition-transform duration-200",
        // 3-stop gradient is the actual rendered sidebar background in the
        // 2026 logo palette refresh (docs/mockup-reference/globals.css
        // ~line 425) -- kept as an inline gradient here rather than a flat
        // --color-owner-sidebar token, which only holds the gradient's
        // darkest stop as a fallback (see globals.css's token comment).
        "bg-[linear-gradient(180deg,#081231_0%,#111943_60%,#15134b_100%)]",
        // Below md, this is an off-canvas drawer (fixed, translated
        // off-screen until MobileSidebarProvider's isOpen flips) instead
        // of the always-visible sticky flex sibling it is at md+ -- see
        // MobileSidebarProvider.tsx's comment on why this exists.
        "fixed inset-y-0 left-0 z-40",
        isMobileOpen ? "translate-x-0" : "-translate-x-full",
        "md:sticky md:top-0 md:z-auto md:translate-x-0",
      ].join(" ")}
    >
      <div className="flex justify-center">
        <img
          src="/krobteam-logo-circle.png"
          alt="KrobTeam"
          className="h-[78px] w-[78px] rounded-full object-cover drop-shadow-[0_8px_16px_rgba(0,0,0,0.4)]"
        />
      </div>

      <nav
        aria-label="Main navigation"
        className="flex flex-1 flex-col gap-[5px]"
      >
        {visibleItems.map((item) => {
          const isActive =
            item.href === "/app"
              ? pathname === "/app"
              : pathname === item.href ||
                pathname.startsWith(`${item.href}/`);

          return (
            <Link
              key={item.label}
              href={item.href}
              prefetch={false}
              onClick={closeMobileSidebar}
              className={[
                "flex min-h-[42px] items-center gap-3 rounded-[9px] px-3 text-[13px] transition-colors",
                isActive
                  ? // Rendered active-nav gradient + shadow, same source
                    // as the sidebar background above.
                    "bg-[linear-gradient(115deg,#008cff,#5338f2)] font-semibold text-white shadow-[0_8px_23px_rgba(0,29,108,0.4)]"
                  : "text-[#d7d8dc] hover:bg-[#1a2c6355]",
              ].join(" ")}
            >
              <span className="w-4 shrink-0 text-center text-[13px]" aria-hidden>
                {item.icon}
              </span>

              <span>{item.label}</span>

              {item.href === "/app/marketing" && (
                <span className="ml-auto rounded px-1.5 py-0.5 text-[8px] font-extrabold text-[#17191e]" style={{ background: "#dcbf73" }}>
                  PRO
                </span>
              )}
            </Link>
          );
        })}
      </nav>

      <div className="mt-auto border-t border-white/[0.08] px-2 pt-3.5 text-[11px] text-owner-sidebar-soft">
        {tenantName ?? "โหมดพรีวิวแอดมิน"}
        <br />
        เข้าสู่ระบบในฐานะเจ้าของร้าน
        <div className="mt-2">
          <LogoutButton className="text-[11px] font-semibold text-owner-sidebar-soft hover:text-white" />
        </div>
      </div>
    </aside>
  );
}
