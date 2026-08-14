import {
  getLazadaShopSyncContext,
  getProductIdByExternalListing,
  updateShopCredentials,
  upsertProductShopListing,
} from "@/lib/commerce";
import type { ListingStatus } from "@/lib/commerce-types";
import { db } from "@/lib/db";
import {
  extractLazadaCountry,
  fetchLazadaProducts,
  refreshAccessToken,
  type LazadaProductRow,
  type LazadaProductSkuRow,
  type LazadaTokenResponse,
} from "@/lib/lazada-open-platform";
import { saveMediaFile } from "@/lib/media-storage";
import { createProduct, createProductVariant, type ProductInput } from "@/lib/owner-products";
import {
  MAX_PRODUCT_IMAGES,
  type ProductCategory,
  type ProductLifecycleStatus,
  type ProductStatus,
} from "@/lib/product-types";

const PRODUCTS_PAGE_SIZE = 50;

// Owner's whole current Lazada catalog (shop id=9, confirmed 2026-08-13)
// is one product line (haircare) with no primary_category mapping to our
// fixed PRODUCT_CATEGORY_VALUES enum (Lazada's primary_category is a
// numeric id from its own taxonomy, e.g. 9020, that has no local
// counterpart) -- picking one sensible default rather than inventing a
// numeric-id mapping table for a single-category catalog. Exposed as a
// parameter (not hardcoded inline) so a future multi-category seller can
// override it without a code change.
const DEFAULT_IMPORT_CATEGORY: ProductCategory = "ความงามและสุขภาพ";

const MAX_DESCRIPTION_LENGTH = 2000;

function stripHtml(html: string): string {
  return html
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

function mapLazadaStatusToListingStatus(status: string | undefined): ListingStatus {
  if (status === "Active") return "active";
  if (status === "InActive") return "disabled";
  return "draft";
}

function mapLazadaStatusToLifecycleStatus(
  status: string | undefined,
): ProductLifecycleStatus {
  if (status === "Active") return "published";
  if (status === "InActive") return "closed";
  return "draft";
}

// No sales-velocity data exists to derive stock-health from (see
// computeProductStats' own note in owner-products.ts) -- these thresholds
// are a plain, documented judgment call, same spirit as the emoji
// fallback: 0 = critical (out), <=20 = warning (low), else good. Visible
// per-item in the dry-run plan for review before anything is written.
function deriveProductStatus(totalStock: number): ProductStatus {
  if (totalStock <= 0) return "critical";
  if (totalStock <= 20) return "warning";
  return "good";
}

function skuOptionFromSaleProp(
  saleProp: Record<string, string> | undefined,
): { optionLabel: string; optionValue: string } {
  const entries = Object.entries(saleProp ?? {}).filter(([, v]) => v.trim());

  if (entries.length === 0) {
    return { optionLabel: "ตัวเลือก", optionValue: "ตัวเลือกเดียว" };
  }

  return {
    optionLabel: entries.map(([k]) => k.trim()).join(", "),
    optionValue: entries.map(([, v]) => v.trim()).join(", "),
  };
}

export type PlannedVariant = {
  sellerSku: string;
  skuId: number;
  optionLabel: string;
  optionValue: string;
  price: number;
  promoPrice: number | null;
  stock: number;
  // Set once matched against an existing product_variants row (by
  // lazada_sku_id first, sku text second) -- null means this variant will
  // be a brand-new row (INSERT), even if the parent product already
  // exists (Lazada added a SKU to an item since the last import).
  existingVariantId: number | null;
  // Set when this specific SKU collides with either an unrelated local
  // row or another SKU earlier in this same Lazada catalog (confirmed
  // real on shop id=9 -- the seller reuses a SellerSku code across a
  // standalone listing and as one option inside a separate "choose your
  // combo" listing). Only this one variant is skipped at execute time,
  // not the whole parent item.
  collision: string | null;
};

export type PlannedItem = {
  itemId: number;
  name: string;
  description: string;
  lazadaStatus: string | undefined;
  images: string[];
  hasVariants: boolean;
  // Only set when hasVariants is false.
  singleSku: PlannedVariant | null;
  // Only set when hasVariants is true.
  variants: PlannedVariant[];
  category: ProductCategory;
  lifecycleStatus: ProductLifecycleStatus;
  listingStatus: ListingStatus;
  derivedStatus: ProductStatus;
  totalStock: number;
  displayPrice: number;
  action: "create" | "update";
  existingProductId: number | null;
  // Set (and `action`/matching above ignored at execute time) when this
  // item's intended SKU collides with an unrelated, not-yet-Lazada-linked
  // local product/variant -- surfaced so the Owner can resolve the
  // conflict by hand rather than the import silently overwriting or
  // erroring on a real duplicate-SKU constraint mid-run.
  skuCollision: string | null;
};

export type ImportPlan = {
  tenantId: number;
  shopId: number;
  totalLazadaProducts: number;
  items: PlannedItem[];
  summary: {
    toCreateProducts: number;
    toUpdateProducts: number;
    toCreateVariants: number;
    toUpdateVariants: number;
    totalImageUrls: number;
    skuCollisions: number;
  };
};

async function findUnlinkedSkuCollision(
  tenantId: number,
  sku: string,
): Promise<string | null> {
  const result = await db.query<{ source: string }>(
    `
      SELECT 'products' AS source FROM products
      WHERE tenant_id = $1 AND sku = $2
      UNION ALL
      SELECT 'product_variants' AS source FROM product_variants
      WHERE tenant_id = $1 AND sku = $2 AND lazada_sku_id IS NULL;
    `,
    [tenantId, sku],
  );

  const row = result.rows[0];

  return row
    ? `SKU "${sku}" already exists on an unrelated local ${row.source === "products" ? "product" : "variant"}`
    : null;
}

/**
 * Reactive refresh, same shape as commerce-sync.ts's callWithRefresh --
 * duplicated rather than shared since the two live in different sync
 * domains (orders vs. products) and the wrapper is small.
 */
function makeCallWithRefresh(
  shopId: number,
  initialAccessToken: string,
  initialRefreshToken: string,
  country: string | undefined,
) {
  let accessToken = initialAccessToken;
  let refreshToken = initialRefreshToken;
  let hasRefreshed = false;

  async function callWithRefresh<T extends { code?: string; message?: string }>(
    attempt: (token: string) => Promise<T>,
  ): Promise<T> {
    let result = await attempt(accessToken);

    if (result.code && result.code !== "0" && !hasRefreshed) {
      console.warn(
        `lazada-product-import: shop ${shopId} API call failed (code=${result.code}, message=${result.message}), attempting token refresh`,
      );

      const refreshed = await refreshAccessToken({ refreshToken, country });

      accessToken = refreshed.accessToken;
      refreshToken = refreshed.refreshToken;
      hasRefreshed = true;

      await updateShopCredentials(shopId, JSON.stringify(refreshed.raw));

      result = await attempt(accessToken);
    }

    return result;
  }

  return callWithRefresh;
}

function buildPlannedVariant(sku: LazadaProductSkuRow): {
  variant: Omit<PlannedVariant, "existingVariantId" | "collision">;
} {
  const price = Number(sku.price ?? 0);
  const specialPrice =
    sku.special_price === undefined ? null : Number(sku.special_price);
  const { optionLabel, optionValue } = skuOptionFromSaleProp(sku.saleProp);

  return {
    variant: {
      sellerSku: sku.SellerSku?.trim() || `LZD-SKU-${sku.SkuId}`,
      skuId: sku.SkuId,
      optionLabel,
      optionValue,
      price,
      promoPrice:
        specialPrice !== null && Number.isFinite(specialPrice) && specialPrice < price
          ? specialPrice
          : null,
      stock: Number(sku.quantity ?? 0),
    },
  };
}

/**
 * Read-only: fetches the seller's full Lazada catalog and cross-checks it
 * against the local DB (existing links via product_shop_listings, SKU
 * collisions), but writes nothing. Used for both the dry-run report and
 * as the exact plan executeLazadaProductImportPlan() will carry out --
 * single source of truth so dry-run output can't drift from real
 * behavior.
 */
export async function planLazadaProductImport(
  tenantId: number,
  shopId: number,
  category: ProductCategory = DEFAULT_IMPORT_CATEGORY,
): Promise<ImportPlan> {
  const context = await getLazadaShopSyncContext(shopId);

  if (!context || context.tenantId !== tenantId || !context.credentials) {
    throw new Error(`Lazada shop ${shopId} has no stored credentials for tenant ${tenantId}`);
  }

  const raw = JSON.parse(context.credentials) as LazadaTokenResponse;

  if (!raw.access_token || !raw.refresh_token) {
    throw new Error(`Lazada shop ${shopId} credentials missing access_token/refresh_token`);
  }

  const country = extractLazadaCountry(raw);
  const callWithRefresh = makeCallWithRefresh(
    shopId,
    raw.access_token,
    raw.refresh_token,
    country,
  );

  const allProducts: LazadaProductRow[] = [];
  let offset = 0;
  let totalProducts = 0;

  for (;;) {
    const response = await callWithRefresh((accessToken) =>
      fetchLazadaProducts({
        accessToken,
        country,
        limit: PRODUCTS_PAGE_SIZE,
        offset,
      }),
    );

    if (response.code && response.code !== "0") {
      throw new Error(
        `Lazada /products/get failed (code=${response.code}, message=${response.message})`,
      );
    }

    const products = response.data?.products ?? [];
    totalProducts = response.data?.total_products ?? products.length;
    allProducts.push(...products);

    if (products.length < PRODUCTS_PAGE_SIZE || allProducts.length >= totalProducts) {
      break;
    }

    offset += PRODUCTS_PAGE_SIZE;
  }

  const items: PlannedItem[] = [];
  const summary = {
    toCreateProducts: 0,
    toUpdateProducts: 0,
    toCreateVariants: 0,
    toUpdateVariants: 0,
    totalImageUrls: 0,
    skuCollisions: 0,
  };

  // Claims a SKU wins by the order Lazada returned products in (first
  // item to use a given SellerSku gets it; every later item reusing that
  // exact code -- confirmed real on shop id=9, e.g. "BT2001" is both its
  // own standalone listing's SKU and one option inside a different
  // "choose your combo" listing -- collides and is skipped instead of
  // hitting products_tenant_sku_key/product_variants_tenant_sku_key at
  // write time). Tracked separately per table since the two unique
  // constraints don't share a namespace.
  const claimedProductSkus = new Map<string, number>();
  const claimedVariantSkus = new Map<string, number>();

  for (const product of allProducts) {
    const skus = product.skus ?? [];
    const hasVariants = skus.length > 1;
    const images = (product.images ?? []).slice(0, MAX_PRODUCT_IMAGES);
    const name =
      product.attributes?.name?.trim() || `Lazada item ${product.item_id}`;
    const description = product.attributes?.description
      ? stripHtml(product.attributes.description).slice(0, MAX_DESCRIPTION_LENGTH)
      : "";

    const existingProductId = await getProductIdByExternalListing(
      tenantId,
      shopId,
      String(product.item_id),
    );

    let skuCollision: string | null = null;
    let singleSku: PlannedVariant | null = null;
    const variants: PlannedVariant[] = [];
    let totalStock = 0;
    let displayPrice = 0;

    if (!hasVariants) {
      const built = buildPlannedVariant(skus[0] ?? { SkuId: product.item_id });

      if (!existingProductId) {
        skuCollision = await findUnlinkedSkuCollision(tenantId, built.variant.sellerSku);

        if (!skuCollision && claimedProductSkus.has(built.variant.sellerSku)) {
          skuCollision = `SKU "${built.variant.sellerSku}" is also used by Lazada item ${claimedProductSkus.get(built.variant.sellerSku)} in this same import`;
        }

        if (!skuCollision) {
          claimedProductSkus.set(built.variant.sellerSku, product.item_id);
        }
      }

      singleSku = {
        ...built.variant,
        existingVariantId: existingProductId,
        collision: skuCollision,
      };
      totalStock = singleSku.stock;
      displayPrice = singleSku.price;
    } else {
      let existingVariantRows: { id: number; sku: string; lazada_sku_id: string | null }[] = [];

      if (existingProductId) {
        const result = await db.query<{
          id: string;
          sku: string;
          lazada_sku_id: string | null;
        }>(
          `SELECT id, sku, lazada_sku_id FROM product_variants WHERE tenant_id = $1 AND product_id = $2;`,
          [tenantId, existingProductId],
        );
        existingVariantRows = result.rows.map((r) => ({
          id: Number(r.id),
          sku: r.sku,
          lazada_sku_id: r.lazada_sku_id,
        }));
      }

      for (const sku of skus) {
        const built = buildPlannedVariant(sku);
        const matched = existingVariantRows.find(
          (v) => v.lazada_sku_id === String(built.variant.skuId) || v.sku === built.variant.sellerSku,
        );

        let collision: string | null = null;

        if (!matched && !existingProductId) {
          collision = await findUnlinkedSkuCollision(tenantId, built.variant.sellerSku);

          if (!collision && claimedVariantSkus.has(built.variant.sellerSku)) {
            collision = `SKU "${built.variant.sellerSku}" is also used by Lazada item ${claimedVariantSkus.get(built.variant.sellerSku)} in this same import`;
          }

          if (!collision) {
            claimedVariantSkus.set(built.variant.sellerSku, product.item_id);
          }
        }

        variants.push({ ...built.variant, existingVariantId: matched?.id ?? null, collision });
        // Colliding variants are excluded from the product-level rollup --
        // they won't actually be written, so counting their stock/price
        // would overstate what the parent product ends up with.
        if (!collision) {
          totalStock += built.variant.stock;
        }
      }

      const writableVariants = variants.filter((v) => !v.collision);

      displayPrice = writableVariants.length
        ? Math.min(...writableVariants.map((v) => v.price))
        : 0;
    }

    summary.skuCollisions += variants.filter((v) => v.collision).length;

    if (skuCollision) {
      summary.skuCollisions += 1;
    } else if (existingProductId) {
      summary.toUpdateProducts += 1;
      summary.toCreateVariants += variants.filter(
        (v) => !v.collision && v.existingVariantId === null,
      ).length;
      summary.toUpdateVariants += variants.filter(
        (v) => !v.collision && v.existingVariantId !== null,
      ).length;
    } else {
      summary.toCreateProducts += 1;
      summary.toCreateVariants += variants.filter((v) => !v.collision).length;
    }

    summary.totalImageUrls += images.length;

    items.push({
      itemId: product.item_id,
      name,
      description,
      lazadaStatus: product.status,
      images,
      hasVariants,
      singleSku,
      variants,
      category,
      lifecycleStatus: mapLazadaStatusToLifecycleStatus(product.status),
      listingStatus: mapLazadaStatusToListingStatus(product.status),
      derivedStatus: deriveProductStatus(totalStock),
      totalStock,
      displayPrice,
      action: existingProductId ? "update" : "create",
      existingProductId,
      skuCollision,
    });
  }

  return {
    tenantId,
    shopId,
    totalLazadaProducts: totalProducts,
    items,
    summary,
  };
}

async function downloadAndStoreImages(
  tenantId: number,
  itemId: number,
  urls: string[],
): Promise<string[]> {
  const stored: string[] = [];

  for (const [index, url] of urls.entries()) {
    const response = await fetch(url);

    if (!response.ok) {
      console.warn(`lazada-product-import: image download failed (${response.status}): ${url}`);
      continue;
    }

    const buffer = Buffer.from(await response.arrayBuffer());
    const extension = url.split(".").pop()?.split("?")[0]?.toLowerCase() || "jpg";

    const saved = await saveMediaFile({
      subdirectory: `products/${tenantId}/image`,
      filename: `lazada-${itemId}-${index}.${extension}`,
      data: buffer,
    });

    stored.push(saved.url);
  }

  return stored;
}

function baseProductInput(
  item: PlannedItem,
  sku: string,
  price: number,
  promoPrice: number | null,
  stock: number,
  images: string[],
): ProductInput {
  return {
    sku,
    name: item.name.trim(),
    category: item.category,
    price,
    promoPrice,
    stock,
    status: item.derivedStatus,
    lifecycleStatus: item.lifecycleStatus,
    emoji: "📦",
    description: item.description || null,
    images,
    fdaRegistrationNumber: null,
    videoUrl: null,
    barcode: null,
    packageWeight: null,
    packageWeightUnit: "gram",
    codEnabled: false,
  };
}

export type ImportExecutionResult = {
  productsCreated: number;
  productsUpdated: number;
  variantsCreated: number;
  variantsUpdated: number;
  itemsSkipped: { itemId: number; reason: string }[];
};

/**
 * Executes a plan built by planLazadaProductImport() -- real writes.
 * Re-fetches nothing from Lazada; operates purely on what the plan
 * already captured, so what was shown in the dry run is exactly what
 * gets written.
 */
export async function executeLazadaProductImportPlan(
  plan: ImportPlan,
): Promise<ImportExecutionResult> {
  const result: ImportExecutionResult = {
    productsCreated: 0,
    productsUpdated: 0,
    variantsCreated: 0,
    variantsUpdated: 0,
    itemsSkipped: [],
  };

  for (const item of plan.items) {
    if (item.skuCollision) {
      result.itemsSkipped.push({ itemId: item.itemId, reason: item.skuCollision });
      continue;
    }

    if (item.action === "create") {
      const images = await downloadAndStoreImages(plan.tenantId, item.itemId, item.images);

      let productId: number;

      if (!item.hasVariants && item.singleSku) {
        const created = await createProduct(
          plan.tenantId,
          baseProductInput(
            item,
            item.singleSku.sellerSku,
            item.singleSku.price,
            item.singleSku.promoPrice,
            item.singleSku.stock,
            images,
          ),
        );

        if (!created.ok) {
          result.itemsSkipped.push({
            itemId: item.itemId,
            reason: `duplicate SKU "${item.singleSku.sellerSku}" at write time`,
          });
          continue;
        }

        productId = created.product.id;
        result.productsCreated += 1;
      } else {
        // Multi-SKU item: parent row gets a synthesized, guaranteed-unique
        // SKU (none of the real SellerSkus are "spent" here -- each one
        // goes on its own product_variants row below instead, which is
        // what fillMissingItemImages()/order matching actually joins
        // against).
        const created = await createProduct(
          plan.tenantId,
          baseProductInput(
            item,
            `LZD-${item.itemId}`,
            item.displayPrice,
            null,
            item.totalStock,
            images,
          ),
        );

        if (!created.ok) {
          result.itemsSkipped.push({
            itemId: item.itemId,
            reason: `duplicate synthesized SKU "LZD-${item.itemId}" at write time`,
          });
          continue;
        }

        productId = created.product.id;
        result.productsCreated += 1;

        for (const variant of item.variants) {
          if (variant.collision) {
            result.itemsSkipped.push({
              itemId: item.itemId,
              reason: `variant SKU "${variant.sellerSku}": ${variant.collision}`,
            });
            continue;
          }

          const createdVariant = await createProductVariant(plan.tenantId, productId, {
            optionLabel: variant.optionLabel,
            optionValue: variant.optionValue,
            sku: variant.sellerSku,
            price: variant.price,
            promoPrice: variant.promoPrice,
            stock: variant.stock,
            status: deriveProductStatus(variant.stock),
            barcode: null,
          });

          if (!createdVariant.ok) {
            result.itemsSkipped.push({
              itemId: item.itemId,
              reason: `duplicate variant SKU "${variant.sellerSku}" at write time`,
            });
            continue;
          }

          await db.query(
            `UPDATE product_variants SET lazada_sku_id = $1 WHERE id = $2;`,
            [variant.skuId, createdVariant.variant.id],
          );

          result.variantsCreated += 1;
        }
      }

      await upsertProductShopListing(plan.tenantId, {
        productId,
        shopId: plan.shopId,
        status: item.listingStatus,
        externalListingId: String(item.itemId),
      });
    } else if (item.existingProductId) {
      const productId = item.existingProductId;

      // Update path deliberately does NOT touch images -- re-downloading
      // and re-storing on every re-run would grow media-storage
      // unboundedly for something that rarely changes. Price/stock/name
      // are exactly what the spec asked this path to keep current.
      if (!item.hasVariants && item.singleSku) {
        await db.query(
          `
            UPDATE products
            SET name = $3, price = $4, promo_price = $5, stock = $6,
                status = $7, lifecycle_status = $8, updated_at = NOW()
            WHERE id = $1 AND tenant_id = $2;
          `,
          [
            productId,
            plan.tenantId,
            item.name.trim(),
            item.singleSku.price,
            item.singleSku.promoPrice,
            item.singleSku.stock,
            item.derivedStatus,
            item.lifecycleStatus,
          ],
        );
      } else {
        await db.query(
          `
            UPDATE products
            SET name = $3, price = $4, stock = $5, status = $6,
                lifecycle_status = $7, updated_at = NOW()
            WHERE id = $1 AND tenant_id = $2;
          `,
          [
            productId,
            plan.tenantId,
            item.name.trim(),
            item.displayPrice,
            item.totalStock,
            item.derivedStatus,
            item.lifecycleStatus,
          ],
        );

        for (const variant of item.variants) {
          if (variant.existingVariantId) {
            await db.query(
              `
                UPDATE product_variants
                SET option_label = $3, option_value = $4, price = $5,
                    promo_price = $6, stock = $7, status = $8,
                    lazada_sku_id = $9, updated_at = NOW()
                WHERE id = $1 AND tenant_id = $2;
              `,
              [
                variant.existingVariantId,
                plan.tenantId,
                variant.optionLabel,
                variant.optionValue,
                variant.price,
                variant.promoPrice,
                variant.stock,
                deriveProductStatus(variant.stock),
                variant.skuId,
              ],
            );
            result.variantsUpdated += 1;
          } else if (variant.collision) {
            result.itemsSkipped.push({
              itemId: item.itemId,
              reason: `variant SKU "${variant.sellerSku}": ${variant.collision}`,
            });
          } else {
            const createdVariant = await createProductVariant(plan.tenantId, productId, {
              optionLabel: variant.optionLabel,
              optionValue: variant.optionValue,
              sku: variant.sellerSku,
              price: variant.price,
              promoPrice: variant.promoPrice,
              stock: variant.stock,
              status: deriveProductStatus(variant.stock),
              barcode: null,
            });

            if (createdVariant.ok) {
              await db.query(
                `UPDATE product_variants SET lazada_sku_id = $1 WHERE id = $2;`,
                [variant.skuId, createdVariant.variant.id],
              );
              result.variantsCreated += 1;
            } else {
              result.itemsSkipped.push({
                itemId: item.itemId,
                reason: `duplicate variant SKU "${variant.sellerSku}" at write time`,
              });
            }
          }
        }
      }

      await upsertProductShopListing(plan.tenantId, {
        productId,
        shopId: plan.shopId,
        status: item.listingStatus,
        externalListingId: String(item.itemId),
      });

      result.productsUpdated += 1;
    }
  }

  return result;
}

