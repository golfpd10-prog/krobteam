import { randomBytes } from "node:crypto";

import { NextRequest, NextResponse } from "next/server";

import { getAppUrl } from "@/lib/app-url";
import {
  buildFacebookOAuthDialogUrl,
  FacebookGraphError,
} from "@/lib/facebook-graph";
import {
  resolveAuthorizedTenantId,
  TenantScopeError,
} from "@/lib/owner-scope";

export const dynamic = "force-dynamic";

// Read by facebook/callback/route.ts to verify the state param Facebook
// echoes back -- classic OAuth CSRF protection (an attacker who tricks an
// Owner into visiting a crafted callback URL can't forge this cookie).
const STATE_COOKIE_NAME = "fb_oauth_state";
const STATE_TTL_SECONDS = 10 * 60;

export async function GET(request: NextRequest) {
  try {
    await resolveAuthorizedTenantId(null);
  } catch (scopeError) {
    if (scopeError instanceof TenantScopeError) {
      return NextResponse.json(
        { error: scopeError.message },
        { status: scopeError.status },
      );
    }

    throw scopeError;
  }

  const redirectUri = `${getAppUrl(request)}/api/app/publishing/facebook/callback`;
  const state = randomBytes(24).toString("hex");

  let dialogUrl: string;

  try {
    dialogUrl = buildFacebookOAuthDialogUrl({
      redirectUri,
      state,
    });
  } catch (error) {
    if (error instanceof FacebookGraphError) {
      return NextResponse.json(
        { error: error.message },
        { status: 500 },
      );
    }

    throw error;
  }

  const response = NextResponse.redirect(dialogUrl);

  response.cookies.set(STATE_COOKIE_NAME, state, {
    httpOnly: true,
    sameSite: "lax",
    secure: true,
    path: "/api/app/publishing/facebook/callback",
    maxAge: STATE_TTL_SECONDS,
  });

  return response;
}
