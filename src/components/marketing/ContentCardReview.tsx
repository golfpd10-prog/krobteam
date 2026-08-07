"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState, type ReactNode } from "react";

import MediaImagePreview from "@/components/marketing/MediaImagePreview";
import type { OwnerContentCard } from "@/lib/marketing-content-preview";

type MediaKind = "caption" | "image" | "video";
type BusyKind = MediaKind | "approve" | "reject";
type StatusFilter = "all" | "pending" | "revised" | "approved";

const REVISE_ENDPOINT: Record<MediaKind, string> = {
  caption: "revise",
  image: "revise-image",
  video: "revise-video",
};

const FILTER_LABELS: Record<StatusFilter, string> = {
  all: "ทั้งหมด",
  pending: "รออนุมัติ",
  revised: "แก้ไขแล้ว",
  approved: "อนุมัติแล้ว",
};

type CardBadgeKey = "pending" | "revised" | "approved";

function cardBadgeKey(
  card: OwnerContentCard,
  isApprovedOverride: boolean,
): CardBadgeKey {
  if (isApprovedOverride || card.approvalStatus === "approved") {
    return "approved";
  }

  if (card.contentStatus === "revised") {
    return "revised";
  }

  return "pending";
}

const BADGE_STYLES: Record<
  CardBadgeKey,
  { label: string; className: string }
> = {
  approved: {
    label: "อนุมัติแล้ว",
    className: "bg-owner-good-bg text-owner-good",
  },
  revised: {
    label: "แก้ไขแล้ว",
    className: "bg-owner-warning-bg text-owner-warning",
  },
  pending: {
    label: "รออนุมัติ",
    className: "bg-owner-plane text-owner-muted",
  },
};

function CardRevisionAction({
  label,
  placeholder,
  isSubmitting,
  onSubmit,
}: {
  label: string;
  placeholder: string;
  isSubmitting: boolean;
  onSubmit: (note: string) => void;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [note, setNote] = useState("");

  if (!isOpen) {
    return (
      <button
        type="button"
        onClick={() => setIsOpen(true)}
        className="inline-flex min-h-9 items-center justify-center rounded-lg border border-owner-border bg-owner-surface px-3.5 py-2 text-xs font-bold text-owner-ink-2 hover:bg-owner-plane"
      >
        {label}
      </button>
    );
  }

  return (
    <div className="mt-2 rounded-lg border border-owner-border bg-owner-surface p-3">
      <textarea
        value={note}
        onChange={(event) => setNote(event.target.value)}
        disabled={isSubmitting}
        rows={2}
        placeholder={placeholder}
        className="w-full min-w-0 resize-y rounded-lg border border-owner-border bg-white px-3 py-2 text-sm leading-6 text-owner-ink outline-none placeholder:text-owner-muted focus:border-owner-brand focus:ring-4 focus:ring-owner-brand-soft disabled:bg-owner-plane"
      />

      <div className="mt-2 flex gap-2">
        <button
          type="button"
          onClick={() => {
            const trimmed = note.trim();

            if (!trimmed) {
              return;
            }

            onSubmit(trimmed);
          }}
          disabled={isSubmitting || !note.trim()}
          className="inline-flex min-h-9 items-center justify-center rounded-lg bg-owner-brand px-4 py-2 text-xs font-bold text-white hover:bg-owner-brand-dark disabled:cursor-not-allowed disabled:bg-owner-brand-soft disabled:text-owner-muted"
        >
          {isSubmitting ? "กำลังส่ง..." : "ส่งคำขอแก้ไข"}
        </button>

        <button
          type="button"
          onClick={() => {
            setIsOpen(false);
            setNote("");
          }}
          disabled={isSubmitting}
          className="inline-flex min-h-9 items-center justify-center rounded-lg px-3 py-2 text-xs font-bold text-owner-muted hover:text-owner-ink"
        >
          ยกเลิก
        </button>
      </div>
    </div>
  );
}

function CardSection({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <div className="mt-3 rounded-xl border border-owner-border bg-owner-plane p-4">
      <p className="text-[11px] font-bold uppercase tracking-wider text-owner-muted">
        {label}
      </p>
      {children}
    </div>
  );
}

function ContentCardItem({
  card,
  isApprovedOverride,
  interactive,
  approvalId,
  cardIsBusy,
  isAnyBusy,
  busyKind,
  rejectFormOpen,
  rejectNote,
  onToggleRejectForm,
  onRejectNoteChange,
  onReject,
  onApprove,
  onSubmitRevision,
  defaultExpanded,
}: {
  card: OwnerContentCard;
  isApprovedOverride: boolean;
  interactive: boolean;
  approvalId: number | null;
  cardIsBusy: boolean;
  isAnyBusy: boolean;
  busyKind: BusyKind | null;
  rejectFormOpen: boolean;
  rejectNote: string;
  onToggleRejectForm: () => void;
  onRejectNoteChange: (value: string) => void;
  onReject: () => void;
  onApprove: () => void;
  onSubmitRevision: (kind: MediaKind, note: string) => void;
  defaultExpanded: boolean;
}) {
  const [isExpanded, setIsExpanded] = useState(
    defaultExpanded,
  );

  const badgeKey = cardBadgeKey(card, isApprovedOverride);
  const badge = BADGE_STYLES[badgeKey];
  const preview = card.hook || card.caption;

  return (
    <div className="rounded-2xl border border-owner-border bg-owner-surface p-5">
      <button
        type="button"
        onClick={() =>
          setIsExpanded((current) => !current)
        }
        className="flex w-full flex-wrap items-center justify-between gap-2 text-left"
      >
        <div className="min-w-0">
          <p className="text-sm font-bold text-owner-ink">
            เนื้อหาที่ {card.sequence}
            {card.title ? `: ${card.title}` : ""}
          </p>

          {!isExpanded && preview ? (
            <p className="mt-0.5 truncate text-xs text-owner-ink-2">
              {preview}
            </p>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <span
            className={[
              "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-bold",
              badge.className,
            ].join(" ")}
          >
            {badge.label}
          </span>

          <span
            aria-hidden="true"
            className="text-xs text-owner-muted"
          >
            {isExpanded ? "▲" : "▼"}
          </span>
        </div>
      </button>

      {isExpanded ? (
        <div className="mt-1">
          <CardSection label="แคปชั่น">
            <p className="mt-1.5 text-sm font-semibold text-owner-ink">
              {card.hook}
            </p>
            <p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-owner-ink-2">
              {card.caption}
            </p>
            <p className="mt-2 text-sm font-semibold text-owner-brand-dark">
              คำกระตุ้นให้ทำ: {card.callToAction}
            </p>

            {interactive ? (
              <CardRevisionAction
                label="แก้ไขแคปชั่น"
                placeholder="ต้องการให้แก้ไขอะไรในแคปชั่นนี้..."
                isSubmitting={
                  cardIsBusy && busyKind === "caption"
                }
                onSubmit={(note) =>
                  onSubmitRevision("caption", note)
                }
              />
            ) : null}
          </CardSection>

          {card.image ? (
            <CardSection
              label={
                card.image.imageUrl ? "รูปภาพ" : "แผนสร้างภาพ"
              }
            >
              {card.image.imageUrl ? (
                <MediaImagePreview
                  src={card.image.imageUrl}
                  alt={card.image.title}
                  downloadName={`content-${card.sequence}-image.png`}
                />
              ) : null}

              <p className="mt-1.5 text-sm font-semibold text-owner-ink">
                {card.image.title}
              </p>
              <p className="mt-1 text-sm text-owner-ink-2">
                {card.image.visualConcept}
              </p>
              <p className="mt-1.5 text-sm text-owner-ink-2">
                <span className="font-semibold">
                  ตัวแบบ/สิ่งที่อยู่ในภาพ:
                </span>{" "}
                {card.image.subject}
              </p>
              <p className="mt-1 text-sm text-owner-ink-2">
                <span className="font-semibold">
                  ฉากหลัง:
                </span>{" "}
                {card.image.environment}
              </p>
              <p className="mt-1 text-sm text-owner-ink-2">
                <span className="font-semibold">
                  องค์ประกอบภาพ:
                </span>{" "}
                {card.image.composition}
              </p>
              <p className="mt-1.5 text-xs text-owner-muted">
                {card.image.aspectRatio} ·{" "}
                {card.image.mood}
              </p>

              {interactive ? (
                <CardRevisionAction
                  label="แก้ไขรูป"
                  placeholder="ต้องการให้แก้ไขอะไรในภาพนี้..."
                  isSubmitting={
                    cardIsBusy && busyKind === "image"
                  }
                  onSubmit={(note) =>
                    onSubmitRevision("image", note)
                  }
                />
              ) : null}
            </CardSection>
          ) : null}

          {card.video ? (
            <CardSection label="แผนสร้างวิดีโอ">
              <p className="mt-1.5 text-sm font-semibold text-owner-ink">
                {card.video.title}
              </p>
              <p className="mt-1 text-sm text-owner-ink-2">
                {card.video.videoConcept}
              </p>
              <p className="mt-1.5 text-xs text-owner-muted">
                {card.video.aspectRatio} ·{" "}
                {card.video.durationSeconds} วินาที
              </p>

              <div className="mt-3 space-y-2">
                {card.video.storyboard.map((shot) => (
                  <div
                    key={shot.shot}
                    className="rounded-lg border border-owner-border bg-owner-surface p-3 text-xs leading-5"
                  >
                    <p className="font-bold text-owner-ink">
                      ช็อตที่ {shot.shot} (
                      {shot.durationSeconds} วินาที)
                    </p>
                    <p className="mt-1 text-owner-ink-2">
                      {shot.visual}
                    </p>
                    <p className="mt-1 text-owner-ink-2">
                      {shot.action}
                    </p>
                    {shot.narration ? (
                      <p className="mt-1 italic text-owner-ink-2">
                        เสียงพากย์: {shot.narration}
                      </p>
                    ) : null}
                    {shot.onScreenText ? (
                      <p className="mt-1 text-owner-ink-2">
                        ข้อความบนจอ: {shot.onScreenText}
                      </p>
                    ) : null}
                  </div>
                ))}
              </div>

              {interactive ? (
                <CardRevisionAction
                  label="แก้ไขวิดีโอ"
                  placeholder="ต้องการให้แก้ไขอะไรในวิดีโอนี้..."
                  isSubmitting={
                    cardIsBusy && busyKind === "video"
                  }
                  onSubmit={(note) =>
                    onSubmitRevision("video", note)
                  }
                />
              ) : null}
            </CardSection>
          ) : null}

          {interactive && approvalId ? (
            <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-owner-border pt-3.5">
              <button
                type="button"
                onClick={onApprove}
                disabled={
                  isAnyBusy || badgeKey === "approved"
                }
                className="inline-flex min-h-9 items-center justify-center rounded-lg bg-emerald-600 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:bg-emerald-300"
              >
                {cardIsBusy && busyKind === "approve"
                  ? "กำลังอนุมัติ..."
                  : badgeKey === "approved"
                    ? "อนุมัติแล้ว"
                    : "อนุมัติ"}
              </button>

              <button
                type="button"
                onClick={onToggleRejectForm}
                disabled={isAnyBusy}
                className="inline-flex min-h-9 items-center justify-center rounded-lg border border-red-300 bg-white px-4 py-2 text-xs font-bold text-red-700 hover:bg-red-50 disabled:cursor-not-allowed disabled:text-red-300"
              >
                ปฏิเสธ
              </button>
            </div>
          ) : null}

          {rejectFormOpen ? (
            <div className="mt-3 rounded-xl border border-red-200 bg-red-50 p-3">
              <label className="text-xs font-bold text-red-900">
                เหตุผล (จำเป็น) — จะจบงานนี้ทั้งหมด ไม่ใช่แค่การ์ดนี้
              </label>

              <textarea
                value={rejectNote}
                onChange={(event) =>
                  onRejectNoteChange(event.target.value)
                }
                disabled={cardIsBusy}
                rows={2}
                placeholder="ระบุเหตุผลที่ปฏิเสธงานนี้..."
                className="mt-2 w-full min-w-0 resize-y rounded-lg border border-red-300 bg-white px-3 py-2 text-sm leading-6 text-owner-ink outline-none placeholder:text-slate-400 focus:border-red-500 focus:ring-4 focus:ring-red-100 disabled:bg-slate-100"
              />

              <button
                type="button"
                onClick={onReject}
                disabled={cardIsBusy}
                className="mt-2 inline-flex min-h-9 items-center justify-center rounded-lg bg-red-600 px-4 py-2 text-xs font-bold text-white hover:bg-red-700 disabled:cursor-not-allowed disabled:bg-red-300"
              >
                {cardIsBusy && busyKind === "reject"
                  ? "กำลังปฏิเสธ..."
                  : "ยืนยันการปฏิเสธ"}
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export default function ContentCardReview({
  workflowId,
  approvalId,
  tenantId,
  cards,
  interactive,
}: {
  workflowId: number;
  // null when there's no active approval gating this workflow right now
  // (e.g. viewing a completed task) -- approve/reject/revise all need a
  // live pending approval, or in revise's case at least an in-review
  // workflow, so every action is hidden and this renders read-only.
  approvalId: number | null;
  tenantId: number;
  cards: OwnerContentCard[];
  interactive: boolean;
}) {
  const router = useRouter();

  const [statusFilter, setStatusFilter] =
    useState<StatusFilter>("all");
  // Local-only "approved" overrides so a single approve click updates that
  // one card instantly without refetching every card's data from the
  // server (cheap and correct -- approving doesn't change what any card
  // shows, only its badge). Only cleared by a real navigation/refresh, or
  // by this same item being revised again (see submitRevision). A full
  // router.refresh() still happens whenever the server tells us the whole
  // batch just completed (see handleApprove/handleBulkApprove) -- that's a
  // big enough state change (a new escalation might appear, or the task
  // might now read as done) that it needs real fresh data, not a local
  // patch.
  const [approvedOverrides, setApprovedOverrides] =
    useState<Set<number>>(new Set());
  const [busyItemId, setBusyItemId] =
    useState<number | null>(null);
  const [busyKind, setBusyKind] =
    useState<BusyKind | null>(null);
  const [isBulkApproving, setIsBulkApproving] =
    useState(false);
  const [error, setError] = useState<string | null>(null);
  const [rejectFormItemId, setRejectFormItemId] =
    useState<number | null>(null);
  const [rejectNote, setRejectNote] = useState("");

  const isAnyBusy = busyItemId !== null || isBulkApproving;

  function isApproved(card: OwnerContentCard): boolean {
    return (
      approvedOverrides.has(card.itemId) ||
      card.approvalStatus === "approved"
    );
  }

  const counts = useMemo(() => {
    let pending = 0;
    let revised = 0;
    let approved = 0;

    for (const card of cards) {
      if (isApproved(card)) {
        approved += 1;
      } else if (card.contentStatus === "revised") {
        revised += 1;
      } else {
        pending += 1;
      }
    }

    return {
      all: cards.length,
      pending,
      revised,
      approved,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cards, approvedOverrides]);

  const filteredCards = useMemo(() => {
    if (statusFilter === "all") {
      return cards;
    }

    return cards.filter((card) => {
      if (statusFilter === "approved") {
        return isApproved(card);
      }

      if (statusFilter === "revised") {
        return (
          !isApproved(card) &&
          card.contentStatus === "revised"
        );
      }

      return (
        !isApproved(card) &&
        card.contentStatus !== "revised"
      );
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cards, statusFilter, approvedOverrides]);

  async function submitRevision(
    itemId: number,
    kind: MediaKind,
    note: string,
  ) {
    setError(null);
    setBusyItemId(itemId);
    setBusyKind(kind);

    try {
      const response = await fetch(
        `/api/marketing/workflows/${workflowId}/content-items/${itemId}/${REVISE_ENDPOINT[kind]}`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ note }),
        },
      );

      const body = (await response.json()) as {
        error?: string;
        message?: string;
      };

      if (!response.ok) {
        throw new Error(
          body.message ||
            body.error ||
            "ไม่สามารถส่งคำขอแก้ไขได้",
        );
      }

      setApprovedOverrides((current) => {
        if (!current.has(itemId)) {
          return current;
        }

        const next = new Set(current);
        next.delete(itemId);
        return next;
      });

      router.refresh();
    } catch (caughtError) {
      setError(
        caughtError instanceof Error
          ? caughtError.message
          : "เกิดข้อผิดพลาดระหว่างส่งคำขอแก้ไข",
      );
    } finally {
      setBusyItemId(null);
      setBusyKind(null);
    }
  }

  async function approveOne(
    itemId: number,
  ): Promise<{ workflowCompleted: boolean }> {
    const response = await fetch(
      `/api/marketing/workflows/${workflowId}/content-items/${itemId}/approve`,
      { method: "POST" },
    );

    const body = (await response.json()) as {
      error?: string;
      message?: string;
      workflowCompleted?: boolean;
    };

    if (!response.ok) {
      throw new Error(
        body.message ||
          body.error ||
          "ไม่สามารถอนุมัติได้",
      );
    }

    setApprovedOverrides((current) => {
      const next = new Set(current);
      next.add(itemId);
      return next;
    });

    return {
      workflowCompleted: body.workflowCompleted ?? false,
    };
  }

  async function handleApprove(itemId: number) {
    setError(null);
    setBusyItemId(itemId);
    setBusyKind("approve");

    try {
      const { workflowCompleted } =
        await approveOne(itemId);

      // Only a full refresh when the batch actually completed (a new
      // escalation may have appeared, or the task may now read as done) --
      // the common single-card approve already patched itself above.
      if (workflowCompleted) {
        router.refresh();
      }
    } catch (caughtError) {
      setError(
        caughtError instanceof Error
          ? caughtError.message
          : "เกิดข้อผิดพลาดระหว่างอนุมัติ",
      );
    } finally {
      setBusyItemId(null);
      setBusyKind(null);
    }
  }

  async function handleBulkApprove() {
    const eligible = cards.filter(
      (card) =>
        !isApproved(card) &&
        card.contentStatus !== "revised",
    );

    if (eligible.length === 0) {
      return;
    }

    setError(null);
    setIsBulkApproving(true);

    let anyCompleted = false;

    try {
      for (const card of eligible) {
        setBusyItemId(card.itemId);
        setBusyKind("approve");

        try {
          const { workflowCompleted } = await approveOne(
            card.itemId,
          );

          if (workflowCompleted) {
            anyCompleted = true;
          }
        } catch (caughtError) {
          throw new Error(
            `อนุมัติ "เนื้อหาที่ ${card.sequence}" ไม่สำเร็จ: ${
              caughtError instanceof Error
                ? caughtError.message
                : "เกิดข้อผิดพลาด"
            }`,
          );
        }
      }
    } catch (caughtError) {
      setError(
        caughtError instanceof Error
          ? caughtError.message
          : "เกิดข้อผิดพลาดระหว่างอนุมัติทั้งหมด",
      );
    } finally {
      setBusyItemId(null);
      setBusyKind(null);
      setIsBulkApproving(false);

      if (anyCompleted) {
        router.refresh();
      }
    }
  }

  async function handleReject(itemId: number) {
    if (!approvalId) {
      return;
    }

    const trimmed = rejectNote.trim();

    if (!trimmed) {
      setError("กรุณาระบุเหตุผลในการปฏิเสธ");
      return;
    }

    setError(null);
    setBusyItemId(itemId);
    setBusyKind("reject");

    try {
      const response = await fetch(
        `/api/approvals/${approvalId}/reject`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            tenantId,
            decisionNote: trimmed,
          }),
        },
      );

      const body = (await response.json()) as {
        error?: string;
        message?: string;
      };

      if (!response.ok) {
        throw new Error(
          body.message ||
            body.error ||
            "ไม่สามารถปฏิเสธได้",
        );
      }

      setRejectFormItemId(null);
      setRejectNote("");
      router.refresh();
    } catch (caughtError) {
      setError(
        caughtError instanceof Error
          ? caughtError.message
          : "เกิดข้อผิดพลาดระหว่างปฏิเสธ",
      );
    } finally {
      setBusyItemId(null);
      setBusyKind(null);
    }
  }

  return (
    <div className="space-y-4">
      {cards.length > 1 ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-owner-border bg-owner-surface px-4 py-3">
          <div className="flex flex-wrap gap-2">
            {(
              [
                "all",
                "pending",
                "revised",
                "approved",
              ] as StatusFilter[]
            ).map((key) => (
              <button
                key={key}
                type="button"
                onClick={() => setStatusFilter(key)}
                className={[
                  "rounded-full px-3 py-1.5 text-xs font-bold",
                  statusFilter === key
                    ? "bg-owner-brand text-white"
                    : "bg-owner-plane text-owner-ink-2 hover:bg-owner-border",
                ].join(" ")}
              >
                {FILTER_LABELS[key]} ({counts[key]})
              </button>
            ))}
          </div>

          {interactive && approvalId && counts.pending > 0 ? (
            <button
              type="button"
              onClick={() => void handleBulkApprove()}
              disabled={isAnyBusy}
              className="inline-flex min-h-9 items-center justify-center rounded-lg bg-emerald-600 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:bg-emerald-300"
            >
              {isBulkApproving
                ? "กำลังอนุมัติ..."
                : `อนุมัติทั้งหมดที่ยังไม่ถูกแก้ไข (${counts.pending})`}
            </button>
          ) : null}
        </div>
      ) : null}

      {filteredCards.length === 0 ? (
        <p className="py-6 text-center text-sm text-owner-muted">
          ไม่มีเนื้อหาในหมวดนี้
        </p>
      ) : (
        filteredCards.map((card) => (
          <ContentCardItem
            key={card.itemId}
            card={card}
            isApprovedOverride={isApproved(card)}
            interactive={interactive}
            approvalId={approvalId}
            cardIsBusy={busyItemId === card.itemId}
            isAnyBusy={isAnyBusy}
            busyKind={busyKind}
            rejectFormOpen={
              rejectFormItemId === card.itemId
            }
            rejectNote={rejectNote}
            onToggleRejectForm={() =>
              setRejectFormItemId((current) =>
                current === card.itemId
                  ? null
                  : card.itemId,
              )
            }
            onRejectNoteChange={setRejectNote}
            onReject={() =>
              void handleReject(card.itemId)
            }
            onApprove={() =>
              void handleApprove(card.itemId)
            }
            onSubmitRevision={(kind, note) =>
              void submitRevision(
                card.itemId,
                kind,
                note,
              )
            }
            defaultExpanded={cards.length === 1}
          />
        ))
      )}

      {error ? (
        <p className="text-sm font-semibold text-red-700">
          {error}
        </p>
      ) : null}
    </div>
  );
}
