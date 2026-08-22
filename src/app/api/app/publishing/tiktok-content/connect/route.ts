import { randomBytes } from "node:crypto";

import { NextRequest, NextResponse } from "next/server";

import { getAppUrl } from "@/lib/app-url";
import {
  resolveAuthorizedTenantId,
  TenantScopeError,
} from "@/lib/owner-scope";
import {
  buildTikTokContentOAuthDialogUrl,
  TikTokContentError,
} from "@/lib/tiktok-content";

export const dynamic = "force-dynamic";

// Read by /api/auth/tiktok-content/callback/route.ts to verify the state
// param TikTok echoes back -- same CSRF-protection pattern as Facebook's
// fb_oauth_state (facebook/connect/route.ts). Path is "/" (not scoped to
// the callback path like Facebook's) because the callback lives under a
// different route tree (/api/auth/... is the literal path registered with
// TikTok -- see that route's own comment), so a path-scoped cookie set
// here wouldn't be sent there.
const STATE_COOKIE_NAME = "tiktok_content_oauth_state";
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

  const redirectUri = `${getAppUrl(request)}/api/auth/tiktok-content/callback`;
  const state = randomBytes(24).toString("hex");

  let dialogUrl: string;

  try {
    dialogUrl = buildTikTokContentOAuthDialogUrl({
      redirectUri,
      state,
    });
  } catch (error) {
    if (error instanceof TikTokContentError) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    throw error;
  }

  const response = NextResponse.redirect(dialogUrl);

  response.cookies.set(STATE_COOKIE_NAME, state, {
    httpOnly: true,
    sameSite: "lax",
    secure: true,
    path: "/",
    maxAge: STATE_TTL_SECONDS,
  });

  return response;
}
