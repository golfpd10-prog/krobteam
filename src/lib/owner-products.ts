import { db } from "@/lib/db";
import {
  isPackageWeightUnit,
  isProductCategory,
  isProductStatus,
  MAX_PRODUCT_IMAGES,
  type PackageWeightUnit,
  type Product,
  type ProductLifecycleStatus,
  type ProductStatus,
  type ProductVariant,
  type ProductVariantInput,
} from "@/lib/product-types";

// Re-exported so existing server-side importers (API routes, Server
// Component pages) don't need to know these moved -- only Client
// Components must import from @/lib/product-types directly (see that
// file's comment for why).
export {
  PRODUCT_STATUS_VALUES,
  PRODUCT_LIFECYCLE_STATUS_VALUES,
  PRODUCT_LIFECYCLE_STATUS_LABEL,
  PRODUCT_CATEGORY_VALUES,
  PACKAGE_WEIGHT_UNIT_LABEL,
  MAX_PRODUCT_IMAGES,
  isProductStatus,
  isProductLifecycleStatus,
  isProductCategory,
  isPackageWeightUnit,
  parseProductVariantInput,
  productThumbColor,
  type PackageWeightUnit,
  type Product,
  type ProductCategory,
  type ProductLifecycleStatus,
  type ProductStatus,
  type ProductVariant,
  type ProductVariantInput,
} from "@/lib/product-types";

type ProductRow = {
  id: string;
  tenant_id: string;
  sku: string;
  name: string;
  category: string;
  price: string;
  promo_price: string | null;
  stock: number;
  status: ProductStatus;
  lifecycle_status: ProductLifecycleStatus;
  emoji: string;
  description: string | null;
  created_at: string;
  updated_at: string;
  images: string[];
  fda_registration_number: string | null;
  video_url: string | null;
  barcode: string | null;
  package_weight: string | null;
  package_weight_unit: PackageWeightUnit;
  cod_enabled: boolean;
};

function mapRow(row: ProductRow): Product {
  return {
    id: Number(row.id),
    tenantId: Number(row.tenant_id),
    sku: row.sku,
    name: row.name,
    category: row.category,
    price: Number(row.price),
    promoPrice: row.promo_price === null ? null : Number(row.promo_price),
    stock: row.stock,
    status: row.status,
    lifecycleStatus: row.lifecycle_status,
    emoji: row.emoji,
    description: row.description,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    images: row.images,
    fdaRegistrationNumber: row.fda_registration_number,
    videoUrl: row.video_url,
    barcode: row.barcode,
    packageWeight:
      row.package_weight === null ? null : Number(row.package_weight),
    packageWeightUnit: row.package_weight_unit,
    codEnabled: row.cod_enabled,
  };
}

const PRODUCT_COLUMNS = `
  id, tenant_id, sku, name, category, price, promo_price, stock, status,
  lifecycle_status, emoji, description, created_at, updated_at,
  images, fda_registration_number, video_url, barcode, package_weight,
  package_weight_unit, cod_enabled
`;

export async function listProducts(
  tenantId: number,
): Promise<Product[]> {
  const result = await db.query<ProductRow>(
    `
      SELECT ${PRODUCT_COLUMNS}
      FROM products
      WHERE tenant_id = $1
      ORDER BY created_at DESC;
    `,
    [tenantId],
  );

  return result.rows.map(mapRow);
}

// tenantId is always taken from the caller (the session), never trusted
// from a client-supplied id -- this is the only query shape used to fetch a
// single product, so a product belonging to another tenant is
// indistinguishable from a nonexistent one (same as the Task Detail
// not-found pattern elsewhere in this app).
export async function getProduct(
  tenantId: number,
  productId: number,
): Promise<Product | null> {
  const result = await db.query<ProductRow>(
    `
      SELECT ${PRODUCT_COLUMNS}
      FROM products
      WHERE id = $1 AND tenant_id = $2
      LIMIT 1;
    `,
    [productId, tenantId],
  );

  const row = result.rows[0];

  return row ? mapRow(row) : null;
}

export type ProductInput = {
  sku: string;
  name: string;
  category: string;
  price: number;
  promoPrice: number | null;
  stock: number;
  status: ProductStatus;
  // Optional -- the Owner-facing create/edit form never sets this (a new
  // product just starts "published", same as the column's own DB
  // default), only a caller that already knows the right value up front
  // (e.g. lazada-product-import.ts, mapping Lazada's Active/InActive)
  // needs to pass it explicitly.
  lifecycleStatus?: ProductLifecycleStatus;
  emoji: string;
  description: string | null;
  images: string[];
  fdaRegistrationNumber: string | null;
  videoUrl: string | null;
  barcode: string | null;
  packageWeight: number | null;
  packageWeightUnit: PackageWeightUnit;
  codEnabled: boolean;
};

export type CreateProductResult =
  | { ok: true; product: Product }
  | { ok: false; error: "duplicate_sku" };

export async function createProduct(
  tenantId: number,
  input: ProductInput,
): Promise<CreateProductResult> {
  try {
    const result = await db.query<ProductRow>(
      `
        INSERT INTO products (
          tenant_id, sku, name, category, price, promo_price, stock,
          status, lifecycle_status, emoji, description, images,
          fda_registration_number, video_url, barcode, package_weight,
          package_weight_unit, cod_enabled
        )
        VALUES (
          $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14,
          $15, $16, $17, $18
        )
        RETURNING ${PRODUCT_COLUMNS};
      `,
      [
        tenantId,
        input.sku,
        input.name,
        input.category,
        input.price,
        input.promoPrice,
        input.stock,
        input.status,
        input.lifecycleStatus ?? "published",
        input.emoji,
        input.description,
        input.images,
        input.fdaRegistrationNumber,
        input.videoUrl,
        input.barcode,
        input.packageWeight,
        input.packageWeightUnit,
        input.codEnabled,
      ],
    );

    return { ok: true, product: mapRow(result.rows[0]) };
  } catch (error) {
    if (
      error instanceof Error &&
      "code" in error &&
      (error as { code: string }).code === "23505"
    ) {
      return { ok: false, error: "duplicate_sku" };
    }

    throw error;
  }
}

export type UpdateProductResult =
  | { ok: true; product: Product }
  | { ok: false; error: "not_found" | "duplicate_sku" };

export async function updateProduct(
  tenantId: number,
  productId: number,
  input: ProductInput,
): Promise<UpdateProductResult> {
  try {
    const result = await db.query<ProductRow>(
      `
        UPDATE products
        SET
          sku = $3,
          name = $4,
          category = $5,
          price = $6,
          promo_price = $7,
          stock = $8,
          status = $9,
          emoji = $10,
          description = $11,
          images = $12,
          fda_registration_number = $13,
          video_url = $14,
          barcode = $15,
          package_weight = $16,
          package_weight_unit = $17,
          cod_enabled = $18,
          updated_at = NOW()
        WHERE id = $1 AND tenant_id = $2
        RETURNING ${PRODUCT_COLUMNS};
      `,
      [
        productId,
        tenantId,
        input.sku,
        input.name,
        input.category,
        input.price,
        input.promoPrice,
        input.stock,
        input.status,
        input.emoji,
        input.description,
        input.images,
        input.fdaRegistrationNumber,
        input.videoUrl,
        input.barcode,
        input.packageWeight,
        input.packageWeightUnit,
        input.codEnabled,
      ],
    );

    const row = result.rows[0];

    if (!row) {
      return { ok: false, error: "not_found" };
    }

    return { ok: true, product: mapRow(row) };
  } catch (error) {
    if (
      error instanceof Error &&
      "code" in error &&
      (error as { code: string }).code === "23505"
    ) {
      return { ok: false, error: "duplicate_sku" };
    }

    throw error;
  }
}

// Separate from updateProduct/ProductInput on purpose -- changing which
// lifecycle tab a product sits under (Round 6 Products status tabs) is a
// one-field action from the list page, not a full form re-submission.
export async function updateProductLifecycleStatus(
  tenantId: number,
  productId: number,
  lifecycleStatus: ProductLifecycleStatus,
): Promise<Product | null> {
  const result = await db.query<ProductRow>(
    `
      UPDATE products
      SET lifecycle_status = $3, updated_at = NOW()
      WHERE id = $1 AND tenant_id = $2
      RETURNING ${PRODUCT_COLUMNS};
    `,
    [productId, tenantId, lifecycleStatus],
  );

  const row = result.rows[0];

  return row ? mapRow(row) : null;
}

const MAX_SKU_LENGTH = 50;
const MAX_EMOJI_LENGTH = 8;
const MAX_DESCRIPTION_LENGTH = 2000;
const MAX_PRICE = 100_000_000;
const MAX_STOCK = 1_000_000_000;
const MAX_FDA_NUMBER_LENGTH = 100;
const MAX_PACKAGE_WEIGHT = 1_000_000;

function parseImagesInput(value: unknown): string[] | string {
  if (value === undefined) {
    return [];
  }

  if (
    !Array.isArray(value) ||
    !value.every((entry) => typeof entry === "string")
  ) {
    return "รูปภาพสินค้าไม่ถูกต้อง";
  }

  if (value.length > MAX_PRODUCT_IMAGES) {
    return `เพิ่มรูปภาพได้สูงสุด ${MAX_PRODUCT_IMAGES} รูป`;
  }

  return value;
}

export function parseProductInput(
  body: Record<string, unknown>,
): ProductInput | string {
  const sku =
    typeof body.sku === "string" ? body.sku.trim() : "";
  const name =
    typeof body.name === "string" ? body.name.trim() : "";
  const category =
    typeof body.category === "string" ? body.category.trim() : "";
  const emoji =
    typeof body.emoji === "string" && body.emoji.trim().length > 0
      ? body.emoji.trim()
      : "📦";
  const description =
    typeof body.description === "string" &&
    body.description.trim().length > 0
      ? body.description.trim()
      : null;
  const fdaRegistrationNumber =
    typeof body.fdaRegistrationNumber === "string" &&
    body.fdaRegistrationNumber.trim().length > 0
      ? body.fdaRegistrationNumber.trim()
      : null;
  const videoUrl =
    typeof body.videoUrl === "string" && body.videoUrl.trim().length > 0
      ? body.videoUrl.trim()
      : null;

  if (!sku || sku.length > MAX_SKU_LENGTH) {
    return "กรุณาระบุ SKU (ไม่เกิน 50 ตัวอักษร)";
  }

  if (!name) {
    return "กรุณาระบุชื่อสินค้า";
  }

  if (!isProductCategory(category)) {
    return "กรุณาเลือกหมวดหมู่สินค้า";
  }

  if (emoji.length > MAX_EMOJI_LENGTH) {
    return "อีโมจิยาวเกินไป";
  }

  if (description && description.length > MAX_DESCRIPTION_LENGTH) {
    return "รายละเอียดสินค้ายาวเกินไป (ไม่เกิน 2000 ตัวอักษร)";
  }

  if (
    fdaRegistrationNumber &&
    fdaRegistrationNumber.length > MAX_FDA_NUMBER_LENGTH
  ) {
    return "เลขจดแจ้ง อ.ย. ยาวเกินไป";
  }

  const images = parseImagesInput(body.images);

  if (typeof images === "string") {
    return images;
  }

  const price =
    typeof body.price === "number" ? body.price : Number(body.price);

  if (
    !Number.isFinite(price) ||
    price < 0 ||
    price > MAX_PRICE
  ) {
    return "ราคาไม่ถูกต้อง";
  }

  const promoPrice =
    body.promoPrice === null || body.promoPrice === undefined
      ? null
      : typeof body.promoPrice === "number"
        ? body.promoPrice
        : Number(body.promoPrice);

  if (
    promoPrice !== null &&
    (!Number.isFinite(promoPrice) || promoPrice < 0 || promoPrice > MAX_PRICE)
  ) {
    return "ราคาโปรโมชั่นไม่ถูกต้อง";
  }

  const stock =
    typeof body.stock === "number" ? body.stock : Number(body.stock);

  if (
    !Number.isFinite(stock) ||
    !Number.isInteger(stock) ||
    stock < 0 ||
    stock > MAX_STOCK
  ) {
    return "จำนวนสต็อกไม่ถูกต้อง";
  }

  if (!isProductStatus(body.status)) {
    return "สถานะไม่ถูกต้อง";
  }

  const barcode =
    typeof body.barcode === "string" && body.barcode.trim().length > 0
      ? body.barcode.trim()
      : null;

  if (barcode && barcode.length > MAX_SKU_LENGTH) {
    return "Barcode ยาวเกินไป";
  }

  const packageWeight =
    body.packageWeight === null || body.packageWeight === undefined
      ? null
      : typeof body.packageWeight === "number"
        ? body.packageWeight
        : Number(body.packageWeight);

  if (
    packageWeight !== null &&
    (!Number.isFinite(packageWeight) ||
      packageWeight < 0 ||
      packageWeight > MAX_PACKAGE_WEIGHT)
  ) {
    return "น้ำหนักพัสดุไม่ถูกต้อง";
  }

  const packageWeightUnit = isPackageWeightUnit(body.packageWeightUnit)
    ? body.packageWeightUnit
    : "gram";

  const codEnabled = body.codEnabled === true;

  return {
    sku,
    name,
    category,
    price,
    promoPrice,
    stock,
    status: body.status,
    emoji,
    description,
    images,
    fdaRegistrationNumber,
    videoUrl,
    barcode,
    packageWeight,
    packageWeightUnit,
    codEnabled,
  };
}

export type ProductStats = {
  total: number;
  onSale: number;
  offSale: number;
  low: number;
  out: number;
};

export function computeProductStats(
  products: Product[],
): ProductStats {
  // Soft-deleted products (lifecycleStatus "deleted") are kept in the
  // table listing (ProductListView shows them via their own lifecycle-
  // status control) but aren't part of the active catalog anymore, so
  // every stat card count here excludes them.
  const active = products.filter((p) => p.lifecycleStatus !== "deleted");

  return {
    total: active.length,
    onSale: active.filter((p) => p.status === "good").length,
    offSale: active.filter((p) => p.status === "neutral").length,
    low: active.filter((p) => p.status === "warning").length,
    out: active.filter((p) => p.status === "critical").length,
  };
}

type ProductVariantRow = {
  id: string;
  tenant_id: string;
  product_id: string;
  option_label: string;
  option_value: string;
  sku: string;
  price: string;
  promo_price: string | null;
  stock: number;
  status: ProductStatus;
  barcode: string | null;
  created_at: string;
  updated_at: string;
};

function mapVariantRow(row: ProductVariantRow): ProductVariant {
  return {
    id: Number(row.id),
    tenantId: Number(row.tenant_id),
    productId: Number(row.product_id),
    optionLabel: row.option_label,
    optionValue: row.option_value,
    sku: row.sku,
    status: row.status,
    price: Number(row.price),
    promoPrice: row.promo_price === null ? null : Number(row.promo_price),
    stock: row.stock,
    barcode: row.barcode,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const PRODUCT_VARIANT_COLUMNS = `
  id, tenant_id, product_id, option_label, option_value, sku, price,
  promo_price, stock, status, barcode, created_at, updated_at
`;

export async function listProductVariants(
  tenantId: number,
  productId: number,
): Promise<ProductVariant[]> {
  const result = await db.query<ProductVariantRow>(
    `
      SELECT ${PRODUCT_VARIANT_COLUMNS}
      FROM product_variants
      WHERE tenant_id = $1 AND product_id = $2
      ORDER BY created_at ASC;
    `,
    [tenantId, productId],
  );

  return result.rows.map(mapVariantRow);
}

// One batched query for however many products the list page has (up to
// however many `products` returns, never one query per row) -- same
// grouping shape as commerce.ts's listCommerceProducts(). Backs
// ProductListView's multi-SKU column + expand row: until the Lazada
// import (2026-08-13), no product ever had more than a couple of
// variants, so this path was effectively untested at real scale.
export async function listProductVariantsByProductIds(
  tenantId: number,
  productIds: number[],
): Promise<Record<number, ProductVariant[]>> {
  if (productIds.length === 0) {
    return {};
  }

  const result = await db.query<ProductVariantRow>(
    `
      SELECT ${PRODUCT_VARIANT_COLUMNS}
      FROM product_variants
      WHERE tenant_id = $1 AND product_id = ANY($2::bigint[])
      ORDER BY created_at ASC;
    `,
    [tenantId, productIds],
  );

  const byProductId: Record<number, ProductVariant[]> = {};

  for (const row of result.rows) {
    const variant = mapVariantRow(row);

    (byProductId[variant.productId] ??= []).push(variant);
  }

  return byProductId;
}

export type CreateProductVariantResult =
  | { ok: true; variant: ProductVariant }
  | { ok: false; error: "duplicate_sku" | "product_not_found" };

export async function createProductVariant(
  tenantId: number,
  productId: number,
  input: ProductVariantInput,
): Promise<CreateProductVariantResult> {
  const product = await getProduct(tenantId, productId);

  if (!product) {
    return { ok: false, error: "product_not_found" };
  }

  try {
    const result = await db.query<ProductVariantRow>(
      `
        INSERT INTO product_variants (
          tenant_id, product_id, option_label, option_value, sku,
          price, promo_price, stock, status, barcode
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
        RETURNING ${PRODUCT_VARIANT_COLUMNS};
      `,
      [
        tenantId,
        productId,
        input.optionLabel,
        input.optionValue,
        input.sku,
        input.price,
        input.promoPrice,
        input.stock,
        input.status ?? "good",
        input.barcode,
      ],
    );

    return { ok: true, variant: mapVariantRow(result.rows[0]) };
  } catch (error) {
    if (
      error instanceof Error &&
      "code" in error &&
      (error as { code: string }).code === "23505"
    ) {
      return { ok: false, error: "duplicate_sku" };
    }

    throw error;
  }
}

export type UpdateProductVariantResult =
  | { ok: true; variant: ProductVariant }
  | { ok: false; error: "not_found" | "duplicate_sku" };

export async function updateProductVariant(
  tenantId: number,
  productId: number,
  variantId: number,
  input: ProductVariantInput,
): Promise<UpdateProductVariantResult> {
  try {
    const result = await db.query<ProductVariantRow>(
      `
        UPDATE product_variants
        SET
          option_label = $4,
          option_value = $5,
          sku = $6,
          price = $7,
          promo_price = $8,
          stock = $9,
          barcode = $10,
          updated_at = NOW()
        WHERE id = $1 AND tenant_id = $2 AND product_id = $3
        RETURNING ${PRODUCT_VARIANT_COLUMNS};
      `,
      [
        variantId,
        tenantId,
        productId,
        input.optionLabel,
        input.optionValue,
        input.sku,
        input.price,
        input.promoPrice,
        input.stock,
        input.barcode,
      ],
    );

    const row = result.rows[0];

    if (!row) {
      return { ok: false, error: "not_found" };
    }

    return { ok: true, variant: mapVariantRow(row) };
  } catch (error) {
    if (
      error instanceof Error &&
      "code" in error &&
      (error as { code: string }).code === "23505"
    ) {
      return { ok: false, error: "duplicate_sku" };
    }

    throw error;
  }
}

export async function deleteProductVariant(
  tenantId: number,
  productId: number,
  variantId: number,
): Promise<boolean> {
  const result = await db.query(
    `
      DELETE FROM product_variants
      WHERE id = $1 AND tenant_id = $2 AND product_id = $3;
    `,
    [variantId, tenantId, productId],
  );

  return (result.rowCount ?? 0) > 0;
}
