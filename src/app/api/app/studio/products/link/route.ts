import { NextRequest, NextResponse } from "next/server";

import { db } from "@/lib/db";
import { getProduct } from "@/lib/owner-products";
import {
  resolveAuthorizedTenantId,
  TenantScopeError,
} from "@/lib/owner-scope";

export const dynamic = "force-dynamic";

type StudioProductRow = {
  id: string;
  name: string;
  description: string | null;
  reference_image_url: string | null;
  source: "marketplace" | "manual";
  source_ref_id: string | null;
  created_at: string;
};

function mapRow(row: StudioProductRow) {
  return {
    id: Number(row.id),
    name: row.name,
    description: row.description,
    referenceImageUrl: row.reference_image_url,
    source: row.source,
    sourceRefId: row.source_ref_id ? Number(row.source_ref_id) : null,
    createdAt: row.created_at,
  };
}

function parsePositiveInteger(value: unknown): number | null {
  if (typeof value === "number" && Number.isSafeInteger(value) && value > 0) {
    return value;
  }

  if (typeof value === "string" && /^\d+$/.test(value)) {
    const parsed = Number(value);
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
  }

  return null;
}

// Links a real Commerce product into studio_products (source='marketplace',
// source_ref_id=products.id) so it becomes selectable in the Studio
// wizard's picker and generation flow -- everything downstream
// (studio_assets.product_ref_id, /api/app/studio/products' existing GET)
// keeps working against studio_products unchanged. Upserts via the
// studio_products_tenant_source_ref_idx partial unique index (see that
// migration) -- picking the same real product again reuses one row and
// refreshes its cached name/description/image instead of duplicating.
export async function POST(request: NextRequest) {
  let body: { tenantId?: unknown; productId?: unknown };

  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid request body" },
      { status: 400 },
    );
  }

  const requestedTenantId = parsePositiveInteger(body.tenantId);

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

  const productId = parsePositiveInteger(body.productId);

  if (!productId) {
    return NextResponse.json(
      { error: "Validation error", message: "productId is required" },
      { status: 400 },
    );
  }

  const product = await getProduct(tenantId, productId);

  if (!product || product.lifecycleStatus === "deleted") {
    return NextResponse.json(
      { error: "Not found", message: "ไม่พบสินค้านี้ในระบบ" },
      { status: 404 },
    );
  }

  const linked = await db.query<StudioProductRow>(
    `
      INSERT INTO studio_products (
        tenant_id, name, description, reference_image_url, source, source_ref_id
      )
      VALUES ($1, $2, $3, $4, 'marketplace', $5)
      ON CONFLICT (tenant_id, source_ref_id) WHERE source = 'marketplace'
      DO UPDATE SET
        name = EXCLUDED.name,
        description = EXCLUDED.description,
        reference_image_url = EXCLUDED.reference_image_url
      RETURNING id, name, description, reference_image_url, source, source_ref_id, created_at;
    `,
    [tenantId, product.name, product.description, product.images[0] ?? null, productId],
  );

  return NextResponse.json({ product: mapRow(linked.rows[0]) });
}
