// Real Lazada Open API sync. Shopee's counterpart (syncShopeeOrders)
// stays a stub below -- no Shopee Open API access exists yet (see the
// class comment), only Lazada has real credentials as of 2026-08-12.
//
// Design confirmed against shop id=9's real Lazada TH account
// (2026-08-12, 273 real orders / 30 days) rather than guessed -- see
// lazada-open-platform.ts's LazadaOrderRow/LazadaOrderItemRow comments
// for the specific field-shape gotchas that live dry-run surfaced
// (statuses is an array, quantity is never a field, courier/tracking are
// item-level not order-level).

import {
  createOrder,
  DuplicateOrderError,
  getLazadaShopSyncContext,
  getOrderByExternalId,
  listLazadaShopIdsWithCredentials,
  updateOrderStatus,
  updateShopCredentials,
  updateShopLastSyncedAt,
  updateShopSyncStatus,
  type CreateOrderInput,
} from "@/lib/commerce";
import type { OrderItem, OrderStatus } from "@/lib/commerce-types";
import { db } from "@/lib/db";
import {
  extractLazadaCountry,
  fetchLazadaOrderItems,
  fetchLazadaOrders,
  isLazadaReauthRequiredError,
  LazadaApiError,
  refreshAccessToken,
  type LazadaOrderItemRow,
  type LazadaOrderRow,
  type LazadaTokenResponse,
} from "@/lib/lazada-open-platform";

export class CommerceSyncNotImplementedError extends Error {
  constructor(platform: "shopee") {
    super(`${platform} sync not implemented -- waiting for API credentials`);
    this.name = "CommerceSyncNotImplementedError";
  }
}

export async function syncShopeeOrders(shopId: number): Promise<never> {
  void shopId;
  throw new CommerceSyncNotImplementedError("shopee");
}

const ORDERS_PAGE_SIZE = 100;
const ITEMS_BATCH_SIZE = 50;
// Conservative spacing between Lazada API calls -- 10 QPS/seller is the
// figure found during research (2026-08-12), but it's from third-party
// sources, not Lazada's own docs (those loaded as an unreadable JS SPA),
// so this stays deliberately well under that rather than trusting it
// exactly.
const REQUEST_DELAY_MS = 200;
const BACKFILL_WINDOW_DAYS = 30;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Confirmed against real data (2026-08-12): "confirmed" is Lazada's
// single most common status (109/273 orders in the 30-day sample) and
// appears in NONE of the third-party doc mirrors consulted while
// researching this -- a reminder that this table is empirically checked,
// not copied from docs. Values never observed in the sample
// (unpaid/ready_to_ship/topack/toship/shipping/packed/failed/lost/...)
// are kept from Lazada's documented status list for defensiveness, not
// because they were seen for real.
const LAZADA_STATUS_MAP: Record<string, OrderStatus> = {
  unpaid: "unpaid",
  pending: "to_print",
  confirmed: "to_print",
  ready_to_ship: "to_print",
  topack: "to_print",
  packed: "to_print",
  toship: "awaiting_pickup",
  shipped: "in_transit",
  shipping: "in_transit",
  delivered: "delivered",
  canceled: "cancelled",
  returned: "returned",
  shipped_back: "returned",
  shipped_back_success: "returned",
  shipped_back_failed: "returned",
  failed: "failed",
  failed_delivery: "failed",
  lost: "failed",
  lost_by_3pl: "failed",
  damaged_by_3pl: "failed",
  package_scrapped: "failed",
};

// unmappedStatus is non-null whenever the fallback ("to_print") was used
// -- the caller records it into LazadaSyncSummary.warnings so an
// unrecognized status is visible directly in the sync's JSON response,
// not just a server console.warn someone has to go looking for.
function mapLazadaOrderStatus(
  statuses: string[] | undefined,
  orderId: number,
): { status: OrderStatus; unmappedStatus: string | null } {
  const primary = statuses?.[0];

  // Never observed in the 273-order sample (every order had exactly 1
  // entry) -- logged, not handled specially, so a real split-shipment
  // order (mixed per-item statuses) shows up here first if/when one ever
  // occurs, instead of silently always taking statuses[0].
  if (statuses && statuses.length > 1) {
    console.warn(
      `syncLazadaOrders: order ${orderId} has multiple statuses [${statuses.join(", ")}], using the first ("${primary}") -- possible split shipment, not handled specially`,
    );
  }

  const mapped = primary ? LAZADA_STATUS_MAP[primary] : undefined;

  if (mapped) {
    return { status: mapped, unmappedStatus: null };
  }

  console.warn(
    `syncLazadaOrders: order ${orderId} has unmapped Lazada status "${primary}", defaulting to to_print`,
  );

  return { status: "to_print", unmappedStatus: primary ?? "(missing)" };
}

// Confirmed against a real 2-unit line item (shop id=9, 2026-08-12):
// Lazada represents quantity as N duplicate rows (same
// shop_sku/variation/item_price/name, different order_item_id), never as
// a quantity field. Grouping on (shop_sku, variation) is what turns that
// back into a single OrderItem with quantity=N -- also confirmed against
// a genuine 2-distinct-product order in the same sample.
function buildOrderItems(rows: LazadaOrderItemRow[]): OrderItem[] {
  const groups = new Map<string, OrderItem>();

  for (const row of rows) {
    const key = `${row.shop_sku ?? row.sku ?? ""}::${row.variation ?? ""}`;
    const existing = groups.get(key);

    if (existing) {
      existing.quantity += 1;
      continue;
    }

    groups.set(key, {
      name: row.name ?? "",
      variantLabel: row.variation ? row.variation : null,
      quantity: 1,
      unitPrice: typeof row.item_price === "number" ? row.item_price : Number(row.item_price ?? 0),
      // row.sku (the seller's own SKU), not shop_sku (Lazada's internal
      // composite id used only for the dedup grouping key above) -- sku
      // is what fillMissingItemImages (commerce.ts) matches against this
      // app's own products.sku/product_variants.sku.
      sku: row.sku ?? null,
      imageUrl: row.product_main_image ?? null,
    });
  }

  return Array.from(groups.values());
}

// Sums *raw* item rows (before buildOrderItems' quantity-grouping), one
// paid_price per physical unit -- matches how quantity itself is derived
// (N duplicate rows, not a formula), so this is correct even if vouchers
// were ever applied unevenly across otherwise-identical unit rows.
// paid_price falls back to item_price (no discount) for the rare row
// missing it rather than dropping the order's net_amount to null
// entirely. Confirmed exact (item_price - voucher_amount, zero deviation
// across 5 real orders, 2026-08-14) -- see LazadaOrderItemRow's comment.
function sumNetAmount(rows: LazadaOrderItemRow[]): number {
  return rows.reduce((sum, row) => {
    const paidPrice =
      typeof row.paid_price === "number"
        ? row.paid_price
        : Number(row.paid_price ?? row.item_price ?? 0);

    return sum + paidPrice;
  }, 0);
}

// buyer_id is item-level, not order-level (confirmed 2026-08-12) -- the
// only stable per-customer id Lazada's Open API exposes anywhere in this
// response shape. Falls back to a generic name if Lazada ever omits both
// first/last name (not observed, but customer.name is NOT NULL on
// customers, so createOrder() needs something non-empty regardless).
function buildCustomerInput(
  order: LazadaOrderRow,
  itemRows: LazadaOrderItemRow[],
): NonNullable<CreateOrderInput["customer"]> {
  const shipping = order.address_shipping;
  const name =
    [order.customer_first_name, order.customer_last_name].filter(Boolean).join(" ").trim() ||
    "ลูกค้า Lazada";

  const addressParts = [
    shipping?.address1,
    shipping?.address2,
    shipping?.address3,
    shipping?.address4,
    shipping?.address5,
    shipping?.city,
    shipping?.post_code,
  ].filter((part): part is string => Boolean(part));

  const buyerId = itemRows.find((row) => row.buyer_id != null)?.buyer_id;

  return {
    name,
    externalCustomerId: buyerId != null ? String(buyerId) : null,
    phone: shipping?.phone ?? null,
    address: addressParts.length ? addressParts.join(" ") : null,
  };
}

export type LazadaSyncSummary = {
  shopId: number;
  mode: "test" | "full";
  ordersFetched: number;
  created: number;
  updated: number;
  errors: { externalOrderId: string; message: string }[];
  // Orders that were still created/updated normally (fallback status
  // "to_print") but carried a Lazada status this app doesn't recognize --
  // separate from errors[] since these are NOT failures, just something
  // worth a human glancing at LAZADA_STATUS_MAP over.
  warnings: { externalOrderId: string; unmappedStatus: string }[];
};

export type LazadaSyncOutcome =
  | LazadaSyncSummary
  | { shopId: number; skippedLocked: true };

/**
 * Postgres advisory lock keyed per shop, held for the whole sync pass --
 * guards against two overlapping sync runs for the SAME shop (e.g. a slow
 * run still in flight when the next 15-minute cron fires) both hitting a
 * stale access_token at the same time and calling refreshAccessToken()
 * concurrently. Lazada refresh_tokens are single-use, so a genuine race
 * there could have one caller's rotation invalidate the other's in-flight
 * token and strand the connection. Serializing per-shop makes that
 * impossible without needing any locking inside refreshAccessToken()
 * itself. hashtext() namespaces the lock key so a bare shopId int can't
 * collide with an unrelated advisory lock elsewhere in the app later.
 */
async function withShopSyncLock<T>(
  shopId: number,
  fn: () => Promise<T>,
): Promise<T | { skippedLocked: true }> {
  const lockResult = await db.query<{ locked: boolean }>(
    `SELECT pg_try_advisory_lock(hashtext('lazada_sync'), $1) AS locked;`,
    [shopId],
  );

  if (!lockResult.rows[0]?.locked) {
    return { skippedLocked: true };
  }

  try {
    return await fn();
  } finally {
    await db.query(`SELECT pg_advisory_unlock(hashtext('lazada_sync'), $1);`, [shopId]);
  }
}

async function runLazadaSync(
  shopId: number,
  options: { maxOrders?: number } | undefined,
): Promise<LazadaSyncSummary> {
  const context = await getLazadaShopSyncContext(shopId);

  if (!context || !context.credentials) {
    throw new Error(`Lazada shop ${shopId} has no stored credentials`);
  }

  const raw = JSON.parse(context.credentials) as LazadaTokenResponse;
  let accessToken = raw.access_token;
  let refreshToken = raw.refresh_token;
  const country = extractLazadaCountry(raw);

  if (!accessToken || !refreshToken) {
    throw new Error(`Lazada shop ${shopId} credentials missing access_token/refresh_token`);
  }

  const isTestMode = typeof options?.maxOrders === "number";
  const maxOrders = options?.maxOrders;
  const runStartedAt = new Date();

  const dateFilter = context.lastSyncedAt
    ? { field: "update_after" as const, value: new Date(context.lastSyncedAt).toISOString() }
    : {
        field: "created_after" as const,
        value: new Date(Date.now() - BACKFILL_WINDOW_DAYS * 24 * 60 * 60 * 1000).toISOString(),
      };

  const pageLimit = isTestMode && maxOrders !== undefined
    ? Math.min(maxOrders, ORDERS_PAGE_SIZE)
    : ORDERS_PAGE_SIZE;

  // Reactive, not preemptive: this project has no confirmed signal for
  // "access_token is about to expire" short of trying a call and seeing
  // it fail, so every call goes through this wrapper, which refreshes
  // once (never more than once per sync run) the first time it sees a
  // non-"0" code and retries.
  let hasRefreshed = false;

  async function callWithRefresh<T extends { code?: string; message?: string }>(
    attempt: () => Promise<T>,
  ): Promise<T> {
    let result = await attempt();

    if (result.code && result.code !== "0" && !hasRefreshed) {
      console.warn(
        `syncLazadaOrders: shop ${shopId} API call failed (code=${result.code}, message=${result.message}), attempting token refresh`,
      );

      const refreshed = await refreshAccessToken({ refreshToken: refreshToken as string, country });

      accessToken = refreshed.accessToken;
      refreshToken = refreshed.refreshToken;
      hasRefreshed = true;

      await updateShopCredentials(shopId, JSON.stringify(refreshed.raw));

      result = await attempt();
    }

    return result;
  }

  const allOrders: LazadaOrderRow[] = [];
  let offset = 0;
  let countTotal = Infinity;

  while (offset < countTotal) {
    const response = await callWithRefresh(() =>
      fetchLazadaOrders({
        accessToken: accessToken as string,
        country,
        limit: pageLimit,
        offset,
        dateFilter,
      }),
    );

    if (response.code && response.code !== "0") {
      throw new LazadaApiError(
        `syncLazadaOrders: /orders/get failed for shop ${shopId}: ${response.message ?? response.code}`,
        response,
      );
    }

    const pageOrders = response.data?.orders ?? [];
    countTotal = response.data?.countTotal ?? pageOrders.length;
    allOrders.push(...pageOrders);
    offset += pageLimit;

    if (isTestMode && maxOrders !== undefined && allOrders.length >= maxOrders) {
      allOrders.length = maxOrders;
      break;
    }

    if (pageOrders.length === 0) {
      break;
    }

    await sleep(REQUEST_DELAY_MS);
  }

  const itemsByOrderId = new Map<number, LazadaOrderItemRow[]>();

  for (let i = 0; i < allOrders.length; i += ITEMS_BATCH_SIZE) {
    const batch = allOrders.slice(i, i + ITEMS_BATCH_SIZE);

    const response = await callWithRefresh(() =>
      fetchLazadaOrderItems({
        accessToken: accessToken as string,
        country,
        orderIds: batch.map((order) => order.order_id),
      }),
    );

    if (response.code && response.code !== "0") {
      throw new LazadaApiError(
        `syncLazadaOrders: /orders/items/get failed for shop ${shopId}: ${response.message ?? response.code}`,
        response,
      );
    }

    for (const entry of response.data ?? []) {
      itemsByOrderId.set(entry.order_id, entry.order_items ?? []);
    }

    await sleep(REQUEST_DELAY_MS);
  }

  let created = 0;
  let updated = 0;
  const errors: { externalOrderId: string; message: string }[] = [];
  const warnings: { externalOrderId: string; unmappedStatus: string }[] = [];

  for (const order of allOrders) {
    const externalOrderId = String(order.order_id);

    try {
      const itemRows = itemsByOrderId.get(order.order_id) ?? [];
      const items = buildOrderItems(itemRows);
      // order.price is Lazada's own computed order total -- preferred
      // over summing item_price client-side (which can drift from the
      // platform's own total once vouchers/shipping discounts apply).
      // Falls back to the item sum only if price is missing/unparseable.
      const parsedPrice = order.price ? Number(order.price) : NaN;
      const totalAmount = Number.isFinite(parsedPrice)
        ? parsedPrice
        : items.reduce((sum, item) => sum + item.unitPrice * item.quantity, 0);
      const netAmount = itemRows.length > 0 ? sumNetAmount(itemRows) : null;
      const paymentMethod = order.payment_method ?? null;
      const { status, unmappedStatus } = mapLazadaOrderStatus(order.statuses, order.order_id);

      if (unmappedStatus) {
        warnings.push({ externalOrderId, unmappedStatus });
      }

      const primaryItem = itemRows[0];
      const courier = primaryItem?.shipment_provider || null;
      const trackingNumber = primaryItem?.tracking_code || null;

      const existing = await getOrderByExternalId(shopId, externalOrderId);

      if (existing) {
        await updateOrderStatus(existing.tenantId, existing.id, {
          status,
          courier,
          trackingNumber,
        });
        updated += 1;
      } else {
        await createOrder(context.tenantId, {
          shopId,
          externalOrderId,
          items,
          totalAmount,
          netAmount,
          paymentMethod,
          status,
          courier,
          trackingNumber,
          customer: buildCustomerInput(order, itemRows),
        });
        created += 1;
      }
    } catch (error) {
      if (error instanceof DuplicateOrderError) {
        // A genuinely concurrent insert (a second sync process, despite
        // the advisory lock -- e.g. a manual entry racing the same
        // external_order_id) beat us to it between the
        // getOrderByExternalId check and createOrder(). The order exists
        // either way; nothing was lost.
        updated += 1;
        continue;
      }

      const message = error instanceof Error ? error.message : String(error);
      console.error(`syncLazadaOrders: order ${externalOrderId} (shop ${shopId}) failed:`, error);
      errors.push({ externalOrderId, message });
    }
  }

  // Test-mode runs (staged rollout) never move the watermark -- a bounded
  // "latest N orders" probe isn't a real sync pass and must not make the
  // next full backfill think part of the 30-day window is already done.
  // A full run only advances it when every order succeeded, so a partial
  // failure gets naturally retried (harmlessly -- existing orders just
  // hit the update path again) on the next run instead of silently
  // losing whatever failed. last_sync_status mirrors this exact
  // condition -- it's the "การเชื่อมต่อ" tab's only signal that something
  // needs the Owner's attention (see 20260817_add_sync_status_to_
  // connected_shops.sql), so it must track the same success definition
  // the watermark uses, not just "did the function return."
  if (!isTestMode) {
    if (errors.length === 0) {
      await updateShopLastSyncedAt(shopId, runStartedAt);
      await updateShopSyncStatus(shopId, "ok", null);
    } else {
      await updateShopSyncStatus(
        shopId,
        "error",
        `${errors.length} จาก ${allOrders.length} ออเดอร์ซิงค์ไม่สำเร็จ: ${errors[0].message}`,
      );
    }
  }

  return {
    shopId,
    mode: isTestMode ? "test" : "full",
    ordersFetched: allOrders.length,
    created,
    updated,
    errors,
    warnings,
  };
}

// Never Lazada's own raw response text (see LazadaApiError.message) --
// confirmed 2026-08-24: a raw provider message ("141011 can only be
// authorized by market, not support refresh") was surfacing verbatim on
// the Connections page's "Sync error" line, meaningless to an Owner and
// (worse) left stuck there even after a successful Reconnect, since
// nothing had ever mapped it to a message a Reconnect click would
// actually resolve. isLazadaReauthRequiredError() specifically identifies
// the "this grant can never refresh again, only a full re-authorization
// fixes it" case so that ONE message can point the Owner straight at the
// Reconnect button instead of a generic "try again."
function describeLazadaSyncFailure(error: unknown): string {
  if (isLazadaReauthRequiredError(error)) {
    return 'การเชื่อมต่อ Lazada หมดอายุ กรุณากด "Reconnect" เพื่อเชื่อมต่อร้านนี้ใหม่อีกครั้ง';
  }

  return "ซิงค์ออเดอร์จาก Lazada ไม่สำเร็จ ระบบจะลองใหม่โดยอัตโนมัติในรอบถัดไป หากยังไม่หายกรุณากด Reconnect";
}

export async function syncLazadaOrders(
  shopId: number,
  options?: { maxOrders?: number },
): Promise<LazadaSyncOutcome> {
  try {
    const result = await withShopSyncLock(shopId, () => runLazadaSync(shopId, options));

    if ("skippedLocked" in result) {
      return { shopId, skippedLocked: true };
    }

    return result;
  } catch (error) {
    // A throw here (bad/expired credentials, a Lazada API error, etc.) is
    // exactly the "this connection is broken" signal the การเชื่อมต่อ tab
    // needs -- runLazadaSync's own success/partial-failure branch can't
    // persist this since the throw skips right past it. Test-mode probes
    // (isTestMode) never touch last_sync_status, matching the same
    // exclusion the watermark-advance logic uses -- a bounded manual probe
    // failing shouldn't flip a real connection's status to "error".
    if (typeof options?.maxOrders !== "number") {
      // Full detail (LazadaApiError's own redacted response/code, or any
      // other thrown error) always goes to the server console -- only the
      // friendly mapping above ever reaches connected_shops.last_sync_error
      // and, from there, the Owner's screen.
      console.error(`syncLazadaOrders: shop ${shopId} failed:`, error);

      await updateShopSyncStatus(
        shopId,
        "error",
        describeLazadaSyncFailure(error),
      ).catch(() => undefined);
    }

    throw error;
  }
}

export type LazadaSweepEntry =
  | { shopId: number; summary: LazadaSyncSummary }
  | { shopId: number; skippedLocked: true }
  | { shopId: number; error: string };

/**
 * Called only from /api/system/commerce/sync-lazada-orders (cron-driven,
 * NOT yet wired into the host crontab as of 2026-08-12 -- staged rollout,
 * see scripts/sync-lazada-orders-cron.sh). Sequential per shop, same
 * reasoning as retryFailedMarketingWorkflows(): nothing is waiting on
 * this synchronously, so there's no reason to spike concurrent Lazada API
 * traffic across every tenant's shop at once.
 */
export async function syncAllLazadaShops(): Promise<LazadaSweepEntry[]> {
  const shopIds = await listLazadaShopIdsWithCredentials();
  const results: LazadaSweepEntry[] = [];

  for (const shopId of shopIds) {
    try {
      const outcome = await syncLazadaOrders(shopId);
      results.push(
        "skippedLocked" in outcome
          ? { shopId, skippedLocked: true }
          : { shopId, summary: outcome },
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`syncAllLazadaShops: shop ${shopId} sync failed:`, error);
      results.push({ shopId, error: message });
    }

    await sleep(REQUEST_DELAY_MS);
  }

  return results;
}
