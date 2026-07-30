"use client";

import { useEffect, useState } from "react";

import LogoutButton from "@/components/auth/LogoutButton";

type MeResponse = {
  user: { email: string; role: "owner" | "admin" } | null;
};

// Client-fetched (not a server-rendered prop) so this can be dropped into
// Topbar/MainLayout, which is also imported directly by the one "use
// client" page in this app (marketing/page.tsx) -- a Client Component may
// not import a Server Component that reaches into next/headers or the pg
// pool, so identity has to come from an API call here instead.
export default function CurrentUserBadge() {
  const [email, setEmail] = useState<string | null>(null);

  useEffect(() => {
    let isCancelled = false;

    async function loadUser() {
      try {
        const response = await fetch("/api/auth/me", {
          cache: "no-store",
        });

        if (!response.ok || isCancelled) {
          return;
        }

        const body = (await response.json()) as MeResponse;

        if (!isCancelled) {
          setEmail(body.user?.email ?? null);
        }
      } catch {
        // Identity display is a convenience -- a failed fetch shouldn't
        // block the rest of the page from rendering.
      }
    }

    void loadUser();

    return () => {
      isCancelled = true;
    };
  }, []);

  return (
    <div className="flex items-center gap-4">
      <p className="hidden text-sm font-medium text-slate-900 sm:block">
        {email ?? "KrobTeam Admin"}
      </p>

      <LogoutButton />
    </div>
  );
}
