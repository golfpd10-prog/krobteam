"use client";

import { useEffect, useMemo, useState } from "react";

// See StudioEntityModal.tsx's palette note for the full scoped-palette
// convention (inline color on <button> elements only -- globals.css's
// unlayered `button { color: inherit }` beats any Tailwind text-* class on
// a button regardless of specificity).

type CatalogProduct = {
  id: number;
  sku: string;
  name: string;
  description: string | null;
  referenceImageUrl: string | null;
};

type LinkedProduct = {
  id: number;
  name: string;
  description: string | null;
  referenceImageUrl: string | null;
};

// Browse/search view over the real Commerce catalog (products table, via
// /api/app/studio/products/catalog) -- distinct from StudioEntityModal,
// which only ever adds a manual/temporary studio_products entry.
// Client-side filtering is fine at this scale (tens to low hundreds of
// products per tenant, confirmed against tenant 13's real 31); revisit
// with server-side search only if a tenant's catalog grows much larger.
export default function StudioProductCatalogModal({
  tenantId,
  onClose,
  onSelect,
}: {
  tenantId: number;
  onClose: () => void;
  onSelect: (product: LinkedProduct) => void;
}) {
  const [products, setProducts] = useState<CatalogProduct[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [linkingId, setLinkingId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let isCancelled = false;

    async function load() {
      setIsLoading(true);

      try {
        const response = await fetch(
          `/api/app/studio/products/catalog?tenantId=${tenantId}`,
          { cache: "no-store" },
        );

        if (response.ok && !isCancelled) {
          const body = (await response.json()) as {
            products: CatalogProduct[];
          };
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

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();

    if (!query) {
      return products;
    }

    return products.filter(
      (product) =>
        product.name.toLowerCase().includes(query) ||
        product.sku.toLowerCase().includes(query),
    );
  }, [products, search]);

  async function handlePick(product: CatalogProduct) {
    if (linkingId !== null) {
      return;
    }

    setLinkingId(product.id);
    setError(null);

    try {
      const response = await fetch("/api/app/studio/products/link", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tenantId, productId: product.id }),
      });

      const body = (await response.json()) as {
        product?: LinkedProduct;
        message?: string;
        error?: string;
      };

      if (!response.ok || !body.product) {
        setError(body.message ?? body.error ?? "เลือกสินค้าไม่สำเร็จ");
        return;
      }

      onSelect(body.product);
    } catch {
      setError("เชื่อมต่อไม่สำเร็จ กรุณาลองใหม่อีกครั้ง");
    } finally {
      setLinkingId(null);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4"
      onClick={onClose}
    >
      <div
        className="flex max-h-[80vh] w-full max-w-[480px] flex-col rounded-[18px] border border-[#DFE5F3] bg-white p-6 shadow-xl"
        onClick={(event) => event.stopPropagation()}
      >
        <h2 className="mb-3 text-[16px] font-bold text-[#101936]">
          เลือกจากสินค้าในระบบ
        </h2>

        <input
          type="text"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="ค้นหาชื่อสินค้าหรือ SKU..."
          className="mb-3 w-full rounded-[14px] border border-[#DFE5F3] bg-[#F3F6FF] px-3.5 py-2.5 text-[13.5px] text-[#101936] outline-none focus:border-[#146BFF]"
        />

        {error && (
          <p className="mb-3 text-[12px] font-semibold text-[#D03B3B]">
            {error}
          </p>
        )}

        <div className="min-h-0 flex-1 overflow-y-auto">
          {isLoading ? (
            <p className="py-6 text-center text-[12.5px] text-[#687292]">
              กำลังโหลดสินค้า...
            </p>
          ) : filtered.length === 0 ? (
            <p className="py-6 text-center text-[12.5px] text-[#687292]">
              {products.length === 0
                ? "ยังไม่มีสินค้าในระบบ"
                : "ไม่พบสินค้าที่ค้นหา"}
            </p>
          ) : (
            <div className="flex flex-col gap-1.5">
              {filtered.map((product) => (
                <button
                  key={product.id}
                  type="button"
                  onClick={() => void handlePick(product)}
                  disabled={linkingId !== null}
                  className="flex items-center gap-2.5 rounded-[11px] border border-[#DFE5F3] bg-[#FDFCF9] p-2.5 text-left disabled:opacity-60"
                >
                  {product.referenceImageUrl ? (
                    <img
                      src={product.referenceImageUrl}
                      alt=""
                      className="h-10 w-10 shrink-0 rounded-[8px] object-cover"
                    />
                  ) : (
                    <div className="h-10 w-10 shrink-0 rounded-[8px] bg-[#DFE5F3]" />
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[12.5px] font-semibold text-[#101936]">
                      {product.name}
                    </span>
                    <span className="block truncate text-[11px] text-[#687292]">
                      {product.sku}
                    </span>
                  </span>
                  {linkingId === product.id && (
                    <span className="shrink-0 text-[11px] text-[#687292]">
                      กำลังเลือก...
                    </span>
                  )}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="mt-4 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="rounded-[14px] border border-[#DFE5F3] px-4 py-2 text-[13px] font-semibold"
            style={{ color: "#687292" }}
          >
            ปิด
          </button>
        </div>
      </div>
    </div>
  );
}
