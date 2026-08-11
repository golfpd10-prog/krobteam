import { randomBytes } from "node:crypto";

import { NextRequest, NextResponse } from "next/server";

import { getAppUrl } from "@/lib/app-url";
import {
  buildLazadaOAuthDialogUrl,
  LazadaApiError,
} from "@/lib/lazada-open-platform";
import {
  resolveAuthorizedTenantId,
  TenantScopeError,
} from "@/lib/owner-scope";

export const dynamic = "force-dynamic";

// Read by callback/route.ts to verify the state param Lazada echoes back --
// same CSRF-protection pattern as facebook/connect/route.ts's
// fb_oauth_state.
const STATE_COOKIE_NAME = "lazada_oauth_state";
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

  const redirectUri = `${getAppUrl(request)}/api/app/commerce/lazada/callback`;
  const state = randomBytes(24).toString("hex");

  let dialogUrl: string;

  try {
    dialogUrl = buildLazadaOAuthDialogUrl({
      redirectUri,
      state,
    });
  } catch (error) {
    if (error instanceof LazadaApiError) {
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
    path: "/api/app/commerce/lazada/callback",
    maxAge: STATE_TTL_SECONDS,
  });

  return response;
}
