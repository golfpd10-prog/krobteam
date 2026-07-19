import Link from "next/link";
import { notFound } from "next/navigation";

import MainLayout from "@/components/layout/MainLayout";
import {
  ContentPreview,
  ImagePlanPreview,
  VideoPlanPreview,
} from "@/components/marketing/ContentOutputPreview";
import ContentItemsPreview from "@/components/marketing/ContentItemsPreview";
import DownloadContentButton from "@/components/marketing/DownloadContentButton";
import StepTechnicalOutput from "@/components/marketing/StepTechnicalOutput";
import PageHeader from "@/components/ui/PageHeader";
import StatusBadge from "@/components/ui/StatusBadge";
import { listApprovals } from "@/lib/approvals";
import type { ContentWriterOutput } from "@/lib/content-writer";
import { getContentItemsForWorkflow } from "@/lib/content-items-store";
import { db } from "@/lib/db";
import type { ImageCreatorOutput } from "@/lib/image-creator";
import {
  getLatestCompletedStepOutput,
  getStrategyBrief,
} from "@/lib/marketing-content-preview";
import {
  getMarketingWorkflowById,
  type StoredMarketingWorkflowStep,
} from "@/lib/marketing-workflow-store";
import type { VideoCreatorOutput } from "@/lib/video-creator";

export const dynamic = "force-dynamic";

type PageProps = {
  params: Promise<{
    id: string;
  }>;
};

type TaskRow = {
  id: number;
  title: string;
  tenant_name: string;
};

const WORKFLOW_STATUS_LABELS: Record<string, string> = {
  pending: "Pending",
  running: "Running",
  waiting_approval: "Waiting Approval",
  completed: "Completed",
  completed_with_errors: "Completed (Errors)",
  failed: "Failed",
  rejected: "Rejected",
  cancelled: "Cancelled",
};

const STEP_STATUS_LABELS: Record<string, string> = {
  pending: "Pending",
  running: "Running",
  waiting_approval: "Waiting Approval",
  completed: "Completed",
  blocked: "Blocked",
  failed: "Failed",
  cancelled: "Cancelled",
};

const APPROVAL_STATUS_LABELS: Record<string, string> = {
  pending: "Pending",
  approved: "Approved",
  rejected: "Rejected",
  cancelled: "Cancelled",
  expired: "Expired",
};

async function getTask(taskId: number): Promise<TaskRow | null> {
  const result = await db.query<TaskRow>(
    `
      SELECT
        tasks.id,
        tasks.title,
        tenants.tenant_name
      FROM tasks
      JOIN tenants ON tenants.id = tasks.tenant_id
      WHERE tasks.id = $1
      LIMIT 1;
    `,
    [taskId],
  );

  return result.rows[0] ?? null;
}

function formatDate(value: string | null): string {
  if (!value) {
    return "—";
  }

  return new Intl.DateTimeFormat("th-TH", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Bangkok",
  }).format(new Date(value));
}

function formatDuration(
  startedAt: string | null,
  completedAt: string | null,
): string {
  if (!startedAt || !completedAt) {
    return "—";
  }

  const totalSeconds = Math.round(
    (new Date(completedAt).getTime() -
      new Date(startedAt).getTime()) /
      1000,
  );

  if (totalSeconds < 0) {
    return "—";
  }

  if (totalSeconds < 60) {
    return `${totalSeconds}s`;
  }

  if (totalSeconds < 3600) {
    const minutes = Math.floor(totalSeconds / 60);
    const remainingSeconds = totalSeconds % 60;

    return `${minutes}m ${remainingSeconds}s`;
  }

  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);

  return `${hours}h ${minutes}m`;
}

function StepCard({
  step,
}: {
  step: StoredMarketingWorkflowStep;
}) {
  return (
    <article className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs font-bold uppercase tracking-wider text-emerald-600">
            Step {step.stepOrder} · {step.employeeRole}
          </p>

          <h3 className="mt-1 text-base font-bold text-slate-950">
            {step.stepTitle}
          </h3>

          <p className="mt-1 text-sm text-slate-600">
            {step.employeeName}
            {step.stepPurpose ? ` · ${step.stepPurpose}` : ""}
          </p>
        </div>

        <StatusBadge
          status={
            STEP_STATUS_LABELS[step.status] ?? step.status
          }
        />
      </div>

      <dl className="mt-4 grid gap-3 sm:grid-cols-3">
        <div>
          <dt className="text-xs font-bold uppercase tracking-wider text-slate-500">
            Started
          </dt>
          <dd className="mt-1 text-sm font-semibold text-slate-800">
            {formatDate(step.startedAt)}
          </dd>
        </div>

        <div>
          <dt className="text-xs font-bold uppercase tracking-wider text-slate-500">
            Finished
          </dt>
          <dd className="mt-1 text-sm font-semibold text-slate-800">
            {formatDate(step.completedAt)}
          </dd>
        </div>

        <div>
          <dt className="text-xs font-bold uppercase tracking-wider text-slate-500">
            Processing Time
          </dt>
          <dd className="mt-1 text-sm font-semibold text-slate-800">
            {formatDuration(step.startedAt, step.completedAt)}
          </dd>
        </div>
      </dl>

      {step.error ? (
        <p className="mt-4 rounded-lg bg-red-50 px-3 py-2 text-sm font-semibold text-red-700">
          {step.error}
        </p>
      ) : null}

      <StepTechnicalOutput outputJson={step.outputJson} />
    </article>
  );
}

export default async function MarketingWorkflowDetailPage({
  params,
}: PageProps) {
  const { id } = await params;
  const workflowId = Number(id);

  if (!Number.isInteger(workflowId) || workflowId <= 0) {
    notFound();
  }

  const workflowWithSteps =
    await getMarketingWorkflowById(workflowId);

  if (!workflowWithSteps) {
    notFound();
  }

  const { workflow, steps } = workflowWithSteps;

  const task = await getTask(workflow.taskId);

  if (!task) {
    notFound();
  }

  const approvals = await listApprovals({
    taskId: workflow.taskId,
  });

  const latestApproval =
    approvals.find(
      (approval) =>
        approval.workflowType === "marketing_workflow" &&
        approval.workflowId === workflow.id,
    ) ?? null;

  const totalProcessingTime = formatDuration(
    workflow.startedAt,
    workflow.completedAt,
  );

  const contentWriterResult =
    getLatestCompletedStepOutput<ContentWriterOutput>(
      steps,
      "content_writer",
    );

  const imageCreatorResult =
    getLatestCompletedStepOutput<ImageCreatorOutput>(
      steps,
      "image_creator",
    );

  const videoCreatorResult =
    getLatestCompletedStepOutput<VideoCreatorOutput>(
      steps,
      "video_creator",
    );

  // content_items is the live, per-item-revisable source of truth;
  // contentWriterResult (the original step blob) is only a fallback for
  // Workflows created before that table existed.
  const contentItems =
    await getContentItemsForWorkflow(workflowId);

  const hasContentPreview =
    contentItems.length > 0 ||
    contentWriterResult ||
    imageCreatorResult ||
    videoCreatorResult;

  // Downloads should reflect the live (possibly revised) content, not the
  // one-time snapshot captured when Content Writer originally ran.
  const downloadableContentWriter =
    contentItems.length > 0
      ? {
          employeeName:
            contentWriterResult?.employeeName ?? "Content Writer",
          output: {
            ...(contentWriterResult?.output ?? {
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
      : contentWriterResult;

  const strategyBrief = getStrategyBrief(steps);

  return (
    <MainLayout>
      <div className="min-h-full bg-slate-100 px-6 py-8 lg:px-8">
        <div className="mx-auto max-w-5xl">
          <Link
            href="/marketing"
            className="text-sm font-bold text-emerald-700 hover:text-emerald-900"
          >
            ← Back to Marketing Dashboard
          </Link>

          <div className="mt-5 flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between">
            <PageHeader
              eyebrow={`${task.tenant_name} · Marketing Workflow`}
              title={task.title}
              description={workflow.requestText}
            />

            <StatusBadge
              status={
                WORKFLOW_STATUS_LABELS[workflow.status] ??
                workflow.status
              }
            />
          </div>

          <section className="mt-6 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="border-b border-slate-200 px-6 py-5">
              <h2 className="text-lg font-bold text-slate-950">
                Overview
              </h2>
            </div>

            <dl className="grid gap-4 px-6 py-5 sm:grid-cols-3 lg:grid-cols-5">
              <div>
                <dt className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  Current Step
                </dt>
                <dd className="mt-1 text-sm font-semibold text-slate-800">
                  {workflow.currentStep}/{workflow.totalSteps}
                </dd>
              </div>

              <div>
                <dt className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  Started
                </dt>
                <dd className="mt-1 text-sm font-semibold text-slate-800">
                  {formatDate(workflow.startedAt)}
                </dd>
              </div>

              <div>
                <dt className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  Finished
                </dt>
                <dd className="mt-1 text-sm font-semibold text-slate-800">
                  {formatDate(workflow.completedAt)}
                </dd>
              </div>

              <div>
                <dt className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  Processing Time
                </dt>
                <dd className="mt-1 text-sm font-semibold text-slate-800">
                  {totalProcessingTime}
                </dd>
              </div>

              <div>
                <dt className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  Knowledge Base ID
                </dt>
                <dd className="mt-1 text-sm font-semibold text-slate-800">
                  #{workflow.knowledgeBaseId}
                </dd>
              </div>
            </dl>

            {workflow.error ? (
              <div className="border-t border-slate-200 px-6 py-4">
                <p className="rounded-lg bg-red-50 px-3 py-2 text-sm font-semibold text-red-700">
                  {workflow.error}
                </p>
              </div>
            ) : null}
          </section>

          <section className="mt-6 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 px-6 py-5">
              <div>
                <h2 className="text-lg font-bold text-slate-950">
                  ผลงานและการเผยแพร่
                </h2>
                <p className="mt-1 text-sm text-slate-600">
                  เนื้อหา/รูป/วิดีโอที่ AI สร้างจริงสำหรับ Workflow นี้
                </p>
              </div>

              <DownloadContentButton
                taskTitle={task.title}
                taskId={workflow.taskId}
                workflowId={workflow.id}
                contentWriter={downloadableContentWriter}
                imageCreator={imageCreatorResult}
                videoCreator={videoCreatorResult}
                publishTarget={
                  strategyBrief?.channelStrategy ?? null
                }
              />
            </div>

            <div className="space-y-6 px-6 py-5">
              {hasContentPreview ? (
                <div className="space-y-5">
                  {contentItems.length > 0 ? (
                    <ContentItemsPreview
                      workflowId={workflow.id}
                      employeeName={
                        contentWriterResult?.employeeName ??
                        "Content Writer"
                      }
                      items={contentItems}
                    />
                  ) : contentWriterResult ? (
                    <ContentPreview
                      employeeName={
                        contentWriterResult.employeeName
                      }
                      output={contentWriterResult.output}
                    />
                  ) : null}

                  {imageCreatorResult ? (
                    <ImagePlanPreview
                      employeeName={
                        imageCreatorResult.employeeName
                      }
                      output={imageCreatorResult.output}
                    />
                  ) : null}

                  {videoCreatorResult ? (
                    <VideoPlanPreview
                      employeeName={
                        videoCreatorResult.employeeName
                      }
                      output={videoCreatorResult.output}
                    />
                  ) : null}
                </div>
              ) : (
                <p className="text-sm text-slate-600">
                  ยังไม่มีผลงานให้แสดงตัวอย่าง
                </p>
              )}

              <div className="grid gap-4 border-t border-slate-200 pt-5 sm:grid-cols-2">
                <div>
                  <dt className="text-xs font-bold uppercase tracking-wider text-slate-500">
                    Publish Target
                  </dt>
                  <dd className="mt-1 text-sm font-semibold text-slate-800">
                    {strategyBrief?.channelStrategy ??
                      "ยังไม่มีข้อมูล Publish Target"}
                  </dd>
                  <p className="mt-1 text-xs text-slate-400">
                    * มาจากแผนช่องทางของ Content Strategist —
                    ระบบยังไม่เชื่อมต่อการโพสต์จริงไปยังเพจโซเชียล
                  </p>
                </div>

                <div className="flex items-start sm:justify-end">
                  <button
                    type="button"
                    disabled
                    title="ยังไม่มีระบบ Analytics เชื่อมต่อ"
                    className="inline-flex min-h-11 cursor-not-allowed items-center justify-center rounded-xl border border-slate-300 bg-slate-100 px-5 py-2.5 text-sm font-bold text-slate-500"
                  >
                    ดูผลตอบรับ
                  </button>
                </div>
              </div>
            </div>
          </section>

          <section className="mt-6 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-6 py-5">
              <div>
                <h2 className="text-lg font-bold text-slate-950">
                  Actions
                </h2>
                <p className="mt-1 text-sm text-slate-600">
                  {latestApproval
                    ? `Approval Status: ${APPROVAL_STATUS_LABELS[latestApproval.status] ?? latestApproval.status}`
                    : "ยังไม่มี Approval Gate สำหรับ Workflow นี้"}
                </p>
              </div>

              <div className="flex items-center gap-3">
                <button
                  type="button"
                  disabled
                  title="Coming soon"
                  className="inline-flex min-h-11 cursor-not-allowed items-center justify-center rounded-xl border border-slate-300 bg-slate-100 px-5 py-2.5 text-sm font-bold text-slate-500"
                >
                  Retry
                </button>

                {latestApproval ? (
                  <Link
                    href={`/approvals/${latestApproval.id}`}
                    className="inline-flex min-h-11 items-center justify-center rounded-xl bg-amber-500 px-5 py-2.5 text-sm font-bold text-white hover:bg-amber-600"
                  >
                    View Approval
                  </Link>
                ) : (
                  <button
                    type="button"
                    disabled
                    title="No approval gate reached yet"
                    className="inline-flex min-h-11 cursor-not-allowed items-center justify-center rounded-xl border border-slate-300 bg-slate-100 px-5 py-2.5 text-sm font-bold text-slate-500"
                  >
                    Approval
                  </button>
                )}
              </div>
            </div>
          </section>

          <section className="mt-6">
            <h2 className="text-lg font-bold text-slate-950">
              Timeline
            </h2>

            <p className="mt-1 text-sm text-slate-600">
              ขั้นตอนการทำงานทั้งหมดของ Marketing Workflow
            </p>

            {steps.length === 0 ? (
              <div className="mt-4 rounded-2xl border border-slate-200 bg-white px-6 py-16 text-center shadow-sm">
                <p className="text-sm font-medium text-slate-600">
                  No workflow steps found
                </p>
              </div>
            ) : (
              <div className="mt-4 space-y-4">
                {steps.map((step) => (
                  <StepCard key={step.id} step={step} />
                ))}
              </div>
            )}
          </section>
        </div>
      </div>
    </MainLayout>
  );
}
