import { randomBytes } from "node:crypto";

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
import {
  PENDING_CONNECTION_COOKIE_NAME,
  PENDING_CONNECTION_TTL_SECONDS,
} from "@/lib/publishing-pending-connection";
import { encryptToken } from "@/lib/token-encryption";

export const dynamic = "force-dynamic";

const STATE_COOKIE_NAME = "fb_oauth_state";

function redirectToConnections(
  request: NextRequest,
  query: string,
): NextResponse {
  return NextResponse.redirect(
    new URL(
      `/app/company?tab=connections&${query}`,
      getAppUrl(request),
    ),
  );
}

function redirectToSelect(
  request: NextRequest,
): NextResponse {
  return NextResponse.redirect(
    new URL(
      "/app/publishing/connect/select",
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
      return redirectToConnections(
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
    return redirectToConnections(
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
    return redirectToConnections(request, "fb_error=invalid_state");
  }

  // Opportunistic cleanup of abandoned selections (Owner closed the tab
  // before confirming/cancelling) -- no scheduled job exists for this app,
  // so just sweep expired rows whenever this route runs anyway.
  await db.query(
    `DELETE FROM facebook_pending_connections WHERE expires_at < NOW();`,
  );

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
      return redirectToConnections(
        request,
        "fb_error=no_pages",
      );
    }

    // Stage every candidate Page here, encrypted -- social_accounts only
    // gets written to once the Owner picks which ones on the select page
    // (facebook/select/route.ts). A Page the Owner never checks is never
    // inserted at all, not inserted-then-deleted.
    const pagesJson = pages.map((page) => {
      const { ciphertext, iv } = encryptToken(
        page.accessToken,
      );

      return {
        pageId: page.id,
        pageName: page.name,
        accessTokenCiphertext: ciphertext,
        accessTokenIv: iv,
      };
    });

    const selectionToken = randomBytes(24).toString(
      "hex",
    );
    const expiresAt = new Date(
      Date.now() +
        PENDING_CONNECTION_TTL_SECONDS * 1000,
    );

    await db.query(
      `
        INSERT INTO facebook_pending_connections (
          selection_token, tenant_id, connected_by,
          pages_json, expires_at
        )
        VALUES ($1, $2, $3, $4::jsonb, $5);
      `,
      [
        selectionToken,
        tenantId,
        user.id,
        JSON.stringify(pagesJson),
        expiresAt,
      ],
    );

    const response = redirectToSelect(request);

    response.cookies.set(
      PENDING_CONNECTION_COOKIE_NAME,
      selectionToken,
      {
        httpOnly: true,
        sameSite: "lax",
        secure: true,
        path: "/",
        maxAge: PENDING_CONNECTION_TTL_SECONDS,
      },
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
        : "Failed to connect to Facebook";

    return redirectToConnections(
      request,
      `fb_error=${encodeURIComponent(message)}`,
    );
  }
}
