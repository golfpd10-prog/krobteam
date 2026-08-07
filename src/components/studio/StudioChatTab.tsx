"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";

const SESSION_STORAGE_KEY = "krobstudio-chat-session-id";

const IMAGE_CREDIT_COST = 15;

const STYLE_CHIPS = [
  "มินิมอล สะอาดตา",
  "หรูหรา พรีเมียม",
  "สดใส สนุกสนาน",
  "วินเทจ อบอุ่น",
];

type StudioAsset = {
  id: number;
  type: "image" | "video";
  fileUrl: string;
};

type StudioMessage = {
  id: string;
  role: "owner" | "studio";
  content: string;
  asset?: StudioAsset | null;
  insufficientCredits?: boolean;
};

function createMessageId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export default function StudioChatTab({
  tenantId,
  onAssetCreated,
  balance,
}: {
  tenantId: number;
  onAssetCreated: () => void;
  balance: number | null;
}) {
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [messages, setMessages] = useState<StudioMessage[]>([]);
  const [input, setInput] = useState("");
  const [isSending, setIsSending] = useState(false);
  const [referenceImageUrl, setReferenceImageUrl] = useState<string | null>(
    null,
  );
  const [isUploadingReference, setIsUploadingReference] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let isCancelled = false;

    async function restoreSession() {
      let restoredSessionId: string | null = null;

      try {
        restoredSessionId = window.localStorage.getItem(
          SESSION_STORAGE_KEY,
        );
      } catch {
        restoredSessionId = null;
      }

      if (!isCancelled) {
        setSessionId(restoredSessionId);
      }
    }

    void restoreSession();

    return () => {
      isCancelled = true;
    };
  }, []);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  async function handleAttachReference(file: File | null) {
    if (!file) {
      return;
    }

    setIsUploadingReference(true);

    try {
      const formData = new FormData();
      formData.append("file", file);

      const response = await fetch("/api/app/studio/upload", {
        method: "POST",
        body: formData,
      });

      const body = (await response.json()) as {
        url?: string;
        error?: string;
      };

      if (response.ok && body.url) {
        setReferenceImageUrl(body.url);
      }
    } finally {
      setIsUploadingReference(false);
    }
  }

  function handleStyleChip(style: string) {
    setInput((current) =>
      current.trim() ? `${current.trim()} (${style})` : style,
    );
  }

  async function handleSend() {
    const question = input.trim();

    if (!question || isSending) {
      return;
    }

    setInput("");
    setIsSending(true);

    const attachedReferenceUrl = referenceImageUrl;
    setReferenceImageUrl(null);

    setMessages((current) => [
      ...current,
      { id: createMessageId(), role: "owner", content: question },
    ]);

    try {
      // No `mode` field -- Studio's chat only ever generates real images
      // right now (see the toggle removal note in the JSX below). The
      // backend route still defaults to image mode when `mode` is absent.
      const response = await fetch("/api/krobstudio/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tenantId,
          question,
          sessionId,
          referenceImageUrl: attachedReferenceUrl,
        }),
      });

      const body = (await response.json()) as {
        sessionId?: string;
        answer?: string;
        asset?: StudioAsset | null;
        insufficientCredits?: boolean;
        error?: string;
        message?: string;
      };

      if (body.sessionId) {
        setSessionId(body.sessionId);
        try {
          window.localStorage.setItem(
            SESSION_STORAGE_KEY,
            body.sessionId,
          );
        } catch {
          // Private browsing / storage disabled -- conversation still
          // works for this tab session, just won't persist across reloads.
        }
      }

      setMessages((current) => [
        ...current,
        {
          id: createMessageId(),
          role: "studio",
          content:
            body.answer ??
            body.message ??
            body.error ??
            "เกิดข้อผิดพลาด กรุณาลองใหม่อีกครั้งค่ะ",
          asset: body.asset ?? null,
          insufficientCredits: body.insufficientCredits ?? false,
        },
      ]);

      if (body.asset) {
        onAssetCreated();
      }
    } catch {
      setMessages((current) => [
        ...current,
        {
          id: createMessageId(),
          role: "studio",
          content: "เชื่อมต่อไม่สำเร็จ กรุณาลองใหม่อีกครั้งค่ะ",
        },
      ]);
    } finally {
      setIsSending(false);
    }
  }

  // null balance = still loading -- don't flash the top-up button before
  // the real number arrives. IMAGE_CREDIT_COST is the only real cost this
  // UI ever charges (see the comment above the "รูปภาพ" chip: video mode
  // isn't offered here), so this is exact, not an estimate.
  const remainingCredit =
    balance === null ? null : balance - IMAGE_CREDIT_COST;
  const hasInsufficientCredit =
    remainingCredit !== null && remainingCredit < 0;

  return (
    <div className="flex h-[600px] flex-col rounded-[18px] border border-[#DFE5F3] bg-white shadow-[0_10px_30px_rgba(16,25,54,0.04)]">
      <div className="flex-1 overflow-y-auto px-4 py-4">
        {messages.length === 0 && (
          <p className="text-[13px] text-[#687292]">
            อธิบายภาพที่อยากได้ เช่น &quot;ทำโปสเตอร์โปรโมชั่นกาแฟลดราคา
            พื้นหลังสีน้ำตาลอบอุ่น&quot; แล้วส่งข้อความได้เลยค่ะ
          </p>
        )}

        <div className="flex flex-col gap-3">
          {messages.map((message) => (
            <div
              key={message.id}
              className={
                message.role === "owner"
                  ? "ml-auto max-w-[80%] rounded-[18px] bg-[#101936] px-3.5 py-2.5 text-[13.5px] text-[#F3F6FF]"
                  : "mr-auto max-w-[80%] rounded-[18px] border border-[#DFE5F3] bg-white px-3.5 py-2.5 text-[13.5px] text-[#101936]"
              }
            >
              <p className="whitespace-pre-wrap">{message.content}</p>

              {message.asset && message.asset.type === "image" && (
                <img
                  src={message.asset.fileUrl}
                  alt="ภาพที่สร้างโดย KrobStudio"
                  className="mt-2.5 max-w-full rounded-[14px] border border-[#DFE5F3]"
                />
              )}

              {/* No video/storyboard mode can be triggered from this UI
                  anymore (see below) -- this branch only guards against a
                  studio_assets row of type 'video' ever existing from some
                  other path, so an unexpected one still renders sanely
                  instead of trying (and failing) to <img> a null file. */}
              {message.asset && message.asset.type === "video" && (
                <div className="mt-2.5 rounded-[12px] border border-dashed border-[#C98500] bg-white px-3 py-2.5 text-[12px] font-semibold text-[#C98500]">
                  แผนงาน (storyboard) — ยังไม่ใช่ไฟล์วิดีโอจริง
                </div>
              )}
            </div>
          ))}
        </div>

        <div ref={bottomRef} />
      </div>

      <div className="border-t border-[#DFE5F3] px-3.5 py-3">
        <div className="mb-2.5 flex flex-wrap gap-1.5">
          {STYLE_CHIPS.map((style) => (
            <button
              key={style}
              type="button"
              onClick={() => handleStyleChip(style)}
              className="rounded-full bg-owner-brand-soft px-3 py-1 text-[11.5px] font-semibold text-owner-brand-dark hover:bg-[#CFE0FF]"
            >
              {style}
            </button>
          ))}
        </div>

        {/* คลิป (storyboard) mode intentionally removed from Studio's chat --
            storyboard planning already belongs to the Marketing Department
            pipeline (video-creator.ts / runVideoCreator), not to Studio.
            Studio only offers "รูปภาพ" for now. A real "คลิป" option (8s/16s
            fixed-length choices) will be reintroduced here once a real
            video-generation API is wired up (see the Kie.ai/Runway/Veo/
            Luma/Pika research pass) -- the backend chat route
            (src/app/api/krobstudio/chat/route.ts) still accepts and handles
            mode: "video" today, this UI just never sends it. */}
        <div className="mb-2.5 flex items-center gap-2">
          <span className="rounded-full bg-[#101936] px-3.5 py-1.5 text-[12px] font-semibold text-[#F3F6FF]">
            รูปภาพ ({IMAGE_CREDIT_COST} เครดิต)
          </span>
        </div>

        {referenceImageUrl && (
          <div className="mb-2.5 flex items-center gap-2">
            <img
              src={referenceImageUrl}
              alt="รูปอ้างอิง"
              className="h-10 w-10 rounded-[8px] border border-[#DFE5F3] object-cover"
            />
            <span className="text-[11.5px] text-[#687292]">
              แนบรูปอ้างอิงแล้ว
            </span>
            <button
              type="button"
              onClick={() => setReferenceImageUrl(null)}
              className="text-[11px] font-semibold text-[#146BFF]"
            >
              เอาออก
            </button>
          </div>
        )}

        <div className="flex gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(event) =>
              void handleAttachReference(
                event.target.files?.[0] ?? null,
              )
            }
          />

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={isUploadingReference}
            title="แนบรูปอ้างอิง"
            className="shrink-0 rounded-[10px] border border-[#DFE5F3] px-3 py-2.5 text-[15px] text-[#687292] hover:text-[#101936] disabled:opacity-50"
          >
            📎
          </button>

          <input
            type="text"
            value={input}
            onChange={(event) => setInput(event.target.value)}
            onKeyDown={(event) => {
              if (
                event.key === "Enter" &&
                !event.shiftKey &&
                !hasInsufficientCredit
              ) {
                event.preventDefault();
                void handleSend();
              }
            }}
            placeholder="อธิบายภาพที่อยากได้..."
            disabled={isSending}
            className="min-w-0 flex-1 rounded-[14px] border border-[#DFE5F3] bg-[#FFFFFF] px-3.5 py-2.5 text-[13.5px] text-[#101936] outline-none focus:border-[#146BFF]"
          />

          {/* color is inline -- see StudioEntityModal.tsx's palette note:
              globals.css's unlayered `button { color: inherit }` beats any
              Tailwind text-* class on a <button>. */}
          {hasInsufficientCredit ? (
            <Link
              href="/app/billing"
              className="flex shrink-0 items-center rounded-[14px] bg-[#C98500] px-4 py-2.5 text-[13.5px] font-semibold"
              style={{ color: "#101936" }}
            >
              เติมเครดิต
            </Link>
          ) : (
            <button
              type="button"
              onClick={() => void handleSend()}
              disabled={isSending || !input.trim()}
              className="rounded-[14px] bg-[#101936] px-4 py-2.5 text-[13.5px] font-semibold disabled:opacity-50"
              style={{ color: "#F3F6FF" }}
            >
              {isSending ? "กำลังสร้าง..." : "ส่ง"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
