import { randomBytes } from "node:crypto";

import { NextRequest, NextResponse } from "next/server";

import { type SessionUser } from "@/lib/auth-session";
import { getAppUrl } from "@/lib/app-url";
import { db } from "@/lib/db";
import {
  exchangeCodeForUserToken,
  exchangeForLongLivedUserToken,
  fetchOwnedPages,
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

// Fixed, known-safe codes only -- never Facebook's own raw error param or
// a raw Graph API error message (which can echo back app-configuration
// detail), same class of bug fixed the same day for Lazada's callback
// route (see that file's own comment). Full detail always goes to
// console.error first; ConnectionsManager.tsx's FB_ERROR_MESSAGES maps
// each of these to the text actually shown.
const OAUTH_DENIED_ERROR = "oauth_denied";
const CONNECT_FAILED_ERROR = "connect_failed";

function redirectToConnections(
  request: NextRequest,
  query: string,
): NextResponse {
  const response = NextResponse.redirect(
    new URL(
      `/app/company?tab=connections&${query}`,
      getAppUrl(request),
    ),
  );

  // Every branch that reaches here is a failed/aborted attempt (the
  // success path redirects to /app/publishing/connect/select instead,
  // clearing this cookie itself right before) -- clearing it here too so
  // a failed attempt's state can never be replayed against a second
  // callback request. Same hardening applied to Lazada's callback route
  // the same day (see that file's own comment).
  response.cookies.delete(STATE_COOKIE_NAME);

  return response;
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
    console.error(
      `Facebook OAuth callback: provider returned error=${errorParam}`,
    );

    return redirectToConnections(
      request,
      `fb_error=${OAUTH_DENIED_ERROR}`,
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
    // Raw detail (Graph API's own error message, possibly echoing app-
    // configuration detail) stays server-side only -- the Owner never
    // sees more than CONNECT_FAILED_ERROR's mapped text. See this file's
    // top comment for why.
    console.error(
      "Facebook OAuth callback failed:",
      error,
    );

    return redirectToConnections(
      request,
      `fb_error=${CONNECT_FAILED_ERROR}`,
    );
  }
}
