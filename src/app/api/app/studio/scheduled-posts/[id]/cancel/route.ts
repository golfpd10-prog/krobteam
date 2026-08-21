import { NextRequest, NextResponse } from "next/server";

import { cancelSchedule, ManualActionError } from "@/lib/agenda-cmo-manual-recovery";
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

type CancelBody = {
  tenantId?: unknown;
  reason?: unknown;
};

// Agenda CMO auto-publish worker, Round 5 (2026-08-27): soft-cancel for a
// row already 'blocked' or 'needs_review' -- see cancelSchedule's own
// comment for why this is deliberately NOT the same code path as the
// pre-existing "ลบ" (hard DELETE) button, which stays untouched for a
// not-yet-claimed 'scheduled' row.
export async function POST(request: NextRequest, context: RouteContext) {
  const { id } = await context.params;
  const scheduledPostId = parsePositiveInteger(id);

  if (scheduledPostId === null) {
    return NextResponse.json({ error: "Invalid ID" }, { status: 400 });
  }

  let body: CancelBody;

  try {
    body = (await request.json()) as CancelBody;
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

  const reason = typeof body.reason === "string" ? body.reason : null;

  try {
    const result = await cancelSchedule(tenantId, scheduledPostId, actorUserId, reason);

    if (result.outcome === "conflict") {
      return NextResponse.json(
        {
          error:
            "สถานะของรายการนี้เปลี่ยนไปแล้วระหว่างที่หน้าจอเปิดอยู่ กรุณารีเฟรชแล้วลองใหม่",
          currentStatus: result.currentStatus,
        },
        { status: 409 },
      );
    }

    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof ManualActionError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }

    throw error;
  }
}
