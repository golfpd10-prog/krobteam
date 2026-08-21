import { NextRequest, NextResponse } from "next/server";

import { getAppUrl } from "@/lib/app-url";
import { manualRetryJob } from "@/lib/agenda-cmo-manual-recovery";
import {
  resolveAuthorizedTenantId,
  TenantScopeError,
} from "@/lib/owner-scope";

export const runtime = "nodejs";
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

const CONSENT_INVALID_MESSAGE: Record<string, string> = {
  missing_fingerprint:
    "ไม่พบข้อมูลการยินยอมของรายการนี้ กรุณายืนยันสิทธิ์โพสต์อัตโนมัติใหม่ที่หน้าตรวจสอบรายการตั้งเวลาเดิม",
  fingerprint_mismatch:
    "ข้อมูลของรายการนี้เปลี่ยนไปจากตอนที่ยืนยันสิทธิ์โพสต์อัตโนมัติไว้ กรุณายืนยันสิทธิ์ใหม่ก่อนลองใหม่",
  unsupported_consent_version:
    "การยินยอมของรายการนี้ใช้เวอร์ชันเก่าที่ไม่รองรับแล้ว กรุณายืนยันสิทธิ์โพสต์อัตโนมัติใหม่",
};

// Agenda CMO auto-publish worker, Round 5 (2026-08-27): manual "ลองใหม่"
// for a channel job created by the auto-publish pipeline specifically --
// NOT the same route as /api/app/publishing/jobs/[id]/retry (the older,
// unrelated plain manual-post flow's own retry button, uncapped by
// design). This one deliberately reuses attemptChannelPublish exactly as
// the automatic sweep does -- same 3-attempt cap, same backoff gate, same
// exclusion of needs_review -- see manualRetryJob's own comment.
export async function POST(request: NextRequest, context: RouteContext) {
  const { id } = await context.params;
  const jobId = parsePositiveInteger(id);

  if (jobId === null) {
    return NextResponse.json({ error: "Invalid ID" }, { status: 400 });
  }

  let body: { tenantId?: unknown };

  try {
    body = (await request.json()) as { tenantId?: unknown };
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

  const result = await manualRetryJob(
    tenantId,
    jobId,
    actorUserId,
    getAppUrl(request),
    `manual-owner-${actorUserId}`,
  );

  if (result.outcome === "not_found") {
    return NextResponse.json({ error: "ไม่พบรายการนี้" }, { status: 404 });
  }

  if (result.outcome === "consent_invalid") {
    return NextResponse.json(
      {
        error:
          CONSENT_INVALID_MESSAGE[result.reason] ??
          "ไม่สามารถลองใหม่ได้ในขณะนี้ กรุณายืนยันสิทธิ์โพสต์อัตโนมัติใหม่",
      },
      { status: 409 },
    );
  }

  if (result.outcome === "not_eligible") {
    return NextResponse.json(
      {
        error:
          "ยังไม่สามารถลองใหม่ได้ในขณะนี้ (อยู่ระหว่างรอเวลาลองใหม่อัตโนมัติ ครบจำนวนครั้งที่กำหนดแล้ว หรือไม่อยู่ในสถานะที่ลองใหม่ได้)",
        currentStatus: result.currentStatus,
      },
      { status: 409 },
    );
  }

  return NextResponse.json({ ok: true, jobOutcome: result.jobOutcome });
}
