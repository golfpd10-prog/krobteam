import { NextRequest, NextResponse } from "next/server";

import { syncLazadaOrders } from "@/lib/commerce-sync";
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
  credentials_ciphertext: string | null;
};

function parsePositiveInteger(value: string): number | null {
  if (!/^\d+$/.test(value)) {
    return null;
  }

  const parsed = Number(value);

  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

// On-demand counterpart to /api/system/commerce/sync-lazada-orders (the
// every-15-min cron sweep) -- lets the Owner trigger one shop's sync
// immediately from the "การเชื่อมต่อ" tab's "Sync now" button instead of
// waiting for the next cron tick. Calls the exact same syncLazadaOrders()
// (commerce-sync.ts) the cron uses, including its per-shop advisory lock
// (withShopSyncLock) -- if the cron happens to be mid-run for this shop
// right now, this call gets skippedLocked back rather than racing it.
export async function POST(_request: NextRequest, context: RouteContext) {
  const { id } = await context.params;
  const shopId = parsePositiveInteger(id);

  if (shopId === null) {
    return NextResponse.json({ error: "Invalid ID" }, { status: 400 });
  }

  const shopResult = await db.query<ConnectedShopRow>(
    `SELECT id, tenant_id, platform, credentials_ciphertext FROM connected_shops WHERE id = $1;`,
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

  if (shop.platform !== "lazada") {
    return NextResponse.json(
      { error: "รองรับเฉพาะร้าน Lazada เท่านั้นในตอนนี้" },
      { status: 400 },
    );
  }

  if (!shop.credentials_ciphertext) {
    return NextResponse.json(
      { error: "ร้านนี้ยังไม่ได้เชื่อมต่อบัญชี Lazada กรุณาเชื่อมต่อก่อนซิงค์" },
      { status: 400 },
    );
  }

  try {
    const outcome = await syncLazadaOrders(shopId);

    if ("skippedLocked" in outcome) {
      return NextResponse.json(
        {
          skipped: true,
          message: "กำลังซิงค์ร้านนี้อยู่แล้ว กรุณาลองใหม่อีกครั้งในอีกสักครู่",
        },
        { status: 409 },
      );
    }

    return NextResponse.json({
      message:
        outcome.errors.length === 0
          ? `ซิงค์สำเร็จ: อัปเดต ${outcome.created + outcome.updated} ออเดอร์`
          : `ซิงค์เสร็จบางส่วน: สำเร็จ ${outcome.created + outcome.updated} ออเดอร์, ไม่สำเร็จ ${outcome.errors.length} ออเดอร์`,
      ordersFetched: outcome.ordersFetched,
      created: outcome.created,
      updated: outcome.updated,
      errorCount: outcome.errors.length,
    });
  } catch (error) {
    // syncLazadaOrders itself already persisted last_sync_status/
    // last_sync_error before rethrowing (see commerce-sync.ts) -- this
    // response is just the immediate feedback for whoever clicked the
    // button, router.refresh() on the client picks up the persisted state.
    const message = error instanceof Error ? error.message : "ซิงค์ไม่สำเร็จ";

    return NextResponse.json({ error: message }, { status: 502 });
  }
}
