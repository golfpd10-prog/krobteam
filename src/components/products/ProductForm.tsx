"use client";

import { useRouter } from "next/navigation";
import type { FormEvent } from "react";
import { useState } from "react";

import {
  PRODUCT_STATUS_LABELS,
} from "@/components/products/ProductStatusBadge";
import {
  PRODUCT_STATUS_VALUES,
  type Product,
  type ProductStatus,
} from "@/lib/product-types";

type ProductFormProps =
  | { mode: "create"; product?: undefined }
  | { mode: "edit"; product: Product };

type SaveResponse = {
  ok?: boolean;
  product?: { id: number };
  error?: string;
  message?: string;
};

export default function ProductForm(props: ProductFormProps) {
  const router = useRouter();
  const existing = props.mode === "edit" ? props.product : null;

  const [sku, setSku] = useState(existing?.sku ?? "");
  const [name, setName] = useState(existing?.name ?? "");
  const [category, setCategory] = useState(existing?.category ?? "");
  const [emoji, setEmoji] = useState(existing?.emoji ?? "📦");
  const [price, setPrice] = useState(
    existing ? String(existing.price) : "",
  );
  const [stock, setStock] = useState(
    existing ? String(existing.stock) : "",
  );
  const [status, setStatus] = useState<ProductStatus>(
    existing?.status ?? "good",
  );
  const [description, setDescription] = useState(
    existing?.description ?? "",
  );
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<number | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!sku.trim() || !name.trim() || !category.trim()) {
      setError("กรุณากรอก SKU ชื่อสินค้า และหมวดหมู่ให้ครบ");
      return;
    }

    setIsSubmitting(true);
    setError(null);
    setSavedAt(null);

    const payload = {
      sku: sku.trim(),
      name: name.trim(),
      category: category.trim(),
      emoji: emoji.trim() || "📦",
      price: Number(price),
      stock: Number(stock),
      status,
      description: description.trim() || null,
    };

    try {
      const response = await fetch(
        props.mode === "create"
          ? "/api/app/products"
          : `/api/app/products/${props.product.id}`,
        {
          method: props.mode === "create" ? "POST" : "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        },
      );

      const body = (await response.json()) as SaveResponse;

      if (!response.ok || !body.ok || !body.product) {
        throw new Error(
          body.message || body.error || "บันทึกข้อมูลไม่สำเร็จ",
        );
      }

      if (props.mode === "create") {
        router.push(`/app/products/${body.product.id}`);
      } else {
        setSavedAt(Date.now());
        router.refresh();
      }
    } catch (caughtError) {
      setError(
        caughtError instanceof Error
          ? caughtError.message
          : "เกิดข้อผิดพลาดระหว่างบันทึกข้อมูล",
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  const inputClass =
    "mt-1.5 min-h-10 w-full rounded-[10px] border border-owner-border bg-white px-3.5 text-sm text-owner-ink outline-none focus:border-owner-brand focus:ring-4 focus:ring-owner-brand-soft disabled:bg-owner-plane";
  const labelClass = "block text-[12.5px] font-bold text-owner-ink-2";

  return (
    <form onSubmit={handleSubmit}>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="name" className={labelClass}>
            ชื่อสินค้า
          </label>
          <input
            id="name"
            type="text"
            value={name}
            onChange={(event) => setName(event.target.value)}
            disabled={isSubmitting}
            className={inputClass}
          />
        </div>

        <div>
          <label htmlFor="sku" className={labelClass}>
            SKU
          </label>
          <input
            id="sku"
            type="text"
            value={sku}
            onChange={(event) => setSku(event.target.value)}
            disabled={isSubmitting}
            className={inputClass}
          />
        </div>

        <div>
          <label htmlFor="category" className={labelClass}>
            หมวดหมู่
          </label>
          <input
            id="category"
            type="text"
            value={category}
            onChange={(event) => setCategory(event.target.value)}
            disabled={isSubmitting}
            className={inputClass}
          />
        </div>

        <div>
          <label htmlFor="emoji" className={labelClass}>
            อีโมจิ
          </label>
          <input
            id="emoji"
            type="text"
            value={emoji}
            onChange={(event) => setEmoji(event.target.value)}
            disabled={isSubmitting}
            placeholder="📦"
            className={inputClass}
          />
        </div>

        <div>
          <label htmlFor="price" className={labelClass}>
            ราคา (บาท)
          </label>
          <input
            id="price"
            type="number"
            min="0"
            step="0.01"
            value={price}
            onChange={(event) => setPrice(event.target.value)}
            disabled={isSubmitting}
            className={inputClass}
          />
        </div>

        <div>
          <label htmlFor="stock" className={labelClass}>
            จำนวนคงเหลือในสต็อก
          </label>
          <input
            id="stock"
            type="number"
            min="0"
            step="1"
            value={stock}
            onChange={(event) => setStock(event.target.value)}
            disabled={isSubmitting}
            className={inputClass}
          />
        </div>

        <div>
          <label htmlFor="status" className={labelClass}>
            สถานะ
          </label>
          <select
            id="status"
            value={status}
            onChange={(event) =>
              setStatus(event.target.value as ProductStatus)
            }
            disabled={isSubmitting}
            className={inputClass}
          >
            {PRODUCT_STATUS_VALUES.map((value) => (
              <option key={value} value={value}>
                {PRODUCT_STATUS_LABELS[value]}
              </option>
            ))}
          </select>
        </div>

        <div className="sm:col-span-2">
          <label htmlFor="description" className={labelClass}>
            รายละเอียดสินค้า
          </label>
          <textarea
            id="description"
            rows={4}
            value={description}
            onChange={(event) =>
              setDescription(event.target.value)
            }
            disabled={isSubmitting}
            className="mt-1.5 w-full resize-y rounded-[10px] border border-owner-border bg-white px-3.5 py-2.5 text-sm leading-6 text-owner-ink outline-none focus:border-owner-brand focus:ring-4 focus:ring-owner-brand-soft disabled:bg-owner-plane"
          />
        </div>
      </div>

      {error ? (
        <p className="mt-4 text-[12.5px] font-semibold text-owner-critical">
          {error}
        </p>
      ) : null}

      {savedAt && !error ? (
        <p className="mt-4 text-[12.5px] font-semibold text-owner-good">
          บันทึกการแก้ไขแล้วค่ะ
        </p>
      ) : null}

      <div className="mt-4">
        <button
          type="submit"
          disabled={isSubmitting}
          className="inline-flex min-h-10 items-center justify-center rounded-[10px] bg-owner-brand px-5 text-[13px] font-bold text-white hover:bg-owner-brand-dark disabled:cursor-not-allowed disabled:opacity-60"
        >
          {isSubmitting
            ? "กำลังบันทึก..."
            : props.mode === "create"
              ? "เพิ่มสินค้า"
              : "บันทึกการแก้ไข"}
        </button>
      </div>
    </form>
  );
}
