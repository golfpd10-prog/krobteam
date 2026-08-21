import { NextRequest, NextResponse } from "next/server";

import { markAllNotificationsRead } from "@/lib/notifications";
import { resolveAuthorizedTenantId, TenantScopeError } from "@/lib/owner-scope";

export const dynamic = "force-dynamic";

type ReadAllBody = { tenantId?: unknown };

export async function POST(request: NextRequest) {
  let body: ReadAllBody = {};

  try {
    const text = await request.text();
    if (text.trim().length > 0) {
      body = JSON.parse(text) as ReadAllBody;
    }
  } catch {
    return NextResponse.json({ error: "Request body must be valid JSON" }, { status: 400 });
  }

  const requestedTenantId = typeof body.tenantId === "number" ? body.tenantId : null;

  let tenantId: number;

  try {
    const resolved = await resolveAuthorizedTenantId(requestedTenantId);
    tenantId = resolved.tenantId;
  } catch (scopeError) {
    if (scopeError instanceof TenantScopeError) {
      return NextResponse.json({ error: scopeError.message }, { status: scopeError.status });
    }

    throw scopeError;
  }

  const count = await markAllNotificationsRead(tenantId);

  return NextResponse.json({ ok: true, count });
}
