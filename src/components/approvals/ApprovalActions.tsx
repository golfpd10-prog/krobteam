"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

type ApprovalActionsProps = {
  approvalId: number;
  tenantId: number;
  onDecisionPendingChange?: (pending: boolean) => void;
  onDecided?: () => void;
  onApproved?: () => void;
  // The chat's ApprovalCard drives its own poll-based refresh (see
  // TaskStatusCard) -- router.refresh() there only re-fetches RSC data for
  // the current page (which the chat doesn't read) while still triggering
  // an app-wide re-render that fans out into the persistent Sidebar's Links.
  skipRouterRefresh?: boolean;
  // Owner-facing surfaces (/app/*) are entirely Thai -- Admin keeps the
  // existing English button/label text. Mirrors ApprovalCard's own
  // hideTechnicalDetails signal (same "this is an Owner view" flag), not a
  // second independent concept.
  thai?: boolean;
  // Only a QA-gate escalation ("ต้องตรวจเอง") has a gate to re-review --
  // the plain end-of-workflow content approval has nothing for a revision
  // request to bounce back into, so that one stays Approve/Reject only.
  // Set by the caller from approval.approvalType, not decided in here.
  allowRevisionRequest?: boolean;
  // True when there's genuinely nothing for the Owner to review yet (e.g.
  // a QA gate escalated before any Content Writer/Strategist output ever
  // existed) -- "Approve" only ever meant "let it through anyway" even
  // with no preview, which reliably confused Owners into thinking there
  // was something to sign off on. Set by the caller (ApprovalCard) from
  // whether it actually has a preview to show, not decided in here.
  hideApprove?: boolean;
};

export default function ApprovalActions({
  approvalId,
  tenantId,
  onDecisionPendingChange,
  onDecided,
  onApproved,
  skipRouterRefresh,
  thai,
  allowRevisionRequest,
  hideApprove,
}: ApprovalActionsProps) {
  const router = useRouter();

  const [isApproving, setIsApproving] = useState(false);
  const [isRejecting, setIsRejecting] = useState(false);
  const [isRequestingRevision, setIsRequestingRevision] =
    useState(false);
  const [isRejectFormOpen, setIsRejectFormOpen] =
    useState(false);
  const [isRevisionFormOpen, setIsRevisionFormOpen] =
    useState(false);
  const [decisionNote, setDecisionNote] = useState("");
  const [revisionNote, setRevisionNote] = useState("");
  const [error, setError] = useState<string | null>(null);

  const isBusy =
    isApproving || isRejecting || isRequestingRevision;

  async function handleApprove() {
    setError(null);
    setIsApproving(true);
    onDecisionPendingChange?.(true);

    // Approve's own request can, in principle, be delayed by unrelated
    // load elsewhere in the process (this app runs single-core -- see the
    // Link-prefetch-storm fix in the list pages). Without a bound, the
    // button would be stuck on "กำลังอนุมัติ..." forever instead of
    // surfacing a retryable error. 120s (not something short like 30s) so
    // this never fires during a legitimate multi-step image/video
    // generation resume -- it's a last-resort safety net, not a normal-path
    // timeout.
    const timeoutController = new AbortController();
    const timeoutId = setTimeout(
      () => timeoutController.abort(),
      120000,
    );

    try {
      const response = await fetch(
        `/api/approvals/${approvalId}/approve`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ tenantId }),
          signal: timeoutController.signal,
        },
      );

      const body = (await response.json()) as {
        error?: string;
        message?: string;
      };

      if (!response.ok) {
        throw new Error(
          body.message ||
            body.error ||
            "ไม่สามารถอนุมัติได้",
        );
      }

      onDecided?.();
      onApproved?.();

      if (!skipRouterRefresh) {
        router.refresh();
      }
    } catch (caughtError) {
      setError(
        caughtError instanceof Error && caughtError.name === "AbortError"
          ? "การอนุมัติใช้เวลานานผิดปกติ กรุณาตรวจสอบสถานะที่หน้ารายละเอียดงานก่อนลองใหม่"
          : caughtError instanceof Error
            ? caughtError.message
            : "เกิดข้อผิดพลาดระหว่างอนุมัติ",
      );
    } finally {
      clearTimeout(timeoutId);
      setIsApproving(false);
      onDecisionPendingChange?.(false);
    }
  }

  async function handleReject() {
    setError(null);

    if (!decisionNote.trim()) {
      setError("กรุณาระบุเหตุผลในการปฏิเสธ");
      return;
    }

    setIsRejecting(true);
    onDecisionPendingChange?.(true);

    const timeoutController = new AbortController();
    const timeoutId = setTimeout(
      () => timeoutController.abort(),
      120000,
    );

    try {
      const response = await fetch(
        `/api/approvals/${approvalId}/reject`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            tenantId,
            decisionNote: decisionNote.trim(),
          }),
          signal: timeoutController.signal,
        },
      );

      const body = (await response.json()) as {
        error?: string;
        message?: string;
      };

      if (!response.ok) {
        throw new Error(
          body.message ||
            body.error ||
            "ไม่สามารถปฏิเสธได้",
        );
      }

      setIsRejectFormOpen(false);
      setDecisionNote("");
      onDecided?.();

      if (!skipRouterRefresh) {
        router.refresh();
      }
    } catch (caughtError) {
      setError(
        caughtError instanceof Error && caughtError.name === "AbortError"
          ? "การปฏิเสธใช้เวลานานผิดปกติ กรุณาตรวจสอบสถานะที่หน้ารายละเอียดงานก่อนลองใหม่"
          : caughtError instanceof Error
            ? caughtError.message
            : "เกิดข้อผิดพลาดระหว่างปฏิเสธ",
      );
    } finally {
      clearTimeout(timeoutId);
      setIsRejecting(false);
      onDecisionPendingChange?.(false);
    }
  }

  async function handleRequestRevision() {
    setError(null);

    if (!revisionNote.trim()) {
      setError("กรุณาระบุคำแนะนำในการแก้ไข");
      return;
    }

    setIsRequestingRevision(true);
    onDecisionPendingChange?.(true);

    // Requesting a revision re-runs the affected creative step(s) and then
    // an AI gate re-review before this resolves -- give it the same
    // generous ceiling as Approve's own resume, for the same reason (this
    // app runs single-core, and a legitimate image/video regeneration can
    // take a while).
    const timeoutController = new AbortController();
    const timeoutId = setTimeout(
      () => timeoutController.abort(),
      120000,
    );

    try {
      const response = await fetch(
        `/api/approvals/${approvalId}/request-revision`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            tenantId,
            decisionNote: revisionNote.trim(),
          }),
          signal: timeoutController.signal,
        },
      );

      const body = (await response.json()) as {
        error?: string;
        message?: string;
      };

      if (!response.ok) {
        throw new Error(
          body.message ||
            body.error ||
            "ไม่สามารถส่งกลับให้แก้ไขได้",
        );
      }

      setIsRevisionFormOpen(false);
      setRevisionNote("");
      onDecided?.();

      if (!skipRouterRefresh) {
        router.refresh();
      }
    } catch (caughtError) {
      setError(
        caughtError instanceof Error && caughtError.name === "AbortError"
          ? "การส่งกลับให้แก้ไขใช้เวลานานผิดปกติ กรุณาตรวจสอบสถานะที่หน้ารายละเอียดงานก่อนลองใหม่"
          : caughtError instanceof Error
            ? caughtError.message
            : "เกิดข้อผิดพลาดระหว่างส่งกลับให้แก้ไข",
      );
    } finally {
      clearTimeout(timeoutId);
      setIsRequestingRevision(false);
      onDecisionPendingChange?.(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-3">
        {hideApprove ? null : (
          <button
            type="button"
            onClick={() => void handleApprove()}
            disabled={isBusy}
            className="inline-flex min-h-11 items-center justify-center rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-bold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:bg-emerald-300"
          >
            {isApproving
              ? "กำลังอนุมัติ..."
              : thai
                ? "อนุมัติ"
                : "Approve"}
          </button>
        )}

        {allowRevisionRequest ? (
          <button
            type="button"
            onClick={() => {
              setIsRejectFormOpen(false);
              setIsRevisionFormOpen((current) => !current);
            }}
            disabled={isBusy}
            className="inline-flex min-h-11 items-center justify-center rounded-xl border border-amber-300 bg-white px-5 py-2.5 text-sm font-bold text-amber-700 hover:bg-amber-50 disabled:cursor-not-allowed disabled:text-amber-300"
          >
            {thai ? "ส่งกลับให้แก้" : "Request Revision"}
          </button>
        ) : null}

        <button
          type="button"
          onClick={() => {
            setIsRevisionFormOpen(false);
            setIsRejectFormOpen((current) => !current);
          }}
          disabled={isBusy}
          className="inline-flex min-h-11 items-center justify-center rounded-xl border border-red-300 bg-white px-5 py-2.5 text-sm font-bold text-red-700 hover:bg-red-50 disabled:cursor-not-allowed disabled:text-red-300"
        >
          {thai ? "ปฏิเสธ" : "Reject"}
        </button>
      </div>

      {isRevisionFormOpen ? (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-4">
          <label
            htmlFor="revision-note"
            className="text-sm font-bold text-amber-900"
          >
            {thai
              ? "คำแนะนำในการแก้ไข (จำเป็น)"
              : "Revision Guidance (required)"}
          </label>

          <textarea
            id="revision-note"
            value={revisionNote}
            onChange={(event) =>
              setRevisionNote(event.target.value)
            }
            disabled={isRequestingRevision}
            rows={3}
            placeholder="ระบุสิ่งที่ต้องแก้ไข ทีมที่เกี่ยวข้องจะนำไปแก้แล้วส่งกลับมาตรวจอีกครั้ง..."
            className="mt-2 w-full resize-y rounded-xl border border-amber-300 bg-white px-4 py-3 text-sm leading-6 text-slate-950 outline-none placeholder:text-slate-400 focus:border-amber-500 focus:ring-4 focus:ring-amber-100 disabled:bg-slate-100"
          />

          <button
            type="button"
            onClick={() => void handleRequestRevision()}
            disabled={isRequestingRevision}
            className="mt-3 inline-flex min-h-10 items-center justify-center rounded-xl bg-amber-600 px-5 py-2 text-sm font-bold text-white hover:bg-amber-700 disabled:cursor-not-allowed disabled:bg-amber-300"
          >
            {isRequestingRevision
              ? "กำลังส่งกลับให้แก้..."
              : thai
                ? "ยืนยันส่งกลับให้แก้"
                : "Confirm Revision Request"}
          </button>
        </div>
      ) : null}

      {isRejectFormOpen ? (
        <div className="rounded-xl border border-red-200 bg-red-50 p-4">
          <label
            htmlFor="decision-note"
            className="text-sm font-bold text-red-900"
          >
            {thai ? "เหตุผล (จำเป็น)" : "Decision Note (required)"}
          </label>

          <textarea
            id="decision-note"
            value={decisionNote}
            onChange={(event) =>
              setDecisionNote(event.target.value)
            }
            disabled={isRejecting}
            rows={3}
            placeholder="ระบุเหตุผลที่ปฏิเสธคำขอนี้..."
            className="mt-2 w-full resize-y rounded-xl border border-red-300 bg-white px-4 py-3 text-sm leading-6 text-slate-950 outline-none placeholder:text-slate-400 focus:border-red-500 focus:ring-4 focus:ring-red-100 disabled:bg-slate-100"
          />

          <button
            type="button"
            onClick={() => void handleReject()}
            disabled={isRejecting}
            className="mt-3 inline-flex min-h-10 items-center justify-center rounded-xl bg-red-600 px-5 py-2 text-sm font-bold text-white hover:bg-red-700 disabled:cursor-not-allowed disabled:bg-red-300"
          >
            {isRejecting
              ? "กำลังปฏิเสธ..."
              : thai
                ? "ยืนยันการปฏิเสธ"
                : "Confirm Reject"}
          </button>
        </div>
      ) : null}

      {error ? (
        <p className="text-sm font-semibold text-red-700">
          {error}
        </p>
      ) : null}
    </div>
  );
}
