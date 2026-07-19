"use client";

import { useState } from "react";

import type { ChatAttachment } from "@/lib/chat-attachments";

type ChatAttachmentsProps = {
  attachments: ChatAttachment[];
};

function formatFileSize(sizeBytes: number): string {
  if (sizeBytes < 1024) {
    return `${sizeBytes} B`;
  }

  if (sizeBytes < 1024 * 1024) {
    return `${(sizeBytes / 1024).toFixed(1)} KB`;
  }

  return `${(sizeBytes / (1024 * 1024)).toFixed(1)} MB`;
}

function FileAttachmentCard({
  attachment,
}: {
  attachment: ChatAttachment;
}) {
  return (
    <a
      href={attachment.url}
      download={attachment.filename}
      className="flex items-center gap-3 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 hover:bg-slate-100"
    >
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-slate-200 text-xs font-bold text-slate-600">
        FILE
      </span>

      <span className="min-w-0">
        <span className="block truncate text-sm font-bold text-slate-800">
          {attachment.filename}
        </span>

        <span className="block text-xs text-slate-500">
          {formatFileSize(attachment.sizeBytes)}
        </span>
      </span>
    </a>
  );
}

export default function ChatAttachments({
  attachments,
}: ChatAttachmentsProps) {
  const [expandedImageUrl, setExpandedImageUrl] =
    useState<string | null>(null);

  if (attachments.length === 0) {
    return null;
  }

  return (
    <div className="mt-3 flex flex-wrap gap-3">
      {attachments.map((attachment, index) => {
        const key = `${attachment.url}-${index}`;

        if (attachment.type === "image") {
          return (
            <button
              key={key}
              type="button"
              onClick={() =>
                setExpandedImageUrl(attachment.url)
              }
              className="block max-w-xs cursor-zoom-in overflow-hidden rounded-xl border border-slate-200"
            >
              {/* Attachments are served from disk by src/app/media/[...path]/route.ts,
                  not optimized/proxied through next/image's Next.js server pipeline. */}
              <img
                src={attachment.url}
                alt={attachment.filename}
                className="max-h-64 w-full object-cover"
              />
            </button>
          );
        }

        if (attachment.type === "video") {
          return (
            <video
              key={key}
              controls
              poster={attachment.thumbnailUrl}
              className="max-h-72 w-full max-w-sm rounded-xl border border-slate-200"
            >
              <source
                src={attachment.url}
                type={attachment.mimeType}
              />
            </video>
          );
        }

        return (
          <FileAttachmentCard
            key={key}
            attachment={attachment}
          />
        );
      })}

      {expandedImageUrl ? (
        <div
          role="button"
          tabIndex={0}
          onClick={() => setExpandedImageUrl(null)}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              setExpandedImageUrl(null);
            }
          }}
          className="fixed inset-0 z-50 flex cursor-zoom-out items-center justify-center bg-slate-950/90 p-6"
        >
          <img
            src={expandedImageUrl}
            alt=""
            className="max-h-full max-w-full rounded-xl object-contain"
          />
        </div>
      ) : null}
    </div>
  );
}
