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

export type CommerceShopSummary = {
  id: number;
  // Effective name (displayName if set, else rawShopName) -- what's shown
  // normally. rawShopName/displayName below exist only to drive the edit
  // control (pre-fill with the current override, or blank if none).
  shopName: string;
  rawShopName: string;
  displayName: string | null;
  connectedAt: string;
  orderCount: number;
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

function formatOrderCount(value: number): string {
  return `${value.toLocaleString("th-TH")} ออเดอร์`;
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

function ComingSoonBadge() {
  return (
    <span className="rounded-full bg-owner-plane px-2.5 py-1 text-[11px] font-semibold text-owner-ink-2">
      เร็วๆ นี้
    </span>
  );
}

type PlatformMeta = {
  label: string;
  abbr: string;
  bg: string;
};

// Flat brand-color badges, same convention as CommerceOrdersTab.tsx's
// PLATFORM_LOGO (lazada/shopee colors match exactly, kept consistent
// rather than reinvented) -- white text throughout since every color here
// is dark/saturated enough for it, no per-instance contrast calc needed.
const FACEBOOK_META: PlatformMeta = { label: "Facebook", abbr: "f", bg: "#1877F2" };
const INSTAGRAM_META: PlatformMeta = { label: "Instagram", abbr: "IG", bg: "#C13584" };
const LINE_META: PlatformMeta = { label: "LINE", abbr: "L", bg: "#06C755" };
const TIKTOK_META: PlatformMeta = { label: "TikTok", abbr: "TT", bg: "#000000" };
const LAZADA_META: PlatformMeta = { label: "Lazada", abbr: "L", bg: "#0F146D" };
const SHOPEE_META: PlatformMeta = { label: "Shopee", abbr: "S", bg: "#EE4D2D" };
const TIKTOK_SHOP_META: PlatformMeta = { label: "TikTok Shop", abbr: "TS", bg: "#000000" };

function PlatformLogo({
  meta,
  size = 32,
}: {
  meta: PlatformMeta;
  size?: number;
}) {
  return (
    <div
      className="flex shrink-0 items-center justify-center rounded-lg font-bold text-white"
      style={{
        width: size,
        height: size,
        background: meta.bg,
        fontSize: Math.round(size * 0.4),
      }}
    >
      {meta.abbr}
    </div>
  );
}

function ComingSoonCard({ meta }: { meta: PlatformMeta }) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-[14px] border border-owner-border bg-owner-surface px-5 py-4">
      <div className="flex items-center gap-3">
        <PlatformLogo meta={meta} />
        <span className="text-[13.5px] font-semibold text-owner-ink">
          {meta.label}
        </span>
      </div>
      <ComingSoonBadge />
    </div>
  );
}

function CategoryHeading({ children }: { children: React.ReactNode }) {
  return (
    <h3 className="mb-3 text-[13px] font-bold text-owner-ink">{children}</h3>
  );
}

function FacebookCard({
  accounts,
  deletingId,
  onDisconnect,
}: {
  accounts: SocialAccountSummary[];
  deletingId: number | null;
  onDisconnect: (account: SocialAccountSummary) => void;
}) {
  return (
    <div className="rounded-[14px] border border-owner-border bg-owner-surface px-5 py-4.5">
      <div className="flex flex-wrap items-center justify-between gap-y-2">
        <div className="flex items-center gap-3">
          <PlatformLogo meta={FACEBOOK_META} />
          <div>
            <div className="text-[15px] font-bold text-owner-ink">
              Facebook
            </div>
            <div className="text-[12.5px] text-owner-ink-2">
              Page ที่เชื่อมต่อไว้ทั้งหมด
            </div>
          </div>
        </div>

        <a
          href="/api/app/publishing/facebook/connect"
          className="rounded-lg bg-owner-brand px-3.5 py-2 text-[13px] font-semibold text-white hover:opacity-90"
        >
          เชื่อมต่อ Page เพิ่ม
        </a>
      </div>

      {accounts.length === 0 ? (
        <div className="mt-4 text-[13px] text-owner-ink-2">
          ยังไม่ได้เชื่อมต่อ Facebook Page กดปุ่ม
          &quot;เชื่อมต่อ Page เพิ่ม&quot; ด้านบนเพื่อเริ่ม
        </div>
      ) : (
        <ul className="mt-4 divide-y divide-owner-border">
          {accounts.map((account) => (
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
                  เชื่อมต่อเมื่อ {formatDate(account.connectedAt)}
                  {account.followerCount !== null ? (
                    <>
                      {" "}
                      · {formatFollowerCount(account.followerCount)}{" "}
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
                  onClick={() => onDisconnect(account)}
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
      )}
    </div>
  );
}

function LazadaCard({
  shops,
  deletingShopId,
  renamingShopId,
  onDisconnect,
  onRename,
}: {
  shops: CommerceShopSummary[];
  deletingShopId: number | null;
  renamingShopId: number | null;
  onDisconnect: (shop: CommerceShopSummary) => void;
  onRename: (shop: CommerceShopSummary, displayName: string) => void;
}) {
  // Which row's name is being edited, purely local UI state -- the
  // network call itself (renamingShopId/onRename) is owned by the parent,
  // same split as ConnectionsManager's own deletingShopId/onDisconnect.
  const [editingId, setEditingId] = useState<number | null>(null);
  const [draftName, setDraftName] = useState("");

  function startEditing(shop: CommerceShopSummary) {
    setEditingId(shop.id);
    // Blank when no override is set yet -- the input's placeholder shows
    // rawShopName as a hint, but an empty draft submitted as-is clears the
    // override rather than locking in the raw name as a "custom" value.
    setDraftName(shop.displayName ?? "");
  }

  function submitEditing(shop: CommerceShopSummary) {
    onRename(shop, draftName);
    setEditingId(null);
  }

  return (
    <div className="rounded-[14px] border border-owner-border bg-owner-surface px-5 py-4.5">
      <div className="flex flex-wrap items-center justify-between gap-y-2">
        <div className="flex items-center gap-3">
          <PlatformLogo meta={LAZADA_META} />
          <div>
            <div className="text-[15px] font-bold text-owner-ink">
              Lazada
            </div>
            <div className="text-[12.5px] text-owner-ink-2">
              ร้านค้าที่เชื่อมต่อไว้ทั้งหมด
            </div>
          </div>
        </div>

        <a
          href="/api/app/commerce/lazada/connect"
          className="rounded-lg bg-owner-brand px-3.5 py-2 text-[13px] font-semibold text-white hover:opacity-90"
        >
          เชื่อมต่อร้านเพิ่ม
        </a>
      </div>

      {shops.length === 0 ? (
        <div className="mt-4 text-[13px] text-owner-ink-2">
          ยังไม่ได้เชื่อมต่อร้าน Lazada กดปุ่ม
          &quot;เชื่อมต่อร้านเพิ่ม&quot; ด้านบนเพื่อเริ่ม
        </div>
      ) : (
        <ul className="mt-4 divide-y divide-owner-border">
          {shops.map((shop) => (
            <li
              key={shop.id}
              className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
            >
              <div className="min-w-0 flex-1">
                {editingId === shop.id ? (
                  <input
                    type="text"
                    value={draftName}
                    onChange={(event) => setDraftName(event.target.value)}
                    placeholder={shop.rawShopName}
                    autoFocus
                    className="w-full max-w-xs rounded-lg border border-owner-border px-2 py-1 text-[13.5px] font-semibold text-owner-ink"
                  />
                ) : (
                  <div className="flex items-center gap-2">
                    <span className="text-[13.5px] font-semibold text-owner-ink">
                      {shop.shopName}
                    </span>
                    <button
                      type="button"
                      onClick={() => startEditing(shop)}
                      className="text-[11px] font-semibold text-owner-brand-dark hover:underline"
                    >
                      แก้ไข
                    </button>
                  </div>
                )}
                <div className="text-[12px] text-owner-ink-2">
                  เชื่อมต่อเมื่อ {formatDate(shop.connectedAt)} ·{" "}
                  {formatOrderCount(shop.orderCount)}
                </div>
              </div>

              <div className="flex shrink-0 gap-2">
                {editingId === shop.id ? (
                  <>
                    <button
                      type="button"
                      onClick={() => submitEditing(shop)}
                      disabled={renamingShopId === shop.id}
                      className="rounded-lg bg-owner-brand px-3 py-1.5 text-[12.5px] font-semibold text-white hover:opacity-90 disabled:opacity-50"
                    >
                      {renamingShopId === shop.id
                        ? "กำลังบันทึก..."
                        : "บันทึก"}
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingId(null)}
                      className="rounded-lg border border-owner-border px-3 py-1.5 text-[12.5px] font-semibold text-owner-ink-2 hover:bg-owner-plane"
                    >
                      ยกเลิก
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => onDisconnect(shop)}
                    disabled={deletingShopId === shop.id}
                    className="rounded-lg border border-red-200 px-3 py-1.5 text-[12.5px] font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50"
                  >
                    {deletingShopId === shop.id
                      ? "กำลังยกเลิก..."
                      : "ยกเลิกการเชื่อมต่อ"}
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default function ConnectionsManager({
  initialAccounts,
  initialLazadaShops = [],
  // /app/publishing (Publishing Department's own page) shows Facebook
  // only, on purpose -- "Duplicated UI/data with /app/company on purpose
  // -- standing rule, kept dual until the Owner says the Facebook App
  // Review period is over" (see that page's own comment). The multi-
  // platform Social Media/E-Commerce breakdown below is specific to
  // Company's "การเชื่อมต่อ" tab, not this narrower Facebook-Page-
  // management page -- showing Lazada/"เร็วๆ นี้" cards there would be out
  // of place for what that page is for.
  variant = "full",
}: {
  initialAccounts: SocialAccountSummary[];
  initialLazadaShops?: CommerceShopSummary[];
  variant?: "full" | "facebookOnly";
}) {
  const router = useRouter();

  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [deletingShopId, setDeletingShopId] = useState<number | null>(null);
  const [renamingShopId, setRenamingShopId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function handleDisconnect(account: SocialAccountSummary) {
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
          body.error || body.message || "ยกเลิกการเชื่อมต่อไม่สำเร็จ",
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

  async function handleDisconnectShop(shop: CommerceShopSummary) {
    const confirmed = window.confirm(
      `ต้องการยกเลิกการเชื่อมต่อร้าน "${shop.shopName}" ใช่หรือไม่? ออเดอร์และรายการสินค้าทั้งหมดที่ผูกกับร้านนี้จะถูกลบไปด้วย และกู้คืนไม่ได้`,
    );

    if (!confirmed) {
      return;
    }

    setError(null);
    setDeletingShopId(shop.id);

    try {
      const response = await fetch(`/api/app/commerce/shops/${shop.id}`, {
        method: "DELETE",
      });

      const body = (await response.json()) as {
        message?: string;
        error?: string;
      };

      if (!response.ok) {
        throw new Error(
          body.error || body.message || "ยกเลิกการเชื่อมต่อไม่สำเร็จ",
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
      setDeletingShopId(null);
    }
  }

  async function handleRenameShop(
    shop: CommerceShopSummary,
    displayName: string,
  ) {
    setError(null);
    setRenamingShopId(shop.id);

    try {
      const response = await fetch(`/api/app/commerce/shops/${shop.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ displayName: displayName.trim() || null }),
      });

      const body = (await response.json()) as {
        message?: string;
        error?: string;
      };

      if (!response.ok) {
        throw new Error(
          body.error || body.message || "บันทึกชื่อร้านไม่สำเร็จ",
        );
      }

      router.refresh();
    } catch (caughtError) {
      setError(
        caughtError instanceof Error
          ? caughtError.message
          : "เกิดข้อผิดพลาดระหว่างบันทึกชื่อร้าน",
      );
    } finally {
      setRenamingShopId(null);
    }
  }

  return (
    <div className="space-y-8">
      {error ? (
        <p className="rounded-lg bg-red-50 px-3 py-2 text-[12.5px] font-semibold text-red-700">
          {error}
        </p>
      ) : null}

      {variant === "facebookOnly" ? (
        <FacebookCard
          accounts={initialAccounts}
          deletingId={deletingId}
          onDisconnect={(account) => void handleDisconnect(account)}
        />
      ) : (
        <>
          <section>
            <CategoryHeading>โซเชียลมีเดีย</CategoryHeading>

            <div className="space-y-4">
              <FacebookCard
                accounts={initialAccounts}
                deletingId={deletingId}
                onDisconnect={(account) => void handleDisconnect(account)}
              />

              <ComingSoonCard meta={INSTAGRAM_META} />
              <ComingSoonCard meta={LINE_META} />
              <ComingSoonCard meta={TIKTOK_META} />
            </div>
          </section>

          <section>
            <CategoryHeading>อีคอมเมิร์ซ</CategoryHeading>

            <div className="space-y-4">
              <LazadaCard
                shops={initialLazadaShops}
                deletingShopId={deletingShopId}
                renamingShopId={renamingShopId}
                onDisconnect={(shop) => void handleDisconnectShop(shop)}
                onRename={(shop, displayName) =>
                  void handleRenameShop(shop, displayName)
                }
              />

              <ComingSoonCard meta={SHOPEE_META} />
              <ComingSoonCard meta={TIKTOK_SHOP_META} />
            </div>
          </section>
        </>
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
