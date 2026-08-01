import { NextRequest, NextResponse } from "next/server";

import { db } from "@/lib/db";
import {
  assertTenantAccessible,
  TenantScopeError,
} from "@/lib/owner-scope";

export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ id: string }>;
};

type SocialAccountRow = {
  id: string;
  tenant_id: string;
};

function parsePositiveInteger(
  value: string,
): number | null {
  if (!/^\d+$/.test(value)) {
    return null;
  }

  const parsed = Number(value);

  return Number.isSafeInteger(parsed) && parsed > 0
    ? parsed
    : null;
}

export async function DELETE(
  _request: NextRequest,
  context: RouteContext,
) {
  const { id } = await context.params;
  const accountId = parsePositiveInteger(id);

  if (accountId === null) {
    return NextResponse.json(
      { error: "Invalid ID" },
      { status: 400 },
    );
  }

  const accountResult =
    await db.query<SocialAccountRow>(
      `
        SELECT id, tenant_id
        FROM social_accounts
        WHERE id = $1 AND platform = 'facebook';
      `,
      [accountId],
    );

  const account = accountResult.rows[0];

  if (!account) {
    return NextResponse.json(
      { error: "ไม่พบ Page ที่เชื่อมต่อ" },
      { status: 404 },
    );
  }

  try {
    await assertTenantAccessible(
      Number(account.tenant_id),
    );
  } catch (scopeError) {
    if (scopeError instanceof TenantScopeError) {
      return NextResponse.json(
        { error: scopeError.message },
        { status: scopeError.status },
      );
    }

    throw scopeError;
  }

  // publishing_jobs.social_account_id is ON DELETE CASCADE -- this also
  // wipes that Page's publish job history, by design (see migration
  // 20260731_create_publishing_department.sql). The frontend confirm
  // dialog says so explicitly before calling this.
  await db.query(
    `DELETE FROM social_accounts WHERE id = $1;`,
    [accountId],
  );

  return NextResponse.json({
    message: "ยกเลิกการเชื่อมต่อสำเร็จ",
  });
}
