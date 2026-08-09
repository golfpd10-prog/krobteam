"use client";

import { useState } from "react";

import type { ScheduledPost } from "@/lib/studio-schedule-types";

// timeZone pinned explicitly -- without it this defaults to the running
// environment's ambient timezone, which differs between the server (Node
// process) and the browser. This page's initial state is server-rendered
// real data (initialPosts, from page.tsx's server-side
// listScheduledPosts()), not an empty-then-client-fetch placeholder, so
// the mismatch showed up as a hydration error on every single load
// instead of staying latent -- same root cause already fixed elsewhere
// in this codebase (see commit 0817804's ConnectionsManager.tsx/
// KnowledgeBaseManager.tsx fix), just missed here since this file didn't
// exist yet at the time of that sweep.
function formatScheduledAt(iso: string): string {
  return new Date(iso).toLocaleString("th-TH", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Bangkok",
  });
}

// Round 6 P1-2 correction: genuinely new page, no reference UI exists
// anywhere for this (confirmed via direct mockup inspection -- "Agenda
// CMO" as a dedicated page was the QA report author's own proposed
// architecture, not drawn from the mockup). Owner's exact scope: "when a
// post is scheduled, it should show up here" -- a place to see what's
// scheduled, nothing more. Layout is my own call (list view, sorted by
// scheduled_at, proposed and confirmed with the Owner before building
// rather than guessed silently) -- no draft/published states, since
// nothing here has any state beyond "still pending" (see
// studio-schedule.ts's comment: no auto-publish exists, a row is deleted
// once the Owner has posted it manually).
export default function AgendaCmoView({
  tenantId,
  initialPosts,
}: {
  tenantId: number;
  initialPosts: ScheduledPost[];
}) {
  const [posts, setPosts] = useState<ScheduledPost[]>(initialPosts);
  const [deletingId, setDeletingId] = useState<number | null>(null);

  async function handleDelete(postId: number) {
    setDeletingId(postId);

    try {
      const response = await fetch(
        `/api/app/studio/scheduled-posts/${postId}?tenantId=${tenantId}`,
        { method: "DELETE" },
      );

      if (response.ok) {
        setPosts((current) => current.filter((post) => post.id !== postId));
      }
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <div className="mx-auto w-full max-w-[900px] px-4 py-6 sm:px-7 sm:py-8">
      <div className="mb-1 text-[17px] font-semibold text-owner-ink">
        Agenda CMO
      </div>
      <div className="mb-5 text-[12.5px] text-owner-ink-2">
        รายการโพสต์ที่ตั้งเวลาไว้จาก Studio — ยังไม่มีการโพสต์อัตโนมัติ
        คุณต้องกลับไปกด &quot;โพสต์&quot; เองตามเวลาที่ตั้งไว้ค่ะ
      </div>

      {posts.length === 0 ? (
        <div className="rounded-[14px] border border-dashed border-owner-border bg-owner-plane px-5 py-10 text-center text-[13px] text-owner-muted">
          ยังไม่มีโพสต์ที่ตั้งเวลาไว้ — ไปที่ Studio &gt; โพสต์ แล้วกด
          &quot;ตั้งเวลา&quot; เพื่อเพิ่มรายการที่นี่
        </div>
      ) : (
        <div className="space-y-2.5">
          {posts.map((post) => (
            <div
              key={post.id}
              className="flex flex-wrap items-center gap-3 rounded-[14px] border border-owner-border bg-owner-surface p-3.5 shadow-[0_10px_30px_rgba(16,25,54,0.04)]"
            >
              <img
                src={post.assetFileUrl}
                alt=""
                className="h-14 w-14 shrink-0 rounded-[10px] object-cover"
              />

              <div className="min-w-[180px] flex-1">
                <div className="text-[13px] font-semibold text-owner-ink">
                  {formatScheduledAt(post.scheduledAt)}
                </div>
                <div className="text-[11.5px] text-owner-ink-2">
                  {post.pageName}
                  {post.productName && ` · ${post.productName}`}
                </div>
                {post.caption && (
                  <div className="mt-0.5 truncate text-[11.5px] text-owner-muted">
                    {post.caption}
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={() => void handleDelete(post.id)}
                disabled={deletingId === post.id}
                className="rounded-full border border-owner-border px-3.5 py-1.5 text-[12px] font-semibold text-owner-critical disabled:cursor-not-allowed disabled:opacity-50"
              >
                {deletingId === post.id ? "กำลังลบ..." : "ลบ"}
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
