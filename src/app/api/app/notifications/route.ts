import { NextRequest, NextResponse } from "next/server";

import { countUnreadNotifications, listNotifications } from "@/lib/notifications";
import { resolveAuthorizedTenantId, TenantScopeError } from "@/lib/owner-scope";

export const dynamic = "force-dynamic";

// Agenda CMO auto-publish worker, Round 7 (2026-08-30): list + unread
// count for the Notification Center panel. Tenant comes from the
// session via resolveAuthorizedTenantId, same as every other
// Owner-scoped route this session -- never trusted from the query string.
export async function GET(request: NextRequest) {
  const tenantIdParam = request.nextUrl.searchParams.get("tenantId");
  const parsedTenantId =
    tenantIdParam !== null && /^\d+$/.test(tenantIdParam)
      ? Number(tenantIdParam)
      : null;

  const limitParam = request.nextUrl.searchParams.get("limit");
  const limit =
    limitParam !== null && /^\d+$/.test(limitParam) ? Number(limitParam) : 20;

  let tenantId: number;

  try {
    const resolved = await resolveAuthorizedTenantId(parsedTenantId);
    tenantId = resolved.tenantId;
  } catch (scopeError) {
    if (scopeError instanceof TenantScopeError) {
      return NextResponse.json({ error: scopeError.message }, { status: scopeError.status });
    }

    throw scopeError;
  }

  const [notifications, unreadCount] = await Promise.all([
    listNotifications(tenantId, limit),
    countUnreadNotifications(tenantId),
  ]);

  return NextResponse.json({ notifications, unreadCount });
}
