import { NextRequest, NextResponse } from "next/server";

import { ManualActionError, rescheduleBlockedSchedule } from "@/lib/agenda-cmo-manual-recovery";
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

type RescheduleBody = {
  tenantId?: unknown;
  newScheduledAt?: unknown;
  consentAccepted?: unknown;
  consentTimezone?: unknown;
};

// Agenda CMO auto-publish worker, Round 5 (2026-08-27): "เลือกเวลาใหม่" for
// a row 'blocked' because it's overdue -- always revokes the existing
// consent and requires a fresh grant at the new time, same rule Round 4's
// legacy-review reschedule already established.
export async function POST(request: NextRequest, context: RouteContext) {
  const { id } = await context.params;
  const scheduledPostId = parsePositiveInteger(id);

  if (scheduledPostId === null) {
    return NextResponse.json({ error: "Invalid ID" }, { status: 400 });
  }

  let body: RescheduleBody;

  try {
    body = (await request.json()) as RescheduleBody;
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

  if (body.consentAccepted !== true) {
    return NextResponse.json(
      {
        error:
          "กรุณายืนยันว่าท่านรับทราบและยินยอมให้ระบบโพสต์อัตโนมัติตามเวลาใหม่ที่กำหนด",
      },
      { status: 400 },
    );
  }

  const consentTimezone =
    typeof body.consentTimezone === "string" && body.consentTimezone.trim().length > 0
      ? body.consentTimezone.trim()
      : null;

  if (!consentTimezone) {
    return NextResponse.json(
      { error: "ไม่พบข้อมูลเขตเวลาของเบราว์เซอร์ กรุณาลองใหม่" },
      { status: 400 },
    );
  }

  if (typeof body.newScheduledAt !== "string") {
    return NextResponse.json(
      { error: "กรุณาระบุเวลาที่ต้องการตั้งใหม่" },
      { status: 400 },
    );
  }

  const parsed = new Date(body.newScheduledAt);

  if (Number.isNaN(parsed.getTime())) {
    return NextResponse.json(
      { error: "รูปแบบวันเวลาไม่ถูกต้อง" },
      { status: 400 },
    );
  }

  try {
    const result = await rescheduleBlockedSchedule(
      tenantId,
      scheduledPostId,
      actorUserId,
      parsed.toISOString(),
      consentTimezone,
    );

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

    if (result.outcome === "overdue") {
      return NextResponse.json(
        {
          error:
            "เวลาที่เลือกใหม่ต้องไม่เลยกำหนดเกิน 15 นาทีเช่นกัน กรุณาเลือกเวลาที่ยังไม่ถึงกำหนด",
          scheduledAt: result.scheduledAt,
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
