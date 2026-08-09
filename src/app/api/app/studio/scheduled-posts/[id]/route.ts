import { NextRequest, NextResponse } from "next/server";

import { deleteScheduledPost } from "@/lib/studio-schedule";
import {
  resolveAuthorizedTenantId,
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

// Agenda CMO's "ลบ" action -- the only way a scheduled-post row ever
// leaves the table (see studio-schedule.ts's comment: no auto-publish, no
// other state transition exists).
export async function DELETE(request: NextRequest, context: RouteContext) {
  const { id } = await context.params;
  const scheduledPostId = parsePositiveInteger(id);

  if (scheduledPostId === null) {
    return NextResponse.json({ error: "Invalid ID" }, { status: 400 });
  }

  const tenantIdParam = request.nextUrl.searchParams.get("tenantId");
  const parsedTenantId =
    tenantIdParam !== null && /^\d+$/.test(tenantIdParam)
      ? Number(tenantIdParam)
      : null;

  let tenantId: number;

  try {
    const resolved = await resolveAuthorizedTenantId(parsedTenantId);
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

  const deleted = await deleteScheduledPost(tenantId, scheduledPostId);

  if (!deleted) {
    return NextResponse.json(
      { error: "ไม่พบรายการที่ตั้งเวลาไว้" },
      { status: 404 },
    );
  }

  return NextResponse.json({ ok: true });
}
