"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import LogoutButton from "@/components/auth/LogoutButton";
import { useMobileSidebar } from "@/components/layout/MobileSidebarProvider";
import { useChatWidget } from "@/components/secretary-mali/ChatWidgetProvider";

const navigationItems = [
  { label: "แดชบอร์ด", href: "/app" },
  { label: "กิจกรรมทั้งหมด", href: "/app/activity" },
  { label: "ลูกค้า", href: "/app/customers" },
  { label: "ข้อมูลบริษัท", href: "/app/company" },
  { label: "สินค้า", href: "/app/products" },
  { label: "คลังความรู้", href: "/app/knowledge-bases" },
  { label: "Publishing", href: "/app/publishing" },
  { label: "Marketing", href: "/app/marketing" },
  { label: "KrobStudio", href: "/app/studio" },
  { label: "เติมเครดิต/แพ็คเกจ", href: "/app/billing" },
];

export default function OwnerSidebar({
  tenantName,
}: {
  tenantName: string | null;
}) {
  const pathname = usePathname();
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
        "flex h-screen w-[220px] shrink-0 flex-col gap-[22px] overflow-y-auto bg-owner-sidebar px-3.5 py-5 text-white transition-transform duration-200",
        // Below md, this is an off-canvas drawer (fixed, translated
        // off-screen until MobileSidebarProvider's isOpen flips) instead
        // of the always-visible sticky flex sibling it is at md+ -- see
        // MobileSidebarProvider.tsx's comment on why this exists.
        "fixed inset-y-0 left-0 z-40",
        isMobileOpen ? "translate-x-0" : "-translate-x-full",
        "md:sticky md:top-0 md:z-auto md:translate-x-0",
      ].join(" ")}
    >
      <div className="px-2">
        <p className="text-[17px] font-bold tracking-tight">
          KrobTeam
        </p>

        <p className="mt-0.5 text-[11.5px] text-owner-sidebar-soft">
          สำหรับเจ้าของร้าน
        </p>
      </div>

      <nav
        aria-label="Main navigation"
        className="flex flex-1 flex-col gap-0.5"
      >
        {navigationItems.map((item) => {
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
                "flex items-center gap-2.5 rounded-lg px-2.5 py-2.5 text-[13.5px]",
                isActive
                  ? "bg-owner-brand font-semibold text-white"
                  : "text-[#d7d8dc] hover:bg-white/[0.06]",
              ].join(" ")}
            >
              <span
                className={[
                  "h-[7px] w-[7px] shrink-0 rounded-full bg-current",
                  isActive ? "opacity-100" : "opacity-55",
                ].join(" ")}
              />

              <span>{item.label}</span>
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
