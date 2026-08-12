import { NextRequest, NextResponse } from "next/server";

import {
  createOrder,
  DuplicateOrderError,
  getOrCreateManualShop,
  listOrders,
} from "@/lib/commerce";
import { isOrderStatus } from "@/lib/commerce-types";
import {
  resolveAuthorizedTenantId,
  TenantScopeError,
} from "@/lib/owner-scope";

export const dynamic = "force-dynamic";

function parsePositiveInteger(value: string | null): number | null {
  if (value === null) {
    return null;
  }

  const trimmed = value.trim();

  if (!/^\d+$/.test(trimmed)) {
    return null;
  }

  const parsed = Number(trimmed);

  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

export async function GET(request: NextRequest) {
  const tenantIdParam = request.nextUrl.searchParams.get("tenantId");
  const statusParam = request.nextUrl.searchParams.get("status");
  const shopIdParam = parsePositiveInteger(
    request.nextUrl.searchParams.get("shopId"),
  );

  let tenantId: number;

  try {
    const resolved = await resolveAuthorizedTenantId(
      tenantIdParam === null ? null : parsePositiveInteger(tenantIdParam),
    );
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

  const orders = await listOrders(tenantId, {
    status: isOrderStatus(statusParam) ? statusParam : undefined,
    shopId: shopIdParam ?? undefined,
  });

  return NextResponse.json({ orders });
}

type OrderItemBody = {
  name?: unknown;
  variantLabel?: unknown;
  quantity?: unknown;
  unitPrice?: unknown;
};

type CreateOrderBody = {
  tenantId?: unknown;
  shopId?: unknown;
  externalOrderId?: unknown;
  items?: OrderItemBody[];
  totalAmount?: unknown;
  status?: unknown;
  courier?: unknown;
  trackingNumber?: unknown;
  customerId?: unknown;
  customer?: {
    name?: unknown;
    externalCustomerId?: unknown;
    phone?: unknown;
    address?: unknown;
  };
};

export async function POST(request: NextRequest) {
  let body: CreateOrderBody;

  try {
    body = (await request.json()) as CreateOrderBody;
  } catch {
    return NextResponse.json(
      { error: "Request body must be valid JSON" },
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

  // The manual-order CTA (Round 6, reaffirms Round 5 P1-3) never asks the
  // Owner for a shopId -- getOrCreateManualShop resolves the tenant's one
  // "manual" shop row on demand so the form doesn't have to expose
  // shop/platform concepts at all. Any other caller (a real
  // shopee/lazada sync, once that exists) still passes shopId explicitly.
  const shopId =
    typeof body.shopId === "number"
      ? body.shopId
      : (await getOrCreateManualShop(tenantId)).id;

  if (!isOrderStatus(body.status)) {
    return NextResponse.json(
      { error: "status ไม่ถูกต้อง" },
      { status: 400 },
    );
  }

  if (!Array.isArray(body.items) || body.items.length === 0) {
    return NextResponse.json(
      { error: "กรุณาระบุรายการสินค้าอย่างน้อย 1 รายการ" },
      { status: 400 },
    );
  }

  const items = body.items.map((item) => ({
    name: typeof item.name === "string" ? item.name : "",
    variantLabel:
      typeof item.variantLabel === "string" ? item.variantLabel : null,
    quantity: typeof item.quantity === "number" ? item.quantity : 0,
    unitPrice: typeof item.unitPrice === "number" ? item.unitPrice : 0,
    // Manual entry has no SKU capture (out of scope, 2026-08-13) -- always
    // null, which the read-time image fallback (fillMissingItemImages,
    // commerce.ts) already treats as "skip lookup for this item".
    sku: null,
    imageUrl: null,
  }));

  if (items.some((item) => !item.name || item.quantity <= 0)) {
    return NextResponse.json(
      { error: "รายการสินค้าไม่ถูกต้อง (ต้องมีชื่อและจำนวน > 0)" },
      { status: 400 },
    );
  }

  const totalAmount =
    typeof body.totalAmount === "number"
      ? body.totalAmount
      : items.reduce(
          (sum, item) => sum + item.unitPrice * item.quantity,
          0,
        );

  const customerId =
    typeof body.customerId === "number" ? body.customerId : undefined;

  const customer =
    customerId === undefined && body.customer
      ? {
          name:
            typeof body.customer.name === "string"
              ? body.customer.name
              : "ลูกค้าไม่ระบุชื่อ",
          externalCustomerId:
            typeof body.customer.externalCustomerId === "string"
              ? body.customer.externalCustomerId
              : null,
          phone:
            typeof body.customer.phone === "string"
              ? body.customer.phone
              : null,
          address:
            typeof body.customer.address === "string"
              ? body.customer.address
              : null,
        }
      : undefined;

  try {
    const order = await createOrder(tenantId, {
      shopId,
      externalOrderId:
        typeof body.externalOrderId === "string"
          ? body.externalOrderId
          : null,
      items,
      totalAmount,
      status: body.status,
      courier: typeof body.courier === "string" ? body.courier : null,
      trackingNumber:
        typeof body.trackingNumber === "string" ? body.trackingNumber : null,
      customerId,
      customer,
    });

    return NextResponse.json({ order }, { status: 201 });
  } catch (error) {
    if (error instanceof DuplicateOrderError) {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }

    throw error;
  }
}
