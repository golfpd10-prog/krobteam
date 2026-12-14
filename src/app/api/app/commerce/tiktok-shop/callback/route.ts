import { NextRequest, NextResponse } from "next/server";

import { getAppUrl } from "@/lib/app-url";
import { upsertConnectedShopCredentials } from "@/lib/commerce";
import {
  exchangeCodeForToken,
  fetchAuthorizedShops,
  TikTokShopApiError,
} from "@/lib/tiktok-shop-open-platform";
import {
  resolveAuthorizedTenantId,
  TenantScopeError,
} from "@/lib/owner-scope";

export const dynamic = "force-dynamic";

const STATE_COOKIE_NAME = "tiktok_shop_oauth_state";

function redirectToCommerce(
  request: NextRequest,
  query: string,
): NextResponse {
  return NextResponse.redirect(
    new URL(`/app/commerce?${query}`, getAppUrl(request)),
  );
}

export async function GET(request: NextRequest) {
  let tenantId: number;

  try {
    const resolved = await resolveAuthorizedTenantId(null);
    tenantId = resolved.tenantId;
  } catch (scopeError) {
    if (scopeError instanceof TenantScopeError) {
      return redirectToCommerce(
        request,
        `tiktok_shop_error=${encodeURIComponent(scopeError.message)}`,
      );
    }

    throw scopeError;
  }

  const { searchParams } = request.nextUrl;
  const code = searchParams.get("code");
  const state = searchParams.get("state");
  const errorParam = searchParams.get("error");

  // Confirmed per Partner Center's docs: a reject lands here as
  // `code=null&error=auth_denied`, not a thrown error or a missing `code`
  // -- checked before the code/state presence check below so a reject
  // reports "auth_denied" rather than the less useful "invalid_state".
  if (errorParam) {
    return redirectToCommerce(
      request,
      `tiktok_shop_error=${encodeURIComponent(errorParam)}`,
    );
  }

  const cookieState = request.cookies.get(STATE_COOKIE_NAME)?.value;

  if (!code || !state || !cookieState || state !== cookieState) {
    return redirectToCommerce(request, "tiktok_shop_error=invalid_state");
  }

  try {
    const token = await exchangeCodeForToken({ code });

    // Unlike Facebook/Lazada, the token response itself carries no shop
    // id -- fetchAuthorizedShops() is the only way to learn which shop(s)
    // this grant covers (see its own comment). One connected_shops row
    // per shop, upserted by (tenant, platform, external_account_id) same
    // as Lazada's callback -- re-authorizing an already-connected shop
    // updates its stored credentials in place rather than duplicating.
    const shops = await fetchAuthorizedShops(token.accessToken);

    for (const shop of shops) {
      await upsertConnectedShopCredentials(tenantId, {
        platform: "tiktok_shop",
        shopName: shop.name ?? token.sellerName ?? shop.id,
        externalAccountId: shop.id,
        credentials: JSON.stringify({
          ...token.raw,
          shop_id: shop.id,
          shop_cipher: shop.cipher,
          region: shop.region,
        }),
        credentialsExpiresAt: token.accessTokenExpiresAt,
      });
    }

    const response = redirectToCommerce(request, "tiktok_shop_connected=1");

    response.cookies.delete(STATE_COOKIE_NAME);

    return response;
  } catch (error) {
    console.error("TikTok Shop OAuth callback failed:", error);

    const message =
      error instanceof TikTokShopApiError
        ? error.message
        : "เชื่อมต่อ TikTok Shop ไม่สำเร็จ";

    return redirectToCommerce(
      request,
      `tiktok_shop_error=${encodeURIComponent(message)}`,
    );
  }
}
