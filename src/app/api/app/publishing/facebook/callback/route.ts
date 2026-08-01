import { NextRequest, NextResponse } from "next/server";

import { type SessionUser } from "@/lib/auth-session";
import { getAppUrl } from "@/lib/app-url";
import { db } from "@/lib/db";
import {
  exchangeCodeForUserToken,
  exchangeForLongLivedUserToken,
  fetchOwnedPages,
  FacebookGraphError,
} from "@/lib/facebook-graph";
import {
  resolveAuthorizedTenantId,
  TenantScopeError,
} from "@/lib/owner-scope";
import { encryptToken } from "@/lib/token-encryption";

export const dynamic = "force-dynamic";

const STATE_COOKIE_NAME = "fb_oauth_state";

function redirectToPublishing(
  request: NextRequest,
  query: string,
): NextResponse {
  return NextResponse.redirect(
    new URL(
      `/app/publishing?${query}`,
      getAppUrl(request),
    ),
  );
}

export async function GET(request: NextRequest) {
  let tenantId: number;
  let user: SessionUser;

  try {
    const resolved = await resolveAuthorizedTenantId(null);
    tenantId = resolved.tenantId;
    user = resolved.user;
  } catch (scopeError) {
    if (scopeError instanceof TenantScopeError) {
      return redirectToPublishing(
        request,
        `fb_error=${encodeURIComponent(scopeError.message)}`,
      );
    }

    throw scopeError;
  }

  const { searchParams } = request.nextUrl;
  const code = searchParams.get("code");
  const state = searchParams.get("state");
  const errorParam = searchParams.get("error");

  if (errorParam) {
    return redirectToPublishing(
      request,
      `fb_error=${encodeURIComponent(errorParam)}`,
    );
  }

  const cookieState = request.cookies.get(
    STATE_COOKIE_NAME,
  )?.value;

  if (
    !code ||
    !state ||
    !cookieState ||
    state !== cookieState
  ) {
    return redirectToPublishing(request, "fb_error=invalid_state");
  }

  try {
    const redirectUri = `${getAppUrl(request)}/api/app/publishing/facebook/callback`;

    const { accessToken: shortLivedToken } =
      await exchangeCodeForUserToken({
        code,
        redirectUri,
      });

    const { accessToken: longLivedToken } =
      await exchangeForLongLivedUserToken(
        shortLivedToken,
      );

    const pages = await fetchOwnedPages(longLivedToken);

    if (pages.length === 0) {
      return redirectToPublishing(
        request,
        "fb_error=no_pages",
      );
    }

    for (const page of pages) {
      const { ciphertext, iv } = encryptToken(
        page.accessToken,
      );

      await db.query(
        `
          INSERT INTO social_accounts (
            tenant_id, platform, page_id, page_name,
            access_token_ciphertext, access_token_iv, connected_by
          )
          VALUES ($1, 'facebook', $2, $3, $4, $5, $6)
          ON CONFLICT (tenant_id, platform, page_id)
          DO UPDATE SET
            page_name = EXCLUDED.page_name,
            access_token_ciphertext = EXCLUDED.access_token_ciphertext,
            access_token_iv = EXCLUDED.access_token_iv,
            connected_by = EXCLUDED.connected_by,
            updated_at = NOW();
        `,
        [
          tenantId,
          page.id,
          page.name,
          ciphertext,
          iv,
          user.id,
        ],
      );
    }

    const response = redirectToPublishing(
      request,
      `fb_connected=${pages.length}`,
    );

    response.cookies.delete(STATE_COOKIE_NAME);

    return response;
  } catch (error) {
    console.error(
      "Facebook OAuth callback failed:",
      error,
    );

    const message =
      error instanceof FacebookGraphError
        ? error.message
        : "เชื่อมต่อ Facebook ไม่สำเร็จ";

    return redirectToPublishing(
      request,
      `fb_error=${encodeURIComponent(message)}`,
    );
  }
}
