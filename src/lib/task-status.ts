import type { TaskStatus } from "@/components/tasks/TaskStatusBadge";
import { GATE_REVIEW_LABELS, isQaGateEmployeeKey } from "@/lib/qa-pipeline";

/**
 * Single source of truth for "what should the Owner read this task's
 * status as" -- both /app/activity (via owner-activity.ts) and
 * /app/tasks/[id] must call getUnifiedTaskStatus() and render its label
 * verbatim. Before this module existed the two pages each derived their
 * own label from different raw fields (tasks.status vs a bespoke
 * pending-approval check) and could disagree on the same task (e.g. the
 * list said "รอตรวจสอบ" while the detail page said "รออนุมัติ" for the
 * exact same pending approval). Never hand-write a Thai status string
 * outside this file for an Owner-facing surface.
 */
export type UnifiedTaskStatusKey =
  | "notStarted"
  | "inProgress"
  | "gateNua"
  | "gatePloy"
  | "gateMali"
  | "workflowFailed"
  | "awaitingApproval"
  | "done"
  | "rejected"
  | "cancelled";

export type UnifiedTaskStatus = {
  key: UnifiedTaskStatusKey;
  label: string;
};

export type UnifiedTaskStatusInput = {
  taskStatus: TaskStatus;
  // marketing_workflows.status of the most recent workflow for this task,
  // or null if no workflow has been started yet.
  workflowStatus: string | null;
  // employee_key of the step most recently touched (status <> 'pending'),
  // used only to detect an in-flight QA gate -- irrelevant once the task
  // is done/rejected/cancelled.
  latestStepEmployeeKey: string | null;
  latestStepStatus: string | null;
  // approval_type of the single pending workflow_approvals row for this
  // task, if any.
  pendingApprovalType: string | null;
};

const STATIC_LABELS: Record<
  Exclude<
    UnifiedTaskStatusKey,
    "gateNua" | "gatePloy" | "gateMali"
  >,
  string
> = {
  notStarted: "ยังไม่เริ่ม",
  inProgress: "กำลังดำเนินการ",
  workflowFailed: "เวิร์กโฟลว์ล้มเหลว",
  awaitingApproval: "รออนุมัติ",
  done: "เสร็จแล้ว",
  rejected: "ถูกปฏิเสธ",
  cancelled: "ยกเลิกแล้ว",
};

export function getUnifiedTaskStatus(
  input: UnifiedTaskStatusInput,
): UnifiedTaskStatus {
  if (input.workflowStatus === "rejected") {
    return { key: "rejected", label: STATIC_LABELS.rejected };
  }

  if (input.taskStatus === "cancelled") {
    return { key: "cancelled", label: STATIC_LABELS.cancelled };
  }

  if (input.taskStatus === "done") {
    return { key: "done", label: STATIC_LABELS.done };
  }

  // Round 6 (Owner confirmed, 2026-08-08): a QA-escalation approval is a
  // real pending workflow_approvals row, same actionable shape as any other
  // approval -- it used to get its own "ต้องให้คุณตรวจเองค่ะ" label/status,
  // but the Owner's own framing is that this still just means "needs your
  // sign-off," same bucket as everything else already in "รออนุมัติ." Folded
  // in here. Deliberately NOT applied to the workflowStatus === "failed"
  // branch below (crashed pipeline, no pending approval row at all -- see
  // that branch's own comment for why conflating the two would be
  // misleading: the Task Detail page's approve/reject UI only renders when
  // a real pendingApproval exists). That branch was renamed workflowFailed
  // (Owner confirmed, 2026-08-09) once it no longer meant anything but a
  // crashed pipeline -- the old needsOwnerReview name/label were a leftover
  // from when this key covered both cases.
  if (input.pendingApprovalType !== null) {
    return {
      key: "awaitingApproval",
      label: STATIC_LABELS.awaitingApproval,
    };
  }

  if (
    input.latestStepStatus === "running" &&
    isQaGateEmployeeKey(input.latestStepEmployeeKey)
  ) {
    const gateKey = input.latestStepEmployeeKey;

    return {
      key:
        gateKey === "nua_review"
          ? "gateNua"
          : gateKey === "ploy_review"
            ? "gatePloy"
            : "gateMali",
      label: GATE_REVIEW_LABELS[gateKey],
    };
  }

  // A Workflow's pipeline crashed after the Owner had already approved it
  // (e.g. an AI call threw mid-resume) -- this must read as "needs your
  // attention", never fall through to notStarted below. The Workflow row
  // and all its content_items are untouched; only the status label was
  // ever wrong. See AGENTS.md bug report: this exact gap made
  // already-approved content look like it had vanished.
  if (input.workflowStatus === "failed") {
    return {
      key: "workflowFailed",
      label: STATIC_LABELS.workflowFailed,
    };
  }

  if (input.taskStatus === "in_progress") {
    return { key: "inProgress", label: STATIC_LABELS.inProgress };
  }

  // notStarted must mean "no Workflow has ever been created for this
  // task" -- any other in-between state (e.g. a Workflow quietly
  // finishing its post-approval pipeline in the background, with no
  // pending approval and no gate currently flagged as running) reads as
  // still in progress, not as if the task reset to zero.
  if (input.workflowStatus !== null) {
    return { key: "inProgress", label: STATIC_LABELS.inProgress };
  }

  return { key: "notStarted", label: STATIC_LABELS.notStarted };
}

// Shared Tailwind classes so every Owner-facing status pill (activity
// table, task detail badge, dashboard) looks the same for the same key.
export const UNIFIED_STATUS_DOT_CLASSES: Record<
  UnifiedTaskStatusKey,
  string
> = {
  notStarted: "bg-owner-muted",
  inProgress: "bg-owner-warning",
  gateNua: "bg-owner-warning",
  gatePloy: "bg-owner-warning",
  gateMali: "bg-owner-warning",
  workflowFailed: "bg-owner-critical",
  awaitingApproval: "bg-owner-warning",
  done: "bg-owner-good",
  rejected: "bg-owner-critical",
  cancelled: "bg-owner-muted",
};

export const UNIFIED_STATUS_BADGE_CLASSES: Record<
  UnifiedTaskStatusKey,
  string
> = {
  notStarted: "bg-owner-plane text-owner-muted",
  inProgress: "bg-owner-warning-bg text-[#8a6100]",
  gateNua: "bg-owner-warning-bg text-[#8a6100]",
  gatePloy: "bg-owner-warning-bg text-[#8a6100]",
  gateMali: "bg-owner-warning-bg text-[#8a6100]",
  workflowFailed: "bg-owner-critical-bg text-[#a02020]",
  awaitingApproval: "bg-owner-warning-bg text-[#8a6100]",
  done: "bg-owner-good-bg text-[#0a7a0a]",
  rejected: "bg-owner-critical-bg text-[#a02020]",
  cancelled: "bg-owner-plane text-owner-muted",
};
