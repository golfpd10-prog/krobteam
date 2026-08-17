import { NextRequest, NextResponse } from "next/server";

import { isAuthorizedCronRequest } from "@/lib/publishing-cron-auth";
import {
  listInstagramAccountIdsNeedingRefresh,
  refreshInstagramAccountToken,
} from "@/lib/instagram";

export const dynamic = "force-dynamic";

// Only attempts a refresh once a token is within its final REFRESH_
// WINDOW_DAYS of its 60-day life -- Instagram's own recommendation is
// every 30-45 days rather than waiting until the last moment (confirmed
// live, 2026-08-17), and refreshing daily for the first ~30 days of a
// fresh token's life would just be 30 wasted calls before the window
// ever needs to act. Runs daily (see refresh-instagram-token-cron.sh) --
// safe to run more often than needed, since a token already outside this
// window is simply skipped, not refreshed early.
const REFRESH_WINDOW_DAYS = 30;

export async function POST(request: NextRequest) {
  if (!isAuthorizedCronRequest(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const accountIds = await listInstagramAccountIdsNeedingRefresh(
    REFRESH_WINDOW_DAYS,
  );

  const results: {
    accountId: number;
    ok: boolean;
    expiresAt?: string;
    error?: string;
  }[] = [];

  // Sequential, same reasoning as syncAllLazadaShops (commerce-sync.ts) --
  // nothing is waiting on this synchronously, and today this is at most
  // one account anyway.
  for (const accountId of accountIds) {
    try {
      const result = await refreshInstagramAccountToken(accountId);
      results.push({
        accountId,
        ok: true,
        expiresAt: result.expiresAt,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(
        `refresh-instagram-token: account ${accountId} refresh failed:`,
        error,
      );
      results.push({ accountId, ok: false, error: message });
    }
  }

  return NextResponse.json({
    checkedAt: new Date().toISOString(),
    windowDays: REFRESH_WINDOW_DAYS,
    candidateCount: accountIds.length,
    results,
  });
}
