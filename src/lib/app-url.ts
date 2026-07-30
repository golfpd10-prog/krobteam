import type { NextRequest } from "next/server";

// request.url / request.nextUrl resolve to the server's internal bind
// address (e.g. localhost:3001) in production, not the address the client
// actually used to reach us through the Caddy reverse proxy -- reconstruct
// the external URL from the forwarded headers instead. See
// src/app/api/facebook/data-deletion-callback/route.ts for the original
// instance of this pattern.
export function getAppUrl(request: NextRequest): string {
  if (process.env.APP_URL?.trim()) {
    return process.env.APP_URL.trim();
  }

  const host =
    request.headers.get("x-forwarded-host") ??
    request.headers.get("host") ??
    request.nextUrl.host;
  const protocol = request.headers.get("x-forwarded-proto") ?? "http";

  return `${protocol}://${host}`;
}
