"use client";

import { useRouter } from "next/navigation";
import { Fragment, useState } from "react";

import {
  summarizeOwnerActivity,
  WORKFLOW_STEP_STATUS_DOT_CLASSES,
  WORKFLOW_STEP_STATUS_LABEL,
  type OwnerActivityRow,
} from "@/lib/activity-types";
import { getOwnerPersona } from "@/lib/owner-personas";
import {
  UNIFIED_STATUS_BADGE_CLASSES,
  UNIFIED_STATUS_DOT_CLASSES,
  type UnifiedTaskStatusKey,
} from "@/lib/task-status";

// Owner asked for the checkbox/bulk-approve UI to not show for now (it
// shipped ahead of being asked for) -- flipping this back to true brings
// it back without re-implementing anything.
const BULK_APPROVE_UI_ENABLED = false;

function formatDate(value: string): string {
  return new Intl.DateTimeFormat("th-TH", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Bangkok",
  }).format(new Date(value));
}

type ActivityStatusFilter =
  | "workflowFailed"
  | "awaitingApproval"
  | "inProgress"
  | "done"
  | "rejected";

// "กำลังดำเนินการ" bundles every status that needs nothing from the Owner
// right now (task not started yet, a step running, or an automatic QA gate
// mid-review) -- and "ถูกปฏิเสธ" bundles both ways a task stopped moving
// forward (an explicit rejection or a cancellation). A fixed, bounded list
// of statuses instead of one tab per employee -- this was the previously
// requested "scalability improvements (status filter)" work: the old tab
// row grew with headcount, this one never does.
const ACTIVITY_STATUS_FILTERS: {
  key: ActivityStatusFilter;
  label: string;
  matches: (statusKey: UnifiedTaskStatusKey) => boolean;
}[] = [
  {
    key: "workflowFailed",
    label: "เวิร์กโฟลว์ล้มเหลว",
    matches: (statusKey) => statusKey === "workflowFailed",
  },
  {
    key: "awaitingApproval",
    label: "รออนุมัติ",
    matches: (statusKey) => statusKey === "awaitingApproval",
  },
  {
    key: "inProgress",
    label: "กำลังดำเนินการ",
    matches: (statusKey) =>
      statusKey === "notStarted" ||
      statusKey === "inProgress" ||
      statusKey === "gateNua" ||
      statusKey === "gatePloy" ||
      statusKey === "gateMali",
  },
  {
    key: "done",
    label: "เสร็จแล้ว",
    matches: (statusKey) => statusKey === "done",
  },
  {
    key: "rejected",
    label: "ถูกปฏิเสธ",
    matches: (statusKey) =>
      statusKey === "rejected" || statusKey === "cancelled",
  },
];

// Two dashboard status cards don't map onto a single tab above:
// - "รออนุมัติ" (formerly "รอคุณตัดสินใจ") is the dashboard's combined count
//   of workflowFailed + awaitingApproval (see summarizeOwnerActivity) --
//   two tabs here, one number there.
// - "เสร็จแล้วเดือนนี้" additionally restricts "done" to the current
//   month (same createdAt-based month check summarizeOwnerActivity uses).
// Neither gets its own permanent chip (that would either collide with the
// existing "รออนุมัติ" tab's name or add a redundant "เสร็จแล้ว" variant) --
// landing via the dashboard's link instead applies the matching rows with
// a banner explaining what's filtered, and picking any visible chip
// (including "ทั้งหมด") clears it back to normal.
type DashboardStatusFilter = "awaitingDecision" | "doneThisMonth";

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

// "30 วันล่าสุด" is a real rolling window computed from each row's own
// createdAt, not a label slapped on an all-time count -- getOwnerActivity
// has no date filter at all (fetches every Task for the tenant), so an
// honest "last 30 days" figure has to be derived here, same discipline as
// the rest of this app's "don't overclaim" convention.
function isWithinLast30Days(row: OwnerActivityRow): boolean {
  return Date.now() - new Date(row.createdAt).getTime() <= THIRTY_DAYS_MS;
}

function isDoneThisMonth(row: OwnerActivityRow): boolean {
  if (row.statusKey !== "done") {
    return false;
  }

  const createdAt = new Date(row.createdAt);
  const now = new Date();

  return (
    createdAt.getUTCFullYear() === now.getUTCFullYear() &&
    createdAt.getUTCMonth() === now.getUTCMonth()
  );
}

function parseDashboardStatusParam(
  value: string | null,
): DashboardStatusFilter | ActivityStatusFilter | "all" {
  if (value === "awaitingDecision" || value === "doneThisMonth") {
    return value;
  }

  if (
    ACTIVITY_STATUS_FILTERS.some((filter) => filter.key === value)
  ) {
    return value as ActivityStatusFilter;
  }

  return "all";
}

export default function OwnerActivityTable({
  rows,
  tenantId,
  initialStatus,
}: {
  rows: OwnerActivityRow[];
  tenantId: number;
  // Raw ?status= value from the URL (see /app/activity/page.tsx) -- lets
  // the dashboard's status cards deep-link into a pre-filtered view
  // instead of always landing on the unfiltered list (see bug report:
  // every card linked to the exact same unfiltered /app/activity).
  initialStatus?: string | null;
}) {
  const router = useRouter();
  const [statusFilter, setStatusFilter] = useState<
    ActivityStatusFilter | "all" | DashboardStatusFilter
  >(() => parseDashboardStatusParam(initialStatus ?? null));

  const [selectedApprovalIds, setSelectedApprovalIds] = useState<
    Set<number>
  >(new Set());
  const [expandedTaskIds, setExpandedTaskIds] = useState<Set<number>>(
    new Set(),
  );
  const [isBulkApproving, setIsBulkApproving] = useState(false);
  const [bulkError, setBulkError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [retryingTaskId, setRetryingTaskId] = useState<number | null>(null);
  const [retryErrors, setRetryErrors] = useState<Record<number, string>>({});

  // Same underlying data as the status tabs below -- no separate fetch,
  // no new data model. summarizeOwnerActivity is the exact function the
  // Dashboard's own 4-box status row already uses (owner-activity.ts), so
  // "รอตรวจสอบ"/"เสร็จแล้ว" here read the same way they do there.
  const stats = summarizeOwnerActivity(rows);
  const last30DaysCount = rows.filter(isWithinLast30Days).length;

  const activeFilter = ACTIVITY_STATUS_FILTERS.find(
    (filter) => filter.key === statusFilter,
  );

  const normalizedSearch = search.trim().toLowerCase();

  const filteredRows = rows.filter((row) => {
    if (
      normalizedSearch &&
      !row.title.toLowerCase().includes(normalizedSearch)
    ) {
      return false;
    }

    if (statusFilter === "all") {
      return true;
    }

    if (statusFilter === "awaitingDecision") {
      return (
        row.statusKey === "workflowFailed" ||
        row.statusKey === "awaitingApproval"
      );
    }

    if (statusFilter === "doneThisMonth") {
      return isDoneThisMonth(row);
    }

    return activeFilter?.matches(row.statusKey) ?? false;
  });

  const dashboardFilterBannerText: string | null =
    statusFilter === "awaitingDecision"
      ? "แสดงเฉพาะงานที่รออนุมัติหรือรอให้คุณตรวจเอง (ตรงกับการ์ด \"รออนุมัติ\" ในหน้าแดชบอร์ด)"
      : statusFilter === "doneThisMonth"
        ? "แสดงเฉพาะงานที่เสร็จในเดือนนี้ (ตรงกับการ์ด \"เสร็จแล้วเดือนนี้\" ในหน้าแดชบอร์ด)"
        : null;

  const approvableRows = filteredRows.filter(
    (row) => row.approvalId !== null,
  );

  function toggleExpanded(taskId: number) {
    setExpandedTaskIds((current) => {
      const next = new Set(current);

      if (next.has(taskId)) {
        next.delete(taskId);
      } else {
        next.add(taskId);
      }

      return next;
    });
  }

  function toggleSelected(approvalId: number) {
    setSelectedApprovalIds((current) => {
      const next = new Set(current);

      if (next.has(approvalId)) {
        next.delete(approvalId);
      } else {
        next.add(approvalId);
      }

      return next;
    });
  }

  function toggleSelectAll() {
    setSelectedApprovalIds((current) =>
      current.size === approvableRows.length
        ? new Set()
        : new Set(
            approvableRows
              .map((row) => row.approvalId)
              .filter((id): id is number => id !== null),
          ),
    );
  }

  // Approving each task can, like the single-task Approve button, take a
  // while (it resumes the underlying Marketing Workflow) -- fired
  // concurrently with allSettled rather than one at a time so approving
  // several tasks doesn't take N times as long, and one failure doesn't
  // block the rest from going through.
  async function handleBulkApprove() {
    const approvalIds = Array.from(selectedApprovalIds);

    if (approvalIds.length === 0) {
      return;
    }

    setIsBulkApproving(true);
    setBulkError(null);

    const results = await Promise.allSettled(
      approvalIds.map((approvalId) =>
        fetch(`/api/approvals/${approvalId}/approve`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ tenantId }),
        }).then(async (response) => {
          if (!response.ok) {
            const body = (await response
              .json()
              .catch(() => ({}))) as {
              error?: string;
              message?: string;
            };

            throw new Error(
              body.message || body.error || "อนุมัติไม่สำเร็จ",
            );
          }
        }),
      ),
    );

    const failedCount = results.filter(
      (result) => result.status === "rejected",
    ).length;

    setIsBulkApproving(false);
    setSelectedApprovalIds(new Set());

    if (failedCount > 0) {
      setBulkError(
        approvalIds.length === failedCount
          ? "อนุมัติไม่สำเร็จทั้งหมด กรุณาลองใหม่"
          : `อนุมัติสำเร็จ ${approvalIds.length - failedCount} จาก ${approvalIds.length} รายการ ที่เหลือกรุณาลองใหม่`,
      );
    }

    // One refresh for the whole batch (not per-approval) -- same reasoning
    // as ContentCardReview's bulk approve.
    router.refresh();
  }

  // Manual "ลองอีกครั้ง" for a single workflowFailed row -- the automatic
  // side of this lives in marketing-workflow-retry.ts's cron sweep
  // (capped at AUTO_RETRY_MAX_ATTEMPTS); this button is uncapped since
  // it's an explicit Owner decision, not an unattended loop.
  async function handleRetry(taskId: number) {
    setRetryingTaskId(taskId);
    setRetryErrors((current) => {
      const next = { ...current };
      delete next[taskId];
      return next;
    });

    try {
      const response = await fetch(
        `/api/tasks/${taskId}/marketing-workflow/retry`,
        { method: "POST" },
      );

      const body = (await response.json().catch(() => ({}))) as {
        error?: string;
      };

      if (!response.ok) {
        throw new Error(body.error || "ลองใหม่ไม่สำเร็จ");
      }

      router.refresh();
    } catch (caughtError) {
      setRetryErrors((current) => ({
        ...current,
        [taskId]:
          caughtError instanceof Error
            ? caughtError.message
            : "เกิดข้อผิดพลาดระหว่างลองใหม่",
      }));
    } finally {
      setRetryingTaskId(null);
    }
  }

  return (
    <div>
      {/* 4 summary cards -- all derived from the same `rows` prop the
          status tabs below already filter, not a separate data model.
          "กิจกรรมทั้งหมด" is a real rolling 30-day count (see
          isWithinLast30Days), not an all-time total mislabeled -- there's
          no date filter in getOwnerActivity, so an honest "last 30 days"
          figure has to be computed client-side. "รอตรวจสอบ"/"เสร็จแล้ว" reuse
          summarizeOwnerActivity, the exact same function/definitions the
          Dashboard's own status row uses. */}
      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="flex items-center gap-3 rounded-[15px] border border-owner-border bg-owner-surface p-4 shadow-[0_10px_30px_rgba(16,25,54,0.04)]">
          <span className="flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-[11px] bg-owner-brand-soft text-[15px] text-owner-brand-dark">
            ◷
          </span>
          <span>
            <span className="block text-[11.5px] text-owner-ink-2">
              กิจกรรมทั้งหมด
            </span>
            <span className="block text-[20px] font-bold leading-none text-owner-ink">
              {last30DaysCount}
            </span>
            <span className="block text-[10px] text-owner-muted">
              30 วันล่าสุด
            </span>
          </span>
        </div>

        <div className="flex items-center gap-3 rounded-[15px] border border-owner-border bg-owner-surface p-4 shadow-[0_10px_30px_rgba(16,25,54,0.04)]">
          <span className="flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-[11px] bg-owner-brand-soft text-[15px] text-owner-brand-dark">
            ↻
          </span>
          <span>
            <span className="block text-[11.5px] text-owner-ink-2">
              กำลังทำงาน
            </span>
            <span className="block text-[20px] font-bold leading-none text-owner-ink">
              {stats.inProgress}
            </span>
            <span className="block text-[10px] text-owner-muted">
              ทีมกำลังดำเนินการ
            </span>
          </span>
        </div>

        <div className="flex items-center gap-3 rounded-[15px] border border-owner-border bg-owner-surface p-4 shadow-[0_10px_30px_rgba(16,25,54,0.04)]">
          <span className="flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-[11px] bg-owner-warning-bg text-[15px] text-owner-warning">
            ◎
          </span>
          <span>
            <span className="block text-[11.5px] text-owner-ink-2">
              รอตรวจสอบ
            </span>
            <span className="block text-[20px] font-bold leading-none text-owner-warning">
              {stats.awaitingDecision}
            </span>
            <span className="block text-[10px] text-owner-muted">
              ต้องดำเนินการ
            </span>
          </span>
        </div>

        <div className="flex items-center gap-3 rounded-[15px] border border-owner-border bg-owner-surface p-4 shadow-[0_10px_30px_rgba(16,25,54,0.04)]">
          <span className="flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-[11px] bg-owner-good-bg text-[15px] text-owner-good">
            ✓
          </span>
          <span>
            <span className="block text-[11.5px] text-owner-ink-2">
              เสร็จแล้ว
            </span>
            <span className="block text-[20px] font-bold leading-none text-owner-good">
              {stats.doneThisMonth}
            </span>
            <span className="block text-[10px] text-owner-muted">
              เดือนนี้
            </span>
          </span>
        </div>
      </div>

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setStatusFilter("all")}
            className={[
              "rounded-full border px-3.5 py-1.5 text-[12.5px] font-semibold",
              statusFilter === "all"
                ? "border-owner-brand bg-owner-brand text-white"
                : "border-owner-border text-owner-ink-2",
            ].join(" ")}
          >
            ทั้งหมด
          </button>

          {ACTIVITY_STATUS_FILTERS.map((filter) => (
            <button
              key={filter.key}
              type="button"
              onClick={() => setStatusFilter(filter.key)}
              className={[
                "rounded-full border px-3.5 py-1.5 text-[12.5px] font-semibold",
                statusFilter === filter.key
                  ? "border-owner-brand bg-owner-brand text-white"
                  : "border-owner-border text-owner-ink-2",
              ].join(" ")}
            >
              {filter.label}
            </button>
          ))}
        </div>

        <input
          type="text"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="ค้นหางาน..."
          className="min-h-9 min-w-[180px] flex-1 rounded-full border border-owner-border bg-white px-3.5 text-[12.5px] text-owner-ink outline-none focus:border-owner-brand sm:flex-none sm:basis-[220px]"
        />
      </div>

      {dashboardFilterBannerText ? (
        <div className="mb-3 rounded-lg border border-owner-border bg-owner-brand-soft px-3 py-2 text-[12.5px] font-semibold text-owner-brand-dark">
          {dashboardFilterBannerText}
        </div>
      ) : null}

      {/* Owner asked for this to not show for now (wasn't part of the
          original ask) -- kept implemented, just switched off, rather than
          deleted, in case it comes back later. See BULK_APPROVE_UI_ENABLED. */}
      {BULK_APPROVE_UI_ENABLED && approvableRows.length > 0 ? (
        <div className="mb-3 flex flex-wrap items-center gap-3 rounded-lg border border-owner-border bg-owner-plane px-3 py-2">
          <button
            type="button"
            onClick={toggleSelectAll}
            className="text-[12.5px] font-semibold text-owner-brand-dark hover:underline"
          >
            {selectedApprovalIds.size === approvableRows.length
              ? "ยกเลิกเลือกทั้งหมด"
              : `เลือกทั้งหมดที่รออนุมัติ (${approvableRows.length})`}
          </button>

          <button
            type="button"
            onClick={() => void handleBulkApprove()}
            disabled={
              selectedApprovalIds.size === 0 || isBulkApproving
            }
            className="ml-auto rounded-lg bg-owner-brand px-3.5 py-1.5 text-[12.5px] font-bold text-white hover:bg-owner-brand-dark disabled:cursor-not-allowed disabled:opacity-50"
          >
            {isBulkApproving
              ? "กำลังอนุมัติ..."
              : `อนุมัติที่เลือก (${selectedApprovalIds.size})`}
          </button>
        </div>
      ) : null}

      {bulkError ? (
        <p className="mb-3 text-[12.5px] font-semibold text-red-700">
          {bulkError}
        </p>
      ) : null}

      <div className="overflow-x-auto">
        <table className="w-full min-w-[560px] border-collapse text-[13px]">
          <thead>
            <tr>
              {BULK_APPROVE_UI_ENABLED ? (
                <th className="w-8 border-b border-owner-grid px-2.5 pb-2.5" />
              ) : null}
              <th className="w-8 border-b border-owner-grid px-2.5 pb-2.5" />
              <th className="border-b border-owner-grid px-2.5 pb-2.5 text-left text-[11.5px] font-semibold uppercase tracking-[0.03em] text-owner-muted">
                ชื่องาน
              </th>
              <th className="border-b border-owner-grid px-2.5 pb-2.5 text-left text-[11.5px] font-semibold uppercase tracking-[0.03em] text-owner-muted">
                ทีมที่รับผิดชอบ
              </th>
              <th className="border-b border-owner-grid px-2.5 pb-2.5 text-left text-[11.5px] font-semibold uppercase tracking-[0.03em] text-owner-muted">
                สถานะ
              </th>
              <th className="border-b border-owner-grid px-2.5 pb-2.5 text-left text-[11.5px] font-semibold uppercase tracking-[0.03em] text-owner-muted">
                วันที่สร้าง
              </th>
            </tr>
          </thead>

          <tbody>
            {filteredRows.length === 0 ? (
              <tr>
                <td
                  colSpan={BULK_APPROVE_UI_ENABLED ? 6 : 5}
                  className="px-2.5 py-6 text-[12px] text-owner-muted"
                >
                  ไม่มีงานในสถานะนี้
                </td>
              </tr>
            ) : (
              filteredRows.map((row) => {
                const hasSteps = row.steps.length > 1;
                const isExpanded = hasSteps && expandedTaskIds.has(row.taskId);

                return (
                <Fragment key={row.taskId}>
                <tr
                  onClick={() =>
                    router.push(`/app/tasks/${row.taskId}`)
                  }
                  className="cursor-pointer border-b border-owner-grid last:border-b-0 hover:bg-owner-brand-soft"
                >
                  {BULK_APPROVE_UI_ENABLED ? (
                  <td
                    className="px-2.5 py-3"
                    onClick={(event) => event.stopPropagation()}
                  >
                    {row.approvalId !== null ? (
                      <input
                        type="checkbox"
                        checked={selectedApprovalIds.has(
                          row.approvalId,
                        )}
                        onChange={() =>
                          toggleSelected(row.approvalId as number)
                        }
                        aria-label={`เลือก "${row.title}" เพื่ออนุมัติ`}
                        className="h-4 w-4 cursor-pointer accent-owner-brand"
                      />
                    ) : null}
                  </td>
                  ) : null}
                  <td
                    className="px-2.5 py-3"
                    onClick={(event) => event.stopPropagation()}
                  >
                    {hasSteps ? (
                      <button
                        type="button"
                        onClick={() => toggleExpanded(row.taskId)}
                        aria-label={
                          isExpanded
                            ? `ย่อรายละเอียดขั้นตอนของ "${row.title}"`
                            : `ดูรายละเอียดขั้นตอนของ "${row.title}"`
                        }
                        aria-expanded={isExpanded}
                        className="flex h-6 w-6 items-center justify-center rounded-full text-owner-ink-2 hover:bg-owner-plane"
                      >
                        {isExpanded ? "▾" : "▸"}
                      </button>
                    ) : null}
                  </td>
                  <td className="px-2.5 py-3 text-owner-ink">
                    {row.title}
                    {row.totalSteps !== null && row.totalSteps > 1 ? (
                      <span className="ml-2 text-[11px] font-normal text-owner-muted">
                        {row.currentStep ?? 0}/{row.totalSteps} ขั้นตอน
                      </span>
                    ) : null}
                  </td>
                  <td className="px-2.5 py-3 text-owner-ink-2">
                    {getOwnerPersona(row.team).name}
                  </td>
                  <td className="px-2.5 py-3">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={[
                          "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold",
                          UNIFIED_STATUS_BADGE_CLASSES[row.statusKey],
                        ].join(" ")}
                      >
                        <span
                          className={[
                            "h-[7px] w-[7px] rounded-full",
                            UNIFIED_STATUS_DOT_CLASSES[row.statusKey],
                          ].join(" ")}
                        />
                        {row.statusLabel}
                      </span>

                      {row.statusKey === "workflowFailed" ? (
                        <button
                          type="button"
                          onClick={(event) => {
                            event.stopPropagation();
                            void handleRetry(row.taskId);
                          }}
                          disabled={retryingTaskId === row.taskId}
                          style={{ color: "#4C5771" }}
                          className="rounded-full border border-owner-border px-2.5 py-1 text-[11px] font-semibold disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          {retryingTaskId === row.taskId
                            ? "กำลังลองใหม่..."
                            : "ลองอีกครั้ง"}
                        </button>
                      ) : null}
                    </div>
                    {retryErrors[row.taskId] ? (
                      <p
                        className="mt-1 text-[11px] font-semibold text-owner-critical"
                        onClick={(event) => event.stopPropagation()}
                      >
                        {retryErrors[row.taskId]}
                      </p>
                    ) : null}
                  </td>
                  <td className="px-2.5 py-3 text-owner-ink-2">
                    {formatDate(row.createdAt)}
                  </td>
                </tr>

                {isExpanded ? (
                  <tr className="border-b border-owner-grid last:border-b-0">
                    <td
                      colSpan={BULK_APPROVE_UI_ENABLED ? 6 : 5}
                      className="bg-owner-plane px-2.5 py-3"
                      onClick={(event) => event.stopPropagation()}
                    >
                      <ol className="space-y-1.5 pl-2">
                        {row.steps.map((step) => (
                          <li
                            key={step.stepOrder}
                            className="flex items-center gap-2 text-[12.5px]"
                          >
                            <span
                              className={[
                                "h-[7px] w-[7px] shrink-0 rounded-full",
                                WORKFLOW_STEP_STATUS_DOT_CLASSES[
                                  step.status
                                ] ?? "bg-owner-muted",
                              ].join(" ")}
                            />
                            <span className="text-owner-muted">
                              {step.stepOrder}.
                            </span>
                            <span className="text-owner-ink">
                              {step.stepTitle}
                            </span>
                            <span className="text-owner-ink-2">
                              — {step.employeeName}
                            </span>
                            <span className="ml-auto shrink-0 text-owner-ink-2">
                              {WORKFLOW_STEP_STATUS_LABEL[step.status] ??
                                step.status}
                            </span>
                          </li>
                        ))}
                      </ol>
                    </td>
                  </tr>
                ) : null}
                </Fragment>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
