import { NextRequest, NextResponse } from "next/server";

import { db } from "@/lib/db";
import {
  resolveAuthorizedTenantId,
  TenantScopeError,
} from "@/lib/owner-scope";

export const dynamic = "force-dynamic";

type SocialAccountRow = {
  id: string;
  platform: "facebook" | "instagram" | "tiktok";
  page_id: string;
  page_name: string;
  connected_at: string;
  status: "active" | "expiring_soon" | "inactive";
};

function parsePositiveInteger(
  value: string | null,
): number | null {
  if (value === null) {
    return null;
  }

  const trimmed = value.trim();

  if (!/^\d+$/.test(trimmed)) {
    return null;
  }

  const parsed = Number(trimmed);

  return Number.isSafeInteger(parsed) && parsed > 0
    ? parsed
    : null;
}

export async function GET(request: NextRequest) {
  const tenantIdParam = request.nextUrl.searchParams.get(
    "tenantId",
  );

  let tenantId: number;

  try {
    const resolved = await resolveAuthorizedTenantId(
      tenantIdParam === null
        ? null
        : parsePositiveInteger(tenantIdParam),
    );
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

  // Instagram included alongside Facebook (2026-08-17, self-use only --
  // see InstagramAccountSummary's own comment for why there's no
  // multi-tenant connect flow for it yet); TikTok Content Posting added
  // 2026-09-01 (real per-tenant OAuth connect flow, see
  // tiktok-content/connect+callback/route.ts) -- status filtered to
  // active/expiring_soon here so a token past its own expiry never even
  // shows up as pickable in StudioPostTab.tsx, same intent as the hard
  // status check already done server-side in publishing/post/route.ts.
  const result = await db.query<SocialAccountRow>(
    `
      SELECT id, platform, page_id, page_name, connected_at, status
      FROM social_accounts
      WHERE tenant_id = $1
        AND platform IN ('facebook', 'instagram', 'tiktok')
        AND status != 'inactive'
      ORDER BY connected_at DESC;
    `,
    [tenantId],
  );

  // access_token_ciphertext/iv deliberately never leave the server.
  // status included (2026-08-25, Round 4) so the schedule consent dialog
  // can show "ใกล้หมดอายุ" for an account that's still pickable (this
  // query already excludes 'inactive' entirely) but will need
  // reconnecting soon -- see StudioPostTab.tsx's consent dialog.
  return NextResponse.json({
    accounts: result.rows.map((row) => ({
      id: Number(row.id),
      platform: row.platform,
      pageId: row.page_id,
      pageName: row.page_name,
      connectedAt: row.connected_at,
      status: row.status,
    })),
  });
}
