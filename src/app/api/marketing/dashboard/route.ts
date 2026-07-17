import { NextResponse } from "next/server";

import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

type StatsRow = {
  total: number;
  queue: number;
  running: number;
  waiting_approval: number;
  completed: number;
  failed: number;
  rejected: number;
  avg_processing_seconds: string | null;
};

type WorkflowRow = {
  id: string;
  task_id: string;
  task_title: string;
  tenant_name: string;
  status: string;
  current_step: number;
  total_steps: number;
  current_step_title: string | null;
  started_at: string | null;
  completed_at: string | null;
  processing_time_seconds: string | null;
  pending_approval_id: string | null;
};

async function getStats(): Promise<StatsRow> {
  const result = await db.query<StatsRow>(`
    SELECT
      COUNT(*)::int AS total,
      COUNT(*) FILTER (
        WHERE status = 'pending'
      )::int AS queue,
      COUNT(*) FILTER (
        WHERE status = 'running'
      )::int AS running,
      COUNT(*) FILTER (
        WHERE status = 'waiting_approval'
      )::int AS waiting_approval,
      COUNT(*) FILTER (
        WHERE status IN (
          'completed',
          'completed_with_errors'
        )
      )::int AS completed,
      COUNT(*) FILTER (
        WHERE status = 'failed'
      )::int AS failed,
      COUNT(*) FILTER (
        WHERE status = 'rejected'
      )::int AS rejected,
      AVG(
        EXTRACT(
          EPOCH FROM (completed_at - started_at)
        )
      ) FILTER (
        WHERE started_at IS NOT NULL
          AND completed_at IS NOT NULL
      ) AS avg_processing_seconds
    FROM marketing_workflows;
  `);

  return result.rows[0];
}

async function getWorkflows(): Promise<WorkflowRow[]> {
  const result = await db.query<WorkflowRow>(`
    SELECT
      marketing_workflows.id,
      marketing_workflows.task_id,
      tasks.title AS task_title,
      tenants.tenant_name,
      marketing_workflows.status,
      marketing_workflows.current_step,
      marketing_workflows.total_steps,
      marketing_workflow_steps.step_title AS current_step_title,
      marketing_workflows.started_at,
      marketing_workflows.completed_at,
      CASE
        WHEN marketing_workflows.started_at IS NOT NULL
          AND marketing_workflows.completed_at IS NOT NULL
        THEN EXTRACT(
          EPOCH FROM (
            marketing_workflows.completed_at
            - marketing_workflows.started_at
          )
        )
        ELSE NULL
      END AS processing_time_seconds,
      workflow_approvals.id AS pending_approval_id
    FROM marketing_workflows
    JOIN tasks
      ON tasks.id = marketing_workflows.task_id
    JOIN tenants
      ON tenants.id = marketing_workflows.tenant_id
    LEFT JOIN marketing_workflow_steps
      ON marketing_workflow_steps.workflow_id = marketing_workflows.id
      AND marketing_workflow_steps.step_order = marketing_workflows.current_step
    LEFT JOIN workflow_approvals
      ON workflow_approvals.workflow_type = 'marketing_workflow'
      AND workflow_approvals.workflow_id = marketing_workflows.id
      AND workflow_approvals.status = 'pending'
    ORDER BY marketing_workflows.created_at DESC
    LIMIT 200;
  `);

  return result.rows;
}

export async function GET() {
  try {
    const [stats, workflows] = await Promise.all([
      getStats(),
      getWorkflows(),
    ]);

    return NextResponse.json({
      cards: {
        totalWorkflows: stats.total,
        queue: stats.queue,
        running: stats.running,
        waitingApproval: stats.waiting_approval,
        completed: stats.completed,
        failed: stats.failed,
        rejected: stats.rejected,
        avgProcessingTimeSeconds:
          stats.avg_processing_seconds === null
            ? null
            : Number(stats.avg_processing_seconds),
      },
      workflows: workflows.map((row) => ({
        id: Number(row.id),
        taskId: Number(row.task_id),
        taskTitle: row.task_title,
        tenantName: row.tenant_name,
        status: row.status,
        currentStep: row.current_step,
        totalSteps: row.total_steps,
        currentStepTitle: row.current_step_title,
        startedAt: row.started_at,
        completedAt: row.completed_at,
        processingTimeSeconds:
          row.processing_time_seconds === null
            ? null
            : Number(row.processing_time_seconds),
        pendingApprovalId:
          row.pending_approval_id === null
            ? null
            : Number(row.pending_approval_id),
      })),
    });
  } catch (error) {
    console.error("Marketing Dashboard API error:", error);

    return NextResponse.json(
      {
        error: "Database Error",
      },
      {
        status: 500,
      },
    );
  }
}
