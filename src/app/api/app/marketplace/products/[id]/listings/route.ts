import { NextRequest, NextResponse } from "next/server";

import { db } from "@/lib/db";
import {
  listProductShopListings,
  upsertProductShopListing,
} from "@/lib/marketplace";
import { isListingStatus } from "@/lib/marketplace-types";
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

async function resolveProductTenantId(
  productId: number,
): Promise<number | null> {
  const result = await db.query<{ tenant_id: string }>(
    `SELECT tenant_id FROM products WHERE id = $1;`,
    [productId],
  );

  const row = result.rows[0];

  return row ? Number(row.tenant_id) : null;
}

export async function GET(_request: NextRequest, context: RouteContext) {
  const { id } = await context.params;
  const productId = parsePositiveInteger(id);

  if (productId === null) {
    return NextResponse.json({ error: "Invalid ID" }, { status: 400 });
  }

  const productTenantId = await resolveProductTenantId(productId);

  if (productTenantId === null) {
    return NextResponse.json(
      { error: "ไม่พบสินค้านี้" },
      { status: 404 },
    );
  }

  try {
    await assertTenantAccessible(productTenantId);
  } catch (scopeError) {
    if (scopeError instanceof TenantScopeError) {
      return NextResponse.json(
        { error: scopeError.message },
        { status: scopeError.status },
      );
    }

    throw scopeError;
  }

  const listings = await listProductShopListings(productTenantId, productId);

  return NextResponse.json({ listings });
}

type UpsertListingBody = {
  shopId?: unknown;
  status?: unknown;
  externalListingId?: unknown;
};

export async function POST(request: NextRequest, context: RouteContext) {
  const { id } = await context.params;
  const productId = parsePositiveInteger(id);

  if (productId === null) {
    return NextResponse.json({ error: "Invalid ID" }, { status: 400 });
  }

  const productTenantId = await resolveProductTenantId(productId);

  if (productTenantId === null) {
    return NextResponse.json(
      { error: "ไม่พบสินค้านี้" },
      { status: 404 },
    );
  }

  try {
    await assertTenantAccessible(productTenantId);
  } catch (scopeError) {
    if (scopeError instanceof TenantScopeError) {
      return NextResponse.json(
        { error: scopeError.message },
        { status: scopeError.status },
      );
    }

    throw scopeError;
  }

  let body: UpsertListingBody;

  try {
    body = (await request.json()) as UpsertListingBody;
  } catch {
    return NextResponse.json(
      { error: "Request body must be valid JSON" },
      { status: 400 },
    );
  }

  const shopId = typeof body.shopId === "number" ? body.shopId : null;

  if (!shopId) {
    return NextResponse.json(
      { error: "กรุณาระบุร้านค้า (shopId)" },
      { status: 400 },
    );
  }

  if (!isListingStatus(body.status)) {
    return NextResponse.json(
      { error: "status ไม่ถูกต้อง" },
      { status: 400 },
    );
  }

  await upsertProductShopListing(productTenantId, {
    productId,
    shopId,
    status: body.status,
    externalListingId:
      typeof body.externalListingId === "string"
        ? body.externalListingId
        : null,
  });

  const listings = await listProductShopListings(productTenantId, productId);

  return NextResponse.json({ listings }, { status: 200 });
}
