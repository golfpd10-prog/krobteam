import { NextRequest, NextResponse } from "next/server";

import { db } from "@/lib/db";
import { updateOrderNote } from "@/lib/commerce";
import {
  assertTenantAccessible,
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

async function resolveOrderTenantId(
  orderId: number,
): Promise<number | null> {
  const result = await db.query<{ tenant_id: string }>(
    `SELECT tenant_id FROM orders WHERE id = $1;`,
    [orderId],
  );

  const row = result.rows[0];

  return row ? Number(row.tenant_id) : null;
}

// Separate from PATCH /api/app/commerce/orders/[id] (status/courier/
// tracking) -- the Round 6 "การดำเนินการเพิ่มเติม" dropdown's หมายเหตุ
// action is a one-field update.
export async function PATCH(request: NextRequest, context: RouteContext) {
  const { id } = await context.params;
  const orderId = parsePositiveInteger(id);

  if (orderId === null) {
    return NextResponse.json({ error: "Invalid ID" }, { status: 400 });
  }

  const orderTenantId = await resolveOrderTenantId(orderId);

  if (orderTenantId === null) {
    return NextResponse.json({ error: "ไม่พบออเดอร์นี้" }, { status: 404 });
  }

  try {
    await assertTenantAccessible(orderTenantId);
  } catch (scopeError) {
    if (scopeError instanceof TenantScopeError) {
      return NextResponse.json(
        { error: scopeError.message },
        { status: scopeError.status },
      );
    }

    throw scopeError;
  }

  let body: { note?: unknown };

  try {
    body = (await request.json()) as { note?: unknown };
  } catch {
    return NextResponse.json(
      { error: "Request body must be valid JSON" },
      { status: 400 },
    );
  }

  const note =
    typeof body.note === "string" && body.note.trim().length > 0
      ? body.note.trim()
      : null;

  const order = await updateOrderNote(orderTenantId, orderId, note);

  return NextResponse.json({ order });
}
