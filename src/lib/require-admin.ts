import { getCurrentUser, type SessionUser } from "@/lib/auth-session";

// proxy.ts already blocks a non-admin session from ever reaching any
// /dashboard/website or /api/dashboard/website/* route (everything outside
// /app/* is the Admin realm -- see proxy.ts's own comment on that branch),
// so this is defense-in-depth, not the only gate. Kept as a tiny separate
// file (rather than folded into website-content.ts) because it needs
// next/headers through auth-session.ts, which would stop
// website-content.ts's pure file-I/O logic from being testable standalone
// outside the Next.js runtime.
export async function requireAdminUser(): Promise<SessionUser | null> {
  const user = await getCurrentUser();

  if (!user || user.role !== "admin") {
    return null;
  }

  return user;
}
