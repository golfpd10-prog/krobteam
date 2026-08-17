import { NextRequest, NextResponse } from "next/server";

import { listProducts } from "@/lib/owner-products";
import {
  resolveAuthorizedTenantId,
  TenantScopeError,
} from "@/lib/owner-scope";

export const dynamic = "force-dynamic";

function parsePositiveInteger(value: string | null): number | null {
  if (value === null) {
    return null;
  }

  if (!/^\d+$/.test(value)) {
    return null;
  }

  const parsed = Number(value);

  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

// Real Commerce catalog products, reshaped for the Studio wizard's catalog
// picker (Step 2, "เลือกจากสินค้าในระบบ") -- separate from
// GET /api/app/studio/products, which lists studio_products (the
// Studio-only manual/linked entries), never the real products table. See
// this feature's own investigation, 2026-08-17: that gap was the actual
// root cause of "can't select a product from our own catalog" -- the
// wizard never had a way to read from `products` at all.
export async function GET(request: NextRequest) {
  const requestedTenantId = parsePositiveInteger(
    request.nextUrl.searchParams.get("tenantId"),
  );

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

  const products = await listProducts(tenantId);

  return NextResponse.json({
    products: products
      // A soft-deleted product isn't something a seller would want to
      // generate new marketing content around.
      .filter((product) => product.lifecycleStatus !== "deleted")
      .map((product) => ({
        id: product.id,
        sku: product.sku,
        name: product.name,
        description: product.description,
        referenceImageUrl: product.images[0] ?? null,
      })),
  });
}
