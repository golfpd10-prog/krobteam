import {
  REVIEW_ESCALATION_EMPLOYEE_KEYS,
  type ReviewEscalationEmployeeKey,
} from "@/lib/employee-registry";

// Shared constants between the workflow engine (marketing-workflow.ts,
// which actually runs the ด่าน 1-2-3 QA gates) and presentation-only code
// (task-status.ts, owner-activity.ts) that needs to recognize gate state
// without importing the whole engine module graph.

/**
 * A gate (nua_review/ploy_review/mali_review) may bounce a revision back
 * to the creative team up to this many times before the workflow stops
 * looping and escalates to the Owner instead -- see QA_ESCALATION_APPROVAL_TYPE.
 */
export const MAX_GATE_ATTEMPTS = 3;

/**
 * approval_type used when a gate hits MAX_GATE_ATTEMPTS and the workflow
 * engine creates a workflow_approvals row asking the Owner to look at it
 * directly, instead of looping the same gate again. Reuses the existing
 * human-approval infrastructure (ApprovalCard/ApprovalActions/reject route)
 * rather than inventing a separate "stuck" UI path -- approving here means
 * "let it through anyway", rejecting means "stop the workflow", same as any
 * other approval.
 */
export const QA_ESCALATION_APPROVAL_TYPE = "qa_escalation";

export const GATE_REVIEW_LABELS: Record<
  ReviewEscalationEmployeeKey,
  string
> = {
  nua_review: "เหนือกำลังตรวจ",
  ploy_review: "พลอยกำลังตรวจสอบ",
  mali_review: "มะลิกำลังตรวจความครบถ้วน",
  mali_content_review: "มะลิกำลังตรวจความครบถ้วน",
};

export function isQaGateEmployeeKey(
  value: string | null,
): value is ReviewEscalationEmployeeKey {
  return (
    value !== null &&
    (REVIEW_ESCALATION_EMPLOYEE_KEYS as readonly string[]).includes(
      value,
    )
  );
}
