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
