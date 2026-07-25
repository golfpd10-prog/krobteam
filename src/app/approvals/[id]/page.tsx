import Link from "next/link";
import { notFound } from "next/navigation";

import ApprovalActions from "@/components/approvals/ApprovalActions";
import MainLayout from "@/components/layout/MainLayout";
import PageHeader from "@/components/ui/PageHeader";
import StatusBadge from "@/components/ui/StatusBadge";
import { getApprovalById } from "@/lib/approvals";
import { getMarketingWorkflowById } from "@/lib/marketing-workflow-store";
import { QA_ESCALATION_APPROVAL_TYPE } from "@/lib/qa-pipeline";

export const dynamic = "force-dynamic";

type PageProps = {
  params: Promise<{
    id: string;
  }>;
};

const STATUS_LABELS: Record<string, string> = {
  pending: "Pending",
  approved: "Approved",
  rejected: "Rejected",
  cancelled: "Cancelled",
  expired: "Expired",
};

const DEPARTMENT_LABELS: Record<string, string> = {
  marketing: "Marketing",
};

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

function formatPayload(value: unknown): string {
  if (value === null || value === undefined) {
    return "— ไม่มีข้อมูล —";
  }

  return JSON.stringify(value, null, 2);
}

export default async function ApprovalDetailPage({
  params,
}: PageProps) {
  const { id } = await params;
  const approvalId = Number(id);

  if (!Number.isInteger(approvalId) || approvalId <= 0) {
    notFound();
  }

  const approval = await getApprovalById(approvalId);

  if (!approval) {
    notFound();
  }

  const marketingWorkflow =
    approval.workflowType === "marketing_workflow"
      ? await getMarketingWorkflowById(
          approval.workflowId,
        )
      : null;

  return (
    <MainLayout>
      <div className="min-h-full bg-slate-100 px-6 py-8 lg:px-8">
        <div className="mx-auto max-w-5xl">
          <Link
            href="/approvals"
            className="text-sm font-bold text-emerald-700 hover:text-emerald-900"
          >
            ← Back to Approvals
          </Link>

          <div className="mt-5 flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between">
            <PageHeader
              eyebrow={`${approval.tenantName ?? "Tenant"} · ${DEPARTMENT_LABELS[approval.departmentKey] ?? approval.departmentKey}`}
              title={approval.title}
              description={
                approval.description ||
                "ไม่มีรายละเอียดเพิ่มเติม"
              }
            />

            <StatusBadge
              status={
                STATUS_LABELS[approval.status] ??
                approval.status
              }
            />
          </div>

          <section className="mt-6 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="border-b border-slate-200 px-6 py-5">
              <h2 className="text-lg font-bold text-slate-950">
                Approval Information
              </h2>
            </div>

            <dl className="grid gap-4 px-6 py-5 sm:grid-cols-2 lg:grid-cols-3">
              <div>
                <dt className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  Approval Type
                </dt>
                <dd className="mt-1 text-sm font-semibold text-slate-800">
                  {approval.approvalType}
                </dd>
              </div>

              <div>
                <dt className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  Workflow Type
                </dt>
                <dd className="mt-1 text-sm font-semibold text-slate-800">
                  {approval.workflowType}
                </dd>
              </div>

              <div>
                <dt className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  Requested By
                </dt>
                <dd className="mt-1 text-sm font-semibold text-slate-800">
                  {approval.requestedByName ??
                    approval.requestedByKey ??
                    approval.requestedByType}
                </dd>
              </div>

              <div>
                <dt className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  Requested At
                </dt>
                <dd className="mt-1 text-sm font-semibold text-slate-800">
                  {formatDate(approval.requestedAt)}
                </dd>
              </div>

              <div>
                <dt className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  Decided By
                </dt>
                <dd className="mt-1 text-sm font-semibold text-slate-800">
                  {approval.decisionBy ?? "—"}
                </dd>
              </div>

              <div>
                <dt className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  Decided At
                </dt>
                <dd className="mt-1 text-sm font-semibold text-slate-800">
                  {formatDate(approval.decidedAt)}
                </dd>
              </div>
            </dl>

            {approval.decisionNote ? (
              <div className="border-t border-slate-200 px-6 py-4">
                <p className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  Decision Note
                </p>
                <p className="mt-2 rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-800">
                  {approval.decisionNote}
                </p>
              </div>
            ) : null}
          </section>

          <section className="mt-6 grid gap-6 lg:grid-cols-2">
            <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
              <div className="border-b border-slate-200 px-6 py-5">
                <h2 className="text-lg font-bold text-slate-950">
                  Related Task
                </h2>
              </div>

              <div className="px-6 py-5">
                <Link
                  href={`/tasks/${approval.taskId}`}
                  className="text-sm font-bold text-emerald-700 hover:text-emerald-900"
                >
                  {approval.taskTitle ??
                    `Task #${approval.taskId}`}
                </Link>

                <p className="mt-1 text-xs text-slate-500">
                  {approval.tenantName ?? "—"}
                </p>
              </div>
            </div>

            <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
              <div className="border-b border-slate-200 px-6 py-5">
                <h2 className="text-lg font-bold text-slate-950">
                  Related Workflow
                </h2>
              </div>

              <div className="px-6 py-5">
                {marketingWorkflow ? (
                  <>
                    <Link
                      href={`/marketing/workflows/${marketingWorkflow.workflow.id}`}
                      className="text-sm font-bold text-emerald-700 hover:text-emerald-900"
                    >
                      Marketing Workflow #
                      {marketingWorkflow.workflow.id}
                    </Link>

                    <p className="mt-1 text-xs text-slate-500">
                      Status:{" "}
                      {marketingWorkflow.workflow.status}{" "}
                      · Step{" "}
                      {marketingWorkflow.workflow.currentStep}
                      /
                      {marketingWorkflow.workflow.totalSteps}
                    </p>
                  </>
                ) : (
                  <p className="text-sm font-semibold text-slate-700">
                    {approval.workflowType} #
                    {approval.workflowId}
                  </p>
                )}
              </div>
            </div>
          </section>

          <section className="mt-6 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="border-b border-slate-200 px-6 py-5">
              <h2 className="text-lg font-bold text-slate-950">
                Decision
              </h2>
              <p className="mt-1 text-sm text-slate-600">
                {approval.status === "pending"
                  ? "Owner สามารถอนุมัติหรือปฏิเสธคำขอนี้ได้"
                  : "คำขอนี้ถูกตัดสินใจแล้ว"}
              </p>
            </div>

            <div className="px-6 py-5">
              {approval.status === "pending" ? (
                <ApprovalActions
                  approvalId={approval.id}
                  tenantId={approval.tenantId}
                  allowRevisionRequest={
                    approval.approvalType ===
                    QA_ESCALATION_APPROVAL_TYPE
                  }
                />
              ) : (
                <p className="text-sm font-semibold text-slate-700">
                  Status:{" "}
                  {STATUS_LABELS[approval.status] ??
                    approval.status}
                </p>
              )}
            </div>
          </section>

          <section className="mt-6">
            <h2 className="text-lg font-bold text-slate-950">
              Request Payload
            </h2>

            <pre className="mt-3 max-h-96 overflow-auto rounded-xl bg-slate-950 px-4 py-3 text-xs leading-5 text-emerald-300">
              {formatPayload(approval.requestPayload)}
            </pre>
          </section>

          {approval.decisionPayload ? (
            <section className="mt-6">
              <h2 className="text-lg font-bold text-slate-950">
                Decision Payload
              </h2>

              <pre className="mt-3 max-h-96 overflow-auto rounded-xl bg-slate-950 px-4 py-3 text-xs leading-5 text-emerald-300">
                {formatPayload(approval.decisionPayload)}
              </pre>
            </section>
          ) : null}

          <section className="mt-6 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="border-b border-slate-200 px-6 py-5">
              <h2 className="text-lg font-bold text-slate-950">
                Audit Information
              </h2>
            </div>

            <dl className="grid gap-4 px-6 py-5 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <dt className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  Approval ID
                </dt>
                <dd className="mt-1 text-sm font-semibold text-slate-800">
                  #{approval.id}
                </dd>
              </div>

              <div>
                <dt className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  Requested By Type
                </dt>
                <dd className="mt-1 text-sm font-semibold text-slate-800">
                  {approval.requestedByType}
                </dd>
              </div>

              <div>
                <dt className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  Created At
                </dt>
                <dd className="mt-1 text-sm font-semibold text-slate-800">
                  {formatDate(approval.createdAt)}
                </dd>
              </div>

              <div>
                <dt className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  Updated At
                </dt>
                <dd className="mt-1 text-sm font-semibold text-slate-800">
                  {formatDate(approval.updatedAt)}
                </dd>
              </div>
            </dl>
          </section>
        </div>
      </div>
    </MainLayout>
  );
}
