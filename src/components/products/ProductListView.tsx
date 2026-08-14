"use client";

import Link from "next/link";
import { Fragment, useState } from "react";

import ProductStatusBadge, {
  PRODUCT_STATUS_LABELS,
} from "@/components/products/ProductStatusBadge";
import {
  productThumbColor,
  PRODUCT_LIFECYCLE_STATUS_LABEL,
  PRODUCT_LIFECYCLE_STATUS_VALUES,
  type Product,
  type ProductLifecycleStatus,
  type ProductStatus,
  type ProductVariant,
} from "@/lib/product-types";

type StatusFilter = ProductStatus | "all";
type LifecycleFilter = ProductLifecycleStatus | "all";

const LIFECYCLE_TABS: { key: LifecycleFilter; label: string }[] = [
  { key: "all", label: "ทั้งหมด" },
  ...PRODUCT_LIFECYCLE_STATUS_VALUES.map((status) => ({
    key: status,
    label: PRODUCT_LIFECYCLE_STATUS_LABEL[status],
  })),
];

const STATUS_CARDS: {
  key: StatusFilter;
  label: string;
  icon: string;
  valueClassName: string;
  iconBoxClassName: string;
  count: (stats: {
    total: number;
    onSale: number;
    offSale: number;
    low: number;
    out: number;
  }) => number;
}[] = [
  {
    key: "all",
    label: "สินค้าทั้งหมด",
    icon: "◇",
    valueClassName: "text-owner-ink",
    iconBoxClassName: "bg-owner-brand-soft text-owner-brand-dark",
    count: (stats) => stats.total,
  },
  {
    key: "good",
    label: PRODUCT_STATUS_LABELS.good,
    icon: "✓",
    valueClassName: "text-owner-ink",
    iconBoxClassName: "bg-owner-good-bg text-owner-good",
    count: (stats) => stats.onSale,
  },
  {
    key: "neutral",
    label: PRODUCT_STATUS_LABELS.neutral,
    icon: "⏸",
    valueClassName: "text-owner-ink",
    iconBoxClassName: "bg-owner-plane text-owner-muted",
    count: (stats) => stats.offSale,
  },
  {
    key: "warning",
    label: PRODUCT_STATUS_LABELS.warning,
    icon: "⚠",
    valueClassName: "text-owner-warning",
    iconBoxClassName: "bg-owner-warning-bg text-owner-warning",
    count: (stats) => stats.low,
  },
  {
    key: "critical",
    label: PRODUCT_STATUS_LABELS.critical,
    icon: "✕",
    valueClassName: "text-owner-critical",
    iconBoxClassName: "bg-owner-critical-bg text-owner-critical",
    count: (stats) => stats.out,
  },
];

function formatPrice(price: number): string {
  return `${price.toLocaleString("th-TH")} บาท`;
}

// A bare effective-price number reads as just "the price" -- nothing
// distinguished a discounted 590 บาท from a regular 590 บาท, which is
// almost certainly why the Owner reported the promo "wasn't showing"
// even though the underlying number was already correct (2026-08-14).
// Struck-through regular price + the real selling price next to it,
// matching the common e-commerce convention, makes the discount visible
// at a glance instead of only being computable from the number itself.
function PriceCell({
  price,
  promoPrice,
}: {
  price: number;
  promoPrice: number | null;
}) {
  const hasPromo = promoPrice !== null && promoPrice < price;

  if (!hasPromo) {
    return <>{formatPrice(price)}</>;
  }

  return (
    <span className="flex flex-wrap items-baseline gap-1.5">
      <span className="text-owner-muted line-through">
        {formatPrice(price)}
      </span>
      <span className="font-semibold text-owner-critical">
        {formatPrice(promoPrice)}
      </span>
    </span>
  );
}

export default function ProductListView({
  products,
  stats,
  variantsByProductId,
}: {
  products: Product[];
  stats: {
    total: number;
    onSale: number;
    offSale: number;
    low: number;
    out: number;
  };
  variantsByProductId: Record<number, ProductVariant[]>;
}) {
  const [allProducts, setAllProducts] = useState(products);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [lifecycleFilter, setLifecycleFilter] =
    useState<LifecycleFilter>("all");
  const [updatingId, setUpdatingId] = useState<number | null>(null);
  const [expandedIds, setExpandedIds] = useState<Set<number>>(new Set());
  // Only products.images URLs are ever put here -- our own /media/... files
  // saved by saveMediaFile(), confirmed real at import time. Tracked so a
  // broken/missing file falls back to the emoji placeholder instead of a
  // broken-image icon, without needing to HEAD-check every thumbnail up
  // front.
  const [brokenImageIds, setBrokenImageIds] = useState<Set<number>>(
    new Set(),
  );

  function toggleExpanded(productId: number) {
    setExpandedIds((current) => {
      const next = new Set(current);

      if (next.has(productId)) {
        next.delete(productId);
      } else {
        next.add(productId);
      }

      return next;
    });
  }

  const filteredProducts = allProducts.filter(
    (product) =>
      (statusFilter === "all" || product.status === statusFilter) &&
      (lifecycleFilter === "all" ||
        product.lifecycleStatus === lifecycleFilter),
  );

  async function handleLifecycleChange(
    productId: number,
    lifecycleStatus: ProductLifecycleStatus,
  ) {
    setUpdatingId(productId);

    try {
      const response = await fetch(
        `/api/app/products/${productId}/lifecycle-status`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ lifecycleStatus }),
        },
      );

      if (!response.ok) {
        return;
      }

      setAllProducts((prev) =>
        prev.map((product) =>
          product.id === productId
            ? { ...product, lifecycleStatus }
            : product,
        ),
      );
    } finally {
      setUpdatingId(null);
    }
  }

  return (
    <div>
      <div className="mb-4 flex flex-wrap gap-2">
        {LIFECYCLE_TABS.map((option) => (
          <button
            key={option.key}
            type="button"
            onClick={() => setLifecycleFilter(option.key)}
            className={[
              "rounded-full border px-3.5 py-1.5 text-[12.5px] font-semibold",
              lifecycleFilter === option.key
                ? "border-owner-brand bg-owner-brand text-white"
                : "border-owner-border text-owner-ink-2",
            ].join(" ")}
          >
            {option.label}
          </button>
        ))}
      </div>

      {/* "สถานะสต็อก" (stock quantity) is deliberately a separate concept
          from "สถานะการขาย" (the per-row listing-state dropdown below,
          driven by lifecycleStatus) -- this header exists so the two
          don't read as the same thing at a glance (2026-08-13, Owner
          feedback: they'd been conflated). */}
      <div className="mb-2 text-[13px] font-bold text-owner-ink">
        สถานะสต็อก
      </div>
      <div className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {STATUS_CARDS.map((card) => (
          <button
            key={card.key}
            type="button"
            onClick={() => setStatusFilter(card.key)}
            className={[
              "flex items-center gap-3 rounded-[15px] border bg-owner-surface p-4 text-left shadow-[0_10px_30px_rgba(16,25,54,0.04)] hover:shadow-[0_0_0_2px_var(--color-owner-brand-soft)]",
              statusFilter === card.key
                ? "border-owner-brand"
                : "border-owner-border",
            ].join(" ")}
          >
            <span
              className={[
                "flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-[11px] text-[15px]",
                card.iconBoxClassName,
              ].join(" ")}
            >
              {card.icon}
            </span>
            <span>
              <span className="block text-[11.5px] text-owner-ink-2">
                {card.label}
              </span>
              <span
                className={[
                  "block text-[23px] font-bold leading-none",
                  card.valueClassName,
                ].join(" ")}
              >
                {card.count(stats)}
              </span>
            </span>
          </button>
        ))}
      </div>

      <div className="rounded-[18px] border border-owner-border bg-owner-surface px-5 py-5 shadow-[0_10px_30px_rgba(16,25,54,0.04)] sm:px-6 sm:py-6">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-y-2">
          <div>
            <div className="text-[15px] font-bold text-owner-ink">
              สินค้า / เมนู
            </div>
            <div className="text-[12.5px] text-owner-ink-2">
              คลิกชื่อสินค้าเพื่อดูรายละเอียดและแก้ไข
              {statusFilter !== "all" ? (
                <>
                  {" "}
                  ·{" "}
                  <button
                    type="button"
                    onClick={() => setStatusFilter("all")}
                    className="font-semibold text-owner-brand-dark hover:underline"
                  >
                    ล้างตัวกรอง
                  </button>
                </>
              ) : null}
            </div>
          </div>

          <Link
            href="/app/products/new"
            prefetch={false}
            className="inline-flex min-h-10 items-center justify-center rounded-[10px] bg-owner-brand px-4 text-[13px] font-bold text-white hover:bg-owner-brand-dark"
          >
            + เพิ่มสินค้า
          </Link>
        </div>

        {allProducts.length === 0 ? (
          <p className="py-8 text-center text-sm text-owner-muted">
            ยังไม่มีสินค้า — เริ่มเพิ่มสินค้าแรกของร้านได้เลยค่ะ
          </p>
        ) : filteredProducts.length === 0 ? (
          <p className="py-8 text-center text-sm text-owner-muted">
            ไม่มีสินค้าในสถานะนี้
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-owner-grid text-[11.5px] text-owner-ink-2">
                  <th className="w-16 py-2" />
                  <th className="py-2 font-semibold">ชื่อสินค้า</th>
                  <th className="py-2 font-semibold">ราคา</th>
                  <th className="py-2 font-semibold">สต็อก</th>
                  <th className="py-2 font-semibold">สถานะการขาย</th>
                </tr>
              </thead>
              <tbody>
                {filteredProducts.map((product) => {
                  const variants = variantsByProductId[product.id] ?? [];
                  const hasVariants = variants.length > 0;
                  const isExpanded = hasVariants && expandedIds.has(product.id);
                  // images[0] is the Owner/import-designated display image
                  // (see products.images' own column comment) -- only
                  // fall back to the emoji/category-color placeholder when
                  // there's genuinely no image, or the stored file failed
                  // to load.
                  const imageUrl =
                    product.images[0] && !brokenImageIds.has(product.id)
                      ? product.images[0]
                      : null;
                  // Current actual selling price -- promo_price when Lazada
                  // (or the Owner) has one set and it's genuinely lower,
                  // else the regular price (see product_variants.promo_price/
                  // products.promo_price, both real per-SKU data since the
                  // 2026-08-13 import, not something needing a backfill).
                  // For a multi-variant row, "the price" is whichever
                  // variant has the cheapest effective price -- that
                  // variant's own regular price is what pairs with it for
                  // the strikethrough, not an independently-computed "min
                  // regular price" that could belong to a different SKU.
                  const cheapestVariant = hasVariants
                    ? variants.reduce((best, v) =>
                        (v.promoPrice ?? v.price) <
                        (best.promoPrice ?? best.price)
                          ? v
                          : best,
                      )
                    : null;
                  const rowPrice = cheapestVariant?.price ?? product.price;
                  const rowPromoPrice =
                    cheapestVariant?.promoPrice ?? product.promoPrice;

                  return (
                    <Fragment key={product.id}>
                      <tr className="border-b border-owner-grid last:border-b-0">
                        <td className="py-2.5">
                          <div className="flex items-center gap-1">
                            {hasVariants ? (
                              <button
                                type="button"
                                onClick={() => toggleExpanded(product.id)}
                                aria-label={
                                  isExpanded
                                    ? `ย่อรายการตัวเลือกสินค้าของ "${product.name}"`
                                    : `ดูรายการตัวเลือกสินค้าของ "${product.name}"`
                                }
                                aria-expanded={isExpanded}
                                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-owner-ink-2 hover:bg-owner-plane"
                              >
                                {isExpanded ? "▾" : "▸"}
                              </button>
                            ) : (
                              <span className="w-6 shrink-0" />
                            )}

                            {imageUrl ? (
                              // Plain <img>, not next/image -- consistent
                              // with CommerceOrdersTab.tsx's item
                              // thumbnail (same reasoning: nothing else in
                              // this app configures next/image, not worth
                              // adding for one small thumbnail).
                              <img
                                src={imageUrl}
                                alt={product.name}
                                onError={() =>
                                  setBrokenImageIds((current) =>
                                    new Set(current).add(product.id),
                                  )
                                }
                                className="h-8 w-8 shrink-0 rounded-lg border border-owner-border object-cover"
                              />
                            ) : (
                              <span
                                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-sm"
                                style={{
                                  background: productThumbColor(
                                    product.category,
                                  ),
                                }}
                              >
                                {product.emoji}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-2.5">
                          <Link
                            href={`/app/products/${product.id}`}
                            prefetch={false}
                            className="font-semibold text-owner-brand-dark hover:underline"
                          >
                            {product.name}
                          </Link>
                          {/* SKU moved under the name (2026-08-13) --
                              was its own column, but removing the 25-char
                              name cap means a full Lazada name and a
                              separate SKU column would fight for width on
                              the same row. */}
                          <div className="mt-0.5 text-[11px] text-owner-ink-2">
                            {hasVariants
                              ? `หลาย SKU (${variants.length})`
                              : product.sku}
                          </div>
                        </td>
                        <td className="py-2.5 text-owner-ink">
                          <PriceCell price={rowPrice} promoPrice={rowPromoPrice} />
                        </td>
                        <td className="py-2.5">
                          <div className="flex items-center gap-2">
                            <span className="text-owner-ink">
                              {product.stock.toLocaleString("th-TH")}
                            </span>
                            <ProductStatusBadge status={product.status} />
                          </div>
                        </td>
                        <td className="py-2.5">
                          <select
                            value={product.lifecycleStatus}
                            disabled={updatingId === product.id}
                            onChange={(event) =>
                              void handleLifecycleChange(
                                product.id,
                                event.target.value as ProductLifecycleStatus,
                              )
                            }
                            className="rounded-full border border-owner-border bg-white px-2.5 py-1 text-xs text-owner-ink disabled:opacity-50"
                          >
                            {PRODUCT_LIFECYCLE_STATUS_VALUES.map((value) => (
                              <option key={value} value={value}>
                                {PRODUCT_LIFECYCLE_STATUS_LABEL[value]}
                              </option>
                            ))}
                          </select>
                        </td>
                      </tr>

                      {isExpanded ? (
                        <tr className="border-b border-owner-grid last:border-b-0">
                          <td colSpan={5} className="bg-owner-plane px-2.5 py-3">
                            <table className="w-full text-left text-xs">
                              <thead>
                                <tr className="text-owner-ink-2">
                                  <th className="py-1 pl-9 font-semibold">
                                    ตัวเลือก
                                  </th>
                                  <th className="py-1 font-semibold">SKU</th>
                                  <th className="py-1 font-semibold">ราคา</th>
                                  <th className="py-1 font-semibold">สต็อก</th>
                                  <th className="py-1 font-semibold">
                                    สถานะสต็อก
                                  </th>
                                </tr>
                              </thead>
                              <tbody>
                                {variants.map((variant) => (
                                  <tr key={variant.id}>
                                    <td className="py-1 pl-9 text-owner-ink">
                                      {variant.optionLabel}: {variant.optionValue}
                                    </td>
                                    <td className="py-1 text-owner-ink-2">
                                      {variant.sku}
                                    </td>
                                    <td className="py-1 text-owner-ink">
                                      <PriceCell
                                        price={variant.price}
                                        promoPrice={variant.promoPrice}
                                      />
                                    </td>
                                    <td className="py-1 text-owner-ink">
                                      {variant.stock.toLocaleString("th-TH")}
                                    </td>
                                    <td className="py-1">
                                      <ProductStatusBadge status={variant.status} />
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </td>
                        </tr>
                      ) : null}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
