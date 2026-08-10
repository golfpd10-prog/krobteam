"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

export type SocialAccountSummary = {
  id: number;
  pageId: string;
  pageName: string;
  connectedAt: string;
  expiresAt: string | null;
  status: "active" | "expiring_soon" | "inactive";
  followerCount: number | null;
};

function formatDate(value: string): string {
  // timeZone pinned explicitly -- without it this defaults to whatever
  // timezone the running environment happens to be in, which differs
  // between the server (Node process, not necessarily Bangkok) and the
  // browser (the Owner's local timezone), so the server-rendered and
  // client-rendered strings differed and React threw a hydration
  // mismatch. Same fix already applied everywhere else in this codebase
  // that formats a date (e.g. the Dashboard's formatGreetingDate,
  // CustomerList.tsx's formatMemberSince, OwnerActivityTable.tsx's
  // formatDate) -- this one was just missed.
  return new Intl.DateTimeFormat("th-TH", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Bangkok",
  }).format(new Date(value));
}

function formatFollowerCount(value: number): string {
  return `${value.toLocaleString("th-TH")} ผู้ติดตาม`;
}

function StatusBadge({
  status,
}: {
  status: SocialAccountSummary["status"];
}) {
  if (status === "inactive") {
    return (
      <span className="rounded-full bg-red-100 px-2 py-0.5 text-[11px] font-semibold text-red-700">
        หมดอายุแล้ว
      </span>
    );
  }

  if (status === "expiring_soon") {
    return (
      <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
        ใกล้หมดอายุ
      </span>
    );
  }

  return null;
}

export default function ConnectionsManager({
  initialAccounts,
}: {
  initialAccounts: SocialAccountSummary[];
}) {
  const router = useRouter();

  const [deletingId, setDeletingId] = useState<
    number | null
  >(null);
  const [error, setError] = useState<string | null>(
    null,
  );

  async function handleDisconnect(
    account: SocialAccountSummary,
  ) {
    const confirmed = window.confirm(
      `ต้องการยกเลิกการเชื่อมต่อ "${account.pageName}" ใช่หรือไม่? ประวัติการโพสต์ของ Page นี้จะถูกลบไปด้วย และกู้คืนไม่ได้`,
    );

    if (!confirmed) {
      return;
    }

    setError(null);
    setDeletingId(account.id);

    try {
      const response = await fetch(
        `/api/app/publishing/accounts/${account.id}`,
        { method: "DELETE" },
      );

      const body = (await response.json()) as {
        message?: string;
        error?: string;
      };

      if (!response.ok) {
        throw new Error(
          body.error ||
            body.message ||
            "ยกเลิกการเชื่อมต่อไม่สำเร็จ",
        );
      }

      router.refresh();
    } catch (caughtError) {
      setError(
        caughtError instanceof Error
          ? caughtError.message
          : "เกิดข้อผิดพลาดระหว่างยกเลิกการเชื่อมต่อ",
      );
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <div className="space-y-5">
      <div className="rounded-[14px] border border-owner-border bg-owner-surface px-5 py-4.5">
        <div className="flex flex-wrap items-center justify-between gap-y-2">
          <div>
            <div className="text-[15px] font-bold text-owner-ink">
              จัดการการเชื่อมต่อ Facebook
            </div>
            <div className="text-[12.5px] text-owner-ink-2">
              Page ที่เชื่อมต่อไว้ทั้งหมด
            </div>
          </div>

          <a
            href="/api/app/publishing/facebook/connect"
            className="rounded-lg bg-owner-brand px-3.5 py-2 text-[13px] font-semibold text-white hover:opacity-90"
          >
            เชื่อมต่อ Page เพิ่ม
          </a>
        </div>
      </div>

      {error ? (
        <p className="rounded-lg bg-red-50 px-3 py-2 text-[12.5px] font-semibold text-red-700">
          {error}
        </p>
      ) : null}

      {initialAccounts.length === 0 ? (
        <div className="rounded-[14px] border border-owner-border bg-owner-surface px-5 py-4.5 text-[13px] text-owner-ink-2">
          ยังไม่ได้เชื่อมต่อ Facebook Page กดปุ่ม
          &quot;เชื่อมต่อ Page เพิ่ม&quot; ด้านบนเพื่อเริ่ม
        </div>
      ) : (
        <div className="rounded-[14px] border border-owner-border bg-owner-surface px-5 py-4.5">
          <ul className="divide-y divide-owner-border">
            {initialAccounts.map((account) => (
              <li
                key={account.id}
                className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
              >
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-[13.5px] font-semibold text-owner-ink">
                      {account.pageName}
                    </span>
                    <StatusBadge status={account.status} />
                  </div>
                  <div className="text-[12px] text-owner-ink-2">
                    เชื่อมต่อเมื่อ{" "}
                    {formatDate(account.connectedAt)}
                    {account.followerCount !== null ? (
                      <>
                        {" "}
                        ·{" "}
                        {formatFollowerCount(
                          account.followerCount,
                        )}
                        {" "}
                        <span className="text-owner-muted">
                          (อัปเดตทุกประมาณ 5 นาที)
                        </span>
                      </>
                    ) : null}
                  </div>
                </div>

                <div className="flex shrink-0 gap-2">
                  {account.status !== "active" ? (
                    <a
                      href="/api/app/publishing/facebook/connect"
                      className="rounded-lg bg-owner-brand px-3 py-1.5 text-[12.5px] font-semibold text-white hover:opacity-90"
                    >
                      เชื่อมต่อใหม่
                    </a>
                  ) : null}

                  <button
                    type="button"
                    onClick={() =>
                      void handleDisconnect(account)
                    }
                    disabled={deletingId === account.id}
                    className="rounded-lg border border-red-200 px-3 py-1.5 text-[12.5px] font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50"
                  >
                    {deletingId === account.id
                      ? "กำลังยกเลิก..."
                      : "ยกเลิกการเชื่อมต่อ"}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* This page only ever managed the Facebook connection itself --
          composing/scheduling content already lives in Studio + Agenda CMO
          (see page.tsx's Round 4 C3 comment: the old one-off composer here
          was removed in favor of StudioPostTab.tsx). Once those two pages
          fully cover what an Owner needs day-to-day, this page's own UI
          can shrink further or fold into Company's "connections" section
          -- not done yet since disconnecting/reconnecting a Page still
          needs a home somewhere. */}
      <div className="rounded-[14px] border border-owner-border bg-owner-surface px-5 py-4.5 text-[12.5px] text-owner-ink-2">
        ตั้งค่าข้อมูลแบรนด์ (โลโก้ ลายเซ็น ตราประทับ) ได้ที่หน้า{" "}
        <Link
          href="/app/company"
          className="font-semibold text-owner-brand-dark hover:underline"
        >
          Company
        </Link>{" "}
        และสร้าง/ตั้งเวลาโพสต์ได้ที่หน้า{" "}
        <Link
          href="/app/studio"
          className="font-semibold text-owner-brand-dark hover:underline"
        >
          Studio
        </Link>
      </div>
    </div>
  );
}
