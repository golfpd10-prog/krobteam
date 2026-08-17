import { NextRequest, NextResponse } from "next/server";

import { approveScheduledPost } from "@/lib/studio-schedule";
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

// Separate from PATCH /api/app/studio/scheduled-posts/[id] (which requires
// a full scheduledAt reschedule) -- Agenda CMO's "อนุมัติ" action on a
// รอตรวจ card is a one-field action, same reasoning as products' own
// lifecycle-status route. Only "approved" is accepted -- see
// approveScheduledPost's own comment for why there's no un-approve path.
export async function PATCH(request: NextRequest, context: RouteContext) {
  const { id } = await context.params;
  const scheduledPostId = parsePositiveInteger(id);

  if (scheduledPostId === null) {
    return NextResponse.json({ error: "Invalid ID" }, { status: 400 });
  }

  let body: { tenantId?: unknown; reviewStatus?: unknown };

  try {
    body = (await request.json()) as { tenantId?: unknown; reviewStatus?: unknown };
  } catch {
    return NextResponse.json(
      { error: "Request body must be valid JSON" },
      { status: 400 },
    );
  }

  if (body.reviewStatus !== "approved") {
    return NextResponse.json(
      { error: "รองรับเฉพาะการอนุมัติเท่านั้นในตอนนี้" },
      { status: 400 },
    );
  }

  const requestedTenantId =
    typeof body.tenantId === "number" ? body.tenantId : null;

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

  const updated = await approveScheduledPost(tenantId, scheduledPostId);

  if (!updated) {
    return NextResponse.json(
      { error: "ไม่พบรายการที่ตั้งเวลาไว้" },
      { status: 404 },
    );
  }

  return NextResponse.json({ post: updated });
}
