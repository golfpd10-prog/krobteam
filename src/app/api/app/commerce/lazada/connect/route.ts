import { NextRequest, NextResponse } from "next/server";

import { getAppUrl } from "@/lib/app-url";
import { db } from "@/lib/db";
import {
  buildLazadaOAuthDialogUrl,
  LazadaApiError,
} from "@/lib/lazada-open-platform";
import {
  createLazadaOAuthState,
  LAZADA_OAUTH_STATE_TTL_SECONDS,
} from "@/lib/lazada-oauth-state";
import {
  resolveAuthorizedTenantId,
  TenantScopeError,
} from "@/lib/owner-scope";

export const dynamic = "force-dynamic";

// Read by callback/route.ts to verify the state param Lazada echoes back --
// same CSRF-protection pattern as facebook/connect/route.ts's
// fb_oauth_state, now carrying a signed payload rather than a bare random
// value -- see lazada-oauth-state.ts's top comment for why.
const STATE_COOKIE_NAME = "lazada_oauth_state";

function parsePositiveInteger(value: string): number | null {
  if (!/^\d+$/.test(value)) {
    return null;
  }

  const parsed = Number(value);

  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

export async function GET(request: NextRequest) {
  let tenantId: number;

  try {
    const resolved = await resolveAuthorizedTenantId(null);
    tenantId = resolved.tenantId;
  } catch (scopeError) {
    if (scopeError instanceof TenantScopeError) {
      return NextResponse.json(
        { error: scopeError.message },
        { status: scopeError.status },
      );
    }

    throw scopeError;
  }

  // "Reconnect" on an existing shop passes ?shopId=<id> (see
  // ConnectionsManager.tsx's LazadaCard) -- "Connect another shop" omits
  // it. Both hit this exact same route/URL builder; the only difference is
  // whether a shopId ends up in the signed state below. Validated against
  // this tenant right here (fail closed with a plain error rather than
  // silently falling back to a brand-new-connect flow) so a shopId for a
  // deleted shop, or one belonging to a different tenant, can never even
  // start an OAuth round trip under a false premise.
  const shopIdParam = request.nextUrl.searchParams.get("shopId");
  let shopId: number | null = null;

  if (shopIdParam !== null) {
    shopId = parsePositiveInteger(shopIdParam);

    if (shopId === null) {
      return NextResponse.json({ error: "Invalid shopId" }, { status: 400 });
    }

    const shopResult = await db.query<{ id: string }>(
      `SELECT id FROM connected_shops WHERE id = $1 AND tenant_id = $2 AND platform = 'lazada';`,
      [shopId, tenantId],
    );

    if (!shopResult.rows[0]) {
      return NextResponse.json(
        { error: "ไม่พบร้าน Lazada ที่ต้องการเชื่อมต่อใหม่" },
        { status: 404 },
      );
    }
  }

  const redirectUri = `${getAppUrl(request)}/api/app/commerce/lazada/callback`;
  const { nonce, cookieValue } = createLazadaOAuthState({ tenantId, shopId });

  let dialogUrl: string;

  try {
    dialogUrl = buildLazadaOAuthDialogUrl({
      redirectUri,
      state: nonce,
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

  response.cookies.set(STATE_COOKIE_NAME, cookieValue, {
    httpOnly: true,
    sameSite: "lax",
    secure: true,
    path: "/api/app/commerce/lazada/callback",
    maxAge: LAZADA_OAUTH_STATE_TTL_SECONDS,
  });

  return response;
}
