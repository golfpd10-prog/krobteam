import { NextRequest, NextResponse } from "next/server";

import {
  createProductVariant,
  listProductVariants,
  parseProductVariantInput,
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

export async function GET(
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

  const requestedTenantId = Number(
    request.nextUrl.searchParams.get("tenantId"),
  );

  const scope = await resolveTenantId(
    Number.isFinite(requestedTenantId) ? requestedTenantId : null,
  );

  if (!scope.ok) {
    return scope.response;
  }

  const variants = await listProductVariants(scope.tenantId, productId);

  return NextResponse.json({ ok: true, variants });
}

export async function POST(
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

  const result = await createProductVariant(
    scope.tenantId,
    productId,
    parsed,
  );

  if (!result.ok) {
    if (result.error === "product_not_found") {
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

  return NextResponse.json({ ok: true, variant: result.variant });
}
