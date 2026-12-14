import { db } from "@/lib/db";
import { customerCode } from "@/lib/owner-customers";
import { decryptToken, encryptToken } from "@/lib/token-encryption";
import type {
  ConnectedShop,
  DocType,
  ListingStatus,
  CommerceProductSummary,
  Order,
  OrderItem,
  OrderSlaSummary,
  OrderStatus,
  ProductShopListing,
  ShopPlatform,
} from "@/lib/commerce-types";

// Server-only (imports db.ts/pg) -- never import this from a "use client"
// component. UI reaches this exclusively through /api/app/commerce/*
// routes, same convention as owner-products.ts/owner-dashboard.ts.

type ConnectedShopRow = {
  id: string;
  tenant_id: string;
  platform: ShopPlatform;
  shop_name: string;
  display_name: string | null;
  credentials_ciphertext: string | null;
  connected_at: string;
  updated_at: string;
  external_account_id: string | null;
  last_synced_at: string | null;
  last_sync_status: "ok" | "error" | null;
  last_sync_error: string | null;
};

const CONNECTED_SHOP_COLUMNS =
  "id, tenant_id, platform, shop_name, display_name, credentials_ciphertext, connected_at, updated_at, external_account_id, last_synced_at, last_sync_status, last_sync_error";

function mapConnectedShop(row: ConnectedShopRow): ConnectedShop {
  return {
    id: Number(row.id),
    tenantId: Number(row.tenant_id),
    platform: row.platform,
    shopName: row.display_name ?? row.shop_name,
    rawShopName: row.shop_name,
    displayName: row.display_name,
    hasCredentials: row.credentials_ciphertext !== null,
    connectedAt: row.connected_at,
    updatedAt: row.updated_at,
    externalAccountId: row.external_account_id,
    lastSyncedAt: row.last_synced_at,
    lastSyncStatus: row.last_sync_status,
    lastSyncError: row.last_sync_error,
  };
}

export async function listConnectedShops(
  tenantId: number,
): Promise<ConnectedShop[]> {
  const result = await db.query<ConnectedShopRow>(
    `
      SELECT ${CONNECTED_SHOP_COLUMNS}
      FROM connected_shops
      WHERE tenant_id = $1
      ORDER BY connected_at ASC;
    `,
    [tenantId],
  );

  return result.rows.map(mapConnectedShop);
}

/**
 * Owner-set override for the name shown everywhere a shop name renders
 * (Company -> การเชื่อมต่อ, Orders/Shipping/Products) -- see
 * 20260811_add_display_name_to_connected_shops.sql's comment for why this
 * exists (Lazada's own reported name is often just the seller's login
 * email). Pass null to clear the override and revert to shop_name.
 * Scoped by tenantId in the WHERE clause, not just id, so a shop id from
 * another tenant can never be renamed by guessing/enumerating ids.
 */
export async function updateShopDisplayName(
  tenantId: number,
  shopId: number,
  displayName: string | null,
): Promise<ConnectedShop | null> {
  const result = await db.query<ConnectedShopRow>(
    `
      UPDATE connected_shops
      SET display_name = $1, updated_at = NOW()
      WHERE id = $2 AND tenant_id = $3
      RETURNING ${CONNECTED_SHOP_COLUMNS};
    `,
    [displayName, shopId, tenantId],
  );

  const row = result.rows[0];

  return row ? mapConnectedShop(row) : null;
}

/**
 * `manual` shops never have credentials (nothing to encrypt/store).
 * shopee/lazada rows can be created with a shop name now and have
 * credentials attached later once Open API access exists -- credentials
 * is optional here on purpose, not a placeholder value.
 */
export async function createConnectedShop(
  tenantId: number,
  input: { platform: ShopPlatform; shopName: string; credentials?: string },
): Promise<ConnectedShop> {
  let ciphertext: string | null = null;
  let iv: string | null = null;

  if (input.credentials) {
    const encrypted = encryptToken(input.credentials);
    ciphertext = encrypted.ciphertext;
    iv = encrypted.iv;
  }

  const result = await db.query<ConnectedShopRow>(
    `
      INSERT INTO connected_shops (
        tenant_id, platform, shop_name, credentials_ciphertext, credentials_iv
      )
      VALUES ($1, $2, $3, $4, $5)
      RETURNING ${CONNECTED_SHOP_COLUMNS};
    `,
    [tenantId, input.platform, input.shopName, ciphertext, iv],
  );

  return mapConnectedShop(result.rows[0]);
}

/**
 * Upsert variant of createConnectedShop, keyed on the platform's own
 * account id (connected_shops_tenant_platform_external_account_idx,
 * 20260811_add_external_account_id_to_connected_shops.sql) rather than
 * always inserting -- used by the Lazada OAuth callback so re-authorizing
 * an already-connected shop updates its stored credentials in place
 * instead of creating a duplicate row. The ON CONFLICT clause repeats the
 * index's WHERE predicate on purpose: Postgres only infers a *partial*
 * unique index as the conflict target when the INSERT's ON CONFLICT
 * clause names that same predicate, not just the column list.
 */
export async function upsertConnectedShopCredentials(
  tenantId: number,
  input: {
    platform: ShopPlatform;
    shopName: string;
    externalAccountId: string;
    credentials: string;
    // Only TikTok Shop's callback passes this today (see
    // credentials_expires_at's column comment,
    // 20260819_add_credentials_expires_at_to_connected_shops.sql) --
    // Lazada's callback omits it, leaving the column NULL, same as before
    // this param existed.
    credentialsExpiresAt?: Date | null;
  },
): Promise<ConnectedShop> {
  const { ciphertext, iv } = encryptToken(input.credentials);

  const result = await db.query<ConnectedShopRow>(
    `
      INSERT INTO connected_shops (
        tenant_id, platform, shop_name, external_account_id,
        credentials_ciphertext, credentials_iv, credentials_expires_at
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7)
      ON CONFLICT (tenant_id, platform, external_account_id)
        WHERE external_account_id IS NOT NULL
      DO UPDATE SET
        shop_name = EXCLUDED.shop_name,
        credentials_ciphertext = EXCLUDED.credentials_ciphertext,
        credentials_iv = EXCLUDED.credentials_iv,
        credentials_expires_at = EXCLUDED.credentials_expires_at,
        updated_at = NOW()
      RETURNING ${CONNECTED_SHOP_COLUMNS};
    `,
    [
      tenantId,
      input.platform,
      input.shopName,
      input.externalAccountId,
      ciphertext,
      iv,
      input.credentialsExpiresAt?.toISOString() ?? null,
    ],
  );

  return mapConnectedShop(result.rows[0]);
}

// Exists so a future real syncShopeeOrders()/syncLazadaOrders() can
// retrieve the plaintext credential without every caller re-implementing
// the decrypt call -- unused by anything today since no shop has real
// credentials yet, but the shape callers will need once they do.
export async function getShopCredentials(
  shopId: number,
): Promise<string | null> {
  const result = await db.query<{
    credentials_ciphertext: string | null;
    credentials_iv: string | null;
  }>(
    `SELECT credentials_ciphertext, credentials_iv FROM connected_shops WHERE id = $1;`,
    [shopId],
  );

  const row = result.rows[0];

  if (!row || row.credentials_ciphertext === null || row.credentials_iv === null) {
    return null;
  }

  return decryptToken(row.credentials_ciphertext, row.credentials_iv);
}

// Backs the "summary number" on each connected shop's card in Company →
// การเชื่อมต่อ (mirrors Facebook's follower-count summary there). Honest
// by construction: returns however many orders actually exist for this
// shop, which is 0 for every Lazada shop today since syncLazadaOrders()
// (commerce-sync.ts) is still a stub -- not a placeholder pretending sync
// is live.
export async function getOrderCountForShop(
  shopId: number,
): Promise<number> {
  const result = await db.query<{ count: string }>(
    `SELECT COUNT(*)::text AS count FROM orders WHERE shop_id = $1;`,
    [shopId],
  );

  return Number(result.rows[0]?.count ?? "0");
}

export type LazadaShopSyncContext = {
  id: number;
  tenantId: number;
  // Decrypted JSON string (the raw LazadaTokenResponse from
  // exchangeCodeForToken()/refreshAccessToken()), null if this shop was
  // never connected with credentials. Left as a string, not parsed here --
  // parsing/typing it is commerce-sync.ts's job, this file stays
  // storage-only.
  credentials: string | null;
  lastSyncedAt: string | null;
};

/**
 * Everything syncLazadaOrders() (commerce-sync.ts) needs to run one sync
 * pass for a shop: which tenant it belongs to (createOrder() requires
 * this explicitly), its decrypted credentials, and its watermark. Scoped
 * to platform = 'lazada' so a shopId that's actually a shopee/manual shop
 * returns null instead of decrypting the wrong kind of credentials blob.
 */
export async function getLazadaShopSyncContext(
  shopId: number,
): Promise<LazadaShopSyncContext | null> {
  const result = await db.query<{
    id: string;
    tenant_id: string;
    credentials_ciphertext: string | null;
    credentials_iv: string | null;
    last_synced_at: string | null;
  }>(
    `
      SELECT id, tenant_id, credentials_ciphertext, credentials_iv, last_synced_at
      FROM connected_shops
      WHERE id = $1 AND platform = 'lazada';
    `,
    [shopId],
  );

  const row = result.rows[0];

  if (!row) {
    return null;
  }

  const credentials =
    row.credentials_ciphertext !== null && row.credentials_iv !== null
      ? decryptToken(row.credentials_ciphertext, row.credentials_iv)
      : null;

  return {
    id: Number(row.id),
    tenantId: Number(row.tenant_id),
    credentials,
    lastSyncedAt: row.last_synced_at,
  };
}

// Every connected_shops row a cron sweep should attempt -- platform =
// 'lazada' AND credentials actually present (a shop created but never
// OAuth-connected has neither, and would just fail getLazadaShopSyncContext
// downstream for no reason).
export async function listLazadaShopIdsWithCredentials(): Promise<number[]> {
  const result = await db.query<{ id: string }>(
    `
      SELECT id FROM connected_shops
      WHERE platform = 'lazada' AND credentials_ciphertext IS NOT NULL;
    `,
  );

  return result.rows.map((row) => Number(row.id));
}

/**
 * Persists a rotated access_token/refresh_token pair from
 * refreshAccessToken() back onto the shop's row -- plain update-by-id, not
 * upsertConnectedShopCredentials' upsert-by-external-account-id (this is a
 * known existing row being refreshed, never a new connection).
 */
export async function updateShopCredentials(
  shopId: number,
  credentials: string,
  credentialsExpiresAt?: Date | null,
): Promise<void> {
  const { ciphertext, iv } = encryptToken(credentials);

  await db.query(
    `
      UPDATE connected_shops
      SET credentials_ciphertext = $1, credentials_iv = $2,
          credentials_expires_at = $3, updated_at = NOW()
      WHERE id = $4;
    `,
    [ciphertext, iv, credentialsExpiresAt?.toISOString() ?? null, shopId],
  );
}

export type ShopNeedingRefresh = {
  id: number;
  shopName: string;
  externalAccountId: string | null;
};

// Platform-parameterized so a future Lazada refresh cron can reuse this
// the same way refresh-tiktok-shop-token/route.ts does -- mirrors
// listInstagramAccountIdsNeedingRefresh's (instagram.ts) shape/query, but
// against connected_shops.credentials_expires_at instead of
// social_accounts.expires_at. Rows with a NULL expiry (every platform
// except tiktok_shop today) are never returned -- "unknown expiry" isn't
// treated as "needs refresh" here, unlike a fresh TikTok Shop row (which
// always gets a real expiry from the OAuth callback, so NULL only means
// "this platform doesn't track expiry" not "expiring now"). Returns
// shopName/externalAccountId (not just the id list a plain refresh loop
// needs) so a failure-alert email can name the shop without a second
// round trip.
export async function listShopIdsNeedingCredentialsRefresh(
  platform: ShopPlatform,
  withinDays: number,
): Promise<ShopNeedingRefresh[]> {
  const result = await db.query<{
    id: string;
    shop_name: string;
    external_account_id: string | null;
  }>(
    `
      SELECT id, shop_name, external_account_id FROM connected_shops
      WHERE platform = $1
        AND credentials_ciphertext IS NOT NULL
        AND credentials_expires_at IS NOT NULL
        AND credentials_expires_at < NOW() + ($2 || ' days')::interval;
    `,
    [platform, withinDays],
  );

  return result.rows.map((row) => ({
    id: Number(row.id),
    shopName: row.shop_name,
    externalAccountId: row.external_account_id,
  }));
}

/**
 * Tracks a refresh attempt's outcome for the "alert once per failure
 * streak, re-alert daily while still broken, reset on success" rule (see
 * refresh_failed_since/refresh_alert_sent_at's column comments,
 * 20260819_add_refresh_alert_tracking_to_connected_shops.sql). Returns
 * whether THIS attempt should trigger an alert email -- the caller
 * (refresh-tiktok-shop-token/route.ts) owns actually sending it, this
 * function only owns the decision + persisting it.
 */
export async function recordShopRefreshOutcome(
  shopId: number,
  ok: boolean,
): Promise<{ shouldAlert: boolean }> {
  if (ok) {
    await db.query(
      `
        UPDATE connected_shops
        SET refresh_failed_since = NULL, refresh_alert_sent_at = NULL
        WHERE id = $1;
      `,
      [shopId],
    );

    return { shouldAlert: false };
  }

  const result = await db.query<{
    refresh_failed_since: string | null;
    refresh_alert_sent_at: string | null;
  }>(
    `SELECT refresh_failed_since, refresh_alert_sent_at FROM connected_shops WHERE id = $1;`,
    [shopId],
  );
  const row = result.rows[0];

  const isNewStreak = !row || row.refresh_failed_since === null;
  const alertSentAt = row?.refresh_alert_sent_at
    ? new Date(row.refresh_alert_sent_at)
    : null;
  const alertIsStale =
    alertSentAt === null ||
    Date.now() - alertSentAt.getTime() > 24 * 60 * 60 * 1000;
  const shouldAlert = isNewStreak || alertIsStale;

  await db.query(
    `
      UPDATE connected_shops
      SET refresh_failed_since = COALESCE(refresh_failed_since, NOW()),
          refresh_alert_sent_at = CASE WHEN $2 THEN NOW() ELSE refresh_alert_sent_at END
      WHERE id = $1;
    `,
    [shopId, shouldAlert],
  );

  return { shouldAlert };
}

export async function updateShopLastSyncedAt(
  shopId: number,
  lastSyncedAt: Date,
): Promise<void> {
  await db.query(
    `UPDATE connected_shops SET last_synced_at = $1 WHERE id = $2;`,
    [lastSyncedAt.toISOString(), shopId],
  );
}

// Called from commerce-sync.ts on every real (non-test-mode) sync attempt,
// success or failure -- see 20260817_add_sync_status_to_connected_shops.sql.
// error is required alongside "error" and forbidden alongside "ok" by the
// caller's own logic, not enforced here (this is a plain setter).
export async function updateShopSyncStatus(
  shopId: number,
  status: "ok" | "error",
  error: string | null,
): Promise<void> {
  await db.query(
    `UPDATE connected_shops SET last_sync_status = $1, last_sync_error = $2 WHERE id = $3;`,
    [status, error, shopId],
  );
}

type OrderRow = {
  id: string;
  tenant_id: string;
  shop_id: string;
  shop_name: string;
  shop_platform: ShopPlatform;
  customer_id: string | null;
  customer_name: string | null;
  customer_order_count: number | null;
  external_order_id: string | null;
  items: OrderItem[];
  total_amount: string;
  net_amount: string | null;
  payment_method: string | null;
  status: OrderStatus;
  courier: string | null;
  tracking_number: string | null;
  docs_issued: DocType[];
  note: string | null;
  created_at: string;
  updated_at: string;
};

function mapOrder(row: OrderRow): Order {
  return {
    id: Number(row.id),
    tenantId: Number(row.tenant_id),
    shopId: Number(row.shop_id),
    shopName: row.shop_name,
    shopPlatform: row.shop_platform,
    customerId: row.customer_id === null ? null : Number(row.customer_id),
    customerName: row.customer_name,
    isNewCustomer: row.customer_order_count === 1,
    customerCode:
      row.customer_id === null ? null : customerCode(Number(row.customer_id)),
    externalOrderId: row.external_order_id,
    items: row.items,
    totalAmount: Number(row.total_amount),
    netAmount: row.net_amount === null ? null : Number(row.net_amount),
    paymentMethod: row.payment_method,
    status: row.status,
    courier: row.courier,
    trackingNumber: row.tracking_number,
    docsIssued: row.docs_issued,
    note: row.note,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const ORDER_SELECT = `
  SELECT
    orders.id, orders.tenant_id, orders.shop_id,
    COALESCE(connected_shops.display_name, connected_shops.shop_name) AS shop_name,
    connected_shops.platform AS shop_platform,
    orders.customer_id, customers.name AS customer_name,
    customers.order_count AS customer_order_count,
    orders.external_order_id, orders.items, orders.total_amount,
    orders.net_amount, orders.payment_method,
    orders.status, orders.courier, orders.tracking_number,
    orders.docs_issued, orders.note,
    orders.created_at, orders.updated_at
  FROM orders
  JOIN connected_shops ON connected_shops.id = orders.shop_id
  LEFT JOIN customers ON customers.id = orders.customer_id
`;

// Read-time fallback for item.imageUrl -- covers manual orders (no SKU
// capture at all, so nothing to look up -- see the "no sku, no query"
// early skip below) and any order synced before product_main_image
// existed (items is an unstructured JSONB snapshot, see orders.items'
// column comment, so an old row simply lacks the field). Deliberately
// read-time rather than backfilled once into the stored JSONB: a product
// image added or changed *after* an old order already exists should
// still resolve, without re-syncing/rewriting every historical order row.
//
// One batched query for however many orders were passed in (1 from
// getOrder(), up to 500 from listOrders()) -- collects every distinct
// missing SKU first, matches against both products.sku and
// product_variants.sku in a single round trip. NOT one query per item:
// with up to 100 orders/page x several items each, a per-item query
// would be a real N+1 the Owner's own Commerce page would feel.
async function fillMissingItemImages(
  orders: Order[],
  tenantId: number,
): Promise<Order[]> {
  const missingSkus = new Set<string>();

  for (const order of orders) {
    for (const item of order.items) {
      if (!item.imageUrl && item.sku) {
        missingSkus.add(item.sku);
      }
    }
  }

  if (missingSkus.size === 0) {
    return orders;
  }

  const skuList = Array.from(missingSkus);

  const result = await db.query<{ sku: string; images: string[] | null }>(
    `
      SELECT sku, images FROM products
      WHERE tenant_id = $1 AND sku = ANY($2::text[])
      UNION ALL
      SELECT pv.sku AS sku, p.images AS images
      FROM product_variants pv
      JOIN products p ON p.id = pv.product_id
      WHERE pv.tenant_id = $1 AND pv.sku = ANY($2::text[]);
    `,
    [tenantId, skuList],
  );

  const imageBySku = new Map<string, string | null>();

  for (const row of result.rows) {
    imageBySku.set(row.sku, row.images?.[0] ?? null);
  }

  for (const order of orders) {
    for (const item of order.items) {
      if (!item.imageUrl && item.sku && imageBySku.has(item.sku)) {
        item.imageUrl = imageBySku.get(item.sku) ?? null;
      }
    }
  }

  return orders;
}

export async function listOrders(
  tenantId: number,
  filter?: { status?: OrderStatus; shopId?: number },
): Promise<Order[]> {
  const conditions = ["orders.tenant_id = $1"];
  const params: unknown[] = [tenantId];

  if (filter?.status) {
    params.push(filter.status);
    conditions.push(`orders.status = $${params.length}`);
  }

  if (filter?.shopId) {
    params.push(filter.shopId);
    conditions.push(`orders.shop_id = $${params.length}`);
  }

  const result = await db.query<OrderRow>(
    `${ORDER_SELECT} WHERE ${conditions.join(" AND ")} ORDER BY orders.created_at DESC LIMIT 500;`,
    params,
  );

  return fillMissingItemImages(result.rows.map(mapOrder), tenantId);
}

export async function getOrder(
  tenantId: number,
  orderId: number,
): Promise<Order | null> {
  const result = await db.query<OrderRow>(
    `${ORDER_SELECT} WHERE orders.tenant_id = $1 AND orders.id = $2;`,
    [tenantId, orderId],
  );

  const row = result.rows[0];

  if (!row) {
    return null;
  }

  const [order] = await fillMissingItemImages([mapOrder(row)], tenantId);

  return order;
}

export type CreateOrderInput = {
  shopId: number;
  externalOrderId: string | null;
  items: OrderItem[];
  totalAmount: number;
  netAmount?: number | null;
  paymentMethod?: string | null;
  status: OrderStatus;
  courier: string | null;
  trackingNumber: string | null;
  // Either an existing customer is named directly, or enough info is given
  // to auto-match/create one -- see findOrCreateCustomerForOrder below.
  customerId?: number;
  customer?: {
    name: string;
    externalCustomerId: string | null;
    phone: string | null;
    address: string | null;
  };
};

/**
 * Auto-match-or-create a customer for an incoming order (Owner's task 3
 * intent: "auto-add ลูกค้าจากออเดอร์"). Match key is (tenant_id, channel,
 * external_customer_id) -- see customers_external_lookup_idx
 * (20260804_alter_customers_commerce_fields.sql). channel is derived
 * from the shop's platform (shopee/lazada/manual), never guessed at --
 * requires customers.channel to allow 'lazada'/'manual', which
 * 20260804_alter_customers_channel_add_commerce_values.sql adds.
 * order_count is incremented here on every call (match or create) --
 * this is the only writer of that column (no DB trigger, see its column
 * comment).
 */
async function findOrCreateCustomerForOrder(
  tenantId: number,
  channel: string,
  customer: NonNullable<CreateOrderInput["customer"]>,
): Promise<number> {
  if (customer.externalCustomerId) {
    const existing = await db.query<{ id: string }>(
      `
        SELECT id FROM customers
        WHERE tenant_id = $1 AND channel = $2 AND external_customer_id = $3;
      `,
      [tenantId, channel, customer.externalCustomerId],
    );

    if (existing.rows[0]) {
      const customerId = Number(existing.rows[0].id);

      await db.query(
        `UPDATE customers SET order_count = order_count + 1, updated_at = NOW() WHERE id = $1;`,
        [customerId],
      );

      return customerId;
    }
  }

  const inserted = await db.query<{ id: string }>(
    `
      INSERT INTO customers (
        tenant_id, name, channel, phone, address, external_customer_id, order_count
      )
      VALUES ($1, $2, $3, $4, $5, $6, 1)
      RETURNING id;
    `,
    [
      tenantId,
      customer.name,
      channel,
      customer.phone,
      customer.address,
      customer.externalCustomerId,
    ],
  );

  return Number(inserted.rows[0].id);
}

// syncLazadaOrders() (commerce-sync.ts) checks this BEFORE calling
// createOrder() for every order it fetches, rather than relying on
// DuplicateOrderError as its normal control flow -- createOrder() always
// runs findOrCreateCustomerForOrder() first, which increments
// customers.order_count on every call including ones that are about to
// fail on the orders_shop_external_id_unique conflict. Catching the
// duplicate after the fact would still leave that order_count increment
// applied for an order that was never actually re-created.
export async function getOrderByExternalId(
  shopId: number,
  externalOrderId: string,
): Promise<{ id: number; tenantId: number } | null> {
  const result = await db.query<{ id: string; tenant_id: string }>(
    `SELECT id, tenant_id FROM orders WHERE shop_id = $1 AND external_order_id = $2;`,
    [shopId, externalOrderId],
  );

  const row = result.rows[0];

  return row ? { id: Number(row.id), tenantId: Number(row.tenant_id) } : null;
}

// Real Postgres error shape confirmed empirically (docker logs) rather
// than assumed: code '23505' (unique_violation), constraint name matches
// the partial unique index below. Thrown as a typed error so both the
// manual-entry route and the eventual real syncShopeeOrders()/
// syncLazadaOrders() (which WILL hit this on any re-sync of an
// already-imported order -- not a hypothetical, that's the normal case
// for an overlapping/retried sync run) can catch it by type instead of
// poking at raw pg error internals themselves.
export class DuplicateOrderError extends Error {
  constructor(shopId: number, externalOrderId: string) {
    super(
      `Order ${externalOrderId} already exists for shop ${shopId}`,
    );
    this.name = "DuplicateOrderError";
  }
}

function isUniqueViolation(
  error: unknown,
  constraintName: string,
): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code: unknown }).code === "23505" &&
    "constraint" in error &&
    (error as { constraint: unknown }).constraint === constraintName
  );
}

export async function createOrder(
  tenantId: number,
  input: CreateOrderInput,
): Promise<Order> {
  let customerId: number | null = input.customerId ?? null;

  if (customerId === null && input.customer) {
    const shopResult = await db.query<{ platform: ShopPlatform }>(
      `SELECT platform FROM connected_shops WHERE id = $1 AND tenant_id = $2;`,
      [input.shopId, tenantId],
    );

    const platform = shopResult.rows[0]?.platform ?? "manual";

    customerId = await findOrCreateCustomerForOrder(
      tenantId,
      platform,
      input.customer,
    );
  }

  let result: { rows: { id: string }[] };

  try {
    result = await db.query<{ id: string }>(
      `
        INSERT INTO orders (
          tenant_id, shop_id, customer_id, external_order_id, items,
          total_amount, net_amount, payment_method, status, courier,
          tracking_number
        )
        VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8, $9, $10, $11)
        RETURNING id;
      `,
      [
        tenantId,
        input.shopId,
        customerId,
        input.externalOrderId,
        JSON.stringify(input.items),
        input.totalAmount,
        input.netAmount ?? null,
        input.paymentMethod ?? null,
        input.status,
        input.courier,
        input.trackingNumber,
      ],
    );
  } catch (error) {
    if (
      isUniqueViolation(error, "orders_shop_external_id_unique") &&
      input.externalOrderId
    ) {
      throw new DuplicateOrderError(input.shopId, input.externalOrderId);
    }

    throw error;
  }

  const order = await getOrder(tenantId, Number(result.rows[0].id));

  if (!order) {
    throw new Error("Order was inserted but could not be re-read");
  }

  return order;
}

export async function updateOrderStatus(
  tenantId: number,
  orderId: number,
  input: {
    status: OrderStatus;
    courier?: string | null;
    trackingNumber?: string | null;
  },
): Promise<Order | null> {
  const result = await db.query<{ id: string }>(
    `
      UPDATE orders
      SET status = $1,
          courier = COALESCE($2, courier),
          tracking_number = COALESCE($3, tracking_number),
          updated_at = NOW()
      WHERE tenant_id = $4 AND id = $5
      RETURNING id;
    `,
    [
      input.status,
      input.courier ?? null,
      input.trackingNumber ?? null,
      tenantId,
      orderId,
    ],
  );

  if (!result.rows[0]) {
    return null;
  }

  return getOrder(tenantId, orderId);
}

// Separate from updateOrderStatus -- the Round 6 "การดำเนินการเพิ่มเติม"
// dropdown's หมายเหตุ action is a one-field update, not a full status
// change.
export async function updateOrderNote(
  tenantId: number,
  orderId: number,
  note: string | null,
): Promise<Order | null> {
  const result = await db.query<{ id: string }>(
    `
      UPDATE orders
      SET note = $1, updated_at = NOW()
      WHERE tenant_id = $2 AND id = $3
      RETURNING id;
    `,
    [note, tenantId, orderId],
  );

  if (!result.rows[0]) {
    return null;
  }

  return getOrder(tenantId, orderId);
}

// The manual-order CTA (Round 6, reaffirms Round 5 P1-3) needs a shopId to
// attach the order to, but the Owner creating a manual order (from a
// Facebook/LINE chat, not a connected marketplace) doesn't have one --
// this finds or creates the tenant's one "manual" shop row on demand so
// the manual-order form never has to expose shop/platform concepts to the
// Owner at all.
export async function getOrCreateManualShop(
  tenantId: number,
): Promise<ConnectedShop> {
  const existing = await db.query<ConnectedShopRow>(
    `
      SELECT ${CONNECTED_SHOP_COLUMNS}
      FROM connected_shops
      WHERE tenant_id = $1 AND platform = 'manual'
      LIMIT 1;
    `,
    [tenantId],
  );

  if (existing.rows[0]) {
    return mapConnectedShop(existing.rows[0]);
  }

  return createConnectedShop(tenantId, {
    platform: "manual",
    shopName: "ออเดอร์ทั่วไป (ไม่ผูกแพลตฟอร์ม)",
  });
}

type ListingRow = {
  id: string;
  product_id: string;
  shop_id: string;
  shop_name: string;
  shop_platform: ShopPlatform;
  external_listing_id: string | null;
  status: ListingStatus;
};

export async function listProductShopListings(
  tenantId: number,
  productId: number,
): Promise<ProductShopListing[]> {
  const result = await db.query<ListingRow>(
    `
      SELECT
        product_shop_listings.id, product_shop_listings.product_id,
        product_shop_listings.shop_id,
        COALESCE(connected_shops.display_name, connected_shops.shop_name) AS shop_name,
        connected_shops.platform AS shop_platform,
        product_shop_listings.external_listing_id,
        product_shop_listings.status
      FROM product_shop_listings
      JOIN connected_shops ON connected_shops.id = product_shop_listings.shop_id
      WHERE product_shop_listings.tenant_id = $1
        AND product_shop_listings.product_id = $2
      ORDER BY connected_shops.connected_at ASC;
    `,
    [tenantId, productId],
  );

  return result.rows.map((row) => ({
    id: Number(row.id),
    productId: Number(row.product_id),
    shopId: Number(row.shop_id),
    shopName: row.shop_name,
    shopPlatform: row.shop_platform,
    externalListingId: row.external_listing_id,
    status: row.status,
  }));
}

export async function upsertProductShopListing(
  tenantId: number,
  input: {
    productId: number;
    shopId: number;
    status: ListingStatus;
    externalListingId?: string | null;
  },
): Promise<void> {
  await db.query(
    `
      INSERT INTO product_shop_listings (
        tenant_id, product_id, shop_id, status, external_listing_id
      )
      VALUES ($1, $2, $3, $4, $5)
      ON CONFLICT (product_id, shop_id)
      DO UPDATE SET
        status = EXCLUDED.status,
        external_listing_id = COALESCE(EXCLUDED.external_listing_id, product_shop_listings.external_listing_id),
        updated_at = NOW();
    `,
    [
      tenantId,
      input.productId,
      input.shopId,
      input.status,
      input.externalListingId ?? null,
    ],
  );
}

// Backs lazada-product-import.ts's idempotency check: does a product
// already exist for this Lazada item_id on this shop? product_shop_listings
// is the product-level link (one row per (product, shop) -- see its table
// comment); a match here means "update", no match means "create".
export async function getProductIdByExternalListing(
  tenantId: number,
  shopId: number,
  externalListingId: string,
): Promise<number | null> {
  const result = await db.query<{ product_id: string }>(
    `
      SELECT product_id FROM product_shop_listings
      WHERE tenant_id = $1 AND shop_id = $2 AND external_listing_id = $3
      LIMIT 1;
    `,
    [tenantId, shopId, externalListingId],
  );

  const row = result.rows[0];

  return row ? Number(row.product_id) : null;
}

// Applies to every existing listing of a product at once -- backs
// CommerceProductsTab's per-row on/off toggle (mockup's `active`
// state), which the mockup shows as one switch per product row rather
// than per shop. Only touches listings that already exist (a product with
// zero listings has nothing to flip); doesn't create new ones.
export async function setAllProductListingsStatus(
  tenantId: number,
  productId: number,
  status: ListingStatus,
): Promise<void> {
  await db.query(
    `
      UPDATE product_shop_listings
      SET status = $1, updated_at = NOW()
      WHERE tenant_id = $2 AND product_id = $3;
    `,
    [status, tenantId, productId],
  );
}

/**
 * Mockup's 4 SLA cards, computed from real order data only -- see
 * OrderSlaSummary's comment in commerce-types.ts for why "due within
 * 24h" is reinterpreted as "unshipped, created within the last 24h"
 * rather than a true deadline (no due-date column exists anywhere).
 * shipIssue counts status='failed'; "returns" counts status='returned' --
 * the schema has no separate "return requested" state yet, so a pending
 * return request isn't distinguishable from one already completed.
 */
export async function getOrderSlaSummary(
  tenantId: number,
): Promise<OrderSlaSummary> {
  const result = await db.query<{
    due24h: string;
    overdue: string;
    ship_issue: string;
    returns: string;
  }>(
    `
      SELECT
        COUNT(*) FILTER (
          WHERE status IN ('to_print', 'awaiting_pickup')
            AND created_at >= NOW() - INTERVAL '24 hours'
        )::text AS due24h,
        COUNT(*) FILTER (
          WHERE status IN ('to_print', 'awaiting_pickup')
            AND created_at < NOW() - INTERVAL '24 hours'
        )::text AS overdue,
        COUNT(*) FILTER (WHERE status = 'failed')::text AS ship_issue,
        COUNT(*) FILTER (WHERE status = 'returned')::text AS returns
      FROM orders
      WHERE tenant_id = $1;
    `,
    [tenantId],
  );

  const row = result.rows[0];

  return {
    due24h: Number(row?.due24h ?? "0"),
    overdue: Number(row?.overdue ?? "0"),
    shipIssue: Number(row?.ship_issue ?? "0"),
    returns: Number(row?.returns ?? "0"),
  };
}

const LISTING_STATUS_PRECEDENCE: ListingStatus[] = [
  "needs_edit",
  "draft",
  "disabled",
  "active",
];

// A product's real listings can disagree across shops by design (that's
// the whole reason product_shop_listings is a join table, not a column on
// products -- see that migration's comment). The mockup's ProductsTab
// shows one status per row though, so this picks whichever is most urgent
// to act on. Zero listings at all (never connected to any shop) reads as
// "draft", matching the mockup's own p4 example (synced: [], status:
// "draft").
function aggregateListingStatus(
  listings: { status: ListingStatus }[],
): ListingStatus {
  if (listings.length === 0) {
    return "draft";
  }

  for (const status of LISTING_STATUS_PRECEDENCE) {
    if (listings.some((listing) => listing.status === status)) {
      return status;
    }
  }

  return "draft";
}

export async function listCommerceProducts(
  tenantId: number,
): Promise<CommerceProductSummary[]> {
  const [productsResult, variantsResult, listingsResult] = await Promise.all([
    db.query<{
      id: string;
      sku: string;
      name: string;
      price: string;
      stock: string;
    }>(
      `SELECT id, sku, name, price, stock FROM products WHERE tenant_id = $1 ORDER BY created_at DESC;`,
      [tenantId],
    ),
    db.query<{
      id: string;
      product_id: string;
      option_label: string;
      option_value: string;
      sku: string;
      price: string;
      stock: string;
    }>(
      `
        SELECT id, product_id, option_label, option_value, sku, price, stock
        FROM product_variants
        WHERE tenant_id = $1;
      `,
      [tenantId],
    ),
    db.query<{
      product_id: string;
      shop_id: string;
      shop_name: string;
      shop_platform: ShopPlatform;
      status: ListingStatus;
    }>(
      `
        SELECT
          product_shop_listings.product_id, product_shop_listings.shop_id,
          COALESCE(connected_shops.display_name, connected_shops.shop_name) AS shop_name,
          connected_shops.platform AS shop_platform,
          product_shop_listings.status
        FROM product_shop_listings
        JOIN connected_shops ON connected_shops.id = product_shop_listings.shop_id
        WHERE product_shop_listings.tenant_id = $1;
      `,
      [tenantId],
    ),
  ]);

  const variantsByProduct = new Map<
    number,
    CommerceProductSummary["variants"]
  >();

  for (const v of variantsResult.rows) {
    const productId = Number(v.product_id);
    const list = variantsByProduct.get(productId) ?? [];

    list.push({
      id: Number(v.id),
      optionLabel: v.option_label,
      optionValue: v.option_value,
      sku: v.sku,
      price: Number(v.price),
      stock: Number(v.stock),
    });

    variantsByProduct.set(productId, list);
  }

  const listingsByProduct = new Map<
    number,
    CommerceProductSummary["listings"]
  >();

  for (const l of listingsResult.rows) {
    const productId = Number(l.product_id);
    const list = listingsByProduct.get(productId) ?? [];

    list.push({
      shopId: Number(l.shop_id),
      shopName: l.shop_name,
      shopPlatform: l.shop_platform,
      status: l.status,
    });

    listingsByProduct.set(productId, list);
  }

  return productsResult.rows.map((p) => {
    const id = Number(p.id);
    const listings = listingsByProduct.get(id) ?? [];

    return {
      id,
      name: p.name,
      sku: p.sku,
      price: Number(p.price),
      stock: Number(p.stock),
      variants: variantsByProduct.get(id) ?? [],
      listings,
      aggregateStatus: aggregateListingStatus(listings),
    };
  });
}
