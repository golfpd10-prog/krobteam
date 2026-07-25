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
  valueClassName: string;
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
    valueClassName: "text-owner-ink",
    count: (stats) => stats.total,
  },
  {
    key: "good",
    label: "พร้อมขาย",
    valueClassName: "text-owner-ink",
    count: (stats) => stats.onSale,
  },
  {
    key: "neutral",
    label: "ปิดการขาย",
    valueClassName: "text-owner-ink",
    count: (stats) => stats.offSale,
  },
  {
    key: "warning",
    label: "ใกล้หมด",
    valueClassName: "text-owner-warning",
    count: (stats) => stats.low,
  },
  {
    key: "critical",
    label: "หมด",
    valueClassName: "text-owner-critical",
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
      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {STATUS_CARDS.map((card) => (
          <button
            key={card.key}
            type="button"
            onClick={() => setStatusFilter(card.key)}
            className={[
              "rounded-[14px] border bg-owner-surface px-4 py-3.5 text-left hover:shadow-[0_0_0_2px_var(--color-owner-brand-soft)]",
              statusFilter === card.key
                ? "border-owner-brand"
                : "border-owner-border",
            ].join(" ")}
          >
            <div className="mb-1.5 text-[11.5px] text-owner-ink-2">
              {card.label}
            </div>
            <div
              className={[
                "text-[23px] font-bold leading-none",
                card.valueClassName,
              ].join(" ")}
            >
              {card.count(stats)}
            </div>
          </button>
        ))}
      </div>

      <div className="rounded-[14px] border border-owner-border bg-owner-surface px-5 py-4.5">
        <div className="mb-3 flex items-center justify-between">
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
