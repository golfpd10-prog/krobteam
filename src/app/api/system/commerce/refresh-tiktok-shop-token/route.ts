import { NextRequest, NextResponse } from "next/server";

import {
  listShopIdsNeedingCredentialsRefresh,
  recordShopRefreshOutcome,
} from "@/lib/commerce";
import { isAuthorizedCronRequest } from "@/lib/publishing-cron-auth";
import { sendSystemAlertEmail, sendSystemAlertLine } from "@/lib/system-alerts";
import { refreshTikTokShopToken } from "@/lib/tiktok-shop";

export const dynamic = "force-dynamic";

// TikTok Shop's access_token is ~7 days (confirmed live 2026-08-18, see
// tiktok-shop-open-platform.ts's parseExpiresAt comment) -- drastically
// shorter than Instagram's 60-day token, so this deliberately does NOT
// reuse refresh-instagram-token's 30-day/daily-cron pattern: missing that
// cron for a week would just mean a slightly-late refresh, but missing
// this one for 7 days disconnects the shop outright. 2-day window (not
// Instagram's 30) + a 6-hourly cron (see refresh-tiktok-shop-token-cron.sh
// and its crontab entry, not daily) leaves >=4 chances to catch a token
// before it actually expires even if one or two runs fail in a row.
const REFRESH_WINDOW_DAYS = 2;

export async function POST(request: NextRequest) {
  if (!isAuthorizedCronRequest(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const shops = await listShopIdsNeedingCredentialsRefresh(
    "tiktok_shop",
    REFRESH_WINDOW_DAYS,
  );

  const results: {
    shopId: number;
    ok: boolean;
    expiresAt?: string;
    error?: string;
    alertSent?: boolean;
  }[] = [];

  // Sequential, same reasoning as refresh-instagram-token/route.ts -- at
  // most one shop today, nothing waiting on this synchronously.
  for (const shop of shops) {
    try {
      const result = await refreshTikTokShopToken(shop.id);
      await recordShopRefreshOutcome(shop.id, true);
      results.push({ shopId: shop.id, ok: true, expiresAt: result.expiresAt });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const failedAt = new Date().toISOString();

      // A failed refresh here is more urgent than Instagram's equivalent
      // (see REFRESH_WINDOW_DAYS's comment) -- console.error so it's
      // visible in the cron log file (refresh-tiktok-shop-token-cron.sh
      // redirects stdout+stderr there) regardless of whether the email
      // below actually goes out.
      console.error(
        `refresh-tiktok-shop-token: shop ${shop.id} (${shop.shopName}) refresh FAILED (will retry next run, disconnects if it keeps failing past the token's ~7-day life):`,
        error,
      );

      const { shouldAlert } = await recordShopRefreshOutcome(shop.id, false);

      if (shouldAlert) {
        // Both channels are independently best-effort (neither throws --
        // see their own comments in system-alerts.ts) -- Promise.all is
        // safe here, one failing can't stop the other from being
        // attempted or crash this route.
        await Promise.all([
          sendSystemAlertEmail({
            subject: `[KrobTeam] TikTok Shop token refresh failed: ${shop.shopName}`,
            html: `
              <p>Refreshing the TikTok Shop access token failed for a connected shop.</p>
              <ul>
                <li><strong>Shop name:</strong> ${shop.shopName}</li>
                <li><strong>Shop ID:</strong> ${shop.externalAccountId ?? "(unknown)"}</li>
                <li><strong>Internal connected_shops.id:</strong> ${shop.id}</li>
                <li><strong>Failed at:</strong> ${failedAt}</li>
                <li><strong>Error:</strong> ${message}</li>
              </ul>
              <p>The cron retries every 6 hours. This shop's token is valid for only ~7 days total -- if this keeps failing, the shop will disconnect and need to be re-authorized from Company &rarr; การเชื่อมต่อ. You'll get one more alert like this per day while it stays broken; no separate "recovered" email is sent once it succeeds again.</p>
            `,
          }),
          sendSystemAlertLine({
            text: `[KrobTeam] TikTok Shop token refresh failed\nShop: ${shop.shopName} (${shop.externalAccountId ?? "unknown ID"})\nFailed at: ${failedAt}\nError: ${message}\n\nRetries every 6h, disconnects if this keeps failing past ~7 days. Re-authorize from Company > การเชื่อมต่อ if needed.`,
          }),
        ]);
      }

      results.push({
        shopId: shop.id,
        ok: false,
        error: message,
        alertSent: shouldAlert,
      });
    }
  }

  return NextResponse.json({
    checkedAt: new Date().toISOString(),
    windowDays: REFRESH_WINDOW_DAYS,
    candidateCount: shops.length,
    results,
  });
}
