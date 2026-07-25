"use client";

import { usePathname } from "next/navigation";

import type { SecretaryKnowledgeBase } from "@/app/secretary-mali/page";
import SecretaryMaliChat from "@/components/secretary-mali/SecretaryMaliChat";
import { useChatWidget } from "@/components/secretary-mali/ChatWidgetProvider";

export default function OwnerChatWidget({
  knowledgeBases,
}: {
  knowledgeBases: SecretaryKnowledgeBase[];
}) {
  const { isOpen, toggleChat, closeChat } = useChatWidget();
  const pathname = usePathname();

  // The dashboard ("/app") already embeds a full Mali chat panel inline --
  // the floating "ม" button opening a second entry point to the exact same
  // conversation right next to it read as a duplicate (see AGENTS.md bug
  // report). Every other page has no inline chat of its own, so the
  // floating drawer stays their only way to reach Mali.
  const isDashboard = pathname === "/app";

  if (isDashboard && !isOpen) {
    return null;
  }

  return (
    <>
      {isOpen ? null : (
        <button
          type="button"
          onClick={toggleChat}
          aria-label="เปิดแชทกับมะลิ"
          // owner-brand-dark (not owner-brand) -- white-on-owner-brand
          // measures ~3.4:1, under the 4.5:1 AA minimum for text this
          // size; owner-brand-dark clears it (~5.3:1). See AGENTS.md bug
          // report ("สีตัดกันไม่พอ มองเห็นยาก").
          className="fixed bottom-6 right-6 z-[70] flex h-14 w-14 items-center justify-center rounded-full bg-owner-brand-dark text-2xl font-bold text-white shadow-[0_6px_18px_rgba(20,22,26,0.25)] hover:brightness-110"
        >
          ม
        </button>
      )}

      {/*
       * A real flex sibling (in the shell's top-level flex row, see
       * /app/layout.tsx), not a `fixed` overlay -- so opening it actually
       * reserves layout width and the main content's `flex-1` reflows into
       * whatever's left, instead of the drawer floating on top and hiding
       * whatever's underneath. w-0 (closed) keeps SecretaryMaliChat always
       * mounted (never unmounted/remounted by open/close) so its
       * conversation state survives every toggle -- only this wrapper's
       * width changes.
       *
       * Below the lg breakpoint there usually isn't room to reserve half
       * the screen for a second column, so it falls back to the previous
       * full-screen fixed-overlay behavior there instead of squeezing main
       * content into a sliver.
       */}
      <div
        className={[
          "flex flex-col overflow-hidden border-owner-border bg-owner-surface transition-[width] duration-300 ease-out",
          isOpen
            ? "fixed inset-0 z-[75] w-full border-l shadow-[-8px_0_24px_rgba(0,0,0,0.08)] lg:static lg:z-auto lg:w-1/2 lg:shadow-none"
            : "w-0",
        ].join(" ")}
      >
        <div className="flex h-full min-h-0 w-full min-w-[320px] flex-1 flex-col">
          <div className="flex items-center gap-2.5 border-b border-owner-border px-4 py-3.5">
            <div className="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-full bg-owner-brand-dark text-[13px] font-bold text-white">
              ม
            </div>

            <div>
              <b className="block text-sm text-owner-ink">
                มะลิ
              </b>
            </div>

            <button
              type="button"
              onClick={closeChat}
              aria-label="ปิดแชท"
              className="ml-auto px-2 py-1 text-lg text-owner-muted hover:text-owner-ink"
            >
              ✕
            </button>
          </div>

          <div className="min-h-0 flex-1">
            <SecretaryMaliChat
              knowledgeBases={knowledgeBases}
              hideTechnicalDetails
              variant="widget"
            />
          </div>
        </div>
      </div>
    </>
  );
}
