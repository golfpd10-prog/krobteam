import { NextRequest, NextResponse } from "next/server";

import { confirmChannelPosted } from "@/lib/agenda-cmo-manual-recovery";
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

// Agenda CMO auto-publish worker, Round 5 (2026-08-27): needs_review's
// "ยืนยันว่าโพสต์สำเร็จแล้ว" action -- the Owner manually checked the
// platform and confirms the post IS there. See confirmChannelPosted's own
// comment for why no provider post id is recorded.
export async function POST(request: NextRequest, context: RouteContext) {
  const { id } = await context.params;
  const jobId = parsePositiveInteger(id);

  if (jobId === null) {
    return NextResponse.json({ error: "Invalid ID" }, { status: 400 });
  }

  let body: { tenantId?: unknown; evidenceUrl?: unknown; evidenceNote?: unknown };

  try {
    body = (await request.json()) as { tenantId?: unknown; evidenceUrl?: unknown; evidenceNote?: unknown };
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

  const result = await confirmChannelPosted(
    tenantId,
    jobId,
    actorUserId,
    `manual-owner-${actorUserId}`,
    {
      url: typeof body.evidenceUrl === "string" ? body.evidenceUrl : null,
      note: typeof body.evidenceNote === "string" ? body.evidenceNote : null,
    },
  );

  if (result.outcome === "not_found") {
    return NextResponse.json({ error: "ไม่พบรายการนี้" }, { status: 404 });
  }

  if (result.outcome === "conflict") {
    return NextResponse.json(
      {
        error:
          "สถานะของช่องทางนี้เปลี่ยนไปแล้วระหว่างที่หน้าจอเปิดอยู่ กรุณารีเฟรชแล้วลองใหม่",
        currentStatus: result.currentStatus,
      },
      { status: 409 },
    );
  }

  return NextResponse.json({ ok: true });
}
