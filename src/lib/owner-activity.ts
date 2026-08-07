import { db } from "@/lib/db";
import {
  personaForEmployeeKey,
  type OwnerPersonaKey,
} from "@/lib/owner-personas";
import type { TaskStatus } from "@/components/tasks/TaskStatusBadge";
import {
  getUnifiedTaskStatus,
} from "@/lib/task-status";
import type { OwnerActivityRow } from "@/lib/activity-types";

// Re-exported so existing server-side importers (page.tsx files) don't
// need to know these moved -- only Client Components
// (OwnerActivityTable.tsx) must import from @/lib/activity-types directly,
// same split as customer-types.ts/owner-customers.ts.
export {
  describeOwnerActivity,
  summarizeOwnerActivity,
  type OwnerActivityRow,
  type OwnerActivityStats,
  type OwnerActivityStatusKey,
} from "@/lib/activity-types";

type ActivityDatabaseRow = {
  id: string;
  title: string;
  task_status: TaskStatus;
  created_at: string;
  workflow_status: string | null;
  latest_employee_key: string | null;
  latest_step_status: string | null;
  pending_approval_id: string | null;
  pending_approval_type: string | null;
};

/**
 * One combined row per Task for the Owner's merged "กิจกรรมทั้งหมด" surface
 * (formerly separate Tasks + Marketing + Approvals pages/lists). `team` is
 * derived from the most recently updated Workflow step that has actually
 * started (not still 'pending') -- a Task with no such step yet (just
 * created, still routing) falls back to "mali".
 */
export async function getOwnerActivity(
  tenantId: number,
): Promise<OwnerActivityRow[]> {
  const result = await db.query<ActivityDatabaseRow>(
    `
      SELECT
        tasks.id,
        tasks.title,
        tasks.status AS task_status,
        tasks.created_at,
        latest_workflow.status AS workflow_status,
        latest_step.employee_key AS latest_employee_key,
        latest_step.status AS latest_step_status,
        pending_approval.id AS pending_approval_id,
        pending_approval.approval_type AS pending_approval_type
      FROM tasks
      LEFT JOIN LATERAL (
        SELECT id, status
        FROM marketing_workflows mw
        WHERE mw.task_id = tasks.id
        ORDER BY mw.created_at DESC
        LIMIT 1
      ) latest_workflow ON true
      LEFT JOIN LATERAL (
        SELECT employee_key, status
        FROM marketing_workflow_steps mws
        WHERE mws.workflow_id = latest_workflow.id
          AND mws.status <> 'pending'
        ORDER BY mws.updated_at DESC
        LIMIT 1
      ) latest_step ON true
      LEFT JOIN LATERAL (
        SELECT id, approval_type
        FROM workflow_approvals wa
        WHERE wa.task_id = tasks.id
          AND wa.status = 'pending'
        ORDER BY wa.requested_at DESC
        LIMIT 1
      ) pending_approval ON true
      WHERE tasks.tenant_id = $1
      ORDER BY tasks.created_at DESC;
    `,
    [tenantId],
  );

  return result.rows.map((row) => {
    const { key: statusKey, label: statusLabel } =
      getUnifiedTaskStatus({
        taskStatus: row.task_status,
        workflowStatus: row.workflow_status,
        latestStepEmployeeKey: row.latest_employee_key,
        latestStepStatus: row.latest_step_status,
        pendingApprovalType: row.pending_approval_type,
      });

    const team: OwnerPersonaKey = row.latest_employee_key
      ? (personaForEmployeeKey(row.latest_employee_key) ?? "mali")
      : "mali";

    return {
      taskId: Number(row.id),
      title: row.title,
      team,
      statusKey,
      statusLabel,
      createdAt: row.created_at,
      pending: row.pending_approval_id !== null,
      approvalId: row.pending_approval_id
        ? Number(row.pending_approval_id)
        : null,
    };
  });
}
