import Link from "next/link";
import { notFound } from "next/navigation";

import ProductForm from "@/components/products/ProductForm";
import ProductVariantManager from "@/components/products/ProductVariantManager";
import { requireOwnerUser } from "@/lib/owner-auth";
import {
  getProduct,
  listProductVariants,
  productThumbColor,
} from "@/lib/owner-products";

export const dynamic = "force-dynamic";

type PageProps = {
  params: Promise<{
    id: string;
  }>;
};

export default async function OwnerProductDetailPage({
  params,
}: PageProps) {
  const user = await requireOwnerUser();
  const { id } = await params;
  const productId = Number(id);

  if (
    !Number.isInteger(productId) ||
    productId <= 0 ||
    user.tenantId === null
  ) {
    notFound();
  }

  const product = await getProduct(user.tenantId, productId);

  if (!product) {
    notFound();
  }

  const variants = await listProductVariants(
    user.tenantId,
    productId,
  );

  return (
    <div className="mx-auto w-full max-w-[1180px] px-4 py-6 sm:px-7 sm:py-8 lg:px-[clamp(20px,4vw,54px)] lg:py-[42px] lg:pb-[72px]">
      <Link
        href="/app/products"
        prefetch={false}
        className="mb-3.5 inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-owner-brand-dark"
      >
        ← กลับไปหน้าสินค้า
      </Link>

      <div className="rounded-[18px] border border-owner-border bg-owner-surface px-5 py-5 shadow-[0_10px_30px_rgba(16,25,54,0.04)] sm:px-6 sm:py-6">
        <div className="mb-4 flex items-center gap-3">
          <span
            className="flex h-12 w-12 items-center justify-center rounded-xl text-2xl"
            style={{
              background: productThumbColor(product.category),
            }}
          >
            {product.emoji}
          </span>

          <div>
            <div className="text-[15px] font-bold text-owner-ink">
              {product.name}
            </div>
            <div className="text-[12.5px] text-owner-ink-2">
              SKU: {product.sku} · หมวดหมู่: {product.category}
            </div>
          </div>
        </div>

        <ProductForm mode="edit" product={product} />

        <ProductVariantManager
          productId={product.id}
          variants={variants}
        />
      </div>
    </div>
  );
}
