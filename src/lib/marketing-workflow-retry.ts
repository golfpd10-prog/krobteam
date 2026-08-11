import { db } from "@/lib/db";
import { resumeMarketingWorkflow } from "@/lib/marketing-workflow";

// Owner decision (2026-08-10): 3 automatic attempts before a failed
// Marketing Workflow stops being picked up by the sweep -- see this
// migration's comment (20260810_add_retry_count_to_marketing_workflows.sql)
// for why an unbounded retry loop is unsafe (a permanently-broken workflow
// would otherwise burn AI credits every sweep run forever). The Owner can
// still force a retry past this cap manually from /app/activity (see
// /api/tasks/[id]/marketing-workflow/retry/route.ts) -- this cap only
// governs the unattended cron sweep.
export const AUTO_RETRY_MAX_ATTEMPTS = 3;

// One cron run processes at most this many rows -- a sweep that picked up
// every failed workflow tenant-wide with no bound could run for a very
// long time (each resume can involve several AI calls) if many workflows
// failed around the same time (e.g. an upstream AI outage). Any rows left
// over are simply picked up by the next scheduled run.
const MAX_PER_SWEEP = 20;

type FailedWorkflowRow = { id: string };

export type RetryFailedWorkflowsSummary = {
  attempted: number;
  succeeded: number;
  stillFailed: number;
};

/**
 * Called only from /api/system/marketing/retry-failed-workflows (a
 * crontab-driven sweep, see check-token-expiry-cron.sh for the same
 * pattern) -- runs across every tenant at once, same as that route.
 * Sequential, not concurrent (Promise.allSettled): unlike the Owner's own
 * single/bulk-approve actions (which fire concurrently for fast UI
 * feedback), nothing is waiting on this synchronously, so there's no
 * reason to spike AI-provider concurrency across many tenants' workflows
 * at once.
 */
export async function retryFailedMarketingWorkflows(): Promise<RetryFailedWorkflowsSummary> {
  const result = await db.query<FailedWorkflowRow>(
    `
      SELECT id FROM marketing_workflows
      WHERE status = 'failed' AND retry_count < $1
      ORDER BY updated_at ASC
      LIMIT $2;
    `,
    [AUTO_RETRY_MAX_ATTEMPTS, MAX_PER_SWEEP],
  );

  let succeeded = 0;
  let stillFailed = 0;

  for (const row of result.rows) {
    const workflowId = Number(row.id);

    // Incremented before the attempt, not after -- if the process itself
    // crashes mid-resume (not just the workflow's own pipeline throwing),
    // the row must still count as an attempt on the next sweep rather than
    // being retried indefinitely by an unrelated failure mode.
    await db.query(
      `UPDATE marketing_workflows SET retry_count = retry_count + 1 WHERE id = $1;`,
      [workflowId],
    );

    try {
      await resumeMarketingWorkflow(workflowId);
      succeeded += 1;
    } catch (error) {
      stillFailed += 1;
      console.error(
        `Auto-retry of Marketing Workflow ${workflowId} failed:`,
        error,
      );
    }
  }

  return {
    attempted: result.rows.length,
    succeeded,
    stillFailed,
  };
}
