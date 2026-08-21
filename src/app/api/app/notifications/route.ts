import { NextRequest, NextResponse } from "next/server";

import { countUnreadNotifications, listNotifications } from "@/lib/notifications";
import { resolveAuthorizedTenantId, TenantScopeError } from "@/lib/owner-scope";

export const dynamic = "force-dynamic";

// Agenda CMO auto-publish worker, Round 7 (2026-08-30, corrective audit
// 2026-08-31): list + unread count for the Notification Center panel.
// Tenant AND user both come from the session via
// resolveAuthorizedTenantId -- read state is per-user (see
// notifications.ts's own comment), so the user id must be as trustworthy
// as the tenant id: server-derived from the session, never accepted from
// the client.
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
  let userId: number;

  try {
    const resolved = await resolveAuthorizedTenantId(parsedTenantId);
    tenantId = resolved.tenantId;
    userId = resolved.user.id;
  } catch (scopeError) {
    if (scopeError instanceof TenantScopeError) {
      return NextResponse.json({ error: scopeError.message }, { status: scopeError.status });
    }

    throw scopeError;
  }

  const [notifications, unreadCount] = await Promise.all([
    listNotifications(tenantId, userId, limit),
    countUnreadNotifications(tenantId, userId),
  ]);

  return NextResponse.json({ notifications, unreadCount });
}
