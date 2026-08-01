import { timingSafeEqual } from "node:crypto";

import type { NextRequest } from "next/server";

const CRON_SECRET_HEADER = "x-cron-secret";

/**
 * System routes under /api/system/* run across every tenant at once (e.g.
 * the daily token-expiry sweep), so the normal per-Owner-session
 * tenant-scope pattern (src/lib/owner-scope.ts) doesn't apply -- there is
 * no session, since the caller is a host crontab entry, not a browser.
 * Authenticates via a shared secret header instead.
 */
export function isAuthorizedCronRequest(
  request: NextRequest,
): boolean {
  const expected = process.env.CRON_SECRET?.trim();

  if (!expected) {
    return false;
  }

  const provided = request.headers.get(
    CRON_SECRET_HEADER,
  );

  if (!provided) {
    return false;
  }

  const expectedBuffer = Buffer.from(expected);
  const providedBuffer = Buffer.from(provided);

  // Same-length check first -- timingSafeEqual throws (rather than
  // returning false) on mismatched lengths, and its whole point is
  // defeated if a length mismatch takes a measurably different path
  // anyway, but throwing here would be an unhandled-exception 500
  // instead of a clean 401.
  if (expectedBuffer.length !== providedBuffer.length) {
    return false;
  }

  return timingSafeEqual(expectedBuffer, providedBuffer);
}
