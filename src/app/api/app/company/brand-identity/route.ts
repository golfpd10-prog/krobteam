import { NextRequest, NextResponse } from "next/server";

import {
  isBrandTone,
  MAX_BRAND_KEYWORDS,
  MAX_KEYWORD_LENGTH,
  MAX_TARGET_AUDIENCE_LENGTH,
  type BrandIdentity,
} from "@/lib/brand-identity-types";
import { saveBrandIdentity } from "@/lib/owner-tenant";
import {
  resolveAuthorizedTenantId,
  TenantScopeError,
} from "@/lib/owner-scope";

export const dynamic = "force-dynamic";

type SaveBrandIdentityBody = {
  tenantId?: unknown;
  toneOfVoice?: unknown;
  targetAudience?: unknown;
  brandKeywords?: unknown;
};

// Auto-save, one field per call -- BrandIdentityTab.tsx has no manual save
// button (per Owner's exact P1-5 spec), so this PATCH fires per field
// change rather than one big form submit.
export async function PATCH(request: NextRequest) {
  let body: SaveBrandIdentityBody;

  try {
    body = (await request.json()) as SaveBrandIdentityBody;
  } catch {
    return NextResponse.json(
      { error: "Request body must be valid JSON" },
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

  const update: Partial<BrandIdentity> = {};

  if ("toneOfVoice" in body) {
    if (body.toneOfVoice !== null && !isBrandTone(body.toneOfVoice)) {
      return NextResponse.json(
        { error: "toneOfVoice ไม่ถูกต้อง" },
        { status: 400 },
      );
    }

    update.toneOfVoice = body.toneOfVoice;
  }

  if ("targetAudience" in body) {
    if (
      body.targetAudience !== null &&
      typeof body.targetAudience !== "string"
    ) {
      return NextResponse.json(
        { error: "targetAudience ไม่ถูกต้อง" },
        { status: 400 },
      );
    }

    const trimmed =
      typeof body.targetAudience === "string"
        ? body.targetAudience.trim()
        : null;

    if (trimmed && trimmed.length > MAX_TARGET_AUDIENCE_LENGTH) {
      return NextResponse.json(
        {
          error: `targetAudience ต้องไม่เกิน ${MAX_TARGET_AUDIENCE_LENGTH} ตัวอักษร`,
        },
        { status: 400 },
      );
    }

    update.targetAudience = trimmed || null;
  }

  if ("brandKeywords" in body) {
    if (
      !Array.isArray(body.brandKeywords) ||
      body.brandKeywords.some((keyword) => typeof keyword !== "string")
    ) {
      return NextResponse.json(
        { error: "brandKeywords ไม่ถูกต้อง" },
        { status: 400 },
      );
    }

    const keywords = (body.brandKeywords as string[])
      .map((keyword) => keyword.trim())
      .filter((keyword) => keyword.length > 0 && keyword.length <= MAX_KEYWORD_LENGTH)
      .slice(0, MAX_BRAND_KEYWORDS);

    update.brandKeywords = keywords;
  }

  await saveBrandIdentity(tenantId, update);

  return NextResponse.json({ ok: true });
}
