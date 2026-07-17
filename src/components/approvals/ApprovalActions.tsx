"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

type ApprovalActionsProps = {
  approvalId: number;
  tenantId: number;
  onDecisionPendingChange?: (pending: boolean) => void;
  onDecided?: () => void;
};

export default function ApprovalActions({
  approvalId,
  tenantId,
  onDecisionPendingChange,
  onDecided,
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

    try {
      const response = await fetch(
        `/api/approvals/${approvalId}/approve`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ tenantId }),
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
      router.refresh();
    } catch (caughtError) {
      setError(
        caughtError instanceof Error
          ? caughtError.message
          : "เกิดข้อผิดพลาดระหว่างอนุมัติ",
      );
    } finally {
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
      router.refresh();
    } catch (caughtError) {
      setError(
        caughtError instanceof Error
          ? caughtError.message
          : "เกิดข้อผิดพลาดระหว่างปฏิเสธ",
      );
    } finally {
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
          {isApproving ? "กำลังอนุมัติ..." : "Approve"}
        </button>

        <button
          type="button"
          onClick={() =>
            setIsRejectFormOpen((current) => !current)
          }
          disabled={isBusy}
          className="inline-flex min-h-11 items-center justify-center rounded-xl border border-red-300 bg-white px-5 py-2.5 text-sm font-bold text-red-700 hover:bg-red-50 disabled:cursor-not-allowed disabled:text-red-300"
        >
          Reject
        </button>
      </div>

      {isRejectFormOpen ? (
        <div className="rounded-xl border border-red-200 bg-red-50 p-4">
          <label
            htmlFor="decision-note"
            className="text-sm font-bold text-red-900"
          >
            Decision Note (required)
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
