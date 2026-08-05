import { NextRequest, NextResponse } from "next/server";

import { db } from "@/lib/db";
import { setAllProductListingsStatus } from "@/lib/marketplace";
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

type ToggleBody = {
  active?: unknown;
};

// Backs MarketplaceProductsTab's on/off toggle -- flips every existing
// listing of this product to 'active' or 'disabled' at once (see
// setAllProductListingsStatus's comment on why this is all-or-nothing
// rather than per-shop, matching the mockup's single switch per row).
export async function PATCH(request: NextRequest, context: RouteContext) {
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

  let body: ToggleBody;

  try {
    body = (await request.json()) as ToggleBody;
  } catch {
    return NextResponse.json(
      { error: "Request body must be valid JSON" },
      { status: 400 },
    );
  }

  if (typeof body.active !== "boolean") {
    return NextResponse.json(
      { error: "active ต้องเป็น boolean" },
      { status: 400 },
    );
  }

  await setAllProductListingsStatus(
    productTenantId,
    productId,
    body.active ? "active" : "disabled",
  );

  return NextResponse.json({ ok: true });
}
