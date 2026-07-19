"use client";

import type { SecretaryKnowledgeBase } from "@/app/secretary-mali/page";
import SecretaryMaliChat from "@/components/secretary-mali/SecretaryMaliChat";
import { useChatWidget } from "@/components/secretary-mali/ChatWidgetProvider";

export default function OwnerChatWidget({
  knowledgeBases,
}: {
  knowledgeBases: SecretaryKnowledgeBase[];
}) {
  const { isOpen, toggleChat, closeChat } = useChatWidget();

  return (
    <>
      <button
        type="button"
        onClick={toggleChat}
        aria-label="เปิดแชทกับมะลิ"
        className="fixed bottom-6 right-6 z-[70] flex h-14 w-14 items-center justify-center rounded-full bg-owner-brand text-2xl font-bold text-white shadow-[0_6px_18px_rgba(20,22,26,0.25)] hover:bg-owner-brand-dark"
      >
        ม
      </button>

      <div
        className={[
          // right-0 is unconditional (the drawer always anchors to the right
          // edge) -- visibility is toggled purely via translate-x, never a
          // second conflicting `right` utility. Two simultaneously-applied
          // `right-*` classes previously fought each other (whichever
          // Tailwind happened to emit later in its generated stylesheet won
          // regardless of isOpen), which is why the close button did nothing.
          "fixed bottom-0 right-0 top-0 z-[75] flex w-full max-w-[400px] flex-col border-l border-owner-border bg-owner-surface shadow-[-8px_0_24px_rgba(0,0,0,0.08)] transition-transform duration-300 ease-out",
          isOpen ? "translate-x-0" : "translate-x-full",
        ].join(" ")}
      >
        <div className="flex items-center gap-2.5 border-b border-owner-border px-4 py-3.5">
          <div className="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-full bg-owner-brand text-[13px] font-bold text-white">
            ม
          </div>

          <div>
            <b className="block text-sm text-owner-ink">
              มะลิ — เลขาฯ AI ของร้าน
            </b>
            <span className="block text-[11.5px] text-owner-good">
              ● พร้อมทำงาน
            </span>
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
    </>
  );
}
