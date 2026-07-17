"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";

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

type TaskMarketingWorkflow = {
  id: number;
  status: string;
  error: string | null;
};

type TaskStatusResponse = {
  task: {
    id: number;
    tenantId: number;
    title: string;
    status: TaskStatus;
  };
  pendingApproval: WorkflowApproval | null;
  marketingWorkflow: TaskMarketingWorkflow | null;
};

export default function TaskStatusCard({
  taskId,
  initialTitle,
}: TaskStatusCardProps) {
  const [title, setTitle] = useState(initialTitle);
  const [status, setStatus] = useState<TaskStatus>("open");
  const [pendingApproval, setPendingApproval] =
    useState<WorkflowApproval | null>(null);
  const [marketingWorkflow, setMarketingWorkflow] =
    useState<TaskMarketingWorkflow | null>(null);

  const isDecisionPendingRef = useRef(false);
  const pollNowRef = useRef<() => void>(() => {});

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

        // While an Approve/Reject request is in flight, the approval row
        // can already flip out of 'pending' server-side well before that
        // request resolves -- if this poll drops pendingApproval to null
        // in the meantime, ApprovalCard (and its in-flight fetch) unmounts
        // and the Owner never sees the result. Keep the card up until the
        // decision itself settles.
        setPendingApproval((current) =>
          isDecisionPendingRef.current &&
          body.pendingApproval === null &&
          current !== null
            ? current
            : body.pendingApproval,
        );

        setMarketingWorkflow(body.marketingWorkflow);

        if (!TERMINAL_STATUSES.includes(body.task.status)) {
          timeoutId = setTimeout(poll, POLL_INTERVAL_MS);
        }
      } catch {
        if (!isCancelled) {
          timeoutId = setTimeout(poll, POLL_INTERVAL_MS);
        }
      }
    }

    pollNowRef.current = () => {
      if (timeoutId !== null) {
        clearTimeout(timeoutId);
      }

      void poll();
    };

    void poll();

    return () => {
      isCancelled = true;

      if (timeoutId !== null) {
        clearTimeout(timeoutId);
      }
    };
  }, [taskId]);

  function handleDecisionPendingChange(pending: boolean) {
    isDecisionPendingRef.current = pending;

    if (!pending) {
      pollNowRef.current();
    }
  }

  if (pendingApproval) {
    return (
      <div className="mt-4">
        <ApprovalCard
          approval={pendingApproval}
          onDecisionPendingChange={handleDecisionPendingChange}
        />
      </div>
    );
  }

  if (marketingWorkflow?.status === "rejected") {
    return (
      <div className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3">
        <p className="text-sm font-bold text-red-900">
          ถูกปฏิเสธ — {title}
        </p>

        {marketingWorkflow.error ? (
          <p className="mt-1 text-sm text-red-800">
            เหตุผล: {marketingWorkflow.error}
          </p>
        ) : null}

        <p className="mt-2 text-xs text-red-700">
          ระบบยังไม่รองรับการแก้ไขอัตโนมัติจากเหตุผลนี้ในตอนนี้ —
          หากต้องการให้ทีมดำเนินการต่อ กรุณาฝากคำขอใหม่กับมะลิ
        </p>

        <Link
          href={`/tasks/${taskId}`}
          className="mt-2 inline-block text-sm font-bold text-red-900 underline hover:text-red-950"
        >
          ดูรายละเอียด →
        </Link>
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
