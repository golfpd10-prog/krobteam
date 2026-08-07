"use client";

import { useEffect, useState } from "react";

import {
  LISTING_STATUS_LABEL,
  SHOP_PLATFORM_LABEL,
  type ListingStatus,
  type MarketplaceProductSummary,
} from "@/lib/marketplace-types";

const LISTING_STATUS_STYLE: Record<
  ListingStatus,
  { bg: string; text: string; dot: string }
> = {
  active: { bg: "bg-[#E7F7E6]", text: "text-[#0CA30C]", dot: "bg-[#0CA30C]" },
  needs_edit: {
    bg: "bg-[#FBE7E7]",
    text: "text-[#D03B3B]",
    dot: "bg-[#D03B3B]",
  },
  disabled: { bg: "bg-[#E8EDFA]", text: "text-[#687292]", dot: "bg-[#687292]" },
  draft: { bg: "bg-[#FFF4DD]", text: "text-[#C98500]", dot: "bg-[#C98500]" },
};

function ListingStatusBadge({ status }: { status: ListingStatus }) {
  const style = LISTING_STATUS_STYLE[status];

  return (
    <span
      className={[
        "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-bold",
        style.bg,
        style.text,
      ].join(" ")}
    >
      <span className={["h-1.5 w-1.5 rounded-full", style.dot].join(" ")} />
      {LISTING_STATUS_LABEL[status]}
    </span>
  );
}

function formatBaht(amount: number): string {
  return `${amount.toLocaleString("th-TH")} บาท`;
}

export default function MarketplaceProductsTab({
  tenantId,
}: {
  tenantId: number;
}) {
  const [products, setProducts] = useState<MarketplaceProductSummary[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [updatingProductId, setUpdatingProductId] = useState<number | null>(
    null,
  );

  useEffect(() => {
    let isCancelled = false;

    async function load() {
      setIsLoading(true);

      try {
        const response = await fetch(
          `/api/app/marketplace/products?tenantId=${tenantId}`,
          { cache: "no-store" },
        );

        if (!response.ok || isCancelled) {
          return;
        }

        const body = (await response.json()) as {
          products: MarketplaceProductSummary[];
        };

        if (!isCancelled) {
          setProducts(body.products);
        }
      } finally {
        if (!isCancelled) {
          setIsLoading(false);
        }
      }
    }

    void load();

    return () => {
      isCancelled = true;
    };
  }, [tenantId]);

  async function handleToggle(productId: number, active: boolean) {
    setUpdatingProductId(productId);

    try {
      const response = await fetch(
        `/api/app/marketplace/products/${productId}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ active }),
        },
      );

      if (!response.ok) {
        return;
      }

      setProducts((prev) =>
        prev.map((product) =>
          product.id === productId
            ? {
                ...product,
                listings: product.listings.map((listing) => ({
                  ...listing,
                  status: active ? "active" : "disabled",
                })),
                aggregateStatus:
                  product.listings.length === 0
                    ? product.aggregateStatus
                    : active
                      ? "active"
                      : "disabled",
              }
            : product,
        ),
      );
    } finally {
      setUpdatingProductId(null);
    }
  }

  return (
    <div className="rounded-2xl border border-[#DFE5F3] bg-white">
      {isLoading && <p className="p-4 text-xs text-[#687292]">กำลังโหลด…</p>}

      {!isLoading && products.length === 0 && (
        <p className="p-4 text-xs text-[#687292]">ยังไม่มีสินค้า</p>
      )}

      {!isLoading &&
        products.map((product) => {
          const hasListings = product.listings.length > 0;
          const isActive = product.aggregateStatus === "active";

          return (
            <div
              key={product.id}
              className="flex flex-wrap items-center gap-3 border-b border-[#DFE5F3] px-4 py-3 last:border-b-0"
            >
              <div className="min-w-[160px] flex-1">
                <div className="text-sm font-medium text-[#101936]">
                  {product.name}
                </div>
                <div
                  className="text-xs text-[#687292]"
                  style={{ fontFamily: "monospace" }}
                >
                  {product.sku}
                  {product.variants.length > 0 &&
                    ` · ${product.variants.length} ตัวเลือก`}
                </div>
              </div>

              <div
                className="min-w-[80px] text-sm font-semibold text-[#101936]"
                style={{ fontFamily: "monospace" }}
              >
                {formatBaht(product.price)}
              </div>

              <div
                className="min-w-[60px] text-xs text-[#687292]"
                style={{ fontFamily: "monospace" }}
              >
                คงเหลือ {product.stock.toLocaleString("th-TH")}
              </div>

              <div className="flex min-w-[140px] flex-wrap gap-1">
                {product.listings.length === 0 ? (
                  <span className="text-xs text-[#687292]">
                    ยังไม่เชื่อมร้านค้า
                  </span>
                ) : (
                  product.listings.map((listing) => (
                    <span
                      key={listing.shopId}
                      className="rounded-full bg-[#E8EDFA] px-2 py-0.5 text-[10px] font-medium text-[#4C5771]"
                      title={LISTING_STATUS_LABEL[listing.status]}
                    >
                      {SHOP_PLATFORM_LABEL[listing.shopPlatform]}
                    </span>
                  ))
                )}
              </div>

              <ListingStatusBadge status={product.aggregateStatus} />

              <button
                type="button"
                role="switch"
                aria-checked={isActive}
                disabled={!hasListings || updatingProductId === product.id}
                onClick={() => handleToggle(product.id, !isActive)}
                title={
                  hasListings
                    ? undefined
                    : "ยังไม่เชื่อมร้านค้า ไม่มีรายการให้เปิด/ปิด"
                }
                className={[
                  "relative h-6 w-11 shrink-0 rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-40",
                  isActive ? "bg-[#0CA30C]" : "bg-[#CBD3E6]",
                ].join(" ")}
              >
                <span
                  className={[
                    "absolute top-0.5 h-5 w-5 rounded-full bg-white transition-transform",
                    isActive ? "translate-x-5" : "translate-x-0.5",
                  ].join(" ")}
                />
              </button>
            </div>
          );
        })}
    </div>
  );
}
