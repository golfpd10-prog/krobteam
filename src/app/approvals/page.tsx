import Link from "next/link";

import MainLayout from "@/components/layout/MainLayout";
import PageHeader from "@/components/ui/PageHeader";
import StatCard from "@/components/ui/StatCard";
import StatusBadge from "@/components/ui/StatusBadge";
import { listApprovals, type WorkflowApproval } from "@/lib/approvals";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

type ApprovalStatsRow = {
  total: number;
  pending: number;
  approved: number;
  rejected: number;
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

async function getStats(): Promise<ApprovalStatsRow> {
  const result = await db.query<ApprovalStatsRow>(`
    SELECT
      COUNT(*)::int AS total,
      COUNT(*) FILTER (WHERE status = 'pending')::int AS pending,
      COUNT(*) FILTER (WHERE status = 'approved')::int AS approved,
      COUNT(*) FILTER (WHERE status = 'rejected')::int AS rejected
    FROM workflow_approvals;
  `);

  return (
    result.rows[0] ?? {
      total: 0,
      pending: 0,
      approved: 0,
      rejected: 0,
    }
  );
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

function workflowLabel(approval: WorkflowApproval): string {
  return `${approval.workflowType} #${approval.workflowId}`;
}

function workflowHref(
  approval: WorkflowApproval,
): string | null {
  if (approval.workflowType === "marketing_workflow") {
    return `/marketing/workflows/${approval.workflowId}`;
  }

  return null;
}

export default async function ApprovalsPage() {
  const [stats, approvals] = await Promise.all([
    getStats(),
    listApprovals(),
  ]);

  return (
    <MainLayout>
      <div className="min-h-full bg-slate-100 px-6 py-8 lg:px-8">
        <div className="mx-auto max-w-7xl">
          <PageHeader
            eyebrow="Shared Approval Workflow"
            title="Approvals"
            description="คำขออนุมัติจากทุกแผนกที่ต้องรอ Owner ตัดสินใจก่อนดำเนินการต่อ"
          />

          <section className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard label="Total" value={stats.total} />

            <StatCard
              label="Pending"
              value={stats.pending}
            />

            <StatCard
              label="Approved"
              value={stats.approved}
              tone="success"
            />

            <StatCard
              label="Rejected"
              value={stats.rejected}
            />
          </section>

          <section className="mt-6 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="border-b border-slate-200 px-6 py-5">
              <h2 className="text-lg font-bold text-slate-950">
                Approval List
              </h2>

              <p className="mt-1 text-sm text-slate-600">
                รายการคำขออนุมัติทั้งหมดในระบบ
              </p>
            </div>

            {approvals.length === 0 ? (
              <div className="px-6 py-16 text-center">
                <p className="text-sm font-medium text-slate-600">
                  No approvals found
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="min-w-full divide-y divide-slate-200">
                  <thead className="bg-slate-100">
                    <tr>
                      <th className="px-6 py-3 text-left text-xs font-bold uppercase tracking-wider text-slate-700">
                        Title
                      </th>

                      <th className="px-6 py-3 text-left text-xs font-bold uppercase tracking-wider text-slate-700">
                        Department
                      </th>

                      <th className="px-6 py-3 text-left text-xs font-bold uppercase tracking-wider text-slate-700">
                        Task
                      </th>

                      <th className="px-6 py-3 text-left text-xs font-bold uppercase tracking-wider text-slate-700">
                        Workflow
                      </th>

                      <th className="px-6 py-3 text-left text-xs font-bold uppercase tracking-wider text-slate-700">
                        Requested By
                      </th>

                      <th className="px-6 py-3 text-left text-xs font-bold uppercase tracking-wider text-slate-700">
                        Status
                      </th>

                      <th className="px-6 py-3 text-left text-xs font-bold uppercase tracking-wider text-slate-700">
                        Requested At
                      </th>

                      <th className="px-6 py-3 text-left text-xs font-bold uppercase tracking-wider text-slate-700">
                        Decided At
                      </th>
                    </tr>
                  </thead>

                  <tbody className="divide-y divide-slate-200 bg-white">
                    {approvals.map((approval) => {
                      const href = workflowHref(approval);

                      return (
                        <tr
                          key={approval.id}
                          className="transition-colors hover:bg-emerald-50/50"
                        >
                          <td className="px-6 py-4">
                            <Link
                              href={`/approvals/${approval.id}`}
                              prefetch={false}
                              className="text-sm font-bold text-slate-950 hover:text-emerald-700"
                            >
                              {approval.title}
                            </Link>
                          </td>

                          <td className="whitespace-nowrap px-6 py-4 text-sm font-semibold text-slate-800">
                            {DEPARTMENT_LABELS[
                              approval.departmentKey
                            ] ?? approval.departmentKey}
                          </td>

                          <td className="whitespace-nowrap px-6 py-4">
                            <Link
                              href={`/tasks/${approval.taskId}`}
                              prefetch={false}
                              className="text-sm font-semibold text-emerald-700 hover:text-emerald-900"
                            >
                              {approval.taskTitle ??
                                `#${approval.taskId}`}
                            </Link>
                          </td>

                          <td className="whitespace-nowrap px-6 py-4 text-sm font-semibold text-slate-800">
                            {href ? (
                              <Link
                                href={href}
                                prefetch={false}
                                className="text-emerald-700 hover:text-emerald-900"
                              >
                                {workflowLabel(approval)}
                              </Link>
                            ) : (
                              workflowLabel(approval)
                            )}
                          </td>

                          <td className="whitespace-nowrap px-6 py-4 text-sm font-semibold text-slate-700">
                            {approval.requestedByName ??
                              approval.requestedByKey ??
                              approval.requestedByType}
                          </td>

                          <td className="whitespace-nowrap px-6 py-4">
                            <StatusBadge
                              status={
                                STATUS_LABELS[
                                  approval.status
                                ] ?? approval.status
                              }
                            />
                          </td>

                          <td className="whitespace-nowrap px-6 py-4 text-sm font-semibold text-slate-700">
                            {formatDate(
                              approval.requestedAt,
                            )}
                          </td>

                          <td className="whitespace-nowrap px-6 py-4 text-sm font-semibold text-slate-700">
                            {formatDate(
                              approval.decidedAt,
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      </div>
    </MainLayout>
  );
}
