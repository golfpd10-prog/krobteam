"use client";

import { useEffect, useState } from "react";

type StudioCharacter = {
  id: number;
  name: string;
  description: string | null;
};

type StudioProduct = {
  id: number;
  name: string;
  description: string | null;
};

function EntityList<T extends { id: number; name: string }>({
  title,
  emptyLabel,
  items,
  onAdd,
  onDelete,
}: {
  title: string;
  emptyLabel: string;
  items: T[];
  onAdd: (name: string) => Promise<void>;
  onDelete: (id: number) => Promise<void>;
}) {
  const [newName, setNewName] = useState("");
  const [isAdding, setIsAdding] = useState(false);

  async function handleAdd() {
    const name = newName.trim();

    if (!name || isAdding) {
      return;
    }

    setIsAdding(true);

    try {
      await onAdd(name);
      setNewName("");
    } finally {
      setIsAdding(false);
    }
  }

  return (
    <div className="mb-5">
      <p className="mb-2 text-[12.5px] font-semibold text-owner-ink">
        {title}
      </p>

      {items.length === 0 && (
        <p className="mb-2 text-[11.5px] text-owner-ink-2">{emptyLabel}</p>
      )}

      <div className="mb-2 flex flex-col gap-1.5">
        {items.map((item) => (
          <div
            key={item.id}
            className="flex items-center justify-between rounded-[8px] border border-owner-border bg-owner-plane px-2.5 py-1.5"
          >
            <span className="truncate text-[12px] text-owner-ink">
              {item.name}
            </span>

            <button
              type="button"
              onClick={() => void onDelete(item.id)}
              className="text-[11px] font-semibold text-owner-critical"
            >
              ลบ
            </button>
          </div>
        ))}
      </div>

      <div className="flex gap-1.5">
        <input
          type="text"
          value={newName}
          onChange={(event) => setNewName(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              void handleAdd();
            }
          }}
          placeholder="เพิ่มใหม่..."
          className="min-w-0 flex-1 rounded-[8px] border border-owner-border bg-owner-plane px-2.5 py-1.5 text-[12px] text-owner-ink outline-none focus:border-owner-brand"
        />

        <button
          type="button"
          onClick={() => void handleAdd()}
          disabled={isAdding || !newName.trim()}
          className="rounded-[8px] bg-owner-brand px-2.5 py-1.5 text-[12px] font-semibold text-white disabled:opacity-50"
        >
          +
        </button>
      </div>
    </div>
  );
}

export default function StudioSidebar({ tenantId }: { tenantId: number }) {
  const [characters, setCharacters] = useState<StudioCharacter[]>([]);
  const [products, setProducts] = useState<StudioProduct[]>([]);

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
    <aside className="w-[240px] shrink-0 rounded-[14px] border border-owner-border bg-owner-surface p-4">
      <EntityList
        title="คลังคาแรกเตอร์"
        emptyLabel="ยังไม่มีคาแรกเตอร์"
        items={characters}
        onAdd={async (name) => {
          await fetch("/api/app/studio/characters", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ tenantId, name }),
          });
          await loadCharacters();
        }}
        onDelete={async (id) => {
          await fetch(`/api/app/studio/characters/${id}`, {
            method: "DELETE",
          });
          await loadCharacters();
        }}
      />

      <EntityList
        title="คลังสินค้า"
        emptyLabel="ยังไม่มีสินค้า"
        items={products}
        onAdd={async (name) => {
          await fetch("/api/app/studio/products", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ tenantId, name }),
          });
          await loadProducts();
        }}
        onDelete={async (id) => {
          await fetch(`/api/app/studio/products/${id}`, {
            method: "DELETE",
          });
          await loadProducts();
        }}
      />
    </aside>
  );
}
