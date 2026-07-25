"use client";

import Link from "next/link";
import { useState } from "react";

import CustomerChannelBadge, {
  CUSTOMER_CHANNEL_LABELS,
} from "@/components/customers/CustomerChannelBadge";
import {
  CUSTOMER_CHANNEL_VALUES,
  type Customer,
  type CustomerChannel,
} from "@/lib/customer-types";

function formatMemberSince(createdAt: string): string {
  return new Intl.DateTimeFormat("th-TH", {
    dateStyle: "medium",
    timeZone: "Asia/Bangkok",
  }).format(new Date(createdAt));
}

// Quotes any field containing a comma, quote, or newline, doubling
// embedded quotes -- mirrors the escaping customer-csv.ts's parser
// expects on the way in, so a round-trip export -> import reads back
// identical values.
function toCsvField(value: string): string {
  if (/[",\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }

  return value;
}

function buildCustomersCsv(customers: Customer[]): string {
  const header = [
    "name",
    "channel",
    "email",
    "phone",
    "note",
    "code",
    "created_at",
  ];

  const rows = customers.map((customer) =>
    [
      customer.name,
      CUSTOMER_CHANNEL_LABELS[customer.channel],
      customer.email ?? "",
      customer.phone ?? "",
      customer.note ?? "",
      customer.code,
      customer.createdAt,
    ]
      .map(toCsvField)
      .join(","),
  );

  return [header.join(","), ...rows].join("\n");
}

function downloadCsv(filename: string, csvText: string) {
  // BOM so Excel/Thai locale spreadsheet apps open Thai text as UTF-8
  // instead of guessing the wrong codepage -- same as the import sample
  // file (see CustomerImportForm's downloadSampleCsv).
  const blob = new Blob(["﻿" + csvText], {
    type: "text/csv;charset=utf-8;",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

export default function CustomerList({
  customers,
}: {
  customers: Customer[];
}) {
  const [search, setSearch] = useState("");
  const [channelFilter, setChannelFilter] = useState<
    CustomerChannel | "all"
  >("all");
  const [selectedIds, setSelectedIds] = useState<Set<number>>(
    new Set(),
  );

  const normalizedSearch = search.trim().toLowerCase();

  const filteredCustomers = customers.filter((customer) => {
    if (channelFilter !== "all" && customer.channel !== channelFilter) {
      return false;
    }

    if (!normalizedSearch) {
      return true;
    }

    return [
      customer.code,
      customer.name,
      customer.email ?? "",
      customer.phone ?? "",
    ].some((field) =>
      field.toLowerCase().includes(normalizedSearch),
    );
  });

  const allFilteredSelected =
    filteredCustomers.length > 0 &&
    filteredCustomers.every((customer) =>
      selectedIds.has(customer.id),
    );

  function toggleSelected(customerId: number) {
    setSelectedIds((current) => {
      const next = new Set(current);

      if (next.has(customerId)) {
        next.delete(customerId);
      } else {
        next.add(customerId);
      }

      return next;
    });
  }

  function toggleSelectAllFiltered() {
    setSelectedIds((current) => {
      if (allFilteredSelected) {
        const next = new Set(current);

        for (const customer of filteredCustomers) {
          next.delete(customer.id);
        }

        return next;
      }

      const next = new Set(current);

      for (const customer of filteredCustomers) {
        next.add(customer.id);
      }

      return next;
    });
  }

  function handleExport() {
    const selectedCustomers = customers.filter((customer) =>
      selectedIds.has(customer.id),
    );

    if (selectedCustomers.length === 0) {
      return;
    }

    downloadCsv(
      `ลูกค้า-${selectedCustomers.length}-รายการ.csv`,
      buildCustomersCsv(selectedCustomers),
    );
  }

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-2.5">
        <input
          type="text"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="ค้นหารหัสลูกค้า ชื่อ อีเมล หรือเบอร์โทร..."
          className="min-h-10 flex-1 min-w-[220px] rounded-[10px] border border-owner-border bg-white px-3.5 text-sm text-owner-ink outline-none focus:border-owner-brand focus:ring-4 focus:ring-owner-brand-soft"
        />

        <select
          value={channelFilter}
          onChange={(event) =>
            setChannelFilter(
              event.target.value as CustomerChannel | "all",
            )
          }
          className="min-h-10 rounded-[10px] border border-owner-border bg-white px-3 text-sm text-owner-ink outline-none focus:border-owner-brand focus:ring-4 focus:ring-owner-brand-soft"
        >
          <option value="all">ทุกช่องทาง</option>
          {CUSTOMER_CHANNEL_VALUES.map((value) => (
            <option key={value} value={value}>
              {CUSTOMER_CHANNEL_LABELS[value]}
            </option>
          ))}
        </select>

        <button
          type="button"
          onClick={handleExport}
          disabled={selectedIds.size === 0}
          title={
            selectedIds.size === 0
              ? "เลือกลูกค้าที่ต้องการ export ก่อน (ติ๊กที่หัวตารางเพื่อเลือกทั้งหมด)"
              : undefined
          }
          className="inline-flex min-h-10 items-center justify-center rounded-[10px] border border-owner-border px-4 text-[13px] font-bold text-owner-ink-2 hover:bg-owner-plane disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent"
        >
          ⇩ Export ข้อมูล
          {selectedIds.size > 0 ? ` (${selectedIds.size})` : ""}
        </button>

        <Link
          href="/app/customers/import"
          prefetch={false}
          className="inline-flex min-h-10 items-center justify-center rounded-[10px] border border-owner-border px-4 text-[13px] font-bold text-owner-ink-2 hover:bg-owner-plane"
        >
          ⇧ นำเข้าจากไฟล์
        </Link>

        <Link
          href="/app/customers/new"
          prefetch={false}
          className="inline-flex min-h-10 items-center justify-center rounded-[10px] bg-owner-brand px-4 text-[13px] font-bold text-white hover:bg-owner-brand-dark"
        >
          + เพิ่มลูกค้าด้วยตนเอง
        </Link>
      </div>

      {selectedIds.size === 0 && customers.length > 0 ? (
        <p className="mb-2 text-[12px] text-owner-muted">
          ติ๊กเลือกลูกค้าที่ต้องการ แล้วกด Export ข้อมูล
          (ติ๊กที่หัวตารางเพื่อเลือกทั้งหมด)
        </p>
      ) : null}

      {customers.length === 0 ? (
        <p className="py-8 text-center text-sm text-owner-muted">
          ยังไม่มีลูกค้าในระบบ — เริ่มเพิ่มลูกค้าแรกของร้านได้เลยค่ะ
        </p>
      ) : filteredCustomers.length === 0 ? (
        <p className="py-8 text-center text-sm text-owner-muted">
          ไม่พบลูกค้าที่ตรงกับการค้นหา
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] border-collapse text-[13px]">
            <thead>
              <tr>
                <th className="w-8 border-b border-owner-grid px-2.5 pb-2.5">
                  <input
                    type="checkbox"
                    checked={allFilteredSelected}
                    onChange={toggleSelectAllFiltered}
                    aria-label="เลือกลูกค้าทั้งหมด"
                    className="h-4 w-4 cursor-pointer accent-owner-brand"
                  />
                </th>
                <th className="border-b border-owner-grid px-2.5 pb-2.5 text-left text-[11.5px] font-semibold uppercase tracking-[0.03em] text-owner-muted">
                  ชื่อ
                </th>
                <th className="border-b border-owner-grid px-2.5 pb-2.5 text-left text-[11.5px] font-semibold uppercase tracking-[0.03em] text-owner-muted">
                  รหัสลูกค้า
                </th>
                <th className="border-b border-owner-grid px-2.5 pb-2.5 text-left text-[11.5px] font-semibold uppercase tracking-[0.03em] text-owner-muted">
                  ช่องทาง
                </th>
                <th className="border-b border-owner-grid px-2.5 pb-2.5 text-left text-[11.5px] font-semibold uppercase tracking-[0.03em] text-owner-muted">
                  อีเมล
                </th>
                <th className="border-b border-owner-grid px-2.5 pb-2.5 text-left text-[11.5px] font-semibold uppercase tracking-[0.03em] text-owner-muted">
                  เบอร์โทร
                </th>
                <th className="border-b border-owner-grid px-2.5 pb-2.5 text-left text-[11.5px] font-semibold uppercase tracking-[0.03em] text-owner-muted">
                  วันที่เป็นสมาชิก
                </th>
              </tr>
            </thead>

            <tbody>
              {filteredCustomers.map((customer) => (
                <tr
                  key={customer.id}
                  className="border-b border-owner-grid last:border-b-0"
                >
                  <td className="px-2.5 py-3">
                    <input
                      type="checkbox"
                      checked={selectedIds.has(customer.id)}
                      onChange={() => toggleSelected(customer.id)}
                      aria-label={`เลือก ${customer.name}`}
                      className="h-4 w-4 cursor-pointer accent-owner-brand"
                    />
                  </td>
                  <td className="px-2.5 py-3 font-semibold text-owner-ink">
                    {customer.name}
                  </td>
                  <td className="px-2.5 py-3 text-owner-ink-2">
                    {customer.code}
                  </td>
                  <td className="px-2.5 py-3">
                    <CustomerChannelBadge channel={customer.channel} />
                  </td>
                  <td className="px-2.5 py-3 text-owner-ink-2">
                    {customer.email || "—"}
                  </td>
                  <td className="px-2.5 py-3 text-owner-ink-2">
                    {customer.phone || "—"}
                  </td>
                  <td className="px-2.5 py-3 text-owner-ink-2">
                    {formatMemberSince(customer.createdAt)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="mt-4 rounded-[10px] border border-dashed border-owner-border bg-owner-plane px-3.5 py-3 text-xs text-owner-muted">
        แผนในอนาคต: เมื่อเชื่อมต่อช่องทางขายอื่น (เช่น LINE OA, Shopee)
        ระบบจะดึงข้อมูลลูกค้าเข้ามาอัตโนมัติทุกครั้งที่มีคำสั่งซื้อ
        ตอนนี้เพิ่มลูกค้าได้ทีละคน หรือนำเข้าจากไฟล์ CSV ทีเดียวหลายคนก็ได้ค่ะ
      </div>
    </div>
  );
}
