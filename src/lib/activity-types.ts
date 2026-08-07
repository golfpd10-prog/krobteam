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
        row.statusKey === "needsOwnerReview"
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
  if (row.statusKey === "needsOwnerReview") {
    return {
      icon: "⚠️",
      text: `งาน "${row.title}" ต้องให้คุณตรวจเอง หลังทีมตีกลับกันไปมาหลายรอบ`,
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
