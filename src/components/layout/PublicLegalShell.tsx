import Link from "next/link";
import type { ReactNode } from "react";

import LegalFooterLinks from "@/components/layout/LegalFooterLinks";

export default function PublicLegalShell({
  title,
  updatedAt,
  children,
}: {
  title: string;
  updatedAt: string;
  children: ReactNode;
}) {
  return (
    <div className="flex min-h-screen flex-col bg-slate-100">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-3xl items-center justify-between px-6 py-5">
          <Link
            href="/"
            className="flex items-center gap-2.5 text-lg font-bold tracking-tight text-slate-950"
          >
            <img
              src="/krobteam-icon.png"
              alt="KrobTeam"
              className="h-9 w-9"
            />
            KrobTeam
          </Link>

          <LegalFooterLinks className="text-sm text-slate-600" />
        </div>
      </header>

      <main className="flex-1 px-6 py-10">
        <div className="mx-auto max-w-3xl rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
          <h1 className="text-2xl font-bold tracking-tight text-slate-950">
            {title}
          </h1>

          <p className="mt-1 text-sm text-slate-500">
            ปรับปรุงล่าสุด: {updatedAt}
          </p>

          <div className="mt-6 space-y-6 text-sm leading-relaxed text-slate-700">
            {children}
          </div>
        </div>
      </main>

      <footer className="border-t border-slate-200 bg-white px-6 py-6 text-center">
        <LegalFooterLinks />
        <p className="mt-3 text-xs text-slate-500">
          © {new Date().getFullYear()} KrobTeam
        </p>
      </footer>
    </div>
  );
}
