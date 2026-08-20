"use client";

import Link from "next/link";
import { useMemo, useState } from "react";

import ConfirmDialog from "@/components/studio/ConfirmDialog";
import type { ScheduledPost } from "@/lib/studio-schedule-types";

// Agenda CMO auto-publish worker, Round 4 (2026-08-25): review screen for
// every schedule that has never had auto-publish consent granted (see
// listLegacyScheduledPosts). Reuses the same accessible ConfirmDialog
// shell StudioPostTab.tsx already uses for the new-schedule consent
// dialog -- no new dialog primitive built here.
//
// Deliberately does NOT claim auto-publish is active right now -- consent
// granted here only takes effect once auto_publish_mode is separately
// turned on (still 'disabled' everywhere this round touches), so the
// copy below is careful to describe what confirming AUTHORIZES, not what
// is currently happening.

const LEGACY_OVERDUE_THRESHOLD_MS = 15 * 60 * 1000;

const BULK_OUTCOME_LABEL: Record<string, string> = {
  overdue: "เลยกำหนดเวลาแล้ว",
  not_found: "ไม่พบรายการนี้แล้ว",
};

function isOverdue(scheduledAt: string, now: Date): boolean {
  return now.getTime() - new Date(scheduledAt).getTime() > LEGACY_OVERDUE_THRESHOLD_MS;
}

function formatTimezoneLabel(atDate: Date): string {
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    timeZoneName: "shortOffset",
  }).formatToParts(atDate);
  const offsetPart = parts.find((part) => part.type === "timeZoneName");
  const offset = offsetPart ? offsetPart.value.replace("GMT", "UTC") : "";
  return offset ? `${timeZone} (${offset})` : timeZone;
}

function formatScheduledAt(iso: string): string {
  const date = new Date(iso);
  return `${date.toLocaleString("th-TH", { dateStyle: "medium", timeStyle: "short" })} (${formatTimezoneLabel(date)})`;
}

// datetime-local's value is a local wall-clock string with no timezone
// info -- same reasoning as StudioPostTab.tsx's own reschedule input.
function toDatetimeLocalValue(iso: string): string {
  const date = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

type RowBusyState = "idle" | "confirming" | "rescheduling" | "canceling";

export default function LegacyReviewView({
  tenantId,
  initialPosts,
}: {
  tenantId: number;
  initialPosts: ScheduledPost[];
}) {
  const [posts, setPosts] = useState<ScheduledPost[]>(initialPosts);
  const [now] = useState(() => new Date());
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [rowBusy, setRowBusy] = useState<Record<number, RowBusyState>>({});
  const [rowError, setRowError] = useState<Record<number, string>>({});
  const [rescheduleOpenId, setRescheduleOpenId] = useState<number | null>(null);
  const [rescheduleValue, setRescheduleValue] = useState("");
  // Round 4 corrective audit (2026-08-26): a reschedule is a fresh
  // consent decision (item 2's own requirement -- "Reschedule รายการ
  // legacy/overdue ต้องแสดงสรุปใหม่และให้ยืนยัน consent ใหม่"), so picking a
  // new time in the inline datetime-local input no longer submits
  // directly -- it opens this second confirmation step, showing the NEW
  // time in the same consent-summary shape as the new-schedule dialog,
  // with its own not-checked-by-default checkbox.
  const [rescheduleConfirmTarget, setRescheduleConfirmTarget] =
    useState<ScheduledPost | null>(null);
  const [rescheduleConfirmAt, setRescheduleConfirmAt] = useState<string>("");
  const [rescheduleConsentAccepted, setRescheduleConsentAccepted] = useState(false);
  const [cancelTarget, setCancelTarget] = useState<{
    post: ScheduledPost;
    postNow: boolean;
  } | null>(null);
  const [bulkStep, setBulkStep] = useState<"idle" | "confirming" | "submitting">(
    "idle",
  );
  const [bulkError, setBulkError] = useState<string | null>(null);
  const [bulkResultNote, setBulkResultNote] = useState<string | null>(null);
  // Per-id reason label, populated only when the bulk request comes back
  // as an all-or-nothing "partial_failure" (409) -- lets the summary list
  // show exactly which selected item(s) blocked the whole batch, even
  // though nothing was actually written for any of them.
  const [bulkFailedReasons, setBulkFailedReasons] = useState<Record<number, string>>({});

  const eligibleForBulk = useMemo(
    () => posts.filter((post) => !isOverdue(post.scheduledAt, now)),
    [posts, now],
  );

  function toggleSelected(id: number) {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }

  function removePost(id: number) {
    setPosts((current) => current.filter((post) => post.id !== id));
    setSelectedIds((current) => {
      const next = new Set(current);
      next.delete(id);
      return next;
    });
  }

  async function handleConfirm(postId: number) {
    setRowBusy((current) => ({ ...current, [postId]: "confirming" }));
    setRowError((current) => ({ ...current, [postId]: "" }));

    try {
      const response = await fetch(
        `/api/app/studio/scheduled-posts/${postId}/legacy-reconfirm`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            tenantId,
            consentAccepted: true,
            consentTimezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          }),
        },
      );

      const body = (await response.json()) as {
        post?: ScheduledPost;
        error?: string;
      };

      if (!response.ok || !body.post) {
        setRowError((current) => ({
          ...current,
          [postId]: body.error || "ไม่สามารถยืนยันรายการนี้ได้ กรุณาลองใหม่",
        }));
        return;
      }

      // Confirmed -- no longer "legacy" (has consent now), leaves this list.
      removePost(postId);
    } catch {
      setRowError((current) => ({
        ...current,
        [postId]:
          "ไม่ได้รับการตอบกลับจากเซิร์ฟเวอร์ ระบบยังไม่ยืนยันผลลัพธ์ -- ลองใหม่ได้โดยไม่ยืนยันซ้ำสองครั้ง (การยืนยันซ้ำไม่มีผลเสีย)",
      }));
    } finally {
      setRowBusy((current) => ({ ...current, [postId]: "idle" }));
    }
  }

  function openReschedule(post: ScheduledPost) {
    setRescheduleOpenId(post.id);
    setRescheduleValue(toDatetimeLocalValue(post.scheduledAt));
  }

  // Opens the reschedule confirm-summary dialog -- this no longer submits
  // anything itself, it only validates the picked time and hands off to
  // the ConfirmDialog rendered near the bottom of this component.
  function openRescheduleConfirmStep(post: ScheduledPost) {
    if (!rescheduleValue) {
      return;
    }

    const parsed = new Date(rescheduleValue);

    if (Number.isNaN(parsed.getTime())) {
      setRowError((current) => ({ ...current, [post.id]: "รูปแบบวันเวลาไม่ถูกต้อง" }));
      return;
    }

    setRescheduleConfirmAt(parsed.toISOString());
    setRescheduleConsentAccepted(false);
    setRescheduleConfirmTarget(post);
  }

  async function handleRescheduleAndConfirm() {
    if (!rescheduleConfirmTarget || !rescheduleConfirmAt) {
      return;
    }

    const postId = rescheduleConfirmTarget.id;

    setRowBusy((current) => ({ ...current, [postId]: "rescheduling" }));
    setRowError((current) => ({ ...current, [postId]: "" }));

    try {
      const response = await fetch(
        `/api/app/studio/scheduled-posts/${postId}/legacy-reconfirm`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            tenantId,
            consentAccepted: true,
            consentTimezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
            newScheduledAt: rescheduleConfirmAt,
          }),
        },
      );

      const body = (await response.json()) as {
        post?: ScheduledPost;
        error?: string;
      };

      if (!response.ok || !body.post) {
        setRowError((current) => ({
          ...current,
          [postId]: body.error || "ไม่สามารถเปลี่ยนเวลาและยืนยันรายการนี้ได้",
        }));
        setRescheduleConfirmTarget(null);
        return;
      }

      setRescheduleOpenId(null);
      setRescheduleConfirmTarget(null);
      removePost(postId);
    } catch {
      setRowError((current) => ({
        ...current,
        [postId]: "ไม่ได้รับการตอบกลับจากเซิร์ฟเวอร์ กรุณาลองใหม่",
      }));
      setRescheduleConfirmTarget(null);
    } finally {
      setRowBusy((current) => ({ ...current, [postId]: "idle" }));
    }
  }

  async function handleCancelConfirmed() {
    if (!cancelTarget) {
      return;
    }

    const { post } = cancelTarget;

    setRowBusy((current) => ({ ...current, [post.id]: "canceling" }));

    try {
      const response = await fetch(
        `/api/app/studio/scheduled-posts/${post.id}?tenantId=${tenantId}`,
        { method: "DELETE" },
      );

      if (!response.ok) {
        const body = (await response.json()) as { error?: string };
        setRowError((current) => ({
          ...current,
          [post.id]: body.error || "ไม่สามารถยกเลิกรายการนี้ได้",
        }));
        setRowBusy((current) => ({ ...current, [post.id]: "idle" }));
        return;
      }

      removePost(post.id);
    } catch {
      setRowError((current) => ({
        ...current,
        [post.id]: "ไม่ได้รับการตอบกลับจากเซิร์ฟเวอร์ กรุณาลองใหม่",
      }));
      setRowBusy((current) => ({ ...current, [post.id]: "idle" }));
    } finally {
      setCancelTarget(null);
    }
  }

  async function handleBulkConfirmed() {
    setBulkStep("submitting");
    setBulkError(null);

    try {
      const response = await fetch(
        "/api/app/studio/scheduled-posts/legacy/bulk-reconfirm",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            tenantId,
            consentAccepted: true,
            consentTimezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
            scheduledPostIds: [...selectedIds],
          }),
        },
      );

      const body = (await response.json()) as {
        results?: { id: number; outcome: string }[];
        error?: string;
      };

      // Round 4 corrective audit (2026-08-26): bulk reconfirm is now
      // all-or-nothing -- a non-ok response (400/403/409) means NOTHING
      // was written, even if `results` came back describing what would
      // have happened per item. Never remove posts from the list on this
      // path; show the reason and let the Owner deselect the problem
      // items and retry.
      if (!response.ok || !body.results) {
        setBulkError(body.error || "ไม่สามารถยืนยันรายการที่เลือกได้ กรุณาลองใหม่");
        setBulkFailedReasons(
          Object.fromEntries(
            (body.results ?? [])
              .filter((r) => r.outcome === "overdue" || r.outcome === "not_found")
              .map((r) => [r.id, BULK_OUTCOME_LABEL[r.outcome] ?? r.outcome]),
          ),
        );
        setBulkStep("confirming");
        return;
      }

      // A 200 response is only ever returned when EVERY id in the batch
      // was cleanly confirmable (bulkReconfirmLegacySchedules' all-or-
      // nothing contract) -- so every result here is "confirmed" or
      // "already_confirmed"; "overdue"/"not_found" can only appear in the
      // 409 failure body handled above, never here.
      const confirmedIds = new Set(body.results.map((r) => r.id));

      setPosts((current) => current.filter((post) => !confirmedIds.has(post.id)));
      setSelectedIds(new Set());
      setBulkFailedReasons({});
      setBulkStep("idle");
      setBulkResultNote(`ยืนยันสำเร็จ ${confirmedIds.size} รายการ`);
    } catch {
      setBulkError("ไม่ได้รับการตอบกลับจากเซิร์ฟเวอร์ กรุณาลองใหม่");
      setBulkStep("confirming");
    }
  }

  const selectedPosts = posts.filter((post) => selectedIds.has(post.id));

  return (
    <div className="mx-auto max-w-3xl px-4 py-6 sm:px-6">
      <div className="mb-1 flex items-center justify-between gap-2">
        <h1 className="text-[18px] font-bold text-[#101936]">
          ตรวจสอบรายการตั้งเวลาเดิม
        </h1>
        <Link
          href="/app/agenda-cmo"
          className="text-[12.5px] font-semibold text-[#146BFF]"
        >
          กลับไป Agenda CMO
        </Link>
      </div>
      <p className="mb-5 text-[13px] leading-relaxed text-[#687292]">
        รายการด้านล่างถูกตั้งเวลาไว้ก่อนที่ระบบจะมีขั้นตอนขอความยินยอมสำหรับการโพสต์อัตโนมัติ
        กรุณาตรวจสอบทีละรายการและเลือกว่าจะดำเนินการอย่างไร -- การยืนยันจะมีผลก็ต่อเมื่อฟีเจอร์โพสต์อัตโนมัติถูกเปิดใช้งานจริงเท่านั้น
      </p>

      {bulkResultNote && (
        <p
          role="status"
          className="mb-4 rounded-[10px] bg-[#E7F6EC] p-2.5 text-[12.5px] font-semibold text-[#1F7A3F]"
        >
          {bulkResultNote}
        </p>
      )}

      {posts.length === 0 ? (
        <div className="rounded-[14px] border border-[#DFE5F3] bg-white p-6 text-center">
          <p className="text-[13.5px] text-[#687292]">
            ไม่มีรายการที่ต้องตรวจสอบแล้ว
          </p>
        </div>
      ) : (
        <>
          {eligibleForBulk.length > 0 && (
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-[12px] border border-[#DFE5F3] bg-[#F6F9FF] p-3">
              <span className="text-[12.5px] text-[#101936]">
                เลือกแล้ว {selectedIds.size} จาก {eligibleForBulk.length} รายการที่ยืนยันแบบกลุ่มได้
              </span>
              <button
                type="button"
                disabled={selectedIds.size === 0}
                onClick={() => {
                  setBulkError(null);
                  setBulkFailedReasons({});
                  setBulkStep("confirming");
                }}
                className="min-h-11 rounded-[12px] bg-[#146BFF] px-4 py-2 text-[12.5px] font-semibold text-white disabled:opacity-50"
              >
                ยืนยันที่เลือกทั้งหมด ({selectedIds.size})
              </button>
            </div>
          )}

          <ul className="space-y-3">
            {posts.map((post) => {
              const overdue = isOverdue(post.scheduledAt, now);
              const busy = rowBusy[post.id] ?? "idle";
              const error = rowError[post.id];
              const isReschedulingOpen = rescheduleOpenId === post.id;

              return (
                <li
                  key={post.id}
                  className="rounded-[14px] border border-[#DFE5F3] bg-white p-3.5"
                >
                  <div className="flex items-start gap-3">
                    {!overdue && (
                      <input
                        type="checkbox"
                        aria-label={`เลือกรายการ ${post.pageName} ${formatScheduledAt(post.scheduledAt)}`}
                        checked={selectedIds.has(post.id)}
                        onChange={() => toggleSelected(post.id)}
                        className="mt-1 h-4 w-4 shrink-0"
                      />
                    )}

                    {/* eslint-disable-next-line @next/next/no-img-element --
                        matches every other user-content thumbnail in this
                        codebase (StudioPostTab.tsx, AgendaCmoView.tsx,
                        CommerceOrdersTab.tsx, etc.) -- none use next/image;
                        switching only this one file would be inconsistent,
                        not an improvement. */}
                    <img
                      src={post.assetFileUrl}
                      alt=""
                      className="h-14 w-14 shrink-0 rounded-[10px] object-cover"
                    />

                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5 text-[12.5px] font-semibold text-[#101936]">
                        <span>
                          {post.platform === "instagram"
                            ? `Instagram: @${post.pageName}`
                            : `Facebook: ${post.pageName}`}
                        </span>
                        {post.accountStatus === "expiring_soon" && (
                          <span className="rounded-full bg-[#FFF3D6] px-2 py-0.5 text-[10.5px] font-semibold text-[#8A6116]">
                            บัญชีใกล้หมดอายุ
                          </span>
                        )}
                        {overdue && (
                          <span className="rounded-full bg-[#FCE7E7] px-2 py-0.5 text-[10.5px] font-semibold text-[#B3261E]">
                            เลยกำหนดเวลาแล้ว
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 text-[12px] text-[#687292]">
                        {formatScheduledAt(post.scheduledAt)}
                      </p>
                      <p className="mt-1 line-clamp-2 whitespace-pre-wrap text-[12px] text-[#101936]">
                        {post.caption?.trim() || "(ไม่มี Caption)"}
                      </p>

                      {error && (
                        <p role="alert" className="mt-1.5 text-[11.5px] text-[#B3261E]">
                          {error}
                        </p>
                      )}

                      {isReschedulingOpen ? (
                        <div className="mt-2.5 flex flex-wrap items-center gap-2">
                          <label className="sr-only" htmlFor={`reschedule-${post.id}`}>
                            เวลาที่ต้องการตั้งใหม่สำหรับ {post.pageName}
                          </label>
                          <input
                            id={`reschedule-${post.id}`}
                            type="datetime-local"
                            value={rescheduleValue}
                            onChange={(event) => setRescheduleValue(event.target.value)}
                            className="min-h-11 rounded-[10px] border border-[#DFE5F3] px-2.5 py-1.5 text-[12.5px]"
                          />
                          <button
                            type="button"
                            disabled={busy === "rescheduling"}
                            onClick={() => openRescheduleConfirmStep(post)}
                            className="min-h-11 rounded-[10px] bg-[#146BFF] px-3 py-1.5 text-[12px] font-semibold text-white disabled:opacity-50"
                          >
                            ตรวจสอบเวลาใหม่และยืนยัน
                          </button>
                          <button
                            type="button"
                            onClick={() => setRescheduleOpenId(null)}
                            className="min-h-11 rounded-[10px] border border-[#DFE5F3] px-3 py-1.5 text-[12px] font-semibold text-[#687292]"
                          >
                            ยกเลิก
                          </button>
                        </div>
                      ) : (
                        <div className="mt-2.5 flex flex-wrap gap-2">
                          {!overdue && (
                            <button
                              type="button"
                              disabled={busy !== "idle"}
                              onClick={() => void handleConfirm(post.id)}
                              className="min-h-11 rounded-[10px] bg-[#146BFF] px-3 py-1.5 text-[12px] font-semibold text-white disabled:opacity-50"
                            >
                              {busy === "confirming" ? "กำลังยืนยัน..." : "ยืนยันให้โพสต์อัตโนมัติ"}
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={busy !== "idle"}
                            onClick={() => openReschedule(post)}
                            className="min-h-11 rounded-[10px] border border-[#DFE5F3] px-3 py-1.5 text-[12px] font-semibold text-[#101936] disabled:opacity-50"
                          >
                            เปลี่ยนเวลา
                          </button>
                          <button
                            type="button"
                            disabled={busy !== "idle"}
                            onClick={() => setCancelTarget({ post, postNow: true })}
                            className="min-h-11 rounded-[10px] border border-[#DFE5F3] px-3 py-1.5 text-[12px] font-semibold text-[#101936] disabled:opacity-50"
                          >
                            โพสต์ตอนนี้
                          </button>
                          <button
                            type="button"
                            disabled={busy !== "idle"}
                            onClick={() => setCancelTarget({ post, postNow: false })}
                            className="min-h-11 rounded-[10px] border border-[#DFE5F3] px-3 py-1.5 text-[12px] font-semibold text-[#B3261E] disabled:opacity-50"
                          >
                            ยกเลิก
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        </>
      )}

      {/* Single-item cancel / "post now" confirmation -- "post now" cancels
          this schedule (the existing, only way a row is ever marked
          "handled") and points the Owner to Studio -> โพสต์ to publish it
          manually right away, reusing the existing, already-tested
          Post-now flow rather than building a second provider-triggering
          path in this round. */}
      {cancelTarget && (
        <ConfirmDialog
          title={cancelTarget.postNow ? "โพสต์ตอนนี้" : "ยกเลิกรายการนี้"}
          description={
            cancelTarget.postNow
              ? "รายการนี้จะถูกนำออกจากตารางเวลา ท่านสามารถไปที่ Studio -> โพสต์ เพื่อโพสต์เนื้อหานี้ได้ทันที"
              : "รายการนี้จะถูกยกเลิกและนำออกจากตารางเวลาอย่างถาวร"
          }
          confirmLabel={
            rowBusy[cancelTarget.post.id] === "canceling"
              ? "กำลังดำเนินการ..."
              : cancelTarget.postNow
                ? "ยืนยันและไปที่ Studio"
                : "ยืนยันยกเลิก"
          }
          isConfirming={rowBusy[cancelTarget.post.id] === "canceling"}
          onConfirm={() => void handleCancelConfirmed()}
          onCancel={() => setCancelTarget(null)}
        />
      )}

      {/* Bulk final confirmation -- required by this round's own "ต้องมี
          final confirmation ก่อน bulk reconfirm" rule, separate from the
          per-item selection itself. */}
      {bulkStep !== "idle" && (
        <ConfirmDialog
          title={`ยืนยัน ${selectedPosts.length} รายการที่เลือก`}
          description="กรุณาตรวจสอบรายการด้านล่างอีกครั้งก่อนยืนยันแบบกลุ่ม"
          confirmLabel={bulkStep === "submitting" ? "กำลังยืนยัน..." : "ยืนยันและเปิดโพสต์อัตโนมัติ"}
          isConfirming={bulkStep === "submitting"}
          onConfirm={() => void handleBulkConfirmed()}
          onCancel={() => {
            if (bulkStep !== "submitting") {
              setBulkStep("idle");
            }
          }}
        >
          <div className="max-h-[50vh] space-y-2 overflow-y-auto pr-0.5">
            {bulkError && (
              <p role="alert" className="text-[12px] text-[#B3261E]">
                {bulkError}
              </p>
            )}
            <ul className="space-y-1.5">
              {selectedPosts.map((post) => {
                const failedReason = bulkFailedReasons[post.id];

                return (
                  <li
                    key={post.id}
                    className="rounded-[10px] border border-[#DFE5F3] p-2 text-[12px] text-[#101936]"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="font-semibold">
                        {post.platform === "instagram" ? `Instagram: @${post.pageName}` : `Facebook: ${post.pageName}`}
                      </div>
                      {failedReason && (
                        <span className="shrink-0 rounded-full bg-[#FCE7E7] px-2 py-0.5 text-[10.5px] font-semibold text-[#B3261E]">
                          {failedReason}
                        </span>
                      )}
                    </div>
                    <div className="text-[#687292]">{formatScheduledAt(post.scheduledAt)}</div>
                    <div className="line-clamp-1 text-[#687292]">
                      {post.caption?.trim() || "(ไม่มี Caption)"}
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        </ConfirmDialog>
      )}

      {/* Round 4 corrective audit (2026-08-26): reschedule's own fresh
          consent-summary step -- a new time is a new decision (item 2's
          own requirement), so it gets the same asset/channel/time/warning
          summary and its own not-checked-by-default checkbox as the
          new-schedule dialog, instead of submitting straight from the
          inline datetime-local input. */}
      {rescheduleConfirmTarget && (
        <ConfirmDialog
          title="ยืนยันเวลาที่ตั้งใหม่"
          description="ระบบจะโพสต์เนื้อหานี้โดยอัตโนมัติตามเวลาใหม่ที่กำหนดไว้ด้านล่าง (มีผลก็ต่อเมื่อฟีเจอร์โพสต์อัตโนมัติถูกเปิดใช้งานจริงเท่านั้น) ท่านสามารถยกเลิกหรือเปลี่ยนเวลาได้อีกครั้งก่อนถึงเวลาที่กำหนด"
          confirmLabel={
            rowBusy[rescheduleConfirmTarget.id] === "rescheduling"
              ? "กำลังบันทึก..."
              : "ยืนยันและเปิดโพสต์อัตโนมัติ"
          }
          confirmDisabled={!rescheduleConsentAccepted}
          isConfirming={rowBusy[rescheduleConfirmTarget.id] === "rescheduling"}
          onConfirm={() => void handleRescheduleAndConfirm()}
          onCancel={() => {
            if (rowBusy[rescheduleConfirmTarget.id] !== "rescheduling") {
              setRescheduleConfirmTarget(null);
            }
          }}
        >
          <div className="max-h-[50vh] space-y-3 overflow-y-auto pr-0.5">
            <div className="flex items-center gap-3 rounded-[10px] border border-[#DFE5F3] p-2.5">
              {/* Text-only summary, matching the bulk-confirm dialog's own
                  established style just below (no thumbnail there either)
                  -- avoids introducing another <img> tag purely for this
                  round's own new dialog. */}
              <div className="min-w-0">
                <div className="text-[12.5px] font-semibold text-[#101936]">
                  {rescheduleConfirmTarget.platform === "instagram"
                    ? `Instagram: @${rescheduleConfirmTarget.pageName}`
                    : `Facebook: ${rescheduleConfirmTarget.pageName}`}
                </div>
                <div className="text-[12px] text-[#687292]">
                  เวลาใหม่: {rescheduleConfirmAt ? formatScheduledAt(rescheduleConfirmAt) : ""}
                </div>
              </div>
            </div>

            <label className="flex min-h-11 cursor-pointer items-start gap-2 rounded-[10px] border border-[#DFE5F3] p-2.5 text-[12px] text-[#101936]">
              <input
                type="checkbox"
                checked={rescheduleConsentAccepted}
                onChange={(event) => setRescheduleConsentAccepted(event.target.checked)}
                className="mt-0.5 h-4 w-4 shrink-0"
              />
              <span>
                ข้าพเจ้ารับทราบและยินยอมให้ระบบโพสต์เนื้อหานี้โดยอัตโนมัติตามเวลาใหม่ที่กำหนดไว้ข้างต้น
              </span>
            </label>
          </div>
        </ConfirmDialog>
      )}
    </div>
  );
}
