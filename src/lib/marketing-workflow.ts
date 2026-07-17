import {
  checkWorkflowApprovalStatus,
  createApprovalRequest,
} from "@/lib/approvals";
import { createContentItems } from "@/lib/content-items-store";
import {
  runContentStrategist,
  type ContentStrategistStrategyBrief,
} from "@/lib/content-strategist";
import {
  runContentWriter,
  type ContentWriterOutput,
} from "@/lib/content-writer";
import { db } from "@/lib/db";
import {
  runImageCreator,
  type ImageCreatorOutput,
} from "@/lib/image-creator";
import type {
  MarketingExecutionStep,
  MarketingManagerAnalysis,
  MarketingManagerPlan,
} from "@/lib/marketing-manager";
import {
  blockMarketingWorkflowStep,
  cancelMarketingWorkflowStepForRejection,
  completeMarketingWorkflow,
  completeMarketingWorkflowStep,
  createMarketingWorkflow,
  createMarketingWorkflowStep,
  failMarketingWorkflow,
  failMarketingWorkflowStep,
  findReusableMarketingWorkflow,
  getMarketingWorkflowById,
  markMarketingWorkflowStepWaitingApproval,
  rejectMarketingWorkflow as rejectMarketingWorkflowRow,
  resumeMarketingWorkflowRun,
  setMarketingWorkflowWaitingApproval,
  startMarketingWorkflowStep,
  type StoredMarketingWorkflowStep,
} from "@/lib/marketing-workflow-store";
import { runPublisher } from "@/lib/publisher";
import {
  runVideoCreator,
  type VideoCreatorOutput,
} from "@/lib/video-creator";

export type MarketingWorkflowStepStatus =
  | "completed"
  | "pending"
  | "blocked"
  | "failed";

export type MarketingWorkflowStepResult = {
  step: number;
  title: string;
  purpose: string;
  assignedEmployeeKey: string;
  assignedEmployeeName: string;
  assignedEmployeeRole: string;
  status: MarketingWorkflowStepStatus;
  output: unknown | null;
  error: string | null;
};

export type MarketingWorkflowGateStatus =
  | "completed"
  | "completed_with_errors"
  | "waiting_approval"
  | "rejected";

export type MarketingWorkflowResult = {
  workflowId: number;
  reused: boolean;
  taskId: number;
  tenantId: number;
  requestText: string;
  managerAnalysis: MarketingManagerAnalysis;
  steps: MarketingWorkflowStepResult[];
  summary: {
    total: number;
    completed: number;
    pending: number;
    blocked: number;
    failed: number;
  };
  status: MarketingWorkflowGateStatus;
  approval: {
    id: number;
    status: string;
  } | null;
};

const MARKETING_WORKFLOW_TYPE = "marketing_workflow";
const PUBLISHER_APPROVAL_TYPE = "publisher_gate";
const FINAL_APPROVAL_TYPE = "final_completion";

type TaskRow = {
  id: string;
  tenant_id: string;
  title: string;
  description: string | null;
  manager_analysis: MarketingManagerPlan | null;
};

type ReadyTask = Omit<
  TaskRow,
  "manager_analysis"
> & {
  manager_analysis: MarketingManagerPlan;
};

function extractOriginalRequest(
  description: string | null,
  fallbackTitle: string,
): string {
  if (!description) {
    return fallbackTitle;
  }

  const marker = "Original Owner request:";
  const markerIndex = description.indexOf(marker);

  if (markerIndex === -1) {
    return fallbackTitle;
  }

  const afterMarker = description
    .slice(markerIndex + marker.length)
    .trim();

  const routedDepartmentIndex =
    afterMarker.indexOf(
      "\n\nRouted department:",
    );

  const requestText =
    routedDepartmentIndex >= 0
      ? afterMarker
          .slice(0, routedDepartmentIndex)
          .trim()
      : afterMarker.trim();

  return requestText || fallbackTitle;
}

async function loadTask(
  taskId: number,
): Promise<ReadyTask> {
  const result = await db.query<TaskRow>(
    `
      SELECT
        id,
        tenant_id,
        title,
        description,
        manager_analysis
      FROM tasks
      WHERE id = $1
      LIMIT 1;
    `,
    [taskId],
  );

  const task = result.rows[0];

  if (!task) {
    throw new Error("Task not found");
  }

  if (!task.manager_analysis) {
    throw new Error(
      "Task does not have Marketing Manager Analysis",
    );
  }

  return {
    ...task,
    manager_analysis: task.manager_analysis,
  };
}

/**
 * Keeps `tasks.status` honest against what the Marketing Workflow is
 * actually doing -- 'waiting_approval' while gated, 'done' once truly
 * finished, 'in_progress' if the Owner sent it back. Never overwrites a
 * Task the Owner has already cancelled.
 */
async function syncTaskStatus(
  taskId: number,
  status: "waiting_approval" | "done" | "in_progress",
): Promise<void> {
  await db.query(
    `
      UPDATE tasks
      SET
        status = $2,
        updated_at = NOW()
      WHERE id = $1
        AND status <> 'cancelled';
    `,
    [taskId, status],
  );
}

function createStepResult(
  step: MarketingExecutionStep,
  status: MarketingWorkflowStepStatus,
  output: unknown | null = null,
  error: string | null = null,
): MarketingWorkflowStepResult {
  return {
    step: step.step,
    title: step.title,
    purpose: step.purpose,
    assignedEmployeeKey:
      step.assignedEmployeeKey,
    assignedEmployeeName:
      step.assignedEmployeeName,
    assignedEmployeeRole:
      step.assignedEmployeeRole,
    status,
    output,
    error,
  };
}

function seedStepResultFromPersisted(
  row: StoredMarketingWorkflowStep,
): MarketingWorkflowStepResult {
  return {
    step: row.stepOrder - 1,
    title: row.stepTitle,
    purpose: row.stepPurpose ?? "",
    assignedEmployeeKey: row.employeeKey,
    assignedEmployeeName: row.employeeName,
    assignedEmployeeRole: row.employeeRole,
    status: "completed",
    output: row.outputJson,
    error: null,
  };
}

function getCompletedEmployeeOutput(
  steps: MarketingWorkflowStepResult[],
  employeeKey: string,
): unknown | null {
  const completedSteps = steps.filter(
    (step) =>
      step.status === "completed" &&
      step.assignedEmployeeKey ===
        employeeKey &&
      typeof step.output === "object" &&
      step.output !== null,
  );

  const latest =
    completedSteps[completedSteps.length - 1];

  return latest?.output ?? null;
}

function getLatestStrategyBrief(
  steps: MarketingWorkflowStepResult[],
): ContentStrategistStrategyBrief | null {
  const result = getCompletedEmployeeOutput(
    steps,
    "content_strategist",
  ) as {
    strategyBrief?: unknown;
  } | null;

  if (
    !result ||
    typeof result.strategyBrief !== "object" ||
    result.strategyBrief === null
  ) {
    return null;
  }

  return result.strategyBrief as ContentStrategistStrategyBrief;
}

function getLatestContentWriterOutput(
  steps: MarketingWorkflowStepResult[],
): ContentWriterOutput | null {
  const result = getCompletedEmployeeOutput(
    steps,
    "content_writer",
  ) as {
    output?: unknown;
  } | null;

  if (
    !result ||
    typeof result.output !== "object" ||
    result.output === null
  ) {
    return null;
  }

  return result.output as ContentWriterOutput;
}

function getLatestImageCreatorOutput(
  steps: MarketingWorkflowStepResult[],
): ImageCreatorOutput | null {
  const result = getCompletedEmployeeOutput(
    steps,
    "image_creator",
  ) as {
    output?: unknown;
  } | null;

  if (
    !result ||
    typeof result.output !== "object" ||
    result.output === null
  ) {
    return null;
  }

  return result.output as ImageCreatorOutput;
}

function getLatestVideoCreatorOutput(
  steps: MarketingWorkflowStepResult[],
): VideoCreatorOutput | null {
  const result = getCompletedEmployeeOutput(
    steps,
    "video_creator",
  ) as {
    output?: unknown;
  } | null;

  if (
    !result ||
    typeof result.output !== "object" ||
    result.output === null
  ) {
    return null;
  }

  return result.output as VideoCreatorOutput;
}

function createSummary(
  steps: MarketingWorkflowStepResult[],
) {
  return {
    total: steps.length,
    completed: steps.filter(
      (step) =>
        step.status === "completed",
    ).length,
    pending: steps.filter(
      (step) =>
        step.status === "pending",
    ).length,
    blocked: steps.filter(
      (step) =>
        step.status === "blocked",
    ).length,
    failed: steps.filter(
      (step) =>
        step.status === "failed",
    ).length,
  };
}

function parseStoredResult(
  value: unknown,
): MarketingWorkflowResult | null {
  if (
    typeof value !== "object" ||
    value === null
  ) {
    return null;
  }

  return value as MarketingWorkflowResult;
}

function getErrorMessage(
  error: unknown,
  fallback: string,
): string {
  return error instanceof Error
    ? error.message
    : fallback;
}

async function saveStepResult(
  workflowId: number,
  storedStepOrder: number,
  result: MarketingWorkflowStepResult,
): Promise<void> {
  if (result.status === "completed") {
    await completeMarketingWorkflowStep({
      workflowId,
      stepOrder: storedStepOrder,
      outputJson: result.output,
    });

    return;
  }

  if (result.status === "failed") {
    await failMarketingWorkflowStep({
      workflowId,
      stepOrder: storedStepOrder,
      error:
        result.error ??
        "Unknown Marketing Workflow step error",
    });

    return;
  }

  if (result.status === "blocked") {
    await blockMarketingWorkflowStep({
      workflowId,
      stepOrder: storedStepOrder,
      error:
        result.error ??
        "Marketing Workflow step was blocked",
    });
  }
}

/**
 * The Publisher step is the Marketing Workflow's Quality Gate before
 * anything is delivered/published. If the plan assigns a Publisher step,
 * the Approval Gate sits immediately before it runs. If the plan has no
 * Publisher step, the Approval Gate sits before Final Completion instead.
 */
function findGateStepOrder(
  managerPlan: MarketingManagerPlan,
): number | null {
  const publisherStep =
    managerPlan.executionPlan.find(
      (step) =>
        step.assignedEmployeeKey === "publisher",
    );

  return publisherStep
    ? publisherStep.step + 1
    : null;
}

function buildSeedState(
  persistedSteps: StoredMarketingWorkflowStep[],
): {
  seedSteps: MarketingWorkflowStepResult[];
  completedOrders: Set<number>;
} {
  const seedSteps: MarketingWorkflowStepResult[] = [];
  const completedOrders = new Set<number>();

  for (const row of persistedSteps) {
    if (row.stepOrder <= 1) {
      continue;
    }

    if (row.status === "completed") {
      seedSteps.push(
        seedStepResultFromPersisted(row),
      );
      completedOrders.add(row.stepOrder);
    }
  }

  return { seedSteps, completedOrders };
}

type ExecutionContext = {
  workflowId: number;
  taskId: number;
  tenantId: number;
  knowledgeBaseId: number;
  requestText: string;
  managerPlan: MarketingManagerPlan;
  totalSteps: number;
  seedSteps: MarketingWorkflowStepResult[];
  completedOrders: Set<number>;
  gateStepOrder: number | null;
  persistedSteps: StoredMarketingWorkflowStep[];
};

async function passApprovalGate(args: {
  ctx: ExecutionContext;
  approvalType: string;
  stepOrder: number | null;
  title: string;
  steps: MarketingWorkflowStepResult[];
}): Promise<MarketingWorkflowResult | null> {
  const { ctx } = args;

  const existing = await checkWorkflowApprovalStatus({
    workflowType: MARKETING_WORKFLOW_TYPE,
    workflowId: ctx.workflowId,
  });

  if (existing?.status === "approved") {
    return null;
  }

  const stepId =
    args.stepOrder === null
      ? null
      : ctx.persistedSteps.find(
          (row) =>
            row.stepOrder === args.stepOrder,
        )?.id ?? null;

  const approval =
    existing?.status === "pending"
      ? existing
      : await createApprovalRequest({
          tenantId: ctx.tenantId,
          taskId: ctx.taskId,
          departmentKey: "marketing",
          workflowType: MARKETING_WORKFLOW_TYPE,
          workflowId: ctx.workflowId,
          workflowStepId: stepId,
          approvalType: args.approvalType,
          title: args.title,
          description: ctx.requestText,
          requestedByType: "system",
          requestedByKey: "marketing_workflow_engine",
          requestedByName: "Marketing Workflow Engine",
          requestPayload: {
            requestText: ctx.requestText,
            managerAnalysis:
              ctx.managerPlan.managerAnalysis,
            completedSteps: args.steps,
          },
        });

  await setMarketingWorkflowWaitingApproval(
    ctx.workflowId,
  );

  await syncTaskStatus(
    ctx.taskId,
    "waiting_approval",
  );

  if (args.stepOrder !== null) {
    await markMarketingWorkflowStepWaitingApproval(
      ctx.workflowId,
      args.stepOrder,
    );
  }

  const summary = createSummary(args.steps);

  return {
    workflowId: ctx.workflowId,
    reused: false,
    taskId: ctx.taskId,
    tenantId: ctx.tenantId,
    requestText: ctx.requestText,
    managerAnalysis:
      ctx.managerPlan.managerAnalysis,
    steps: args.steps,
    summary,
    status: "waiting_approval",
    approval: {
      id: approval.id,
      status: approval.status,
    },
  };
}

async function runExecutionPlanSteps(
  ctx: ExecutionContext,
): Promise<MarketingWorkflowResult> {
  const { workflowId, tenantId, taskId, knowledgeBaseId, requestText, managerPlan } = ctx;
  const managerAnalysis = managerPlan.managerAnalysis;

  const steps: MarketingWorkflowStepResult[] = [
    ...ctx.seedSteps,
  ];

  for (
    const executionStep of managerPlan.executionPlan
  ) {
    const storedStepOrder =
      executionStep.step + 1;

    if (ctx.completedOrders.has(storedStepOrder)) {
      continue;
    }

    if (storedStepOrder === ctx.gateStepOrder) {
      const gateOutcome = await passApprovalGate({
        ctx,
        approvalType: PUBLISHER_APPROVAL_TYPE,
        stepOrder: storedStepOrder,
        title: `รออนุมัติก่อนเผยแพร่: ${executionStep.title}`,
        steps,
      });

      if (gateOutcome) {
        return gateOutcome;
      }
    }

    await startMarketingWorkflowStep(
      workflowId,
      storedStepOrder,
    );

    let stepResult: MarketingWorkflowStepResult;

    if (
      executionStep.assignedEmployeeKey ===
      "content_strategist"
    ) {
      try {
        const result =
          await runContentStrategist({
            tenantId,
            knowledgeBaseId,
            requestText,
            managerAnalysis,
            executionStep,
          });

        stepResult = createStepResult(
          executionStep,
          "completed",
          result,
        );
      } catch (error) {
        stepResult = createStepResult(
          executionStep,
          "failed",
          null,
          getErrorMessage(
            error,
            "Unknown Content Strategist error",
          ),
        );
      }

      steps.push(stepResult);

      await saveStepResult(
        workflowId,
        storedStepOrder,
        stepResult,
      );

      continue;
    }

    if (
      executionStep.assignedEmployeeKey ===
      "content_writer"
    ) {
      const strategyBrief =
        getLatestStrategyBrief(steps);

      if (!strategyBrief) {
        stepResult = createStepResult(
          executionStep,
          "blocked",
          null,
          "Content Writer requires a completed Content Strategist output",
        );

        steps.push(stepResult);

        await saveStepResult(
          workflowId,
          storedStepOrder,
          stepResult,
        );

        continue;
      }

      try {
        const result =
          await runContentWriter({
            tenantId,
            knowledgeBaseId,
            requestText,
            managerAnalysis,
            executionStep,
            strategyBrief,
          });

        stepResult = createStepResult(
          executionStep,
          "completed",
          result,
        );

        // Seeds one addressable row per item so a later per-item revision
        // request can target/overwrite just that row instead of the whole
        // output_json blob.
        await createContentItems({
          workflowId,
          taskId,
          tenantId,
          items: result.output.contentItems,
        });
      } catch (error) {
        stepResult = createStepResult(
          executionStep,
          "failed",
          null,
          getErrorMessage(
            error,
            "Unknown Content Writer error",
          ),
        );
      }

      steps.push(stepResult);

      await saveStepResult(
        workflowId,
        storedStepOrder,
        stepResult,
      );

      continue;
    }

    if (
      executionStep.assignedEmployeeKey ===
      "image_creator"
    ) {
      const strategyBrief =
        getLatestStrategyBrief(steps);

      const contentWriterOutput =
        getLatestContentWriterOutput(steps);

      if (
        !strategyBrief ||
        !contentWriterOutput
      ) {
        stepResult = createStepResult(
          executionStep,
          "blocked",
          null,
          "Image Creator requires completed Content Strategist and Content Writer outputs",
        );

        steps.push(stepResult);

        await saveStepResult(
          workflowId,
          storedStepOrder,
          stepResult,
        );

        continue;
      }

      try {
        const result =
          await runImageCreator({
            tenantId,
            requestText,
            managerAnalysis,
            executionStep,
            strategyBrief,
            contentWriterOutput,
          });

        stepResult = createStepResult(
          executionStep,
          "completed",
          result,
        );
      } catch (error) {
        stepResult = createStepResult(
          executionStep,
          "failed",
          null,
          getErrorMessage(
            error,
            "Unknown Image Creator error",
          ),
        );
      }

      steps.push(stepResult);

      await saveStepResult(
        workflowId,
        storedStepOrder,
        stepResult,
      );

      continue;
    }

    if (
      executionStep.assignedEmployeeKey ===
      "video_creator"
    ) {
      const strategyBrief =
        getLatestStrategyBrief(steps);

      const contentWriterOutput =
        getLatestContentWriterOutput(steps);

      if (
        !strategyBrief ||
        !contentWriterOutput
      ) {
        stepResult = createStepResult(
          executionStep,
          "blocked",
          null,
          "Video Creator requires completed Content Strategist and Content Writer outputs",
        );

        steps.push(stepResult);

        await saveStepResult(
          workflowId,
          storedStepOrder,
          stepResult,
        );

        continue;
      }

      try {
        const result =
          await runVideoCreator({
            tenantId,
            requestText,
            managerAnalysis,
            executionStep,
            strategyBrief,
            contentWriterOutput,
          });

        stepResult = createStepResult(
          executionStep,
          "completed",
          result,
        );
      } catch (error) {
        stepResult = createStepResult(
          executionStep,
          "failed",
          null,
          getErrorMessage(
            error,
            "Unknown Video Creator error",
          ),
        );
      }

      steps.push(stepResult);

      await saveStepResult(
        workflowId,
        storedStepOrder,
        stepResult,
      );

      continue;
    }

    if (
      executionStep.assignedEmployeeKey ===
      "publisher"
    ) {
      const strategyBrief =
        getLatestStrategyBrief(steps);

      const contentWriterOutput =
        getLatestContentWriterOutput(steps);

      const imageCreatorOutput =
        getLatestImageCreatorOutput(steps);

      const videoCreatorOutput =
        getLatestVideoCreatorOutput(steps);

      if (
        !strategyBrief ||
        !contentWriterOutput
      ) {
        stepResult = createStepResult(
          executionStep,
          "blocked",
          null,
          "Publisher requires completed Content Strategist and Content Writer outputs",
        );

        steps.push(stepResult);

        await saveStepResult(
          workflowId,
          storedStepOrder,
          stepResult,
        );

        continue;
      }

      try {
        const result =
          await runPublisher({
            tenantId,
            requestText,
            managerAnalysis,
            executionStep,
            strategyBrief,
            contentWriterOutput,
            imageCreatorOutput,
            videoCreatorOutput,
          });

        stepResult = createStepResult(
          executionStep,
          "completed",
          result,
        );
      } catch (error) {
        stepResult = createStepResult(
          executionStep,
          "failed",
          null,
          getErrorMessage(
            error,
            "Unknown Publisher error",
          ),
        );
      }

      steps.push(stepResult);

      await saveStepResult(
        workflowId,
        storedStepOrder,
        stepResult,
      );

      continue;
    }

    stepResult = createStepResult(
      executionStep,
      "pending",
    );

    steps.push(stepResult);
  }

  if (ctx.gateStepOrder === null) {
    const gateOutcome = await passApprovalGate({
      ctx,
      approvalType: FINAL_APPROVAL_TYPE,
      stepOrder: null,
      title: `รออนุมัติก่อนปิดงาน: ${requestText}`,
      steps,
    });

    if (gateOutcome) {
      return gateOutcome;
    }
  }

  const summary = createSummary(steps);

  const status: MarketingWorkflowGateStatus =
    summary.failed > 0 ||
    summary.blocked > 0 ||
    summary.pending > 0
      ? "completed_with_errors"
      : "completed";

  const finalResult: MarketingWorkflowResult = {
    workflowId,
    reused: false,
    taskId,
    tenantId,
    requestText,
    managerAnalysis,
    steps,
    summary,
    status,
    approval: null,
  };

  await completeMarketingWorkflow({
    workflowId,
    status,
    currentStep: ctx.totalSteps,
    finalResult,
  });

  await syncTaskStatus(taskId, "done");

  return finalResult;
}

async function startNewMarketingWorkflow(
  input: {
    taskId: number;
    knowledgeBaseId: number;
  },
): Promise<MarketingWorkflowResult> {
  const task = await loadTask(input.taskId);
  const managerPlan = task.manager_analysis;
  const tenantId = Number(task.tenant_id);

  const requestText =
    extractOriginalRequest(
      task.description,
      task.title,
    );

  const totalSteps =
    managerPlan.executionPlan.length + 1;

  const workflowId =
    await createMarketingWorkflow({
      taskId: Number(task.id),
      tenantId,
      knowledgeBaseId:
        input.knowledgeBaseId,
      requestText,
      totalSteps,
      managerAnalysis: managerPlan,
    });

  try {
    await createMarketingWorkflowStep({
      workflowId,
      taskId: Number(task.id),
      tenantId,
      stepOrder: 1,
      stepKey: "marketing_manager",
      stepTitle:
        "Marketing Manager Analysis",
      stepPurpose:
        "วิเคราะห์คำขอ วางแผน และมอบหมายงานให้ทีม Marketing",
      employeeKey: "marketing_manager",
      employeeName: "ข้าวหอม",
      employeeRole: "Marketing Manager",
      inputJson: {
        requestText,
      },
    });

    await startMarketingWorkflowStep(
      workflowId,
      1,
    );

    await completeMarketingWorkflowStep({
      workflowId,
      stepOrder: 1,
      outputJson: managerPlan,
    });

    for (
      const executionStep of managerPlan.executionPlan
    ) {
      const storedStepOrder =
        executionStep.step + 1;

      await createMarketingWorkflowStep({
        workflowId,
        taskId: Number(task.id),
        tenantId,
        stepOrder: storedStepOrder,
        stepKey: `${executionStep.assignedEmployeeKey}_${executionStep.step}`,
        stepTitle: executionStep.title,
        stepPurpose:
          executionStep.purpose,
        employeeKey:
          executionStep.assignedEmployeeKey,
        employeeName:
          executionStep.assignedEmployeeName,
        employeeRole:
          executionStep.assignedEmployeeRole,
        inputJson: {
          requestText,
          managerAnalysis:
            managerPlan.managerAnalysis,
          executionStep,
        },
      });
    }

    const persisted =
      await getMarketingWorkflowById(
        workflowId,
      );

    const result = await runExecutionPlanSteps({
      workflowId,
      taskId: Number(task.id),
      tenantId,
      requestText,
      managerPlan,
      totalSteps,
      seedSteps: [],
      completedOrders: new Set<number>(),
      gateStepOrder:
        findGateStepOrder(managerPlan),
      persistedSteps:
        persisted?.steps ?? [],
      knowledgeBaseId:
        input.knowledgeBaseId,
    });

    return { ...result, reused: false };
  } catch (error) {
    await failMarketingWorkflow({
      workflowId,
      error: getErrorMessage(
        error,
        "Unknown Marketing Workflow error",
      ),
    });

    throw error;
  }
}

async function resumeMarketingWorkflow(
  workflowId: number,
): Promise<MarketingWorkflowResult> {
  const withSteps =
    await getMarketingWorkflowById(workflowId);

  if (!withSteps) {
    throw new Error(
      `Marketing Workflow ${workflowId} not found`,
    );
  }

  const { workflow, steps: persistedSteps } =
    withSteps;

  const approval =
    await checkWorkflowApprovalStatus({
      workflowType: MARKETING_WORKFLOW_TYPE,
      workflowId,
    });

  if (!approval || approval.status === "pending") {
    throw new Error(
      `Marketing Workflow ${workflowId} is waiting for approval`,
    );
  }

  if (approval.status !== "approved") {
    throw new Error(
      `Marketing Workflow ${workflowId} approval was ${approval.status}`,
    );
  }

  const managerPlan =
    workflow.managerAnalysis as MarketingManagerPlan | null;

  if (!managerPlan) {
    throw new Error(
      `Marketing Workflow ${workflowId} is missing its Manager Analysis snapshot`,
    );
  }

  const { seedSteps, completedOrders } =
    buildSeedState(persistedSteps);

  await resumeMarketingWorkflowRun(workflowId);

  try {
    const result = await runExecutionPlanSteps({
      workflowId,
      taskId: workflow.taskId,
      tenantId: workflow.tenantId,
      requestText: workflow.requestText,
      managerPlan,
      totalSteps: workflow.totalSteps,
      seedSteps,
      completedOrders,
      gateStepOrder:
        findGateStepOrder(managerPlan),
      persistedSteps,
      knowledgeBaseId:
        workflow.knowledgeBaseId,
    });

    return result;
  } catch (error) {
    await failMarketingWorkflow({
      workflowId,
      error: getErrorMessage(
        error,
        "Unknown Marketing Workflow error",
      ),
    });

    throw error;
  }
}

/**
 * Called by the shared Approvals API when an Owner rejects the approval
 * gating this Marketing Workflow. Records the reason, cancels the gated
 * step, and returns the Task to 'in_progress' so it reads as needing
 * revision rather than either "done" or silently stuck.
 */
export async function rejectMarketingWorkflowForApproval(
  input: {
    workflowId: number;
    reason: string;
  },
): Promise<void> {
  const withSteps = await getMarketingWorkflowById(
    input.workflowId,
  );

  if (!withSteps) {
    throw new Error(
      `Marketing Workflow ${input.workflowId} not found`,
    );
  }

  const { workflow, steps } = withSteps;

  const waitingStep = steps.find(
    (step) => step.status === "waiting_approval",
  );

  await rejectMarketingWorkflowRow({
    workflowId: input.workflowId,
    error: input.reason,
  });

  if (waitingStep) {
    await cancelMarketingWorkflowStepForRejection({
      workflowId: input.workflowId,
      stepOrder: waitingStep.stepOrder,
      error: input.reason,
    });
  }

  await syncTaskStatus(
    workflow.taskId,
    "in_progress",
  );
}

export async function runMarketingWorkflow(
  input: {
    taskId: number;
    knowledgeBaseId: number;
  },
): Promise<MarketingWorkflowResult> {
  const reusableWorkflow =
    await findReusableMarketingWorkflow(
      input.taskId,
      input.knowledgeBaseId,
    );

  if (reusableWorkflow) {
    const { workflow } = reusableWorkflow;

    if (
      workflow.status === "completed" ||
      workflow.status === "completed_with_errors"
    ) {
      const storedResult = parseStoredResult(
        workflow.finalResult,
      );

      if (storedResult) {
        return {
          ...storedResult,
          workflowId: workflow.id,
          reused: true,
        };
      }
    }

    if (workflow.status === "running") {
      throw new Error(
        `Marketing Workflow ${workflow.id} is already running`,
      );
    }

    if (workflow.status === "waiting_approval") {
      return await resumeMarketingWorkflow(
        workflow.id,
      );
    }
  }

  return await startNewMarketingWorkflow(input);
}
