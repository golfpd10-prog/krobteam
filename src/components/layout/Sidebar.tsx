"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

import { LEADS_CHANGED_EVENT } from "@/lib/leads-events";

const LEADS_HREF = "/dashboard/leads";

const navigationItems = [
  {
    label: "Dashboard",
    shortLabel: "DB",
    // Was "/" until 2026-12-03, when krobteam.com's bare "/" became
    // Caddy's static agency-site handle and stopped reaching this app at
    // all -- see src/app/dashboard/page.tsx.
    href: "/dashboard",
  },
  {
    label: "จัดการเว็บไซต์",
    shortLabel: "WB",
    // Admin-only (proxy.ts's Admin-realm gate blocks Owner here the same
    // way it does for every other item below) -- edits the static agency
    // site's content.js. See src/app/dashboard/website/page.tsx.
    href: "/dashboard/website",
  },
  {
    label: "ผู้สนใจ",
    shortLabel: "LD",
    // Agency-site contact-form leads (admin only, same realm gate as
    // จัดการเว็บไซต์ above). Badge = leads still in status "new".
    href: LEADS_HREF,
  },
  {
    label: "Secretary Mali",
    shortLabel: "ML",
    href: "/secretary-mali",
  },
  {
    label: "Tasks",
    shortLabel: "TK",
    href: "/tasks",
  },
  {
    label: "Marketing",
    shortLabel: "MK",
    href: "/marketing",
  },
  {
    label: "Approvals",
    shortLabel: "AP",
    href: "/approvals",
  },
  {
    label: "Tenants",
    shortLabel: "TN",
    href: "/tenants",
  },
  {
    label: "Customers",
    shortLabel: "CU",
    href: "/customers",
  },
  {
    label: "Conversations",
    shortLabel: "CV",
    href: "/conversations",
  },
  {
    label: "Knowledge Base",
    shortLabel: "KB",
    href: "/knowledge-bases",
  },
  {
    label: "Knowledge Assistant",
    shortLabel: "AI",
    href: "/knowledge-assistant",
  },
];

// Count of "new" leads for the badge. Fetched on mount, on every route
// change, and whenever LeadsManager reports a change -- a failed fetch
// (e.g. a non-admin preview) just hides the badge.
function useNewLeadsCount(pathname: string): number | null {
  const [count, setCount] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function refresh() {
      try {
        const response = await fetch("/api/dashboard/leads/count", { cache: "no-store" });
        const body = response.ok ? await response.json() : null;
        if (!cancelled) {
          setCount(typeof body?.new === "number" ? body.new : null);
        }
      } catch {
        if (!cancelled) {
          setCount(null);
        }
      }
    }

    void refresh();
    window.addEventListener(LEADS_CHANGED_EVENT, refresh);

    return () => {
      cancelled = true;
      window.removeEventListener(LEADS_CHANGED_EVENT, refresh);
    };
  }, [pathname]);

  return count;
}

// Two placements (2026-12-16): MainLayout renders it as the static column
// from md (768px) up -- className "hidden md:flex" -- and AdminMobileNav
// renders it inside its drawer below md, passing onNavigate so a tapped
// link closes the drawer.
export default function Sidebar({
  className = "flex",
  onNavigate,
}: {
  className?: string;
  onNavigate?: () => void;
}) {
  const pathname = usePathname();
  const newLeadsCount = useNewLeadsCount(pathname);

  return (
    <aside
      className={[
        "min-h-full w-64 shrink-0 flex-col border-r border-slate-800 bg-slate-950 text-slate-100 md:min-h-screen",
        className,
      ].join(" ")}
    >
      <div className="flex h-16 items-center border-b border-slate-800 px-6">
        <div>
          <p className="text-lg font-bold tracking-tight">
            KrobTeam
          </p>

          <p className="text-xs text-slate-400">
            Web Admin
          </p>
        </div>
      </div>

      <nav
        aria-label="Main navigation"
        className="flex flex-1 flex-col gap-1 px-3 py-5"
      >
        {navigationItems.map((item) => {
          // "/dashboard" is also the parent path of /dashboard/website and
          // /dashboard/leads, so it only matches exactly -- otherwise it
          // stayed highlighted next to whichever of those was open.
          const isActive =
            pathname === item.href ||
            (item.href !== "/dashboard" && pathname.startsWith(`${item.href}/`));

          return (
            <Link
              key={item.label}
              href={item.href}
              prefetch={false}
              onClick={onNavigate}
              aria-current={isActive ? "page" : undefined}
              className={[
                "flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm font-medium transition-colors",
                isActive
                  ? "bg-emerald-500/15 text-emerald-300"
                  : "text-slate-400 hover:bg-slate-900 hover:text-slate-100",
              ].join(" ")}
            >
              <span
                className={[
                  "flex h-8 w-8 items-center justify-center rounded-md text-[10px] font-bold",
                  isActive
                    ? "bg-emerald-500 text-slate-950"
                    : "bg-slate-800 text-slate-300",
                ].join(" ")}
              >
                {item.shortLabel}
              </span>

              <span>{item.label}</span>

              {item.href === LEADS_HREF && newLeadsCount ? (
                <span
                  className="ml-auto rounded-full bg-emerald-500 px-2 py-0.5 text-[11px] font-bold text-slate-950"
                  aria-label={`ผู้สนใจใหม่ ${newLeadsCount} ราย`}
                >
                  {newLeadsCount > 99 ? "99+" : newLeadsCount}
                </span>
              ) : null}
            </Link>
          );
        })}
      </nav>

      <div className="border-t border-slate-800 px-4 py-4">
        <div className="rounded-lg bg-slate-900 px-3 py-3">
          <p className="text-sm font-medium text-slate-200">
            System Status
          </p>

          <div className="mt-2 flex items-center gap-2 text-xs text-slate-400">
            <span className="h-2 w-2 rounded-full bg-emerald-400" />
            All systems operational
          </div>
        </div>
      </div>
    </aside>
  );
}