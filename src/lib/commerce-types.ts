// Client-safe types/constants for KrobCommerce -- no `db`/pg import
// here (same reason as team-departments.ts's split: this must be safe to
// import from Client Components without dragging the Postgres driver into
// the browser bundle).

export type ShopPlatform = "shopee" | "lazada" | "manual";

export const SHOP_PLATFORM_LABEL: Record<ShopPlatform, string> = {
  shopee: "Shopee",
  lazada: "Lazada",
  manual: "ออเดอร์ทั่วไป (ไม่ผูกแพลตฟอร์ม)",
};

export type ConnectedShop = {
  id: number;
  tenantId: number;
  platform: ShopPlatform;
  // Effective name to render everywhere: COALESCE(display_name, shop_name)
  // resolved at read time (see commerce.ts's mapConnectedShop). rawShopName
  // and displayName below exist only for the edit control on Company's
  // "การเชื่อมต่อ" tab, which needs to know whether a custom name is set
  // (and what it is) versus what the platform itself reported.
  shopName: string;
  rawShopName: string;
  displayName: string | null;
  hasCredentials: boolean;
  connectedAt: string;
  updatedAt: string;
};

// Per Owner's agreed 10-value enum (2026-08-04). Covers both fulfillment
// progress (to_print..completed) and terminal non-fulfillment states
// (failed/unpaid/paused/cancelled/returned) in one column -- see
// orders.status's CHECK constraint (20260804_create_orders.sql).
export type OrderStatus =
  | "to_print"
  | "awaiting_pickup"
  | "in_transit"
  | "delivered"
  | "completed"
  | "failed"
  | "unpaid"
  | "paused"
  | "cancelled"
  | "returned";

export const ORDER_STATUS_VALUES: OrderStatus[] = [
  "to_print",
  "awaiting_pickup",
  "in_transit",
  "delivered",
  "completed",
  "failed",
  "unpaid",
  "paused",
  "cancelled",
  "returned",
];

export const ORDER_STATUS_LABEL: Record<OrderStatus, string> = {
  to_print: "รอพิมพ์ใบจัดส่ง",
  awaiting_pickup: "รอเข้ารับพัสดุ",
  in_transit: "อยู่ระหว่างขนส่ง",
  delivered: "ส่งถึงแล้ว",
  completed: "สำเร็จ",
  failed: "ล้มเหลว",
  unpaid: "รอชำระเงิน",
  paused: "พักไว้",
  cancelled: "ยกเลิกแล้ว",
  returned: "ตีกลับ",
};

export function isOrderStatus(value: unknown): value is OrderStatus {
  return (
    typeof value === "string" &&
    ORDER_STATUS_VALUES.includes(value as OrderStatus)
  );
}

export type OrderItem = {
  name: string;
  variantLabel: string | null;
  quantity: number;
  unitPrice: number;
  // Both null for every manual order (no SKU capture in that flow yet)
  // and for any order synced before these two fields existed -- items is
  // an unstructured JSONB snapshot (see orders.items' own column
  // comment), so an old row simply lacks the property, not merely has it
  // null. sku is the seller's own product SKU (Lazada's `sku` field, not
  // its internal shop_sku composite id) -- the only thing worth matching
  // against this app's own products.sku/product_variants.sku for the
  // read-time image fallback (see fillMissingItemImages in commerce.ts).
  sku: string | null;
  imageUrl: string | null;
};

// Per orders.docs_issued's CHECK constraint
// (20260805_alter_orders_add_docs_issued.sql). No issuance logic exists
// yet -- see CommerceShippingTab.tsx's note on @react-pdf/renderer/
// bwip-js/qrcode being installed but unused -- so this is always [] until
// real document generation ships. UI renders against it as a stub.
export type DocType = "label" | "picking" | "delivery" | "receipt";

export const DOC_TYPE_VALUES: DocType[] = [
  "label",
  "picking",
  "delivery",
  "receipt",
];

export const DOC_TYPE_LABEL: Record<DocType, string> = {
  label: "ฉลากจัดส่ง",
  picking: "ใบจัดเตรียมสินค้า",
  delivery: "ใบส่งของ",
  receipt: "ใบเสร็จ/ใบกำกับภาษี",
};

export function isDocType(value: unknown): value is DocType {
  return typeof value === "string" && DOC_TYPE_VALUES.includes(value as DocType);
}

// Which of our 4 doc types Lazada's /order/document/get can actually
// produce (2026-08-14) -- shippingLabel->label and invoice->receipt are
// clean matches; carrierManifest doesn't map to either "picking" (a
// warehouse-internal prep list, no marketplace API would ever generate
// one) or "delivery" (our own DOC_TYPE_DESCRIPTION already promises a
// customer-facing itemized note, which a carrier's pickup/handoff
// manifest isn't), so both stay unmapped and their buttons stay disabled
// stubs. Client-safe (drives which print buttons render as enabled) --
// see lazada-order-documents.ts's DOC_TYPE_TO_LAZADA for the actual
// per-type Lazada doc_type value, which stays server-only.
export const DOC_TYPE_LAZADA_SUPPORTED: DocType[] = ["label", "receipt"];

export function isLazadaSupportedDocType(docType: DocType): boolean {
  return DOC_TYPE_LAZADA_SUPPORTED.includes(docType);
}

export type Order = {
  id: number;
  tenantId: number;
  shopId: number;
  shopName: string;
  shopPlatform: ShopPlatform;
  customerId: number | null;
  customerName: string | null;
  // customers.order_count === 1 at read time -- a real, computed signal
  // ("this customer has exactly one order on record, ever"), not literally
  // "this was their first order" if they've ordered again since this row
  // was read. No per-order historical snapshot exists to make that exact
  // distinction, so this is the closest honest proxy available.
  isNewCustomer: boolean;
  // Same CUS-0042 formula as owner-customers.ts's customerCode() -- derived
  // from customerId, not a stored column. Null when the order has no
  // matched customer at all.
  customerCode: string | null;
  externalOrderId: string | null;
  items: OrderItem[];
  totalAmount: number;
  // Sum of Lazada's item-level paid_price (post-voucher, what the buyer
  // actually paid) -- null for manual orders and any Lazada order not
  // yet backfilled. See orders.net_amount's own column comment. This is
  // NOT the seller's post-commission payout.
  netAmount: number | null;
  paymentMethod: string | null;
  status: OrderStatus;
  courier: string | null;
  trackingNumber: string | null;
  docsIssued: DocType[];
  // Real documents actually fetched from Lazada (label/receipt only, see
  // lazada-order-documents.ts) -- supersedes docsIssued for those 2
  // types. Keyed by DocType; absence of a key means not yet fetched.
  issuedDocuments: Partial<Record<DocType, { url: string; issuedAt: string }>>;
  note: string | null;
  createdAt: string;
  updatedAt: string;
};

// Mockup's 4 SLA cards, reinterpreted against what's actually derivable --
// there is no due-date/SLA-deadline column anywhere in the schema, so
// "due within 24h" is computed as "unshipped and created within the last
// 24h" (not "will breach a deadline in the next 24h", which nothing here
// could ever compute honestly). See getOrderSlaSummary in commerce.ts.
export type OrderSlaSummary = {
  due24h: number;
  overdue: number;
  shipIssue: number;
  returns: number;
};

export type CommerceProductListingSummary = {
  shopId: number;
  shopName: string;
  shopPlatform: ShopPlatform;
  status: ListingStatus;
};

export type CommerceProductVariantSummary = {
  id: number;
  optionLabel: string;
  optionValue: string;
  sku: string;
  price: number;
  stock: number;
};

export type CommerceProductSummary = {
  id: number;
  name: string;
  sku: string;
  price: number;
  stock: number;
  variants: CommerceProductVariantSummary[];
  listings: CommerceProductListingSummary[];
  // Precedence when a product's real per-shop listings disagree:
  // needs_edit (something's broken, most urgent) > draft (not set up yet)
  // > disabled (intentionally off) > active (all good, least urgent to
  // surface). "draft" with zero listings at all (never listed anywhere).
  aggregateStatus: ListingStatus;
};

// Per Owner's agreed 4-value enum (2026-08-04) -- per (product, shop) pair,
// see product_shop_listings's CHECK constraint
// (20260804_create_product_shop_listings.sql). Deliberately NOT the same
// type as products.status (stock-health: good/neutral/warning/critical,
// see product-types.ts) -- different concept entirely.
export type ListingStatus = "active" | "needs_edit" | "disabled" | "draft";

export const LISTING_STATUS_VALUES: ListingStatus[] = [
  "active",
  "needs_edit",
  "disabled",
  "draft",
];

export const LISTING_STATUS_LABEL: Record<ListingStatus, string> = {
  active: "วางขายอยู่",
  needs_edit: "ต้องแก้ไข",
  disabled: "ปิดใช้งาน",
  draft: "แบบร่าง",
};

export function isListingStatus(value: unknown): value is ListingStatus {
  return (
    typeof value === "string" &&
    LISTING_STATUS_VALUES.includes(value as ListingStatus)
  );
}

export type ProductShopListing = {
  id: number;
  productId: number;
  shopId: number;
  shopName: string;
  shopPlatform: ShopPlatform;
  externalListingId: string | null;
  status: ListingStatus;
};
