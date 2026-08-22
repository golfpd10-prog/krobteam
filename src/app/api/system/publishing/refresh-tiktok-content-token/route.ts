import { NextRequest, NextResponse } from "next/server";

import { isAuthorizedCronRequest } from "@/lib/publishing-cron-auth";
import { sendSystemAlertEmail, sendSystemAlertLine } from "@/lib/system-alerts";
import {
  listTikTokAccountsNeedingRefresh,
  markTikTokAccountInactiveIfExpired,
  recordTikTokRefreshOutcome,
  refreshTikTokAccountToken,
} from "@/lib/tiktok-content-accounts";

export const dynamic = "force-dynamic";

// TikTok Content's access_token lives only ~24h (drastically shorter
// than TikTok Shop's ~7-day token, which itself already broke from
// Instagram's 30-day/daily-cron pattern -- see that route's own
// comment). A 6-hour refresh window + hourly cron (see
// refresh-tiktok-content-token-cron.sh, not daily or every-6-hours)
// leaves several retry chances before a token that's about to expire
// actually does.
const REFRESH_WINDOW_HOURS = 6;

export async function POST(request: NextRequest) {
  if (!isAuthorizedCronRequest(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const accounts = await listTikTokAccountsNeedingRefresh(
    REFRESH_WINDOW_HOURS,
  );

  const results: {
    accountId: number;
    ok: boolean;
    expiresAt?: string;
    error?: string;
    alertSent?: boolean;
  }[] = [];

  // Sequential, same reasoning as refresh-instagram-token/route.ts and
  // refresh-tiktok-shop-token/route.ts -- nothing waiting on this
  // synchronously.
  for (const account of accounts) {
    try {
      const result = await refreshTikTokAccountToken(account.id);
      await recordTikTokRefreshOutcome(account.id, true);
      results.push({ accountId: account.id, ok: true, expiresAt: result.expiresAt });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const failedAt = new Date().toISOString();

      console.error(
        `refresh-tiktok-content-token: account ${account.id} (${account.pageName}) refresh FAILED (will retry next run, disconnects if it keeps failing past the token's ~24h life):`,
        error,
      );

      // A refresh_token that's already been consumed (TikTok rotates it
      // on every use -- see refreshTikTokAccountToken's own comment) or
      // has itself expired can never succeed again on its own; mark
      // 'inactive' the moment the access_token's own expiry passes so
      // the account stops being offered as postable, same as any other
      // expired connection. The failure streak/alert bookkeeping below
      // still runs either way, since an Owner still needs to know to
      // reconnect.
      await markTikTokAccountInactiveIfExpired(account.id);

      const { shouldAlert } = await recordTikTokRefreshOutcome(
        account.id,
        false,
      );

      if (shouldAlert) {
        // Both channels are independently best-effort (never throw --
        // see their own comments in system-alerts.ts).
        await Promise.all([
          sendSystemAlertEmail({
            subject: `[KrobTeam] TikTok Content token refresh failed: ${account.pageName}`,
            html: `
              <p>Refreshing the TikTok Content Posting access token failed for a connected account.</p>
              <ul>
                <li><strong>Account:</strong> ${account.pageName}</li>
                <li><strong>Internal social_accounts.id:</strong> ${account.id}</li>
                <li><strong>Failed at:</strong> ${failedAt}</li>
                <li><strong>Error:</strong> ${message}</li>
              </ul>
              <p>The cron retries every hour. This account's access token is valid for only ~24h -- if this keeps failing, the account will be marked inactive and need to be reconnected from Company &rarr; การเชื่อมต่อ. You'll get one more alert like this per day while it stays broken; no separate "recovered" email is sent once it succeeds again.</p>
            `,
          }),
          sendSystemAlertLine({
            text: `[KrobTeam] TikTok Content token refresh failed\nAccount: ${account.pageName}\nFailed at: ${failedAt}\nError: ${message}\n\nRetries hourly, marks the account inactive if this keeps failing past ~24h. Reconnect from Company > การเชื่อมต่อ if needed.`,
          }),
        ]);
      }

      results.push({
        accountId: account.id,
        ok: false,
        error: message,
        alertSent: shouldAlert,
      });
    }
  }

  return NextResponse.json({
    checkedAt: new Date().toISOString(),
    windowHours: REFRESH_WINDOW_HOURS,
    candidateCount: accounts.length,
    results,
  });
}
