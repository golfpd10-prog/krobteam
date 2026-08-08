import { NextRequest, NextResponse } from "next/server";

import {
  isProductLifecycleStatus,
  updateProductLifecycleStatus,
} from "@/lib/owner-products";
import {
  resolveAuthorizedTenantId,
  TenantScopeError,
} from "@/lib/owner-scope";

type PageProps = {
  params: Promise<{
    id: string;
  }>;
};

function parsePositiveInteger(value: string): number | null {
  const normalized = value.trim();

  if (!/^\d+$/.test(normalized)) {
    return null;
  }

  const parsed = Number(normalized);

  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

// Separate from PATCH /api/app/products/[id] (which requires a full
// ProductInput) -- changing a product's lifecycle tab (Round 6) is a
// one-field action from the list page, not a full form re-submission.
export async function PATCH(request: NextRequest, { params }: PageProps) {
  const { id } = await params;
  const productId = parsePositiveInteger(id);

  if (productId === null) {
    return NextResponse.json(
      {
        error: "Validation error",
        message: "Product id must be a positive integer",
      },
      { status: 400 },
    );
  }

  let body: Record<string, unknown>;

  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { error: "Validation error", message: "Invalid JSON body" },
      { status: 400 },
    );
  }

  if (!isProductLifecycleStatus(body.lifecycleStatus)) {
    return NextResponse.json(
      { error: "Validation error", message: "Invalid lifecycleStatus" },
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

  const product = await updateProductLifecycleStatus(
    tenantId,
    productId,
    body.lifecycleStatus,
  );

  if (!product) {
    return NextResponse.json(
      { error: "Product not found" },
      { status: 404 },
    );
  }

  return NextResponse.json({ ok: true, product });
}
