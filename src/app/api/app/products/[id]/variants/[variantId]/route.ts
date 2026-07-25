import { NextRequest, NextResponse } from "next/server";

import {
  deleteProductVariant,
  parseProductVariantInput,
  updateProductVariant,
} from "@/lib/owner-products";
import {
  resolveAuthorizedTenantId,
  TenantScopeError,
} from "@/lib/owner-scope";

type PageProps = {
  params: Promise<{
    id: string;
    variantId: string;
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

async function resolveTenantId(
  requestedTenantId: number | null,
): Promise<
  { ok: true; tenantId: number } | { ok: false; response: NextResponse }
> {
  try {
    const resolved = await resolveAuthorizedTenantId(requestedTenantId);
    return { ok: true, tenantId: resolved.tenantId };
  } catch (scopeError) {
    if (scopeError instanceof TenantScopeError) {
      return {
        ok: false,
        response: NextResponse.json(
          { error: scopeError.message },
          { status: scopeError.status },
        ),
      };
    }
    throw scopeError;
  }
}

export async function PATCH(
  request: NextRequest,
  { params }: PageProps,
) {
  const { id, variantId: rawVariantId } = await params;
  const productId = parsePositiveInteger(id);
  const variantId = parsePositiveInteger(rawVariantId);

  if (productId === null || variantId === null) {
    return NextResponse.json(
      {
        error: "Validation error",
        message: "Product id and variant id must be positive integers",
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

  const scope = await resolveTenantId(requestedTenantId);

  if (!scope.ok) {
    return scope.response;
  }

  const parsed = parseProductVariantInput(body);

  if (typeof parsed === "string") {
    return NextResponse.json(
      { error: "Validation error", message: parsed },
      { status: 400 },
    );
  }

  const result = await updateProductVariant(
    scope.tenantId,
    productId,
    variantId,
    parsed,
  );

  if (!result.ok) {
    if (result.error === "not_found") {
      return NextResponse.json(
        { error: "Variant not found" },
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

  return NextResponse.json({ ok: true, variant: result.variant });
}

export async function DELETE(
  request: NextRequest,
  { params }: PageProps,
) {
  const { id, variantId: rawVariantId } = await params;
  const productId = parsePositiveInteger(id);
  const variantId = parsePositiveInteger(rawVariantId);

  if (productId === null || variantId === null) {
    return NextResponse.json(
      {
        error: "Validation error",
        message: "Product id and variant id must be positive integers",
      },
      { status: 400 },
    );
  }

  let body: Record<string, unknown> = {};

  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    // No body sent -- fine, tenantId falls back to the session below.
  }

  const requestedTenantId =
    typeof body.tenantId === "number" ? body.tenantId : null;

  const scope = await resolveTenantId(requestedTenantId);

  if (!scope.ok) {
    return scope.response;
  }

  const deleted = await deleteProductVariant(
    scope.tenantId,
    productId,
    variantId,
  );

  if (!deleted) {
    return NextResponse.json(
      { error: "Variant not found" },
      { status: 404 },
    );
  }

  return NextResponse.json({ ok: true });
}
