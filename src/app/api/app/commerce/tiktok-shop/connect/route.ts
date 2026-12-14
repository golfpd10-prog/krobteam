import { randomBytes } from "node:crypto";

import { NextResponse } from "next/server";

import {
  buildTikTokShopOAuthDialogUrl,
  TikTokShopApiError,
} from "@/lib/tiktok-shop-open-platform";
import {
  resolveAuthorizedTenantId,
  TenantScopeError,
} from "@/lib/owner-scope";

export const dynamic = "force-dynamic";

// Read by callback/route.ts to verify the state param TikTok Shop's
// authorize dialog echoes back -- same CSRF-protection pattern as
// lazada/connect's lazada_oauth_state. Confirmed against Partner
// Center's own Authorization overview docs (2026-08-18, see
// tiktok-shop-open-platform.ts's top comment): the callback really does
// carry `state` back unchanged.
const STATE_COOKIE_NAME = "tiktok_shop_oauth_state";
const STATE_TTL_SECONDS = 10 * 60;

export async function GET() {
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

  const state = randomBytes(24).toString("hex");

  let dialogUrl: string;

  try {
    dialogUrl = buildTikTokShopOAuthDialogUrl({ state });
  } catch (error) {
    if (error instanceof TikTokShopApiError) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    throw error;
  }

  const response = NextResponse.redirect(dialogUrl);

  response.cookies.set(STATE_COOKIE_NAME, state, {
    httpOnly: true,
    sameSite: "lax",
    secure: true,
    path: "/api/app/commerce/tiktok-shop/callback",
    maxAge: STATE_TTL_SECONDS,
  });

  return response;
}
