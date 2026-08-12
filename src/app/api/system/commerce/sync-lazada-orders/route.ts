import { NextRequest, NextResponse } from "next/server";

import { syncAllLazadaShops } from "@/lib/commerce-sync";
import { isAuthorizedCronRequest } from "@/lib/publishing-cron-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Crontab-driven sweep (see scripts/sync-lazada-orders-cron.sh) -- same
// auth pattern as retry-failed-workflows. Runs across every tenant's
// connected Lazada shops at once. NOT yet wired into the host crontab as
// of 2026-08-12 -- staged rollout: a bounded live test (POST with
// { maxOrders }) and a full 30-day backfill both need reviewing before
// this runs unattended every 15 minutes.
export async function POST(request: NextRequest) {
  if (!isAuthorizedCronRequest(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  // syncAllLazadaShops() already catches per-shop failures internally
  // (one broken shop's error lands in `results`, not here) -- this
  // try/catch is for what's OUTSIDE that per-shop loop: the initial
  // listLazadaShopIdsWithCredentials() query, or any other unexpected
  // throw. Without it, a failure there would bubble up as a bare Next.js
  // 500 with no JSON body -- the cron script's HTTP-status logging would
  // show *that* something failed, but not what, unlike every per-shop
  // failure which is already self-diagnosing from the response body.
  try {
    const results = await syncAllLazadaShops();

    return NextResponse.json({
      results,
      checkedAt: new Date().toISOString(),
    });
  } catch (error) {
    console.error("sync-lazada-orders: sweep failed before/outside the per-shop loop:", error);

    const message = error instanceof Error ? error.message : String(error);

    return NextResponse.json(
      { error: message, checkedAt: new Date().toISOString() },
      { status: 500 },
    );
  }
}
