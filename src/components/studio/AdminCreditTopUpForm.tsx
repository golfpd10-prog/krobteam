"use client";

import { useState } from "react";

type TenantOption = {
  id: number;
  tenantName: string;
  balance: number;
};

export default function AdminCreditTopUpForm({
  tenants,
}: {
  tenants: TenantOption[];
}) {
  const [tenantId, setTenantId] = useState<number | null>(
    tenants[0]?.id ?? null,
  );
  const [amount, setAmount] = useState("100");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [result, setResult] = useState<
    | { status: "idle" }
    | { status: "success"; balance: number }
    | { status: "error"; message: string }
  >({ status: "idle" });

  async function handleSubmit() {
    const parsedAmount = Number(amount);

    if (!tenantId) {
      setResult({ status: "error", message: "กรุณาเลือก tenant" });
      return;
    }

    if (!Number.isInteger(parsedAmount) || parsedAmount <= 0) {
      setResult({
        status: "error",
        message: "จำนวนเครดิตต้องเป็นจำนวนเต็มบวก",
      });
      return;
    }

    setIsSubmitting(true);
    setResult({ status: "idle" });

    try {
      const response = await fetch("/api/studio-credits/topup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tenantId, amount: parsedAmount }),
      });

      const body = (await response.json()) as {
        balance?: number;
        error?: string;
        message?: string;
      };

      if (response.ok && body.balance !== undefined) {
        setResult({ status: "success", balance: body.balance });
      } else {
        setResult({
          status: "error",
          message: body.message ?? body.error ?? "เติมเครดิตไม่สำเร็จ",
        });
      }
    } catch {
      setResult({ status: "error", message: "เติมเครดิตไม่สำเร็จ" });
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div>
      <label className="mb-1.5 block text-sm font-semibold text-slate-800">
        Tenant
      </label>
      <select
        value={tenantId ?? ""}
        onChange={(event) => setTenantId(Number(event.target.value) || null)}
        className="mb-4 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-950"
      >
        {tenants.map((tenant) => (
          <option key={tenant.id} value={tenant.id}>
            {tenant.tenantName} (ยอดปัจจุบัน: {tenant.balance.toLocaleString("th-TH")})
          </option>
        ))}
      </select>

      <label className="mb-1.5 block text-sm font-semibold text-slate-800">
        จำนวนเครดิตที่จะเติม
      </label>
      <input
        type="number"
        min={1}
        value={amount}
        onChange={(event) => setAmount(event.target.value)}
        className="mb-4 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-950"
      />

      <button
        type="button"
        onClick={() => void handleSubmit()}
        disabled={isSubmitting || !tenantId}
        className="rounded-lg bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-50"
      >
        {isSubmitting ? "กำลังเติม..." : "เติมเครดิต"}
      </button>

      {result.status === "success" && (
        <p className="mt-3 text-sm font-semibold text-emerald-700">
          เติมเครดิตสำเร็จ ยอดคงเหลือใหม่: {result.balance.toLocaleString("th-TH")}
        </p>
      )}

      {result.status === "error" && (
        <p className="mt-3 text-sm font-semibold text-red-700">
          {result.message}
        </p>
      )}
    </div>
  );
}
