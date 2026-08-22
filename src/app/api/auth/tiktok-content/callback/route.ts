import { NextRequest, NextResponse } from "next/server";

import { getAppUrl } from "@/lib/app-url";
import { db } from "@/lib/db";
import {
  resolveAuthorizedTenantId,
  TenantScopeError,
} from "@/lib/owner-scope";
import {
  exchangeCodeForTikTokToken,
  fetchTikTokUserInfo,
  TikTokContentError,
} from "@/lib/tiktok-content";
import { encryptToken } from "@/lib/token-encryption";

export const dynamic = "force-dynamic";

// Registered redirect_uri in the TikTok for Developers app (Content
// Posting API, separate app from TikTok Shop) is the LITERAL path this
// route lives at -- https://krobteam.com/api/auth/tiktok-content/callback
// -- not the /api/app/publishing/... tree Facebook's callback uses, so
// this can't be moved without re-registering with TikTok. Note /api/auth/
// is in proxy.ts's public-path allowlist (login/signup live there too),
// meaning the proxy itself does NOT force a session redirect for this
// path -- resolveAuthorizedTenantId below is this route's OWN auth check
// (identical call Facebook's session-gated callback makes), not relying
// on proxy gating. The Owner's session cookie is still present in the
// browser throughout the TikTok redirect round-trip since it's on our
// domain, unaffected by the trip out to tiktok.com and back.
const STATE_COOKIE_NAME = "tiktok_content_oauth_state";

function redirectToConnections(
  request: NextRequest,
  query: string,
): NextResponse {
  return NextResponse.redirect(
    new URL(`/app/company?tab=connections&${query}`, getAppUrl(request)),
  );
}

export async function GET(request: NextRequest) {
  let tenantId: number;
  let userId: number;

  try {
    const resolved = await resolveAuthorizedTenantId(null);
    tenantId = resolved.tenantId;
    userId = resolved.user.id;
  } catch (scopeError) {
    if (scopeError instanceof TenantScopeError) {
      return redirectToConnections(
        request,
        `tiktok_error=${encodeURIComponent(scopeError.message)}`,
      );
    }

    throw scopeError;
  }

  const { searchParams } = request.nextUrl;
  const code = searchParams.get("code");
  const state = searchParams.get("state");
  const errorParam = searchParams.get("error");

  if (errorParam) {
    return redirectToConnections(
      request,
      `tiktok_error=${encodeURIComponent(errorParam)}`,
    );
  }

  const cookieState = request.cookies.get(STATE_COOKIE_NAME)?.value;

  if (!code || !state || !cookieState || state !== cookieState) {
    return redirectToConnections(request, "tiktok_error=invalid_state");
  }

  try {
    const redirectUri = `${getAppUrl(request)}/api/auth/tiktok-content/callback`;

    const token = await exchangeCodeForTikTokToken({ code, redirectUri });
    const userInfo = await fetchTikTokUserInfo(token.accessToken);

    const accessTokenEncrypted = encryptToken(token.accessToken);
    const refreshTokenEncrypted = encryptToken(token.refreshToken);

    const now = new Date();
    const expiresAt = new Date(
      now.getTime() + token.expiresInSeconds * 1000,
    );

    // Single-account connect, no page-selection staging step needed
    // (unlike Facebook, which can return multiple Pages) -- TikTok Login
    // Kit authorizes exactly one TikTok account per OAuth run, so this
    // upserts straight into social_accounts. ON CONFLICT keys on
    // (tenant_id, platform, page_id) same as every other platform here --
    // a reconnect from the same TikTok account just refreshes the tokens
    // in place rather than creating a duplicate row.
    await db.query(
      `
        INSERT INTO social_accounts (
          tenant_id, platform, page_id, page_name,
          access_token_ciphertext, access_token_iv,
          refresh_token_ciphertext, refresh_token_iv,
          connected_by, expires_at, last_validated_at, status
        )
        VALUES ($1, 'tiktok', $2, $3, $4, $5, $6, $7, $8, $9, $10, 'active')
        ON CONFLICT (tenant_id, platform, page_id)
        DO UPDATE SET
          page_name = EXCLUDED.page_name,
          access_token_ciphertext = EXCLUDED.access_token_ciphertext,
          access_token_iv = EXCLUDED.access_token_iv,
          refresh_token_ciphertext = EXCLUDED.refresh_token_ciphertext,
          refresh_token_iv = EXCLUDED.refresh_token_iv,
          connected_by = EXCLUDED.connected_by,
          expires_at = EXCLUDED.expires_at,
          last_validated_at = EXCLUDED.last_validated_at,
          status = 'active',
          updated_at = NOW();
      `,
      [
        tenantId,
        userInfo.openId,
        userInfo.displayName,
        accessTokenEncrypted.ciphertext,
        accessTokenEncrypted.iv,
        refreshTokenEncrypted.ciphertext,
        refreshTokenEncrypted.iv,
        userId,
        expiresAt,
        now,
      ],
    );

    const response = redirectToConnections(request, "tiktok_connected=1");

    response.cookies.delete(STATE_COOKIE_NAME);

    return response;
  } catch (error) {
    console.error("TikTok Content Posting OAuth callback failed:", error);

    const message =
      error instanceof TikTokContentError
        ? error.message
        : "Failed to connect to TikTok";

    return redirectToConnections(
      request,
      `tiktok_error=${encodeURIComponent(message)}`,
    );
  }
}
