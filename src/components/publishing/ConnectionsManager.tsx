"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";

import ConfirmDialog from "@/components/studio/ConfirmDialog";

// Facebook connect/callback route (facebook/callback/route.ts) and
// SelectPagesForm.tsx surface fb_error as one of these codes when
// recognized; formerly lived on PublishingStatusBanner.tsx before
// /app/publishing was deleted and this connection UI consolidated onto
// Company's "การเชื่อมต่อ" tab.
const FB_ERROR_MESSAGES: Record<string, string> = {
  invalid_state:
    "เซสชันเชื่อมต่อหมดอายุหรือไม่ถูกต้อง กรุณาลองเชื่อมต่อใหม่",
  no_pages: "ไม่พบ Facebook Page ที่บัญชีนี้เป็นแอดมินอยู่",
  selection_expired: "หมดเวลาเลือก Page กรุณาเชื่อมต่อใหม่อีกครั้ง",
  // facebook/callback/route.ts only ever emits a fixed set of codes for
  // its two error branches that used to leak Facebook's own raw error
  // param / Graph API error message -- see that file's own comment.
  oauth_denied: "การเชื่อมต่อ Facebook ถูกยกเลิกหรือถูกปฏิเสธ",
  connect_failed:
    "เชื่อมต่อ Facebook ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง หรือติดต่อทีมงานหากยังไม่สำเร็จ",
};

// Agenda CMO auto-publish worker, Round 6 (2026-08-29): decision 3's
// account-disconnect warning -- shape of the 409 response's
// affectedSchedules array from DELETE /api/app/publishing/accounts/[id]
// (see social-account-disconnect.ts's own comment for the full design).
type AffectedScheduleSummary = {
  id: number;
  scheduledAt: string;
  status: string;
};

export type SocialAccountSummary = {
  id: number;
  pageId: string;
  pageName: string;
  connectedAt: string;
  expiresAt: string | null;
  status: "active" | "expiring_soon" | "inactive";
  followerCount: number | null;
};

// Self-use only (Standard Access, Instagram Login, 2026-08-17) -- no
// connect/callback OAuth flow exists for this yet, deliberately: Advanced
// Access + a real OAuth dialog would be needed to let other tenants
// connect their own Instagram account, out of scope here. Reuses the
// same status enum as Facebook (active/expiring_soon/inactive), but the
// underlying policy differs -- Instagram's is a real 60-day token that
// needs proactive refreshing (see the refresh-instagram-token cron), not
// Facebook's 365-day retention convention.
export type InstagramAccountSummary = {
  id: number;
  pageId: string;
  pageName: string;
  connectedAt: string;
  expiresAt: string | null;
  lastValidatedAt: string | null;
  status: "active" | "expiring_soon" | "inactive";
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
  // "Store code" shown to the Owner -- Lazada's own seller/account id.
  // Null for shops connected before this was tracked.
  externalAccountId: string | null;
  lastSyncedAt: string | null;
  lastSyncStatus: "ok" | "error" | null;
  lastSyncError: string | null;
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

function LazadaSyncBadge({
  status,
}: {
  status: CommerceShopSummary["lastSyncStatus"];
}) {
  if (status === "error") {
    return (
      <span className="rounded-full bg-red-100 px-2 py-0.5 text-[11px] font-semibold text-red-700">
        ซิงก์ผิดพลาด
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

// Self-use only -- no "เชื่อมต่อบัญชีเพิ่ม" action (no OAuth dialog
// exists for this yet, see this file's InstagramAccountSummary comment),
// so unlike FacebookCard/LazadaCard this only ever shows 0 or 1 account.
// "รีเฟรชตอนนี้" is the on-demand counterpart to the daily
// refresh-instagram-token cron -- same "ซิงก์ตอนนี้" pattern LazadaCard
// already uses for its own token/data refresh.
function InstagramCard({
  accounts,
  refreshingId,
  onRefresh,
}: {
  accounts: InstagramAccountSummary[];
  refreshingId: number | null;
  onRefresh: (account: InstagramAccountSummary) => void;
}) {
  return (
    <div className="rounded-[14px] border border-owner-border bg-owner-surface px-5 py-4.5">
      <div className="flex flex-wrap items-center justify-between gap-y-2">
        <div className="flex items-center gap-3">
          <PlatformLogo meta={INSTAGRAM_META} />
          <div>
            <div className="text-[15px] font-bold text-owner-ink">
              Instagram
            </div>
            <div className="text-[12.5px] text-owner-ink-2">
              เชื่อมต่อสำหรับใช้เองเท่านั้น
            </div>
          </div>
        </div>
      </div>

      {accounts.length === 0 ? (
        <div className="mt-4 text-[13px] text-owner-ink-2">
          ยังไม่ได้เชื่อมต่อบัญชี Instagram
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
                    @{account.pageName}
                  </span>
                  <StatusBadge status={account.status} />
                </div>
                <div className="text-[12px] text-owner-ink-2">
                  เชื่อมต่อเมื่อ {formatDate(account.connectedAt)}
                  {account.lastValidatedAt ? (
                    <> · รีเฟรชล่าสุด {formatDate(account.lastValidatedAt)}</>
                  ) : null}
                  {account.expiresAt ? (
                    <> · Token หมดอายุ {formatDate(account.expiresAt)}</>
                  ) : null}
                </div>
              </div>

              <div className="flex shrink-0 gap-2">
                <button
                  type="button"
                  onClick={() => onRefresh(account)}
                  disabled={refreshingId === account.id}
                  className="rounded-lg border border-owner-border px-3 py-1.5 text-[12.5px] font-semibold text-owner-ink-2 hover:bg-owner-plane disabled:opacity-50"
                >
                  {refreshingId === account.id
                    ? "กำลังรีเฟรช..."
                    : "รีเฟรชตอนนี้"}
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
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

// TikTok Content Posting (2026-09-01) -- real per-tenant OAuth connect
// flow (unlike InstagramCard above), same shape as FacebookCard minus
// the follower-count line (no engagement-stats call exists for this
// platform) and minus the multi-Page nuance (TikTok Login Kit authorizes
// exactly one TikTok account per OAuth run, so "เชื่อมต่อ TikTok" always
// either adds one new row or refreshes the tokens on an existing one --
// see tiktok-content/callback/route.ts's ON CONFLICT upsert).
function TikTokCard({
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
          <PlatformLogo meta={TIKTOK_META} />
          <div>
            <div className="text-[15px] font-bold text-owner-ink">
              TikTok
            </div>
            <div className="text-[12.5px] text-owner-ink-2">
              โพสต์วิดีโอเป็นฉบับร่างในกล่องขาเข้า TikTok ของคุณ
            </div>
          </div>
        </div>

        <a
          href="/api/app/publishing/tiktok-content/connect"
          className="rounded-lg bg-owner-brand px-3.5 py-2 text-[13px] font-semibold text-white hover:opacity-90"
        >
          {accounts.length === 0 ? "เชื่อมต่อ TikTok" : "เชื่อมต่อบัญชีเพิ่ม"}
        </a>
      </div>

      {accounts.length === 0 ? (
        <div className="mt-4 text-[13px] text-owner-ink-2">
          ยังไม่ได้เชื่อมต่อบัญชี TikTok กดปุ่ม &quot;เชื่อมต่อ TikTok&quot;
          ด้านบนเพื่อเริ่ม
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
                </div>
              </div>

              <div className="flex shrink-0 gap-2">
                {account.status !== "active" ? (
                  <a
                    href="/api/app/publishing/tiktok-content/connect"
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
  syncingShopId,
  onDisconnect,
  onRename,
  onSyncNow,
}: {
  shops: CommerceShopSummary[];
  deletingShopId: number | null;
  renamingShopId: number | null;
  syncingShopId: number | null;
  onDisconnect: (shop: CommerceShopSummary) => void;
  onRename: (shop: CommerceShopSummary, displayName: string) => void;
  onSyncNow: (shop: CommerceShopSummary) => void;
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
                    <LazadaSyncBadge status={shop.lastSyncStatus} />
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
                  {shop.externalAccountId ? (
                    <> · รหัสร้าน: {shop.externalAccountId}</>
                  ) : null}
                  {" · "}
                  {shop.lastSyncedAt
                    ? `ซิงก์ล่าสุด ${formatDate(shop.lastSyncedAt)}`
                    : "ยังไม่เคยซิงก์"}
                </div>
                {shop.lastSyncStatus === "error" && shop.lastSyncError ? (
                  <div className="mt-1 text-[11.5px] text-red-700">
                    {shop.lastSyncError}
                  </div>
                ) : null}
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
                  <>
                    {shop.lastSyncStatus === "error" && shop.externalAccountId ? (
                      // Only safe to offer as a distinct "fix this specific
                      // shop" action when externalAccountId is set --
                      // re-authorizing upserts by (tenant, platform,
                      // external_account_id) (see upsertConnectedShopCredentials,
                      // commerce.ts), so this genuinely refreshes THIS row
                      // rather than risking a duplicate. Without it, this
                      // link would be indistinguishable from "Connect
                      // another shop" and could create a second row instead
                      // of fixing this one -- fall back to that generic
                      // link (already at the top of the card) instead of
                      // making a promise this can't keep.
                      <a
                        href={`/api/app/commerce/lazada/connect?shopId=${shop.id}`}
                        className="rounded-lg bg-owner-brand px-3 py-1.5 text-[12.5px] font-semibold text-white hover:opacity-90"
                      >
                        เชื่อมต่อใหม่
                      </a>
                    ) : null}

                    <button
                      type="button"
                      onClick={() => onSyncNow(shop)}
                      disabled={syncingShopId === shop.id}
                      className="rounded-lg border border-owner-border px-3 py-1.5 text-[12.5px] font-semibold text-owner-ink-2 hover:bg-owner-plane disabled:opacity-50"
                    >
                      {syncingShopId === shop.id ? "กำลังซิงก์..." : "ซิงก์ตอนนี้"}
                    </button>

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
                  </>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// Same shape as LazadaCard, minus the "Sync now" action -- no order-sync
// job exists for TikTok Shop yet (see src/app/api/app/commerce/
// tiktok-shop/*'s own comments), so there's nothing for that button to
// call. Reuses CommerceShopSummary/onDisconnect/onRename as-is since
// /api/app/commerce/shops/[id] is already platform-agnostic.
function TikTokShopCard({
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
  const [editingId, setEditingId] = useState<number | null>(null);
  const [draftName, setDraftName] = useState("");

  function startEditing(shop: CommerceShopSummary) {
    setEditingId(shop.id);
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
          <PlatformLogo meta={TIKTOK_SHOP_META} />
          <div>
            <div className="text-[15px] font-bold text-owner-ink">
              TikTok Shop
            </div>
            <div className="text-[12.5px] text-owner-ink-2">
              All connected shops
            </div>
          </div>
        </div>

        <a
          href="/api/app/commerce/tiktok-shop/connect"
          className="rounded-lg bg-owner-brand px-3.5 py-2 text-[13px] font-semibold text-white hover:opacity-90"
        >
          Connect another shop
        </a>
      </div>

      {shops.length === 0 ? (
        <div className="mt-4 text-[13px] text-owner-ink-2">
          No TikTok Shop connected yet. Click
          &quot;Connect another shop&quot; above to get started.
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
                      Edit
                    </button>
                  </div>
                )}
                <div className="text-[12px] text-owner-ink-2">
                  Connected on {formatDate(shop.connectedAt)} ·{" "}
                  {formatOrderCount(shop.orderCount)}
                  {shop.externalAccountId ? (
                    <> · Shop ID: {shop.externalAccountId}</>
                  ) : null}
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
                      {renamingShopId === shop.id ? "Saving..." : "Save"}
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingId(null)}
                      className="rounded-lg border border-owner-border px-3 py-1.5 text-[12.5px] font-semibold text-owner-ink-2 hover:bg-owner-plane"
                    >
                      Cancel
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
                      ? "Disconnecting..."
                      : "Disconnect"}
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
  initialTikTokShops = [],
  initialInstagramAccounts = [],
  initialTikTokAccounts = [],
}: {
  initialAccounts: SocialAccountSummary[];
  initialLazadaShops?: CommerceShopSummary[];
  initialTikTokShops?: CommerceShopSummary[];
  initialInstagramAccounts?: InstagramAccountSummary[];
  initialTikTokAccounts?: SocialAccountSummary[];
}) {
  const router = useRouter();

  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [deletingShopId, setDeletingShopId] = useState<number | null>(null);
  const [renamingShopId, setRenamingShopId] = useState<number | null>(null);
  const [syncingShopId, setSyncingShopId] = useState<number | null>(null);
  const [refreshingInstagramId, setRefreshingInstagramId] = useState<
    number | null
  >(null);
  // Lazada connect/callback (src/app/api/app/commerce/lazada/callback/
  // route.ts) redirects back here with ?lazada_error=... -- already
  // user-safe, pre-composed Thai text, never Lazada's own raw provider
  // error, by the time it reaches this component (see that route's own
  // comment for why). Read as the initial value (not via a later
  // setState-in-effect, which the repo's lint config flags) and reused
  // through this SAME banner state every other action in this component
  // already uses.
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [error, setError] = useState<string | null>(() =>
    searchParams.get("lazada_error"),
  );
  // Round 6 (2026-08-29): set only when the backend reports pending
  // auto-publish schedules that would be lost -- drives the warning
  // dialog below instead of the old plain window.confirm(), which never
  // mentioned schedules at all.
  const [disconnectTarget, setDisconnectTarget] =
    useState<SocialAccountSummary | null>(null);
  const [affectedSchedules, setAffectedSchedules] = useState<
    AffectedScheduleSummary[] | null
  >(null);

  // Companion to the `error` state's own lazy initializer above --
  // ?lazada_connected=1 has no message of its own (just a flag), so the
  // success text lives here instead.
  const [lazadaNotice] = useState<string | null>(() =>
    searchParams.get("lazada_connected") ? "เชื่อมต่อ Lazada สำเร็จ" : null,
  );

  // Facebook OAuth (facebook/callback/route.ts -> facebook/select/
  // route.ts -> SelectPagesForm.tsx) lands back here with these two --
  // same shape as PublishingStatusBanner.tsx used to have on the now-
  // deleted /app/publishing page. fb_error codes are pre-composed by
  // FB_ERROR_MESSAGES below; anything unrecognized falls back to the raw
  // string, same convention as TIKTOK_ERROR_MESSAGES in CompanyTabs.tsx.
  const [fbNotice] = useState<string | null>(() => {
    const count = searchParams.get("fb_connected");
    return count ? `เชื่อมต่อสำเร็จ ${count} Page` : null;
  });
  const [fbError] = useState<string | null>(() => {
    const code = searchParams.get("fb_error");
    return code ? (FB_ERROR_MESSAGES[code] ?? code) : null;
  });

  // Strips lazada_error/lazada_connected/fb_error/fb_connected from the
  // URL once the initial render has already captured them into the state
  // above -- a plain browser-history side effect (router.replace), not a
  // setState, so this doesn't fall under the "don't setState synchronously
  // in an effect" rule. Runs once on mount: searchParams/pathname/router
  // are deliberately left out of the dependency array (exhaustive-deps
  // would otherwise want them, but including them would re-run this every
  // time this same replace() call changes the URL).
  useEffect(() => {
    if (
      !searchParams.get("lazada_error") &&
      !searchParams.get("lazada_connected") &&
      !searchParams.get("fb_error") &&
      !searchParams.get("fb_connected")
    ) {
      return;
    }

    const nextParams = new URLSearchParams(searchParams.toString());
    nextParams.delete("lazada_error");
    nextParams.delete("lazada_connected");
    nextParams.delete("fb_error");
    nextParams.delete("fb_connected");
    const query = nextParams.toString();
    router.replace(query ? `${pathname}?${query}` : pathname);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Round 6 (2026-08-29): two-step flow. First call (confirmed=false, the
  // default) either succeeds outright (nothing pending) or comes back 409
  // with the affected-schedule list, which opens the dialog below instead
  // of disconnecting. The dialog's own confirm button re-calls this with
  // confirmed=true. A 409 with NO affectedSchedules field (the "in_flight"
  // case -- the worker may be actively processing this account right now)
  // is surfaced as a plain error instead, since that case can never be
  // overridden by confirming -- only waiting and retrying can.
  async function handleDisconnect(
    account: SocialAccountSummary,
    confirmed = false,
  ) {
    setError(null);
    setDeletingId(account.id);

    try {
      const response = await fetch(
        `/api/app/publishing/accounts/${account.id}`,
        {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ confirmed }),
        },
      );

      let body: {
        message?: string;
        error?: string;
        affectedSchedules?: AffectedScheduleSummary[];
      };

      try {
        body = (await response.json()) as {
          message?: string;
          error?: string;
          affectedSchedules?: AffectedScheduleSummary[];
        };
      } catch {
        // The route never intentionally returns an empty/non-JSON body
        // (every branch in accounts/[id]/route.ts returns NextResponse.
        // json()) -- reaching here means an uncaught exception on the
        // server produced a bodyless error response instead. Distinct
        // from the "got a real error message" case below: this route's
        // own DELETE has no side effect until its very last statement, so
        // -- unlike StudioPostTab.tsx's post/schedule actions -- there's
        // no ambiguity to preserve here; a failed request never partially
        // disconnected the account. Safe to just say so and let a normal
        // retry (or page refresh) show the real current state.
        throw new Error(
          `ไม่สามารถอ่านผลลัพธ์จากเซิร์ฟเวอร์ได้ (รหัส ${response.status}) -- กรุณารีเฟรชหน้าเพื่อตรวจสอบสถานะปัจจุบัน แล้วลองใหม่อีกครั้ง`,
        );
      }

      if (response.status === 409 && body.affectedSchedules) {
        setDisconnectTarget(account);
        setAffectedSchedules(body.affectedSchedules);
        return;
      }

      if (!response.ok) {
        throw new Error(
          body.error || body.message || "Failed to disconnect",
        );
      }

      setDisconnectTarget(null);
      setAffectedSchedules(null);
      router.refresh();
    } catch (caughtError) {
      setError(
        caughtError instanceof Error
          ? caughtError.message
          : "An error occurred while disconnecting",
      );
      setDisconnectTarget(null);
      setAffectedSchedules(null);
    } finally {
      setDeletingId(null);
    }
  }

  async function handleDisconnectShop(shop: CommerceShopSummary) {
    const confirmed = window.confirm(
      `Disconnect shop "${shop.shopName}"? All orders and products linked to this shop will also be deleted and cannot be recovered.`,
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
          body.error || body.message || "Failed to disconnect",
        );
      }

      router.refresh();
    } catch (caughtError) {
      setError(
        caughtError instanceof Error
          ? caughtError.message
          : "An error occurred while disconnecting",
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
          body.error || body.message || "Failed to save shop name",
        );
      }

      router.refresh();
    } catch (caughtError) {
      setError(
        caughtError instanceof Error
          ? caughtError.message
          : "An error occurred while saving the shop name",
      );
    } finally {
      setRenamingShopId(null);
    }
  }

  // On-demand counterpart to the every-15-min cron sweep -- calls the same
  // syncLazadaOrders() the cron uses (see
  // /api/app/commerce/shops/[id]/sync/route.ts), so a 409 here just means
  // the cron happened to be mid-run for this shop right now, not a real
  // failure. router.refresh() picks up last_sync_status/last_synced_at
  // either way, since syncLazadaOrders persists those before this request
  // even resolves.
  async function handleSyncNow(shop: CommerceShopSummary) {
    setError(null);
    setSyncingShopId(shop.id);

    try {
      const response = await fetch(
        `/api/app/commerce/shops/${shop.id}/sync`,
        { method: "POST" },
      );

      const body = (await response.json()) as {
        message?: string;
        error?: string;
      };

      if (!response.ok && response.status !== 409) {
        throw new Error(body.error || body.message || "Failed to sync");
      }

      router.refresh();
    } catch (caughtError) {
      setError(
        caughtError instanceof Error
          ? caughtError.message
          : "An error occurred while syncing",
      );
    } finally {
      setSyncingShopId(null);
    }
  }

  // On-demand counterpart to the daily refresh-instagram-token cron --
  // calls the same refreshLongLivedToken() the cron uses (see
  // /api/app/instagram/accounts/[id]/refresh), same "ซิงก์ตอนนี้" pattern
  // as handleSyncNow above.
  async function handleRefreshInstagram(account: InstagramAccountSummary) {
    setError(null);
    setRefreshingInstagramId(account.id);

    try {
      const response = await fetch(
        `/api/app/instagram/accounts/${account.id}/refresh`,
        { method: "POST" },
      );

      const body = (await response.json()) as {
        message?: string;
        error?: string;
      };

      if (!response.ok) {
        throw new Error(body.error || body.message || "Failed to refresh");
      }

      router.refresh();
    } catch (caughtError) {
      setError(
        caughtError instanceof Error
          ? caughtError.message
          : "An error occurred while refreshing",
      );
    } finally {
      setRefreshingInstagramId(null);
    }
  }

  return (
    <div className="space-y-8">
      {error ? (
        <p className="rounded-lg bg-red-50 px-3 py-2 text-[12.5px] font-semibold text-red-700">
          {error}
        </p>
      ) : null}

      {lazadaNotice ? (
        <p className="rounded-lg bg-green-50 px-3 py-2 text-[12.5px] font-semibold text-green-700">
          {lazadaNotice}
        </p>
      ) : null}

      {fbNotice ? (
        <p className="rounded-lg bg-emerald-50 px-3 py-2 text-[12.5px] font-semibold text-emerald-800">
          {fbNotice}
        </p>
      ) : null}

      {fbError ? (
        <p className="rounded-lg bg-red-50 px-3 py-2 text-[12.5px] font-semibold text-red-700">
          {fbError}
        </p>
      ) : null}

      <section>
        <CategoryHeading>โซเชียลมีเดีย</CategoryHeading>

        <div className="space-y-4">
          <FacebookCard
            accounts={initialAccounts}
            deletingId={deletingId}
            onDisconnect={(account) => void handleDisconnect(account)}
          />

          <InstagramCard
            accounts={initialInstagramAccounts}
            refreshingId={refreshingInstagramId}
            onRefresh={(account) => void handleRefreshInstagram(account)}
          />

          <TikTokCard
            accounts={initialTikTokAccounts}
            deletingId={deletingId}
            onDisconnect={(account) => void handleDisconnect(account)}
          />

          <ComingSoonCard meta={LINE_META} />
        </div>
      </section>

      <section>
        <CategoryHeading>อีคอมเมิร์ซ</CategoryHeading>

        <div className="space-y-4">
          <LazadaCard
            shops={initialLazadaShops}
            deletingShopId={deletingShopId}
            renamingShopId={renamingShopId}
            syncingShopId={syncingShopId}
            onDisconnect={(shop) => void handleDisconnectShop(shop)}
            onRename={(shop, displayName) =>
              void handleRenameShop(shop, displayName)
            }
            onSyncNow={(shop) => void handleSyncNow(shop)}
          />

          <TikTokShopCard
            shops={initialTikTokShops}
            deletingShopId={deletingShopId}
            renamingShopId={renamingShopId}
            onDisconnect={(shop) => void handleDisconnectShop(shop)}
            onRename={(shop, displayName) =>
              void handleRenameShop(shop, displayName)
            }
          />

          <ComingSoonCard meta={SHOPEE_META} />
        </div>
      </section>

      {/* Round 6 (2026-08-29): decision 3's account-disconnect warning --
          only rendered once the backend has confirmed there's something
          pending to warn about (see handleDisconnect's own comment). */}
      {disconnectTarget && affectedSchedules && (
        <ConfirmDialog
          title="ยืนยันตัดการเชื่อมต่อ"
          description={`บัญชี "${disconnectTarget.pageName}" มีรายการตั้งเวลาโพสต์อัตโนมัติที่ยังไม่เสร็จสิ้นอยู่ ${affectedSchedules.length} รายการ การตัดการเชื่อมต่อจะยกเลิกรายการเหล่านั้นทั้งหมดทันทีและกู้คืนไม่ได้`}
          confirmLabel={
            deletingId === disconnectTarget.id
              ? "กำลังดำเนินการ..."
              : "ยืนยันตัดการเชื่อมต่อ"
          }
          isConfirming={deletingId === disconnectTarget.id}
          onConfirm={() => void handleDisconnect(disconnectTarget, true)}
          onCancel={() => {
            setDisconnectTarget(null);
            setAffectedSchedules(null);
          }}
        >
          <ul className="max-h-[40vh] space-y-1.5 overflow-y-auto pr-0.5">
            {affectedSchedules.map((schedule) => (
              <li
                key={schedule.id}
                className="rounded-[10px] border border-owner-border p-2 text-[12px] text-owner-ink"
              >
                กำหนดโพสต์:{" "}
                {new Date(schedule.scheduledAt).toLocaleString("th-TH", {
                  dateStyle: "medium",
                  timeStyle: "short",
                })}{" "}
                -- สถานะ: {schedule.status}
              </li>
            ))}
          </ul>
        </ConfirmDialog>
      )}
    </div>
  );
}
