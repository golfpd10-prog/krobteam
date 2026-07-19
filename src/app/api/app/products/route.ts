import { NextRequest, NextResponse } from "next/server";

import { createProduct, parseProductInput } from "@/lib/owner-products";
import {
  resolveAuthorizedTenantId,
  TenantScopeError,
} from "@/lib/owner-scope";

export async function POST(request: NextRequest) {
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

  const result = await createProduct(tenantId, parsed);

  if (!result.ok) {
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
