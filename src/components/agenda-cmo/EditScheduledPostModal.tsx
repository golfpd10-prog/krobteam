"use client";

import { useState } from "react";

import type { ScheduledPost } from "@/lib/studio-schedule-types";

// Converts an ISO string to the "YYYY-MM-DDTHH:mm" shape <input
// type="datetime-local"> needs, reading the parts in the browser's local
// timezone -- the same assumption StudioPostTab.tsx's create-side
// `new Date(scheduledAt).toISOString()` already makes (this app is
// Thailand-only, so the Owner's browser tz is always Asia/Bangkok).
function toDatetimeLocalValue(iso: string): string {
  const date = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");

  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export default function EditScheduledPostModal({
  post,
  tenantId,
  onClose,
  onSaved,
}: {
  post: ScheduledPost;
  tenantId: number;
  onClose: () => void;
  onSaved: (updated: ScheduledPost) => void;
}) {
  const [scheduledAt, setScheduledAt] = useState(() =>
    toDatetimeLocalValue(post.scheduledAt),
  );
  const [caption, setCaption] = useState(post.caption ?? "");
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit() {
    if (!scheduledAt) {
      setError("กรุณาระบุวันและเวลาที่ต้องการตั้งเวลาใหม่");
      return;
    }

    setIsSaving(true);
    setError(null);

    try {
      const response = await fetch(
        `/api/app/studio/scheduled-posts/${post.id}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            tenantId,
            scheduledAt: new Date(scheduledAt).toISOString(),
            caption: caption.trim() ? caption.trim() : null,
          }),
        },
      );

      const body = (await response.json()) as {
        post?: ScheduledPost;
        error?: string;
      };

      if (!response.ok || !body.post) {
        throw new Error(body.error || "แก้ไขไม่สำเร็จ");
      }

      onSaved(body.post);
    } catch (caughtError) {
      setError(
        caughtError instanceof Error
          ? caughtError.message
          : "เกิดข้อผิดพลาดระหว่างบันทึก",
      );
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/40 px-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-[420px] rounded-2xl border border-owner-border bg-owner-surface p-6 shadow-xl"
        onClick={(event) => event.stopPropagation()}
      >
        <h2 className="mb-4 text-[15px] font-bold text-owner-ink">
          แก้ไข/เลื่อนเวลาโพสต์
        </h2>

        <div className="mb-3">
          <label
            htmlFor="edit-scheduled-at"
            className="mb-1 block text-[12.5px] font-bold text-owner-ink-2"
          >
            วันและเวลาที่ตั้งเวลา
          </label>
          <input
            id="edit-scheduled-at"
            type="datetime-local"
            value={scheduledAt}
            onChange={(event) => setScheduledAt(event.target.value)}
            disabled={isSaving}
            className="min-h-10 w-full rounded-[10px] border border-owner-border bg-white px-3.5 text-sm text-owner-ink outline-none focus:border-owner-brand focus:ring-4 focus:ring-owner-brand-soft disabled:bg-owner-plane"
          />
        </div>

        <div className="mb-4">
          <label
            htmlFor="edit-caption"
            className="mb-1 block text-[12.5px] font-bold text-owner-ink-2"
          >
            แคปชั่น
          </label>
          <textarea
            id="edit-caption"
            value={caption}
            onChange={(event) => setCaption(event.target.value)}
            disabled={isSaving}
            rows={3}
            className="w-full rounded-[10px] border border-owner-border bg-white px-3.5 py-2 text-sm text-owner-ink outline-none focus:border-owner-brand focus:ring-4 focus:ring-owner-brand-soft disabled:bg-owner-plane"
          />
        </div>

        {post.autoPublishAuthorizedAt && (
          <p className="mb-3 text-[11.5px] leading-relaxed text-owner-ink-2">
            รายการนี้ได้รับการยืนยันให้โพสต์อัตโนมัติไว้แล้ว -- การแก้ไขเวลาหรือแคปชั่นจะยกเลิกการยืนยันนี้
            ท่านจะต้องยืนยันใหม่อีกครั้งที่หน้า &quot;ตรวจสอบรายการตั้งเวลาเดิม&quot;
          </p>
        )}

        {error && (
          <p className="mb-3 text-[12px] font-semibold text-owner-critical">
            {error}
          </p>
        )}

        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            disabled={isSaving}
            style={{ color: "#4C5771" }}
            className="rounded-lg border border-owner-border px-4 py-2 text-[13px] font-semibold disabled:opacity-50"
          >
            ยกเลิก
          </button>
          <button
            type="button"
            onClick={() => void handleSubmit()}
            disabled={isSaving}
            style={{ color: "#FFFFFF" }}
            className="rounded-lg bg-owner-brand px-4 py-2 text-[13px] font-semibold disabled:opacity-50"
          >
            {isSaving ? "กำลังบันทึก..." : "บันทึก"}
          </button>
        </div>
      </div>
    </div>
  );
}
