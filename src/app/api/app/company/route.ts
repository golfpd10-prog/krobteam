import { NextRequest, NextResponse } from "next/server";

import { isCompanyLogoKey } from "@/lib/company-logo";
import {
  resolveAuthorizedTenantId,
  TenantScopeError,
} from "@/lib/owner-scope";
import { saveCompanyInfo } from "@/lib/owner-tenant";

const MAX_SHORT_FIELD_LENGTH = 200;
const MAX_ADDRESS_LENGTH = 500;

type SaveCompanyRequestBody = {
  tenantId?: unknown;
  tenantName?: unknown;
  contactPhone?: unknown;
  contactEmail?: unknown;
  taxId?: unknown;
  address?: unknown;
  logoKey?: unknown;
};

function parseOptionalShortField(
  value: unknown,
  maxLength: number,
): string | null | "invalid" {
  if (value === null || value === undefined) {
    return null;
  }

  if (typeof value !== "string") {
    return "invalid";
  }

  const trimmed = value.trim();

  if (trimmed.length > maxLength) {
    return "invalid";
  }

  return trimmed.length > 0 ? trimmed : null;
}

export async function POST(request: NextRequest) {
  let body: SaveCompanyRequestBody;

  try {
    body = (await request.json()) as SaveCompanyRequestBody;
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

  if (
    typeof body.tenantName !== "string" ||
    body.tenantName.trim().length === 0
  ) {
    return NextResponse.json(
      {
        error: "Validation error",
        message: "ชื่อบริษัท / ชื่อร้าน ห้ามว่าง",
      },
      { status: 400 },
    );
  }

  const tenantName = body.tenantName.trim().slice(
    0,
    MAX_SHORT_FIELD_LENGTH,
  );

  const contactPhone = parseOptionalShortField(
    body.contactPhone,
    MAX_SHORT_FIELD_LENGTH,
  );
  const contactEmail = parseOptionalShortField(
    body.contactEmail,
    MAX_SHORT_FIELD_LENGTH,
  );
  const taxId = parseOptionalShortField(
    body.taxId,
    MAX_SHORT_FIELD_LENGTH,
  );
  const address = parseOptionalShortField(
    body.address,
    MAX_ADDRESS_LENGTH,
  );

  if (
    contactPhone === "invalid" ||
    contactEmail === "invalid" ||
    taxId === "invalid" ||
    address === "invalid"
  ) {
    return NextResponse.json(
      {
        error: "Validation error",
        message: "ข้อมูลบางช่องยาวเกินไปหรือรูปแบบไม่ถูกต้อง",
      },
      { status: 400 },
    );
  }

  if (!isCompanyLogoKey(body.logoKey)) {
    return NextResponse.json(
      { error: "Validation error", message: "โลโก้ไม่ถูกต้อง" },
      { status: 400 },
    );
  }

  await saveCompanyInfo(tenantId, {
    tenantName,
    contactPhone,
    contactEmail,
    taxId,
    address,
    logoKey: body.logoKey,
  });

  return NextResponse.json({ ok: true });
}
