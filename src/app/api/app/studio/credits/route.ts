import { NextRequest, NextResponse } from "next/server";

import { db } from "@/lib/db";
import {
  resolveAuthorizedTenantId,
  TenantScopeError,
} from "@/lib/owner-scope";

export const dynamic = "force-dynamic";

function parsePositiveInteger(value: string | null): number | null {
  if (value === null) {
    return null;
  }

  if (!/^\d+$/.test(value)) {
    return null;
  }

  const parsed = Number(value);

  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

export async function GET(request: NextRequest) {
  const searchParams = request.nextUrl.searchParams;
  const requestedTenantId = parsePositiveInteger(
    searchParams.get("tenantId"),
  );

  let tenantId: number;

  try {
    const resolved = await resolveAuthorizedTenantId(requestedTenantId);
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

  const [balanceResult, planResult] = await Promise.all([
    db.query<{ balance: number }>(
      `SELECT balance FROM tenant_credits WHERE tenant_id = $1;`,
      [tenantId],
    ),
    db.query<{ plan: string }>(
      `SELECT plan FROM tenants WHERE id = $1;`,
      [tenantId],
    ),
  ]);

  return NextResponse.json({
    balance: balanceResult.rows[0]?.balance ?? 0,
    plan: planResult.rows[0]?.plan ?? "starter",
  });
}
