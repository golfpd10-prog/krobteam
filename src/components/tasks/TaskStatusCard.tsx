"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import ApprovalCard from "@/components/tasks/ApprovalCard";
import TaskStatusBadge, {
  type TaskStatus,
} from "@/components/tasks/TaskStatusBadge";
import type { WorkflowApproval } from "@/lib/approvals";
import type { ChatAttachment } from "@/lib/chat-attachments";
import type { StoredContentItem } from "@/lib/content-items-store";
import type { OwnerContentCard } from "@/lib/marketing-content-preview";

const POLL_INTERVAL_MS = 4000;
const MAX_POLL_BACKOFF_MS = 30000;
const TERMINAL_STATUSES: TaskStatus[] = ["done", "cancelled"];

export type ChatAppendedMessage = {
  content: string;
  download?: { taskId: number; taskTitle: string };
  attachments?: ChatAttachment[];
};

type TaskStatusCardProps = {
  taskId: number;
  initialTitle: string;
  // Lets this card narrate decisions/revisions into the enclosing chat
  // conversation as new Mali messages. Only the chat wires this up --
  // /tasks/{id}'s own ApprovalCard usage has no conversation to narrate
  // into, so it's left undefined there.
  onAppendMessage?: (message: ChatAppendedMessage) => void;
  hideTechnicalDetails?: boolean;
};

type TaskMarketingWorkflow = {
  id: number;
  status: string;
  error: string | null;
  contentItems: StoredContentItem[];
  contentCards: OwnerContentCard[];
};

type TaskStatusResponse = {
  task: {
    id: number;
    tenantId: number;
    title: string;
    status: TaskStatus;
  };
  pendingApproval: WorkflowApproval | null;
  // Derived server-side from the unredacted approval row -- see
  // /api/tasks/[id]/route.ts. pendingApproval.approvalType itself is
  // stripped to "" for Owner sessions before this response is built, so
  // this plain boolean is the only safe way for an Owner-facing card to
  // know whether "ส่งกลับให้แก้" should show.
  pendingApprovalAllowsRevisionRequest: boolean;
  marketingWorkflow: TaskMarketingWorkflow | null;
};

export default function TaskStatusCard({
  taskId,
  initialTitle,
  onAppendMessage,
  hideTechnicalDetails,
}: TaskStatusCardProps) {
  const [title, setTitle] = useState(initialTitle);
  const [status, setStatus] = useState<TaskStatus>("open");
  const [pendingApproval, setPendingApproval] =
    useState<WorkflowApproval | null>(null);
  const [
    allowRevisionRequest,
    setAllowRevisionRequest,
  ] = useState(false);
  const [marketingWorkflow, setMarketingWorkflow] =
    useState<TaskMarketingWorkflow | null>(null);

  const isDecisionPendingRef = useRef(false);
  const pollNowRef = useRef<() => void>(() => {});

  // Set the instant Approve resolves -- armed until a later poll finds the
  // Workflow genuinely at 'completed'/'completed_with_errors' (never just
  // "some content_items rows exist", which is true from the very first
  // generation and stays true through every QA bounce-back in between --
  // that gap is what once let this post "ไฟล์สำหรับ content ... ชิ้นนะคะ" +
  // a download button while the Workflow was still mid QA-review, with
  // nothing backing it in message_logs, so it vanished on the next
  // refresh; see AGENTS.md bug report). Approving one gate along the way
  // (e.g. the initial content, or a QA escalation) keeps this armed rather
  // than firing early -- Workflow generation itself also runs in the
  // background now (see approveContentCard's after() call), so there's no
  // guarantee it's even started, let alone finished, by the first poll
  // after Approve resolves.
  const awaitingApprovalMessageRef = useRef(false);
  const hasPostedDownloadRef = useRef(false);
  const consecutiveFailuresRef = useRef(0);
  // Fires once, the first poll that finds a pending approval -- a real new
  // chat bubble (not just this card silently re-rendering in place) so the
  // Owner gets an unmistakable signal that content is ready to review,
  // instead of having to notice the same card changed shape on its own
  // (see AGENTS.md bug report: Owner watched the card sit at "กำลังดำเนินการ"
  // through a hard refresh with no new message ever appearing).
  const hasNotifiedReadyForReviewRef = useRef(false);

  useEffect(() => {
    let isCancelled = false;
    let timeoutId: ReturnType<typeof setTimeout> | null = null;

    function scheduleRetryAfterFailure() {
      consecutiveFailuresRef.current += 1;

      // Back off exponentially instead of hammering a server that's
      // already struggling (e.g. a 503 from an unrelated prefetch burst
      // sharing the process at that moment) -- capped so a long outage
      // still gets noticed within MAX_POLL_BACKOFF_MS, not abandoned.
      const backoffMs = Math.min(
        POLL_INTERVAL_MS * 2 ** consecutiveFailuresRef.current,
        MAX_POLL_BACKOFF_MS,
      );

      timeoutId = setTimeout(poll, backoffMs);
    }

    async function poll() {
      try {
        const response = await fetch(`/api/tasks/${taskId}`, {
          cache: "no-store",
        });

        if (isCancelled) {
          return;
        }

        // A transient non-2xx must not kill this loop the way it silently
        // used to -- without this retry, a single bad response here
        // permanently freezes the chat's view of the task even though the
        // underlying decision already succeeded.
        if (!response.ok) {
          scheduleRetryAfterFailure();
          return;
        }

        const body = (await response.json()) as TaskStatusResponse;

        if (isCancelled) {
          return;
        }

        consecutiveFailuresRef.current = 0;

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

        setAllowRevisionRequest(
          body.pendingApprovalAllowsRevisionRequest,
        );
        setMarketingWorkflow(body.marketingWorkflow);

        if (
          body.pendingApproval &&
          !hasNotifiedReadyForReviewRef.current
        ) {
          hasNotifiedReadyForReviewRef.current = true;

          onAppendMessage?.({
            content:
              "เนื้อหาพร้อมให้ตรวจแล้วค่ะ ดูรายละเอียดด้านล่างได้เลยนะคะ",
          });
        }

        if (
          awaitingApprovalMessageRef.current &&
          !hasPostedDownloadRef.current &&
          body.marketingWorkflow &&
          (body.marketingWorkflow.status === "completed" ||
            body.marketingWorkflow.status ===
              "completed_with_errors") &&
          body.marketingWorkflow.contentItems.length > 0
        ) {
          hasPostedDownloadRef.current = true;
          awaitingApprovalMessageRef.current = false;

          onAppendMessage?.({
            content: `ไฟล์สำหรับ content ${body.marketingWorkflow.contentItems.length} ชิ้นนะคะ`,
            download: {
              taskId: body.task.id,
              taskTitle: body.task.title,
            },
          });
        }

        if (!TERMINAL_STATUSES.includes(body.task.status)) {
          timeoutId = setTimeout(poll, POLL_INTERVAL_MS);
        }
      } catch {
        if (!isCancelled) {
          scheduleRetryAfterFailure();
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [taskId]);

  function handleDecisionPendingChange(pending: boolean) {
    isDecisionPendingRef.current = pending;

    if (!pending) {
      pollNowRef.current();
    }
  }

  function handleApproved() {
    awaitingApprovalMessageRef.current = true;
  }

  function handleRevisionStart() {
    onAppendMessage?.({
      content: "ได้ค่ะ มะลิให้ทีมงานแก้ไขให้นะคะ",
    });
  }

  function handleRevised(item: StoredContentItem) {
    onAppendMessage?.({
      content: `Content ${item.sequence} ที่แก้ไขแล้วค่ะ`,
    });
  }

  if (pendingApproval) {
    return (
      <div className="mt-4">
        <ApprovalCard
          approval={pendingApproval}
          contentItems={marketingWorkflow?.contentItems ?? []}
          contentCards={marketingWorkflow?.contentCards ?? []}
          skipRouterRefresh
          hideTechnicalDetails={hideTechnicalDetails}
          allowRevisionRequest={allowRevisionRequest}
          onDecisionPendingChange={handleDecisionPendingChange}
          onApproved={handleApproved}
          onRevisionStart={handleRevisionStart}
          onRevised={handleRevised}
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
          href={
            hideTechnicalDetails
              ? `/app/tasks/${taskId}`
              : `/tasks/${taskId}`
          }
          className="mt-2 inline-block text-sm font-bold text-red-900 underline hover:text-red-950"
        >
          ดูรายละเอียด →
        </Link>
      </div>
    );
  }

  return (
    <div className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3">
      <div className="flex flex-wrap items-center gap-3">
        <span className="text-sm font-bold text-emerald-800">
          ✓ สร้างงานแล้ว:
        </span>

        <Link
          href={
            hideTechnicalDetails
              ? `/app/tasks/${taskId}`
              : `/tasks/${taskId}`
          }
          className="text-sm font-bold text-emerald-700 underline hover:text-emerald-900"
        >
          {title}
        </Link>

        <TaskStatusBadge status={status} thai={hideTechnicalDetails} />
      </div>

      {status === "in_progress" ? (
        <p className="mt-2 text-xs text-emerald-700">
          ทีมงานกำลังจัดทำเนื้อหาให้อยู่ค่ะ ถ้ามีรูปภาพประกอบอาจใช้เวลา
          2-3 นาทีต่อภาพ รอสักครู่นะคะ เดี๋ยวมะลิจะแจ้งทันทีที่พร้อมให้ตรวจ
        </p>
      ) : null}
    </div>
  );
}
