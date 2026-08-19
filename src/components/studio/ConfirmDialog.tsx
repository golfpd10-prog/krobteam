"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";

// Shared accessible confirmation-dialog shell -- built for item #5's
// "confirm before generate" and item #6's "confirm before post/schedule"
// requirements (2026-08-19 Studio fix pass), so both reuse one focus-trap/
// Escape/ARIA implementation instead of duplicating it. Visual shell
// (backdrop, panel size/radius/shadow) matches StudioEntityModal.tsx's
// existing convention; the accessibility behavior below (role="dialog",
// aria-modal, aria-labelledby/describedby, initial focus, a real Tab
// focus trap, Escape-to-close) is new -- StudioEntityModal.tsx and
// StudioProductCatalogModal.tsx predate this and were not retrofitted
// here (out of scope for the 8 named items in this pass; a reasonable
// follow-up, not done silently -- flagged in this pass's own report).
const FOCUSABLE_SELECTOR =
  'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])';

export default function ConfirmDialog({
  title,
  description,
  children,
  confirmLabel,
  cancelLabel = "ย้อนกลับไปแก้ไข",
  isConfirming,
  confirmDisabled,
  onConfirm,
  onCancel,
}: {
  title: string;
  description?: string;
  children?: ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  isConfirming: boolean;
  confirmDisabled?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const titleId = useId();
  const descriptionId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  // isConfirming read inside the keydown handler via a ref, not a
  // useEffect dependency -- re-subscribing the listener on every
  // isConfirming flip would risk a stale closure mid-keystroke; a ref
  // read always sees the latest value without that churn.
  const isConfirmingRef = useRef(isConfirming);

  useEffect(() => {
    isConfirmingRef.current = isConfirming;
  }, [isConfirming]);

  useEffect(() => {
    const panel = panelRef.current;

    if (!panel) {
      return;
    }

    // Focus-return-on-close (2026-08-20 audit pass): whatever had focus
    // right before this dialog mounted -- almost always the "Post"/
    // "Schedule"/"Generate" button that opened it -- gets focus back once
    // the dialog unmounts, so a keyboard user isn't dropped back at the
    // top of the page. Captured once, not re-read on every render.
    const triggerElement = document.activeElement as HTMLElement | null;

    // Initial focus lands inside the dialog, not left on whatever
    // triggered it -- required for the "Focus ต้องอยู่ภายใน dialog ขณะเปิด"
    // rule. Prefers the cancel button (the safe, non-destructive default)
    // over the confirm button, matching standard confirm-dialog practice
    // (accidental Enter should never trigger the risky action).
    const cancelButton = panel.querySelector<HTMLElement>(
      '[data-confirm-dialog-cancel="true"]',
    );
    (cancelButton ?? panel.querySelector<HTMLElement>(FOCUSABLE_SELECTOR))?.focus();

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        // "Escape closes it only before sending starts" (2026-08-20 audit
        // pass, item #4) -- once isConfirming is true, a stray Escape
        // must not abandon an in-flight post/schedule/generate call that
        // has no way to actually be cancelled server-side.
        if (isConfirmingRef.current) {
          return;
        }

        event.preventDefault();
        onCancel();
        return;
      }

      if (event.key !== "Tab" || !panel) {
        return;
      }

      const focusable = Array.from(
        panel.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
      ).filter((el) => !el.hasAttribute("disabled"));

      if (focusable.length === 0) {
        return;
      }

      const first = focusable[0];
      const last = focusable[focusable.length - 1];

      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener("keydown", handleKeyDown);

    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      // Only steal focus back if it's still where the dialog put it (or
      // nowhere/body) -- if something else already moved focus elsewhere
      // (e.g. the page navigated), forcing it back onto a
      // possibly-removed trigger element would be more surprising than
      // helpful.
      if (
        triggerElement &&
        document.body.contains(triggerElement) &&
        (document.activeElement === document.body ||
          panel.contains(document.activeElement))
      ) {
        triggerElement.focus();
      }
    };
  }, [onCancel]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4"
      onClick={onCancel}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descriptionId : undefined}
        className="w-full max-w-[440px] rounded-[18px] border border-[#DFE5F3] bg-white p-6 shadow-xl"
        onClick={(event) => event.stopPropagation()}
      >
        <h2 id={titleId} className="mb-1.5 text-[16px] font-bold text-[#101936]">
          {title}
        </h2>

        {description && (
          <p id={descriptionId} className="mb-4 text-[12.5px] text-[#687292]">
            {description}
          </p>
        )}

        {children}

        <div className="mt-5 flex justify-end gap-2">
          {/* color is inline on both buttons -- globals.css's unlayered
              `button { color: inherit }` beats any Tailwind text-* class
              on a <button>, same convention as StudioEntityModal.tsx. */}
          <button
            type="button"
            data-confirm-dialog-cancel="true"
            onClick={onCancel}
            disabled={isConfirming}
            className="min-h-11 rounded-[14px] border border-[#DFE5F3] px-4 py-2 text-[13px] font-semibold disabled:opacity-50"
            style={{ color: "#687292" }}
          >
            {cancelLabel}
          </button>

          <button
            type="button"
            onClick={onConfirm}
            disabled={isConfirming || confirmDisabled}
            className="min-h-11 rounded-[14px] bg-[#146BFF] px-4 py-2 text-[13px] font-semibold disabled:opacity-50"
            style={{ color: "#FFFFFF" }}
          >
            {isConfirming ? "กำลังดำเนินการ..." : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
