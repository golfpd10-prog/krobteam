import { NextRequest, NextResponse } from "next/server";

import { db } from "@/lib/db";
import { getOrder, updateOrderStatus } from "@/lib/marketplace";
import { isOrderStatus } from "@/lib/marketplace-types";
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

export async function GET(_request: NextRequest, context: RouteContext) {
  const { id } = await context.params;
  const orderId = parsePositiveInteger(id);

  if (orderId === null) {
    return NextResponse.json({ error: "Invalid ID" }, { status: 400 });
  }

  const orderTenantId = await resolveOrderTenantId(orderId);

  if (orderTenantId === null) {
    return NextResponse.json(
      { error: "ไม่พบออเดอร์นี้" },
      { status: 404 },
    );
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

  const order = await getOrder(orderTenantId, orderId);

  return NextResponse.json({ order });
}

type UpdateOrderBody = {
  status?: unknown;
  courier?: unknown;
  trackingNumber?: unknown;
};

export async function PATCH(request: NextRequest, context: RouteContext) {
  const { id } = await context.params;
  const orderId = parsePositiveInteger(id);

  if (orderId === null) {
    return NextResponse.json({ error: "Invalid ID" }, { status: 400 });
  }

  const orderTenantId = await resolveOrderTenantId(orderId);

  if (orderTenantId === null) {
    return NextResponse.json(
      { error: "ไม่พบออเดอร์นี้" },
      { status: 404 },
    );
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

  let body: UpdateOrderBody;

  try {
    body = (await request.json()) as UpdateOrderBody;
  } catch {
    return NextResponse.json(
      { error: "Request body must be valid JSON" },
      { status: 400 },
    );
  }

  if (!isOrderStatus(body.status)) {
    return NextResponse.json(
      { error: "status ไม่ถูกต้อง" },
      { status: 400 },
    );
  }

  const order = await updateOrderStatus(orderTenantId, orderId, {
    status: body.status,
    courier: typeof body.courier === "string" ? body.courier : null,
    trackingNumber:
      typeof body.trackingNumber === "string" ? body.trackingNumber : null,
  });

  return NextResponse.json({ order });
}
