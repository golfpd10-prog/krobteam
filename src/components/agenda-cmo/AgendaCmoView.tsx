"use client";

import { useMemo, useState } from "react";

import ConfirmDialog from "@/components/ui/ConfirmDialog";
import type { ScheduledPost } from "@/lib/studio-schedule-types";

import EditScheduledPostModal from "./EditScheduledPostModal";

// timeZone pinned explicitly -- without it this defaults to the running
// environment's ambient timezone, which differs between the server (Node
// process) and the browser. This page's initial state is server-rendered
// real data (initialPosts, from page.tsx's server-side
// listScheduledPosts()), not an empty-then-client-fetch placeholder, so
// the mismatch showed up as a hydration error on every single load
// instead of staying latent -- same root cause already fixed elsewhere
// in this codebase (see commit 0817804's ConnectionsManager.tsx/
// KnowledgeBaseManager.tsx fix), just missed here since this file didn't
// exist yet at the time of that sweep.
function formatScheduledAt(iso: string): string {
  return new Date(iso).toLocaleString("th-TH", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Bangkok",
  });
}

// Same hydration-safety reasoning as MarketingCalendarTab.tsx's
// getBangkokYearMonth (this file's calendar view is directly adapted from
// that one, the only prior art for a month grid in this codebase).
function getBangkokYearMonth(date: Date): { year: number; month: number } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Bangkok",
    year: "numeric",
    month: "numeric",
  }).formatToParts(date);

  const year = Number(parts.find((p) => p.type === "year")?.value);
  const month = Number(parts.find((p) => p.type === "month")?.value) - 1;

  return { year, month };
}

function dateKey(value: string): string {
  const d = new Date(value);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

function buildMonthGrid(year: number, month: number): (Date | null)[] {
  const firstDay = new Date(year, month, 1);
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const leadingBlanks = firstDay.getDay();

  const cells: (Date | null)[] = Array.from(
    { length: leadingBlanks },
    () => null,
  );

  for (let day = 1; day <= daysInMonth; day += 1) {
    cells.push(new Date(year, month, day));
  }

  while (cells.length % 7 !== 0) {
    cells.push(null);
  }

  return cells;
}

const WEEKDAY_LABELS = ["อา", "จ", "อ", "พ", "พฤ", "ศ", "ส"];

// Cycled by insertion order of distinct social_account_id -- there's no
// per-page color stored anywhere (platform is Facebook-only today per
// social_accounts' CHECK constraint, so this isn't a "channel" color the
// way Marketing's calendar has one per platform), just a way to tell
// multiple connected Pages apart at a glance on the month grid.
const PAGE_COLORS = [
  "#146BFF",
  "#0CA30C",
  "#C98500",
  "#D03B3B",
  "#7C3AED",
  "#0EA5B7",
];

type StatusFilter = "all" | "upcoming" | "overdue";

function PostCard({
  post,
  isOverdue,
  isDeleting,
  onEdit,
  onDelete,
}: {
  post: ScheduledPost;
  isOverdue: boolean;
  isDeleting: boolean;
  onEdit: () => void;
  onDelete: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-[14px] border border-owner-border bg-owner-surface p-3.5 shadow-[0_10px_30px_rgba(16,25,54,0.04)]">
      <img
        src={post.assetFileUrl}
        alt=""
        className="h-14 w-14 shrink-0 rounded-[10px] object-cover"
      />

      <div className="min-w-[180px] flex-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[13px] font-semibold text-owner-ink">
            {formatScheduledAt(post.scheduledAt)}
          </span>
          {isOverdue ? (
            <span className="rounded-full bg-owner-critical-bg px-2 py-0.5 text-[10.5px] font-semibold text-owner-critical">
              เลยกำหนดแล้ว
            </span>
          ) : (
            <span className="rounded-full bg-owner-plane px-2 py-0.5 text-[10.5px] font-semibold text-owner-ink-2">
              กำลังจะถึง
            </span>
          )}
        </div>
        <div className="text-[11.5px] text-owner-ink-2">
          {post.pageName}
          {post.productName && ` · ${post.productName}`}
        </div>
        {post.caption && (
          <div className="mt-0.5 truncate text-[11.5px] text-owner-muted">
            {post.caption}
          </div>
        )}
      </div>

      <div className="flex shrink-0 gap-2">
        <button
          type="button"
          onClick={onEdit}
          disabled={isDeleting}
          style={{ color: "#4C5771" }}
          className="rounded-full border border-owner-border px-3.5 py-1.5 text-[12px] font-semibold disabled:cursor-not-allowed disabled:opacity-50"
        >
          แก้ไข
        </button>
        <button
          type="button"
          onClick={onDelete}
          disabled={isDeleting}
          className="rounded-full border border-owner-border px-3.5 py-1.5 text-[12px] font-semibold text-owner-critical disabled:cursor-not-allowed disabled:opacity-50"
        >
          {isDeleting ? "กำลังลบ..." : "ลบ"}
        </button>
      </div>
    </div>
  );
}

// Round 6 P1-2 correction had scoped this page as list-only ("a place to
// see what's scheduled, nothing more"), confirmed with the Owner at the
// time. 2026-08-10 recheck: Owner revisited that decision and asked for
// the fuller agenda/calendar experience below (list+calendar views,
// filters, edit/reschedule, delete-confirmation) -- superseding the
// earlier minimal scope, not a silent reversal of it.
export default function AgendaCmoView({
  tenantId,
  initialPosts,
}: {
  tenantId: number;
  initialPosts: ScheduledPost[];
}) {
  const [posts, setPosts] = useState<ScheduledPost[]>(initialPosts);
  const [view, setView] = useState<"list" | "calendar">("list");
  const [pageFilter, setPageFilter] = useState<string>("all");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [cursor, setCursor] = useState(() => getBangkokYearMonth(new Date()));
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const [editingPost, setEditingPost] = useState<ScheduledPost | null>(null);
  const [deletingPost, setDeletingPost] = useState<ScheduledPost | null>(
    null,
  );
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now] = useState(() => new Date());

  const distinctPages = useMemo(() => {
    const map = new Map<number, string>();

    for (const post of posts) {
      if (!map.has(post.socialAccountId)) {
        map.set(post.socialAccountId, post.pageName);
      }
    }

    return Array.from(map.entries()).map(([id, pageName]) => ({
      id,
      pageName,
    }));
  }, [posts]);

  const pageColor = useMemo(() => {
    const map = new Map<number, string>();

    distinctPages.forEach((page, index) => {
      map.set(page.id, PAGE_COLORS[index % PAGE_COLORS.length]);
    });

    return map;
  }, [distinctPages]);

  const filteredPosts = useMemo(() => {
    return posts.filter((post) => {
      if (
        pageFilter !== "all" &&
        String(post.socialAccountId) !== pageFilter
      ) {
        return false;
      }

      const isOverdue = new Date(post.scheduledAt).getTime() < now.getTime();

      if (statusFilter === "upcoming" && isOverdue) {
        return false;
      }

      if (statusFilter === "overdue" && !isOverdue) {
        return false;
      }

      return true;
    });
  }, [posts, pageFilter, statusFilter, now]);

  const postsByDay = useMemo(() => {
    const map = new Map<string, ScheduledPost[]>();

    for (const post of filteredPosts) {
      const key = dateKey(post.scheduledAt);
      const existing = map.get(key) ?? [];
      existing.push(post);
      map.set(key, existing);
    }

    return map;
  }, [filteredPosts]);

  async function handleDelete(post: ScheduledPost) {
    setDeletingId(post.id);
    setError(null);

    try {
      const response = await fetch(
        `/api/app/studio/scheduled-posts/${post.id}?tenantId=${tenantId}`,
        { method: "DELETE" },
      );

      const body = (await response.json()) as { error?: string };

      if (!response.ok) {
        throw new Error(body.error || "ลบไม่สำเร็จ");
      }

      setPosts((current) => current.filter((p) => p.id !== post.id));
    } catch (caughtError) {
      setError(
        caughtError instanceof Error
          ? caughtError.message
          : "เกิดข้อผิดพลาดระหว่างลบ",
      );
    } finally {
      setDeletingId(null);
      setDeletingPost(null);
    }
  }

  function handleSaved(updated: ScheduledPost) {
    setPosts((current) =>
      current.map((p) => (p.id === updated.id ? updated : p)),
    );
    setEditingPost(null);
  }

  const grid = buildMonthGrid(cursor.year, cursor.month);
  const monthLabel = new Date(cursor.year, cursor.month, 1).toLocaleDateString(
    "th-TH",
    { month: "long", year: "numeric", timeZone: "Asia/Bangkok" },
  );
  const selectedPosts = selectedDay ? postsByDay.get(selectedDay) ?? [] : [];

  return (
    <div className="mx-auto w-full max-w-[1080px] px-4 py-6 sm:px-7 sm:py-8">
      <div className="mb-1 text-[17px] font-semibold text-owner-ink">
        Agenda CMO
      </div>
      <div className="mb-5 text-[12.5px] text-owner-ink-2">
        รายการโพสต์ที่ตั้งเวลาไว้จาก Studio — ยังไม่มีการโพสต์อัตโนมัติ
        คุณต้องกลับไปกด &quot;โพสต์&quot; เองตามเวลาที่ตั้งไว้ค่ะ
      </div>

      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1.5 rounded-full bg-owner-plane p-1">
          {(["list", "calendar"] as const).map((option) => (
            <button
              key={option}
              type="button"
              onClick={() => setView(option)}
              className="rounded-full px-3.5 py-1.5 text-[12.5px] font-semibold"
              style={{
                background: view === option ? "#101936" : "transparent",
                color: view === option ? "#FFFFFF" : "#4C5771",
              }}
            >
              {option === "list" ? "รายการ" : "ปฏิทิน"}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {distinctPages.length > 1 && (
            <select
              value={pageFilter}
              onChange={(event) => setPageFilter(event.target.value)}
              className="min-h-9 rounded-full border border-owner-border bg-white px-3 text-[12.5px] text-owner-ink outline-none"
            >
              <option value="all">ทุก Page</option>
              {distinctPages.map((page) => (
                <option key={page.id} value={String(page.id)}>
                  {page.pageName}
                </option>
              ))}
            </select>
          )}

          <select
            value={statusFilter}
            onChange={(event) =>
              setStatusFilter(event.target.value as StatusFilter)
            }
            className="min-h-9 rounded-full border border-owner-border bg-white px-3 text-[12.5px] text-owner-ink outline-none"
          >
            <option value="all">ทุกสถานะ</option>
            <option value="upcoming">กำลังจะถึง</option>
            <option value="overdue">เลยกำหนดแล้ว</option>
          </select>
        </div>
      </div>

      {error && (
        <p className="mb-3 rounded-lg bg-owner-critical-bg px-3 py-2 text-[12.5px] font-semibold text-owner-critical">
          {error}
        </p>
      )}

      {posts.length === 0 ? (
        <div className="rounded-[14px] border border-dashed border-owner-border bg-owner-plane px-5 py-10 text-center text-[13px] text-owner-muted">
          ยังไม่มีโพสต์ที่ตั้งเวลาไว้ — ไปที่ Studio &gt; โพสต์ แล้วกด
          &quot;ตั้งเวลา&quot; เพื่อเพิ่มรายการที่นี่
        </div>
      ) : filteredPosts.length === 0 ? (
        <div className="rounded-[14px] border border-dashed border-owner-border bg-owner-plane px-5 py-10 text-center text-[13px] text-owner-muted">
          ไม่มีรายการที่ตรงกับตัวกรองที่เลือก
        </div>
      ) : view === "list" ? (
        <div className="space-y-2.5">
          {filteredPosts.map((post) => (
            <PostCard
              key={post.id}
              post={post}
              isOverdue={new Date(post.scheduledAt).getTime() < now.getTime()}
              isDeleting={deletingId === post.id}
              onEdit={() => setEditingPost(post)}
              onDelete={() => setDeletingPost(post)}
            />
          ))}
        </div>
      ) : (
        <div className="flex flex-wrap gap-4">
          <div className="w-full max-w-[420px] rounded-2xl border border-owner-border bg-owner-surface p-3.5">
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  aria-label="เดือนก่อนหน้า"
                  onClick={() =>
                    setCursor((prev) => {
                      const month = prev.month - 1;
                      return month < 0
                        ? { year: prev.year - 1, month: 11 }
                        : { year: prev.year, month };
                    })
                  }
                  style={{ color: "#4C5771" }}
                  className="rounded-full px-2 py-1 text-sm hover:bg-owner-plane"
                >
                  ‹
                </button>
                <span className="text-sm font-medium text-owner-ink">
                  {monthLabel}
                </span>
                <button
                  type="button"
                  aria-label="เดือนถัดไป"
                  onClick={() =>
                    setCursor((prev) => {
                      const month = prev.month + 1;
                      return month > 11
                        ? { year: prev.year + 1, month: 0 }
                        : { year: prev.year, month };
                    })
                  }
                  style={{ color: "#4C5771" }}
                  className="rounded-full px-2 py-1 text-sm hover:bg-owner-plane"
                >
                  ›
                </button>
              </div>
            </div>

            <div className="grid grid-cols-7 gap-1 text-center text-[11px] text-owner-ink-2">
              {WEEKDAY_LABELS.map((label) => (
                <div key={label} className="py-1">
                  {label}
                </div>
              ))}
            </div>

            <div className="grid grid-cols-7 gap-1">
              {grid.map((date, index) => {
                if (!date) {
                  return (
                    <div key={`blank-${index}`} className="aspect-square" />
                  );
                }

                const key = `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
                const dayPosts = postsByDay.get(key) ?? [];
                const isSelected = selectedDay === key;

                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setSelectedDay(isSelected ? null : key)}
                    className="flex aspect-square flex-col items-center justify-start gap-1 rounded-lg p-1 text-xs"
                    style={{
                      background: isSelected ? "#F3F6FF" : "transparent",
                      border: isSelected
                        ? "1px solid #146BFF"
                        : "1px solid transparent",
                      color: "#101936",
                    }}
                  >
                    <span>{date.getDate()}</span>
                    {dayPosts.length > 0 && (
                      <div className="flex flex-wrap justify-center gap-0.5">
                        {dayPosts.slice(0, 4).map((post) => (
                          <span
                            key={post.id}
                            className="h-1.5 w-1.5 rounded-full"
                            style={{
                              background:
                                pageColor.get(post.socialAccountId) ??
                                "#687292",
                            }}
                          />
                        ))}
                      </div>
                    )}
                  </button>
                );
              })}
            </div>

            {distinctPages.length > 1 && (
              <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-owner-border pt-3 text-[11px] text-owner-ink-2">
                {distinctPages.map((page) => (
                  <div key={page.id} className="flex items-center gap-1.5">
                    <span
                      className="h-1.5 w-1.5 rounded-full"
                      style={{ background: pageColor.get(page.id) }}
                    />
                    {page.pageName}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="w-[280px] shrink-0 rounded-2xl border border-owner-border bg-owner-surface p-4">
            <div className="mb-3 text-sm font-medium text-owner-ink">
              {selectedDay
                ? new Date(
                    Number(selectedDay.split("-")[0]),
                    Number(selectedDay.split("-")[1]),
                    Number(selectedDay.split("-")[2]),
                  ).toLocaleDateString("th-TH", {
                    day: "numeric",
                    month: "long",
                  })
                : "เลือกวันที่เพื่อดูรายละเอียด"}
            </div>

            {selectedDay && selectedPosts.length === 0 && (
              <div className="text-xs text-owner-muted">ไม่มีโพสต์ในวันนี้</div>
            )}

            <div className="space-y-2.5">
              {selectedPosts.map((post) => (
                <PostCard
                  key={post.id}
                  post={post}
                  isOverdue={
                    new Date(post.scheduledAt).getTime() < now.getTime()
                  }
                  isDeleting={deletingId === post.id}
                  onEdit={() => setEditingPost(post)}
                  onDelete={() => setDeletingPost(post)}
                />
              ))}
            </div>
          </div>
        </div>
      )}

      {editingPost && (
        <EditScheduledPostModal
          post={editingPost}
          tenantId={tenantId}
          onClose={() => setEditingPost(null)}
          onSaved={handleSaved}
        />
      )}

      {deletingPost && (
        <ConfirmDialog
          title="ลบรายการที่ตั้งเวลาไว้?"
          message={`ลบโพสต์ที่ตั้งเวลาไว้สำหรับ ${formatScheduledAt(deletingPost.scheduledAt)} (${deletingPost.pageName}) ใช่หรือไม่? กู้คืนไม่ได้`}
          confirmLabel="ลบ"
          danger
          isConfirming={deletingId === deletingPost.id}
          onConfirm={() => void handleDelete(deletingPost)}
          onCancel={() => setDeletingPost(null)}
        />
      )}
    </div>
  );
}
