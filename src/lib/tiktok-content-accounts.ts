import { db } from "@/lib/db";
import { refreshTikTokToken } from "@/lib/tiktok-content";
import { decryptToken, encryptToken } from "@/lib/token-encryption";

// Server-only (imports db.ts/pg + token-encryption.ts), same convention
// as instagram.ts/commerce.ts -- never import from a "use client"
// component. DB-touching counterpart to tiktok-content.ts's pure API
// client, same file split as instagram-graph.ts/instagram.ts.

export type TikTokRefreshResult = {
  accountId: number;
  pageName: string;
  expiresAt: string;
};

/**
 * Shared by the daily refresh-tiktok-content-token cron -- decrypts the
 * currently-stored refresh_token, calls TikTok's real refresh endpoint,
 * and persists BOTH the new access_token and the new refresh_token back
 * encrypted (TikTok issues a new refresh_token on every use -- the old
 * one becomes unusable, so failing to persist it here would break the
 * NEXT refresh even though this one succeeded).
 */
export async function refreshTikTokAccountToken(
  accountId: number,
): Promise<TikTokRefreshResult> {
  const result = await db.query<{
    id: string;
    page_name: string;
    refresh_token_ciphertext: string | null;
    refresh_token_iv: string | null;
  }>(
    `
      SELECT id, page_name, refresh_token_ciphertext, refresh_token_iv
      FROM social_accounts
      WHERE id = $1 AND platform = 'tiktok';
    `,
    [accountId],
  );

  const account = result.rows[0];

  if (!account) {
    throw new Error(`No TikTok account found for id ${accountId}`);
  }

  if (!account.refresh_token_ciphertext || !account.refresh_token_iv) {
    throw new Error(
      `TikTok account ${accountId} has no stored refresh_token`,
    );
  }

  const currentRefreshToken = decryptToken(
    account.refresh_token_ciphertext,
    account.refresh_token_iv,
  );

  const refreshed = await refreshTikTokToken(currentRefreshToken);

  const accessTokenEncrypted = encryptToken(refreshed.accessToken);
  const refreshTokenEncrypted = encryptToken(refreshed.refreshToken);
  const expiresAt = new Date(
    Date.now() + refreshed.expiresInSeconds * 1000,
  );

  await db.query(
    `
      UPDATE social_accounts
      SET access_token_ciphertext = $1,
          access_token_iv = $2,
          refresh_token_ciphertext = $3,
          refresh_token_iv = $4,
          expires_at = $5,
          last_validated_at = NOW(),
          status = 'active',
          updated_at = NOW()
      WHERE id = $6;
    `,
    [
      accessTokenEncrypted.ciphertext,
      accessTokenEncrypted.iv,
      refreshTokenEncrypted.ciphertext,
      refreshTokenEncrypted.iv,
      expiresAt.toISOString(),
      accountId,
    ],
  );

  return {
    accountId,
    pageName: account.page_name,
    expiresAt: expiresAt.toISOString(),
  };
}

export type TikTokAccountNeedingRefresh = {
  id: number;
  pageName: string;
};

// Every TikTok row across every tenant -- the cron sweep runs across all
// of them, same shape as listInstagramAccountIdsNeedingRefresh. Takes
// HOURS, not days (unlike that function/listShopIdsNeedingCredentialsRefresh)
// -- TikTok's access_token lives only ~24h, so a day-granularity window
// would be nearly the whole token lifetime.
export async function listTikTokAccountsNeedingRefresh(
  withinHours: number,
): Promise<TikTokAccountNeedingRefresh[]> {
  const result = await db.query<{ id: string; page_name: string }>(
    `
      SELECT id, page_name FROM social_accounts
      WHERE platform = 'tiktok'
        AND status != 'inactive'
        AND expires_at IS NOT NULL
        AND expires_at < NOW() + ($1 || ' hours')::interval;
    `,
    [withinHours],
  );

  return result.rows.map((row) => ({
    id: Number(row.id),
    pageName: row.page_name,
  }));
}

/**
 * Same "alert once per failure streak, re-alert daily while still
 * broken, reset on success" rule already proven for connected_shops
 * (recordShopRefreshOutcome, commerce.ts) -- reused verbatim here against
 * social_accounts.refresh_failed_since/refresh_alert_sent_at. Returns
 * whether THIS attempt should trigger an alert -- the caller
 * (refresh-tiktok-content-token/route.ts) owns actually sending it.
 */
export async function recordTikTokRefreshOutcome(
  accountId: number,
  ok: boolean,
): Promise<{ shouldAlert: boolean }> {
  if (ok) {
    await db.query(
      `
        UPDATE social_accounts
        SET refresh_failed_since = NULL, refresh_alert_sent_at = NULL
        WHERE id = $1;
      `,
      [accountId],
    );

    return { shouldAlert: false };
  }

  const result = await db.query<{
    refresh_failed_since: string | null;
    refresh_alert_sent_at: string | null;
  }>(
    `SELECT refresh_failed_since, refresh_alert_sent_at FROM social_accounts WHERE id = $1;`,
    [accountId],
  );
  const row = result.rows[0];

  const isNewStreak = !row || row.refresh_failed_since === null;
  const alertSentAt = row?.refresh_alert_sent_at
    ? new Date(row.refresh_alert_sent_at)
    : null;
  const alertIsStale =
    alertSentAt === null ||
    Date.now() - alertSentAt.getTime() > 24 * 60 * 60 * 1000;
  const shouldAlert = isNewStreak || alertIsStale;

  await db.query(
    `
      UPDATE social_accounts
      SET refresh_failed_since = COALESCE(refresh_failed_since, NOW()),
          refresh_alert_sent_at = CASE WHEN $2 THEN NOW() ELSE refresh_alert_sent_at END
      WHERE id = $1;
    `,
    [accountId, shouldAlert],
  );

  return { shouldAlert };
}

// A refresh left failing long enough that the access token itself
// expires -- distinct from a merely-failing-but-still-valid streak, since
// the account becomes unusable for posting at that point regardless of
// whether the next refresh attempt eventually succeeds. Marked 'inactive'
// so it disappears from /api/app/publishing/accounts (never silently
// offered as a postable channel) and shows "Expired" in ConnectionsManager,
// same UX as any other expired connection.
export async function markTikTokAccountInactiveIfExpired(
  accountId: number,
): Promise<void> {
  await db.query(
    `
      UPDATE social_accounts
      SET status = 'inactive', updated_at = NOW()
      WHERE id = $1 AND expires_at IS NOT NULL AND expires_at <= NOW();
    `,
    [accountId],
  );
}
