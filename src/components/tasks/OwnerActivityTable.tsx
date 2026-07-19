"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import type {
  OwnerActivityRow,
  OwnerActivityStatusKey,
} from "@/lib/owner-activity";
import {
  getOwnerPersona,
  OWNER_PERSONAS,
  type OwnerPersonaKey,
} from "@/lib/owner-personas";

const STATUS_DOT_CLASSES: Record<OwnerActivityStatusKey, string> = {
  good: "bg-owner-good",
  warning: "bg-owner-warning",
  warningOpen: "bg-owner-warning",
  critical: "bg-owner-critical",
};

const STATUS_BADGE_CLASSES: Record<OwnerActivityStatusKey, string> = {
  good: "bg-owner-good-bg text-[#0a7a0a]",
  warning: "bg-owner-warning-bg text-[#8a6100]",
  warningOpen: "bg-owner-warning-bg text-[#8a6100]",
  critical: "bg-owner-critical-bg text-[#a02020]",
};

function formatDate(value: string): string {
  return new Intl.DateTimeFormat("th-TH", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Bangkok",
  }).format(new Date(value));
}

export default function OwnerActivityTable({
  rows,
}: {
  rows: OwnerActivityRow[];
}) {
  const router = useRouter();
  const [teamFilter, setTeamFilter] = useState<
    OwnerPersonaKey | "all"
  >("all");

  const filteredRows = rows.filter(
    (row) => teamFilter === "all" || row.team === teamFilter,
  );

  return (
    <div>
      <div className="mb-4 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => setTeamFilter("all")}
          className={[
            "rounded-full border px-3.5 py-1.5 text-[12.5px] font-semibold",
            teamFilter === "all"
              ? "border-owner-brand bg-owner-brand text-white"
              : "border-owner-border text-owner-ink-2",
          ].join(" ")}
        >
          ทั้งหมด
        </button>

        {OWNER_PERSONAS.map((persona) => (
          <button
            key={persona.key}
            type="button"
            onClick={() => setTeamFilter(persona.key)}
            className={[
              "rounded-full border px-3.5 py-1.5 text-[12.5px] font-semibold",
              teamFilter === persona.key
                ? "border-owner-brand bg-owner-brand text-white"
                : "border-owner-border text-owner-ink-2",
            ].join(" ")}
          >
            {persona.name}
          </button>
        ))}
      </div>

      <table className="w-full border-collapse text-[13px]">
        <thead>
          <tr>
            <th className="border-b border-owner-grid px-2.5 pb-2.5 text-left text-[11.5px] font-semibold uppercase tracking-[0.03em] text-owner-muted">
              ชื่องาน
            </th>
            <th className="border-b border-owner-grid px-2.5 pb-2.5 text-left text-[11.5px] font-semibold uppercase tracking-[0.03em] text-owner-muted">
              ทีมที่รับผิดชอบ
            </th>
            <th className="border-b border-owner-grid px-2.5 pb-2.5 text-left text-[11.5px] font-semibold uppercase tracking-[0.03em] text-owner-muted">
              สถานะ
            </th>
            <th className="border-b border-owner-grid px-2.5 pb-2.5 text-left text-[11.5px] font-semibold uppercase tracking-[0.03em] text-owner-muted">
              วันที่สร้าง
            </th>
          </tr>
        </thead>

        <tbody>
          {filteredRows.length === 0 ? (
            <tr>
              <td
                colSpan={4}
                className="px-2.5 py-6 text-[12px] text-owner-muted"
              >
                ไม่มีงานของทีมนี้
              </td>
            </tr>
          ) : (
            filteredRows.map((row) => (
              <tr
                key={row.taskId}
                onClick={() =>
                  router.push(`/app/tasks/${row.taskId}`)
                }
                className="cursor-pointer border-b border-owner-grid last:border-b-0 hover:bg-owner-brand-soft"
              >
                <td className="px-2.5 py-3 text-owner-ink">
                  {row.title}
                </td>
                <td className="px-2.5 py-3 text-owner-ink-2">
                  {getOwnerPersona(row.team).name}
                </td>
                <td className="px-2.5 py-3">
                  <span
                    className={[
                      "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold",
                      STATUS_BADGE_CLASSES[row.statusKey],
                    ].join(" ")}
                  >
                    <span
                      className={[
                        "h-[7px] w-[7px] rounded-full",
                        STATUS_DOT_CLASSES[row.statusKey],
                      ].join(" ")}
                    />
                    {row.statusLabel}
                  </span>
                </td>
                <td className="px-2.5 py-3 text-owner-ink-2">
                  {formatDate(row.createdAt)}
                </td>
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}
