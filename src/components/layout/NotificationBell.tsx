"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

// Agenda CMO auto-publish worker, Round 7 (2026-08-30, corrective audit
// 2026-08-31): Notification Center -- bell icon + unread badge + dropdown
// panel, added to the shared app shell (OwnerTopbar.tsx) so it appears on
// every /app/* page, not just Agenda CMO. Fetches from
// /api/app/notifications/* -- tenant AND per-user read state both
// resolve server-side there (see notifications.ts), this component only
// ever knows its own tenantId, same as every other Owner-scoped client
// component in this codebase (ConnectionsManager.tsx,
// ScheduledPostDetailView.tsx, etc); it never needs to know or send its
// own user id -- the session on the server already does.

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

// Corrective audit (2026-08-31), requirement #4: loading/error states
// must never make the badge show a FAKE count. unreadCount now lives
// completely separately from panelStatus -- it only ever gets set from a
// successful response, and is left at its last-known value (or null,
// meaning "not known yet," which renders no badge at all rather than a
// misleading 0) through any subsequent loading/error transition.
type PanelState =
  | { status: "loading" }
  | { status: "error" }
  | { status: "ready"; notifications: NotificationSummary[] };

const POLL_INTERVAL_MS = 60_000;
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

type FetchResult = { notifications: NotificationSummary[]; unreadCount: number };

export default function NotificationBell({ tenantId }: { tenantId: number | null }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [panelState, setPanelState] = useState<PanelState>({ status: "loading" });
  const [unreadCount, setUnreadCount] = useState<number | null>(null);
  const [markingAll, setMarkingAll] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  // Click-triggered only (toggleOpen, the error state's retry button) --
  // never called from an effect, so the synchronous "loading" reset below
  // never trips react-hooks/set-state-in-effect (event handlers aren't
  // subject to that rule; see the mount/poll effects below for why THEY
  // are written differently).
  async function load() {
    if (tenantId === null) return;

    setPanelState((prev) => (prev.status === "ready" ? prev : { status: "loading" }));

    try {
      const response = await fetch(`/api/app/notifications?tenantId=${tenantId}&limit=20`, {
        cache: "no-store",
      });

      if (!response.ok) {
        setPanelState({ status: "error" });
        return;
      }

      const data = (await response.json()) as FetchResult;
      setPanelState({ status: "ready", notifications: data.notifications });
      setUnreadCount(data.unreadCount);
    } catch {
      setPanelState({ status: "error" });
    }
  }

  // Unread count loads on mount (badge should be accurate even before the
  // panel is ever opened) -- a self-contained .then()/.catch() chain
  // (matching NewTaskForm.tsx's established fetch-on-mount idiom): every
  // setState here runs inside a .then()/.catch() callback, never
  // synchronously in the effect body itself, which is what
  // react-hooks/set-state-in-effect actually checks for.
  useEffect(() => {
    if (tenantId === null) return;

    let cancelled = false;

    fetch(`/api/app/notifications?tenantId=${tenantId}&limit=20`, { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : null))
      .then((data: FetchResult | null) => {
        if (cancelled) return;
        if (!data) {
          setPanelState({ status: "error" });
          return;
        }
        setPanelState({ status: "ready", notifications: data.notifications });
        setUnreadCount(data.unreadCount);
      })
      .catch(() => {
        if (!cancelled) setPanelState({ status: "error" });
      });

    return () => {
      cancelled = true;
    };
  }, [tenantId]);

  // Corrective audit (2026-08-31), requirement #4: periodic refresh while
  // the tab is active, paused while it isn't -- "ห้าม polling ถี่เกินจำเป็น"
  // (60s), plus an immediate refresh the moment the tab becomes visible
  // again (covers "I switched away and came back" without waiting up to a
  // full interval). `poll` is only ever invoked from setInterval/the
  // visibilitychange listener, never called synchronously in this effect's
  // own body -- same established pattern as DepartmentTeamList.tsx's own
  // background poll, which avoids react-hooks/set-state-in-effect for the
  // same reason the mount effect above does (every setState is inside a
  // .then()/.catch(), and the call itself is always async/deferred, never
  // a direct synchronous invocation from the effect body).
  useEffect(() => {
    if (tenantId === null) return;

    let cancelled = false;

    function poll() {
      if (document.hidden) return;

      fetch(`/api/app/notifications?tenantId=${tenantId}&limit=20`, { cache: "no-store" })
        .then((response) => (response.ok ? response.json() : null))
        .then((data: FetchResult | null) => {
          if (cancelled || !data) return;
          setPanelState({ status: "ready", notifications: data.notifications });
          setUnreadCount(data.unreadCount);
        })
        .catch(() => {
          // Best-effort background refresh -- a transient failure here
          // must not flip an already-good panel into an error state, and
          // must not zero out a known-good badge count; just skip this
          // tick and try again on the next one.
        });
    }

    const interval = setInterval(poll, POLL_INTERVAL_MS);

    function handleVisibilityChange() {
      if (!document.hidden) {
        poll();
      }
    }

    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      cancelled = true;
      clearInterval(interval);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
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

  // Focus management: moving focus into the panel on open and back to the
  // trigger button on close is standard disclosure-widget behavior for
  // keyboard/screen-reader users -- without it, focus stays on the bell
  // button while the panel opens elsewhere in the DOM, and closing (via
  // Escape/click-outside/an action inside) silently drops focus to <body>.
  const wasOpenRef = useRef(false);

  useEffect(() => {
    if (open) {
      panelRef.current?.focus();
    } else if (wasOpenRef.current) {
      triggerRef.current?.focus();
    }

    wasOpenRef.current = open;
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

    if (panelState.status === "ready" && notification.readAt === null) {
      setPanelState({
        status: "ready",
        notifications: panelState.notifications.map((n) =>
          n.id === notification.id ? { ...n, readAt: new Date().toISOString() } : n,
        ),
      });
      setUnreadCount((prev) => (prev === null ? prev : Math.max(0, prev - 1)));

      try {
        await fetch(`/api/app/notifications/${notification.id}/read`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ tenantId }),
        });
      } catch {
        // Best-effort -- the badge/list will self-correct on the next poll
        // tick or the next time the panel is opened, so a failed
        // mark-as-read here is not worth a visible error state.
      }
    }

    setOpen(false);

    // Deep link always targets this tenant's own Agenda CMO job (built
    // server-side from this tenant's own notification row) -- never a
    // client-supplied URL, so there's nothing here that could navigate
    // outside this tenant's own data.
    if (notification.targetUrl) {
      router.push(notification.targetUrl);
    }
  }

  async function handleMarkAllRead() {
    if (tenantId === null || panelState.status !== "ready") return;

    setMarkingAll(true);
    setPanelState({
      status: "ready",
      notifications: panelState.notifications.map((n) => ({ ...n, readAt: n.readAt ?? new Date().toISOString() })),
    });
    setUnreadCount(0);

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

  return (
    <div ref={containerRef} className="relative shrink-0">
      <button
        ref={triggerRef}
        type="button"
        onClick={toggleOpen}
        aria-label={
          unreadCount !== null && unreadCount > 0
            ? `การแจ้งเตือน (${unreadCount} รายการยังไม่ได้อ่าน)`
            : "การแจ้งเตือน"
        }
        aria-expanded={open}
        aria-haspopup="true"
        className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-owner-border text-[18px] leading-none"
        style={{ color: "#101936" }}
      >
        🔔
        {unreadCount !== null && unreadCount > 0 && (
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
          ref={panelRef}
          role="menu"
          aria-label="รายการแจ้งเตือน"
          tabIndex={-1}
          className="absolute right-0 z-50 mt-2 max-h-[70vh] w-[calc(100vw-2rem)] max-w-sm overflow-y-auto rounded-xl border border-owner-border bg-owner-surface shadow-lg outline-none sm:w-96"
        >
          <div className="flex items-center justify-between gap-2 border-b border-owner-border px-4 py-3">
            <h2 className="m-0 text-[14px] font-semibold text-owner-ink">การแจ้งเตือน</h2>
            {unreadCount !== null && unreadCount > 0 && (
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

          {panelState.status === "loading" && (
            <div className="px-4 py-8 text-center text-[13px] text-owner-ink-2">กำลังโหลด...</div>
          )}

          {panelState.status === "error" && (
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

          {panelState.status === "ready" && panelState.notifications.length === 0 && (
            <div className="px-4 py-8 text-center text-[13px] text-owner-ink-2">ยังไม่มีการแจ้งเตือน</div>
          )}

          {panelState.status === "ready" && panelState.notifications.length > 0 && (
            <ul className="m-0 list-none divide-y divide-owner-border p-0">
              {panelState.notifications.map((notification) => (
                <li key={notification.id}>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => void handleMarkRead(notification)}
                    className="flex min-h-11 w-full min-w-0 items-start gap-2.5 px-4 py-3 text-left"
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
