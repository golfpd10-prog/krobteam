"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

import MainLayout from "@/components/layout/MainLayout";
import PageHeader from "@/components/ui/PageHeader";
import StatCard from "@/components/ui/StatCard";
import StatusBadge from "@/components/ui/StatusBadge";

type MarketingWorkflowStatus =
  | "pending"
  | "running"
  | "waiting_approval"
  | "completed"
  | "completed_with_errors"
  | "failed"
  | "rejected"
  | "cancelled";

type MarketingWorkflowRow = {
  id: number;
  taskId: number;
  taskTitle: string;
  tenantName: string;
  status: MarketingWorkflowStatus;
  currentStep: number;
  totalSteps: number;
  currentStepTitle: string | null;
  startedAt: string | null;
  completedAt: string | null;
  processingTimeSeconds: number | null;
  pendingApprovalId: number | null;
};

type MarketingDashboardData = {
  cards: {
    totalWorkflows: number;
    queue: number;
    running: number;
    waitingApproval: number;
    completed: number;
    failed: number;
    rejected: number;
    avgProcessingTimeSeconds: number | null;
  };
  workflows: MarketingWorkflowRow[];
};

const STATUS_LABELS: Record<MarketingWorkflowStatus, string> = {
  pending: "Pending",
  running: "Running",
  waiting_approval: "Waiting Approval",
  completed: "Completed",
  completed_with_errors: "Completed (Errors)",
  failed: "Failed",
  rejected: "Rejected",
  cancelled: "Cancelled",
};

function formatNumber(value: number): string {
  return new Intl.NumberFormat("en-US").format(value);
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

function formatDuration(seconds: number | null): string {
  if (seconds === null || Number.isNaN(seconds)) {
    return "—";
  }

  const totalSeconds = Math.round(seconds);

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

function formatCurrentStep(
  workflow: MarketingWorkflowRow,
): string {
  if (workflow.currentStep <= 0) {
    return `รอเริ่ม (0/${workflow.totalSteps})`;
  }

  const stepLabel = `${workflow.currentStep}/${workflow.totalSteps}`;

  return workflow.currentStepTitle
    ? `${stepLabel} · ${workflow.currentStepTitle}`
    : stepLabel;
}

export default function MarketingDashboardPage() {
  const [dashboardData, setDashboardData] =
    useState<MarketingDashboardData | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState("");

  const loadDashboard = useCallback(async () => {
    try {
      setIsLoading(true);
      setErrorMessage("");

      const response = await fetch(
        "/api/marketing/dashboard",
        {
          method: "GET",
          cache: "no-store",
        },
      );

      if (!response.ok) {
        throw new Error(
          `Marketing Dashboard API returned ${response.status}`,
        );
      }

      const data =
        (await response.json()) as MarketingDashboardData;

      setDashboardData(data);
    } catch (error) {
      console.error(
        "Failed to load marketing dashboard:",
        error,
      );
      setErrorMessage(
        "ไม่สามารถโหลดข้อมูล Marketing Dashboard ได้",
      );
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    queueMicrotask(() => {
      void loadDashboard();
    });
  }, [loadDashboard]);

  const cards = dashboardData?.cards ?? null;
  const workflows = dashboardData?.workflows ?? [];

  return (
    <MainLayout>
      <div className="min-h-full bg-slate-100 px-6 py-8 lg:px-8">
        <div className="mx-auto max-w-7xl">
          <div className="flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between">
            <PageHeader
              eyebrow="Marketing Workforce"
              title="Marketing Dashboard"
              description="ภาพรวม Marketing Workflow แบบเรียลไทม์จาก PostgreSQL"
            />

            <button
              type="button"
              onClick={() => void loadDashboard()}
              disabled={isLoading}
              className="inline-flex min-h-11 items-center justify-center rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-bold text-white hover:bg-emerald-700 disabled:opacity-60"
            >
              {isLoading ? "กำลังโหลด..." : "รีเฟรชข้อมูล"}
            </button>
          </div>

          {errorMessage ? (
            <section className="mt-6 rounded-2xl border border-red-200 bg-red-50 px-6 py-4">
              <p className="text-sm font-semibold text-red-700">
                {errorMessage}
              </p>
            </section>
          ) : null}

          <section className="mt-6 grid gap-4 sm:grid-cols-3 lg:grid-cols-7">
            <StatCard
              label="Total Workflows"
              value={cards ? formatNumber(cards.totalWorkflows) : "—"}
            />

            <StatCard
              label="Queue"
              value={cards ? formatNumber(cards.queue) : "—"}
            />

            <StatCard
              label="Running"
              value={cards ? formatNumber(cards.running) : "—"}
            />

            <StatCard
              label="Waiting Approval"
              value={
                cards
                  ? formatNumber(cards.waitingApproval)
                  : "—"
              }
            />

            <StatCard
              label="Completed"
              value={cards ? formatNumber(cards.completed) : "—"}
              tone="success"
            />

            <StatCard
              label="Failed"
              value={cards ? formatNumber(cards.failed) : "—"}
            />

            <StatCard
              label="Avg Processing Time"
              value={
                cards
                  ? formatDuration(cards.avgProcessingTimeSeconds)
                  : "—"
              }
            />
          </section>

          <section className="mt-6 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="border-b border-slate-200 px-6 py-5">
              <h2 className="text-lg font-bold text-slate-950">
                Workflow List
              </h2>

              <p className="mt-1 text-sm text-slate-600">
                รายการ Marketing Workflow ทั้งหมดในระบบ
              </p>
            </div>

            {workflows.length === 0 ? (
              <div className="px-6 py-16 text-center">
                <p className="text-sm font-medium text-slate-600">
                  {isLoading
                    ? "กำลังโหลดข้อมูล..."
                    : "No marketing workflows found"}
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="min-w-full divide-y divide-slate-200">
                  <thead className="bg-slate-100">
                    <tr>
                      <th className="px-6 py-3 text-left text-xs font-bold uppercase tracking-wider text-slate-700">
                        Task
                      </th>

                      <th className="px-6 py-3 text-left text-xs font-bold uppercase tracking-wider text-slate-700">
                        Tenant
                      </th>

                      <th className="px-6 py-3 text-left text-xs font-bold uppercase tracking-wider text-slate-700">
                        Workflow Status
                      </th>

                      <th className="px-6 py-3 text-left text-xs font-bold uppercase tracking-wider text-slate-700">
                        Current Step
                      </th>

                      <th className="px-6 py-3 text-left text-xs font-bold uppercase tracking-wider text-slate-700">
                        Started
                      </th>

                      <th className="px-6 py-3 text-left text-xs font-bold uppercase tracking-wider text-slate-700">
                        Finished
                      </th>

                      <th className="px-6 py-3 text-left text-xs font-bold uppercase tracking-wider text-slate-700">
                        Processing Time
                      </th>

                      <th className="px-6 py-3 text-left text-xs font-bold uppercase tracking-wider text-slate-700">
                        Approval
                      </th>
                    </tr>
                  </thead>

                  <tbody className="divide-y divide-slate-200 bg-white">
                    {workflows.map((workflow) => (
                      <tr
                        key={workflow.id}
                        className="transition-colors hover:bg-emerald-50/50"
                      >
                        <td className="px-6 py-4">
                          <Link
                            href={`/marketing/workflows/${workflow.id}`}
                            className="text-sm font-bold text-slate-950 hover:text-emerald-700"
                          >
                            {workflow.taskTitle}
                          </Link>
                        </td>

                        <td className="whitespace-nowrap px-6 py-4 text-sm font-semibold text-slate-800">
                          {workflow.tenantName}
                        </td>

                        <td className="whitespace-nowrap px-6 py-4">
                          <StatusBadge
                            status={STATUS_LABELS[workflow.status]}
                          />
                        </td>

                        <td className="whitespace-nowrap px-6 py-4 text-sm font-semibold text-slate-800">
                          {formatCurrentStep(workflow)}
                        </td>

                        <td className="whitespace-nowrap px-6 py-4 text-sm font-semibold text-slate-700">
                          {formatDate(workflow.startedAt)}
                        </td>

                        <td className="whitespace-nowrap px-6 py-4 text-sm font-semibold text-slate-700">
                          {formatDate(workflow.completedAt)}
                        </td>

                        <td className="whitespace-nowrap px-6 py-4 text-sm font-semibold text-slate-700">
                          {formatDuration(
                            workflow.processingTimeSeconds,
                          )}
                        </td>

                        <td className="whitespace-nowrap px-6 py-4 text-sm font-semibold">
                          {workflow.pendingApprovalId ? (
                            <Link
                              href={`/approvals/${workflow.pendingApprovalId}`}
                              className="text-amber-700 hover:text-amber-900"
                            >
                              View Approval →
                            </Link>
                          ) : (
                            <span className="text-slate-400">
                              —
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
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
