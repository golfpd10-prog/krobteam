import { db } from "@/lib/db";
import {
  personaForEmployeeKey,
  type OwnerPersonaKey,
} from "@/lib/owner-personas";
import type { TaskStatus } from "@/components/tasks/TaskStatusBadge";

export type OwnerActivityStatusKey =
  | "good"
  | "warning"
  | "warningOpen"
  | "critical";

export type OwnerActivityRow = {
  taskId: number;
  title: string;
  team: OwnerPersonaKey;
  statusKey: OwnerActivityStatusKey;
  statusLabel: string;
  createdAt: string;
  pending: boolean;
};

type ActivityDatabaseRow = {
  id: string;
  title: string;
  task_status: TaskStatus;
  created_at: string;
  workflow_status: string | null;
  latest_employee_key: string | null;
  pending_approval_id: string | null;
};

const STATUS_LABELS: Record<OwnerActivityStatusKey, string> = {
  good: "เสร็จแล้ว",
  warning: "รอตรวจสอบ",
  warningOpen: "รอเริ่ม",
  critical: "ถูกปฏิเสธ",
};

function deriveStatus(row: ActivityDatabaseRow): {
  key: OwnerActivityStatusKey;
  label: string;
} {
  if (row.workflow_status === "rejected") {
    return { key: "critical", label: STATUS_LABELS.critical };
  }

  if (row.task_status === "done") {
    return { key: "good", label: STATUS_LABELS.good };
  }

  if (row.pending_approval_id !== null) {
    return { key: "warning", label: STATUS_LABELS.warning };
  }

  return { key: "warningOpen", label: STATUS_LABELS.warningOpen };
}

/**
 * One combined row per Task for the Owner's merged "กิจกรรมทั้งหมด" surface
 * (formerly separate Tasks + Marketing + Approvals pages/lists). `team` is
 * derived from the most recently updated Workflow step that has actually
 * started (not still 'pending') -- a Task with no such step yet (just
 * created, still routing) falls back to "mali", matching the mockup's
 * "รอเริ่ม" example.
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
        pending_approval.id AS pending_approval_id
      FROM tasks
      LEFT JOIN LATERAL (
        SELECT id, status
        FROM marketing_workflows mw
        WHERE mw.task_id = tasks.id
        ORDER BY mw.created_at DESC
        LIMIT 1
      ) latest_workflow ON true
      LEFT JOIN LATERAL (
        SELECT employee_key
        FROM marketing_workflow_steps mws
        WHERE mws.workflow_id = latest_workflow.id
          AND mws.status <> 'pending'
        ORDER BY mws.updated_at DESC
        LIMIT 1
      ) latest_step ON true
      LEFT JOIN LATERAL (
        SELECT id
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
      deriveStatus(row);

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
    };
  });
}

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
      if (row.statusKey === "warning") {
        stats.awaitingDecision += 1;
      } else if (row.statusKey === "warningOpen") {
        stats.inProgress += 1;
      } else if (row.statusKey === "critical") {
        stats.rejected += 1;
      } else if (row.statusKey === "good") {
        const createdAt = new Date(row.createdAt);

        if (
          createdAt.getUTCFullYear() === now.getUTCFullYear() &&
          createdAt.getUTCMonth() === now.getUTCMonth()
        ) {
          stats.doneThisMonth += 1;
        }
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
  if (row.statusKey === "warning") {
    return {
      icon: "⏳",
      text: `มีคำขออนุมัติใหม่รอคุณตรวจสอบ — ${row.title}`,
    };
  }

  if (row.statusKey === "critical") {
    return {
      icon: "✕",
      text: `งาน "${row.title}" ถูกปฏิเสธ`,
    };
  }

  if (row.statusKey === "good") {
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
