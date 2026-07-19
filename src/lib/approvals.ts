import type { PoolClient } from "pg";

import { db } from "@/lib/db";

export const APPROVAL_STATUS_VALUES = [
  "pending",
  "approved",
  "rejected",
  "cancelled",
  "expired",
] as const;

export type ApprovalStatus = (typeof APPROVAL_STATUS_VALUES)[number];

export type WorkflowApproval = {
  id: number;
  tenantId: number;
  taskId: number;
  departmentKey: string;
  workflowType: string;
  workflowId: number;
  workflowStepId: number | null;
  approvalType: string;
  title: string;
  description: string | null;
  status: ApprovalStatus;
  requestedByType: string;
  requestedByKey: string | null;
  requestedByName: string | null;
  decisionBy: string | null;
  decisionNote: string | null;
  requestPayload: unknown | null;
  decisionPayload: unknown | null;
  requestedAt: string;
  decidedAt: string | null;
  createdAt: string;
  updatedAt: string;
  taskTitle: string | null;
  tenantName: string | null;
};

export type CreateApprovalRequestInput = {
  tenantId: number;
  taskId: number;
  departmentKey: string;
  workflowType: string;
  workflowId: number;
  workflowStepId?: number | null;
  approvalType: string;
  title: string;
  description?: string | null;
  requestedByType: string;
  requestedByKey?: string | null;
  requestedByName?: string | null;
  requestPayload?: unknown;
};

export type GetPendingApprovalsFilter = {
  tenantId?: number;
  departmentKey?: string;
  taskId?: number;
  limit?: number;
};

export type ListApprovalsFilter = {
  tenantId?: number;
  departmentKey?: string;
  taskId?: number;
  status?: ApprovalStatus;
  limit?: number;
};

export type ApproveApprovalRequestInput = {
  approvalId: number;
  tenantId: number;
  decisionBy: string;
  decisionNote?: string | null;
  decisionPayload?: unknown;
};

export type RejectApprovalRequestInput = {
  approvalId: number;
  tenantId: number;
  decisionBy: string;
  decisionNote: string;
  decisionPayload?: unknown;
};

export type CancelApprovalRequestInput = {
  approvalId: number;
  tenantId: number;
  decisionBy: string;
  decisionNote?: string | null;
};

export type CheckWorkflowApprovalStatusInput = {
  workflowType: string;
  workflowId: number;
  workflowStepId?: number | null;
};

/**
 * Strips the internal fields an Owner-facing surface must never expose --
 * not just from the rendered UI, but from the object itself, since a React
 * Server Component prop (or an API JSON response) still ships these values
 * to the browser even when nothing on screen renders them. Hiding a toggle
 * is not the same as not sending the data; this is the actual redaction.
 */
export function redactApprovalForOwner(
  approval: WorkflowApproval,
): WorkflowApproval {
  return {
    ...approval,
    workflowType: "",
    approvalType: "",
    requestPayload: null,
    decisionPayload: null,
    // "Marketing Workflow Engine" / "marketing_workflow_engine" -- internal
    // system attribution, not a person. Missed in the first redaction pass;
    // found via a real end-to-end pending approval, not a synthetic one.
    requestedByType: "",
    requestedByKey: null,
    requestedByName: null,
  };
}

/**
 * Thrown for conditions the caller (an API route) needs to map to a
 * specific HTTP status code -- not-found, cross-tenant access, or an
 * invalid status transition (double approve/reject).
 */
export class ApprovalError extends Error {
  code: "NOT_FOUND" | "FORBIDDEN" | "INVALID_TRANSITION";

  constructor(
    code: "NOT_FOUND" | "FORBIDDEN" | "INVALID_TRANSITION",
    message: string,
  ) {
    super(message);
    this.name = "ApprovalError";
    this.code = code;
  }
}

type ApprovalRow = {
  id: string;
  tenant_id: string;
  task_id: string;
  department_key: string;
  workflow_type: string;
  workflow_id: string;
  workflow_step_id: string | null;
  approval_type: string;
  title: string;
  description: string | null;
  status: ApprovalStatus;
  requested_by_type: string;
  requested_by_key: string | null;
  requested_by_name: string | null;
  decision_by: string | null;
  decision_note: string | null;
  request_payload: unknown | null;
  decision_payload: unknown | null;
  requested_at: string;
  decided_at: string | null;
  created_at: string;
  updated_at: string;
  task_title?: string;
  tenant_name?: string;
};

const APPROVAL_COLUMNS = `
  workflow_approvals.id,
  workflow_approvals.tenant_id,
  workflow_approvals.task_id,
  workflow_approvals.department_key,
  workflow_approvals.workflow_type,
  workflow_approvals.workflow_id,
  workflow_approvals.workflow_step_id,
  workflow_approvals.approval_type,
  workflow_approvals.title,
  workflow_approvals.description,
  workflow_approvals.status,
  workflow_approvals.requested_by_type,
  workflow_approvals.requested_by_key,
  workflow_approvals.requested_by_name,
  workflow_approvals.decision_by,
  workflow_approvals.decision_note,
  workflow_approvals.request_payload,
  workflow_approvals.decision_payload,
  workflow_approvals.requested_at,
  workflow_approvals.decided_at,
  workflow_approvals.created_at,
  workflow_approvals.updated_at
`;

const JOINED_APPROVAL_COLUMNS = `
  ${APPROVAL_COLUMNS},
  tasks.title AS task_title,
  tenants.tenant_name AS tenant_name
`;

const JOINED_APPROVAL_FROM = `
  FROM workflow_approvals
  JOIN tasks ON tasks.id = workflow_approvals.task_id
  JOIN tenants ON tenants.id = workflow_approvals.tenant_id
`;

function mapApprovalRow(row: ApprovalRow): WorkflowApproval {
  return {
    id: Number(row.id),
    tenantId: Number(row.tenant_id),
    taskId: Number(row.task_id),
    departmentKey: row.department_key,
    workflowType: row.workflow_type,
    workflowId: Number(row.workflow_id),
    workflowStepId:
      row.workflow_step_id === null
        ? null
        : Number(row.workflow_step_id),
    approvalType: row.approval_type,
    title: row.title,
    description: row.description,
    status: row.status,
    requestedByType: row.requested_by_type,
    requestedByKey: row.requested_by_key,
    requestedByName: row.requested_by_name,
    decisionBy: row.decision_by,
    decisionNote: row.decision_note,
    requestPayload: row.request_payload,
    decisionPayload: row.decision_payload,
    requestedAt: row.requested_at,
    decidedAt: row.decided_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    taskTitle: row.task_title ?? null,
    tenantName: row.tenant_name ?? null,
  };
}

/**
 * Creates a new approval request, or returns the existing pending one for
 * the same Workflow gate (same workflowType + workflowId + workflowStepId)
 * if one is already open. This makes the call idempotent under retries so
 * a Workflow engine can call it freely each time it reaches a gate without
 * ever creating duplicate approvals or re-triggering AI work.
 */
export async function createApprovalRequest(
  input: CreateApprovalRequestInput,
): Promise<WorkflowApproval> {
  const client = await db.connect();

  try {
    await client.query("BEGIN");

    const existing = await client.query<ApprovalRow>(
      `
        SELECT ${APPROVAL_COLUMNS}
        FROM workflow_approvals
        WHERE workflow_type = $1
          AND workflow_id = $2
          AND workflow_step_id IS NOT DISTINCT FROM $3
          AND status = 'pending'
        ORDER BY requested_at DESC
        LIMIT 1
        FOR UPDATE;
      `,
      [
        input.workflowType,
        input.workflowId,
        input.workflowStepId ?? null,
      ],
    );

    if (existing.rows[0]) {
      await client.query("COMMIT");
      return mapApprovalRow(existing.rows[0]);
    }

    const inserted = await client.query<ApprovalRow>(
      `
        INSERT INTO workflow_approvals (
          tenant_id,
          task_id,
          department_key,
          workflow_type,
          workflow_id,
          workflow_step_id,
          approval_type,
          title,
          description,
          status,
          requested_by_type,
          requested_by_key,
          requested_by_name,
          request_payload
        )
        VALUES (
          $1, $2, $3, $4, $5, $6, $7, $8, $9,
          'pending',
          $10, $11, $12, $13::jsonb
        )
        RETURNING ${APPROVAL_COLUMNS};
      `,
      [
        input.tenantId,
        input.taskId,
        input.departmentKey,
        input.workflowType,
        input.workflowId,
        input.workflowStepId ?? null,
        input.approvalType,
        input.title,
        input.description ?? null,
        input.requestedByType,
        input.requestedByKey ?? null,
        input.requestedByName ?? null,
        JSON.stringify(input.requestPayload ?? null),
      ],
    );

    await client.query("COMMIT");

    const approval = inserted.rows[0];

    if (!approval) {
      throw new Error("Failed to create approval request");
    }

    return mapApprovalRow(approval);
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export async function getApprovalById(
  approvalId: number,
  options?: { tenantId?: number },
): Promise<WorkflowApproval | null> {
  const result = await db.query<ApprovalRow>(
    `
      SELECT ${JOINED_APPROVAL_COLUMNS}
      ${JOINED_APPROVAL_FROM}
      WHERE workflow_approvals.id = $1
      LIMIT 1;
    `,
    [approvalId],
  );

  const row = result.rows[0];

  if (!row) {
    return null;
  }

  if (
    options?.tenantId !== undefined &&
    Number(row.tenant_id) !== options.tenantId
  ) {
    throw new ApprovalError(
      "FORBIDDEN",
      "Approval does not belong to the given tenant",
    );
  }

  return mapApprovalRow(row);
}

export async function getPendingApprovals(
  filter: GetPendingApprovalsFilter = {},
): Promise<WorkflowApproval[]> {
  return listApprovals({
    ...filter,
    status: "pending",
  });
}

export async function listApprovals(
  filter: ListApprovalsFilter = {},
): Promise<WorkflowApproval[]> {
  const conditions: string[] = [];
  const values: unknown[] = [];

  if (filter.tenantId !== undefined) {
    values.push(filter.tenantId);
    conditions.push(
      `workflow_approvals.tenant_id = $${values.length}`,
    );
  }

  if (filter.departmentKey !== undefined) {
    values.push(filter.departmentKey);
    conditions.push(
      `workflow_approvals.department_key = $${values.length}`,
    );
  }

  if (filter.taskId !== undefined) {
    values.push(filter.taskId);
    conditions.push(
      `workflow_approvals.task_id = $${values.length}`,
    );
  }

  if (filter.status !== undefined) {
    values.push(filter.status);
    conditions.push(
      `workflow_approvals.status = $${values.length}`,
    );
  }

  const whereClause = conditions.length
    ? `WHERE ${conditions.join(" AND ")}`
    : "";

  const limit = Math.min(
    Math.max(filter.limit ?? 200, 1),
    500,
  );

  values.push(limit);

  const result = await db.query<ApprovalRow>(
    `
      SELECT ${JOINED_APPROVAL_COLUMNS}
      ${JOINED_APPROVAL_FROM}
      ${whereClause}
      ORDER BY workflow_approvals.requested_at DESC
      LIMIT $${values.length};
    `,
    values,
  );

  return result.rows.map(mapApprovalRow);
}

async function transitionApproval(
  client: PoolClient,
  input: {
    approvalId: number;
    tenantId: number;
    nextStatus: Extract<
      ApprovalStatus,
      "approved" | "rejected" | "cancelled"
    >;
    decisionBy: string;
    decisionNote: string | null;
    decisionPayload: unknown;
  },
): Promise<WorkflowApproval> {
  const existing = await client.query<ApprovalRow>(
    `
      SELECT ${APPROVAL_COLUMNS}
      FROM workflow_approvals
      WHERE id = $1
      LIMIT 1
      FOR UPDATE;
    `,
    [input.approvalId],
  );

  const row = existing.rows[0];

  if (!row) {
    throw new ApprovalError(
      "NOT_FOUND",
      "Approval not found",
    );
  }

  if (Number(row.tenant_id) !== input.tenantId) {
    throw new ApprovalError(
      "FORBIDDEN",
      "Approval does not belong to the given tenant",
    );
  }

  if (row.status !== "pending") {
    throw new ApprovalError(
      "INVALID_TRANSITION",
      `Approval is already ${row.status} and cannot be transitioned to ${input.nextStatus}`,
    );
  }

  const updated = await client.query<ApprovalRow>(
    `
      UPDATE workflow_approvals
      SET
        status = $2,
        decision_by = $3,
        decision_note = $4,
        decision_payload = $5::jsonb,
        decided_at = NOW(),
        updated_at = NOW()
      WHERE id = $1
      RETURNING ${APPROVAL_COLUMNS};
    `,
    [
      input.approvalId,
      input.nextStatus,
      input.decisionBy,
      input.decisionNote,
      JSON.stringify(input.decisionPayload ?? null),
    ],
  );

  const updatedRow = updated.rows[0];

  if (!updatedRow) {
    throw new Error("Failed to update approval");
  }

  return mapApprovalRow(updatedRow);
}

export async function approveApprovalRequest(
  input: ApproveApprovalRequestInput,
): Promise<WorkflowApproval> {
  const client = await db.connect();

  try {
    await client.query("BEGIN");

    const approval = await transitionApproval(client, {
      approvalId: input.approvalId,
      tenantId: input.tenantId,
      nextStatus: "approved",
      decisionBy: input.decisionBy,
      decisionNote: input.decisionNote ?? null,
      decisionPayload: input.decisionPayload,
    });

    await client.query("COMMIT");
    return approval;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export async function rejectApprovalRequest(
  input: RejectApprovalRequestInput,
): Promise<WorkflowApproval> {
  const client = await db.connect();

  try {
    await client.query("BEGIN");

    const approval = await transitionApproval(client, {
      approvalId: input.approvalId,
      tenantId: input.tenantId,
      nextStatus: "rejected",
      decisionBy: input.decisionBy,
      decisionNote: input.decisionNote,
      decisionPayload: input.decisionPayload,
    });

    await client.query("COMMIT");
    return approval;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export async function cancelApprovalRequest(
  input: CancelApprovalRequestInput,
): Promise<WorkflowApproval> {
  const client = await db.connect();

  try {
    await client.query("BEGIN");

    const approval = await transitionApproval(client, {
      approvalId: input.approvalId,
      tenantId: input.tenantId,
      nextStatus: "cancelled",
      decisionBy: input.decisionBy,
      decisionNote: input.decisionNote ?? null,
      decisionPayload: undefined,
    });

    await client.query("COMMIT");
    return approval;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Returns the most recent approval for a Workflow gate, so a Workflow
 * engine can decide whether to pause, resume, or stop -- without knowing
 * anything about the shared approvals schema beyond this one call.
 */
export async function checkWorkflowApprovalStatus(
  input: CheckWorkflowApprovalStatusInput,
): Promise<WorkflowApproval | null> {
  const conditions = [
    "workflow_type = $1",
    "workflow_id = $2",
  ];
  const values: unknown[] = [
    input.workflowType,
    input.workflowId,
  ];

  if (input.workflowStepId !== undefined) {
    values.push(input.workflowStepId);
    conditions.push(
      `workflow_step_id IS NOT DISTINCT FROM $${values.length}`,
    );
  }

  const result = await db.query<ApprovalRow>(
    `
      SELECT ${APPROVAL_COLUMNS}
      FROM workflow_approvals
      WHERE ${conditions.join(" AND ")}
      ORDER BY requested_at DESC, id DESC
      LIMIT 1;
    `,
    values,
  );

  const row = result.rows[0];

  return row ? mapApprovalRow(row) : null;
}
