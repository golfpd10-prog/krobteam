import {
  approveApprovalRequest,
  checkWorkflowApprovalStatus,
  createApprovalRequest,
} from "@/lib/approvals";
import {
  approveContentItem,
  areAllContentItemsApproved,
  createContentItems,
  getContentItemsForWorkflow,
  resetContentItemApprovalStatus,
  upsertContentItems,
} from "@/lib/content-items-store";
import {
  runContentStrategist,
  type ContentStrategistStrategyBrief,
} from "@/lib/content-strategist";
import {
  enforceRequestedContentCount,
  parseRequestedContentCount,
  runContentWriter,
  type ContentWriterOutput,
} from "@/lib/content-writer";
import { db } from "@/lib/db";
import {
  GATE_REVISABLE_EMPLOYEE_KEYS,
  getMarketingEmployee,
  QA_GATE_EMPLOYEE_KEYS,
  type EmployeeProfile,
  type GateRevisableEmployeeKey,
  type QaGateEmployeeKey,
  type ReviewEscalationEmployeeKey,
} from "@/lib/employee-registry";
import {
  reviseImageItem,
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
  markMarketingWorkflowStepRevisionRequested,
  markMarketingWorkflowStepWaitingApproval,
  rejectMarketingWorkflow as rejectMarketingWorkflowRow,
  resumeMarketingWorkflowRun,
  retryMarketingWorkflowStepGate,
  setMarketingWorkflowWaitingApproval,
  startMarketingWorkflowStep,
  type StoredMarketingWorkflow,
  type StoredMarketingWorkflowStep,
} from "@/lib/marketing-workflow-store";
import { runMaliContentReview } from "@/lib/mali-content-review";
import { runPublisher } from "@/lib/publisher";
import {
  isQaGateEmployeeKey,
  MAX_GATE_ATTEMPTS,
  QA_ESCALATION_APPROVAL_TYPE,
} from "@/lib/qa-pipeline";
import {
  runQaGateReview,
  type QaGateResult,
} from "@/lib/qa-gate-reviewer";
import { appendFileDeliveryMessage } from "@/lib/secretary-mali-chat-log";
import {
  reviseVideoItem,
  runVideoCreator,
  type VideoCreatorOutput,
} from "@/lib/video-creator";
import { after } from "next/server";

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
// Gate 1 (2026-07-30 workflow redesign) -- Owner reviews the plan/draft
// before production (image/video generation) starts, to catch direction
// problems before spending time+cost on assets. New pause point; nothing
// occupied this position before.
const PLAN_APPROVAL_TYPE = "plan_approval";
// Gate 2 -- unchanged mechanism, same approval_type as before this
// redesign (was the only gate; now the second and last one). Currently
// still just completes the workflow; Phase 4 (Publishing Department) will
// change what happens after this approval to hand off to Publishing
// instead of completing directly.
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

// The dedicated vision QA check's summary (see qa-image-reviewer.ts /
// image-creator.ts's ImageCreatorResult.imageQaSummary) -- read-only
// context handed to the 3 ด่าน gates, none of which can see the image or
// trigger a regeneration themselves anymore.
function getLatestImageQaSummary(
  steps: MarketingWorkflowStepResult[],
): string | null {
  const result = getCompletedEmployeeOutput(
    steps,
    "image_creator",
  ) as { imageQaSummary?: unknown } | null;

  return typeof result?.imageQaSummary === "string"
    ? result.imageQaSummary
    : null;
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

/**
 * Gate 1 fires right before the first production step (image_creator or
 * video_creator, whichever the plan assigns first) -- i.e. after
 * content_strategist/content_writer have drafted the plan/copy, before any
 * image/video generation cost is spent. Only relevant for non-legacy plans
 * (findGateStepOrder returns null for these); a legacy publisher-gated
 * plan never reaches this since it takes the older gateStepOrder path.
 */
function findPlanApprovalStepOrder(
  managerPlan: MarketingManagerPlan,
): number | null {
  const productionSteps =
    managerPlan.executionPlan.filter(
      (step) =>
        step.assignedEmployeeKey === "image_creator" ||
        step.assignedEmployeeKey === "video_creator",
    );

  if (productionSteps.length === 0) {
    return null;
  }

  const earliestStep = Math.min(
    ...productionSteps.map((step) => step.step),
  );

  return earliestStep + 1;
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
  planApprovalStepOrder: number | null;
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

  const stepId =
    args.stepOrder === null
      ? null
      : ctx.persistedSteps.find(
          (row) =>
            row.stepOrder === args.stepOrder,
        )?.id ?? null;

  // Scoped by workflowStepId (Gate 1 has a real step id, Gate 2 is null)
  // -- a workflow can now legitimately pass through 2 separate approvals
  // in sequence, so "any approved row on this workflow" would wrongly let
  // Gate 1's approval also satisfy Gate 2. See workflow_approvals_pending_gate_unique,
  // which already keys pending rows by (workflow, COALESCE(step, 0)) for
  // the same reason.
  const existing = await checkWorkflowApprovalStatus({
    workflowType: MARKETING_WORKFLOW_TYPE,
    workflowId: ctx.workflowId,
    workflowStepId: stepId,
  });

  if (existing?.status === "approved") {
    return null;
  }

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

// ---------------------------------------------------------------------------
// ด่านที่ 1-2-3 QA pipeline (เหนือ -> พลอย -> มะลิ), always run after the
// Manager's execution plan finishes and before the existing Owner approval
// gate below. See qa-pipeline.ts for the shared constants and
// qa-gate-reviewer.ts for the actual per-gate LLM review call.
// ---------------------------------------------------------------------------

const GATE_STEP_OFFSET: Record<QaGateEmployeeKey, number> = {
  nua_review: 1,
  ploy_review: 2,
  mali_review: 3,
};

type QaGateOutcome =
  | { kind: "passed" }
  | { kind: "paused"; result: MarketingWorkflowResult };

/**
 * A gate hit MAX_GATE_ATTEMPTS, returned `blocked`, or the review call
 * itself failed -- none of these are things another automatic retry can
 * fix, so this reuses the existing human-approval infrastructure
 * (workflow_approvals) to ask the Owner directly, with a distinct
 * approvalType so the Owner-facing status/label can say "ต้องให้คุณตรวจเอง"
 * instead of the normal "รออนุมัติ". Approving here means "let it through
 * anyway"; rejecting works exactly like any other approval rejection
 * already does (rejectMarketingWorkflowForApproval), no changes needed
 * there.
 */
async function escalateGateToOwner(args: {
  ctx: ExecutionContext;
  gateKey: ReviewEscalationEmployeeKey;
  stepOrder: number;
  employeeProfile: EmployeeProfile;
  reason: string;
  gateOutputForAudit: unknown;
  steps: MarketingWorkflowStepResult[];
}): Promise<QaGateOutcome> {
  const { ctx, gateKey, stepOrder, employeeProfile, reason, steps } =
    args;

  await markMarketingWorkflowStepRevisionRequested(
    ctx.workflowId,
    stepOrder,
    args.gateOutputForAudit,
  );

  await markMarketingWorkflowStepWaitingApproval(
    ctx.workflowId,
    stepOrder,
  );

  const freshWorkflow = await getMarketingWorkflowById(
    ctx.workflowId,
  );

  const stepId =
    freshWorkflow?.steps.find(
      (row) => row.stepOrder === stepOrder,
    )?.id ?? null;

  const approval = await createApprovalRequest({
    tenantId: ctx.tenantId,
    taskId: ctx.taskId,
    departmentKey: "marketing",
    workflowType: MARKETING_WORKFLOW_TYPE,
    workflowId: ctx.workflowId,
    workflowStepId: stepId,
    approvalType: QA_ESCALATION_APPROVAL_TYPE,
    title: `ต้องตรวจเอง: ${employeeProfile.name} (${employeeProfile.role})`,
    description: reason,
    requestedByType: "system",
    requestedByKey: "marketing_workflow_engine",
    requestedByName: "Marketing Workflow Engine",
    requestPayload: {
      requestText: ctx.requestText,
      managerAnalysis: ctx.managerPlan.managerAnalysis,
      completedSteps: steps,
      escalationReason: reason,
      escalationGateKey: gateKey,
    },
  });

  await setMarketingWorkflowWaitingApproval(ctx.workflowId);
  await syncTaskStatus(ctx.taskId, "waiting_approval");

  const summary = createSummary(steps);

  return {
    kind: "paused",
    result: {
      workflowId: ctx.workflowId,
      reused: false,
      taskId: ctx.taskId,
      tenantId: ctx.tenantId,
      requestText: ctx.requestText,
      managerAnalysis: ctx.managerPlan.managerAnalysis,
      steps,
      summary,
      status: "waiting_approval",
      approval: {
        id: approval.id,
        status: approval.status,
      },
    },
  };
}

/**
 * Redoes exactly one creative step in response to a gate's revisionTarget,
 * appending a new step row (revisionOfStepOrder points at the original)
 * rather than overwriting -- getLatestStrategyBrief/getCompletedEmployeeOutput
 * already pick "the latest completed row for this employee_key", so every
 * downstream reader (later gates, content preview, download) automatically
 * sees the revised version without any further changes.
 */
async function rerunCreativeStepForRevision(args: {
  ctx: ExecutionContext;
  employeeKey: GateRevisableEmployeeKey;
  instructions: string;
  newStepOrder: number;
  steps: MarketingWorkflowStepResult[];
  // Whether to stamp the refreshed content_items row 'revised' (see
  // upsertContentItems) -- true only for an Owner-triggered
  // "ส่งกลับให้แก้", false for the AI's own automatic bounce-back, which
  // usually happens before the Owner has ever seen this content at all.
  markContentItemAsRevised: boolean;
}): Promise<MarketingWorkflowStepResult> {
  const {
    ctx,
    employeeKey,
    instructions,
    newStepOrder,
    steps,
    markContentItemAsRevised,
  } = args;

  const originalStep = ctx.managerPlan.executionPlan.find(
    (step) => step.assignedEmployeeKey === employeeKey,
  );

  if (!originalStep) {
    return {
      step: newStepOrder - 1,
      title: `แก้ไข: ${employeeKey}`,
      purpose: "",
      assignedEmployeeKey: employeeKey,
      assignedEmployeeName: employeeKey,
      assignedEmployeeRole: employeeKey,
      status: "blocked",
      output: null,
      error: `QA gate asked ${employeeKey} for a revision, but the execution plan never assigned it a step`,
    };
  }

  await createMarketingWorkflowStep({
    workflowId: ctx.workflowId,
    taskId: ctx.taskId,
    tenantId: ctx.tenantId,
    stepOrder: newStepOrder,
    stepKey: `${employeeKey}_revision_${newStepOrder}`,
    stepTitle: originalStep.title,
    stepPurpose: originalStep.purpose,
    employeeKey,
    employeeName: originalStep.assignedEmployeeName,
    employeeRole: originalStep.assignedEmployeeRole,
    inputJson: { revisionFeedback: instructions },
  });

  await startMarketingWorkflowStep(ctx.workflowId, newStepOrder);

  let result: MarketingWorkflowStepResult;

  try {
    if (employeeKey === "content_writer") {
      const strategyBrief = getLatestStrategyBrief(steps);
      const previousContentWriterOutput =
        getLatestContentWriterOutput(steps);

      if (!strategyBrief) {
        throw new Error(
          "Missing Content Strategist output for Content Writer revision",
        );
      }

      // A revision only ever makes sense against an existing batch -- if
      // there's no prior completed Content Writer output to constrain
      // against, this must fail loudly (caught below, step marked
      // "failed") rather than silently accept whatever count the model
      // free-associates. See AGENTS.md bug report: this exact fallback
      // used to fail OPEN (skip the count filter entirely), which is how
      // an uninstructed extra item could reach the Owner undetected.
      if (!previousContentWriterOutput) {
        throw new Error(
          "Content Writer revision has no prior completed output to constrain the item count against",
        );
      }

      const writerResult = await runContentWriter({
        tenantId: ctx.tenantId,
        knowledgeBaseId: ctx.knowledgeBaseId,
        requestText: ctx.requestText,
        managerAnalysis: ctx.managerPlan.managerAnalysis,
        executionStep: originalStep,
        strategyBrief,
        revisionFeedback: instructions,
      });

      result = createStepResult(
        originalStep,
        "completed",
        writerResult,
      );

      // A QA-gate-triggered revision must never change how many Content
      // Items the Owner ends up seeing -- constrain the regenerated batch
      // to exactly the sequences that existed before this revision, so a
      // model that free-associates an extra (or missing) item can't grow
      // or shrink the count the Owner was originally told about.
      const allowedSequences = new Set(
        previousContentWriterOutput.contentItems.map(
          (item) => item.sequence,
        ),
      );

      const constrainedItems = writerResult.output.contentItems.filter(
        (item) => allowedSequences.has(item.sequence),
      );

      await upsertContentItems({
        workflowId: ctx.workflowId,
        taskId: ctx.taskId,
        tenantId: ctx.tenantId,
        items: constrainedItems,
        markAsRevised: markContentItemAsRevised,
      });
    } else if (employeeKey === "image_creator") {
      const strategyBrief = getLatestStrategyBrief(steps);
      const contentWriterOutput =
        getLatestContentWriterOutput(steps);

      if (!strategyBrief || !contentWriterOutput) {
        throw new Error(
          "Missing upstream output for Image Creator revision",
        );
      }

      const imageResult = await runImageCreator({
        tenantId: ctx.tenantId,
        workflowId: ctx.workflowId,
        requestText: ctx.requestText,
        managerAnalysis: ctx.managerPlan.managerAnalysis,
        executionStep: originalStep,
        strategyBrief,
        contentWriterOutput,
        revisionFeedback: instructions,
      });

      result = createStepResult(
        originalStep,
        "completed",
        imageResult,
      );
    } else if (employeeKey === "video_creator") {
      const strategyBrief = getLatestStrategyBrief(steps);
      const contentWriterOutput =
        getLatestContentWriterOutput(steps);

      if (!strategyBrief || !contentWriterOutput) {
        throw new Error(
          "Missing upstream output for Video Creator revision",
        );
      }

      const videoResult = await runVideoCreator({
        tenantId: ctx.tenantId,
        requestText: ctx.requestText,
        managerAnalysis: ctx.managerPlan.managerAnalysis,
        executionStep: originalStep,
        strategyBrief,
        contentWriterOutput,
        imageCreatorOutput: getLatestImageCreatorOutput(steps),
        revisionFeedback: instructions,
      });

      result = createStepResult(
        originalStep,
        "completed",
        videoResult,
      );
    } else {
      // voice_narrator -- wired up once the Voice Narrator step itself
      // exists (Phase 2, pending an ElevenLabs API key).
      throw new Error(
        "Voice Narrator revision is not implemented yet",
      );
    }
  } catch (error) {
    result = createStepResult(
      originalStep,
      "failed",
      null,
      getErrorMessage(
        error,
        `Unknown ${employeeKey} revision error`,
      ),
    );
  }

  await saveStepResult(ctx.workflowId, newStepOrder, result);

  return result;
}

/**
 * Runs one QA gate to completion: review -> approved (done) | revision
 * bounce-back (redo the targeted creative step(s), then re-review this
 * same gate -- never restarts from nua_review) | blocked/max-retries
 * (escalate to the Owner). Resumable: if this gate already has a
 * completed result in `steps` (seeded from a prior run), it's skipped; if
 * it's sitting at `waiting_approval` because a prior run escalated it and
 * the Owner has since approved, it's marked passed without re-reviewing.
 */
async function runSingleQaGate(args: {
  ctx: ExecutionContext;
  gateKey: QaGateEmployeeKey;
  steps: MarketingWorkflowStepResult[];
  priorGateNotes: string[];
  nextStepOrderRef: { value: number };
}): Promise<QaGateOutcome> {
  const { ctx, gateKey, steps, priorGateNotes, nextStepOrderRef } =
    args;

  const stepOrder = ctx.totalSteps + GATE_STEP_OFFSET[gateKey];
  const employeeProfile = getMarketingEmployee(gateKey);
  const stepTitle = `ตรวจสอบด่านที่ ${GATE_STEP_OFFSET[gateKey]}: ${employeeProfile.name}`;

  const alreadyPassed = steps.find(
    (step) =>
      step.assignedEmployeeKey === gateKey &&
      step.status === "completed",
  );

  if (alreadyPassed) {
    return { kind: "passed" };
  }

  const persistedRow = ctx.persistedSteps.find(
    (row) => row.stepOrder === stepOrder,
  );

  if (persistedRow?.status === "waiting_approval") {
    await completeMarketingWorkflowStep({
      workflowId: ctx.workflowId,
      stepOrder,
      outputJson:
        persistedRow.outputJson ?? {
          decision: "approved",
          summary: "อนุมัติโดย Owner หลังตรวจเอง",
          notes: [],
          revisionTargets: [],
          blockingIssues: [],
        },
    });

    steps.push({
      step: stepOrder - 1,
      title: persistedRow.stepTitle,
      purpose: persistedRow.stepPurpose ?? "",
      assignedEmployeeKey: gateKey,
      assignedEmployeeName: persistedRow.employeeName,
      assignedEmployeeRole: persistedRow.employeeRole,
      status: "completed",
      output: persistedRow.outputJson,
      error: null,
    });

    return { kind: "passed" };
  }

  await createMarketingWorkflowStep({
    workflowId: ctx.workflowId,
    taskId: ctx.taskId,
    tenantId: ctx.tenantId,
    stepOrder,
    stepKey: gateKey,
    stepTitle,
    stepPurpose: "ตรวจสอบคุณภาพก่อนส่งต่อด่านถัดไป",
    employeeKey: gateKey,
    employeeName: employeeProfile.name,
    employeeRole: employeeProfile.role,
  });

  let attemptCount = persistedRow?.attemptCount ?? 1;
  let previousDecisionNotes: string[] = [];

  for (;;) {
    await startMarketingWorkflowStep(ctx.workflowId, stepOrder);

    let review: QaGateResult;

    try {
      review = await runQaGateReview({
        tenantId: ctx.tenantId,
        gateKey,
        requestText: ctx.requestText,
        managerAnalysis: ctx.managerPlan.managerAnalysis,
        strategyBrief: getLatestStrategyBrief(steps),
        contentWriterOutput: getLatestContentWriterOutput(steps),
        imageCreatorOutput: getLatestImageCreatorOutput(steps),
        videoCreatorOutput: getLatestVideoCreatorOutput(steps),
        voiceNarratorOutput: getCompletedEmployeeOutput(
          steps,
          "voice_narrator",
        ),
        priorGateNotes,
        previousDecisionNotes,
        imageQaSummary: getLatestImageQaSummary(steps),
      });
    } catch (error) {
      // The Owner-facing escalation `description` must never carry a raw
      // provider/SDK error message (rate limits, model names, stack-trace
      // text) -- log the real cause server-side only, and give the Owner a
      // fixed, safe Thai sentence instead.
      console.error(
        `QA gate ${gateKey} review failed:`,
        getErrorMessage(error, "Unknown QA gate error"),
      );

      return escalateGateToOwner({
        ctx,
        gateKey,
        stepOrder,
        employeeProfile,
        reason: `${employeeProfile.name}ตรวจสอบไม่สำเร็จเนื่องจากข้อผิดพลาดทางเทคนิค กรุณาตรวจงานนี้ด้วยตัวเองก่อนตัดสินใจ`,
        gateOutputForAudit: null,
        steps,
      });
    }

    if (review.output.decision === "approved") {
      await completeMarketingWorkflowStep({
        workflowId: ctx.workflowId,
        stepOrder,
        outputJson: review.output,
      });

      steps.push({
        step: stepOrder - 1,
        title: stepTitle,
        purpose: "ตรวจสอบคุณภาพก่อนส่งต่อด่านถัดไป",
        assignedEmployeeKey: gateKey,
        assignedEmployeeName: employeeProfile.name,
        assignedEmployeeRole: employeeProfile.role,
        status: "completed",
        output: review.output,
        error: null,
      });

      return { kind: "passed" };
    }

    if (
      review.output.decision === "blocked" ||
      attemptCount >= MAX_GATE_ATTEMPTS
    ) {
      const reason =
        review.output.blockingIssues.join("; ") ||
        review.output.summary;

      return escalateGateToOwner({
        ctx,
        gateKey,
        stepOrder,
        employeeProfile,
        reason,
        gateOutputForAudit: review.output,
        steps,
      });
    }

    // revision_required, and attempts remain -- bounce back to the
    // targeted creative step(s), then retry this same gate.
    await markMarketingWorkflowStepRevisionRequested(
      ctx.workflowId,
      stepOrder,
      review.output,
    );

    previousDecisionNotes =
      review.output.notes.length > 0
        ? review.output.notes
        : [review.output.summary];

    for (const target of review.output.revisionTargets) {
      const newStepOrder = nextStepOrderRef.value;
      nextStepOrderRef.value += 1;

      const revisedResult = await rerunCreativeStepForRevision({
        ctx,
        employeeKey: target.employeeKey,
        instructions: target.instructions,
        newStepOrder,
        steps,
        markContentItemAsRevised: false,
      });

      steps.push(revisedResult);
    }

    attemptCount += 1;
    await retryMarketingWorkflowStepGate(ctx.workflowId, stepOrder);
  }
}

/**
 * Runs ด่านที่ 1-2-3 (เหนือ -> พลอย -> มะลิ) in order. Returns null once all
 * 3 have approved (caller proceeds to the existing Owner approval gate,
 * unchanged); returns a paused MarketingWorkflowResult if a gate escalated
 * to the Owner.
 */
async function runQaGatePipeline(
  ctx: ExecutionContext,
  steps: MarketingWorkflowStepResult[],
): Promise<MarketingWorkflowResult | null> {
  const highestKnownStepOrder = ctx.persistedSteps.reduce(
    (max, row) => Math.max(max, row.stepOrder),
    ctx.totalSteps + QA_GATE_EMPLOYEE_KEYS.length,
  );

  const nextStepOrderRef = { value: highestKnownStepOrder + 1 };
  const priorGateNotes: string[] = [];

  for (const gateKey of QA_GATE_EMPLOYEE_KEYS) {
    const outcome = await runSingleQaGate({
      ctx,
      gateKey,
      steps,
      priorGateNotes,
      nextStepOrderRef,
    });

    if (outcome.kind === "paused") {
      return outcome.result;
    }

    const passedResult = [...steps]
      .reverse()
      .find(
        (step) =>
          step.assignedEmployeeKey === gateKey &&
          step.status === "completed",
      );

    if (
      passedResult?.output &&
      typeof passedResult.output === "object"
    ) {
      const output = passedResult.output as {
        summary?: string;
      };

      if (output.summary) {
        priorGateNotes.push(`${gateKey}: ${output.summary}`);
      }
    }
  }

  return null;
}

// ---------------------------------------------------------------------------
// Single-pass Mali review -- replaces the ด่านที่ 1-2-3 pipeline above as the
// default (QA Department dissolved 2026-07-30). The functions above
// (runQaGatePipeline, runSingleQaGate, GATE_STEP_OFFSET) are kept fully
// intact and untouched -- to force every workflow back onto the old 3-gate
// pipeline, set env var MARKETING_QA_MODE=legacy_3_gate. A workflow that
// already has legacy gate step rows (started before this change, or not
// yet migrated) keeps using the pipeline it started with regardless of the
// env var, so this change can't strand an in-flight workflow -- see
// shouldUseLegacyQaPipeline() below.
// ---------------------------------------------------------------------------

const MALI_REVIEW_STEP_OFFSET = 1;

/**
 * Mirrors runSingleQaGate's control flow (review -> approved | revision
 * bounce-back | blocked/max-retries escalate) but for exactly one review
 * pass instead of iterating 3 gate keys. Resumable the same way: a
 * completed mali_review step in `steps` short-circuits, and a persisted
 * row sitting at waiting_approval (Owner already approved the escalation)
 * is marked passed without re-reviewing.
 */
async function runSingleMaliReview(args: {
  ctx: ExecutionContext;
  steps: MarketingWorkflowStepResult[];
  nextStepOrderRef: { value: number };
}): Promise<QaGateOutcome> {
  const { ctx, steps, nextStepOrderRef } = args;

  const gateKey: ReviewEscalationEmployeeKey = "mali_content_review";
  const stepOrder = ctx.totalSteps + MALI_REVIEW_STEP_OFFSET;
  const employeeProfile = getMarketingEmployee(gateKey);
  const stepTitle = `ตรวจสอบงานก่อนส่ง Owner: ${employeeProfile.name}`;

  const alreadyPassed = steps.find(
    (step) =>
      step.assignedEmployeeKey === gateKey &&
      step.status === "completed",
  );

  if (alreadyPassed) {
    return { kind: "passed" };
  }

  const persistedRow = ctx.persistedSteps.find(
    (row) => row.stepOrder === stepOrder,
  );

  if (persistedRow?.status === "waiting_approval") {
    await completeMarketingWorkflowStep({
      workflowId: ctx.workflowId,
      stepOrder,
      outputJson:
        persistedRow.outputJson ?? {
          decision: "approved",
          summary: "อนุมัติโดย Owner หลังตรวจเอง",
          notes: [],
          revisionTargets: [],
          blockingIssues: [],
        },
    });

    steps.push({
      step: stepOrder - 1,
      title: persistedRow.stepTitle,
      purpose: persistedRow.stepPurpose ?? "",
      assignedEmployeeKey: gateKey,
      assignedEmployeeName: persistedRow.employeeName,
      assignedEmployeeRole: persistedRow.employeeRole,
      status: "completed",
      output: persistedRow.outputJson,
      error: null,
    });

    return { kind: "passed" };
  }

  await createMarketingWorkflowStep({
    workflowId: ctx.workflowId,
    taskId: ctx.taskId,
    tenantId: ctx.tenantId,
    stepOrder,
    stepKey: gateKey,
    stepTitle,
    stepPurpose: "ตรวจสอบคุณภาพและความครบถ้วนก่อนส่งต่อ Owner",
    employeeKey: gateKey,
    employeeName: employeeProfile.name,
    employeeRole: employeeProfile.role,
  });

  let attemptCount = persistedRow?.attemptCount ?? 1;
  let previousDecisionNotes: string[] = [];

  for (;;) {
    await startMarketingWorkflowStep(ctx.workflowId, stepOrder);

    let review: Awaited<ReturnType<typeof runMaliContentReview>>;

    try {
      review = await runMaliContentReview({
        tenantId: ctx.tenantId,
        requestText: ctx.requestText,
        managerAnalysis: ctx.managerPlan.managerAnalysis,
        strategyBrief: getLatestStrategyBrief(steps),
        contentWriterOutput: getLatestContentWriterOutput(steps),
        imageCreatorOutput: getLatestImageCreatorOutput(steps),
        videoCreatorOutput: getLatestVideoCreatorOutput(steps),
        voiceNarratorOutput: getCompletedEmployeeOutput(
          steps,
          "voice_narrator",
        ),
        previousDecisionNotes,
        imageQaSummary: getLatestImageQaSummary(steps),
      });
    } catch (error) {
      console.error(
        `Mali review failed:`,
        getErrorMessage(error, "Unknown Mali review error"),
      );

      return escalateGateToOwner({
        ctx,
        gateKey,
        stepOrder,
        employeeProfile,
        reason: `${employeeProfile.name}ตรวจสอบไม่สำเร็จเนื่องจากข้อผิดพลาดทางเทคนิค กรุณาตรวจงานนี้ด้วยตัวเองก่อนตัดสินใจ`,
        gateOutputForAudit: null,
        steps,
      });
    }

    if (review.output.decision === "approved") {
      await completeMarketingWorkflowStep({
        workflowId: ctx.workflowId,
        stepOrder,
        outputJson: review.output,
      });

      steps.push({
        step: stepOrder - 1,
        title: stepTitle,
        purpose: "ตรวจสอบคุณภาพและความครบถ้วนก่อนส่งต่อ Owner",
        assignedEmployeeKey: gateKey,
        assignedEmployeeName: employeeProfile.name,
        assignedEmployeeRole: employeeProfile.role,
        status: "completed",
        output: review.output,
        error: null,
      });

      return { kind: "passed" };
    }

    if (
      review.output.decision === "blocked" ||
      attemptCount >= MAX_GATE_ATTEMPTS
    ) {
      const reason =
        review.output.blockingIssues.join("; ") || review.output.summary;

      return escalateGateToOwner({
        ctx,
        gateKey,
        stepOrder,
        employeeProfile,
        reason,
        gateOutputForAudit: review.output,
        steps,
      });
    }

    // revision_required, and attempts remain -- bounce back to the
    // targeted creative step(s), then retry this same review (never
    // restarts the whole pipeline).
    await markMarketingWorkflowStepRevisionRequested(
      ctx.workflowId,
      stepOrder,
      review.output,
    );

    previousDecisionNotes =
      review.output.notes.length > 0
        ? review.output.notes
        : [review.output.summary];

    for (const target of review.output.revisionTargets) {
      const newStepOrder = nextStepOrderRef.value;
      nextStepOrderRef.value += 1;

      const revisedResult = await rerunCreativeStepForRevision({
        ctx,
        employeeKey: target.employeeKey,
        instructions: target.instructions,
        newStepOrder,
        steps,
        markContentItemAsRevised: false,
      });

      steps.push(revisedResult);
    }

    attemptCount += 1;
    await retryMarketingWorkflowStepGate(ctx.workflowId, stepOrder);
  }
}

/**
 * True if this workflow must keep using the old ด่านที่ 1-2-3 pipeline:
 * either forced by env var, or it already has a persisted step row for one
 * of the 3 legacy gate keys (started before this change, or awaiting
 * Phase 3 migration) -- never silently switch an in-flight workflow onto a
 * pipeline shape it didn't start with.
 */
function shouldUseLegacyQaPipeline(ctx: ExecutionContext): boolean {
  const mode = process.env.MARKETING_QA_MODE?.trim();

  if (mode === "legacy_3_gate") {
    return true;
  }

  if (mode === "mali") {
    return false;
  }

  return ctx.persistedSteps.some((row) =>
    (QA_GATE_EMPLOYEE_KEYS as readonly string[]).includes(row.employeeKey),
  );
}

async function runContentReviewPipeline(
  ctx: ExecutionContext,
  steps: MarketingWorkflowStepResult[],
): Promise<MarketingWorkflowResult | null> {
  if (shouldUseLegacyQaPipeline(ctx)) {
    return runQaGatePipeline(ctx, steps);
  }

  const highestKnownStepOrder = ctx.persistedSteps.reduce(
    (max, row) => Math.max(max, row.stepOrder),
    ctx.totalSteps + MALI_REVIEW_STEP_OFFSET,
  );

  const outcome = await runSingleMaliReview({
    ctx,
    steps,
    nextStepOrderRef: { value: highestKnownStepOrder + 1 },
  });

  return outcome.kind === "paused" ? outcome.result : null;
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

    // Gate 1: pause for Owner plan/draft approval right before the first
    // production step (image or video generation) -- only for non-legacy
    // plans (a legacy publisher-gated plan already took the branch above
    // and never has planApprovalStepOrder set to this same value). Once
    // this step is completed, completedOrders short-circuits the loop
    // above on every future resume, so this can never re-fire for a step
    // already past this point.
    if (
      ctx.gateStepOrder === null &&
      storedStepOrder === ctx.planApprovalStepOrder
    ) {
      const gateOutcome = await passApprovalGate({
        ctx,
        approvalType: PLAN_APPROVAL_TYPE,
        stepOrder: storedStepOrder,
        title: `รออนุมัติแผน/ร่างเนื้อหาก่อนเริ่มผลิต: ${executionStep.title}`,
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

        // The system prompt's "follow the requested count" rule is
        // unenforced natural language -- retrieved Marketing Knowledge
        // about content mix (e.g. "include one Case Study") can nudge the
        // model to add an uninstructed extra item even on this first,
        // non-revision generation. When the Owner's own request text
        // states a count explicitly, enforce it in code instead of
        // trusting the model. See AGENTS.md bug report: an Owner who
        // explicitly asked for 3 items received 4.
        const requestedCount =
          parseRequestedContentCount(requestText);

        const enforcedItems = enforceRequestedContentCount(
          result.output.contentItems,
          requestedCount,
        );

        if (enforcedItems.length !== result.output.contentItems.length) {
          console.warn(
            `Content Writer produced ${result.output.contentItems.length} items for Workflow ${workflowId} but the Owner's request stated ${requestedCount} -- truncated to match.`,
          );

          result.output.contentItems = enforcedItems;
        }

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
            workflowId,
            requestText,
            managerAnalysis,
            executionStep,
            strategyBrief,
            contentWriterOutput,
          });

        // The dedicated vision QA check (qa-image-reviewer.ts) already
        // gave this image one retry and it still failed on factual
        // grounds -- go straight to the Owner instead of letting the
        // step read as a normal "completed" and flowing into the ด่าน
        // 1-2-3 pipeline (which can no longer act on image_creator
        // anyway, see AUTOMATED_GATE_REVISABLE_EMPLOYEE_KEYS). Reuses the
        // same escalation machinery a gate hitting MAX_GATE_ATTEMPTS
        // uses, attributed to พลอย since she's the one who actually
        // checked the image.
        if (result.qaEscalation) {
          const outcome = await escalateGateToOwner({
            ctx,
            gateKey: "ploy_review",
            stepOrder: storedStepOrder,
            employeeProfile: getMarketingEmployee("ploy_review"),
            reason: result.qaEscalation.reason,
            gateOutputForAudit: result,
            steps,
          });

          // escalateGateToOwner always returns "paused" -- it has no other
          // code path -- but the type is shared with runSingleQaGate's
          // outcome (which can be "passed"), so this narrows explicitly
          // rather than asserting.
          if (outcome.kind === "paused") {
            return outcome.result;
          }
        }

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
            imageCreatorOutput: getLatestImageCreatorOutput(steps),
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
    // No legacy `publisher` step in this plan (true for every plan the
    // Manager can generate post-Phase 2) -- run the content review before
    // the Owner ever sees this (single-pass Mali review by default since
    // 2026-07-30, or the old ด่านที่ 1-2-3 pipeline -- see
    // runContentReviewPipeline/shouldUseLegacyQaPipeline above). A
    // workflow created before the QA pipeline existed and still has a
    // `publisher` step takes the pre-existing path above (gateStepOrder
    // set to the publisher step) and never reaches here.
    const qaOutcome = await runContentReviewPipeline(ctx, steps);

    if (qaOutcome) {
      return qaOutcome;
    }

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
      planApprovalStepOrder:
        findPlanApprovalStepOrder(managerPlan),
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

/**
 * Exported (unlike the rest of this module's internals) so
 * requestQaGateRevisionForApproval's caller can resume a workflow directly
 * without going through runMarketingWorkflow()'s top-level dispatcher --
 * that dispatcher's "already running" guard exists to catch a genuinely
 * concurrent duplicate call, but requestQaGateRevisionForApproval's own
 * creative-step reruns (via rerunCreativeStepForRevision ->
 * startMarketingWorkflowStep) already stamp this same workflow row
 * 'running' as an unrelated side effect before this point is ever reached,
 * which would make that guard misfire on every single call. Approval
 * status (checked below) is what actually proves it's safe to resume, not
 * marketing_workflows.status.
 */
export async function resumeMarketingWorkflow(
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
      planApprovalStepOrder:
        findPlanApprovalStepOrder(managerPlan),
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

/**
 * Called by the shared Approvals API when an Owner responds to a QA-gate
 * escalation ("ต้องตรวจเอง: ...") by asking for a revision instead of
 * approving it through as-is or rejecting it outright. Mirrors the
 * automatic revision_required bounce-back a QA gate does on its own
 * (rerunCreativeStepForRevision + retryMarketingWorkflowStepGate), except
 * the instructions come from the Owner's decisionNote instead of the
 * gate's own AI review, and the target isn't a single AI-picked
 * employeeKey -- it's every creative step that has produced output in this
 * workflow so far. A one-box Owner note can legitimately span more than
 * one team in the same escalation (e.g. a missing price is
 * content_writer's fix, an unconfirmed brand logo is image_creator's), and
 * there's no per-team breakdown for the Owner to pick from, so all of them
 * get the same guidance rather than guessing which single team it was
 * "really" about.
 *
 * Leaves the escalated gate step at 'running' with attempt_count bumped
 * (retryMarketingWorkflowStepGate) so the caller's subsequent
 * runMarketingWorkflow() resume re-reviews it via the same AI gate review
 * used everywhere else -- including the existing MAX_GATE_ATTEMPTS check,
 * so a gate that still isn't satisfied lands back on the Owner's approval
 * queue again instead of silently retrying forever. Deliberately does NOT
 * add a separate cap on Owner-triggered attempts: unlike the automatic
 * bounce-back loop (which needed MAX_GATE_ATTEMPTS to stop an unattended
 * AI-to-AI cycle), every additional round here already requires the Owner
 * to read the escalation and click again, so there's no runaway-automation
 * risk to cap.
 */
export async function requestQaGateRevisionForApproval(
  input: {
    workflowId: number;
    guidance: string;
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

  const { workflow, steps: persistedSteps } = withSteps;

  const waitingStep = persistedSteps.find(
    (row) => row.status === "waiting_approval",
  );

  if (!waitingStep) {
    throw new Error(
      `Marketing Workflow ${input.workflowId} has no step waiting for approval`,
    );
  }

  if (!isQaGateEmployeeKey(waitingStep.employeeKey)) {
    throw new Error(
      `Marketing Workflow ${input.workflowId}'s pending approval is not a QA gate escalation`,
    );
  }

  const managerPlan =
    workflow.managerAnalysis as MarketingManagerPlan | null;

  if (!managerPlan) {
    throw new Error(
      `Marketing Workflow ${input.workflowId} is missing its Manager Analysis snapshot`,
    );
  }

  const { seedSteps } = buildSeedState(persistedSteps);

  const targets = GATE_REVISABLE_EMPLOYEE_KEYS.filter(
    (employeeKey) =>
      seedSteps.some(
        (step) =>
          step.assignedEmployeeKey === employeeKey &&
          step.status === "completed",
      ),
  );

  if (targets.length === 0) {
    throw new Error(
      `Marketing Workflow ${input.workflowId} has no creative step to send back for revision`,
    );
  }

  const ctx: ExecutionContext = {
    workflowId: workflow.id,
    taskId: workflow.taskId,
    tenantId: workflow.tenantId,
    knowledgeBaseId: workflow.knowledgeBaseId,
    requestText: workflow.requestText,
    managerPlan,
    totalSteps: workflow.totalSteps,
    seedSteps,
    completedOrders: new Set(),
    gateStepOrder: findGateStepOrder(managerPlan),
    planApprovalStepOrder:
      findPlanApprovalStepOrder(managerPlan),
    persistedSteps,
  };

  await markMarketingWorkflowStepRevisionRequested(
    workflow.id,
    waitingStep.stepOrder,
    {
      decision: "revision_required",
      summary: input.guidance,
      notes: [input.guidance],
      revisionTargets: targets.map((employeeKey) => ({
        employeeKey,
        instructions: input.guidance,
      })),
      blockingIssues: [],
      requestedBy: "owner",
    },
  );

  const steps = [...seedSteps];

  let nextStepOrder =
    persistedSteps.reduce(
      (max, row) => Math.max(max, row.stepOrder),
      0,
    ) + 1;

  for (const employeeKey of targets) {
    const revisedResult = await rerunCreativeStepForRevision({
      ctx,
      employeeKey,
      instructions: input.guidance,
      newStepOrder: nextStepOrder,
      steps,
      markContentItemAsRevised: true,
    });

    steps.push(revisedResult);
    nextStepOrder += 1;
  }

  await retryMarketingWorkflowStepGate(
    workflow.id,
    waitingStep.stepOrder,
  );
}

/**
 * Shared setup for the per-card image/video revision functions below --
 * loads everything both need (managerPlan, the original execution-plan
 * step for the target employeeKey, and the latest completed
 * strategyBrief/contentWriterOutput) so each of the two callers only has
 * to deal with what's actually different between images and videos.
 */
async function loadContentCardRevisionContext(
  workflowId: number,
  employeeKey: "image_creator" | "video_creator",
): Promise<{
  workflow: StoredMarketingWorkflow;
  persistedSteps: StoredMarketingWorkflowStep[];
  managerPlan: MarketingManagerPlan;
  originalStep: MarketingExecutionStep;
  strategyBrief: ContentStrategistStrategyBrief;
  contentWriterOutput: ContentWriterOutput;
}> {
  const withSteps = await getMarketingWorkflowById(workflowId);

  if (!withSteps) {
    throw new Error(
      `Marketing Workflow ${workflowId} not found`,
    );
  }

  const { workflow, steps: persistedSteps } = withSteps;

  const managerPlan =
    workflow.managerAnalysis as MarketingManagerPlan | null;

  if (!managerPlan) {
    throw new Error(
      `Marketing Workflow ${workflowId} is missing its Manager Analysis snapshot`,
    );
  }

  const originalStep = managerPlan.executionPlan.find(
    (step) => step.assignedEmployeeKey === employeeKey,
  );

  if (!originalStep) {
    throw new Error(
      `Marketing Workflow ${workflowId} has no ${employeeKey} step to revise`,
    );
  }

  const { seedSteps } = buildSeedState(persistedSteps);

  const strategyBrief = getLatestStrategyBrief(seedSteps);
  const contentWriterOutput =
    getLatestContentWriterOutput(seedSteps);

  if (!strategyBrief || !contentWriterOutput) {
    throw new Error(
      `Marketing Workflow ${workflowId} has no Content Writer output to revise against`,
    );
  }

  return {
    workflow,
    persistedSteps,
    managerPlan,
    originalStep,
    strategyBrief,
    contentWriterOutput,
  };
}

/**
 * Revises exactly one Image asset for a single content card (see
 * reviseImageItem in image-creator.ts), independent of the whole-batch
 * "ส่งกลับให้แก้" QA-gate mechanism -- this is the Owner directly fixing
 * one piece of one card, so it never touches workflow_approvals or
 * retries/resumes the QA gate pipeline at all. On failure, saves a
 * 'failed' step row for the audit trail and rethrows immediately -- no
 * automatic retry (the deadlock bug earlier in this file was exactly the
 * cost of an automatic path silently fighting itself; a failure here must
 * surface to the Owner, not loop).
 */
export async function reviseContentCardImage(input: {
  workflowId: number;
  contentSequence: number;
  instructions: string;
}): Promise<void> {
  const {
    workflow,
    persistedSteps,
    managerPlan,
    originalStep,
    strategyBrief,
    contentWriterOutput,
  } = await loadContentCardRevisionContext(
    input.workflowId,
    "image_creator",
  );

  const { seedSteps } = buildSeedState(persistedSteps);
  const imageCreatorOutput =
    getLatestImageCreatorOutput(seedSteps);

  if (!imageCreatorOutput) {
    throw new Error(
      `Marketing Workflow ${input.workflowId} has no Image plan to revise yet`,
    );
  }

  const targetAsset = imageCreatorOutput.assets.find(
    (asset) =>
      asset.contentSequence === input.contentSequence,
  );

  const targetContentItem =
    contentWriterOutput.contentItems.find(
      (item) => item.sequence === input.contentSequence,
    );

  if (!targetAsset || !targetContentItem) {
    throw new Error(
      `Marketing Workflow ${input.workflowId} has no Image asset for content sequence ${input.contentSequence}`,
    );
  }

  const siblingAssets = imageCreatorOutput.assets.filter(
    (asset) =>
      asset.contentSequence !== input.contentSequence,
  );

  const newStepOrder =
    persistedSteps.reduce(
      (max, row) => Math.max(max, row.stepOrder),
      0,
    ) + 1;

  await createMarketingWorkflowStep({
    workflowId: workflow.id,
    taskId: workflow.taskId,
    tenantId: workflow.tenantId,
    stepOrder: newStepOrder,
    stepKey: `image_creator_card_revision_${newStepOrder}`,
    stepTitle: originalStep.title,
    stepPurpose: originalStep.purpose,
    employeeKey: "image_creator",
    employeeName: originalStep.assignedEmployeeName,
    employeeRole: originalStep.assignedEmployeeRole,
    inputJson: {
      revisionFeedback: input.instructions,
      contentSequence: input.contentSequence,
    },
  });

  await startMarketingWorkflowStep(
    workflow.id,
    newStepOrder,
  );

  let result: MarketingWorkflowStepResult;

  try {
    const revision = await reviseImageItem({
      tenantId: workflow.tenantId,
      workflowId: workflow.id,
      requestText: workflow.requestText,
      managerAnalysis: managerPlan.managerAnalysis,
      strategyBrief,
      targetContentItem,
      targetAsset,
      siblingAssets,
      revisionNote: input.instructions,
    });

    const mergedOutput: ImageCreatorOutput = {
      ...imageCreatorOutput,
      assets: imageCreatorOutput.assets.map((asset) =>
        asset.contentSequence ===
        input.contentSequence
          ? revision.asset
          : asset,
      ),
    };

    result = createStepResult(originalStep, "completed", {
      employee: {
        key: "image_creator",
        name: originalStep.assignedEmployeeName,
        role: originalStep.assignedEmployeeRole,
      },
      task: {
        step: originalStep.step,
        title: originalStep.title,
        purpose: originalStep.purpose,
      },
      output: mergedOutput,
      generation: revision.generation,
    });
  } catch (error) {
    result = createStepResult(
      originalStep,
      "failed",
      null,
      getErrorMessage(
        error,
        "Unknown Image Creator revision error",
      ),
    );

    await saveStepResult(
      workflow.id,
      newStepOrder,
      result,
    );

    throw error;
  }

  await saveStepResult(
    workflow.id,
    newStepOrder,
    result,
  );

  await resetContentItemApprovalStatus(
    workflow.id,
    input.contentSequence,
  );
}

/**
 * Same as reviseContentCardImage, for Video assets (see reviseVideoItem in
 * video-creator.ts).
 */
export async function reviseContentCardVideo(input: {
  workflowId: number;
  contentSequence: number;
  instructions: string;
}): Promise<void> {
  const {
    workflow,
    persistedSteps,
    managerPlan,
    originalStep,
    strategyBrief,
    contentWriterOutput,
  } = await loadContentCardRevisionContext(
    input.workflowId,
    "video_creator",
  );

  const { seedSteps } = buildSeedState(persistedSteps);
  const videoCreatorOutput =
    getLatestVideoCreatorOutput(seedSteps);

  if (!videoCreatorOutput) {
    throw new Error(
      `Marketing Workflow ${input.workflowId} has no Video plan to revise yet`,
    );
  }

  const targetAsset = videoCreatorOutput.assets.find(
    (asset) =>
      asset.contentSequence === input.contentSequence,
  );

  const targetContentItem =
    contentWriterOutput.contentItems.find(
      (item) => item.sequence === input.contentSequence,
    );

  if (!targetAsset || !targetContentItem) {
    throw new Error(
      `Marketing Workflow ${input.workflowId} has no Video asset for content sequence ${input.contentSequence}`,
    );
  }

  const siblingAssets = videoCreatorOutput.assets.filter(
    (asset) =>
      asset.contentSequence !== input.contentSequence,
  );

  const newStepOrder =
    persistedSteps.reduce(
      (max, row) => Math.max(max, row.stepOrder),
      0,
    ) + 1;

  await createMarketingWorkflowStep({
    workflowId: workflow.id,
    taskId: workflow.taskId,
    tenantId: workflow.tenantId,
    stepOrder: newStepOrder,
    stepKey: `video_creator_card_revision_${newStepOrder}`,
    stepTitle: originalStep.title,
    stepPurpose: originalStep.purpose,
    employeeKey: "video_creator",
    employeeName: originalStep.assignedEmployeeName,
    employeeRole: originalStep.assignedEmployeeRole,
    inputJson: {
      revisionFeedback: input.instructions,
      contentSequence: input.contentSequence,
    },
  });

  await startMarketingWorkflowStep(
    workflow.id,
    newStepOrder,
  );

  let result: MarketingWorkflowStepResult;

  try {
    const revision = await reviseVideoItem({
      tenantId: workflow.tenantId,
      requestText: workflow.requestText,
      managerAnalysis: managerPlan.managerAnalysis,
      strategyBrief,
      targetContentItem,
      targetAsset,
      siblingAssets,
      revisionNote: input.instructions,
    });

    const mergedOutput: VideoCreatorOutput = {
      ...videoCreatorOutput,
      assets: videoCreatorOutput.assets.map((asset) =>
        asset.contentSequence ===
        input.contentSequence
          ? revision.asset
          : asset,
      ),
    };

    result = createStepResult(originalStep, "completed", {
      employee: {
        key: "video_creator",
        name: originalStep.assignedEmployeeName,
        role: originalStep.assignedEmployeeRole,
      },
      task: {
        step: originalStep.step,
        title: originalStep.title,
        purpose: originalStep.purpose,
      },
      output: mergedOutput,
      generation: revision.generation,
    });
  } catch (error) {
    result = createStepResult(
      originalStep,
      "failed",
      null,
      getErrorMessage(
        error,
        "Unknown Video Creator revision error",
      ),
    );

    await saveStepResult(
      workflow.id,
      newStepOrder,
      result,
    );

    throw error;
  }

  await saveStepResult(
    workflow.id,
    newStepOrder,
    result,
  );

  await resetContentItemApprovalStatus(
    workflow.id,
    input.contentSequence,
  );
}

/**
 * Approves exactly one content card. Once every card in the workflow is
 * approved this way, automatically completes the whole batch through the
 * exact same path the single whole-batch "อนุมัติ" button already uses
 * (approveApprovalRequest + resumeMarketingWorkflow) -- per-card approval
 * doesn't invent a new completion mechanism, it just defers to the
 * existing one once its trigger condition (every card signed off) is met.
 * Returns whether that full-batch completion actually fired, so the API
 * route can tell the Owner what happened.
 *
 * resumeMarketingWorkflow is intentionally NOT awaited here -- it can run
 * several sequential AI calls (QA gates, each able to retry creative steps)
 * and used to run fully inside this one HTTP request, which is what left
 * the Owner's "อนุมัติ" button stuck on "กำลังอนุมัติ..." for minutes on the
 * last card of a batch. It's scheduled via `after()` instead, so the
 * response (and the button) resolves as soon as this card's own approval
 * is committed; the task detail page already reflects "in progress" for
 * the remaining pipeline via getUnifiedTaskStatus while it finishes.
 */
export async function approveContentCard(
  itemId: number,
): Promise<{
  workflowCompleted: boolean;
}> {
  const item = await approveContentItem(itemId);

  const allApproved = await areAllContentItemsApproved(
    item.workflowId,
  );

  if (!allApproved) {
    return { workflowCompleted: false };
  }

  const pendingApproval = await checkWorkflowApprovalStatus(
    {
      workflowType: MARKETING_WORKFLOW_TYPE,
      workflowId: item.workflowId,
    },
  );

  if (!pendingApproval || pendingApproval.status !== "pending") {
    // Every card is approved but there's no pending gate waiting on the
    // Owner right now (e.g. approved twice in a race, or nothing was ever
    // actually gating this workflow) -- nothing further to do.
    return { workflowCompleted: false };
  }

  await approveApprovalRequest({
    approvalId: pendingApproval.id,
    tenantId: item.tenantId,
    decisionBy: "Owner",
  });

  const workflowId = item.workflowId;
  const taskId = item.taskId;

  after(async () => {
    try {
      const workflow = await resumeMarketingWorkflow(
        workflowId,
      );

      if (
        workflow.status === "completed" ||
        workflow.status === "completed_with_errors"
      ) {
        const contentItems =
          await getContentItemsForWorkflow(workflowId);

        await appendFileDeliveryMessage({
          taskId,
          contentItemCount: contentItems.length,
        });
      }
    } catch (error) {
      // resumeMarketingWorkflow already persists the failure onto the
      // Workflow row itself (marketing_workflows.status = 'failed') --
      // nothing else can act on this error since the request that
      // triggered it has already responded, so just log it.
      console.error(
        `Background resume of Marketing Workflow ${workflowId} failed:`,
        error,
      );
    }
  });

  return { workflowCompleted: true };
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

    // A prior run of this exact Workflow crashed mid-pipeline (e.g. an AI
    // call threw after the Owner had already approved) -- resume from its
    // last checkpoint instead of silently starting a second, empty
    // Workflow row for the same task that would permanently orphan the
    // first one's already-approved content. See AGENTS.md bug report:
    // this is what let a stuck-approval failure look like total data loss.
    if (workflow.status === "failed") {
      return await resumeMarketingWorkflow(
        workflow.id,
      );
    }
  }

  return await startNewMarketingWorkflow(input);
}
