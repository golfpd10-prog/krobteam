import Link from "next/link";
import { notFound } from "next/navigation";

import ApprovalCard from "@/components/tasks/ApprovalCard";
import DownloadContentButton from "@/components/marketing/DownloadContentButton";
import TaskStatusBadge, {
  type TaskStatus,
} from "@/components/tasks/TaskStatusBadge";
import {
  listApprovals,
  redactApprovalForOwner,
  type WorkflowApproval,
} from "@/lib/approvals";
import {
  getContentItemsForWorkflow,
  redactContentItemsForOwner,
  type StoredContentItem,
} from "@/lib/content-items-store";
import { db } from "@/lib/db";
import {
  getMarketingWorkflowContent,
  getMarketingWorkflowForTask,
  redactMarketingWorkflowContentForOwner,
} from "@/lib/marketing-content-preview";
import { requireOwnerUser } from "@/lib/owner-auth";
import { parseTaskDescription } from "@/lib/task-description";

export const dynamic = "force-dynamic";

type TaskRow = {
  id: string;
  tenant_id: string;
  title: string;
  description: string | null;
  status: TaskStatus;
  created_at: string;
  updated_at: string;
};

type Task = {
  id: number;
  tenant_id: number;
  title: string;
  description: string | null;
  status: TaskStatus;
  created_at: string;
  updated_at: string;
};

type PageProps = {
  params: Promise<{
    id: string;
  }>;
};

async function getTask(taskId: number): Promise<Task | null> {
  const result = await db.query<TaskRow>(
    `
      SELECT id, tenant_id, title, description, status, created_at, updated_at
      FROM tasks
      WHERE id = $1
      LIMIT 1;
    `,
    [taskId],
  );

  const row = result.rows[0];

  if (!row) {
    return null;
  }

  // bigint columns come back as strings from node-pg -- cast before any
  // strict comparison against a JS number (e.g. the session's tenantId).
  return {
    ...row,
    id: Number(row.id),
    tenant_id: Number(row.tenant_id),
  };
}

async function getPendingApproval(
  taskId: number,
  tenantId: number,
): Promise<WorkflowApproval | null> {
  const approvals = await listApprovals({
    taskId,
    tenantId,
    status: "pending",
    limit: 1,
  });

  return approvals[0] ?? null;
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat("th-TH", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Bangkok",
  }).format(new Date(value));
}

export default async function OwnerTaskDetailPage({
  params,
}: PageProps) {
  const user = await requireOwnerUser();
  const { id } = await params;
  const taskId = Number(id);

  if (!Number.isInteger(taskId) || taskId <= 0) {
    notFound();
  }

  const task = await getTask(taskId);

  // An Owner asking for a task id that belongs to another shop (or doesn't
  // exist) sees "not found" either way -- never confirm the id exists.
  if (!task || task.tenant_id !== user.tenantId) {
    notFound();
  }

  const pendingApproval = await getPendingApproval(
    task.id,
    task.tenant_id,
  );

  const marketingWorkflow = await getMarketingWorkflowForTask(task.id);

  const marketingWorkflowContent = marketingWorkflow
    ? await getMarketingWorkflowContent(marketingWorkflow.id)
    : null;

  const pendingApprovalContentItems: StoredContentItem[] =
    pendingApproval?.workflowType === "marketing_workflow"
      ? redactContentItemsForOwner(
          await getContentItemsForWorkflow(pendingApproval.workflowId),
        )
      : [];

  const hasDownloadableContent =
    marketingWorkflowContent?.contentWriter ||
    marketingWorkflowContent?.imageCreator ||
    marketingWorkflowContent?.videoCreator;

  // Redact before this ever reaches DownloadContentButton -- it's a Client
  // Component, so unredacted props (employeeName, funnelStage, imagePrompt,
  // storyboard, ...) would ship in the page's RSC payload regardless of
  // what actually renders.
  const ownerSafeMarketingWorkflowContent = marketingWorkflowContent
    ? redactMarketingWorkflowContentForOwner(marketingWorkflowContent)
    : null;

  const { visibleText: taskDescription } = parseTaskDescription(
    task.description,
  );

  return (
    <div className="px-7 py-6">
      <div>
        <Link
          href="/app/activity"
          prefetch={false}
          className="mb-3.5 inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-owner-brand-dark"
        >
          ← กลับไปหน้ากิจกรรมทั้งหมด
        </Link>

        {pendingApproval ? (
          <div className="mt-6">
            <ApprovalCard
              approval={redactApprovalForOwner(pendingApproval)}
              contentItems={pendingApprovalContentItems}
              hideTechnicalDetails
            />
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
                  หากต้องการให้ทีมดำเนินการต่อ กรุณาฝากคำขอใหม่กับมะลิ
                </p>
              </>
            ) : (
              <p className="text-sm font-bold text-emerald-900">
                เนื้อหาสำหรับงานนี้พร้อมแล้ว
              </p>
            )}

            {hasDownloadableContent && ownerSafeMarketingWorkflowContent ? (
              <div className="mt-3">
                <DownloadContentButton
                  taskTitle={task.title}
                  taskId={task.id}
                  hideTechnicalDetails
                  contentWriter={
                    ownerSafeMarketingWorkflowContent.contentWriter
                  }
                  imageCreator={
                    ownerSafeMarketingWorkflowContent.imageCreator
                  }
                  videoCreator={
                    ownerSafeMarketingWorkflowContent.videoCreator
                  }
                  publishTarget={
                    ownerSafeMarketingWorkflowContent.publishTarget
                  }
                />
              </div>
            ) : null}
          </div>
        ) : null}

        <div className="rounded-[14px] border border-owner-border bg-owner-surface px-5 py-4.5">
          <div className="mb-4 flex flex-col gap-1.5 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <div className="text-[15px] font-bold text-owner-ink">
                {task.title}
              </div>
              <div className="mt-1 text-[12.5px] text-owner-ink-2">
                สร้างเมื่อ {formatDate(task.created_at)}
              </div>
            </div>

            <TaskStatusBadge status={task.status} thai />
          </div>

          <p className="whitespace-pre-wrap text-sm leading-6 text-owner-ink-2">
            {taskDescription}
          </p>
        </div>
      </div>
    </div>
  );
}
