import AdminPreviewNotice from "@/components/layout/AdminPreviewNotice";
import ProductListView from "@/components/products/ProductListView";
import { requireOwnerUser } from "@/lib/owner-auth";
import {
  computeProductStats,
  listProducts,
  listProductVariantsByProductIds,
} from "@/lib/owner-products";

export const dynamic = "force-dynamic";

export default async function OwnerProductsPage() {
  const user = await requireOwnerUser();

  if (user.tenantId === null) {
    return <AdminPreviewNotice />;
  }

  const products = await listProducts(user.tenantId);
  const stats = computeProductStats(products);
  const variantsByProductId = await listProductVariantsByProductIds(
    user.tenantId,
    products.map((product) => product.id),
  );

  return (
    <div className="mx-auto w-full max-w-[1180px] px-4 py-6 sm:px-7 sm:py-8 lg:px-[clamp(20px,4vw,54px)] lg:py-[42px] lg:pb-[72px]">
      <ProductListView
        products={products}
        stats={stats}
        variantsByProductId={variantsByProductId}
      />
    </div>
  );
}
