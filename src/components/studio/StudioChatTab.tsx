"use client";

import { useEffect, useRef, useState } from "react";

const SESSION_STORAGE_KEY = "krobstudio-chat-session-id";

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
}: {
  tenantId: number;
  onAssetCreated: () => void;
}) {
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [messages, setMessages] = useState<StudioMessage[]>([]);
  const [input, setInput] = useState("");
  const [isSending, setIsSending] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);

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

  async function handleSend() {
    const question = input.trim();

    if (!question || isSending) {
      return;
    }

    setInput("");
    setIsSending(true);

    setMessages((current) => [
      ...current,
      { id: createMessageId(), role: "owner", content: question },
    ]);

    try {
      const response = await fetch("/api/krobstudio/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tenantId, question, sessionId }),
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

  return (
    <div className="flex h-[600px] flex-col rounded-[14px] border border-owner-border bg-owner-surface">
      <div className="flex-1 overflow-y-auto px-4 py-4">
        {messages.length === 0 && (
          <p className="text-[13px] text-owner-ink-2">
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
                  ? "ml-auto max-w-[80%] rounded-[12px] bg-owner-brand px-3.5 py-2.5 text-[13.5px] text-white"
                  : "mr-auto max-w-[80%] rounded-[12px] border border-owner-border bg-owner-plane px-3.5 py-2.5 text-[13.5px] text-owner-ink"
              }
            >
              <p className="whitespace-pre-wrap">{message.content}</p>

              {message.asset && message.asset.type === "image" && (
                <img
                  src={message.asset.fileUrl}
                  alt="ภาพที่สร้างโดย KrobStudio"
                  className="mt-2.5 max-w-full rounded-[10px] border border-owner-border"
                />
              )}

              {message.asset && message.asset.type === "video" && (
                <div className="mt-2.5 rounded-[10px] border border-dashed border-owner-warning bg-owner-plane px-3 py-2.5 text-[12px] font-semibold text-owner-warning">
                  แผนงาน (storyboard) — ยังไม่ใช่ไฟล์วิดีโอจริง
                </div>
              )}
            </div>
          ))}
        </div>

        <div ref={bottomRef} />
      </div>

      <div className="flex gap-2 border-t border-owner-border px-3.5 py-3">
        <input
          type="text"
          value={input}
          onChange={(event) => setInput(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              void handleSend();
            }
          }}
          placeholder="อธิบายภาพที่อยากได้..."
          disabled={isSending}
          className="min-w-0 flex-1 rounded-[10px] border border-owner-border bg-owner-plane px-3.5 py-2.5 text-[13.5px] text-owner-ink outline-none focus:border-owner-brand"
        />

        <button
          type="button"
          onClick={() => void handleSend()}
          disabled={isSending || !input.trim()}
          className="rounded-[10px] bg-owner-brand px-4 py-2.5 text-[13.5px] font-semibold text-white disabled:opacity-50"
        >
          {isSending ? "กำลังสร้าง..." : "ส่ง"}
        </button>
      </div>
    </div>
  );
}
