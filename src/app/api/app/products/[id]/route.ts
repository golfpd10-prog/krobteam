import { NextRequest, NextResponse } from "next/server";

import { parseProductInput, updateProduct } from "@/lib/owner-products";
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

  return Number.isSafeInteger(parsed) && parsed > 0
    ? parsed
    : null;
}

export async function PATCH(
  request: NextRequest,
  { params }: PageProps,
) {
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

  const requestedTenantId =
    typeof body.tenantId === "number" ? body.tenantId : null;

  let tenantId: number;

  try {
    const resolved = await resolveAuthorizedTenantId(
      requestedTenantId,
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

  const parsed = parseProductInput(body);

  if (typeof parsed === "string") {
    return NextResponse.json(
      { error: "Validation error", message: parsed },
      { status: 400 },
    );
  }

  const result = await updateProduct(tenantId, productId, parsed);

  if (!result.ok) {
    if (result.error === "not_found") {
      // Same as elsewhere: a product belonging to another tenant is
      // indistinguishable from a nonexistent one.
      return NextResponse.json(
        { error: "Product not found" },
        { status: 404 },
      );
    }

    return NextResponse.json(
      {
        error: "Validation error",
        message: `มี SKU "${parsed.sku}" อยู่แล้ว กรุณาใช้ SKU อื่น`,
      },
      { status: 409 },
    );
  }

  return NextResponse.json({ ok: true, product: result.product });
}
