"use client";

import Link from "next/link";
import { useState } from "react";

import ProductStatusBadge from "@/components/products/ProductStatusBadge";
import {
  productThumbColor,
  type Product,
  type ProductStatus,
} from "@/lib/product-types";

type StatusFilter = ProductStatus | "all";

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
    label: "พร้อมขาย",
    icon: "✓",
    valueClassName: "text-owner-ink",
    iconBoxClassName: "bg-owner-good-bg text-owner-good",
    count: (stats) => stats.onSale,
  },
  {
    key: "neutral",
    label: "ปิดการขาย",
    icon: "⏸",
    valueClassName: "text-owner-ink",
    iconBoxClassName: "bg-owner-plane text-owner-muted",
    count: (stats) => stats.offSale,
  },
  {
    key: "warning",
    label: "ใกล้หมด",
    icon: "⚠",
    valueClassName: "text-owner-warning",
    iconBoxClassName: "bg-owner-warning-bg text-owner-warning",
    count: (stats) => stats.low,
  },
  {
    key: "critical",
    label: "หมด",
    icon: "✕",
    valueClassName: "text-owner-critical",
    iconBoxClassName: "bg-owner-critical-bg text-owner-critical",
    count: (stats) => stats.out,
  },
];

function formatPrice(price: number): string {
  return `${price.toLocaleString("th-TH")} บาท`;
}

export default function ProductListView({
  products,
  stats,
}: {
  products: Product[];
  stats: {
    total: number;
    onSale: number;
    offSale: number;
    low: number;
    out: number;
  };
}) {
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");

  const filteredProducts = products.filter(
    (product) =>
      statusFilter === "all" || product.status === statusFilter,
  );

  return (
    <div>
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

        {products.length === 0 ? (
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
                  <th className="w-10 py-2" />
                  <th className="py-2 font-semibold">ชื่อสินค้า</th>
                  <th className="py-2 font-semibold">SKU</th>
                  <th className="py-2 font-semibold">หมวดหมู่</th>
                  <th className="py-2 font-semibold">ราคา</th>
                  <th className="py-2 font-semibold">สถานะ</th>
                </tr>
              </thead>
              <tbody>
                {filteredProducts.map((product) => (
                  <tr
                    key={product.id}
                    className="border-b border-owner-grid last:border-b-0"
                  >
                    <td className="py-2.5">
                      <span
                        className="flex h-8 w-8 items-center justify-center rounded-lg text-sm"
                        style={{
                          background: productThumbColor(
                            product.category,
                          ),
                        }}
                      >
                        {product.emoji}
                      </span>
                    </td>
                    <td className="py-2.5">
                      <Link
                        href={`/app/products/${product.id}`}
                        prefetch={false}
                        className="font-semibold text-owner-brand-dark hover:underline"
                      >
                        {product.name}
                      </Link>
                    </td>
                    <td className="py-2.5 text-owner-ink-2">
                      {product.sku}
                    </td>
                    <td className="py-2.5">
                      <span className="rounded-full bg-owner-plane px-2.5 py-1 text-xs font-semibold text-owner-ink-2">
                        {product.category}
                      </span>
                    </td>
                    <td className="py-2.5 text-owner-ink">
                      {formatPrice(product.price)}
                    </td>
                    <td className="py-2.5">
                      <ProductStatusBadge status={product.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
