import { NextRequest, NextResponse } from "next/server";

import { reconfirmLegacySchedule } from "@/lib/studio-schedule";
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

type LegacyReconfirmBody = {
  tenantId?: unknown;
  consentAccepted?: unknown;
  consentTimezone?: unknown;
  newScheduledAt?: unknown;
};

// Agenda CMO auto-publish worker, Round 4 (2026-08-25): the "ยืนยันให้
// โพสต์อัตโนมัติ" / "เปลี่ยนเวลา" actions on the legacy-review screen -- both
// are this same call, "เปลี่ยนเวลา" just also sends newScheduledAt. Never
// posts anything itself (no provider call anywhere in this file) -- it
// only ever grants consent, which only matters once auto_publish_mode is
// separately turned on and a worker is actually polling (neither is true
// in this round).
export async function POST(request: NextRequest, context: RouteContext) {
  const { id } = await context.params;
  const scheduledPostId = parsePositiveInteger(id);

  if (scheduledPostId === null) {
    return NextResponse.json({ error: "Invalid ID" }, { status: 400 });
  }

  let body: LegacyReconfirmBody;

  try {
    body = (await request.json()) as LegacyReconfirmBody;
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
          "กรุณายืนยันว่าท่านรับทราบและยินยอมให้ระบบโพสต์อัตโนมัติตามเวลาที่กำหนด",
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

  let newScheduledAt: string | undefined;

  if (body.newScheduledAt !== undefined) {
    if (typeof body.newScheduledAt !== "string") {
      return NextResponse.json(
        { error: "รูปแบบวันเวลาไม่ถูกต้อง" },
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

    newScheduledAt = parsed.toISOString();
  }

  const result = await reconfirmLegacySchedule(tenantId, scheduledPostId, {
    actorUserId,
    timezone: consentTimezone,
    newScheduledAt,
  });

  if (result.outcome === "not_found") {
    return NextResponse.json(
      { error: "ไม่พบรายการที่ตั้งเวลาไว้" },
      { status: 404 },
    );
  }

  if (result.outcome === "overdue") {
    return NextResponse.json(
      {
        error:
          "รายการนี้เลยเวลาที่กำหนดไว้เกิน 15 นาทีแล้ว ไม่สามารถยืนยันให้โพสต์อัตโนมัติย้อนหลังได้ กรุณาเลือก \"โพสต์ตอนนี้\", เปลี่ยนเวลาใหม่ที่ยังไม่ถึงกำหนด หรือยกเลิกรายการ",
        scheduledAt: result.scheduledAt,
      },
      { status: 409 },
    );
  }

  return NextResponse.json({
    post: result.post,
    alreadyConfirmed: result.outcome === "already_confirmed",
  });
}
