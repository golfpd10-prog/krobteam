// Client-safe activity types/pure functions -- mirrors customer-types.ts's
// split from owner-customers.ts: no import of @/lib/db (or anything that
// pulls in `pg`), since Client Components (OwnerActivityTable.tsx) import
// from here. getOwnerActivity itself (the actual DB query) stays in
// owner-activity.ts, which re-exports everything below for server-side
// importers that don't need to care about the split.
import type { OwnerPersonaKey } from "@/lib/owner-personas";
import type { UnifiedTaskStatusKey } from "@/lib/task-status";

// Re-exported so call sites that used to import OwnerActivityStatusKey
// (the old good/warning/warningOpen/critical set) keep working against the
// richer, single source-of-truth key set -- see task-status.ts.
export type OwnerActivityStatusKey = UnifiedTaskStatusKey;

export type WorkflowStepSummary = {
  stepOrder: number;
  stepTitle: string;
  employeeName: string;
  // marketing_workflow_steps.status -- deliberately not narrowed to a
  // literal union here (unlike OwnerActivityStatusKey): this is raw DB
  // text ('pending'/'running'/'waiting_approval'/'completed'/'blocked'/
  // 'failed'/'cancelled'/'revision_requested'), rendered directly by
  // WORKFLOW_STEP_STATUS_LABEL/CLASSES below rather than folded into the
  // task-level unified status set, which means something different
  // (per-task decision state, not per-step execution state).
  status: string;
};

export type OwnerActivityRow = {
  taskId: number;
  title: string;
  team: OwnerPersonaKey;
  statusKey: OwnerActivityStatusKey;
  statusLabel: string;
  createdAt: string;
  pending: boolean;
  // The pending workflow_approvals row this task is blocked on, if any --
  // null whenever `pending` is false. Exposed so the activity list can
  // bulk-approve straight from the "รออนุมัติ" filter (POST
  // /api/approvals/{approvalId}/approve) instead of requiring one click
  // into each Task Detail page per approval.
  approvalId: number | null;
  // Null whenever the task has no Marketing Workflow at all (e.g. a plain
  // manual task) -- distinct from "0 steps", which can't happen since
  // marketing_workflows.total_steps has a CHECK (total_steps > 0).
  currentStep: number | null;
  totalSteps: number | null;
  // Every step of the task's latest workflow, in step_order -- empty
  // array (not null) when there's no workflow, so callers can always
  // safely check `steps.length` without a null guard.
  steps: WorkflowStepSummary[];
};

export const WORKFLOW_STEP_STATUS_LABEL: Record<string, string> = {
  pending: "รอคิว",
  running: "กำลังทำ",
  waiting_approval: "รอตรวจสอบ",
  completed: "เสร็จแล้ว",
  blocked: "ติดขัด",
  failed: "ล้มเหลว",
  cancelled: "ยกเลิกแล้ว",
  revision_requested: "ขอแก้ไข",
};

export const WORKFLOW_STEP_STATUS_DOT_CLASSES: Record<string, string> = {
  pending: "bg-owner-muted",
  running: "bg-owner-brand",
  waiting_approval: "bg-owner-warning",
  completed: "bg-owner-good",
  blocked: "bg-owner-warning",
  failed: "bg-owner-critical",
  cancelled: "bg-owner-muted",
  revision_requested: "bg-owner-warning",
};

export type OwnerActivityStats = {
  awaitingDecision: number;
  inProgress: number;
  doneThisMonth: number;
  rejected: number;
};

/**
 * Dashboard's 4-box status row. Kept mutually exclusive by status (unlike
 * the mockup's own demo data, where "รอคุณตัดสินใจ" and "กำลังดำเนินการ"
 * can double-count the same task) so the numbers add up cleanly for a real
 * Owner reading them.
 */
export function summarizeOwnerActivity(
  rows: OwnerActivityRow[],
): OwnerActivityStats {
  const now = new Date();

  return rows.reduce(
    (stats, row) => {
      if (
        row.statusKey === "awaitingApproval" ||
        row.statusKey === "workflowFailed"
      ) {
        stats.awaitingDecision += 1;
      } else if (row.statusKey === "rejected") {
        stats.rejected += 1;
      } else if (row.statusKey === "done") {
        const createdAt = new Date(row.createdAt);

        if (
          createdAt.getUTCFullYear() === now.getUTCFullYear() &&
          createdAt.getUTCMonth() === now.getUTCMonth()
        ) {
          stats.doneThisMonth += 1;
        }
      } else if (row.statusKey !== "cancelled") {
        // notStarted / inProgress / gateNua / gatePloy / gateMali -- all
        // read as "still moving, nothing for the Owner to decide yet" on
        // the dashboard's coarse 4-box summary. cancelled is deliberately
        // excluded from every box rather than miscounted into one.
        stats.inProgress += 1;
      }

      return stats;
    },
    {
      awaitingDecision: 0,
      inProgress: 0,
      doneThisMonth: 0,
      rejected: 0,
    } satisfies OwnerActivityStats,
  );
}

/**
 * Third-person activity-feed narration (dashboard's "กิจกรรมล่าสุด") --
 * describes what happened to a Task, attributing the responsible team by
 * name as description, never as if that team spoke directly (that
 * constraint is specifically about chat transcripts, see Task Detail).
 */
export function describeOwnerActivity(
  row: OwnerActivityRow,
): { icon: string; text: string } {
  // Round 6: this key (renamed workflowFailed, was needsOwnerReview) no
  // longer covers QA-escalation approvals (merged into awaitingApproval
  // below, same reasoning as task-status.ts's getUnifiedTaskStatus) -- this
  // branch now fires only for a crashed workflow pipeline, so the copy
  // describes that instead of the old "team went back and forth"
  // QA-escalation framing.
  if (row.statusKey === "workflowFailed") {
    return {
      icon: "⚠️",
      text: `งาน "${row.title}" เกิดปัญหาระหว่างดำเนินการ ต้องการให้คุณตรวจสอบ`,
    };
  }

  if (row.statusKey === "awaitingApproval") {
    return {
      icon: "⏳",
      text: `มีคำขออนุมัติใหม่รอคุณตรวจสอบ — ${row.title}`,
    };
  }

  if (row.statusKey === "rejected") {
    return {
      icon: "✕",
      text: `งาน "${row.title}" ถูกปฏิเสธ`,
    };
  }

  if (row.statusKey === "done") {
    return {
      icon: "✓",
      text: `ทำงาน "${row.title}" เสร็จแล้ว`,
    };
  }

  return {
    icon: "📝",
    text: `งานใหม่: ${row.title}`,
  };
}
