"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import type { ProductVariant } from "@/lib/product-types";

type VariantResponse = {
  ok?: boolean;
  variant?: ProductVariant;
  error?: string;
  message?: string;
};

type DraftVariant = {
  optionLabel: string;
  optionValue: string;
  sku: string;
  price: string;
  stock: string;
};

const EMPTY_DRAFT: DraftVariant = {
  optionLabel: "",
  optionValue: "",
  sku: "",
  price: "",
  stock: "",
};

function draftFromVariant(variant: ProductVariant): DraftVariant {
  return {
    optionLabel: variant.optionLabel,
    optionValue: variant.optionValue,
    sku: variant.sku,
    price: String(variant.price),
    stock: String(variant.stock),
  };
}

export default function ProductVariantManager({
  productId,
  variants,
}: {
  productId: number;
  variants: ProductVariant[];
}) {
  const router = useRouter();

  const [isAdding, setIsAdding] = useState(false);
  const [newDraft, setNewDraft] = useState<DraftVariant>(EMPTY_DRAFT);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editDraft, setEditDraft] = useState<DraftVariant>(EMPTY_DRAFT);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const inputClass =
    "min-h-9 w-full rounded-lg border border-owner-border bg-white px-2.5 text-[13px] text-owner-ink outline-none focus:border-owner-brand focus:ring-4 focus:ring-owner-brand-soft disabled:bg-owner-plane";

  async function submitVariant(
    draft: DraftVariant,
    variantId: number | null,
  ): Promise<boolean> {
    const payload = {
      optionLabel: draft.optionLabel.trim(),
      optionValue: draft.optionValue.trim(),
      sku: draft.sku.trim(),
      price: Number(draft.price),
      stock: Number(draft.stock),
    };

    const response = await fetch(
      variantId === null
        ? `/api/app/products/${productId}/variants`
        : `/api/app/products/${productId}/variants/${variantId}`,
      {
        method: variantId === null ? "POST" : "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      },
    );

    const body = (await response.json()) as VariantResponse;

    if (!response.ok || !body.ok) {
      throw new Error(
        body.message || body.error || "บันทึกตัวเลือกไม่สำเร็จ",
      );
    }

    return true;
  }

  async function handleAdd() {
    setIsSubmitting(true);
    setError(null);

    try {
      await submitVariant(newDraft, null);
      setNewDraft(EMPTY_DRAFT);
      setIsAdding(false);
      router.refresh();
    } catch (caughtError) {
      setError(
        caughtError instanceof Error
          ? caughtError.message
          : "เกิดข้อผิดพลาดระหว่างบันทึกตัวเลือก",
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleSaveEdit(variantId: number) {
    setIsSubmitting(true);
    setError(null);

    try {
      await submitVariant(editDraft, variantId);
      setEditingId(null);
      router.refresh();
    } catch (caughtError) {
      setError(
        caughtError instanceof Error
          ? caughtError.message
          : "เกิดข้อผิดพลาดระหว่างบันทึกตัวเลือก",
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleDelete(variantId: number) {
    setIsSubmitting(true);
    setError(null);

    try {
      const response = await fetch(
        `/api/app/products/${productId}/variants/${variantId}`,
        { method: "DELETE" },
      );

      const body = (await response.json()) as VariantResponse;

      if (!response.ok || !body.ok) {
        throw new Error(
          body.message || body.error || "ลบตัวเลือกไม่สำเร็จ",
        );
      }

      router.refresh();
    } catch (caughtError) {
      setError(
        caughtError instanceof Error
          ? caughtError.message
          : "เกิดข้อผิดพลาดระหว่างลบตัวเลือก",
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div className="mt-6 border-t border-owner-grid pt-5">
      <div className="mb-1 text-[13.5px] font-bold text-owner-ink">
        ตัวเลือกสินค้า (variant)
      </div>
      <div className="mb-3 text-[12px] text-owner-ink-2">
        เช่น ไซส์ สี หรือแบบอื่นที่คุณตั้งชื่อเอง — แต่ละตัวเลือกมี SKU
        ราคา และสต็อกของตัวเอง แยกจากสินค้าหลักด้านบนค่ะ
      </div>

      {variants.length > 0 ? (
        <div className="mb-3 overflow-x-auto">
          <table className="w-full min-w-[560px] border-collapse text-[13px]">
            <thead>
              <tr>
                <th className="border-b border-owner-grid px-2.5 pb-2 text-left text-[11px] font-semibold uppercase text-owner-muted">
                  ตัวเลือก
                </th>
                <th className="border-b border-owner-grid px-2.5 pb-2 text-left text-[11px] font-semibold uppercase text-owner-muted">
                  SKU
                </th>
                <th className="border-b border-owner-grid px-2.5 pb-2 text-left text-[11px] font-semibold uppercase text-owner-muted">
                  ราคา
                </th>
                <th className="border-b border-owner-grid px-2.5 pb-2 text-left text-[11px] font-semibold uppercase text-owner-muted">
                  สต็อก
                </th>
                <th className="border-b border-owner-grid px-2.5 pb-2" />
              </tr>
            </thead>

            <tbody>
              {variants.map((variant) => {
                const isEditing = editingId === variant.id;

                if (isEditing) {
                  return (
                    <tr
                      key={variant.id}
                      className="border-b border-owner-grid last:border-b-0"
                    >
                      <td className="px-2.5 py-2">
                        <div className="flex gap-1.5">
                          <input
                            value={editDraft.optionLabel}
                            onChange={(event) =>
                              setEditDraft((current) => ({
                                ...current,
                                optionLabel: event.target.value,
                              }))
                            }
                            placeholder="ไซส์"
                            disabled={isSubmitting}
                            className={inputClass}
                          />
                          <input
                            value={editDraft.optionValue}
                            onChange={(event) =>
                              setEditDraft((current) => ({
                                ...current,
                                optionValue: event.target.value,
                              }))
                            }
                            placeholder="M"
                            disabled={isSubmitting}
                            className={inputClass}
                          />
                        </div>
                      </td>
                      <td className="px-2.5 py-2">
                        <input
                          value={editDraft.sku}
                          onChange={(event) =>
                            setEditDraft((current) => ({
                              ...current,
                              sku: event.target.value,
                            }))
                          }
                          disabled={isSubmitting}
                          className={inputClass}
                        />
                      </td>
                      <td className="px-2.5 py-2">
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={editDraft.price}
                          onChange={(event) =>
                            setEditDraft((current) => ({
                              ...current,
                              price: event.target.value,
                            }))
                          }
                          disabled={isSubmitting}
                          className={inputClass}
                        />
                      </td>
                      <td className="px-2.5 py-2">
                        <input
                          type="number"
                          min="0"
                          step="1"
                          value={editDraft.stock}
                          onChange={(event) =>
                            setEditDraft((current) => ({
                              ...current,
                              stock: event.target.value,
                            }))
                          }
                          disabled={isSubmitting}
                          className={inputClass}
                        />
                      </td>
                      <td className="whitespace-nowrap px-2.5 py-2">
                        <button
                          type="button"
                          onClick={() => void handleSaveEdit(variant.id)}
                          disabled={isSubmitting}
                          className="mr-2 text-[12px] font-bold text-owner-brand-dark hover:underline"
                        >
                          บันทึก
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          disabled={isSubmitting}
                          className="text-[12px] font-semibold text-owner-muted hover:underline"
                        >
                          ยกเลิก
                        </button>
                      </td>
                    </tr>
                  );
                }

                return (
                  <tr
                    key={variant.id}
                    className="border-b border-owner-grid last:border-b-0"
                  >
                    <td className="px-2.5 py-2.5 font-semibold text-owner-ink">
                      {variant.optionLabel}: {variant.optionValue}
                    </td>
                    <td className="px-2.5 py-2.5 text-owner-ink-2">
                      {variant.sku}
                    </td>
                    <td className="px-2.5 py-2.5 text-owner-ink-2">
                      {variant.price.toLocaleString("th-TH")} บาท
                    </td>
                    <td className="px-2.5 py-2.5 text-owner-ink-2">
                      {variant.stock.toLocaleString("th-TH")}
                    </td>
                    <td className="whitespace-nowrap px-2.5 py-2.5">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingId(variant.id);
                          setEditDraft(draftFromVariant(variant));
                        }}
                        disabled={isSubmitting}
                        className="mr-2 text-[12px] font-bold text-owner-brand-dark hover:underline"
                      >
                        แก้ไข
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDelete(variant.id)}
                        disabled={isSubmitting}
                        className="text-[12px] font-semibold text-owner-critical hover:underline"
                      >
                        ลบ
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="mb-3 text-[12.5px] text-owner-muted">
          ยังไม่มีตัวเลือกสินค้า
        </p>
      )}

      {error ? (
        <p className="mb-3 text-[12.5px] font-semibold text-owner-critical">
          {error}
        </p>
      ) : null}

      {isAdding ? (
        <div className="rounded-[10px] border border-owner-border bg-owner-plane p-3">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
            <input
              value={newDraft.optionLabel}
              onChange={(event) =>
                setNewDraft((current) => ({
                  ...current,
                  optionLabel: event.target.value,
                }))
              }
              placeholder="ชื่อตัวเลือก เช่น ไซส์"
              disabled={isSubmitting}
              className={inputClass}
            />
            <input
              value={newDraft.optionValue}
              onChange={(event) =>
                setNewDraft((current) => ({
                  ...current,
                  optionValue: event.target.value,
                }))
              }
              placeholder="ค่า เช่น M"
              disabled={isSubmitting}
              className={inputClass}
            />
            <input
              value={newDraft.sku}
              onChange={(event) =>
                setNewDraft((current) => ({
                  ...current,
                  sku: event.target.value,
                }))
              }
              placeholder="SKU"
              disabled={isSubmitting}
              className={inputClass}
            />
            <input
              type="number"
              min="0"
              step="0.01"
              value={newDraft.price}
              onChange={(event) =>
                setNewDraft((current) => ({
                  ...current,
                  price: event.target.value,
                }))
              }
              placeholder="ราคา"
              disabled={isSubmitting}
              className={inputClass}
            />
            <input
              type="number"
              min="0"
              step="1"
              value={newDraft.stock}
              onChange={(event) =>
                setNewDraft((current) => ({
                  ...current,
                  stock: event.target.value,
                }))
              }
              placeholder="สต็อก"
              disabled={isSubmitting}
              className={inputClass}
            />
          </div>

          <div className="mt-3 flex gap-2">
            <button
              type="button"
              onClick={() => void handleAdd()}
              disabled={isSubmitting}
              className="inline-flex min-h-9 items-center justify-center rounded-lg bg-owner-brand px-4 text-[12.5px] font-bold text-white hover:bg-owner-brand-dark disabled:cursor-not-allowed disabled:opacity-60"
            >
              {isSubmitting ? "กำลังบันทึก..." : "เพิ่มตัวเลือก"}
            </button>
            <button
              type="button"
              onClick={() => {
                setIsAdding(false);
                setNewDraft(EMPTY_DRAFT);
                setError(null);
              }}
              disabled={isSubmitting}
              className="inline-flex min-h-9 items-center justify-center rounded-lg border border-owner-border px-4 text-[12.5px] font-bold text-owner-ink-2 hover:bg-white"
            >
              ยกเลิก
            </button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setIsAdding(true)}
          className="text-[12.5px] font-bold text-owner-brand-dark hover:underline"
        >
          + เพิ่มตัวเลือกสินค้า
        </button>
      )}
    </div>
  );
}
