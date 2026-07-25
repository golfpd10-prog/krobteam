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

export type Product = {
  id: number;
  tenantId: number;
  sku: string;
  name: string;
  category: string;
  price: number;
  stock: number;
  status: ProductStatus;
  emoji: string;
  description: string | null;
  createdAt: string;
  updatedAt: string;
};

// Free-form named options (Owner picked this over a fixed size/color enum)
// -- e.g. optionLabel "ไซส์", optionValue "M". Each variant has its own
// SKU/price/stock, independent of the parent Product row (which stays the
// base price+stock for a product with no variants at all).
export type ProductVariant = {
  id: number;
  tenantId: number;
  productId: number;
  optionLabel: string;
  optionValue: string;
  sku: string;
  price: number;
  stock: number;
  createdAt: string;
  updatedAt: string;
};

export type ProductVariantInput = {
  optionLabel: string;
  optionValue: string;
  sku: string;
  price: number;
  stock: number;
};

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

  return { optionLabel, optionValue, sku, price, stock };
}
