import { NextRequest, NextResponse } from "next/server";

import { db } from "@/lib/db";
import { InstagramGraphError } from "@/lib/instagram-graph";
import { refreshInstagramAccountToken } from "@/lib/instagram";
import {
  assertTenantAccessible,
  TenantScopeError,
} from "@/lib/owner-scope";

export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ id: string }>;
};

function parsePositiveInteger(value: string): number | null {
  if (!/^\d+$/.test(value)) {
    return null;
  }

  const parsed = Number(value);

  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

// "Refresh now" action on the การเชื่อมต่อ tab's Instagram card --
// on-demand counterpart to the daily refresh-instagram-token cron, same
// underlying refreshInstagramAccountToken() (src/lib/instagram.ts) so
// there's one refresh implementation, not two.
export async function POST(_request: NextRequest, context: RouteContext) {
  const { id } = await context.params;
  const accountId = parsePositiveInteger(id);

  if (accountId === null) {
    return NextResponse.json({ error: "Invalid ID" }, { status: 400 });
  }

  const accountResult = await db.query<{ id: string; tenant_id: string }>(
    `SELECT id, tenant_id FROM social_accounts WHERE id = $1 AND platform = 'instagram';`,
    [accountId],
  );

  const account = accountResult.rows[0];

  if (!account) {
    return NextResponse.json(
      { error: "ไม่พบบัญชี Instagram ที่เชื่อมต่อไว้" },
      { status: 404 },
    );
  }

  try {
    await assertTenantAccessible(Number(account.tenant_id));
  } catch (scopeError) {
    if (scopeError instanceof TenantScopeError) {
      return NextResponse.json(
        { error: scopeError.message },
        { status: scopeError.status },
      );
    }

    throw scopeError;
  }

  try {
    const result = await refreshInstagramAccountToken(accountId);

    return NextResponse.json({
      message: `รีเฟรชโทเคนสำเร็จ หมดอายุ ${new Date(result.expiresAt).toLocaleDateString("th-TH")}`,
      expiresAt: result.expiresAt,
    });
  } catch (error) {
    // Reverse-engineered-adjacent territory even though the endpoint
    // itself was confirmed live (2026-08-17, see instagram-graph.ts) --
    // the most likely real failure here is the 24h-minimum-age rule, not
    // a broken token, so this is logged loudly rather than assumed fatal.
    console.error(
      "instagram refresh: failed for account",
      accountId,
      error,
    );

    const message =
      error instanceof InstagramGraphError
        ? error.message
        : "รีเฟรชโทเคนไม่สำเร็จ";

    return NextResponse.json({ error: message }, { status: 502 });
  }
}
