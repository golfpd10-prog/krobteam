"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import CustomerChannelBadge, {
  CUSTOMER_CHANNEL_LABELS,
} from "@/components/customers/CustomerChannelBadge";
import CustomerSegmentBadge from "@/components/customers/CustomerSegmentBadge";
import {
  CUSTOMER_CHANNEL_VALUES,
  CUSTOMER_SEGMENT_LABEL,
  CUSTOMER_SEGMENT_VALUES,
  deriveCustomerSegment,
  type Customer,
  type CustomerChannel,
  type CustomerSegment,
} from "@/lib/customer-types";

const PAGE_SIZE = 10;

type SegmentFilter = CustomerSegment | "all";

const SEGMENT_FILTERS: SegmentFilter[] = ["all", ...CUSTOMER_SEGMENT_VALUES];

function formatBaht(amount: number): string {
  return `฿${Math.round(amount).toLocaleString("th-TH")}`;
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
  const [segmentFilter, setSegmentFilter] = useState<SegmentFilter>("all");
  const [selectedIds, setSelectedIds] = useState<Set<number>>(
    new Set(),
  );
  const [page, setPage] = useState(1);

  const normalizedSearch = search.trim().toLowerCase();

  const filteredCustomers = customers.filter((customer) => {
    if (channelFilter !== "all" && customer.channel !== channelFilter) {
      return false;
    }

    if (
      segmentFilter !== "all" &&
      deriveCustomerSegment(customer.orderCount) !== segmentFilter
    ) {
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

  // Selection/pagination both reset whenever the visible set changes --
  // same reasoning as CommerceOrdersTab.tsx's selection-clear effect: a
  // selection or page made under one filter view shouldn't silently carry
  // over to a different, now-hidden set of rows.
  useEffect(() => {
    setSelectedIds(new Set());
    setPage(1);
  }, [search, channelFilter, segmentFilter]);

  const pageCount = Math.max(
    1,
    Math.ceil(filteredCustomers.length / PAGE_SIZE),
  );
  const currentPage = Math.min(page, pageCount);
  const pageStart = (currentPage - 1) * PAGE_SIZE;
  const pagedCustomers = filteredCustomers.slice(
    pageStart,
    pageStart + PAGE_SIZE,
  );

  const allFilteredSelected =
    filteredCustomers.length > 0 &&
    filteredCustomers.every((customer) =>
      selectedIds.has(customer.id),
    );

  const returningCount = customers.filter(
    (customer) => deriveCustomerSegment(customer.orderCount) === "returning",
  ).length;

  const averageSpend =
    customers.length === 0
      ? 0
      : customers.reduce((sum, customer) => sum + customer.totalSpend, 0) /
        customers.length;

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
      {/* 3 summary cards -- ลูกค้าทั้งหมด/ลูกค้าประจำ are real counts from
          the customers array; ยอดใช้จ่ายเฉลี่ย is total qualifying spend
          (see owner-customers.ts's SPEND_QUALIFYING_STATUSES) divided by
          customer count, not hardcoded. */}
      <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="flex items-center gap-3 rounded-[15px] border border-owner-border bg-owner-surface p-4 shadow-[0_10px_30px_rgba(16,25,54,0.04)]">
          <span className="flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-[11px] bg-owner-brand-soft text-[15px] text-owner-brand-dark">
            ♙
          </span>
          <span>
            <span className="block text-[11.5px] text-owner-ink-2">
              ลูกค้าทั้งหมด
            </span>
            <span className="block text-[20px] font-bold leading-none text-owner-ink">
              {customers.length}
            </span>
          </span>
        </div>

        <div className="flex items-center gap-3 rounded-[15px] border border-owner-border bg-owner-surface p-4 shadow-[0_10px_30px_rgba(16,25,54,0.04)]">
          <span className="flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-[11px] bg-owner-good-bg text-[15px] text-owner-good">
            ♥
          </span>
          <span>
            <span className="block text-[11.5px] text-owner-ink-2">
              ลูกค้าประจำ
            </span>
            <span className="block text-[20px] font-bold leading-none text-owner-ink">
              {returningCount}
            </span>
          </span>
        </div>

        <div className="flex items-center gap-3 rounded-[15px] border border-owner-border bg-owner-surface p-4 shadow-[0_10px_30px_rgba(16,25,54,0.04)]">
          <span className="flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-[11px] bg-owner-warning-bg text-[15px] text-owner-warning">
            ●
          </span>
          <span>
            <span className="block text-[11.5px] text-owner-ink-2">
              ยอดใช้จ่ายเฉลี่ย
            </span>
            <span className="block text-[20px] font-bold leading-none text-owner-ink">
              {formatBaht(averageSpend)}
            </span>
          </span>
        </div>
      </div>

      {/* Segment filter pills -- no VIP tab (see customer-types.ts's
          CustomerSegment comment: no VIP mechanism exists yet, deliberately
          not invented for this pass). */}
      <div className="mb-3 flex flex-wrap gap-2">
        {SEGMENT_FILTERS.map((filter) => (
          <button
            key={filter}
            type="button"
            onClick={() => setSegmentFilter(filter)}
            className={[
              "rounded-full border px-3.5 py-1.5 text-[12.5px] font-semibold",
              segmentFilter === filter
                ? "border-owner-brand bg-owner-brand text-white"
                : "border-owner-border text-owner-ink-2",
            ].join(" ")}
          >
            {filter === "all" ? "ทั้งหมด" : CUSTOMER_SEGMENT_LABEL[filter]}
          </button>
        ))}
      </div>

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

        {/* title lives on this wrapping span, not the <button>, because
            disabled buttons don't receive pointer/hover events in
            Chrome/Firefox -- a title on a disabled button never shows a
            native tooltip. */}
        <span
          title={
            selectedIds.size === 0
              ? "เลือกลูกค้าที่ต้องการ export ก่อน (ติ๊กที่หัวตารางเพื่อเลือกทั้งหมด)"
              : undefined
          }
        >
          <button
            type="button"
            onClick={handleExport}
            disabled={selectedIds.size === 0}
            aria-label={
              selectedIds.size === 0
                ? "Export ข้อมูล — เลือกลูกค้าที่ต้องการ export ก่อน (ติ๊กที่หัวตารางเพื่อเลือกทั้งหมด)"
                : undefined
            }
            className="inline-flex min-h-10 items-center justify-center rounded-[10px] border border-owner-border px-4 text-[13px] font-bold text-owner-ink-2 hover:bg-owner-plane disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent"
          >
            ⇩ Export ข้อมูล
            {selectedIds.size > 0 ? ` (${selectedIds.size})` : ""}
          </button>
        </span>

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
        <>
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
                    ลูกค้า
                  </th>
                  <th className="border-b border-owner-grid px-2.5 pb-2.5 text-left text-[11.5px] font-semibold uppercase tracking-[0.03em] text-owner-muted">
                    เบอร์โทร
                  </th>
                  <th className="border-b border-owner-grid px-2.5 pb-2.5 text-left text-[11.5px] font-semibold uppercase tracking-[0.03em] text-owner-muted">
                    อีเมล
                  </th>
                  <th className="border-b border-owner-grid px-2.5 pb-2.5 text-left text-[11.5px] font-semibold uppercase tracking-[0.03em] text-owner-muted">
                    ช่องทาง
                  </th>
                  <th className="border-b border-owner-grid px-2.5 pb-2.5 text-left text-[11.5px] font-semibold uppercase tracking-[0.03em] text-owner-muted">
                    กลุ่ม
                  </th>
                  <th className="border-b border-owner-grid px-2.5 pb-2.5 text-right text-[11.5px] font-semibold uppercase tracking-[0.03em] text-owner-muted">
                    ยอดใช้จ่าย
                  </th>
                </tr>
              </thead>

              <tbody>
                {pagedCustomers.map((customer) => (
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
                    <td className="px-2.5 py-3">
                      <div className="font-semibold text-owner-ink">
                        {customer.name}
                      </div>
                      <div className="text-[11px] text-owner-muted">
                        {customer.code}
                      </div>
                    </td>
                    <td className="px-2.5 py-3 text-owner-ink-2">
                      {customer.phone || "—"}
                    </td>
                    <td className="px-2.5 py-3 text-owner-ink-2">
                      {customer.email || "—"}
                    </td>
                    <td className="px-2.5 py-3">
                      <CustomerChannelBadge channel={customer.channel} />
                    </td>
                    <td className="px-2.5 py-3">
                      <CustomerSegmentBadge
                        segment={deriveCustomerSegment(customer.orderCount)}
                      />
                    </td>
                    <td className="px-2.5 py-3 text-right font-semibold text-owner-ink">
                      {formatBaht(customer.totalSpend)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[12.5px] text-owner-muted">
            <span>
              แสดง {pageStart + 1}–
              {Math.min(pageStart + PAGE_SIZE, filteredCustomers.length)} จาก{" "}
              {filteredCustomers.length} รายการ
            </span>

            {pageCount > 1 && (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  disabled={currentPage === 1}
                  className="flex h-7 w-7 items-center justify-center rounded-lg border border-owner-border text-owner-ink-2 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  ‹
                </button>

                {Array.from({ length: pageCount }, (_, i) => i + 1).map(
                  (pageNumber) => (
                    <button
                      key={pageNumber}
                      type="button"
                      onClick={() => setPage(pageNumber)}
                      className={[
                        "flex h-7 w-7 items-center justify-center rounded-lg border text-[12px] font-semibold",
                        pageNumber === currentPage
                          ? "border-owner-brand bg-owner-brand text-white"
                          : "border-owner-border text-owner-ink-2",
                      ].join(" ")}
                    >
                      {pageNumber}
                    </button>
                  ),
                )}

                <button
                  type="button"
                  onClick={() => setPage((p) => Math.min(pageCount, p + 1))}
                  disabled={currentPage === pageCount}
                  className="flex h-7 w-7 items-center justify-center rounded-lg border border-owner-border text-owner-ink-2 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  ›
                </button>
              </div>
            )}
          </div>
        </>
      )}

      <div className="mt-4 rounded-[10px] border border-dashed border-owner-border bg-owner-plane px-3.5 py-3 text-xs text-owner-muted">
        แผนในอนาคต: เมื่อเชื่อมต่อช่องทางขายอื่น (เช่น LINE OA, Shopee)
        ระบบจะดึงข้อมูลลูกค้าเข้ามาอัตโนมัติทุกครั้งที่มีคำสั่งซื้อ
        ตอนนี้เพิ่มลูกค้าได้ทีละคน หรือนำเข้าจากไฟล์ CSV ทีเดียวหลายคนก็ได้ค่ะ
      </div>
    </div>
  );
}
