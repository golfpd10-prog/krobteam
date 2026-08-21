import { NextRequest, NextResponse } from "next/server";

import {
  deleteScheduledPost,
  getScheduledPostDetail,
  updateScheduledPost,
} from "@/lib/studio-schedule";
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

// Agenda CMO auto-publish worker, Round 5 (2026-08-27): job-detail read --
// content/schedule, per-channel breakdown, and audit history. See
// getScheduledPostDetail's own comment for why this is safe to return
// verbatim (no secret ever selected in the first place).
export async function GET(request: NextRequest, context: RouteContext) {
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

  const detail = await getScheduledPostDetail(tenantId, scheduledPostId);

  if (!detail) {
    return NextResponse.json(
      { error: "ไม่พบรายการที่ตั้งเวลาไว้" },
      { status: 404 },
    );
  }

  return NextResponse.json({ post: detail });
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

type UpdateScheduledPostBody = {
  tenantId?: unknown;
  scheduledAt?: unknown;
  caption?: unknown;
};

// Agenda CMO's "แก้ไข/เลื่อนเวลา" action.
export async function PATCH(request: NextRequest, context: RouteContext) {
  const { id } = await context.params;
  const scheduledPostId = parsePositiveInteger(id);

  if (scheduledPostId === null) {
    return NextResponse.json({ error: "Invalid ID" }, { status: 400 });
  }

  let body: UpdateScheduledPostBody;

  try {
    body = (await request.json()) as UpdateScheduledPostBody;
  } catch {
    return NextResponse.json(
      { error: "Request body must be valid JSON" },
      { status: 400 },
    );
  }

  const requestedTenantId =
    typeof body.tenantId === "number" ? body.tenantId : null;

  let tenantId: number;
  let actorUserId: number;

  try {
    const resolved = await resolveAuthorizedTenantId(requestedTenantId);
    tenantId = resolved.tenantId;
    actorUserId = resolved.user.id;
  } catch (scopeError) {
    if (scopeError instanceof TenantScopeError) {
      return NextResponse.json(
        { error: scopeError.message },
        { status: scopeError.status },
      );
    }

    throw scopeError;
  }

  const scheduledAt =
    typeof body.scheduledAt === "string" ? body.scheduledAt : null;

  if (!scheduledAt) {
    return NextResponse.json(
      { error: "กรุณาระบุเวลาที่ต้องการตั้งเวลาใหม่" },
      { status: 400 },
    );
  }

  const scheduledDate = new Date(scheduledAt);

  if (Number.isNaN(scheduledDate.getTime())) {
    return NextResponse.json(
      { error: "รูปแบบวันเวลาไม่ถูกต้อง" },
      { status: 400 },
    );
  }

  const updated = await updateScheduledPost(tenantId, scheduledPostId, {
    scheduledAt: scheduledDate.toISOString(),
    caption: typeof body.caption === "string" ? body.caption : null,
    actorUserId,
  });

  if (!updated) {
    return NextResponse.json(
      { error: "ไม่พบรายการที่ตั้งเวลาไว้" },
      { status: 404 },
    );
  }

  return NextResponse.json({ post: updated });
}
