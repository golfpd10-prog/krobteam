"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

import {
  DEPARTMENT_LABEL,
  GATED_DEPARTMENTS,
  type GatedDepartment,
} from "@/lib/plan-access";

function isGatedDepartment(value: string | null): value is GatedDepartment {
  return (
    value !== null &&
    (GATED_DEPARTMENTS as string[]).includes(value)
  );
}

// Mounted once in src/app/app/layout.tsx (shared shell for every /app/*
// page) -- proxy.ts redirects a blocked department to /app (or wherever
// the Owner already has access) with ?upgradeRequired=<department>, and
// this picks that up client-side to show the popup on landing rather than
// ever rendering the blocked page's content.
export default function UpgradeRequiredModal() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const requiredDepartmentParam = searchParams.get("upgradeRequired");

  if (!isGatedDepartment(requiredDepartmentParam)) {
    return null;
  }

  const departmentLabel = DEPARTMENT_LABEL[requiredDepartmentParam];

  function handleClose() {
    const params = new URLSearchParams(searchParams.toString());
    params.delete("upgradeRequired");

    const query = params.toString();
    router.replace(query ? `${pathname}?${query}` : pathname);
  }

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/40 px-4"
      onClick={handleClose}
    >
      <div
        className="w-full max-w-[380px] rounded-2xl border border-owner-border bg-owner-surface p-6 text-center shadow-xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-owner-warning-bg text-[22px]">
          🔒
        </div>

        <h2 className="mb-1.5 text-[15px] font-bold text-owner-ink">
          อัพเกรดแพ็กเกจเพื่อเข้าใช้งาน
        </h2>

        <p className="mb-5 text-[13px] text-owner-ink-2">
          แพ็กเกจปัจจุบันยังไม่ครอบคลุมทีม {departmentLabel} — อัพเกรดแพ็กเกจ
          เพื่อปลดล็อกการใช้งานได้เลย
        </p>

        <div className="flex justify-center gap-2">
          <button
            type="button"
            onClick={handleClose}
            className="rounded-lg border border-owner-border px-4 py-2 text-[13px] font-semibold text-owner-ink-2"
          >
            ปิด
          </button>

          <Link
            href="/app/billing?tab=packages"
            className="rounded-lg bg-owner-brand px-4 py-2 text-[13px] font-semibold text-white"
          >
            ดูแพ็กเกจ
          </Link>
        </div>
      </div>
    </div>
  );
}
