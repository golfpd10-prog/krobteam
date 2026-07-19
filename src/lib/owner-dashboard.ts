import { db } from "@/lib/db";
import {
  personaForEmployeeKey,
  type OwnerPersonaKey,
} from "@/lib/owner-personas";

const MARKETING_MANAGER_EMPLOYEE_KEY = "marketing_manager";

export type OwnerEmployeeStatuses = Record<
  OwnerPersonaKey,
  boolean
>;

/**
 * Real busy/idle per persona, derived from marketing_workflow_steps.status
 * = 'running' for this tenant right now -- never hardcoded. "mali" is busy
 * when the routing/analysis step (marketing_manager) is running, since she
 * has no dedicated step of her own. "ploy" has no backing workflow step at
 * all (see owner-personas.ts) so she's excluded from the query entirely and
 * always reported idle here -- the caller still owns rendering her as a
 * generic, non-data-driven card.
 */
export async function getOwnerEmployeeStatuses(
  tenantId: number,
): Promise<OwnerEmployeeStatuses> {
  const result = await db.query<{ employee_key: string }>(
    `
      SELECT DISTINCT mws.employee_key
      FROM marketing_workflow_steps mws
      JOIN marketing_workflows mw ON mw.id = mws.workflow_id
      WHERE mw.tenant_id = $1
        AND mws.status = 'running';
    `,
    [tenantId],
  );

  const statuses: OwnerEmployeeStatuses = {
    mali: false,
    kw: false,
    nua: false,
    ploy: false,
  };

  for (const row of result.rows) {
    if (row.employee_key === MARKETING_MANAGER_EMPLOYEE_KEY) {
      statuses.mali = true;
      continue;
    }

    const persona = personaForEmployeeKey(row.employee_key);

    if (persona) {
      statuses[persona] = true;
    }
  }

  return statuses;
}

export type OwnerMonthlyReport = {
  imagesCount: number;
  videosCount: number;
};

/**
 * Only the two fields with a real underlying data source (completed
 * image_creator/video_creator steps this calendar month, tenant-scoped).
 * New/returning customers and estimated sales have no real source yet (no
 * sales/channel system connected) -- the dashboard renders those as "ยังไม่
 * มีข้อมูล" rather than inventing numbers here.
 */
export async function getOwnerMonthlyReport(
  tenantId: number,
): Promise<OwnerMonthlyReport> {
  const result = await db.query<{
    employee_key: string;
    completed_count: string;
  }>(
    `
      SELECT mws.employee_key, COUNT(*)::int AS completed_count
      FROM marketing_workflow_steps mws
      JOIN marketing_workflows mw ON mw.id = mws.workflow_id
      WHERE mw.tenant_id = $1
        AND mws.status = 'completed'
        AND mws.employee_key IN ('image_creator', 'video_creator')
        AND date_trunc('month', mws.completed_at) = date_trunc('month', NOW())
      GROUP BY mws.employee_key;
    `,
    [tenantId],
  );

  let imagesCount = 0;
  let videosCount = 0;

  for (const row of result.rows) {
    const count = Number(row.completed_count);

    if (row.employee_key === "image_creator") {
      imagesCount = count;
    } else if (row.employee_key === "video_creator") {
      videosCount = count;
    }
  }

  return { imagesCount, videosCount };
}
