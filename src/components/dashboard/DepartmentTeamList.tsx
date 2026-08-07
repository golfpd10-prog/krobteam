"use client";

import { useEffect, useState } from "react";
import Link from "next/link";

import {
  resolveTeamDepartmentHref,
  type TeamDepartmentStatus,
} from "@/lib/team-departments";

// Owner-confirmed layout/style reference (2026-08-03 JSX mockup) -- palette
// re-pointed 2026-08-07 to the new mockup's blue/cyan/purple theme (see
// globals.css's --color-owner-* token comment for the role mapping this
// followed). No icon library is a project dependency (see StudioView.tsx's
// note); each department's `glyph` (see team-departments.ts) substitutes for
// the mockup's lucide-react Icon, and Lock/Clock become emoji glyphs here
// too. Replaces GoblinCompanyBuilding.tsx's 5-floor illustration -- shows
// departments only, never individual persona names (มะลิ/ขนมหวาน/แต้ม etc.
// surface only once the Owner is actually inside a department's own chat).
const POLL_INTERVAL_MS = 4000;

export default function DepartmentTeamList({
  initialDepartments,
}: {
  initialDepartments: TeamDepartmentStatus[];
}) {
  const [departments, setDepartments] = useState(initialDepartments);

  useEffect(() => {
    let cancelled = false;

    async function poll() {
      try {
        const response = await fetch("/api/app/team-departments", {
          cache: "no-store",
        });

        if (!response.ok) {
          return;
        }

        const body = (await response.json()) as {
          departments: TeamDepartmentStatus[];
        };

        if (!cancelled) {
          setDepartments(body.departments);
        }
      } catch {
        // Transient network hiccup -- keep the last known state and try
        // again on the next tick rather than flashing back to a stale UI.
      }
    }

    const interval = setInterval(poll, POLL_INTERVAL_MS);

    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, []);

  return (
    <div className="overflow-hidden rounded-[18px] border border-[#DFE5F3] bg-white shadow-[0_10px_30px_rgba(16,25,54,0.04)]">
      {departments.map((department, index) => (
        <Link
          key={department.id}
          href={resolveTeamDepartmentHref(department)}
          prefetch={false}
          className="flex items-center gap-3.5 px-4 py-3.5"
          style={{
            borderTop: index > 0 ? "1px solid #DFE5F3" : "none",
            opacity: department.unlocked ? 1 : 0.6,
          }}
        >
          <div
            className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-[19px]"
            style={{
              background: department.unlocked
                ? `${department.color}1A`
                : "#E8EDFA",
            }}
          >
            {department.unlocked ? (
              <span aria-hidden>{department.glyph}</span>
            ) : (
              <span aria-hidden className="text-[17px]" style={{ color: "#CBD3E6" }}>
                🔒
              </span>
            )}

            {/* "busy" reuses the same accent-blue treatment as this
                Dashboard's own "กำลังดำเนินการ" KPI tile (src/app/app/
                page.tsx) for one consistent "in progress" meaning app-wide,
                rather than department.color (which is purely decorative/
                categorical per department, not a status signal). */}
            {department.unlocked && department.busy && (
              <div
                className="absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full"
                style={{ background: "#146BFF", border: "2px solid #fff" }}
              />
            )}
          </div>

          <div className="min-w-0 flex-1">
            <div className="mb-1 flex items-center gap-2">
              <span
                className="text-sm font-medium"
                style={{ color: department.unlocked ? "#101936" : "#9AA5C7" }}
              >
                {department.brandName}
              </span>

              {department.unlocked && department.busy && (
                <span
                  className="rounded-full px-1.5 py-0.5 text-[10px] font-medium"
                  style={{ background: "#DFEAFF", color: "#146BFF" }}
                >
                  กำลังทำงาน
                </span>
              )}
            </div>

            <div className="flex flex-wrap gap-1.5">
              {department.capabilities.map((capability) => (
                <span
                  key={capability.label}
                  className="flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px]"
                  style={{
                    background:
                      capability.active && department.unlocked
                        ? "#E7F7E6"
                        : "#F3F6FF",
                    color:
                      capability.active && department.unlocked
                        ? "#0CA30C"
                        : "#9AA5C7",
                  }}
                >
                  {!capability.active && (
                    <span aria-hidden className="text-[9px]">
                      🕐
                    </span>
                  )}
                  {capability.label}
                </span>
              ))}
            </div>
          </div>

          {!department.unlocked && department.lockedReason && (
            <span className="shrink-0 text-[11px]" style={{ color: "#687292" }}>
              {department.lockedReason}
            </span>
          )}
        </Link>
      ))}
    </div>
  );
}
