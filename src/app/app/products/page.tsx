import Link from "next/link";

import AdminPreviewNotice from "@/components/layout/AdminPreviewNotice";
import ProductStatusBadge from "@/components/products/ProductStatusBadge";
import { requireOwnerUser } from "@/lib/owner-auth";
import {
  computeProductStats,
  listProducts,
  productThumbColor,
} from "@/lib/owner-products";

export const dynamic = "force-dynamic";

function formatPrice(price: number): string {
  return `${price.toLocaleString("th-TH")} บาท`;
}

export default async function OwnerProductsPage() {
  const user = await requireOwnerUser();

  if (user.tenantId === null) {
    return <AdminPreviewNotice />;
  }

  const products = await listProducts(user.tenantId);
  const stats = computeProductStats(products);

  return (
    <div className="px-7 py-6">
      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <div className="rounded-[14px] border border-owner-border bg-owner-surface px-4 py-3.5">
          <div className="mb-1.5 text-[11.5px] text-owner-ink-2">
            สินค้าทั้งหมด
          </div>
          <div className="text-[23px] font-bold leading-none text-owner-ink">
            {stats.total}
          </div>
        </div>

        <div className="rounded-[14px] border border-owner-border bg-owner-surface px-4 py-3.5">
          <div className="mb-1.5 text-[11.5px] text-owner-ink-2">
            หมวดหมู่
          </div>
          <div className="text-[23px] font-bold leading-none text-owner-ink">
            {stats.categoryCount}
          </div>
        </div>

        <div className="rounded-[14px] border border-owner-border bg-owner-surface px-4 py-3.5">
          <div className="mb-1.5 text-[11.5px] text-owner-ink-2">
            พร้อมขาย
          </div>
          <div className="text-[23px] font-bold leading-none text-owner-ink">
            {stats.onSale}
          </div>
        </div>

        <div className="rounded-[14px] border border-owner-border bg-owner-surface px-4 py-3.5">
          <div className="mb-1.5 text-[11.5px] text-owner-ink-2">
            ปิดการขาย
          </div>
          <div className="text-[23px] font-bold leading-none text-owner-ink">
            {stats.offSale}
          </div>
        </div>

        <div className="rounded-[14px] border border-owner-border bg-owner-surface px-4 py-3.5">
          <div className="mb-1.5 text-[11.5px] text-owner-ink-2">
            ใกล้หมด
          </div>
          <div className="text-[23px] font-bold leading-none text-owner-warning">
            {stats.low}
          </div>
        </div>

        <div className="rounded-[14px] border border-owner-border bg-owner-surface px-4 py-3.5">
          <div className="mb-1.5 text-[11.5px] text-owner-ink-2">
            หมด
          </div>
          <div className="text-[23px] font-bold leading-none text-owner-critical">
            {stats.out}
          </div>
        </div>
      </div>

      <div className="rounded-[14px] border border-owner-border bg-owner-surface px-5 py-4.5">
        <div className="mb-3 flex items-center justify-between">
          <div>
            <div className="text-[15px] font-bold text-owner-ink">
              สินค้า / เมนู
            </div>
            <div className="text-[12.5px] text-owner-ink-2">
              คลิกชื่อสินค้าเพื่อดูรายละเอียดและแก้ไข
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
                {products.map((product) => (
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
