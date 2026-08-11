import { NextRequest, NextResponse } from "next/server";

import { updateShopDisplayName } from "@/lib/commerce";
import { db } from "@/lib/db";
import {
  assertTenantAccessible,
  TenantScopeError,
} from "@/lib/owner-scope";

export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ id: string }>;
};

type ConnectedShopRow = {
  id: string;
  tenant_id: string;
  platform: string;
};

function parsePositiveInteger(value: string): number | null {
  if (!/^\d+$/.test(value)) {
    return null;
  }

  const parsed = Number(value);

  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

export async function DELETE(
  _request: NextRequest,
  context: RouteContext,
) {
  const { id } = await context.params;
  const shopId = parsePositiveInteger(id);

  if (shopId === null) {
    return NextResponse.json({ error: "Invalid ID" }, { status: 400 });
  }

  const shopResult = await db.query<ConnectedShopRow>(
    `SELECT id, tenant_id, platform FROM connected_shops WHERE id = $1;`,
    [shopId],
  );

  const shop = shopResult.rows[0];

  if (!shop) {
    return NextResponse.json(
      { error: "ไม่พบร้านที่เชื่อมต่อ" },
      { status: 404 },
    );
  }

  // 'manual' is the tenant's always-on catch-all shop for hand-entered
  // orders (see getOrCreateManualShop in commerce.ts) -- deleting it would
  // orphan every manual order on the next attempt to create one, not
  // disconnect an integration. Only OAuth/API-connected platforms are
  // disconnectable through this route.
  if (shop.platform === "manual") {
    return NextResponse.json(
      { error: "ไม่สามารถยกเลิกร้านนี้ได้" },
      { status: 400 },
    );
  }

  try {
    await assertTenantAccessible(Number(shop.tenant_id));
  } catch (scopeError) {
    if (scopeError instanceof TenantScopeError) {
      return NextResponse.json(
        { error: scopeError.message },
        { status: scopeError.status },
      );
    }

    throw scopeError;
  }

  // orders.shop_id and product_shop_listings.shop_id are both ON DELETE
  // CASCADE (20260804_create_orders.sql,
  // 20260804_create_product_shop_listings.sql) -- this also wipes every
  // order and product listing ever synced from this shop. The frontend
  // confirm dialog says so explicitly before calling this, same pattern as
  // Facebook's disconnect (publishing/accounts/[id]/route.ts).
  await db.query(`DELETE FROM connected_shops WHERE id = $1;`, [shopId]);

  return NextResponse.json({ message: "ยกเลิกการเชื่อมต่อสำเร็จ" });
}

type PatchBody = {
  displayName?: unknown;
};

// Owner-set display name override (see 20260811_add_display_name_to_
// connected_shops.sql) -- applies to any connected_shops platform, though
// only Lazada's card in ConnectionsManager.tsx exposes the edit control
// today. An empty/whitespace-only string clears the override (reverts to
// shop_name), same as leaving the field blank -- not stored as an empty
// string, which would render as a blank name instead of falling back.
export async function PATCH(request: NextRequest, context: RouteContext) {
  const { id } = await context.params;
  const shopId = parsePositiveInteger(id);

  if (shopId === null) {
    return NextResponse.json({ error: "Invalid ID" }, { status: 400 });
  }

  const shopResult = await db.query<ConnectedShopRow>(
    `SELECT id, tenant_id, platform FROM connected_shops WHERE id = $1;`,
    [shopId],
  );

  const shop = shopResult.rows[0];

  if (!shop) {
    return NextResponse.json(
      { error: "ไม่พบร้านที่เชื่อมต่อ" },
      { status: 404 },
    );
  }

  try {
    await assertTenantAccessible(Number(shop.tenant_id));
  } catch (scopeError) {
    if (scopeError instanceof TenantScopeError) {
      return NextResponse.json(
        { error: scopeError.message },
        { status: scopeError.status },
      );
    }

    throw scopeError;
  }

  let body: PatchBody;

  try {
    body = (await request.json()) as PatchBody;
  } catch {
    return NextResponse.json(
      { error: "Request body must be valid JSON" },
      { status: 400 },
    );
  }

  if (
    body.displayName !== null &&
    typeof body.displayName !== "string"
  ) {
    return NextResponse.json(
      { error: "displayName ต้องเป็นข้อความหรือ null" },
      { status: 400 },
    );
  }

  const trimmed =
    typeof body.displayName === "string" ? body.displayName.trim() : null;

  const updated = await updateShopDisplayName(
    Number(shop.tenant_id),
    shopId,
    trimmed || null,
  );

  if (!updated) {
    return NextResponse.json(
      { error: "ไม่พบร้านที่เชื่อมต่อ" },
      { status: 404 },
    );
  }

  return NextResponse.json({ shop: updated });
}
