// Client-safe product types/constants -- deliberately has no import of
// @/lib/db (or anything that pulls in `pg`). ProductForm.tsx is a Client
// Component, so anything it imports ships in the browser bundle; importing
// these from owner-products.ts (which imports the Postgres driver) broke
// the build by dragging `pg` into client code.
export type ProductStatus = "good" | "neutral" | "warning" | "critical";

export const PRODUCT_STATUS_VALUES: ProductStatus[] = [
  "good",
  "neutral",
  "warning",
  "critical",
];

export function isProductStatus(
  value: unknown,
): value is ProductStatus {
  return (
    typeof value === "string" &&
    PRODUCT_STATUS_VALUES.includes(value as ProductStatus)
  );
}

// Independent of ProductStatus above (that's stock-health -- good/neutral/
// warning/critical -- relied on by the Dashboard and ProductStatusBadge).
// This is the Products list's own lifecycle axis (Round 6, Owner
// confirmed): a product can be e.g. "published" with "critical" (out of
// stock) stock-health at the same time -- two different questions.
export type ProductLifecycleStatus =
  | "published"
  | "reviewing"
  | "needs_attention"
  | "closed"
  | "draft"
  | "deleted";

export const PRODUCT_LIFECYCLE_STATUS_VALUES: ProductLifecycleStatus[] = [
  "published",
  "reviewing",
  "needs_attention",
  "closed",
  "draft",
  "deleted",
];

// Sales/listing-state labels (2026-08-13 relabel, Owner feedback) --
// reworded so none of them could be misread as a stock-quantity concept
// (this axis is completely independent of ProductStatus/stock health, see
// this type's own comment above, but "วางขาย"/"ปิด" sat right next to
// ProductStatus's "พร้อมขาย" and looked like they meant the same thing).
export const PRODUCT_LIFECYCLE_STATUS_LABEL: Record<
  ProductLifecycleStatus,
  string
> = {
  published: "เปิดขาย",
  reviewing: "รอตรวจสอบ",
  needs_attention: "ต้องสนใจ",
  closed: "ปิดขาย",
  draft: "ร่าง",
  deleted: "ลบ",
};

export function isProductLifecycleStatus(
  value: unknown,
): value is ProductLifecycleStatus {
  return (
    typeof value === "string" &&
    PRODUCT_LIFECYCLE_STATUS_VALUES.includes(
      value as ProductLifecycleStatus,
    )
  );
}

export type Product = {
  id: number;
  tenantId: number;
  sku: string;
  name: string;
  category: string;
  price: number;
  stock: number;
  status: ProductStatus;
  lifecycleStatus: ProductLifecycleStatus;
  emoji: string;
  description: string | null;
  createdAt: string;
  updatedAt: string;
  // Round 6 form rebuild, section 1 (ข้อมูลพื้นฐาน) -- all new, none of
  // this existed before (the old form only had a single emoji field).
  images: string[];
  fdaRegistrationNumber: string | null;
  videoUrl: string | null;
  // Round 6 form rebuild, section 2 (ข้อมูลการขาย) -- the "no variants"
  // case's own promo price/barcode (variant rows have their own, see
  // ProductVariant below).
  promoPrice: number | null;
  barcode: string | null;
  // Round 6 form rebuild, section 3 (การจัดส่ง).
  packageWeight: number | null;
  packageWeightUnit: PackageWeightUnit;
  codEnabled: boolean;
};

export type PackageWeightUnit = "gram" | "kilogram";

export const PACKAGE_WEIGHT_UNIT_LABEL: Record<PackageWeightUnit, string> = {
  gram: "กรัม",
  kilogram: "กิโลกรัม",
};

export function isPackageWeightUnit(
  value: unknown,
): value is PackageWeightUnit {
  return value === "gram" || value === "kilogram";
}

// No categories table exists (category was always free text) -- Owner's
// spec asks for a dropdown, so this fixed list is the enum, enforced at
// the API layer (parseProductInput), not a DB CHECK constraint (keeps the
// column itself flexible if the list needs to grow without a migration).
export const PRODUCT_CATEGORY_VALUES = [
  "อาหารและเครื่องดื่ม",
  "ความงามและสุขภาพ",
  "แฟชั่นและเครื่องแต่งกาย",
  "ของใช้ในบ้าน",
  "แม่และเด็ก",
  "อิเล็กทรอนิกส์",
  "งานฝีมือและของตกแต่ง",
  "อื่นๆ",
] as const;

export type ProductCategory = (typeof PRODUCT_CATEGORY_VALUES)[number];

export function isProductCategory(
  value: unknown,
): value is ProductCategory {
  return (
    typeof value === "string" &&
    (PRODUCT_CATEGORY_VALUES as readonly string[]).includes(value)
  );
}

export const MAX_PRODUCT_IMAGES = 5;

// Free-form named options (Owner picked this over a fixed size/color enum)
// -- e.g. optionLabel "ไซส์", optionValue "M". Each variant has its own
// SKU/price/stock, independent of the parent Product row (which stays the
// base price+stock for a product with no variants at all).
//
// Round 6: the rebuilt form generates one row per *combination* across up
// to 3 variant axes (e.g. สี x ไซต์) rather than one axis at a time --
// deliberately NOT restructuring this table to a multi-column axis shape
// (would ripple into Commerce's product-listing sync, which already reads
// CommerceProductVariantSummary against this exact row shape). Instead
// optionLabel holds the joined axis names ("สี, ไซต์") and optionValue
// holds the joined combination ("แดง, S") -- still one flat row per
// combination, just carrying more than one axis worth of text in each
// field. See buildVariantCombinations below.
export type ProductVariant = {
  id: number;
  tenantId: number;
  productId: number;
  optionLabel: string;
  optionValue: string;
  sku: string;
  price: number;
  promoPrice: number | null;
  stock: number;
  // Per-variant stock health, same enum/meaning as the parent Product's
  // own `status` -- see product_variants.status' column comment
  // (20260813_add_status_to_product_variants.sql).
  status: ProductStatus;
  barcode: string | null;
  createdAt: string;
  updatedAt: string;
};

export type ProductVariantInput = {
  optionLabel: string;
  optionValue: string;
  sku: string;
  price: number;
  promoPrice: number | null;
  stock: number;
  // Optional -- the manual variant create/edit UI doesn't set this yet
  // (defaults to "good", matching the column's own DB default), same
  // pattern as ProductInput.lifecycleStatus.
  status?: ProductStatus;
  barcode: string | null;
};

// One variant axis as entered in the form (ชื่อตัวเลือกสินค้า + ค่าตัวเลือก
// list) -- up to 3 axes, up to Owner's own "+เพิ่มตัวเลือก" for values.
export type VariantAxis = {
  name: string;
  values: string[];
};

export const MAX_VARIANT_AXES = 3;

// Cartesian product across all axes' values -- e.g. สี=[แดง] x
// ไซต์=[S,M,L,XL] produces 4 combinations: "แดง, S" / "แดง, M" / ...
// Empty axes (no values yet) are skipped so a half-filled axis doesn't
// collapse the whole product to zero rows while the Owner is still typing.
export function buildVariantCombinations(
  axes: VariantAxis[],
): { label: string; optionLabel: string; optionValue: string }[] {
  const usableAxes = axes.filter(
    (axis) => axis.name.trim() && axis.values.some((v) => v.trim()),
  );

  if (usableAxes.length === 0) {
    return [];
  }

  let combinations: string[][] = [[]];

  for (const axis of usableAxes) {
    const values = axis.values.map((v) => v.trim()).filter(Boolean);
    const next: string[][] = [];

    for (const combo of combinations) {
      for (const value of values) {
        next.push([...combo, value]);
      }
    }

    combinations = next;
  }

  const optionLabel = usableAxes.map((axis) => axis.name.trim()).join(", ");

  return combinations.map((combo) => ({
    label: usableAxes
      .map((axis, i) => `${axis.name.trim()}${combo[i]}`)
      .join(" "),
    optionLabel,
    optionValue: combo.join(", "),
  }));
}

const MAX_VARIANT_OPTION_LENGTH = 100;
const MAX_VARIANT_SKU_LENGTH = 50;
const MAX_VARIANT_PRICE = 100_000_000;
const MAX_VARIANT_STOCK = 1_000_000_000;

export function parseProductVariantInput(
  body: Record<string, unknown>,
): ProductVariantInput | string {
  const optionLabel =
    typeof body.optionLabel === "string" ? body.optionLabel.trim() : "";
  const optionValue =
    typeof body.optionValue === "string" ? body.optionValue.trim() : "";
  const sku = typeof body.sku === "string" ? body.sku.trim() : "";

  if (!optionLabel || optionLabel.length > MAX_VARIANT_OPTION_LENGTH) {
    return "กรุณาระบุชื่อตัวเลือก (เช่น ไซส์, สี) ไม่เกิน 100 ตัวอักษร";
  }

  if (!optionValue || optionValue.length > MAX_VARIANT_OPTION_LENGTH) {
    return "กรุณาระบุค่าตัวเลือก (เช่น M, แดง) ไม่เกิน 100 ตัวอักษร";
  }

  if (!sku || sku.length > MAX_VARIANT_SKU_LENGTH) {
    return "กรุณาระบุ SKU ของตัวเลือกนี้ (ไม่เกิน 50 ตัวอักษร)";
  }

  const price =
    typeof body.price === "number" ? body.price : Number(body.price);

  if (!Number.isFinite(price) || price < 0 || price > MAX_VARIANT_PRICE) {
    return "ราคาไม่ถูกต้อง";
  }

  const stock =
    typeof body.stock === "number" ? body.stock : Number(body.stock);

  if (
    !Number.isFinite(stock) ||
    !Number.isInteger(stock) ||
    stock < 0 ||
    stock > MAX_VARIANT_STOCK
  ) {
    return "จำนวนสต็อกไม่ถูกต้อง";
  }

  const promoPrice =
    body.promoPrice === null || body.promoPrice === undefined
      ? null
      : typeof body.promoPrice === "number"
        ? body.promoPrice
        : Number(body.promoPrice);

  if (
    promoPrice !== null &&
    (!Number.isFinite(promoPrice) ||
      promoPrice < 0 ||
      promoPrice > MAX_VARIANT_PRICE)
  ) {
    return "ราคาโปรโมชั่นไม่ถูกต้อง";
  }

  const barcode =
    typeof body.barcode === "string" && body.barcode.trim().length > 0
      ? body.barcode.trim()
      : null;

  if (barcode && barcode.length > MAX_VARIANT_SKU_LENGTH) {
    return "Barcode ยาวเกินไป";
  }

  return { optionLabel, optionValue, sku, price, promoPrice, stock, barcode };
}

// No POS/sales-channel integration exists -- there is no real "units sold"
// figure anywhere in the system, so thumb colors are derived deterministically
// from the category name instead of being another Owner-entered field (the
// requested field list was SKU/name/category/price/stock/status/emoji only).
const THUMB_PALETTE = [
  "#e6d3b3",
  "#d9c2a0",
  "#c9dfb0",
  "#f0d9a8",
  "#c9a27a",
  "#b8c9e0",
  "#e0b8c9",
  "#c9e0d4",
];

export function productThumbColor(category: string): string {
  let hash = 0;

  for (let i = 0; i < category.length; i += 1) {
    hash = (hash * 31 + category.charCodeAt(i)) | 0;
  }

  const index = Math.abs(hash) % THUMB_PALETTE.length;

  return THUMB_PALETTE[index];
}
