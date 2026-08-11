import { NextRequest, NextResponse } from "next/server";

import { getAppUrl } from "@/lib/app-url";
import { upsertConnectedShopCredentials } from "@/lib/commerce";
import {
  exchangeCodeForToken,
  LazadaApiError,
} from "@/lib/lazada-open-platform";
import {
  resolveAuthorizedTenantId,
  TenantScopeError,
} from "@/lib/owner-scope";

export const dynamic = "force-dynamic";

const STATE_COOKIE_NAME = "lazada_oauth_state";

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
    return redirectToCommerce(
      request,
      `lazada_error=${encodeURIComponent(errorParam)}`,
    );
  }

  const cookieState = request.cookies.get(STATE_COOKIE_NAME)?.value;

  if (!code || !state || !cookieState || state !== cookieState) {
    return redirectToCommerce(request, "lazada_error=invalid_state");
  }

  try {
    const token = await exchangeCodeForToken({ code });

    // Store the full raw token response, not just accessToken/accountId --
    // upsertConnectedShopCredentials encrypts it via token-encryption.ts
    // internally. See lazada-open-platform.ts's top comment for why the
    // whole response is preserved: a wrong assumption about its shape
    // shouldn't lose data a later fix could otherwise re-parse without
    // forcing the Owner to reconnect.
    await upsertConnectedShopCredentials(tenantId, {
      platform: "lazada",
      shopName: token.shopName,
      externalAccountId: token.accountId,
      credentials: JSON.stringify(token.raw),
    });

    const response = redirectToCommerce(request, "lazada_connected=1");

    response.cookies.delete(STATE_COOKIE_NAME);

    return response;
  } catch (error) {
    console.error("Lazada OAuth callback failed:", error);

    const message =
      error instanceof LazadaApiError
        ? error.message
        : "เชื่อมต่อ Lazada ไม่สำเร็จ";

    return redirectToCommerce(
      request,
      `lazada_error=${encodeURIComponent(message)}`,
    );
  }
}
