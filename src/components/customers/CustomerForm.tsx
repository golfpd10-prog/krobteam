"use client";

import { useRouter } from "next/navigation";
import type { FormEvent } from "react";
import { useState } from "react";

import { CUSTOMER_CHANNEL_LABELS } from "@/components/customers/CustomerChannelBadge";
import {
  CUSTOMER_CHANNEL_VALUES,
  type CustomerChannel,
} from "@/lib/customer-types";

type SaveResponse = {
  ok?: boolean;
  customer?: { id: number };
  error?: string;
  message?: string;
};

export default function CustomerForm() {
  const router = useRouter();

  const [name, setName] = useState("");
  const [channel, setChannel] = useState<CustomerChannel>("storefront");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [note, setNote] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!name.trim()) {
      setError("กรุณากรอกชื่อลูกค้า");
      return;
    }

    setIsSubmitting(true);
    setError(null);

    const payload = {
      name: name.trim(),
      channel,
      email: email.trim() || null,
      phone: phone.trim() || null,
      note: note.trim() || null,
    };

    try {
      const response = await fetch("/api/app/customers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const body = (await response.json()) as SaveResponse;

      if (!response.ok || !body.ok || !body.customer) {
        throw new Error(
          body.message || body.error || "บันทึกข้อมูลไม่สำเร็จ",
        );
      }

      router.push("/app/customers");
      router.refresh();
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
            ชื่อลูกค้า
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
          <label htmlFor="channel" className={labelClass}>
            ช่องทาง
          </label>
          <select
            id="channel"
            value={channel}
            onChange={(event) =>
              setChannel(event.target.value as CustomerChannel)
            }
            disabled={isSubmitting}
            className={inputClass}
          >
            {CUSTOMER_CHANNEL_VALUES.map((value) => (
              <option key={value} value={value}>
                {CUSTOMER_CHANNEL_LABELS[value]}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="email" className={labelClass}>
            อีเมล
          </label>
          <input
            id="email"
            type="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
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
          <label htmlFor="note" className={labelClass}>
            โน้ต
          </label>
          <textarea
            id="note"
            rows={3}
            value={note}
            onChange={(event) => setNote(event.target.value)}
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

      <div className="mt-4">
        <button
          type="submit"
          disabled={isSubmitting}
          className="inline-flex min-h-10 items-center justify-center rounded-[10px] bg-owner-brand px-5 text-[13px] font-bold text-white hover:bg-owner-brand-dark disabled:cursor-not-allowed disabled:opacity-60"
        >
          {isSubmitting ? "กำลังบันทึก..." : "เพิ่มลูกค้า"}
        </button>
      </div>
    </form>
  );
}
