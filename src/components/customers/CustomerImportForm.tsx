"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";

import { CUSTOMER_CHANNEL_LABELS } from "@/components/customers/CustomerChannelBadge";
import { parseCustomerCsv, type CustomerCsvRow } from "@/lib/customer-csv";

type ImportResponse = {
  ok?: boolean;
  importedCount?: number;
  failedCount?: number;
  errors?: { rowNumber: number; message: string }[];
  error?: string;
  message?: string;
};

const SAMPLE_CSV =
  "name,channel,email,phone,note\n" +
  "สมชาย ใจดี,หน้าร้าน,somchai@example.com,0812345678,ลูกค้าประจำ\n" +
  "สมหญิง รักช้อป,LINE OA,,0898765432,\n";

function downloadSampleCsv() {
  const blob = new Blob(["﻿" + SAMPLE_CSV], {
    type: "text/csv;charset=utf-8;",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "ตัวอย่างไฟล์ลูกค้า.csv";
  link.click();
  URL.revokeObjectURL(url);
}

export default function CustomerImportForm() {
  const router = useRouter();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [fileName, setFileName] = useState<string | null>(null);
  const [rows, setRows] = useState<CustomerCsvRow[]>([]);
  const [headerError, setHeaderError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [result, setResult] = useState<ImportResponse | null>(null);

  const validRows = rows.filter(
    (row) => typeof row.result !== "string",
  );
  const invalidRows = rows.filter(
    (row) => typeof row.result === "string",
  );

  async function handleFileChange(
    event: React.ChangeEvent<HTMLInputElement>,
  ) {
    const file = event.target.files?.[0];

    if (!file) {
      return;
    }

    setFileName(file.name);
    setResult(null);
    setSubmitError(null);

    const text = await file.text();
    const parsed = parseCustomerCsv(text);

    setRows(parsed.rows);
    setHeaderError(parsed.headerError);
  }

  async function handleImport() {
    if (validRows.length === 0) {
      return;
    }

    setIsSubmitting(true);
    setSubmitError(null);

    try {
      const response = await fetch("/api/app/customers/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          rows: validRows.map((row) => ({
            rowNumber: row.rowNumber,
            ...row.body,
          })),
        }),
      });

      const body = (await response.json()) as ImportResponse;

      if (!response.ok || !body.ok) {
        throw new Error(
          body.message || body.error || "นำเข้าข้อมูลไม่สำเร็จ",
        );
      }

      setResult(body);
      setRows([]);
      setFileName(null);

      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }

      router.refresh();
    } catch (caughtError) {
      setSubmitError(
        caughtError instanceof Error
          ? caughtError.message
          : "เกิดข้อผิดพลาดระหว่างนำเข้าข้อมูล",
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div>
      <div className="rounded-[10px] border border-dashed border-owner-border bg-owner-plane px-3.5 py-3 text-xs text-owner-ink-2">
        อัปโหลดไฟล์ CSV ที่มีคอลัมน์{" "}
        <code className="rounded bg-white px-1 py-0.5">name</code> (ชื่อ,
        จำเป็น),{" "}
        <code className="rounded bg-white px-1 py-0.5">channel</code>{" "}
        (ช่องทาง),{" "}
        <code className="rounded bg-white px-1 py-0.5">email</code>,{" "}
        <code className="rounded bg-white px-1 py-0.5">phone</code>,{" "}
        <code className="rounded bg-white px-1 py-0.5">note</code> —
        ใช้ชื่อคอลัมน์ภาษาไทยก็ได้ (ชื่อ, ช่องทาง, อีเมล, เบอร์โทร, โน้ต){" "}
        <button
          type="button"
          onClick={downloadSampleCsv}
          className="font-bold text-owner-brand-dark underline decoration-dotted underline-offset-4"
        >
          ดาวน์โหลดไฟล์ตัวอย่าง
        </button>
      </div>

      <div className="mt-4">
        <input
          ref={fileInputRef}
          type="file"
          accept=".csv,text/csv"
          onChange={(event) => void handleFileChange(event)}
          className="block w-full text-sm text-owner-ink-2 file:mr-3 file:min-h-10 file:rounded-[10px] file:border-0 file:bg-owner-brand file:px-4 file:text-[13px] file:font-bold file:text-white hover:file:bg-owner-brand-dark"
        />
      </div>

      {headerError ? (
        <p className="mt-3 text-[12.5px] font-semibold text-owner-critical">
          {headerError}
        </p>
      ) : null}

      {result ? (
        <div className="mt-4 rounded-[10px] border border-owner-good bg-owner-good-bg px-3.5 py-3 text-[12.5px] font-semibold text-owner-ink">
          นำเข้าสำเร็จ {result.importedCount} รายการ
          {result.failedCount ? ` (ไม่สำเร็จ ${result.failedCount} รายการ)` : ""}
        </div>
      ) : null}

      {submitError ? (
        <p className="mt-3 text-[12.5px] font-semibold text-owner-critical">
          {submitError}
        </p>
      ) : null}

      {fileName && rows.length > 0 ? (
        <div className="mt-5">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <p className="text-[12.5px] font-semibold text-owner-ink-2">
              พบ {rows.length} รายการในไฟล์ {fileName} — ถูกต้อง{" "}
              {validRows.length} รายการ
              {invalidRows.length > 0
                ? `, มีปัญหา ${invalidRows.length} รายการ (จะไม่ถูกนำเข้า)`
                : ""}
            </p>

            <button
              type="button"
              onClick={() => void handleImport()}
              disabled={isSubmitting || validRows.length === 0}
              className="inline-flex min-h-10 items-center justify-center rounded-[10px] bg-owner-brand px-5 text-[13px] font-bold text-white hover:bg-owner-brand-dark disabled:cursor-not-allowed disabled:opacity-60"
            >
              {isSubmitting
                ? "กำลังนำเข้า..."
                : `นำเข้า ${validRows.length} รายการที่ถูกต้อง`}
            </button>
          </div>

          <div className="max-h-96 overflow-auto rounded-[10px] border border-owner-grid">
            <table className="w-full min-w-[640px] border-collapse text-[12.5px]">
              <thead>
                <tr>
                  <th className="border-b border-owner-grid bg-owner-plane px-2.5 py-2 text-left text-[11px] font-semibold uppercase text-owner-muted">
                    แถว
                  </th>
                  <th className="border-b border-owner-grid bg-owner-plane px-2.5 py-2 text-left text-[11px] font-semibold uppercase text-owner-muted">
                    ชื่อ
                  </th>
                  <th className="border-b border-owner-grid bg-owner-plane px-2.5 py-2 text-left text-[11px] font-semibold uppercase text-owner-muted">
                    ช่องทาง
                  </th>
                  <th className="border-b border-owner-grid bg-owner-plane px-2.5 py-2 text-left text-[11px] font-semibold uppercase text-owner-muted">
                    สถานะ
                  </th>
                </tr>
              </thead>

              <tbody>
                {rows.map((row) => {
                  const isValid = typeof row.result !== "string";

                  return (
                    <tr
                      key={row.rowNumber}
                      className="border-b border-owner-grid last:border-b-0"
                    >
                      <td className="px-2.5 py-2 text-owner-ink-2">
                        {row.rowNumber}
                      </td>
                      <td className="px-2.5 py-2 text-owner-ink">
                        {row.raw.name || "—"}
                      </td>
                      <td className="px-2.5 py-2 text-owner-ink-2">
                        {isValid
                          ? CUSTOMER_CHANNEL_LABELS[
                              (row.result as { channel: keyof typeof CUSTOMER_CHANNEL_LABELS })
                                .channel
                            ]
                          : row.raw.channel || "—"}
                      </td>
                      <td className="px-2.5 py-2">
                        {isValid ? (
                          <span className="text-owner-good">✓ พร้อมนำเข้า</span>
                        ) : (
                          <span className="text-owner-critical">
                            ✗ {row.result as string}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}
    </div>
  );
}
