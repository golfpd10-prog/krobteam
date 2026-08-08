import { NextRequest, NextResponse } from "next/server";

import { db } from "@/lib/db";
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

  const result = await db.query<StudioProductRow>(
    `
      SELECT id, name, description, reference_image_url, source,
             source_ref_id, created_at
      FROM studio_products
      WHERE tenant_id = $1
      ORDER BY created_at DESC;
    `,
    [tenantId],
  );

  return NextResponse.json({
    products: result.rows.map(mapRow),
  });
}

export async function POST(request: NextRequest) {
  let body: {
    tenantId?: unknown;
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

  const requestedTenantId = parsePositiveInteger(
    typeof body.tenantId === "number"
      ? String(body.tenantId)
      : typeof body.tenantId === "string"
        ? body.tenantId
        : null,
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

  const name = typeof body.name === "string" ? body.name.trim() : "";

  if (!name) {
    return NextResponse.json(
      { error: "Validation error", message: "name is required" },
      { status: 400 },
    );
  }

  const description =
    typeof body.description === "string" && body.description.trim()
      ? body.description.trim()
      : null;

  const referenceImageUrl =
    typeof body.referenceImageUrl === "string" &&
    body.referenceImageUrl.trim()
      ? body.referenceImageUrl.trim()
      : null;

  // Manual-only from this form -- linking an existing Commerce product
  // (source = 'marketplace', source_ref_id = products.id -- DB value kept
  // as-is, not renamed, see commerce-types.ts) is not wired up yet, see
  // studio_products' COMMENT ON TABLE in the migration.
  const inserted = await db.query<StudioProductRow>(
    `
      INSERT INTO studio_products (
        tenant_id, name, description, reference_image_url, source, source_ref_id
      )
      VALUES ($1, $2, $3, $4, 'manual', NULL)
      RETURNING id, name, description, reference_image_url, source, source_ref_id, created_at;
    `,
    [tenantId, name, description, referenceImageUrl],
  );

  return NextResponse.json(
    { product: mapRow(inserted.rows[0]) },
    { status: 201 },
  );
}
