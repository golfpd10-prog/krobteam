import { NextRequest, NextResponse } from "next/server";

import { db } from "@/lib/db";
import {
  resolveAuthorizedTenantId,
  TenantScopeError,
} from "@/lib/owner-scope";

export const dynamic = "force-dynamic";

type SocialAccountRow = {
  id: string;
  page_id: string;
  page_name: string;
  connected_at: string;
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

  const result = await db.query<SocialAccountRow>(
    `
      SELECT id, page_id, page_name, connected_at
      FROM social_accounts
      WHERE tenant_id = $1 AND platform = 'facebook'
      ORDER BY connected_at DESC;
    `,
    [tenantId],
  );

  // access_token_ciphertext/iv deliberately never leave the server.
  return NextResponse.json({
    accounts: result.rows.map((row) => ({
      id: Number(row.id),
      pageId: row.page_id,
      pageName: row.page_name,
      connectedAt: row.connected_at,
    })),
  });
}
