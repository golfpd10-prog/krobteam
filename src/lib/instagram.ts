import { db } from "@/lib/db";
import { refreshLongLivedToken } from "@/lib/instagram-graph";
import { decryptToken, encryptToken } from "@/lib/token-encryption";

// Server-only (imports db.ts/pg + token-encryption.ts), same convention
// as commerce.ts/owner-products.ts -- never import from a "use client"
// component.

export type InstagramRefreshResult = {
  accountId: number;
  pageName: string;
  expiresAt: string;
};

/**
 * Shared by both the on-demand "Refresh now" button
 * (/api/app/instagram/accounts/[id]/refresh) and the daily
 * refresh-instagram-token cron sweep -- one refresh implementation, not
 * two copies that could drift. Decrypts the currently-stored token,
 * calls Instagram's real refresh_access_token endpoint (confirmed live,
 * 2026-08-17 -- see instagram-graph.ts's own comment), and persists the
 * new token back encrypted, extending expires_at from the moment of this
 * refresh (not from original issuance) per Instagram's own policy.
 *
 * Instagram rejects a refresh attempt on a token less than 24h old --
 * that's surfaced as a normal InstagramGraphError, not swallowed, so the
 * caller (cron or button) can log/report it rather than silently no-op.
 */
export async function refreshInstagramAccountToken(
  accountId: number,
): Promise<InstagramRefreshResult> {
  const result = await db.query<{
    id: string;
    tenant_id: string;
    page_name: string;
    access_token_ciphertext: string;
    access_token_iv: string;
  }>(
    `
      SELECT id, tenant_id, page_name, access_token_ciphertext, access_token_iv
      FROM social_accounts
      WHERE id = $1 AND platform = 'instagram';
    `,
    [accountId],
  );

  const account = result.rows[0];

  if (!account) {
    throw new Error(`No Instagram account found for id ${accountId}`);
  }

  const currentToken = decryptToken(
    account.access_token_ciphertext,
    account.access_token_iv,
  );

  const refreshed = await refreshLongLivedToken(currentToken);
  const { ciphertext, iv } = encryptToken(refreshed.accessToken);
  const expiresAt = new Date(
    Date.now() + refreshed.expiresInSeconds * 1000,
  );

  await db.query(
    `
      UPDATE social_accounts
      SET access_token_ciphertext = $1,
          access_token_iv = $2,
          expires_at = $3,
          last_validated_at = NOW(),
          status = 'active',
          updated_at = NOW()
      WHERE id = $4;
    `,
    [ciphertext, iv, expiresAt.toISOString(), accountId],
  );

  return {
    accountId,
    pageName: account.page_name,
    expiresAt: expiresAt.toISOString(),
  };
}

// Every Instagram row across every tenant -- the cron sweep runs across
// all of them, same shape as listLazadaShopIdsWithCredentials
// (commerce.ts). Only one tenant has one today (self-use), but this
// doesn't hardcode that assumption.
export async function listInstagramAccountIdsNeedingRefresh(
  withinDays: number,
): Promise<number[]> {
  const result = await db.query<{ id: string }>(
    `
      SELECT id FROM social_accounts
      WHERE platform = 'instagram'
        AND status != 'inactive'
        AND expires_at IS NOT NULL
        AND expires_at < NOW() + ($1 || ' days')::interval;
    `,
    [withinDays],
  );

  return result.rows.map((row) => Number(row.id));
}
