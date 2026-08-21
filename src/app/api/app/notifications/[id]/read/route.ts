import { NextRequest, NextResponse } from "next/server";

import { markNotificationRead } from "@/lib/notifications";
import { resolveAuthorizedTenantId, TenantScopeError } from "@/lib/owner-scope";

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

type ReadBody = { tenantId?: unknown };

// Agenda CMO auto-publish worker, Round 7 (2026-08-30): mark a single
// notification read. markNotificationRead itself is tenant-scoped on
// both the SELECT and the UPDATE -- a notification id belonging to
// another tenant returns "not_found" here, mapped to a plain 404, never a
// 403 that would confirm the id exists under someone else's tenant.
export async function POST(request: NextRequest, context: RouteContext) {
  const { id } = await context.params;
  const notificationId = parsePositiveInteger(id);

  if (notificationId === null) {
    return NextResponse.json({ error: "Invalid ID" }, { status: 400 });
  }

  let body: ReadBody = {};

  try {
    const text = await request.text();
    if (text.trim().length > 0) {
      body = JSON.parse(text) as ReadBody;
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

  const outcome = await markNotificationRead(tenantId, notificationId);

  if (outcome === "not_found") {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  return NextResponse.json({ ok: true, outcome });
}
