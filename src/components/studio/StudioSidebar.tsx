"use client";

import { useEffect, useState } from "react";

import StudioEntityModal from "@/components/studio/StudioEntityModal";

type StudioCharacter = {
  id: number;
  name: string;
  description: string | null;
  referenceImageUrl: string | null;
};

type StudioProduct = {
  id: number;
  name: string;
  description: string | null;
  referenceImageUrl: string | null;
};

function EntityList<T extends { id: number; name: string; referenceImageUrl: string | null }>({
  addLabel,
  emptyLabel,
  items,
  onOpenModal,
  onDelete,
}: {
  addLabel: string;
  emptyLabel: string;
  items: T[];
  onOpenModal: () => void;
  onDelete: (id: number) => Promise<void>;
}) {
  return (
    <div className="mb-5">
      {items.length === 0 && (
        <p className="mb-2 text-[11.5px] text-[#687292]">{emptyLabel}</p>
      )}

      <div className="mb-2.5 flex flex-col gap-1.5">
        {items.map((item) => (
          <div
            key={item.id}
            className="flex items-center gap-2 rounded-[12px] px-2.5 py-1.5"
            style={{ background: "#FFFFFF", border: "1px solid #DFE5F3" }}
          >
            {item.referenceImageUrl ? (
              <img
                src={item.referenceImageUrl}
                alt=""
                className="h-7 w-7 shrink-0 rounded-[8px] object-cover"
              />
            ) : (
              <div className="h-7 w-7 shrink-0 rounded-[8px] bg-[#DFE5F3]" />
            )}

            <span className="min-w-0 flex-1 truncate text-[12px] text-[#101936]">
              {item.name}
            </span>

            <button
              type="button"
              onClick={() => void onDelete(item.id)}
              className="shrink-0 text-[11px] font-semibold text-[#D03B3B]"
            >
              ลบ
            </button>
          </div>
        ))}
      </div>

      <button
        type="button"
        onClick={onOpenModal}
        className="w-full rounded-[12px] border border-dashed border-[#CBD3E6] px-2.5 py-2 text-[12px] font-semibold text-[#687292] hover:border-[#9AA5C7] hover:text-[#101936]"
      >
        {addLabel}
      </button>
    </div>
  );
}

export default function StudioSidebar({ tenantId }: { tenantId: number }) {
  const [characters, setCharacters] = useState<StudioCharacter[]>([]);
  const [products, setProducts] = useState<StudioProduct[]>([]);
  const [openModal, setOpenModal] = useState<
    "character" | "product" | null
  >(null);

  async function loadCharacters() {
    const response = await fetch(
      `/api/app/studio/characters?tenantId=${tenantId}`,
      { cache: "no-store" },
    );

    if (response.ok) {
      const body = (await response.json()) as {
        characters: StudioCharacter[];
      };
      setCharacters(body.characters);
    }
  }

  async function loadProducts() {
    const response = await fetch(
      `/api/app/studio/products?tenantId=${tenantId}`,
      { cache: "no-store" },
    );

    if (response.ok) {
      const body = (await response.json()) as { products: StudioProduct[] };
      setProducts(body.products);
    }
  }

  useEffect(() => {
    let isCancelled = false;

    async function loadInitial() {
      const [charactersResponse, productsResponse] = await Promise.all([
        fetch(`/api/app/studio/characters?tenantId=${tenantId}`, {
          cache: "no-store",
        }),
        fetch(`/api/app/studio/products?tenantId=${tenantId}`, {
          cache: "no-store",
        }),
      ]);

      if (isCancelled) {
        return;
      }

      if (charactersResponse.ok) {
        const body = (await charactersResponse.json()) as {
          characters: StudioCharacter[];
        };
        if (!isCancelled) {
          setCharacters(body.characters);
        }
      }

      if (productsResponse.ok) {
        const body = (await productsResponse.json()) as {
          products: StudioProduct[];
        };
        if (!isCancelled) {
          setProducts(body.products);
        }
      }
    }

    void loadInitial();

    return () => {
      isCancelled = true;
    };
  }, [tenantId]);

  return (
    <aside className="w-full shrink-0 rounded-[18px] border border-[#DFE5F3] bg-white shadow-[0_10px_30px_rgba(16,25,54,0.04)] p-4 lg:w-[240px]">
      <p className="mb-2.5 text-[12.5px] font-bold text-[#101936]">
        คลังคาแรกเตอร์
      </p>

      <EntityList
        addLabel="+ เพิ่มคาแรกเตอร์ใหม่"
        emptyLabel="ยังไม่มีคาแรกเตอร์"
        items={characters}
        onOpenModal={() => setOpenModal("character")}
        onDelete={async (id) => {
          await fetch(`/api/app/studio/characters/${id}`, {
            method: "DELETE",
          });
          await loadCharacters();
        }}
      />

      <p className="mb-2.5 text-[12.5px] font-bold text-[#101936]">
        คลังสินค้า
      </p>

      <EntityList
        addLabel="+ เพิ่มสินค้าใหม่"
        emptyLabel="ยังไม่มีสินค้า"
        items={products}
        onOpenModal={() => setOpenModal("product")}
        onDelete={async (id) => {
          await fetch(`/api/app/studio/products/${id}`, {
            method: "DELETE",
          });
          await loadProducts();
        }}
      />

      {openModal === "character" && (
        <StudioEntityModal
          title="เพิ่มคาแรกเตอร์ใหม่"
          onClose={() => setOpenModal(null)}
          onSubmit={async (input) => {
            await fetch("/api/app/studio/characters", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ tenantId, ...input }),
            });
            await loadCharacters();
            setOpenModal(null);
          }}
        />
      )}

      {openModal === "product" && (
        <StudioEntityModal
          title="เพิ่มสินค้าใหม่"
          onClose={() => setOpenModal(null)}
          onSubmit={async (input) => {
            await fetch("/api/app/studio/products", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ tenantId, ...input }),
            });
            await loadProducts();
            setOpenModal(null);
          }}
        />
      )}
    </aside>
  );
}
