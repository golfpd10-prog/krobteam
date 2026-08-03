"use client";

import { useEffect, useState } from "react";
import Link from "next/link";

import {
  resolveTeamDepartmentHref,
  type TeamDepartmentStatus,
} from "@/lib/team-departments";

// Owner-confirmed layout/style reference (2026-08-03 JSX mockup) -- palette
// matches Billing/Studio/Marketing exactly (same INK/PAPER/TEAL/GOLD/MUTED/
// ROSE values). No icon library is a project dependency (see StudioView.tsx's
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
    <div className="overflow-hidden rounded-2xl border border-[#E4DECC] bg-white">
      {departments.map((department, index) => (
        <Link
          key={department.id}
          href={resolveTeamDepartmentHref(department)}
          prefetch={false}
          className="flex items-center gap-3.5 px-4 py-3.5"
          style={{
            borderTop: index > 0 ? "1px solid #F0EDE1" : "none",
            opacity: department.unlocked ? 1 : 0.6,
          }}
        >
          <div
            className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-[19px]"
            style={{
              background: department.unlocked
                ? `${department.color}1A`
                : "#F2F0E8",
            }}
          >
            {department.unlocked ? (
              <span aria-hidden>{department.glyph}</span>
            ) : (
              <span aria-hidden className="text-[17px]" style={{ color: "#C7C2B0" }}>
                🔒
              </span>
            )}

            {department.unlocked && department.busy && (
              <div
                className="absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full"
                style={{ background: "#D4A657", border: "2px solid #fff" }}
              />
            )}
          </div>

          <div className="min-w-0 flex-1">
            <div className="mb-1 flex items-center gap-2">
              <span
                className="text-sm font-medium"
                style={{ color: department.unlocked ? "#1C2027" : "#B5AF9C" }}
              >
                {department.brandName}
              </span>

              {department.unlocked && department.busy && (
                <span
                  className="rounded-full px-1.5 py-0.5 text-[10px] font-medium"
                  style={{ background: "#D4A65722", color: "#D4A657" }}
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
                        ? "#F0F7F4"
                        : "#F5F2EA",
                    color:
                      capability.active && department.unlocked
                        ? "#2F7A6E"
                        : "#B5AF9C",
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
            <span className="shrink-0 text-[11px]" style={{ color: "#8A8577" }}>
              {department.lockedReason}
            </span>
          )}
        </Link>
      ))}
    </div>
  );
}
