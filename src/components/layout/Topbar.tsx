import CurrentUserBadge from "@/components/auth/CurrentUserBadge";

import AdminMobileNav from "./AdminMobileNav";

export default function Topbar() {
  return (
    <header className="flex h-16 shrink-0 items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 sm:px-6">
      <div className="flex min-w-0 items-center gap-2">
        <AdminMobileNav />

        <div className="min-w-0">
          <p className="truncate text-sm font-semibold text-slate-900">
            Admin Dashboard
          </p>

          <p className="truncate text-xs text-slate-500">
            AI Customer Support Platform
          </p>
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-3">
        <CurrentUserBadge />

        <div className="flex h-9 w-9 items-center justify-center rounded-full bg-slate-900 text-xs font-bold text-white">
          GA
        </div>
      </div>
    </header>
  );
}