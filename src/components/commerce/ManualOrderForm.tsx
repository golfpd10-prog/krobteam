"use client";

import { useRouter } from "next/navigation";
import type { FormEvent } from "react";
import { useState } from "react";

import {
  ORDER_STATUS_LABEL,
  ORDER_STATUS_VALUES,
  type Order,
  type OrderStatus,
} from "@/lib/commerce-types";

type DraftItem = {
  name: string;
  variantLabel: string;
  quantity: string;
  unitPrice: string;
};

function emptyItem(): DraftItem {
  return { name: "", variantLabel: "", quantity: "1", unitPrice: "" };
}

type SaveResponse = { order?: Order; error?: string };

// Round 6 (reaffirms Round 5 P1-3): a CTA + single-page flow to enter
// order info + shipping/tracking together, for orders coming in via a
// Facebook/LINE chat rather than a connected marketplace. Posts to the
// same POST /api/app/commerce/orders every other order goes through --
// shopId is deliberately omitted so the API resolves the tenant's manual
// shop on demand (getOrCreateManualShop), matching CustomerForm.tsx's
// conventions (inputClass/labelClass, router.push+refresh on success).
export default function ManualOrderForm() {
  const router = useRouter();

  const [customerName, setCustomerName] = useState("");
  const [phone, setPhone] = useState("");
  const [address, setAddress] = useState("");
  const [items, setItems] = useState<DraftItem[]>([emptyItem()]);
  const [status, setStatus] = useState<OrderStatus>("to_print");
  const [courier, setCourier] = useState("");
  const [trackingNumber, setTrackingNumber] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function updateItem(index: number, patch: Partial<DraftItem>) {
    setItems((current) =>
      current.map((item, i) => (i === index ? { ...item, ...patch } : item)),
    );
  }

  function addItem() {
    setItems((current) => [...current, emptyItem()]);
  }

  function removeItem(index: number) {
    setItems((current) => current.filter((_, i) => i !== index));
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!customerName.trim()) {
      setError("กรุณากรอกชื่อลูกค้า");
      return;
    }

    const parsedItems = items.map((item) => ({
      name: item.name.trim(),
      variantLabel: item.variantLabel.trim() || null,
      quantity: Number(item.quantity),
      unitPrice: Number(item.unitPrice),
    }));

    if (
      parsedItems.length === 0 ||
      parsedItems.some(
        (item) =>
          !item.name ||
          !Number.isFinite(item.quantity) ||
          item.quantity <= 0 ||
          !Number.isFinite(item.unitPrice) ||
          item.unitPrice < 0,
      )
    ) {
      setError(
        "กรุณากรอกรายการสินค้าให้ครบ (ชื่อสินค้า, จำนวนมากกว่า 0, ราคาไม่ติดลบ)",
      );
      return;
    }

    setIsSubmitting(true);
    setError(null);

    try {
      const response = await fetch("/api/app/commerce/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          items: parsedItems,
          status,
          courier: courier.trim() || null,
          trackingNumber: trackingNumber.trim() || null,
          customer: {
            name: customerName.trim(),
            externalCustomerId: null,
            phone: phone.trim() || null,
            address: address.trim() || null,
          },
        }),
      });

      const body = (await response.json()) as SaveResponse;

      if (!response.ok || !body.order) {
        throw new Error(body.error || "บันทึกออเดอร์ไม่สำเร็จ");
      }

      router.push("/app/commerce");
      router.refresh();
    } catch (caughtError) {
      setError(
        caughtError instanceof Error
          ? caughtError.message
          : "เกิดข้อผิดพลาดระหว่างบันทึกออเดอร์",
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  const inputClass =
    "mt-1.5 min-h-10 w-full rounded-[10px] border border-owner-border bg-white px-3.5 text-sm text-owner-ink outline-none focus:border-owner-brand focus:ring-4 focus:ring-owner-brand-soft disabled:bg-owner-plane";
  const labelClass = "block text-[12.5px] font-bold text-owner-ink-2";

  const total = items.reduce((sum, item) => {
    const quantity = Number(item.quantity);
    const unitPrice = Number(item.unitPrice);

    return (
      sum +
      (Number.isFinite(quantity) && Number.isFinite(unitPrice)
        ? quantity * unitPrice
        : 0)
    );
  }, 0);

  return (
    <form onSubmit={handleSubmit}>
      <div className="text-[13px] font-bold text-owner-ink">ข้อมูลลูกค้า</div>
      <div className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="customerName" className={labelClass}>
            ชื่อลูกค้า
          </label>
          <input
            id="customerName"
            type="text"
            value={customerName}
            onChange={(event) => setCustomerName(event.target.value)}
            disabled={isSubmitting}
            className={inputClass}
          />
        </div>

        <div>
          <label htmlFor="phone" className={labelClass}>
            เบอร์โทร
          </label>
          <input
            id="phone"
            type="text"
            value={phone}
            onChange={(event) => setPhone(event.target.value)}
            disabled={isSubmitting}
            className={inputClass}
          />
        </div>

        <div className="sm:col-span-2">
          <label htmlFor="address" className={labelClass}>
            ที่อยู่จัดส่ง
          </label>
          <textarea
            id="address"
            rows={2}
            value={address}
            onChange={(event) => setAddress(event.target.value)}
            disabled={isSubmitting}
            className="mt-1.5 w-full resize-y rounded-[10px] border border-owner-border bg-white px-3.5 py-2.5 text-sm leading-6 text-owner-ink outline-none focus:border-owner-brand focus:ring-4 focus:ring-owner-brand-soft disabled:bg-owner-plane"
          />
        </div>
      </div>

      <div className="mt-6 flex items-center justify-between">
        <div className="text-[13px] font-bold text-owner-ink">
          รายการสินค้า
        </div>
        <button
          type="button"
          onClick={addItem}
          disabled={isSubmitting}
          className="text-[12.5px] font-semibold text-owner-brand-dark hover:underline"
        >
          + เพิ่มรายการ
        </button>
      </div>

      <div className="mt-3 space-y-3">
        {items.map((item, index) => (
          <div
            key={index}
            className="grid grid-cols-1 gap-3 rounded-[10px] border border-owner-border p-3 sm:grid-cols-[2fr_1.5fr_1fr_1fr_auto]"
          >
            <div>
              <label className={labelClass} htmlFor={`item-name-${index}`}>
                ชื่อสินค้า
              </label>
              <input
                id={`item-name-${index}`}
                type="text"
                value={item.name}
                onChange={(event) =>
                  updateItem(index, { name: event.target.value })
                }
                disabled={isSubmitting}
                className={inputClass}
              />
            </div>

            <div>
              <label
                className={labelClass}
                htmlFor={`item-variant-${index}`}
              >
                ตัวเลือกสินค้า
              </label>
              <input
                id={`item-variant-${index}`}
                type="text"
                value={item.variantLabel}
                onChange={(event) =>
                  updateItem(index, { variantLabel: event.target.value })
                }
                disabled={isSubmitting}
                className={inputClass}
              />
            </div>

            <div>
              <label
                className={labelClass}
                htmlFor={`item-quantity-${index}`}
              >
                จำนวน
              </label>
              <input
                id={`item-quantity-${index}`}
                type="number"
                min={1}
                value={item.quantity}
                onChange={(event) =>
                  updateItem(index, { quantity: event.target.value })
                }
                disabled={isSubmitting}
                className={inputClass}
              />
            </div>

            <div>
              <label
                className={labelClass}
                htmlFor={`item-unit-price-${index}`}
              >
                ราคา/ชิ้น
              </label>
              <input
                id={`item-unit-price-${index}`}
                type="number"
                min={0}
                value={item.unitPrice}
                onChange={(event) =>
                  updateItem(index, { unitPrice: event.target.value })
                }
                disabled={isSubmitting}
                className={inputClass}
              />
            </div>

            <div className="flex items-end">
              <button
                type="button"
                onClick={() => removeItem(index)}
                disabled={isSubmitting || items.length === 1}
                aria-label={`ลบรายการสินค้าที่ ${index + 1}`}
                className="min-h-10 rounded-[10px] border border-owner-border px-3 text-[12.5px] font-semibold text-owner-critical disabled:cursor-not-allowed disabled:opacity-40"
              >
                ลบ
              </button>
            </div>
          </div>
        ))}
      </div>

      <div className="mt-2 text-right text-[13px] font-semibold text-owner-ink">
        ยอดรวม: {total.toLocaleString("th-TH")} บาท
      </div>

      <div className="mt-6 text-[13px] font-bold text-owner-ink">
        สถานะและการจัดส่ง
      </div>
      <div className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div>
          <label htmlFor="status" className={labelClass}>
            สถานะคำสั่งซื้อ
          </label>
          <select
            id="status"
            value={status}
            onChange={(event) => setStatus(event.target.value as OrderStatus)}
            disabled={isSubmitting}
            className={inputClass}
          >
            {ORDER_STATUS_VALUES.map((value) => (
              <option key={value} value={value}>
                {ORDER_STATUS_LABEL[value]}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="courier" className={labelClass}>
            ขนส่ง (ถ้ามี)
          </label>
          <input
            id="courier"
            type="text"
            value={courier}
            onChange={(event) => setCourier(event.target.value)}
            disabled={isSubmitting}
            className={inputClass}
          />
        </div>

        <div>
          <label htmlFor="trackingNumber" className={labelClass}>
            เลขพัสดุ (ถ้ามี)
          </label>
          <input
            id="trackingNumber"
            type="text"
            value={trackingNumber}
            onChange={(event) => setTrackingNumber(event.target.value)}
            disabled={isSubmitting}
            className={inputClass}
          />
        </div>
      </div>

      {error ? (
        <p className="mt-4 text-[12.5px] font-semibold text-owner-critical">
          {error}
        </p>
      ) : null}

      <div className="mt-6 flex items-center gap-3">
        <button
          type="submit"
          disabled={isSubmitting}
          className="inline-flex min-h-10 items-center justify-center rounded-[10px] bg-owner-brand px-5 text-[13px] font-bold text-white hover:bg-owner-brand-dark disabled:cursor-not-allowed disabled:opacity-60"
        >
          {isSubmitting ? "กำลังบันทึก..." : "สร้างออเดอร์"}
        </button>
        <button
          type="button"
          onClick={() => router.push("/app/commerce")}
          disabled={isSubmitting}
          className="inline-flex min-h-10 items-center justify-center rounded-[10px] border border-owner-border px-5 text-[13px] font-bold text-owner-ink hover:bg-owner-plane disabled:cursor-not-allowed disabled:opacity-60"
        >
          ยกเลิก
        </button>
      </div>
    </form>
  );
}
