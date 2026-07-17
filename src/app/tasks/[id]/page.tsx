import Link from "next/link";
import { notFound } from "next/navigation";

import ApprovalCard from "@/components/tasks/ApprovalCard";
import MainLayout from "@/components/layout/MainLayout";
import DownloadContentButton from "@/components/marketing/DownloadContentButton";
import ManagerAssignControl from "@/components/tasks/ManagerAssignControl";
import type { Manager } from "@/components/tasks/ManagerPicker";
import TaskStatusBadge, {
  type TaskStatus,
} from "@/components/tasks/TaskStatusBadge";
import TaskStatusControl from "@/components/tasks/TaskStatusControl";
import TaskTechnicalDetails from "@/components/tasks/TaskTechnicalDetails";
import PageHeader from "@/components/ui/PageHeader";
import { listApprovals, type WorkflowApproval } from "@/lib/approvals";
import { getContentItemsForWorkflow } from "@/lib/content-items-store";
import type { ContentWriterOutput } from "@/lib/content-writer";
import { db } from "@/lib/db";
import type { ImageCreatorOutput } from "@/lib/image-creator";
import {
  getLatestCompletedStepOutput,
  getStrategyBrief,
} from "@/lib/marketing-content-preview";
import { getMarketingWorkflowById } from "@/lib/marketing-workflow-store";
import { parseTaskDescription } from "@/lib/task-description";
import type { VideoCreatorOutput } from "@/lib/video-creator";

export const dynamic = "force-dynamic";

type Task = {
  id: number;
  tenant_id: number;
  tenant_name: string;
  title: string;
  description: string | null;
  status: TaskStatus;
  manager_id: number | null;
  source: "secretary_mali" | "manual";
  created_at: string;
  updated_at: string;
};

type PageProps = {
  params: Promise<{
    id: string;
  }>;
};

async function getTask(taskId: number): Promise<Task | null> {
  const result = await db.query<Task>(
    `
      SELECT
        tasks.id,
        tasks.tenant_id,
        tenants.tenant_name,
        tasks.title,
        tasks.description,
        tasks.status,
        tasks.manager_id,
        tasks.source,
        tasks.created_at,
        tasks.updated_at
      FROM tasks
      JOIN tenants ON tenants.id = tasks.tenant_id
      WHERE tasks.id = $1
      LIMIT 1;
    `,
    [taskId],
  );

  return result.rows[0] ?? null;
}

async function getPendingApproval(
  taskId: number,
): Promise<WorkflowApproval | null> {
  const approvals = await listApprovals({
    taskId,
    status: "pending",
    limit: 1,
  });

  return approvals[0] ?? null;
}

type TaskMarketingWorkflow = {
  id: number;
  status: string;
  error: string | null;
};

async function getMarketingWorkflowForTask(
  taskId: number,
): Promise<TaskMarketingWorkflow | null> {
  const result = await db.query<{
    id: string;
    status: string;
    error: string | null;
  }>(
    `
      SELECT id, status, error
      FROM marketing_workflows
      WHERE task_id = $1
      ORDER BY created_at DESC
      LIMIT 1;
    `,
    [taskId],
  );

  const row = result.rows[0];

  if (!row) {
    return null;
  }

  return {
    id: Number(row.id),
    status: row.status,
    error: row.error,
  };
}

type MarketingWorkflowContent = {
  contentWriter: { employeeName: string; output: ContentWriterOutput } | null;
  imageCreator: { employeeName: string; output: ImageCreatorOutput } | null;
  videoCreator: { employeeName: string; output: VideoCreatorOutput } | null;
  publishTarget: string | null;
};

async function getMarketingWorkflowContent(
  workflowId: number,
): Promise<MarketingWorkflowContent | null> {
  const workflowWithSteps = await getMarketingWorkflowById(workflowId);

  if (!workflowWithSteps) {
    return null;
  }

  const { steps } = workflowWithSteps;

  const contentWriterFromStep =
    getLatestCompletedStepOutput<ContentWriterOutput>(
      steps,
      "content_writer",
    );

  // content_items is the live, per-item-revisable source of truth --
  // downloads should reflect it, not the one-time step snapshot.
  const contentItems = await getContentItemsForWorkflow(workflowId);

  const contentWriter =
    contentItems.length > 0
      ? {
          employeeName:
            contentWriterFromStep?.employeeName ?? "Content Writer",
          output: {
            ...(contentWriterFromStep?.output ?? {
              writingDirection: "",
              brandVoiceApproach: "",
              imageHandoffNotes: [],
              videoHandoffNotes: [],
              publisherReviewNotes: [],
              assumptions: [],
              missingInformation: [],
            }),
            contentItems: contentItems.map(
              (item) => item.contentJson,
            ),
          },
        }
      : contentWriterFromStep;

  return {
    contentWriter,
    imageCreator: getLatestCompletedStepOutput<ImageCreatorOutput>(
      steps,
      "image_creator",
    ),
    videoCreator: getLatestCompletedStepOutput<VideoCreatorOutput>(
      steps,
      "video_creator",
    ),
    publishTarget: getStrategyBrief(steps)?.channelStrategy ?? null,
  };
}

async function getManagers(tenantId: number): Promise<Manager[]> {
  const result = await db.query<Manager>(
    `
      SELECT id, name, role
      FROM managers
      WHERE tenant_id = $1
        AND status = 'active'
      ORDER BY name ASC;
    `,
    [tenantId],
  );

  return result.rows;
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat("th-TH", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Bangkok",
  }).format(new Date(value));
}

export default async function TaskDetailPage({
  params,
}: PageProps) {
  const { id } = await params;
  const taskId = Number(id);

  if (!Number.isInteger(taskId) || taskId <= 0) {
    notFound();
  }

  const task = await getTask(taskId);

  if (!task) {
    notFound();
  }

  const managers = await getManagers(task.tenant_id);
  const pendingApproval = await getPendingApproval(task.id);
  const marketingWorkflow = await getMarketingWorkflowForTask(
    task.id,
  );
  const marketingWorkflowContent = marketingWorkflow
    ? await getMarketingWorkflowContent(marketingWorkflow.id)
    : null;
  const hasDownloadableContent =
    marketingWorkflowContent?.contentWriter ||
    marketingWorkflowContent?.imageCreator ||
    marketingWorkflowContent?.videoCreator;
  const { visibleText: taskDescription, technicalDetails } =
    parseTaskDescription(task.description);

  return (
    <MainLayout>
      <div className="min-h-full bg-slate-100 px-6 py-8 lg:px-8">
        <div className="mx-auto max-w-5xl">
          <Link
            href="/tasks"
            className="text-sm font-bold text-emerald-700 hover:text-emerald-900"
          >
            ← Back to Tasks
          </Link>

          <div className="mt-5 flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between">
            <PageHeader
              eyebrow={`${task.tenant_name} · Task Engine`}
              title={task.title}
              description={taskDescription}
            />

            <div className="flex items-center gap-3">
              <TaskStatusBadge status={task.status} />

              <span className="inline-flex rounded-full bg-slate-100 px-2.5 py-1 text-xs font-bold uppercase text-slate-700">
                {task.source === "secretary_mali"
                  ? "Mali"
                  : "Manual"}
              </span>
            </div>
          </div>

          {pendingApproval ? (
            <div className="mt-6">
              <ApprovalCard approval={pendingApproval} />
            </div>
          ) : null}

          {!pendingApproval && marketingWorkflow ? (
            <div
              className={[
                "mt-6 rounded-2xl border px-6 py-5",
                marketingWorkflow.status === "rejected"
                  ? "border-red-200 bg-red-50"
                  : "border-emerald-200 bg-emerald-50",
              ].join(" ")}
            >
              {marketingWorkflow.status === "rejected" ? (
                <>
                  <p className="text-sm font-bold text-red-900">
                    ถูกปฏิเสธ — งานนี้ยังไม่ได้ดำเนินการต่อ
                  </p>

                  {marketingWorkflow.error ? (
                    <p className="mt-2 text-sm text-red-800">
                      เหตุผล: {marketingWorkflow.error}
                    </p>
                  ) : null}

                  <p className="mt-3 text-xs text-red-700">
                    ระบบยังไม่รองรับการแก้ไขอัตโนมัติจากเหตุผลนี้ในตอนนี้
                    — หากต้องการให้ทีมดำเนินการต่อ กรุณาฝากคำขอใหม่กับมะลิ
                  </p>
                </>
              ) : (
                <p className="text-sm font-bold text-emerald-900">
                  งานนี้ผูกกับ Marketing Workflow —
                  ดูผลงานที่สร้างจริงได้ที่นี่
                </p>
              )}

              <div className="mt-3 flex flex-wrap items-center gap-4">
                <Link
                  href={`/marketing/workflows/${marketingWorkflow.id}`}
                  className={[
                    "text-sm font-bold underline",
                    marketingWorkflow.status === "rejected"
                      ? "text-red-900 hover:text-red-950"
                      : "text-emerald-800 hover:text-emerald-950",
                  ].join(" ")}
                >
                  ดูรายละเอียด Marketing Workflow →
                </Link>

                {hasDownloadableContent && marketingWorkflowContent ? (
                  <DownloadContentButton
                    taskTitle={task.title}
                    workflowId={marketingWorkflow.id}
                    contentWriter={marketingWorkflowContent.contentWriter}
                    imageCreator={marketingWorkflowContent.imageCreator}
                    videoCreator={marketingWorkflowContent.videoCreator}
                    publishTarget={marketingWorkflowContent.publishTarget}
                  />
                ) : null}
              </div>
            </div>
          ) : null}

          <div className="mt-6 grid gap-6 lg:grid-cols-3">
            <section className="lg:col-span-2 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
              <div className="border-b border-slate-200 px-6 py-5">
                <h2 className="text-lg font-bold text-slate-950">
                  Details
                </h2>
              </div>

              <dl className="space-y-4 px-6 py-5">
                <div>
                  <dt className="text-xs font-bold uppercase tracking-wider text-slate-500">
                    Description
                  </dt>

                  <dd className="mt-1 whitespace-pre-wrap text-sm leading-6 text-slate-800">
                    {taskDescription}
                  </dd>

                  {technicalDetails ? (
                    <TaskTechnicalDetails
                      details={technicalDetails}
                    />
                  ) : null}
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <dt className="text-xs font-bold uppercase tracking-wider text-slate-500">
                      Created
                    </dt>

                    <dd className="mt-1 text-sm font-semibold text-slate-800">
                      {formatDate(task.created_at)}
                    </dd>
                  </div>

                  <div>
                    <dt className="text-xs font-bold uppercase tracking-wider text-slate-500">
                      Updated
                    </dt>

                    <dd className="mt-1 text-sm font-semibold text-slate-800">
                      {formatDate(task.updated_at)}
                    </dd>
                  </div>
                </div>
              </dl>
            </section>

            <div className="space-y-6">
              {pendingApproval ? null : (
                <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
                  <div className="border-b border-slate-200 px-6 py-5">
                    <h2 className="text-lg font-bold text-slate-950">
                      Status
                    </h2>
                  </div>

                  <div className="px-6 py-5">
                    <TaskStatusControl
                      taskId={task.id}
                      currentStatus={task.status}
                    />
                  </div>
                </section>
              )}

              <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
                <div className="border-b border-slate-200 px-6 py-5">
                  <h2 className="text-lg font-bold text-slate-950">
                    Assign Manager
                  </h2>
                </div>

                <div className="px-6 py-5">
                  <ManagerAssignControl
                    taskId={task.id}
                    tenantId={task.tenant_id}
                    managers={managers}
                    currentManagerId={task.manager_id}
                  />
                </div>
              </section>
            </div>
          </div>
        </div>
      </div>
    </MainLayout>
  );
}
