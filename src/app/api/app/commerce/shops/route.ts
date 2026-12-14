import { NextRequest, NextResponse } from "next/server";

import {
  createConnectedShop,
  listConnectedShops,
} from "@/lib/commerce";
import {
  resolveAuthorizedTenantId,
  TenantScopeError,
} from "@/lib/owner-scope";

export const dynamic = "force-dynamic";

const VALID_PLATFORMS = new Set(["shopee", "lazada", "tiktok_shop", "manual"]);

function parsePositiveInteger(value: string | null): number | null {
  if (value === null) {
    return null;
  }

  const trimmed = value.trim();

  if (!/^\d+$/.test(trimmed)) {
    return null;
  }

  const parsed = Number(trimmed);

  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

export async function GET(request: NextRequest) {
  const tenantIdParam = request.nextUrl.searchParams.get("tenantId");

  let tenantId: number;

  try {
    const resolved = await resolveAuthorizedTenantId(
      tenantIdParam === null ? null : parsePositiveInteger(tenantIdParam),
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

  const shops = await listConnectedShops(tenantId);

  return NextResponse.json({ shops });
}

type CreateShopBody = {
  tenantId?: unknown;
  platform?: unknown;
  shopName?: unknown;
  credentials?: unknown;
};

export async function POST(request: NextRequest) {
  let body: CreateShopBody;

  try {
    body = (await request.json()) as CreateShopBody;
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

  const platform =
    typeof body.platform === "string" ? body.platform : "";
  const shopName =
    typeof body.shopName === "string" ? body.shopName.trim() : "";
  const credentials =
    typeof body.credentials === "string" && body.credentials.trim()
      ? body.credentials.trim()
      : undefined;

  if (!VALID_PLATFORMS.has(platform)) {
    return NextResponse.json(
      { error: "platform ต้องเป็น shopee, lazada, tiktok_shop, หรือ manual" },
      { status: 400 },
    );
  }

  if (!shopName) {
    return NextResponse.json(
      { error: "กรุณาระบุชื่อร้าน" },
      { status: 400 },
    );
  }

  const shop = await createConnectedShop(tenantId, {
    platform: platform as "shopee" | "lazada" | "tiktok_shop" | "manual",
    shopName,
    credentials,
  });

  return NextResponse.json({ shop }, { status: 201 });
}
