import AdminPreviewNotice from "@/components/layout/AdminPreviewNotice";
import ProductListView from "@/components/products/ProductListView";
import { requireOwnerUser } from "@/lib/owner-auth";
import { computeProductStats, listProducts } from "@/lib/owner-products";

export const dynamic = "force-dynamic";

export default async function OwnerProductsPage() {
  const user = await requireOwnerUser();

  if (user.tenantId === null) {
    return <AdminPreviewNotice />;
  }

  const products = await listProducts(user.tenantId);
  const stats = computeProductStats(products);

  return (
    <div className="px-7 py-6">
      <ProductListView products={products} stats={stats} />
    </div>
  );
}
