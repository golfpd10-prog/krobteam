import { NextRequest, NextResponse } from "next/server";

import { db } from "@/lib/db";
import {
  assertTenantAccessible,
  TenantScopeError,
} from "@/lib/owner-scope";

export const dynamic = "force-dynamic";

type StudioProductRow = {
  id: string;
  tenant_id: string;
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

async function loadProduct(id: number): Promise<StudioProductRow | null> {
  const result = await db.query<StudioProductRow>(
    `
      SELECT id, tenant_id, name, description, reference_image_url,
             source, source_ref_id, created_at
      FROM studio_products
      WHERE id = $1
      LIMIT 1;
    `,
    [id],
  );

  return result.rows[0] ?? null;
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: idParam } = await params;
  const id = Number(idParam);

  if (!Number.isSafeInteger(id) || id <= 0) {
    return NextResponse.json(
      { error: "Invalid product id" },
      { status: 400 },
    );
  }

  const product = await loadProduct(id);

  if (!product) {
    return NextResponse.json(
      { error: "Product not found" },
      { status: 404 },
    );
  }

  try {
    await assertTenantAccessible(Number(product.tenant_id));
  } catch (scopeError) {
    if (scopeError instanceof TenantScopeError) {
      return NextResponse.json(
        { error: scopeError.message },
        { status: scopeError.status },
      );
    }
    throw scopeError;
  }

  let body: {
    name?: unknown;
    description?: unknown;
    referenceImageUrl?: unknown;
  };

  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid request body" },
      { status: 400 },
    );
  }

  const name =
    typeof body.name === "string" && body.name.trim()
      ? body.name.trim()
      : product.name;

  const description =
    body.description === undefined
      ? product.description
      : typeof body.description === "string" && body.description.trim()
        ? body.description.trim()
        : null;

  const referenceImageUrl =
    body.referenceImageUrl === undefined
      ? product.reference_image_url
      : typeof body.referenceImageUrl === "string" &&
          body.referenceImageUrl.trim()
        ? body.referenceImageUrl.trim()
        : null;

  const updated = await db.query<StudioProductRow>(
    `
      UPDATE studio_products
      SET name = $2, description = $3, reference_image_url = $4
      WHERE id = $1
      RETURNING id, tenant_id, name, description, reference_image_url, source, source_ref_id, created_at;
    `,
    [id, name, description, referenceImageUrl],
  );

  return NextResponse.json({ product: mapRow(updated.rows[0]) });
}

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: idParam } = await params;
  const id = Number(idParam);

  if (!Number.isSafeInteger(id) || id <= 0) {
    return NextResponse.json(
      { error: "Invalid product id" },
      { status: 400 },
    );
  }

  const product = await loadProduct(id);

  if (!product) {
    return NextResponse.json(
      { error: "Product not found" },
      { status: 404 },
    );
  }

  try {
    await assertTenantAccessible(Number(product.tenant_id));
  } catch (scopeError) {
    if (scopeError instanceof TenantScopeError) {
      return NextResponse.json(
        { error: scopeError.message },
        { status: scopeError.status },
      );
    }
    throw scopeError;
  }

  await db.query(`DELETE FROM studio_products WHERE id = $1;`, [id]);

  return NextResponse.json({ ok: true });
}
