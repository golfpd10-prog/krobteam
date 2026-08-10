"use client";

// Generic confirm-before-destructive-action modal -- no equivalent existed
// anywhere in the codebase before this (checked: every prior "delete X"
// button either fired immediately or used window.confirm()). Styled after
// UpgradeRequiredModal.tsx (layout.tsx's other top-level modal), the only
// existing modal on the owner-* (non-Studio) design system.
export default function ConfirmDialog({
  title,
  message,
  confirmLabel = "ยืนยัน",
  cancelLabel = "ยกเลิก",
  danger = false,
  isConfirming = false,
  onConfirm,
  onCancel,
}: {
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  isConfirming?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/40 px-4"
      onClick={onCancel}
    >
      <div
        className="w-full max-w-[380px] rounded-2xl border border-owner-border bg-owner-surface p-6 text-center shadow-xl"
        onClick={(event) => event.stopPropagation()}
      >
        <h2 className="mb-1.5 text-[15px] font-bold text-owner-ink">
          {title}
        </h2>

        <p className="mb-5 text-[13px] text-owner-ink-2">{message}</p>

        <div className="flex justify-center gap-2">
          <button
            type="button"
            onClick={onCancel}
            disabled={isConfirming}
            style={{ color: "#4C5771" }}
            className="rounded-lg border border-owner-border px-4 py-2 text-[13px] font-semibold disabled:opacity-50"
          >
            {cancelLabel}
          </button>

          <button
            type="button"
            onClick={onConfirm}
            disabled={isConfirming}
            style={{ color: "#FFFFFF" }}
            className={[
              "rounded-lg px-4 py-2 text-[13px] font-semibold disabled:opacity-50",
              danger ? "bg-owner-critical" : "bg-owner-brand",
            ].join(" ")}
          >
            {isConfirming ? "กำลังดำเนินการ..." : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
