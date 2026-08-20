import { NextRequest, NextResponse } from "next/server";

import { bulkReconfirmLegacySchedules } from "@/lib/studio-schedule";
import {
  resolveAuthorizedTenantId,
  TenantScopeError,
} from "@/lib/owner-scope";

export const dynamic = "force-dynamic";

type BulkReconfirmBody = {
  tenantId?: unknown;
  consentAccepted?: unknown;
  scheduledPostIds?: unknown;
};

function parsePositiveIntegerArray(value: unknown): number[] | null {
  if (!Array.isArray(value)) {
    return null;
  }

  const parsed = value.filter(
    (item): item is number => typeof item === "number" && Number.isInteger(item) && item > 0,
  );

  return parsed.length === value.length ? parsed : null;
}

// Agenda CMO auto-publish worker, Round 4 (2026-08-25): the legacy-review
// screen's "ยืนยันที่เลือกทั้งหมด" bulk action, after the Owner's own final
// confirmation step in the UI. See bulkReconfirmLegacySchedules's own
// comment for the atomicity/partial-result design -- a batch containing
// even one other tenant's id is rejected outright (403); an
// individually-overdue item within an otherwise-valid batch is skipped
// and reported per-item, not silently dropped.
export async function POST(request: NextRequest) {
  let body: BulkReconfirmBody;

  try {
    body = (await request.json()) as BulkReconfirmBody;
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
          "กรุณายืนยันว่าท่านตรวจสอบรายการที่เลือกทั้งหมดแล้ว และยินยอมให้ระบบโพสต์อัตโนมัติ",
      },
      { status: 400 },
    );
  }

  const scheduledPostIds = parsePositiveIntegerArray(body.scheduledPostIds);

  if (!scheduledPostIds || scheduledPostIds.length === 0) {
    return NextResponse.json(
      { error: "กรุณาเลือกอย่างน้อย 1 รายการ" },
      { status: 400 },
    );
  }

  const result = await bulkReconfirmLegacySchedules(
    tenantId,
    scheduledPostIds,
    actorUserId,
  );

  if (!result.ok) {
    // Cross-tenant id in the batch -- reject the whole request, never
    // partially process it. 403 (not 404): this is a permission
    // violation, not a "some ids don't exist" case.
    return NextResponse.json(
      { error: "พบรายการที่ไม่ได้อยู่ในสิทธิ์ของท่านในชุดที่เลือก" },
      { status: 403 },
    );
  }

  return NextResponse.json({ results: result.results });
}
