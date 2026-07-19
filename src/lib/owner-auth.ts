import { redirect } from "next/navigation";

import { getCurrentUser, type SessionUser } from "@/lib/auth-session";

/**
 * Defense in depth for /app/* Server Components -- proxy.ts already blocks
 * unauthenticated requests before they reach here, but per Next's own
 * guidance a matcher change or route refactor can silently remove Proxy
 * coverage, so each page re-checks rather than trusting Proxy alone.
 */
export async function requireOwnerUser(): Promise<SessionUser> {
  const user = await getCurrentUser();

  if (!user) {
    redirect("/login");
  }

  return user;
}
