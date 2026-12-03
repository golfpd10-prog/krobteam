import { redirect } from "next/navigation";

import { getCurrentUser } from "@/lib/auth-session";

// Next.js route "/" has no UI of its own -- it only exists so that
// fulfillment.krobteam.com/ (and any stale /login?next=%2F link) resolves
// to something other than a 404 now that the dashboard moved to
// /dashboard (see that page's comment, and src/app/api/auth/login/route.ts).
//
// On krobteam.com this route is unreachable: Caddy's `handle /` block
// serves the static agency site for the exact path "/" before the
// request ever reaches Next.js. It only runs for fulfillment.krobteam.com,
// where "/" still reverse-proxies here.
//
// proxy.ts already 307s an unauthenticated request to "/" straight to
// /login, and already redirects an authenticated Owner hitting "/" to
// /app (everything outside /app/* is the Admin realm from proxy.ts's
// point of view) -- the checks below are a second line of defense for
// whenever this component does run, not the primary routing path.
export default async function Home() {
  const user = await getCurrentUser();

  if (!user) {
    redirect("/login");
  }

  if (user.role === "owner") {
    redirect("/app");
  }

  redirect("/dashboard");
}
