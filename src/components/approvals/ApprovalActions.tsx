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
};

export default function ApprovalActions({
  approvalId,
  tenantId,
  onDecisionPendingChange,
  onDecided,
  onApproved,
  skipRouterRefresh,
  thai,
}: ApprovalActionsProps) {
  const router = useRouter();

  const [isApproving, setIsApproving] = useState(false);
  const [isRejecting, setIsRejecting] = useState(false);
  const [isRejectFormOpen, setIsRejectFormOpen] =
    useState(false);
  const [decisionNote, setDecisionNote] = useState("");
  const [error, setError] = useState<string | null>(null);

  const isBusy = isApproving || isRejecting;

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

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-3">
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

        <button
          type="button"
          onClick={() =>
            setIsRejectFormOpen((current) => !current)
          }
          disabled={isBusy}
          className="inline-flex min-h-11 items-center justify-center rounded-xl border border-red-300 bg-white px-5 py-2.5 text-sm font-bold text-red-700 hover:bg-red-50 disabled:cursor-not-allowed disabled:text-red-300"
        >
          {thai ? "ปฏิเสธ" : "Reject"}
        </button>
      </div>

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
