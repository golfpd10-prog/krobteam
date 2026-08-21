"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

// Agenda CMO auto-publish worker, Round 7 (2026-08-30): Notification
// Center -- bell icon + unread badge + dropdown panel, added to the
// shared app shell (OwnerTopbar.tsx) so it appears on every /app/* page,
// not just Agenda CMO. Fetches from /api/app/notifications/* (Round 7's
// own new routes) -- tenant scoping happens server-side there, this
// component only ever knows its own tenantId to pass along the same way
// every other Owner-scoped client component in this codebase already
// does (ConnectionsManager.tsx, ScheduledPostDetailView.tsx, etc).

type NotificationSummary = {
  id: number;
  eventType: string;
  severity: "info" | "success" | "warning" | "critical";
  title: string;
  message: string;
  targetUrl: string | null;
  scheduledPostId: number | null;
  createdAt: string;
  readAt: string | null;
};

type LoadState =
  | { status: "loading" }
  | { status: "error" }
  | { status: "ready"; notifications: NotificationSummary[]; unreadCount: number };

const SEVERITY_DOT: Record<NotificationSummary["severity"], string> = {
  info: "#146bff",
  success: "#0ca30c",
  warning: "#c98500",
  critical: "#d03b3b",
};

function formatRelativeTime(iso: string): string {
  const then = new Date(iso).getTime();
  const diffMs = Date.now() - then;
  const diffMin = Math.floor(diffMs / 60000);

  if (diffMin < 1) return "เมื่อสักครู่";
  if (diffMin < 60) return `${diffMin} นาทีที่แล้ว`;

  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${diffHour} ชั่วโมงที่แล้ว`;

  const diffDay = Math.floor(diffHour / 24);
  return `${diffDay} วันที่แล้ว`;
}

export default function NotificationBell({ tenantId }: { tenantId: number | null }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<LoadState>({ status: "loading" });
  const [markingAll, setMarkingAll] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  // Click-triggered only (toggleOpen, the error state's retry button) --
  // never called from an effect. Sets "loading" synchronously before the
  // fetch so a stale list doesn't linger silently; that's fine here
  // because event handlers aren't subject to the
  // react-hooks/set-state-in-effect rule. The mount effect below
  // deliberately does NOT call this function -- see its own comment.
  const load = useCallback(async () => {
    if (tenantId === null) return;

    setState((prev) => (prev.status === "ready" ? prev : { status: "loading" }));

    try {
      const response = await fetch(`/api/app/notifications?tenantId=${tenantId}&limit=20`, {
        cache: "no-store",
      });

      if (!response.ok) {
        setState({ status: "error" });
        return;
      }

      const data = (await response.json()) as {
        notifications: NotificationSummary[];
        unreadCount: number;
      };

      setState({ status: "ready", notifications: data.notifications, unreadCount: data.unreadCount });
    } catch {
      setState({ status: "error" });
    }
  }, [tenantId]);

  // Unread count loads on mount (badge should be accurate even before the
  // panel is ever opened) -- deliberately a self-contained .then()/.catch()
  // chain (matching NewTaskForm.tsx's established fetch-on-mount idiom)
  // rather than calling the shared `load` above: every setState here runs
  // inside a .then()/.catch() callback, never synchronously in the effect
  // body itself, which is what react-hooks/set-state-in-effect actually
  // checks for -- calling `load` (which sets "loading" synchronously
  // before its own fetch starts) from this effect would trip that rule.
  // Initial state already starts as { status: "loading" }, so no
  // synchronous reset is needed here anyway.
  useEffect(() => {
    if (tenantId === null) return;

    let cancelled = false;

    fetch(`/api/app/notifications?tenantId=${tenantId}&limit=20`, { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : null))
      .then((data: { notifications: NotificationSummary[]; unreadCount: number } | null) => {
        if (cancelled) return;
        if (!data) {
          setState({ status: "error" });
          return;
        }
        setState({ status: "ready", notifications: data.notifications, unreadCount: data.unreadCount });
      })
      .catch(() => {
        if (!cancelled) setState({ status: "error" });
      });

    return () => {
      cancelled = true;
    };
  }, [tenantId]);

  useEffect(() => {
    if (!open) return;

    function handlePointerDown(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpen(false);
      }
    }

    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);

    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  function toggleOpen() {
    const next = !open;
    setOpen(next);
    if (next) {
      void load();
    }
  }

  async function handleMarkRead(notification: NotificationSummary) {
    if (tenantId === null) return;

    if (state.status === "ready" && notification.readAt === null) {
      setState({
        ...state,
        notifications: state.notifications.map((n) =>
          n.id === notification.id ? { ...n, readAt: new Date().toISOString() } : n,
        ),
        unreadCount: Math.max(0, state.unreadCount - 1),
      });

      try {
        await fetch(`/api/app/notifications/${notification.id}/read`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ tenantId }),
        });
      } catch {
        // Best-effort -- the badge/list will self-correct next time load()
        // runs (mount of the next page, or the panel being reopened), so a
        // failed mark-as-read here is not worth a visible error state.
      }
    }

    setOpen(false);

    if (notification.targetUrl) {
      router.push(notification.targetUrl);
    }
  }

  async function handleMarkAllRead() {
    if (tenantId === null || state.status !== "ready") return;

    setMarkingAll(true);
    setState({
      ...state,
      notifications: state.notifications.map((n) => ({ ...n, readAt: n.readAt ?? new Date().toISOString() })),
      unreadCount: 0,
    });

    try {
      await fetch("/api/app/notifications/read-all", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tenantId }),
      });
    } catch {
      // Best-effort, same reasoning as handleMarkRead.
    } finally {
      setMarkingAll(false);
    }
  }

  if (tenantId === null) {
    return null;
  }

  const unreadCount = state.status === "ready" ? state.unreadCount : 0;

  return (
    <div ref={containerRef} className="relative shrink-0">
      <button
        type="button"
        onClick={toggleOpen}
        aria-label={unreadCount > 0 ? `การแจ้งเตือน (${unreadCount} รายการยังไม่ได้อ่าน)` : "การแจ้งเตือน"}
        aria-expanded={open}
        aria-haspopup="true"
        className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-owner-border text-[18px] leading-none"
        style={{ color: "#101936" }}
      >
        🔔
        {unreadCount > 0 && (
          <span
            aria-hidden="true"
            className="absolute right-1.5 top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-bold text-white"
            style={{ background: "#d03b3b" }}
          >
            {unreadCount > 99 ? "99+" : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div
          role="menu"
          aria-label="รายการแจ้งเตือน"
          className="absolute right-0 z-50 mt-2 max-h-[70vh] w-[calc(100vw-2rem)] max-w-sm overflow-y-auto rounded-xl border border-owner-border bg-owner-surface shadow-lg sm:w-96"
        >
          <div className="flex items-center justify-between gap-2 border-b border-owner-border px-4 py-3">
            <h2 className="m-0 text-[14px] font-semibold text-owner-ink">การแจ้งเตือน</h2>
            {state.status === "ready" && state.unreadCount > 0 && (
              <button
                type="button"
                onClick={handleMarkAllRead}
                disabled={markingAll}
                className="shrink-0 text-[12.5px] text-owner-brand disabled:opacity-50"
              >
                อ่านทั้งหมด
              </button>
            )}
          </div>

          {state.status === "loading" && (
            <div className="px-4 py-8 text-center text-[13px] text-owner-ink-2">กำลังโหลด...</div>
          )}

          {state.status === "error" && (
            <div className="flex flex-col items-center gap-2 px-4 py-8 text-center">
              <p className="m-0 text-[13px] text-owner-ink-2">โหลดการแจ้งเตือนไม่สำเร็จ</p>
              <button
                type="button"
                onClick={() => void load()}
                className="rounded-lg border border-owner-border px-3 py-1.5 text-[12.5px] text-owner-ink"
              >
                ลองอีกครั้ง
              </button>
            </div>
          )}

          {state.status === "ready" && state.notifications.length === 0 && (
            <div className="px-4 py-8 text-center text-[13px] text-owner-ink-2">ยังไม่มีการแจ้งเตือน</div>
          )}

          {state.status === "ready" && state.notifications.length > 0 && (
            <ul className="m-0 list-none divide-y divide-owner-border p-0">
              {state.notifications.map((notification) => (
                <li key={notification.id}>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => void handleMarkRead(notification)}
                    className="flex w-full min-w-0 items-start gap-2.5 px-4 py-3 text-left"
                    style={{
                      background: notification.readAt === null ? "#f3f6ff" : "transparent",
                    }}
                  >
                    <span
                      aria-hidden="true"
                      className="mt-1.5 h-2 w-2 shrink-0 rounded-full"
                      style={{ background: SEVERITY_DOT[notification.severity] }}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] font-semibold text-owner-ink">
                        {notification.title}
                      </span>
                      <span className="mt-0.5 block text-[12.5px] text-owner-ink-2">
                        {notification.message}
                      </span>
                      <span className="mt-1 block text-[11.5px] text-owner-muted">
                        {formatRelativeTime(notification.createdAt)}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
