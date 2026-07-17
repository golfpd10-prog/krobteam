import { db } from "@/lib/db";

export type StoredMarketingWorkflowStatus =
  | "pending"
  | "running"
  | "waiting_approval"
  | "completed"
  | "completed_with_errors"
  | "failed"
  | "rejected"
  | "cancelled";

export type StoredMarketingWorkflowStepStatus =
  | "pending"
  | "running"
  | "waiting_approval"
  | "completed"
  | "blocked"
  | "failed"
  | "cancelled";

export type StoredMarketingWorkflow = {
  id: number;
  taskId: number;
  tenantId: number;
  knowledgeBaseId: number;
  requestText: string;
  status: StoredMarketingWorkflowStatus;
  currentStep: number;
  totalSteps: number;
  managerAnalysis: unknown | null;
  finalResult: unknown | null;
  error: string | null;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type StoredMarketingWorkflowStep = {
  id: number;
  workflowId: number;
  taskId: number;
  tenantId: number;
  stepOrder: number;
  stepKey: string;
  stepTitle: string;
  stepPurpose: string | null;
  employeeKey: string;
  employeeName: string;
  employeeRole: string;
  status: StoredMarketingWorkflowStepStatus;
  inputJson: unknown | null;
  outputJson: unknown | null;
  error: string | null;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type StoredMarketingWorkflowWithSteps = {
  workflow: StoredMarketingWorkflow;
  steps: StoredMarketingWorkflowStep[];
};

export type CreateMarketingWorkflowInput = {
  taskId: number;
  tenantId: number;
  knowledgeBaseId: number;
  requestText: string;
  totalSteps: number;
  managerAnalysis: unknown;
};

export type CreateMarketingWorkflowStepInput = {
  workflowId: number;
  taskId: number;
  tenantId: number;
  stepOrder: number;
  stepKey: string;
  stepTitle: string;
  stepPurpose: string | null;
  employeeKey: string;
  employeeName: string;
  employeeRole: string;
  inputJson?: unknown;
};

export type CompleteMarketingWorkflowStepInput = {
  workflowId: number;
  stepOrder: number;
  outputJson: unknown;
};

export type FailMarketingWorkflowStepInput = {
  workflowId: number;
  stepOrder: number;
  error: string;
};

export type BlockMarketingWorkflowStepInput = {
  workflowId: number;
  stepOrder: number;
  error: string;
};

export type CompleteMarketingWorkflowInput = {
  workflowId: number;
  status:
    | "completed"
    | "completed_with_errors";
  currentStep: number;
  finalResult: unknown;
};

export type FailMarketingWorkflowInput = {
  workflowId: number;
  error: string;
};

type WorkflowIdRow = {
  id: string;
};

type WorkflowRow = {
  id: string;
  task_id: string;
  tenant_id: string;
  knowledge_base_id: string;
  request_text: string;
  status: StoredMarketingWorkflowStatus;
  current_step: number;
  total_steps: number;
  manager_analysis: unknown | null;
  final_result: unknown | null;
  error: string | null;
  started_at: string | null;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
};

type WorkflowStepRow = {
  id: string;
  workflow_id: string;
  task_id: string;
  tenant_id: string;
  step_order: number;
  step_key: string;
  step_title: string;
  step_purpose: string | null;
  employee_key: string;
  employee_name: string;
  employee_role: string;
  status: StoredMarketingWorkflowStepStatus;
  input_json: unknown | null;
  output_json: unknown | null;
  error: string | null;
  started_at: string | null;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
};

function mapWorkflowRow(
  row: WorkflowRow,
): StoredMarketingWorkflow {
  return {
    id: Number(row.id),
    taskId: Number(row.task_id),
    tenantId: Number(row.tenant_id),
    knowledgeBaseId: Number(
      row.knowledge_base_id,
    ),
    requestText: row.request_text,
    status: row.status,
    currentStep: row.current_step,
    totalSteps: row.total_steps,
    managerAnalysis: row.manager_analysis,
    finalResult: row.final_result,
    error: row.error,
    startedAt: row.started_at,
    completedAt: row.completed_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapWorkflowStepRow(
  row: WorkflowStepRow,
): StoredMarketingWorkflowStep {
  return {
    id: Number(row.id),
    workflowId: Number(row.workflow_id),
    taskId: Number(row.task_id),
    tenantId: Number(row.tenant_id),
    stepOrder: row.step_order,
    stepKey: row.step_key,
    stepTitle: row.step_title,
    stepPurpose: row.step_purpose,
    employeeKey: row.employee_key,
    employeeName: row.employee_name,
    employeeRole: row.employee_role,
    status: row.status,
    inputJson: row.input_json,
    outputJson: row.output_json,
    error: row.error,
    startedAt: row.started_at,
    completedAt: row.completed_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function findReusableMarketingWorkflow(
  taskId: number,
  knowledgeBaseId: number,
): Promise<StoredMarketingWorkflowWithSteps | null> {
  const workflowResult =
    await db.query<WorkflowRow>(
      `
        SELECT
          id,
          task_id,
          tenant_id,
          knowledge_base_id,
          request_text,
          status,
          current_step,
          total_steps,
          manager_analysis,
          final_result,
          error,
          started_at,
          completed_at,
          created_at,
          updated_at
        FROM marketing_workflows
        WHERE task_id = $1
          AND knowledge_base_id = $2
          AND status IN (
            'running',
            'waiting_approval',
            'completed',
            'completed_with_errors'
          )
        ORDER BY created_at DESC
        LIMIT 1;
      `,
      [taskId, knowledgeBaseId],
    );

  const workflowRow =
    workflowResult.rows[0];

  if (!workflowRow) {
    return null;
  }

  const stepResult =
    await db.query<WorkflowStepRow>(
      `
        SELECT
          id,
          workflow_id,
          task_id,
          tenant_id,
          step_order,
          step_key,
          step_title,
          step_purpose,
          employee_key,
          employee_name,
          employee_role,
          status,
          input_json,
          output_json,
          error,
          started_at,
          completed_at,
          created_at,
          updated_at
        FROM marketing_workflow_steps
        WHERE workflow_id = $1
        ORDER BY step_order ASC;
      `,
      [workflowRow.id],
    );

  return {
    workflow: mapWorkflowRow(workflowRow),
    steps: stepResult.rows.map(
      mapWorkflowStepRow,
    ),
  };
}

export async function getMarketingWorkflowById(
  workflowId: number,
): Promise<StoredMarketingWorkflowWithSteps | null> {
  const workflowResult =
    await db.query<WorkflowRow>(
      `
        SELECT
          id,
          task_id,
          tenant_id,
          knowledge_base_id,
          request_text,
          status,
          current_step,
          total_steps,
          manager_analysis,
          final_result,
          error,
          started_at,
          completed_at,
          created_at,
          updated_at
        FROM marketing_workflows
        WHERE id = $1
        LIMIT 1;
      `,
      [workflowId],
    );

  const workflowRow =
    workflowResult.rows[0];

  if (!workflowRow) {
    return null;
  }

  const stepResult =
    await db.query<WorkflowStepRow>(
      `
        SELECT
          id,
          workflow_id,
          task_id,
          tenant_id,
          step_order,
          step_key,
          step_title,
          step_purpose,
          employee_key,
          employee_name,
          employee_role,
          status,
          input_json,
          output_json,
          error,
          started_at,
          completed_at,
          created_at,
          updated_at
        FROM marketing_workflow_steps
        WHERE workflow_id = $1
        ORDER BY step_order ASC;
      `,
      [workflowId],
    );

  return {
    workflow: mapWorkflowRow(workflowRow),
    steps: stepResult.rows.map(
      mapWorkflowStepRow,
    ),
  };
}

export async function createMarketingWorkflow(
  input: CreateMarketingWorkflowInput,
): Promise<number> {
  const result = await db.query<WorkflowIdRow>(
    `
      INSERT INTO marketing_workflows (
        task_id,
        tenant_id,
        knowledge_base_id,
        request_text,
        status,
        current_step,
        total_steps,
        manager_analysis,
        started_at
      )
      VALUES (
        $1,
        $2,
        $3,
        $4,
        'running',
        0,
        $5,
        $6::jsonb,
        NOW()
      )
      RETURNING id;
    `,
    [
      input.taskId,
      input.tenantId,
      input.knowledgeBaseId,
      input.requestText,
      input.totalSteps,
      JSON.stringify(input.managerAnalysis),
    ],
  );

  const workflow = result.rows[0];

  if (!workflow) {
    throw new Error(
      "Failed to create Marketing Workflow",
    );
  }

  return Number(workflow.id);
}

export async function createMarketingWorkflowStep(
  input: CreateMarketingWorkflowStepInput,
): Promise<void> {
  await db.query(
    `
      INSERT INTO marketing_workflow_steps (
        workflow_id,
        task_id,
        tenant_id,
        step_order,
        step_key,
        step_title,
        step_purpose,
        employee_key,
        employee_name,
        employee_role,
        status,
        input_json
      )
      VALUES (
        $1,
        $2,
        $3,
        $4,
        $5,
        $6,
        $7,
        $8,
        $9,
        $10,
        'pending',
        $11::jsonb
      )
      ON CONFLICT (
        workflow_id,
        step_order
      )
      DO NOTHING;
    `,
    [
      input.workflowId,
      input.taskId,
      input.tenantId,
      input.stepOrder,
      input.stepKey,
      input.stepTitle,
      input.stepPurpose,
      input.employeeKey,
      input.employeeName,
      input.employeeRole,
      JSON.stringify(input.inputJson ?? null),
    ],
  );
}

export async function startMarketingWorkflowStep(
  workflowId: number,
  stepOrder: number,
): Promise<void> {
  await db.query(
    `
      UPDATE marketing_workflow_steps
      SET
        status = 'running',
        started_at = COALESCE(
          started_at,
          NOW()
        ),
        error = NULL,
        updated_at = NOW()
      WHERE workflow_id = $1
        AND step_order = $2;
    `,
    [workflowId, stepOrder],
  );

  await db.query(
    `
      UPDATE marketing_workflows
      SET
        status = 'running',
        current_step = $2,
        updated_at = NOW()
      WHERE id = $1;
    `,
    [workflowId, stepOrder],
  );
}

export async function completeMarketingWorkflowStep(
  input: CompleteMarketingWorkflowStepInput,
): Promise<void> {
  await db.query(
    `
      UPDATE marketing_workflow_steps
      SET
        status = 'completed',
        output_json = $3::jsonb,
        error = NULL,
        completed_at = NOW(),
        updated_at = NOW()
      WHERE workflow_id = $1
        AND step_order = $2;
    `,
    [
      input.workflowId,
      input.stepOrder,
      JSON.stringify(input.outputJson),
    ],
  );

  await db.query(
    `
      UPDATE marketing_workflows
      SET
        current_step = GREATEST(
          current_step,
          $2
        ),
        updated_at = NOW()
      WHERE id = $1;
    `,
    [
      input.workflowId,
      input.stepOrder,
    ],
  );
}

export async function failMarketingWorkflowStep(
  input: FailMarketingWorkflowStepInput,
): Promise<void> {
  await db.query(
    `
      UPDATE marketing_workflow_steps
      SET
        status = 'failed',
        output_json = NULL,
        error = $3,
        completed_at = NOW(),
        updated_at = NOW()
      WHERE workflow_id = $1
        AND step_order = $2;
    `,
    [
      input.workflowId,
      input.stepOrder,
      input.error,
    ],
  );

  await db.query(
    `
      UPDATE marketing_workflows
      SET
        current_step = GREATEST(
          current_step,
          $2
        ),
        updated_at = NOW()
      WHERE id = $1;
    `,
    [
      input.workflowId,
      input.stepOrder,
    ],
  );
}

export async function blockMarketingWorkflowStep(
  input: BlockMarketingWorkflowStepInput,
): Promise<void> {
  await db.query(
    `
      UPDATE marketing_workflow_steps
      SET
        status = 'blocked',
        output_json = NULL,
        error = $3,
        completed_at = NOW(),
        updated_at = NOW()
      WHERE workflow_id = $1
        AND step_order = $2;
    `,
    [
      input.workflowId,
      input.stepOrder,
      input.error,
    ],
  );

  await db.query(
    `
      UPDATE marketing_workflows
      SET
        current_step = GREATEST(
          current_step,
          $2
        ),
        updated_at = NOW()
      WHERE id = $1;
    `,
    [
      input.workflowId,
      input.stepOrder,
    ],
  );
}

export async function completeMarketingWorkflow(
  input: CompleteMarketingWorkflowInput,
): Promise<void> {
  await db.query(
    `
      UPDATE marketing_workflows
      SET
        status = $2,
        current_step = $3,
        final_result = $4::jsonb,
        error = NULL,
        completed_at = NOW(),
        updated_at = NOW()
      WHERE id = $1;
    `,
    [
      input.workflowId,
      input.status,
      input.currentStep,
      JSON.stringify(input.finalResult),
    ],
  );
}

export async function failMarketingWorkflow(
  input: FailMarketingWorkflowInput,
): Promise<void> {
  await db.query(
    `
      UPDATE marketing_workflows
      SET
        status = 'failed',
        error = $2,
        completed_at = NOW(),
        updated_at = NOW()
      WHERE id = $1;
    `,
    [
      input.workflowId,
      input.error,
    ],
  );
}

export async function setMarketingWorkflowWaitingApproval(
  workflowId: number,
): Promise<void> {
  await db.query(
    `
      UPDATE marketing_workflows
      SET
        status = 'waiting_approval',
        updated_at = NOW()
      WHERE id = $1;
    `,
    [workflowId],
  );
}

export async function resumeMarketingWorkflowRun(
  workflowId: number,
): Promise<void> {
  await db.query(
    `
      UPDATE marketing_workflows
      SET
        status = 'running',
        error = NULL,
        updated_at = NOW()
      WHERE id = $1;
    `,
    [workflowId],
  );
}

export async function rejectMarketingWorkflow(
  input: FailMarketingWorkflowInput,
): Promise<void> {
  await db.query(
    `
      UPDATE marketing_workflows
      SET
        status = 'rejected',
        error = $2,
        completed_at = NOW(),
        updated_at = NOW()
      WHERE id = $1;
    `,
    [
      input.workflowId,
      input.error,
    ],
  );
}

export async function markMarketingWorkflowStepWaitingApproval(
  workflowId: number,
  stepOrder: number,
): Promise<void> {
  await db.query(
    `
      UPDATE marketing_workflow_steps
      SET
        status = 'waiting_approval',
        updated_at = NOW()
      WHERE workflow_id = $1
        AND step_order = $2;
    `,
    [workflowId, stepOrder],
  );
}

export async function cancelMarketingWorkflowStepForRejection(
  input: FailMarketingWorkflowStepInput,
): Promise<void> {
  await db.query(
    `
      UPDATE marketing_workflow_steps
      SET
        status = 'cancelled',
        output_json = NULL,
        error = $3,
        completed_at = NOW(),
        updated_at = NOW()
      WHERE workflow_id = $1
        AND step_order = $2;
    `,
    [
      input.workflowId,
      input.stepOrder,
      input.error,
    ],
  );
}
