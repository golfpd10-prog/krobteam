"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent } from "react";

export type KnowledgeDocumentSummary = {
  id: number;
  title: string;
  source: string | null;
  type: string;
  internalOnly: boolean;
  createdAt: string;
  updatedAt: string;
  chunkCount: number;
};

function formatDate(value: string): string {
  // timeZone pinned explicitly -- same hydration-mismatch fix as
  // ConnectionsManager.tsx's formatDate (Round 5 #1): without it, this
  // defaults to the running environment's ambient timezone, which differs
  // between server (Node process) and browser, so the server-rendered and
  // client-rendered strings would differ.
  return new Intl.DateTimeFormat("th-TH", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Bangkok",
  }).format(new Date(value));
}

const TYPE_LABELS: Record<string, string> = {
  text: "ข้อความ",
  file: "ไฟล์",
  faq: "FAQ",
  url: "ลิงก์",
  manual: "กรอกเอง",
};

export default function KnowledgeBaseManager({
  knowledgeBaseId,
  knowledgeBaseName,
  initialDocuments,
}: {
  knowledgeBaseId: number;
  knowledgeBaseName: string;
  initialDocuments: KnowledgeDocumentSummary[];
}) {
  const router = useRouter();

  const [mode, setMode] = useState<"list" | "add" | "upload" | "edit">("list");
  const [editingId, setEditingId] = useState<number | null>(null);
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  function resetForm() {
    setMode("list");
    setEditingId(null);
    setTitle("");
    setContent("");
    setError(null);
  }

  async function handleStartEdit(doc: KnowledgeDocumentSummary) {
    setError(null);
    setEditingId(doc.id);
    setTitle(doc.title);
    setContent("กำลังโหลด...");
    setMode("edit");

    try {
      const response = await fetch(
        `/api/knowledge-bases/${knowledgeBaseId}/documents/${doc.id}`,
      );

      const body = (await response.json()) as {
        document?: { content: string };
        error?: string;
      };

      if (!response.ok || !body.document) {
        throw new Error(body.error ?? "ไม่สามารถโหลดเนื้อหาเอกสารได้");
      }

      setContent(body.document.content);
    } catch (caughtError) {
      setError(
        caughtError instanceof Error
          ? caughtError.message
          : "ไม่สามารถโหลดเนื้อหาเอกสารได้",
      );
    }
  }

  async function handleSubmitText(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setIsSaving(true);

    try {
      const isEdit = mode === "edit" && editingId !== null;
      const url = isEdit
        ? `/api/knowledge-bases/${knowledgeBaseId}/documents/${editingId}`
        : `/api/knowledge-bases/${knowledgeBaseId}/documents`;

      const response = await fetch(url, {
        method: isEdit ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title, content }),
      });

      const body = (await response.json()) as { message?: string; error?: string };

      if (!response.ok) {
        throw new Error(body.error || body.message || "บันทึกเอกสารไม่สำเร็จ");
      }

      resetForm();
      router.refresh();
    } catch (caughtError) {
      setError(
        caughtError instanceof Error
          ? caughtError.message
          : "เกิดข้อผิดพลาดระหว่างบันทึกเอกสาร",
      );
    } finally {
      setIsSaving(false);
    }
  }

  async function handleUpload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);

    const file = fileInputRef.current?.files?.[0];

    if (!file) {
      setError("กรุณาเลือกไฟล์");
      return;
    }

    setIsSaving(true);

    try {
      const formData = new FormData();
      formData.append("file", file);

      const response = await fetch(
        `/api/knowledge-bases/${knowledgeBaseId}/documents/upload`,
        { method: "POST", body: formData },
      );

      const body = (await response.json()) as { message?: string; error?: string };

      if (!response.ok) {
        throw new Error(body.error || body.message || "อัปโหลดไฟล์ไม่สำเร็จ");
      }

      resetForm();
      router.refresh();
    } catch (caughtError) {
      setError(
        caughtError instanceof Error
          ? caughtError.message
          : "เกิดข้อผิดพลาดระหว่างอัปโหลดไฟล์",
      );
    } finally {
      setIsSaving(false);
    }
  }

  async function handleDelete(doc: KnowledgeDocumentSummary) {
    if (!window.confirm(`ต้องการลบเอกสาร "${doc.title}" ใช่หรือไม่?`)) {
      return;
    }

    setDeletingId(doc.id);
    setError(null);

    try {
      const response = await fetch(
        `/api/knowledge-bases/${knowledgeBaseId}/documents/${doc.id}`,
        { method: "DELETE" },
      );

      const body = (await response.json()) as { message?: string; error?: string };

      if (!response.ok) {
        throw new Error(body.error || body.message || "ลบเอกสารไม่สำเร็จ");
      }

      router.refresh();
    } catch (caughtError) {
      setError(
        caughtError instanceof Error
          ? caughtError.message
          : "เกิดข้อผิดพลาดระหว่างลบเอกสาร",
      );
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <div className="space-y-5">
      <div className="rounded-[14px] border border-owner-border bg-owner-surface px-5 py-4.5">
        <div className="flex flex-wrap items-center justify-between gap-y-2">
          <div>
            <div className="text-[15px] font-bold text-owner-ink">
              คลังความรู้: {knowledgeBaseName}
            </div>
            <div className="text-[12.5px] text-owner-ink-2">
              เอกสารที่มะลิใช้อ้างอิงเวลาตอบคำถามลูกค้า
            </div>
          </div>

          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => {
                resetForm();
                setMode("add");
              }}
              className="rounded-lg bg-owner-brand px-3.5 py-2 text-[13px] font-semibold text-white hover:opacity-90"
            >
              เพิ่มเอกสารใหม่
            </button>

            <button
              type="button"
              onClick={() => {
                resetForm();
                setMode("upload");
              }}
              className="rounded-lg border border-owner-border px-3.5 py-2 text-[13px] font-semibold text-owner-ink hover:bg-owner-plane"
            >
              อัปโหลดไฟล์
            </button>
          </div>
        </div>
      </div>

      {mode === "add" || mode === "edit" ? (
        <form
          onSubmit={handleSubmitText}
          className="space-y-3 rounded-[14px] border border-owner-border bg-owner-surface px-5 py-4.5"
        >
          <div className="text-[14px] font-bold text-owner-ink">
            {mode === "edit" ? "แก้ไขเอกสาร" : "เพิ่มเอกสารใหม่ (พิมพ์ข้อความ)"}
          </div>

          <div>
            <label className="text-[12.5px] font-semibold text-owner-ink-2">
              หัวข้อ
            </label>
            <input
              type="text"
              required
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              disabled={isSaving}
              className="mt-1 min-h-10 w-full rounded-lg border border-owner-border px-3 text-[13.5px] outline-none focus:border-owner-brand"
            />
          </div>

          <div>
            <label className="text-[12.5px] font-semibold text-owner-ink-2">
              เนื้อหา
            </label>
            <textarea
              required
              rows={8}
              value={content}
              onChange={(event) => setContent(event.target.value)}
              disabled={isSaving}
              className="mt-1 w-full rounded-lg border border-owner-border px-3 py-2 text-[13.5px] outline-none focus:border-owner-brand"
            />
          </div>

          {error ? (
            <p className="text-[13px] font-semibold text-red-700">{error}</p>
          ) : null}

          <div className="flex gap-2">
            <button
              type="submit"
              disabled={isSaving}
              className="rounded-lg bg-owner-brand px-3.5 py-2 text-[13px] font-semibold text-white hover:opacity-90 disabled:opacity-50"
            >
              {isSaving ? "กำลังบันทึก..." : "บันทึก"}
            </button>

            <button
              type="button"
              onClick={resetForm}
              disabled={isSaving}
              className="rounded-lg border border-owner-border px-3.5 py-2 text-[13px] font-semibold text-owner-ink hover:bg-owner-plane"
            >
              ยกเลิก
            </button>
          </div>
        </form>
      ) : null}

      {mode === "upload" ? (
        <form
          onSubmit={handleUpload}
          className="space-y-3 rounded-[14px] border border-owner-border bg-owner-surface px-5 py-4.5"
        >
          <div className="text-[14px] font-bold text-owner-ink">อัปโหลดไฟล์</div>

          <input
            ref={fileInputRef}
            type="file"
            accept=".pdf,.docx,.txt"
            disabled={isSaving}
            className="block w-full text-[13.5px]"
          />

          <p className="text-[12px] text-owner-ink-2">
            รองรับไฟล์ PDF, DOCX, TXT ขนาดไม่เกิน 10 MB
          </p>

          {error ? (
            <p className="text-[13px] font-semibold text-red-700">{error}</p>
          ) : null}

          <div className="flex gap-2">
            <button
              type="submit"
              disabled={isSaving}
              className="rounded-lg bg-owner-brand px-3.5 py-2 text-[13px] font-semibold text-white hover:opacity-90 disabled:opacity-50"
            >
              {isSaving ? "กำลังอัปโหลด..." : "อัปโหลด"}
            </button>

            <button
              type="button"
              onClick={resetForm}
              disabled={isSaving}
              className="rounded-lg border border-owner-border px-3.5 py-2 text-[13px] font-semibold text-owner-ink hover:bg-owner-plane"
            >
              ยกเลิก
            </button>
          </div>
        </form>
      ) : null}

      <div className="rounded-[14px] border border-owner-border bg-owner-surface px-5 py-4.5">
        <div className="mb-3 text-[14px] font-bold text-owner-ink">
          เอกสารทั้งหมด ({initialDocuments.length})
        </div>

        {initialDocuments.length === 0 ? (
          <p className="text-[13px] text-owner-ink-2">ยังไม่มีเอกสารในคลังความรู้นี้</p>
        ) : (
          <div className="space-y-2">
            {initialDocuments.map((doc) => (
              <div
                key={doc.id}
                className="flex flex-wrap items-center justify-between gap-y-2 rounded-lg border border-owner-border px-3.5 py-3"
              >
                <div>
                  <div className="text-[13.5px] font-semibold text-owner-ink">
                    {doc.title}
                  </div>
                  <div className="text-[12px] text-owner-ink-2">
                    {TYPE_LABELS[doc.type] ?? doc.type} · {doc.chunkCount} chunks ·
                    แก้ไขล่าสุด {formatDate(doc.updatedAt)}
                  </div>
                </div>

                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => void handleStartEdit(doc)}
                    className="rounded-lg border border-owner-border px-3 py-1.5 text-[12.5px] font-semibold text-owner-ink hover:bg-owner-plane"
                  >
                    แก้ไข
                  </button>

                  <button
                    type="button"
                    onClick={() => void handleDelete(doc)}
                    disabled={deletingId === doc.id}
                    className="rounded-lg border border-red-200 px-3 py-1.5 text-[12.5px] font-semibold text-red-600 hover:bg-red-50 disabled:opacity-50"
                  >
                    {deletingId === doc.id ? "กำลังลบ..." : "ลบ"}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
