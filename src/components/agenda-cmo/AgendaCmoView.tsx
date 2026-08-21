"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";

import ConfirmDialog from "@/components/ui/ConfirmDialog";
import { isOverdueBlocked, SCHEDULE_STATUS_PRESENTATION } from "@/lib/agenda-cmo-status-labels";
import { planIncludesDepartment } from "@/lib/plan-access";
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
// getBangkokYearMonth had (that file is gone now -- its calendar tab was
// cut in favor of this page, see MarketingView.tsx -- but this grid logic
// was lifted from it, the only prior art for a month grid in this
// codebase).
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
// way Marketing's calendar used to have one per platform -- that legend
// is deliberately not carried over here, see the 2026-08-10 merge
// decision below), just a way to tell multiple connected Pages apart at
// a glance on the month grid.
const PAGE_COLORS = [
  "#146BFF",
  "#0CA30C",
  "#C98500",
  "#D03B3B",
  "#7C3AED",
  "#0EA5B7",
];

type StatusFilter = "all" | "upcoming" | "overdue";

// Shape of GET /api/app/marketing/calendar's `posts` -- that route (and
// its Growth+ gate in plan-access.ts) is untouched by this merge, this
// view just became a second caller of it alongside the Marketing
// department's own overview stats. See this file's bottom comment for the
// full 2026-08-10 merge-decision writeup.
type LoggedPost = {
  id: number;
  socialAccountId: number;
  pageName: string;
  platform: string;
  caption: string | null;
  mediaType: string;
  status: string;
  facebookPostId: string | null;
  dateForCalendar: string;
  // 2026-08-20 audit pass, decision #1: null for a job created before
  // post_groups existed (or whose group was hard-deleted) -- grouped as a
  // singleton of one, see groupLoggedPosts below.
  postGroupId: number | null;
  groupStatus: string | null;
};

// Per-channel status (one publishing_jobs row).
const LOGGED_STATUS_LABEL: Record<string, string> = {
  pending: "กำลังโพสต์",
  retrying: "กำลังลองใหม่",
  posted: "โพสต์แล้ว",
  failed: "ล้มเหลว",
};

const LOGGED_STATUS_CLASS: Record<string, string> = {
  pending: "bg-owner-warning-bg text-owner-warning",
  retrying: "bg-owner-warning-bg text-owner-warning",
  posted: "bg-owner-good-bg text-owner-good",
  failed: "bg-owner-critical-bg text-owner-critical",
};

// Aggregate (whole post_group) status -- see marketing/calendar/route.ts's
// group_status CTE for the precedence this mirrors. Deliberately a
// separate vocabulary from LOGGED_STATUS_LABEL/CLASS above: 'published'
// and 'posted' mean the same thing at different levels (group vs single
// channel) but are never interchanged, so a reader can't misread a
// group-level "published" as if every job independently used that exact
// string.
const GROUP_STATUS_LABEL: Record<string, string> = {
  queued: "รอคิว",
  publishing: "กำลังโพสต์",
  published: "โพสต์แล้วทุกช่องทาง",
  partially_failed: "สำเร็จบางส่วน",
  failed: "ล้มเหลวทุกช่องทาง",
};

const GROUP_STATUS_CLASS: Record<string, string> = {
  queued: "bg-owner-plane text-owner-ink-2",
  publishing: "bg-owner-warning-bg text-owner-warning",
  published: "bg-owner-good-bg text-owner-good",
  partially_failed: "bg-amber-100 text-amber-800",
  failed: "bg-owner-critical-bg text-owner-critical",
};

// A single post_group's channels, plus its aggregate status -- the unit
// the calendar's "โพสต์ไปแล้ว" views render one card per, instead of one
// card per publishing_jobs row (2026-08-20 audit pass, decision #1: "must
// not show a multi-channel post as several apparently-unrelated separate
// cards").
type LoggedPostGroup = {
  // postGroupId as a string, or `single-<jobId>` for a null-group job --
  // stable across re-renders so the expand/collapse Set below keeps
  // working after a refetch.
  key: string;
  postGroupId: number | null;
  dateForCalendar: string;
  aggregateStatus: string;
  channels: LoggedPost[];
};

// pending/retrying collapse onto the group vocabulary the same way the
// calendar route's own CTE does, for the singleton (ungrouped) case where
// there's no SQL aggregate to read groupStatus from.
function singleJobAggregateStatus(status: string): string {
  if (status === "posted") return "published";
  if (status === "failed") return "failed";
  if (status === "retrying") return "publishing";
  return "queued";
}

function groupLoggedPosts(posts: LoggedPost[]): LoggedPostGroup[] {
  const groups = new Map<string, LoggedPostGroup>();

  for (const post of posts) {
    const key =
      post.postGroupId !== null ? `group-${post.postGroupId}` : `single-${post.id}`;

    const existing = groups.get(key);

    if (existing) {
      existing.channels.push(post);
      // Earliest attempt is the representative time/day for the whole
      // card -- matches how a single job's own dateForCalendar already
      // worked before grouping existed.
      if (
        new Date(post.dateForCalendar).getTime() <
        new Date(existing.dateForCalendar).getTime()
      ) {
        existing.dateForCalendar = post.dateForCalendar;
      }

      continue;
    }

    groups.set(key, {
      key,
      postGroupId: post.postGroupId,
      dateForCalendar: post.dateForCalendar,
      aggregateStatus:
        post.postGroupId !== null && post.groupStatus
          ? post.groupStatus
          : singleJobAggregateStatus(post.status),
      channels: [post],
    });
  }

  return Array.from(groups.values());
}

// UX audit Phase 1C (2026-08-17) -- List view's review-workflow tabs.
// "อนุมัติแล้ว" and "ตั้งเวลา" (the Owner's original 5-state ask) are
// merged into one tab here, per Owner decision: every studio_scheduled_
// posts row already gets a scheduled_at at creation time, so nothing in
// the current data model distinguishes "approved" from "scheduled" --
// splitting them would mean inventing a distinction that isn't real data.
type WorkflowTab = "pending" | "approved" | "published" | "issues";

const WORKFLOW_TAB_LABEL: Record<WorkflowTab, string> = {
  pending: "รอตรวจ",
  approved: "อนุมัติแล้ว · ตั้งเวลา",
  published: "เผยแพร่แล้ว",
  issues: "มีปัญหา",
};

// No FK exists between studio_scheduled_posts and publishing_jobs (same
// gap the 2026-08-10 calendar merge hit -- see this file's bottom
// comment), so "was this scheduled post actually published?" can only be
// guessed at: same social account, same caption (trimmed, exact), logged
// within MATCH_WINDOW_MS of the intended scheduled_at. A false match is
// possible (e.g. two identical captions to the same Page close together)
// but rare; a MISSED match just leaves a post in "อนุมัติแล้ว · ตั้งเวลา"
// longer than it should -- the safe failure direction, so this errs
// toward under- rather than over-matching.
const MATCH_WINDOW_MS = 3 * 24 * 60 * 60 * 1000;

function findMatchingLoggedPost(
  post: ScheduledPost,
  loggedPosts: LoggedPost[],
): LoggedPost | null {
  const scheduledTime = new Date(post.scheduledAt).getTime();
  const normalizedCaption = (post.caption ?? "").trim();

  const candidates = loggedPosts.filter((logged) => {
    if (logged.socialAccountId !== post.socialAccountId) {
      return false;
    }

    if ((logged.caption ?? "").trim() !== normalizedCaption) {
      return false;
    }

    const loggedTime = new Date(logged.dateForCalendar).getTime();
    return Math.abs(loggedTime - scheduledTime) <= MATCH_WINDOW_MS;
  });

  if (candidates.length === 0) {
    return null;
  }

  return candidates.reduce((closest, candidate) =>
    Math.abs(new Date(candidate.dateForCalendar).getTime() - scheduledTime) <
    Math.abs(new Date(closest.dateForCalendar).getTime() - scheduledTime)
      ? candidate
      : closest,
  );
}

function getWorkflowTab(
  post: ScheduledPost,
  loggedPosts: LoggedPost[],
): WorkflowTab {
  if (post.reviewStatus === "pending") {
    return "pending";
  }

  const matched = findMatchingLoggedPost(post, loggedPosts);

  if (matched?.status === "posted") {
    return "published";
  }

  if (matched?.status === "failed") {
    return "issues";
  }

  return "approved";
}

const WORKFLOW_BADGE_CLASS: Record<"published" | "issues", string> = {
  published: "bg-owner-good-bg text-owner-good",
  issues: "bg-owner-critical-bg text-owner-critical",
};

function PostCard({
  post,
  isOverdue,
  isDeleting,
  isImageBroken,
  workflowTab,
  isApproving,
  onEdit,
  onDelete,
  onImageError,
  onApprove,
}: {
  post: ScheduledPost;
  isOverdue: boolean;
  isDeleting: boolean;
  isImageBroken: boolean;
  workflowTab: WorkflowTab;
  isApproving: boolean;
  onEdit: () => void;
  onDelete: () => void;
  onImageError: () => void;
  onApprove: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-[14px] border border-owner-border bg-owner-surface p-3.5 shadow-[0_10px_30px_rgba(16,25,54,0.04)]">
      {isImageBroken ? (
        // studio_assets.file_url is never NULL at the DB level, but it
        // points at a file on local disk (media-storage.ts) with no
        // guarantee it still exists there by the time a scheduled post
        // renders -- a redeploy, MEDIA_STORAGE_DIR change, or manual
        // cleanup can silently break it. Same "onError -> tracked-broken-
        // id -> placeholder" pattern as ProductListView.tsx's thumbnail,
        // just with no category/emoji to fall back to here.
        <span
          className="flex h-14 w-14 shrink-0 items-center justify-center rounded-[10px] bg-owner-plane text-[22px]"
          aria-hidden
        >
          🖼️
        </span>
      ) : (
        <img
          src={post.assetFileUrl}
          alt=""
          onError={onImageError}
          className="h-14 w-14 shrink-0 rounded-[10px] object-cover"
        />
      )}

      <div className="min-w-[180px] flex-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[13px] font-semibold text-owner-ink">
            {formatScheduledAt(post.scheduledAt)}
          </span>
          {post.status === "scheduled" ? (
            <>
              {isOverdue ? (
                <span className="rounded-full bg-owner-critical-bg px-2 py-0.5 text-[10.5px] font-semibold text-owner-critical">
                  เลยกำหนดแล้ว
                </span>
              ) : (
                <span className="rounded-full bg-owner-plane px-2 py-0.5 text-[10.5px] font-semibold text-owner-ink-2">
                  กำลังจะถึง
                </span>
              )}
              {(workflowTab === "published" || workflowTab === "issues") && (
                <span
                  className={`rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${WORKFLOW_BADGE_CLASS[workflowTab]}`}
                >
                  {WORKFLOW_TAB_LABEL[workflowTab]}
                </span>
              )}
            </>
          ) : (
            // Agenda CMO auto-publish worker, Round 5 (2026-08-27): once
            // the worker has actually touched this row (any status other
            // than 'scheduled'), the real lifecycle status is shown
            // instead of the old fuzzy caption-match badge above -- text +
            // icon, never color alone (item 8's own requirement).
            (() => {
              const statusInfo = SCHEDULE_STATUS_PRESENTATION[post.status];
              return (
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${statusInfo.className}`}
                >
                  <span aria-hidden>{statusInfo.icon}</span>
                  {statusInfo.label}
                </span>
              );
            })()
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
        {workflowTab === "pending" && (
          <button
            type="button"
            onClick={onApprove}
            disabled={isApproving}
            style={{ color: "#FFFFFF" }}
            className="rounded-full bg-owner-brand px-3.5 py-1.5 text-[12px] font-semibold disabled:cursor-not-allowed disabled:opacity-50"
          >
            {isApproving ? "กำลังอนุมัติ..." : "อนุมัติ"}
          </button>
        )}
        <Link
          href={`/app/agenda-cmo/${post.id}`}
          style={{ color: "#4C5771" }}
          className="rounded-full border border-owner-border px-3.5 py-1.5 text-[12px] font-semibold"
        >
          รายละเอียด
        </Link>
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

// Read-only -- past attempts are a historical record (publishing_jobs),
// there's nothing here to edit or reschedule, same reasoning as why
// Marketing's old calendar tab never had an edit action on these either.
// One card per post_group (2026-08-20 audit pass, decision #1) -- a
// single-channel post still renders through here (channels.length === 1),
// just with the per-channel breakdown collapsed by default and nothing
// odd-looking about it (the expand toggle only appears once there's
// actually more than one channel to break down).
function LoggedPostGroupCard({
  group,
  isExpanded,
  onToggleExpanded,
}: {
  group: LoggedPostGroup;
  isExpanded: boolean;
  onToggleExpanded: () => void;
}) {
  const isMultiChannel = group.channels.length > 1;
  const first = group.channels[0];

  return (
    <div className="rounded-[14px] border border-dashed border-owner-border bg-owner-plane p-3.5">
      <button
        type="button"
        onClick={isMultiChannel ? onToggleExpanded : undefined}
        aria-expanded={isMultiChannel ? isExpanded : undefined}
        className="flex w-full flex-wrap items-center gap-3 text-left"
        style={{ cursor: isMultiChannel ? "pointer" : "default" }}
      >
        <div className="min-w-[180px] flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[13px] font-semibold text-owner-ink">
              {formatScheduledAt(group.dateForCalendar)}
            </span>
            <span
              className={[
                "rounded-full px-2 py-0.5 text-[10.5px] font-semibold",
                GROUP_STATUS_CLASS[group.aggregateStatus] ??
                  "bg-owner-plane text-owner-ink-2",
              ].join(" ")}
            >
              {GROUP_STATUS_LABEL[group.aggregateStatus] ?? group.aggregateStatus}
            </span>
          </div>
          <div className="text-[11.5px] text-owner-ink-2">
            {isMultiChannel
              ? `${group.channels.length} ช่องทาง: ${group.channels
                  .map((c) => c.pageName)
                  .join(", ")}`
              : first.pageName}
          </div>
          {first.caption && (
            <div className="mt-0.5 truncate text-[11.5px] text-owner-muted">
              {first.caption}
            </div>
          )}
        </div>
        {isMultiChannel && (
          <span
            className="shrink-0 text-[11px] font-semibold text-owner-brand"
            aria-hidden="true"
          >
            {isExpanded ? "ซ่อนรายละเอียด" : "ดูแยกช่องทาง"}
          </span>
        )}
      </button>

      {isMultiChannel && isExpanded && (
        <div className="mt-2.5 space-y-1.5 border-t border-owner-border pt-2.5">
          {group.channels.map((channel) => (
            <div
              key={channel.id}
              className="flex flex-wrap items-center gap-1.5 text-[11.5px]"
            >
              <span
                className={[
                  "rounded-full px-1.5 py-0.5 text-[10px] font-semibold",
                  LOGGED_STATUS_CLASS[channel.status] ??
                    "bg-owner-plane text-owner-ink-2",
                ].join(" ")}
              >
                {LOGGED_STATUS_LABEL[channel.status] ?? channel.status}
              </span>
              <span className="text-owner-ink-2">{channel.pageName}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function GrowthUpsellNote() {
  return (
    <div className="mb-4 rounded-[14px] border border-amber-200 bg-amber-50 px-4 py-3 text-[12.5px] text-amber-800">
      ดูประวัติโพสต์ที่โพสต์ไปแล้วบนปฏิทินได้เมื่ออัพเกรดเป็นแพ็กเกจ Growth
      ขึ้นไป —{" "}
      <Link href="/app/billing?tab=packages" className="font-semibold underline">
        ดูแพ็กเกจ
      </Link>
    </div>
  );
}

// Round 6 P1-2 correction had scoped this page as list-only ("a place to
// see what's scheduled, nothing more"), confirmed with the Owner at the
// time. 2026-08-10 recheck (first pass): Owner revisited that decision
// and asked for the fuller agenda/calendar experience below (list+
// calendar views, filters, edit/reschedule, delete-confirmation) --
// superseding the earlier minimal scope, not a silent reversal of it.
//
// 2026-08-10 recheck (second pass): Marketing's "ปฏิทินคอนเทนต์" tab
// (MarketingCalendarTab.tsx, now deleted) showed publishing_jobs --
// completed/failed publish attempts, a fundamentally different table from
// this page's studio_scheduled_posts (future-intent bookmarks, no status
// column at all). Owner's explicit decision: merge at the UI layer only,
// not the database -- both tables keep writing/being written to exactly
// as before (see /api/app/publishing/post, /api/app/studio/scheduled-posts).
// This view now also fetches GET /api/app/marketing/calendar (the same
// endpoint the old Marketing tab used, untouched) and renders its rows as
// read-only "logged" entries on the calendar grid alongside the editable
// "scheduled" ones, visually distinguished (filled dot = scheduled,
// ringed dot = logged, colored by outcome not by page). That endpoint
// stays Growth+-gated exactly as it always was (plan-access.ts's
// gatedDepartmentForPath) -- Owner's explicit call was to keep that
// pricing boundary intact rather than open it up just because it now
// lives on an ungated page, so a Starter tenant sees GrowthUpsellNote
// instead of ever calling that endpoint. The list view intentionally
// stays scheduled-only (editing/deleting a historical log row makes no
// sense); only the calendar view merges both.
export default function AgendaCmoView({
  tenantId,
  plan,
  initialPosts,
}: {
  tenantId: number;
  plan: string;
  initialPosts: ScheduledPost[];
}) {
  const hasGrowthAccess = planIncludesDepartment(plan, "marketing");

  const [posts, setPosts] = useState<ScheduledPost[]>(initialPosts);
  const [loggedPosts, setLoggedPosts] = useState<LoggedPost[]>([]);
  const [view, setView] = useState<"list" | "calendar">("list");
  const [pageFilter, setPageFilter] = useState<string>("all");
  const [productFilter, setProductFilter] = useState<string>("all");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [search, setSearch] = useState("");
  const [cursor, setCursor] = useState(() => getBangkokYearMonth(new Date()));
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const [editingPost, setEditingPost] = useState<ScheduledPost | null>(null);
  const [deletingPost, setDeletingPost] = useState<ScheduledPost | null>(
    null,
  );
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now] = useState(() => new Date());
  // List view's review-workflow tabs (see WorkflowTab's own comment).
  // Defaults to "approved" (อนุมัติแล้ว · ตั้งเวลา), the bucket every
  // existing row starts in -- "pending" would open on an empty tab for
  // every tenant today, since nothing yet creates a post with
  // review_status = 'pending'.
  const [workflowTab, setWorkflowTab] = useState<WorkflowTab>("approved");
  const [approvingId, setApprovingId] = useState<number | null>(null);
  // Same "track which thumbnails 404'd" convention as ProductListView.tsx
  // -- avoids re-attempting a known-broken file's fetch on every re-render
  // and lets both PostCard render sites (list view + calendar day panel)
  // share one set instead of each guessing independently.
  const [brokenImageIds, setBrokenImageIds] = useState<Set<number>>(
    new Set(),
  );
  // Which LoggedPostGroup.key values currently show their per-channel
  // breakdown -- a plain Set works fine here since day-panel and (if the
  // same group ever appeared twice, which it can't) any other render site
  // would want independent expand state anyway.
  const [expandedGroupKeys, setExpandedGroupKeys] = useState<Set<string>>(
    new Set(),
  );

  // Round 7 (2026-08-30): deep links from the Notification Center / Morning
  // Brief preview (?status=pending_review|today|tomorrow|failed|needs_review|overdue)
  // land here. Same useSearchParams()-driven lazy-initial-state pattern as
  // BillingView.tsx's own ?tab= handling (its page.tsx wraps it in
  // <Suspense>, and AgendaCmoPage now does the same) -- computed once
  // synchronously during the initial render, not in an effect, so there's
  // no react-hooks/set-state-in-effect violation and no extra render
  // needed to pick it up. Doesn't touch pageFilter/productFilter/
  // statusFilter/workflowTab at all -- see deepLinkFilteredPosts below,
  // which bypasses those entirely so the deep link shows exactly what it
  // promised, independent of whatever tab the Owner had open before. `view`
  // already defaults to "list", so no separate reset is needed for it.
  const searchParams = useSearchParams();
  const [deepLinkStatus, setDeepLinkStatus] = useState<string | null>(() =>
    searchParams.get("status"),
  );

  useEffect(() => {
    if (!hasGrowthAccess) {
      return;
    }

    let isCancelled = false;

    async function loadLoggedPosts() {
      const response = await fetch(
        `/api/app/marketing/calendar?tenantId=${tenantId}`,
        { cache: "no-store" },
      );

      if (!response.ok || isCancelled) {
        return;
      }

      const body = (await response.json()) as { posts: LoggedPost[] };

      if (!isCancelled) {
        setLoggedPosts(body.posts);
      }
    }

    void loadLoggedPosts();

    return () => {
      isCancelled = true;
    };
  }, [tenantId, hasGrowthAccess]);

  const distinctPages = useMemo(() => {
    const map = new Map<number, string>();

    for (const post of posts) {
      if (!map.has(post.socialAccountId)) {
        map.set(post.socialAccountId, post.pageName);
      }
    }

    for (const post of loggedPosts) {
      if (!map.has(post.socialAccountId)) {
        map.set(post.socialAccountId, post.pageName);
      }
    }

    return Array.from(map.entries()).map(([id, pageName]) => ({
      id,
      pageName,
    }));
  }, [posts, loggedPosts]);

  // Sourced only from `posts` -- LoggedPost (the read-only calendar rows
  // from /api/app/marketing/calendar) carries no product fields at all.
  const distinctProducts = useMemo(() => {
    const map = new Map<number, string>();

    for (const post of posts) {
      if (post.studioProductId !== null && !map.has(post.studioProductId)) {
        map.set(post.studioProductId, post.productName ?? "");
      }
    }

    return Array.from(map.entries()).map(([id, productName]) => ({
      id,
      productName,
    }));
  }, [posts]);

  const pageColor = useMemo(() => {
    const map = new Map<number, string>();

    distinctPages.forEach((page, index) => {
      map.set(page.id, PAGE_COLORS[index % PAGE_COLORS.length]);
    });

    return map;
  }, [distinctPages]);

  const normalizedSearch = search.trim().toLowerCase();

  const filteredPosts = useMemo(() => {
    return posts.filter((post) => {
      if (
        pageFilter !== "all" &&
        String(post.socialAccountId) !== pageFilter
      ) {
        return false;
      }

      if (
        productFilter !== "all" &&
        String(post.studioProductId) !== productFilter
      ) {
        return false;
      }

      if (
        normalizedSearch &&
        !(post.caption ?? "").toLowerCase().includes(normalizedSearch)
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
  }, [
    posts,
    pageFilter,
    productFilter,
    normalizedSearch,
    statusFilter,
    now,
  ]);

  // Independent of statusFilter (unlike filteredPosts) so the chips don't
  // collapse to 0 just because a status tab is active -- still respects
  // pageFilter, same scoping as filteredPosts.
  const listStatusSummary = useMemo(() => {
    let upcoming = 0;
    let overdue = 0;

    for (const post of posts) {
      if (
        pageFilter !== "all" &&
        String(post.socialAccountId) !== pageFilter
      ) {
        continue;
      }

      if (new Date(post.scheduledAt).getTime() < now.getTime()) {
        overdue += 1;
      } else {
        upcoming += 1;
      }
    }

    return { upcoming, overdue };
  }, [posts, pageFilter, now]);

  // Same scoping as listStatusSummary (respects pageFilter, independent of
  // the other list-only filters) so the tab counts don't collapse to 0
  // just because a different tab is currently active.
  const workflowCounts = useMemo(() => {
    const counts: Record<WorkflowTab, number> = {
      pending: 0,
      approved: 0,
      published: 0,
      issues: 0,
    };

    for (const post of posts) {
      if (
        pageFilter !== "all" &&
        String(post.socialAccountId) !== pageFilter
      ) {
        continue;
      }

      counts[getWorkflowTab(post, loggedPosts)] += 1;
    }

    return counts;
  }, [posts, loggedPosts, pageFilter]);

  // Built from filteredPosts (list view's own page/product/search/status
  // filters), NOT used by the calendar view -- the review-workflow tabs
  // are scoped to the list page only, per the original ask. Calendar's
  // postsByDay (below) still derives from filteredPosts directly, so it
  // keeps showing every scheduled post regardless of workflowTab.
  const workflowFilteredPosts = useMemo(
    () =>
      filteredPosts.filter(
        (post) => getWorkflowTab(post, loggedPosts) === workflowTab,
      ),
    [filteredPosts, loggedPosts, workflowTab],
  );

  // Deep-link filter (see the effect above) -- bypasses pageFilter/
  // productFilter/search/statusFilter/workflowTab on purpose: those are
  // legacy list-view concepts keyed on reviewStatus/loggedPosts, which
  // don't reliably bucket the worker's real ScheduledPostStatus values
  // (a 'needs_review' or 'blocked' post can land in any workflowTab
  // depending on unrelated reviewStatus/loggedPost state) -- see
  // getWorkflowTab's own logic above. A deep link promising "5 needs review"
  // must show exactly those 5, not whatever subset happens to also match
  // today's tab selection.
  const deepLinkFilteredPosts = useMemo(() => {
    if (!deepLinkStatus) return null;

    const nowMs = now.getTime();
    const todayKey = new Date(nowMs).toDateString();
    const tomorrowKey = new Date(nowMs + 24 * 60 * 60 * 1000).toDateString();

    return posts.filter((post) => {
      switch (deepLinkStatus) {
        case "pending_review":
          return post.reviewStatus === "pending";
        case "today":
          return (
            post.status === "scheduled" &&
            new Date(post.scheduledAt).toDateString() === todayKey
          );
        case "tomorrow":
          return (
            post.status === "scheduled" &&
            new Date(post.scheduledAt).toDateString() === tomorrowKey
          );
        case "failed":
          return post.status === "failed";
        case "needs_review":
          return post.status === "needs_review";
        case "overdue":
          return isOverdueBlocked(post.status, post.errorMessage);
        default:
          return true;
      }
    });
  }, [deepLinkStatus, posts, now]);

  const DEEP_LINK_LABEL: Record<string, string> = {
    pending_review: "รอตรวจ",
    today: "โพสต์วันนี้",
    tomorrow: "โพสต์พรุ่งนี้",
    failed: "ล้มเหลว",
    needs_review: "ต้องตรวจสอบผล",
    overdue: "เลยกำหนด (บล็อก)",
  };

  const filteredLoggedPosts = useMemo(() => {
    return loggedPosts.filter(
      (post) =>
        pageFilter === "all" || String(post.socialAccountId) === pageFilter,
    );
  }, [loggedPosts, pageFilter]);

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

  // Grouped BEFORE bucketing by day (2026-08-20 audit pass, decision #1)
  // -- a multi-channel post's jobs always share the same post_group_id
  // regardless of which day each channel's individual posted_at/
  // created_at falls on, so grouping first and then bucketing by the
  // group's (earliest) representative date is what keeps every channel
  // of one submission on the same day cell/panel entry together.
  const loggedGroupsByDay = useMemo(() => {
    const groups = groupLoggedPosts(filteredLoggedPosts);
    const map = new Map<string, LoggedPostGroup[]>();

    for (const group of groups) {
      const key = dateKey(group.dateForCalendar);
      const existing = map.get(key) ?? [];
      existing.push(group);
      map.set(key, existing);
    }

    return map;
  }, [filteredLoggedPosts]);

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

  async function handleApprove(post: ScheduledPost) {
    setApprovingId(post.id);
    setError(null);

    try {
      const response = await fetch(
        `/api/app/studio/scheduled-posts/${post.id}/review-status`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ tenantId, reviewStatus: "approved" }),
        },
      );

      const body = (await response.json()) as {
        post?: ScheduledPost;
        error?: string;
      };

      if (!response.ok || !body.post) {
        throw new Error(body.error || "อนุมัติไม่สำเร็จ");
      }

      handleSaved(body.post);
    } catch (caughtError) {
      setError(
        caughtError instanceof Error
          ? caughtError.message
          : "เกิดข้อผิดพลาดระหว่างอนุมัติ",
      );
    } finally {
      setApprovingId(null);
    }
  }

  const grid = buildMonthGrid(cursor.year, cursor.month);
  const monthLabel = new Date(cursor.year, cursor.month, 1).toLocaleDateString(
    "th-TH",
    { month: "long", year: "numeric", timeZone: "Asia/Bangkok" },
  );
  const selectedScheduled = selectedDay
    ? postsByDay.get(selectedDay) ?? []
    : [];
  const selectedLogged = selectedDay
    ? loggedGroupsByDay.get(selectedDay) ?? []
    : [];

  return (
    <div className="mx-auto w-full max-w-[1080px] px-4 py-6 sm:px-7 sm:py-8">
      <div className="mb-1 text-[17px] font-semibold text-owner-ink">
        Agenda CMO
      </div>
      <div className="mb-5 text-[12.5px] text-owner-ink-2">
        รายการโพสต์ที่ตั้งเวลาไว้จาก Studio — ยังไม่มีการโพสต์อัตโนมัติ
        คุณต้องกลับไปกด &quot;โพสต์&quot; เองตามเวลาที่ตั้งไว้ค่ะ
        {view === "calendar" &&
          " ปฏิทินนี้แสดงทั้งรายการที่ตั้งเวลาไว้และประวัติที่โพสต์ไปแล้ว"}
      </div>

      {/* Round 4 (2026-08-25): always shown, not gated on a fetched count
          -- the review page itself has a clean empty state, so there's no
          need to fetch the legacy count here just to decide whether to
          render a link. */}
      <Link
        href="/app/agenda-cmo/legacy-review"
        className="mb-4 inline-block text-[12.5px] font-semibold text-[#146BFF]"
      >
        ตรวจสอบรายการตั้งเวลาเดิมสำหรับโพสต์อัตโนมัติ →
      </Link>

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
              {option === "list" ? "งานที่ต้องโพสต์" : "ปฏิทิน"}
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

          {view === "list" && (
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
          )}

          {view === "list" && distinctProducts.length > 1 && (
            <select
              value={productFilter}
              onChange={(event) => setProductFilter(event.target.value)}
              className="min-h-9 rounded-full border border-owner-border bg-white px-3 text-[12.5px] text-owner-ink outline-none"
            >
              <option value="all">ทุกสินค้า</option>
              {distinctProducts.map((product) => (
                <option key={product.id} value={String(product.id)}>
                  {product.productName}
                </option>
              ))}
            </select>
          )}

          {view === "list" && (
            <input
              type="text"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="ค้นหาแคปชัน..."
              className="min-h-9 min-w-[160px] flex-1 rounded-full border border-owner-border bg-white px-3.5 text-[12.5px] text-owner-ink outline-none focus:border-owner-brand sm:flex-none sm:basis-[200px]"
            />
          )}
        </div>
      </div>

      {error && (
        <p className="mb-3 rounded-lg bg-owner-critical-bg px-3 py-2 text-[12.5px] font-semibold text-owner-critical">
          {error}
        </p>
      )}

      {view === "calendar" && !hasGrowthAccess && <GrowthUpsellNote />}

      {view === "list" && deepLinkStatus && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-owner-brand-soft bg-owner-plane px-3 py-2">
          <span className="text-[12.5px] font-semibold text-owner-ink">
            กรองตาม: {DEEP_LINK_LABEL[deepLinkStatus] ?? deepLinkStatus}
          </span>
          <button
            type="button"
            onClick={() => setDeepLinkStatus(null)}
            className="text-[12.5px] text-owner-brand"
          >
            ล้างตัวกรอง
          </button>
        </div>
      )}

      {view === "list" && !deepLinkStatus && posts.length > 0 && (
        <div className="mb-3 flex flex-wrap items-center gap-1.5">
          {(Object.keys(WORKFLOW_TAB_LABEL) as WorkflowTab[]).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setWorkflowTab(tab)}
              className="rounded-full px-3 py-1.5 text-[12px] font-semibold"
              style={{
                background: workflowTab === tab ? "#101936" : "#F3F6FF",
                color: workflowTab === tab ? "#FFFFFF" : "#4C5771",
              }}
            >
              {WORKFLOW_TAB_LABEL[tab]} {workflowCounts[tab]}
            </button>
          ))}
        </div>
      )}

      {view === "list" && !deepLinkStatus && posts.length > 0 && (
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-owner-plane px-2.5 py-1 text-[12px] font-semibold text-owner-ink-2">
            กำลังจะถึง {listStatusSummary.upcoming}
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-owner-critical-bg px-2.5 py-1 text-[12px] font-semibold text-owner-critical">
            เลยกำหนด {listStatusSummary.overdue}
          </span>
        </div>
      )}

      {view === "list" ? (
        posts.length === 0 ? (
          <div className="rounded-[14px] border border-dashed border-owner-border bg-owner-plane px-5 py-10 text-center text-[13px] text-owner-muted">
            ยังไม่มีโพสต์ที่ตั้งเวลาไว้ — ไปที่ Studio &gt; โพสต์ แล้วกด
            &quot;ตั้งเวลา&quot; เพื่อเพิ่มรายการที่นี่
          </div>
        ) : (deepLinkFilteredPosts ?? workflowFilteredPosts).length === 0 ? (
          <div className="rounded-[14px] border border-dashed border-owner-border bg-owner-plane px-5 py-10 text-center text-[13px] text-owner-muted">
            ไม่มีรายการที่ตรงกับตัวกรองที่เลือก
          </div>
        ) : (
          <div className="space-y-2.5">
            {(deepLinkFilteredPosts ?? workflowFilteredPosts).map((post) => (
              <PostCard
                key={post.id}
                post={post}
                isOverdue={new Date(post.scheduledAt).getTime() < now.getTime()}
                isDeleting={deletingId === post.id}
                isImageBroken={brokenImageIds.has(post.id)}
                workflowTab={getWorkflowTab(post, loggedPosts)}
                isApproving={approvingId === post.id}
                onEdit={() => setEditingPost(post)}
                onDelete={() => setDeletingPost(post)}
                onImageError={() =>
                  setBrokenImageIds((current) => new Set(current).add(post.id))
                }
                onApprove={() => void handleApprove(post)}
              />
            ))}
          </div>
        )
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
                const dayScheduled = postsByDay.get(key) ?? [];
                const dayLogged = loggedGroupsByDay.get(key) ?? [];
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
                    {(dayScheduled.length > 0 || dayLogged.length > 0) && (
                      <div className="flex flex-wrap justify-center gap-0.5">
                        {/* Filled dot = scheduled (editable, future).
                            Ringed dot = logged (read-only, past attempt),
                            colored by outcome so a failed post stands out
                            without needing the platform-color legend
                            Marketing's calendar used to show (moot here --
                            social_accounts.platform only allows 'facebook'
                            today, see social_accounts' CHECK constraint). */}
                        {dayScheduled.slice(0, 3).map((post) => (
                          <span
                            key={`s-${post.id}`}
                            className="h-1.5 w-1.5 rounded-full"
                            style={{
                              background:
                                pageColor.get(post.socialAccountId) ??
                                "#687292",
                            }}
                          />
                        ))}
                        {/* One dot per post_group now, not per channel job
                            -- a 3-channel post used to draw 3 indistinct
                            ringed dots on the same day; now it's exactly
                            one, colored by the group's own aggregate
                            status. */}
                        {dayLogged.slice(0, 3).map((group) => (
                          <span
                            key={`l-${group.key}`}
                            className="h-1.5 w-1.5 rounded-full"
                            style={{
                              background: "transparent",
                              border: `1.5px solid ${
                                group.aggregateStatus === "published"
                                  ? "#0CA30C"
                                  : group.aggregateStatus === "failed"
                                    ? "#D03B3B"
                                    : group.aggregateStatus === "partially_failed"
                                      ? "#C98500"
                                      : "#687292"
                              }`,
                            }}
                          />
                        ))}
                      </div>
                    )}
                  </button>
                );
              })}
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-owner-border pt-3 text-[11px] text-owner-ink-2">
              <div className="flex items-center gap-1.5">
                <span className="h-1.5 w-1.5 rounded-full bg-owner-ink-2" />
                ตั้งเวลาไว้
              </div>
              {hasGrowthAccess && (
                <div className="flex items-center gap-1.5">
                  <span
                    className="h-1.5 w-1.5 rounded-full"
                    style={{
                      background: "transparent",
                      border: "1.5px solid #687292",
                    }}
                  />
                  โพสต์ไปแล้ว (สี = ผลลัพธ์)
                </div>
              )}
            </div>

            {distinctPages.length > 1 && (
              <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[11px] text-owner-ink-2">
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

            {selectedDay &&
              selectedScheduled.length === 0 &&
              selectedLogged.length === 0 && (
                <div className="text-xs text-owner-muted">
                  ไม่มีโพสต์ในวันนี้
                </div>
              )}

            {selectedScheduled.length > 0 && (
              <div className="mb-3">
                <div className="mb-1.5 text-[11px] font-semibold text-owner-ink-2">
                  ตั้งเวลาไว้
                </div>
                <div className="space-y-2.5">
                  {selectedScheduled.map((post) => (
                    <PostCard
                      key={post.id}
                      post={post}
                      isOverdue={
                        new Date(post.scheduledAt).getTime() < now.getTime()
                      }
                      isDeleting={deletingId === post.id}
                      isImageBroken={brokenImageIds.has(post.id)}
                      workflowTab={getWorkflowTab(post, loggedPosts)}
                      isApproving={approvingId === post.id}
                      onEdit={() => setEditingPost(post)}
                      onDelete={() => setDeletingPost(post)}
                      onImageError={() =>
                        setBrokenImageIds((current) =>
                          new Set(current).add(post.id),
                        )
                      }
                      onApprove={() => void handleApprove(post)}
                    />
                  ))}
                </div>
              </div>
            )}

            {selectedLogged.length > 0 && (
              <div>
                <div className="mb-1.5 text-[11px] font-semibold text-owner-ink-2">
                  โพสต์ไปแล้ว
                </div>
                <div className="space-y-2.5">
                  {selectedLogged.map((group) => (
                    <LoggedPostGroupCard
                      key={group.key}
                      group={group}
                      isExpanded={expandedGroupKeys.has(group.key)}
                      onToggleExpanded={() =>
                        setExpandedGroupKeys((current) => {
                          const next = new Set(current);
                          if (next.has(group.key)) {
                            next.delete(group.key);
                          } else {
                            next.add(group.key);
                          }
                          return next;
                        })
                      }
                    />
                  ))}
                </div>
              </div>
            )}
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
