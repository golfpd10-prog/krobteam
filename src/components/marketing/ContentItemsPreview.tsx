"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import MediaImagePreview from "@/components/marketing/MediaImagePreview";
import type { StoredContentItem } from "@/lib/content-items-store";
import type { OwnerContentCard } from "@/lib/marketing-content-preview";

type ContentItemsPreviewProps = {
  workflowId: number;
  employeeName: string;
  items: StoredContentItem[];
  // Matched to `items` by sequence (see contentCards.find below) -- the
  // image/video plan+file for each item, sourced live from
  // getOwnerContentCards instead of the approval's requestPayload
  // snapshot (which is null on every Owner session -- see AGENTS.md bug
  // report: chat approval cards never had an image to show at all).
  // Optional because the Admin marketing workflow page still calls this
  // without it, showing ImagePlanPreview as a separate section instead.
  contentCards?: OwnerContentCard[];
  // The chat's ApprovalCard drives its own poll-based refresh (see
  // TaskStatusCard) -- router.refresh() there would only re-fetch RSC data
  // for the current page, which the chat doesn't read, while still paying
  // for the app-wide re-render that touches the persistent Sidebar's Links.
  skipRouterRefresh?: boolean;
  onRevisionStart?: (item: StoredContentItem) => void;
  onRevised?: (item: StoredContentItem) => void;
  // Owner-facing: drop the employeeName prefix entirely (an internal job
  // title, e.g. "Content Writer") and the whole format/funnelStage line
  // (both are raw, un-curated AI-schema strings, e.g. "image_post" -- not
  // Owner-facing copy) -- the caller is also expected to have already
  // redacted `items` itself (see redactContentItemsForOwner) before this
  // component ever receives them, since as a Client Component any prop
  // here still ships to the browser regardless of what gets rendered.
  hideTechnicalDetails?: boolean;
};

const STATUS_LABELS: Record<string, string> = {
  generated: "",
  revision_requested: "กำลังส่งให้ทีมแก้ไข...",
  revising: "กำลังแก้ไข...",
  revised: "แก้ไขแล้ว",
  revision_failed: "แก้ไขไม่สำเร็จ ลองอีกครั้งได้",
};

function ContentItemCard({
  workflowId,
  item,
  card,
  skipRouterRefresh,
  onRevisionStart,
  onRevised,
  hideTechnicalDetails,
  startCollapsed,
}: {
  workflowId: number;
  item: StoredContentItem;
  card?: OwnerContentCard;
  skipRouterRefresh?: boolean;
  onRevisionStart?: (item: StoredContentItem) => void;
  onRevised?: (item: StoredContentItem) => void;
  hideTechnicalDetails?: boolean;
  startCollapsed: boolean;
}) {
  const router = useRouter();
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [note, setNote] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isExpanded, setIsExpanded] = useState(!startCollapsed);

  const statusLabel = STATUS_LABELS[item.status] || "";

  async function handleSubmit() {
    const trimmedNote = note.trim();

    if (!trimmedNote) {
      setError("กรุณาระบุสิ่งที่ต้องการแก้ไข");
      return;
    }

    setIsSubmitting(true);
    setError(null);
    onRevisionStart?.(item);

    try {
      const response = await fetch(
        `/api/marketing/workflows/${workflowId}/content-items/${item.id}/revise`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ note: trimmedNote }),
        },
      );

      const body = (await response.json()) as {
        error?: string;
        message?: string;
        item?: StoredContentItem;
      };

      if (!response.ok) {
        throw new Error(
          body.message ||
            body.error ||
            "ไม่สามารถส่งคำขอแก้ไขได้",
        );
      }

      setIsFormOpen(false);
      setNote("");

      if (body.item) {
        onRevised?.(body.item);
      }

      if (!skipRouterRefresh) {
        router.refresh();
      }
    } catch (caughtError) {
      setError(
        caughtError instanceof Error
          ? caughtError.message
          : "เกิดข้อผิดพลาดระหว่างส่งคำขอแก้ไข",
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  const content = item.contentJson;

  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
      <button
        type="button"
        onClick={() => setIsExpanded((current) => !current)}
        className="flex w-full flex-wrap items-start justify-between gap-2 text-left"
      >
        <span className="flex items-start gap-2">
          <span
            className="mt-0.5 text-xs text-slate-400"
            aria-hidden="true"
          >
            {isExpanded ? "▾" : "▸"}
          </span>
          <span className="text-sm font-bold text-slate-950">
            {content.sequence}. {content.title}
          </span>
        </span>

        {statusLabel ? (
          <span
            className={[
              "rounded-full px-3 py-1 text-xs font-bold",
              item.status === "revision_failed"
                ? "bg-red-100 text-red-800"
                : item.status === "revised"
                  ? "bg-emerald-100 text-emerald-800"
                  : "bg-amber-100 text-amber-800",
            ].join(" ")}
          >
            {statusLabel}
          </span>
        ) : null}
      </button>

      {isExpanded ? (
      <>
      {hideTechnicalDetails ? null : (
        <p className="mt-1 text-xs font-semibold uppercase text-slate-500">
          {content.funnelStage
            ? `${content.format} · ${content.funnelStage}`
            : content.format}
        </p>
      )}
      <p className="mt-2 text-sm font-semibold text-slate-800">
        {content.hook}
      </p>
      <p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-slate-700">
        {content.caption}
      </p>
      <p className="mt-2 text-sm font-semibold text-emerald-700">
        {hideTechnicalDetails ? "คำกระตุ้นให้ทำ" : "CTA"}: {content.callToAction}
      </p>

      {card?.image?.imageUrl ? (
        <MediaImagePreview
          src={card.image.imageUrl}
          alt={card.image.title}
          downloadName={`content-${item.sequence}-image.png`}
        />
      ) : null}

      {item.revisionNote ? (
        <p className="mt-2 text-xs text-slate-500">
          หมายเหตุแก้ไขล่าสุด: {item.revisionNote}
        </p>
      ) : null}

      <div className="mt-3">
        {isFormOpen ? (
          <div className="rounded-lg border border-slate-300 bg-white p-3">
            <label
              htmlFor={`revise-note-${item.id}`}
              className="text-xs font-bold text-slate-700"
            >
              ต้องการให้แก้ไขอะไร
            </label>

            <textarea
              id={`revise-note-${item.id}`}
              value={note}
              onChange={(event) => setNote(event.target.value)}
              disabled={isSubmitting}
              rows={2}
              placeholder="เช่น เปลี่ยนจากภาพเป็นวิดีโอ, ปรับ CTA ให้กระตุ้นมากขึ้น"
              className="mt-1 w-full resize-y rounded-lg border border-slate-300 px-3 py-2 text-sm leading-6 text-slate-950 outline-none placeholder:text-slate-400 focus:border-emerald-500 focus:ring-4 focus:ring-emerald-100 disabled:bg-slate-100"
            />

            {error ? (
              <p className="mt-2 text-xs font-semibold text-red-700">
                {error}
              </p>
            ) : null}

            <div className="mt-2 flex gap-2">
              <button
                type="button"
                onClick={() => void handleSubmit()}
                disabled={isSubmitting}
                className="inline-flex min-h-9 items-center justify-center rounded-lg bg-emerald-600 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:bg-emerald-300"
              >
                {isSubmitting
                  ? "กำลังส่ง..."
                  : "ส่งคำขอแก้ไข"}
              </button>

              <button
                type="button"
                onClick={() => {
                  setIsFormOpen(false);
                  setError(null);
                }}
                disabled={isSubmitting}
                className="inline-flex min-h-9 items-center justify-center rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed"
              >
                ยกเลิก
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setIsFormOpen(true)}
            className="text-xs font-bold text-emerald-700 underline decoration-dotted underline-offset-4 hover:text-emerald-900"
          >
            ขอแก้ไข
          </button>
        )}
      </div>
      </>
      ) : null}
    </div>
  );
}

export default function ContentItemsPreview({
  workflowId,
  employeeName,
  items,
  contentCards,
  skipRouterRefresh,
  onRevisionStart,
  onRevised,
  hideTechnicalDetails,
}: ContentItemsPreviewProps) {
  if (items.length === 0) {
    return null;
  }

  return (
    <div className="space-y-3">
      <p className="text-xs font-bold uppercase tracking-wider text-slate-500">
        {hideTechnicalDetails
          ? "เนื้อหา/แคปชั่น"
          : `${employeeName} · เนื้อหา/แคปชั่น`}
      </p>

      {items.map((item) => (
        <ContentItemCard
          key={item.id}
          card={contentCards?.find(
            (candidate) => candidate.sequence === item.sequence,
          )}
          workflowId={workflowId}
          item={item}
          skipRouterRefresh={skipRouterRefresh}
          onRevisionStart={onRevisionStart}
          onRevised={onRevised}
          hideTechnicalDetails={hideTechnicalDetails}
          startCollapsed={items.length > 1}
        />
      ))}
    </div>
  );
}
