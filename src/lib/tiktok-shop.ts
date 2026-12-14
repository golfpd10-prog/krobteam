import { db } from "@/lib/db";
import { updateShopCredentials } from "@/lib/commerce";
import {
  refreshAccessToken,
  TikTokShopApiError,
  type TikTokShopTokenResponse,
} from "@/lib/tiktok-shop-open-platform";
import { decryptToken } from "@/lib/token-encryption";

// Server-only (imports db.ts/pg + token-encryption.ts), same convention
// as instagram.ts/commerce.ts -- never import from a "use client"
// component.

export type TikTokShopRefreshResult = {
  shopId: number;
  shopName: string;
  expiresAt: string | undefined;
};

/**
 * Shared by the refresh-tiktok-shop-token cron (only caller today -- no
 * "Refresh now" button exists yet the way Instagram's does, since nothing
 * about this needs to be on-demand). Decrypts the currently-stored
 * credentials blob, rotates the refresh_token via TikTok Shop's real
 * refresh endpoint, and persists the new access_token/refresh_token back
 * encrypted -- merged over the OLD blob so shop_id/shop_cipher/region
 * (which the token endpoint never returns, see
 * tiktok-shop-open-platform.ts's fetchAuthorizedShops comment) survive
 * the rotation instead of being dropped.
 *
 * TikTok Shop's refresh_token is single-use like Lazada's -- the new one
 * from this response is what MUST be persisted, not the old one reused.
 */
export async function refreshTikTokShopToken(
  shopId: number,
): Promise<TikTokShopRefreshResult> {
  const result = await db.query<{
    id: string;
    shop_name: string;
    credentials_ciphertext: string | null;
    credentials_iv: string | null;
  }>(
    `
      SELECT id, shop_name, credentials_ciphertext, credentials_iv
      FROM connected_shops
      WHERE id = $1 AND platform = 'tiktok_shop';
    `,
    [shopId],
  );

  const shop = result.rows[0];

  if (!shop || !shop.credentials_ciphertext || !shop.credentials_iv) {
    throw new Error(`No TikTok Shop credentials found for shop ${shopId}`);
  }

  const currentRaw = decryptToken(
    shop.credentials_ciphertext,
    shop.credentials_iv,
  );
  const currentParsed = JSON.parse(currentRaw) as TikTokShopTokenResponse & {
    shop_id?: string;
    shop_cipher?: string;
    region?: string;
  };
  const refreshToken = currentParsed.data?.refresh_token;

  if (!refreshToken) {
    throw new TikTokShopApiError(
      `Stored TikTok Shop credentials for shop ${shopId} have no refresh_token`,
    );
  }

  const refreshed = await refreshAccessToken({ refreshToken });

  const updatedBlob = {
    ...refreshed.raw,
    shop_id: currentParsed.shop_id,
    shop_cipher: currentParsed.shop_cipher,
    region: currentParsed.region,
  };

  await updateShopCredentials(
    shopId,
    JSON.stringify(updatedBlob),
    refreshed.accessTokenExpiresAt ?? null,
  );

  return {
    shopId,
    shopName: shop.shop_name,
    expiresAt: refreshed.accessTokenExpiresAt?.toISOString(),
  };
}
