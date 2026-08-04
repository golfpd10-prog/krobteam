// Real Shopee/Lazada Open API sync -- not implemented yet, waiting on the
// Owner registering Open API access on each platform (confirmed absent:
// no SHOPEE_*/LAZADA_* key exists in .env as of 2026-08-04). These stubs
// exist purely so the shape callers will use (one function per platform,
// keyed by connected_shops.id) is settled now, and wiring the real HTTP
// calls later is a self-contained change inside each function body -- no
// caller elsewhere in the app needs to change when that happens.
//
// Each function's eventual real implementation is expected to, per order
// fetched from the platform: upsert into orders (matching on
// (shop_id, external_order_id) -- see orders_shop_external_id_unique,
// 20260804_create_orders.sql) and call the same
// createOrder()/findOrCreateCustomerForOrder() path in marketplace.ts that
// manual order entry already uses, so both paths stay behaviorally
// identical (one auto-match/order_count implementation, not two).

export class MarketplaceSyncNotImplementedError extends Error {
  constructor(platform: "shopee" | "lazada") {
    super(
      `${platform} sync not implemented -- waiting for API credentials`,
    );
    this.name = "MarketplaceSyncNotImplementedError";
  }
}

export async function syncShopeeOrders(shopId: number): Promise<never> {
  void shopId;
  throw new MarketplaceSyncNotImplementedError("shopee");
}

export async function syncLazadaOrders(shopId: number): Promise<never> {
  void shopId;
  throw new MarketplaceSyncNotImplementedError("lazada");
}
