import { db } from "@/lib/db";
import { decryptToken, encryptToken } from "@/lib/token-encryption";
import type {
  ConnectedShop,
  ListingStatus,
  Order,
  OrderItem,
  OrderStatus,
  ProductShopListing,
  ShopPlatform,
} from "@/lib/marketplace-types";

// Server-only (imports db.ts/pg) -- never import this from a "use client"
// component. UI reaches this exclusively through /api/app/marketplace/*
// routes, same convention as owner-products.ts/owner-dashboard.ts.

type ConnectedShopRow = {
  id: string;
  tenant_id: string;
  platform: ShopPlatform;
  shop_name: string;
  credentials_ciphertext: string | null;
  connected_at: string;
  updated_at: string;
};

function mapConnectedShop(row: ConnectedShopRow): ConnectedShop {
  return {
    id: Number(row.id),
    tenantId: Number(row.tenant_id),
    platform: row.platform,
    shopName: row.shop_name,
    hasCredentials: row.credentials_ciphertext !== null,
    connectedAt: row.connected_at,
    updatedAt: row.updated_at,
  };
}

export async function listConnectedShops(
  tenantId: number,
): Promise<ConnectedShop[]> {
  const result = await db.query<ConnectedShopRow>(
    `
      SELECT id, tenant_id, platform, shop_name, credentials_ciphertext,
             connected_at, updated_at
      FROM connected_shops
      WHERE tenant_id = $1
      ORDER BY connected_at ASC;
    `,
    [tenantId],
  );

  return result.rows.map(mapConnectedShop);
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
      RETURNING id, tenant_id, platform, shop_name, credentials_ciphertext,
                connected_at, updated_at;
    `,
    [tenantId, input.platform, input.shopName, ciphertext, iv],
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

type OrderRow = {
  id: string;
  tenant_id: string;
  shop_id: string;
  shop_name: string;
  shop_platform: ShopPlatform;
  customer_id: string | null;
  customer_name: string | null;
  external_order_id: string | null;
  items: OrderItem[];
  total_amount: string;
  status: OrderStatus;
  courier: string | null;
  tracking_number: string | null;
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
    externalOrderId: row.external_order_id,
    items: row.items,
    totalAmount: Number(row.total_amount),
    status: row.status,
    courier: row.courier,
    trackingNumber: row.tracking_number,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const ORDER_SELECT = `
  SELECT
    orders.id, orders.tenant_id, orders.shop_id,
    connected_shops.shop_name, connected_shops.platform AS shop_platform,
    orders.customer_id, customers.name AS customer_name,
    orders.external_order_id, orders.items, orders.total_amount,
    orders.status, orders.courier, orders.tracking_number,
    orders.created_at, orders.updated_at
  FROM orders
  JOIN connected_shops ON connected_shops.id = orders.shop_id
  LEFT JOIN customers ON customers.id = orders.customer_id
`;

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

  return result.rows.map(mapOrder);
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

  return row ? mapOrder(row) : null;
}

export type CreateOrderInput = {
  shopId: number;
  externalOrderId: string | null;
  items: OrderItem[];
  totalAmount: number;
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
 * (20260804_alter_customers_marketplace_fields.sql). channel is derived
 * from the shop's platform (shopee/lazada/manual), never guessed at --
 * requires customers.channel to allow 'lazada'/'manual', which
 * 20260804_alter_customers_channel_add_marketplace_values.sql adds.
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
          total_amount, status, courier, tracking_number
        )
        VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8, $9)
        RETURNING id;
      `,
      [
        tenantId,
        input.shopId,
        customerId,
        input.externalOrderId,
        JSON.stringify(input.items),
        input.totalAmount,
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
        product_shop_listings.shop_id, connected_shops.shop_name,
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
