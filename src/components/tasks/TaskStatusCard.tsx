"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import ApprovalCard from "@/components/tasks/ApprovalCard";
import TaskStatusBadge, {
  type TaskStatus,
} from "@/components/tasks/TaskStatusBadge";
import type { WorkflowApproval } from "@/lib/approvals";

const POLL_INTERVAL_MS = 4000;
const TERMINAL_STATUSES: TaskStatus[] = ["done", "cancelled"];

type TaskStatusCardProps = {
  taskId: number;
  initialTitle: string;
};

type TaskStatusResponse = {
  task: {
    id: number;
    tenantId: number;
    title: string;
    status: TaskStatus;
  };
  pendingApproval: WorkflowApproval | null;
};

export default function TaskStatusCard({
  taskId,
  initialTitle,
}: TaskStatusCardProps) {
  const [title, setTitle] = useState(initialTitle);
  const [status, setStatus] = useState<TaskStatus>("open");
  const [pendingApproval, setPendingApproval] =
    useState<WorkflowApproval | null>(null);

  useEffect(() => {
    let isCancelled = false;
    let timeoutId: ReturnType<typeof setTimeout> | null = null;

    async function poll() {
      try {
        const response = await fetch(`/api/tasks/${taskId}`, {
          cache: "no-store",
        });

        if (!response.ok || isCancelled) {
          return;
        }

        const body = (await response.json()) as TaskStatusResponse;

        if (isCancelled) {
          return;
        }

        setTitle(body.task.title);
        setStatus(body.task.status);

        setPendingApproval(body.pendingApproval);

        if (!TERMINAL_STATUSES.includes(body.task.status)) {
          timeoutId = setTimeout(poll, POLL_INTERVAL_MS);
        }
      } catch {
        if (!isCancelled) {
          timeoutId = setTimeout(poll, POLL_INTERVAL_MS);
        }
      }
    }

    void poll();

    return () => {
      isCancelled = true;

      if (timeoutId !== null) {
        clearTimeout(timeoutId);
      }
    };
  }, [taskId]);

  if (pendingApproval) {
    return (
      <div className="mt-4">
        <ApprovalCard approval={pendingApproval} />
      </div>
    );
  }

  return (
    <div className="mt-4 flex flex-wrap items-center gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3">
      <span className="text-sm font-bold text-emerald-800">
        ✓ สร้างงานแล้ว:
      </span>

      <Link
        href={`/tasks/${taskId}`}
        className="text-sm font-bold text-emerald-700 underline hover:text-emerald-900"
      >
        {title}
      </Link>

      <TaskStatusBadge status={status} />
    </div>
  );
}
