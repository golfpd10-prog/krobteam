"use client";

import { useCallback, useEffect, useState } from "react";

import {
  SectionCard,
  WEBSITE_AUDIT_CHANGED_EVENT,
} from "@/components/dashboard/WebsiteFormPrimitives";
import type { AuditEntry } from "@/lib/admin-audit";

// "ประวัติการแก้ไข": website.save / restore / upload rows from
// admin_audit_log (GET /api/dashboard/website/history), newest first.
// refreshKey is bumped by the parent form after its own save/restore.

export function formatAuditTime(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? iso
    : date.toLocaleString("th-TH", {
        timeZone: "Asia/Bangkok",
        dateStyle: "medium",
        timeStyle: "short",
      });
}

// content.js.bak-20261216-061621-ab12 -> "2026-12-16 06:16:21"
export function formatBackupName(filename: unknown): string {
  const match =
    typeof filename === "string"
      ? /bak-(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})/.exec(filename)
      : null;
  return match
    ? `${match[1]}-${match[2]}-${match[3]} ${match[4]}:${match[5]}:${match[6]}`
    : String(filename ?? "");
}

const UPLOAD_KIND_LABELS: Record<string, string> = {
  image: "รูปภาพ",
  logo: "โลโก้",
  video: "วิดีโอ",
};

function describe(entry: AuditEntry): { title: string; detail: string | null } {
  switch (entry.action) {
    case "website.save":
      return { title: "บันทึกเนื้อหาเว็บไซต์", detail: null };
    case "website.restore":
      return {
        title: "ย้อนกลับไปใช้เวอร์ชันก่อนหน้า",
        detail: `จาก backup ${formatBackupName(entry.detail.restoredFrom)}`,
      };
    case "website.upload":
      return {
        title: `อัปโหลด${UPLOAD_KIND_LABELS[String(entry.detail.kind)] ?? "ไฟล์"}`,
        detail: typeof entry.detail.url === "string" ? entry.detail.url : null,
      };
    default:
      return { title: entry.action, detail: null };
  }
}

type LoadState = "idle" | "loading" | "error";

export default function WebsiteAuditHistory({ refreshKey }: { refreshKey: number }) {
  const [entries, setEntries] = useState<AuditEntry[] | null>(null);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loadState, setLoadState] = useState<LoadState>("idle");

  const load = useCallback(async (nextPage: number) => {
    setLoadState("loading");

    try {
      const response = await fetch(`/api/dashboard/website/history?page=${nextPage}`, {
        cache: "no-store",
      });

      if (!response.ok) {
        setLoadState("error");
        return;
      }

      const body = (await response.json()) as { entries: AuditEntry[]; hasMore: boolean };
      setEntries((current) =>
        nextPage === 1 ? body.entries : [...(current ?? []), ...body.entries],
      );
      setPage(nextPage);
      setHasMore(body.hasMore);
      setLoadState("idle");
    } catch {
      setLoadState("error");
    }
  }, []);

  useEffect(() => {
    // Fetch-on-mount/refresh: setState happens after the awaited fetch.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load(1);
  }, [load, refreshKey]);

  useEffect(() => {
    const reload = () => void load(1);
    window.addEventListener(WEBSITE_AUDIT_CHANGED_EVENT, reload);
    return () => window.removeEventListener(WEBSITE_AUDIT_CHANGED_EVENT, reload);
  }, [load]);

  return (
    <SectionCard
      title="ประวัติการแก้ไข"
      description="ใคร save, ย้อนกลับเวอร์ชัน หรืออัปโหลดไฟล์ เมื่อไร (เริ่มเก็บตั้งแต่ 16 ธ.ค. 2569)"
    >
      <div className="mb-3 flex justify-end">
        <button
          type="button"
          onClick={() => void load(1)}
          disabled={loadState === "loading"}
          className="min-h-9 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
        >
          {loadState === "loading" ? "กำลังโหลด..." : "โหลดใหม่"}
        </button>
      </div>

      {loadState === "error" ? (
        <div className="mb-3 rounded-xl bg-red-50 px-4 py-3 text-sm font-semibold text-red-700" role="alert">
          โหลดประวัติไม่สำเร็จ
          <button
            type="button"
            onClick={() => void load(page === 1 || !entries ? 1 : page + 1)}
            className="ml-3 underline"
          >
            ลองใหม่
          </button>
        </div>
      ) : null}

      {entries === null ? (
        loadState === "loading" ? (
          <p className="text-sm text-slate-500">กำลังโหลดประวัติ...</p>
        ) : null
      ) : entries.length === 0 ? (
        <p className="text-sm text-slate-500">ยังไม่มีประวัติการแก้ไข</p>
      ) : (
        <ol className="divide-y divide-slate-100">
          {entries.map((entry) => {
            const { title, detail } = describe(entry);

            return (
              <li
                key={entry.id}
                className="flex flex-col gap-1 py-2.5 sm:flex-row sm:items-start sm:justify-between sm:gap-4"
              >
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-slate-800">{title}</p>
                  {detail ? (
                    <p className="break-all text-xs text-slate-500">{detail}</p>
                  ) : null}
                </div>
                <div className="shrink-0 text-xs text-slate-500 sm:text-right">
                  <p className="font-medium text-slate-700">
                    {entry.userEmail ?? (entry.userId === null ? "ระบบ" : "ผู้ใช้ที่ถูกลบแล้ว")}
                  </p>
                  <p>{formatAuditTime(entry.createdAt)}</p>
                </div>
              </li>
            );
          })}
        </ol>
      )}

      {entries && hasMore ? (
        <div className="mt-3 flex justify-center">
          <button
            type="button"
            onClick={() => void load(page + 1)}
            disabled={loadState === "loading"}
            className="min-h-10 rounded-xl border border-slate-300 bg-white px-5 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
          >
            ดูเพิ่ม
          </button>
        </div>
      ) : null}
    </SectionCard>
  );
}
