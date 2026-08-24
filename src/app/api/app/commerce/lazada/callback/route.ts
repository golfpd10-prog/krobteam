import { NextRequest, NextResponse } from "next/server";

import { getAppUrl } from "@/lib/app-url";
import { updateShopSyncStatus, upsertConnectedShopCredentials } from "@/lib/commerce";
import { db } from "@/lib/db";
import {
  exchangeCodeForToken,
  fetchSellerName,
} from "@/lib/lazada-open-platform";
import { verifyLazadaOAuthState } from "@/lib/lazada-oauth-state";
import {
  resolveAuthorizedTenantId,
  TenantScopeError,
} from "@/lib/owner-scope";

export const dynamic = "force-dynamic";

const STATE_COOKIE_NAME = "lazada_oauth_state";

// Every user-visible error from this route -- never Lazada's own raw
// message/code, which is meaningless to an Owner and (for the specific
// "invalid_state" family below) would otherwise hand an attacker a signal
// about which check failed. Full detail always goes to console.error
// first; only this fixed set of Thai strings ever reaches the browser.
const GENERIC_RETRY_MESSAGE =
  "การเชื่อมต่อ Lazada ไม่สำเร็จ เซสชันอาจหมดอายุหรือไม่ถูกต้อง กรุณาลองกดเชื่อมต่อใหม่อีกครั้ง";
const CONNECT_FAILED_MESSAGE =
  "เชื่อมต่อ Lazada ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง หากยังไม่สำเร็จ กรุณาติดต่อทีมงาน";

function redirectToConnections(
  request: NextRequest,
  query: string,
): NextResponse {
  const response = NextResponse.redirect(
    new URL(`/app/company?tab=connections&${query}`, getAppUrl(request)),
  );

  // Consumed exactly once regardless of outcome -- success or failure,
  // this state can never be replayed against a second callback request
  // (see round9-lazada-reconnect-tests.mjs's reuse cases).
  response.cookies.delete(STATE_COOKIE_NAME);

  return response;
}

export async function GET(request: NextRequest) {
  let tenantId: number;

  try {
    const resolved = await resolveAuthorizedTenantId(null);
    tenantId = resolved.tenantId;
  } catch (scopeError) {
    if (scopeError instanceof TenantScopeError) {
      return redirectToConnections(
        request,
        `lazada_error=${encodeURIComponent(scopeError.message)}`,
      );
    }

    throw scopeError;
  }

  const { searchParams } = request.nextUrl;
  const code = searchParams.get("code");
  const state = searchParams.get("state");
  const errorParam = searchParams.get("error");

  if (errorParam) {
    console.error(`Lazada OAuth callback: provider returned error=${errorParam}`);

    return redirectToConnections(
      request,
      `lazada_error=${encodeURIComponent(CONNECT_FAILED_MESSAGE)}`,
    );
  }

  if (!code) {
    return redirectToConnections(
      request,
      `lazada_error=${encodeURIComponent(GENERIC_RETRY_MESSAGE)}`,
    );
  }

  const cookieValue = request.cookies.get(STATE_COOKIE_NAME)?.value;
  const verifiedState = verifyLazadaOAuthState(cookieValue, state);

  if (!verifiedState) {
    return redirectToConnections(
      request,
      `lazada_error=${encodeURIComponent(GENERIC_RETRY_MESSAGE)}`,
    );
  }

  // Cross-tenant guard: the session that started this flow and the
  // session completing it must be the SAME tenant. Without this, a stale
  // state cookie left over from an interrupted flow (still within its
  // 10-minute TTL) could get consumed by a *different* Owner who logs
  // into the same browser before the original flow's callback ever fires,
  // attributing the reconnected shop to the wrong tenant.
  if (verifiedState.tenantId !== tenantId) {
    console.error(
      `Lazada OAuth callback: state tenantId=${verifiedState.tenantId} does not match session tenantId=${tenantId}`,
    );

    return redirectToConnections(
      request,
      `lazada_error=${encodeURIComponent(GENERIC_RETRY_MESSAGE)}`,
    );
  }

  // Reconnect-specific guard: the shop this flow claims to be reconnecting
  // must still exist and still belong to this tenant (it could have been
  // disconnected/deleted in another tab during the OAuth round trip).
  if (verifiedState.shopId !== null) {
    const shopResult = await db.query<{ id: string }>(
      `SELECT id FROM connected_shops WHERE id = $1 AND tenant_id = $2 AND platform = 'lazada';`,
      [verifiedState.shopId, tenantId],
    );

    if (!shopResult.rows[0]) {
      return redirectToConnections(
        request,
        `lazada_error=${encodeURIComponent(GENERIC_RETRY_MESSAGE)}`,
      );
    }
  }

  try {
    const token = await exchangeCodeForToken({ code });

    // token.shopName is exchangeCodeForToken()'s own fallback (Lazada's
    // `account` field -- usually the seller's login email, not a real
    // shop name). fetchSellerName() tries the real Seller API first and
    // never throws, so a permission/network failure there just falls
    // through to the email-shaped fallback rather than failing the
    // connect flow -- see its own comment for why a real name has never
    // actually been observed from this app yet.
    const sellerName = await fetchSellerName(token.accessToken, token.country);
    const shopName = sellerName ?? token.shopName;

    // Store the full raw token response, not just accessToken/accountId --
    // upsertConnectedShopCredentials encrypts it via token-encryption.ts
    // internally. See lazada-open-platform.ts's top comment for why the
    // whole response is preserved: a wrong assumption about its shape
    // shouldn't lose data a later fix could otherwise re-parse without
    // forcing the Owner to reconnect.
    const shop = await upsertConnectedShopCredentials(tenantId, {
      platform: "lazada",
      shopName,
      externalAccountId: token.accountId,
      credentials: JSON.stringify(token.raw),
    });

    // This IS what a Reconnect click is for: replace a stale/broken
    // connection's credentials AND clear whatever stale "Sync error"
    // badge/message drove the Owner to click Reconnect in the first place
    // -- without this, a fresh successful reconnect still showed the OLD
    // sync error (e.g. Lazada's own "141011 ... not support refresh") on
    // the Connections page until the next scheduled sync happened to
    // succeed. upsertConnectedShopCredentials only touches credential
    // columns, never last_sync_status/last_sync_error, so this is a
    // separate, explicit call rather than folded into that upsert.
    await updateShopSyncStatus(shop.id, "ok", null);

    return redirectToConnections(request, "lazada_connected=1");
  } catch (error) {
    // Raw detail (Lazada's own error code/message, redacted of any
    // credential-shaped field by LazadaApiError itself) stays server-side
    // only -- the Owner never sees more than CONNECT_FAILED_MESSAGE. See
    // this file's top comment for why.
    console.error("Lazada OAuth callback failed:", error);

    return redirectToConnections(
      request,
      `lazada_error=${encodeURIComponent(CONNECT_FAILED_MESSAGE)}`,
    );
  }
}
