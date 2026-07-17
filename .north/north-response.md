### 1. Decision

Implement Secretary มะลิ v1 as a new page and component, reusing the Company Brain API (`/api/company-brain/chat`). Owner chats with มะลิ (one-on-one), มะลิ interprets commands, queries Company Brain, and summarizes results. No schema or production changes. Minimum viable UI for chat and summary.

---

### 2. Files

#### `src/app/secretary-mali/page.tsx` (NEW)

```tsx
import MainLayout from "@/components/layout/MainLayout";
import PageHeader from "@/components/ui/PageHeader";
import SecretaryMaliChat from "@/components/secretary-mali/SecretaryMaliChat";

export default function SecretaryMaliPage() {
  return (
    <MainLayout>
      <div className="min-h-full bg-slate-100 px-6 py-8 lg:px-8">
        <div className="mx-auto max-w-2xl">
          <PageHeader
            eyebrow="Secretary Mali"
            title="มะลิ เลขาส่วนตัว"
            description="พูดคุย สั่งงาน และรับสรุปผลจากเลขา AI ส่วนตัวของคุณ"
          />
          <div className="mt-6">
            <SecretaryMaliChat />
          </div>
        </div>
      </div>
    </MainLayout>
  );
}
```

---

#### `src/components/secretary-mali/SecretaryMaliChat.tsx` (NEW)

```tsx
"use client";

import { useState, useRef, useEffect, FormEvent } from "react";

type ChatMessage = {
  id: string;
  role: "owner" | "mali";
  content: string;
  processingTimeMs?: number;
  model?: string | null;
  totalTokens?: number | null;
};

function createMessageId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export default function SecretaryMaliChat() {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, isLoading]);

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const question = input.trim();
    if (!question) {
      setError("กรุณาพิมพ์ข้อความหรือคำสั่ง");
      return;
    }
    setError(null);

    const ownerMessage: ChatMessage = {
      id: createMessageId(),
      role: "owner",
      content: question,
    };
    setMessages((msgs) => [...msgs, ownerMessage]);
    setInput("");
    setIsLoading(true);

    try {
      // Secretary Mali interprets the command and queries Company Brain
      const response = await fetch("/api/company-brain/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          question,
          // For MVP, use the first available tenant/knowledge base (simulate secretary's "default brain")
          tenantId: 1,
          knowledgeBaseId: 1,
          topK: 5,
          sessionId,
        }),
      });

      const data = await response.json();

      if (!response.ok || !data.answer) {
        throw new Error(data.message || data.error || "เกิดข้อผิดพลาด");
      }

      setSessionId(data.sessionId);

      // Secretary Mali summarizes and returns the answer
      const maliMessage: ChatMessage = {
        id: createMessageId(),
        role: "mali",
        content: data.answer,
        processingTimeMs: data.processingTimeMs,
        model: data.generation?.model,
        totalTokens: data.generation?.totalTokens,
      };
      setMessages((msgs) => [...msgs, maliMessage]);
    } catch (err: any) {
      setError(err.message || "เกิดข้อผิดพลาด");
      setMessages((msgs) => msgs.filter((m) => m.id !== ownerMessage.id));
      setInput(question);
    } finally {
      setIsLoading(false);
      inputRef.current?.focus();
    }
  }

  function handleNewChat() {
    setMessages([]);
    setSessionId(null);
    setInput("");
    setError(null);
    inputRef.current?.focus();
  }

  return (
    <div className="rounded-2xl border border-emerald-200 bg-white shadow-sm p-4">
      <div className="flex items-center justify-between mb-2">
        <h2 className="font-bold text-emerald-900">เลขามะลิ v1</h2>
        <button
          className="text-xs text-emerald-600 hover:underline"
          onClick={handleNewChat}
          disabled={isLoading}
        >
          เริ่มแชทใหม่
        </button>
      </div>
      <div className="h-72 overflow-y-auto bg-emerald-50 rounded p-3 mb-3">
        {messages.length === 0 && (
          <div className="text-center text-emerald-700 text-sm mt-10">
            👩🏻‍💼 มะลิ: สวัสดีค่ะ! มีอะไรให้มะลิช่วยไหมคะ?
          </div>
        )}
        {messages.map((msg) => (
          <div
            key={msg.id}
            className={`mb-3 flex ${msg.role === "owner" ? "justify-end" : "justify-start"}`}
          >
            <div
              className={`max-w-xs px-3 py-2 rounded-lg text-sm whitespace-pre-line ${
                msg.role === "owner"
                  ? "bg-emerald-200 text-right text-emerald-900"
                  : "bg-white border border-emerald-200 text-emerald-900"
              }`}
            >
              {msg.role === "owner" ? "คุณ: " : "มะลิ: "}
              {msg.content}
              {msg.processingTimeMs && (
                <div className="mt-1 text-xs text-emerald-500">
                  ⏱️ {msg.processingTimeMs} ms
                </div>
              )}
            </div>
          </div>
        ))}
        {isLoading && (
          <div className="flex justify-start mb-3">
            <div className="max-w-xs px-3 py-2 rounded-lg bg-white border border-emerald-200 text-emerald-400 text-sm animate-pulse">
              มะลิกำลังคิด...
            </div>
          </div>
        )}
        <div ref={bottomRef} />
      </div>
      <form onSubmit={handleSubmit} className="flex gap-2">
        <input
          ref={inputRef}
          className="flex-1 rounded border border-emerald-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-400"
          placeholder="พิมพ์คำสั่งหรือสอบถามงานที่ต้องการ"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          disabled={isLoading}
          autoFocus
        />
        <button
          type="submit"
          className="bg-emerald-600 text-white px-4 py-2 rounded font-bold text-sm disabled:opacity-50"
          disabled={isLoading}
        >
          ส่ง
        </button>
      </form>
      {error && (
        <div className="mt-2 text-red-600 text-xs">{error}</div>
      )}
      <div className="mt-2 text-xs text-emerald-500">
        * มะลิจะสรุปผลและตอบกลับโดยใช้ Company Brain
      </div>
    </div>
  );
}
```

---

### 3. Commands

```sh
npx tsc --noEmit
npm run lint
npm run build
```

_No automated test script is configured._

---

### 4. Expected Result

- `/secretary-mali` page is available.
- Owner can chat with Secretary มะลิ (one-on-one).
- มะลิ receives commands, queries Company Brain, and summarizes results back to Owner.
- No database or production changes.
- Minimum UI: chat window, input, and summary.

---

### 5. Risks and Approval

- No production deployment or schema change (no CEO approval required).
- MVP uses hardcoded tenantId/knowledgeBaseId=1; in production, must select actual company context.
- No access control or multi-tenant logic in this MVP.
- No automated test coverage for this feature.
