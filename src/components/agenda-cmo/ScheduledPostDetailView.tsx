"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

import ConfirmDialog from "@/components/studio/ConfirmDialog";
import {
  accountDestinationUrl,
  blockedReasonLabel,
  externalPostUrl,
  isOverdueBlocked,
  JOB_STATUS_PRESENTATION,
  SCHEDULE_STATUS_PRESENTATION,
} from "@/lib/agenda-cmo-status-labels";
import { planIncludesDepartment } from "@/lib/plan-access";
import type { ScheduledPostDetail } from "@/lib/studio-schedule-types";

// Agenda CMO auto-publish worker, Round 5 (2026-08-27): full job-detail
// view -- content, per-channel status, attempt/retry history, provider
// post id/URL where available, audit trail, and every manual-recovery
// action (blocked-overdue 3-action, needs_review 4-action per channel,
// manual retry, cancel). Not gated by plan at the page level (matches the
// list page); hasGrowthAccess only controls whether the raw audit-event
// history section renders, per decision 5's existing "advanced detail
// stays Growth+" boundary -- every status badge and manual-recovery
// action itself stays available to every plan (item 7's own requirement).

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

function formatDateTime(iso: string): string {
  const date = new Date(iso);
  return `${date.toLocaleString("th-TH", { dateStyle: "medium", timeStyle: "short" })} (${formatTimezoneLabel(date)})`;
}

function toDatetimeLocalValue(iso: string): string {
  const date = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

const EVENT_TYPE_LABEL: Record<string, string> = {
  claimed: "Worker เริ่มดำเนินการ",
  blocked: "ถูกระงับ",
  claim_recovered: "กู้คืนสถานะหลัง Worker หยุดกลางคัน",
  publishing_started: "เริ่มโพสต์",
  channel_attempted: "พยายามโพสต์",
  channel_published: "โพสต์สำเร็จ",
  channel_retry_scheduled: "ตั้งกำหนดลองใหม่",
  channel_failed: "โพสต์ไม่สำเร็จ",
  channel_needs_review: "ผลลัพธ์ไม่ชัดเจน ต้องตรวจสอบ",
  publishing_completed: "โพสต์เสร็จสิ้น",
  publishing_partially_failed: "โพสต์สำเร็จบางช่องทาง",
  consent_granted: "ยืนยันสิทธิ์โพสต์อัตโนมัติ",
  consent_revoked: "ยกเลิกสิทธิ์โพสต์อัตโนมัติ",
  legacy_reconfirmed: "ยืนยันรายการเดิมอีกครั้ง",
  consent_mismatch: "ตรวจพบข้อมูลไม่ตรงกับที่ยืนยันไว้",
  retried_manual: "ผู้ใช้กดลองใหม่ด้วยตนเอง",
  manual_action: "การดำเนินการโดยผู้ใช้",
  cancelled: "ยกเลิกรายการ",
};

function eventLabel(eventType: string, detail: Record<string, unknown>): string {
  if (eventType === "manual_action" && typeof detail.action === "string") {
    const actionLabel: Record<string, string> = {
      post_now: "กดโพสต์ตอนนี้",
      reschedule_blocked: "ตั้งเวลาใหม่",
      confirmed_posted: "ยืนยันว่าโพสต์สำเร็จแล้ว",
      confirmed_not_posted: "ยืนยันว่าไม่พบโพสต์ (อนุญาตให้ลองใหม่)",
    };

    return actionLabel[detail.action] ?? EVENT_TYPE_LABEL[eventType] ?? eventType;
  }

  return EVENT_TYPE_LABEL[eventType] ?? eventType;
}

type ActionKind =
  | { kind: "postNow" }
  | { kind: "reschedule" }
  | { kind: "cancelSchedule" }
  | { kind: "confirmPosted"; jobId: number }
  | { kind: "confirmNotPosted"; jobId: number }
  | { kind: "retryJob"; jobId: number };

export default function ScheduledPostDetailView({
  tenantId,
  plan,
  initialDetail,
}: {
  tenantId: number;
  plan: string;
  initialDetail: ScheduledPostDetail;
}) {
  const router = useRouter();
  const hasGrowthAccess = planIncludesDepartment(plan, "marketing");

  const [detail, setDetail] = useState<ScheduledPostDetail>(initialDetail);
  const [pendingAction, setPendingAction] = useState<ActionKind | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [conflictNotice, setConflictNotice] = useState<string | null>(null);
  const [rescheduleValue, setRescheduleValue] = useState(() =>
    toDatetimeLocalValue(initialDetail.scheduledAt),
  );
  const [rescheduleConsentAccepted, setRescheduleConsentAccepted] = useState(false);

  async function refetchDetail() {
    const response = await fetch(
      `/api/app/studio/scheduled-posts/${detail.id}?tenantId=${tenantId}`,
      { cache: "no-store" },
    );

    if (!response.ok) {
      return;
    }

    const body = (await response.json()) as { post?: ScheduledPostDetail };

    if (body.post) {
      setDetail(body.post);
    }
  }

  async function runAction(
    path: string,
    body: Record<string, unknown>,
  ): Promise<{ ok: boolean; error?: string; conflict?: boolean }> {
    setIsSubmitting(true);
    setActionError(null);

    try {
      const response = await fetch(path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tenantId, ...body }),
      });

      const responseBody = (await response.json()) as { error?: string };

      if (response.status === 409) {
        setConflictNotice(
          responseBody.error ||
            "สถานะของรายการนี้เปลี่ยนไปแล้วระหว่างที่หน้าจอเปิดอยู่ กำลังโหลดข้อมูลล่าสุด...",
        );
        await refetchDetail();
        return { ok: false, conflict: true };
      }

      if (!response.ok) {
        setActionError(responseBody.error || "ดำเนินการไม่สำเร็จ กรุณาลองใหม่");
        return { ok: false };
      }

      await refetchDetail();
      router.refresh();
      return { ok: true };
    } catch {
      setActionError("ไม่ได้รับการตอบกลับจากเซิร์ฟเวอร์ กรุณาลองใหม่");
      return { ok: false };
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleConfirmedAction() {
    if (!pendingAction) {
      return;
    }

    let result: { ok: boolean };

    switch (pendingAction.kind) {
      case "postNow":
        result = await runAction(`/api/app/studio/scheduled-posts/${detail.id}/post-now`, {});
        break;
      case "reschedule": {
        if (!rescheduleValue) {
          return;
        }
        const parsed = new Date(rescheduleValue);
        if (Number.isNaN(parsed.getTime())) {
          setActionError("รูปแบบวันเวลาไม่ถูกต้อง");
          return;
        }
        result = await runAction(`/api/app/studio/scheduled-posts/${detail.id}/reschedule`, {
          newScheduledAt: parsed.toISOString(),
          consentAccepted: true,
          consentTimezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        });
        break;
      }
      case "cancelSchedule":
        result = await runAction(`/api/app/studio/scheduled-posts/${detail.id}/cancel`, {
          reason: "ยกเลิกโดยผู้ใช้จากหน้ารายละเอียดงาน",
        });
        break;
      case "confirmPosted":
        result = await runAction(
          `/api/app/studio/publishing-jobs/${pendingAction.jobId}/confirm-posted`,
          {},
        );
        break;
      case "confirmNotPosted":
        result = await runAction(
          `/api/app/studio/publishing-jobs/${pendingAction.jobId}/confirm-not-posted`,
          {},
        );
        break;
      case "retryJob":
        result = await runAction(`/api/app/studio/publishing-jobs/${pendingAction.jobId}/retry`, {});
        break;
    }

    if (result.ok) {
      setPendingAction(null);
      setRescheduleConsentAccepted(false);
    }
  }

  const statusInfo = SCHEDULE_STATUS_PRESENTATION[detail.status];
  const overdueBlocked = isOverdueBlocked(detail.status, detail.errorMessage);
  const canCancel = detail.status === "blocked" || detail.status === "needs_review";

  return (
    <div className="mx-auto max-w-2xl px-4 py-6 sm:px-6">
      <div className="mb-4 flex items-center justify-between gap-2">
        <Link
          href="/app/agenda-cmo"
          className="text-[12.5px] font-semibold text-[#146BFF]"
        >
          ← กลับไป Agenda CMO
        </Link>
      </div>

      {conflictNotice && (
        <p role="alert" className="mb-4 rounded-[10px] bg-[#FFF3D6] p-2.5 text-[12.5px] font-semibold text-[#8A6116]">
          {conflictNotice}
        </p>
      )}

      <div className="rounded-[16px] border border-owner-border bg-owner-surface p-4">
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-[12.5px] font-semibold ${statusInfo.className}`}
          >
            <span aria-hidden>{statusInfo.icon}</span>
            {statusInfo.label}
          </span>
          {detail.status === "blocked" && (
            <span className="text-[12px] text-owner-ink-2">
              {blockedReasonLabel(detail.errorMessage)}
            </span>
          )}
        </div>

        <div className="mt-3 flex items-start gap-3">
          {/* eslint-disable-next-line @next/next/no-img-element --
              matches every other user-content thumbnail in this codebase
              (AgendaCmoView.tsx, StudioPostTab.tsx, etc.) -- none use
              next/image; switching only this one file would be
              inconsistent, not an improvement. */}
          <img
            src={detail.assetFileUrl}
            alt=""
            className="h-16 w-16 shrink-0 rounded-[10px] object-cover"
          />
          <div className="min-w-0 flex-1">
            <div className="text-[13px] font-semibold text-owner-ink">
              {detail.platform === "instagram" ? `Instagram: @${detail.pageName}` : `Facebook: ${detail.pageName}`}
            </div>
            <div className="mt-0.5 text-[12px] text-owner-ink-2">
              กำหนดโพสต์: {formatDateTime(detail.scheduledAt)}
            </div>
            {detail.caption && (
              <p className="mt-1.5 whitespace-pre-wrap text-[12.5px] text-owner-ink">
                {detail.caption}
              </p>
            )}
          </div>
        </div>
      </div>

      {/* Per-channel breakdown */}
      <div className="mt-4 space-y-3">
        {detail.jobs.length === 0 && (
          <p className="rounded-[12px] border border-dashed border-owner-border p-3 text-[12.5px] text-owner-ink-2">
            ยังไม่มีข้อมูลการโพสต์จริงสำหรับรายการนี้ (ยังไม่ถูกดำเนินการโดยระบบ)
          </p>
        )}

        {detail.jobs.map((job) => {
          const jobInfo = JOB_STATUS_PRESENTATION[job.status];
          const link = externalPostUrl(job.platform, job.externalPostId);

          return (
            <div key={job.id} className="rounded-[14px] border border-owner-border bg-owner-surface p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span
                    className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11.5px] font-semibold ${jobInfo.className}`}
                  >
                    <span aria-hidden>{jobInfo.icon}</span>
                    {jobInfo.label}
                  </span>
                  <span className="text-[12px] text-owner-ink-2">
                    {job.platform === "instagram" ? `Instagram: @${job.pageName}` : `Facebook: ${job.pageName}`}
                  </span>
                </div>
                {job.status === "failed" && job.retryDisposition === "retriable" && (
                  <span className="text-[11.5px] text-owner-ink-2">
                    ลองแล้ว {job.attemptCount} จาก 3 ครั้ง
                    {job.nextRetryAt
                      ? ` -- จะลองอีกครั้งเวลา ${formatDateTime(job.nextRetryAt)}`
                      : job.attemptCount >= 3
                        ? " -- หยุดลองอัตโนมัติแล้วหลังครบจำนวนครั้ง"
                        : ""}
                  </span>
                )}
              </div>

              {job.errorMessage && job.status !== "posted" && (
                <p className="mt-1.5 text-[12px] text-owner-critical">{job.errorMessage}</p>
              )}

              {job.status === "needs_review" && (
                <p className="mt-1.5 rounded-[10px] bg-[#FFF3D6] p-2 text-[11.5px] text-[#8A6116]">
                  ระบบไม่สามารถยืนยันได้ว่าโพสต์ถูกเผยแพร่แล้วหรือไม่ เพื่อป้องกันการโพสต์ซ้ำ
                  กรุณาตรวจสอบช่องทางปลายทางก่อนเลือกดำเนินการ
                </p>
              )}

              {job.status === "posted" && (
                <p className="mt-1.5 text-[12px] text-owner-ink-2">
                  {link ? (
                    <a href={link} target="_blank" rel="noreferrer" className="font-semibold text-[#146BFF]">
                      เปิดโพสต์จริง ↗
                    </a>
                  ) : job.externalPostId ? (
                    `รหัสโพสต์: ${job.externalPostId} (ยังไม่รองรับลิงก์โดยตรงสำหรับ Instagram)`
                  ) : (
                    "ยืนยันโดยผู้ใช้ว่าโพสต์สำเร็จ (ไม่มีรหัสโพสต์จากระบบ)"
                  )}
                </p>
              )}

              {/* needs_review: 4 actions -- open the account's own Page/
                  profile (not the specific post, which has no confirmed
                  id to link) so the Owner can check for the post
                  themselves. */}
              {job.status === "needs_review" && (
                <div className="mt-2.5 flex flex-wrap gap-2">
                  <a
                    href={accountDestinationUrl(job.platform, job.pageId, job.pageName)}
                    target="_blank"
                    rel="noreferrer"
                    className="min-h-11 inline-flex items-center rounded-[10px] border border-owner-border px-3 py-1.5 text-[12px] font-semibold text-owner-ink"
                  >
                    เปิดช่องทางปลายทางเพื่อตรวจสอบ ↗
                  </a>
                  <button
                    type="button"
                    onClick={() => setPendingAction({ kind: "confirmPosted", jobId: job.id })}
                    className="min-h-11 rounded-[10px] bg-owner-brand px-3 py-1.5 text-[12px] font-semibold text-white"
                  >
                    ยืนยันว่าโพสต์สำเร็จแล้ว
                  </button>
                  <button
                    type="button"
                    onClick={() => setPendingAction({ kind: "confirmNotPosted", jobId: job.id })}
                    className="min-h-11 rounded-[10px] border border-owner-border px-3 py-1.5 text-[12px] font-semibold text-owner-ink"
                  >
                    ยืนยันว่าไม่พบโพสต์ (ลองใหม่ได้)
                  </button>
                </div>
              )}

              {/* retriable failure: manual retry */}
              {job.status === "failed" && job.retryDisposition === "retriable" && job.attemptCount < 3 && (
                <div className="mt-2.5">
                  <button
                    type="button"
                    onClick={() => setPendingAction({ kind: "retryJob", jobId: job.id })}
                    className="min-h-11 rounded-[10px] border border-owner-border px-3 py-1.5 text-[12px] font-semibold text-owner-ink"
                  >
                    ลองโพสต์อีกครั้งตอนนี้
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Blocked-overdue: 3 actions */}
      {overdueBlocked && (
        <div className="mt-4 rounded-[14px] border border-owner-critical bg-owner-critical-bg p-3.5">
          <p className="mb-2.5 text-[12.5px] font-semibold text-owner-critical">
            รายการนี้เลยเวลาที่กำหนดไว้เกิน 15 นาที กรุณาเลือกดำเนินการ
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setPendingAction({ kind: "postNow" })}
              className="min-h-11 rounded-[10px] bg-owner-brand px-3.5 py-1.5 text-[12px] font-semibold text-white"
            >
              โพสต์ตอนนี้
            </button>
            <button
              type="button"
              onClick={() => {
                setRescheduleValue(toDatetimeLocalValue(detail.scheduledAt));
                setRescheduleConsentAccepted(false);
                setPendingAction({ kind: "reschedule" });
              }}
              className="min-h-11 rounded-[10px] border border-owner-border px-3.5 py-1.5 text-[12px] font-semibold text-owner-ink"
            >
              เลือกเวลาใหม่
            </button>
            <button
              type="button"
              onClick={() => setPendingAction({ kind: "cancelSchedule" })}
              className="min-h-11 rounded-[10px] border border-owner-border px-3.5 py-1.5 text-[12px] font-semibold text-owner-critical"
            >
              ยกเลิก
            </button>
          </div>
        </div>
      )}

      {/* Generic cancel (blocked-non-overdue, or needs_review at the schedule level) */}
      {canCancel && !overdueBlocked && (
        <div className="mt-4">
          <button
            type="button"
            onClick={() => setPendingAction({ kind: "cancelSchedule" })}
            className="min-h-11 rounded-[10px] border border-owner-border px-3.5 py-1.5 text-[12px] font-semibold text-owner-critical"
          >
            ยกเลิกรายการนี้
          </button>
        </div>
      )}

      {actionError && (
        <p role="alert" className="mt-3 text-[12.5px] font-semibold text-owner-critical">
          {actionError}
        </p>
      )}

      {/* Audit history -- Growth+ only, per decision 5's "advanced detail
          stays Growth+" boundary. Status badges and every manual-recovery
          action above remain available to every plan regardless. */}
      {hasGrowthAccess ? (
        <div className="mt-6">
          <h2 className="mb-2 text-[13px] font-bold text-owner-ink">ประวัติเหตุการณ์</h2>
          <ul className="space-y-1.5">
            {detail.events.map((event) => (
              <li key={event.id} className="rounded-[10px] border border-owner-border p-2 text-[12px]">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-owner-ink">
                    {eventLabel(event.eventType, event.detail)}
                  </span>
                  <span className="text-owner-ink-2">{formatDateTime(event.createdAt)}</span>
                </div>
              </li>
            ))}
            {detail.events.length === 0 && (
              <li className="text-[12px] text-owner-ink-2">ยังไม่มีประวัติเหตุการณ์</li>
            )}
          </ul>
        </div>
      ) : (
        <p className="mt-6 text-[12px] text-owner-ink-2">
          อัปเกรดเป็นแพ็กเกจ Growth ขึ้นไปเพื่อดูประวัติเหตุการณ์แบบละเอียด
        </p>
      )}

      {/* Simple confirm dialogs (post now / cancel / needs_review actions / retry) */}
      {pendingAction && pendingAction.kind !== "reschedule" && (
        <ConfirmDialog
          title={
            pendingAction.kind === "postNow"
              ? "ยืนยันโพสต์ตอนนี้"
              : pendingAction.kind === "cancelSchedule"
                ? "ยืนยันยกเลิกรายการนี้"
                : pendingAction.kind === "confirmPosted"
                  ? "ยืนยันว่าโพสต์สำเร็จแล้ว"
                  : pendingAction.kind === "confirmNotPosted"
                    ? "ยืนยันว่าไม่พบโพสต์บนแพลตฟอร์ม"
                    : "ยืนยันลองโพสต์อีกครั้ง"
          }
          description={
            pendingAction.kind === "postNow"
              ? "ระบบจะโพสต์เนื้อหานี้ทันที ท่านยืนยันสิทธิ์โพสต์อัตโนมัติไว้แล้วก่อนหน้านี้"
              : pendingAction.kind === "cancelSchedule"
                ? "รายการนี้จะถูกยกเลิกและจะไม่ถูกโพสต์อีก การยกเลิกนี้จะถูกบันทึกไว้"
                : pendingAction.kind === "confirmPosted"
                  ? "กรุณายืนยันเฉพาะเมื่อท่านตรวจสอบบนแพลตฟอร์มแล้วว่าโพสต์นี้เผยแพร่จริง"
                  : pendingAction.kind === "confirmNotPosted"
                    ? "กรุณายืนยันเฉพาะเมื่อท่านตรวจสอบบนแพลตฟอร์มแล้วว่าไม่พบโพสต์นี้ ระบบจะอนุญาตให้ลองโพสต์ใหม่"
                    : "ระบบจะพยายามโพสต์เนื้อหานี้อีกครั้งทันที"
          }
          confirmLabel={isSubmitting ? "กำลังดำเนินการ..." : "ยืนยัน"}
          isConfirming={isSubmitting}
          onConfirm={() => void handleConfirmedAction()}
          onCancel={() => setPendingAction(null)}
        />
      )}

      {/* Reschedule dialog -- its own fresh consent step, same pattern as
          LegacyReviewView.tsx's reschedule flow. */}
      {pendingAction?.kind === "reschedule" && (
        <ConfirmDialog
          title="ยืนยันเวลาที่ตั้งใหม่"
          description="ระบบจะโพสต์เนื้อหานี้โดยอัตโนมัติตามเวลาใหม่ที่กำหนดไว้ด้านล่าง ท่านสามารถยกเลิกหรือเปลี่ยนเวลาได้อีกครั้งก่อนถึงเวลาที่กำหนด"
          confirmLabel={isSubmitting ? "กำลังบันทึก..." : "ยืนยันและเปิดโพสต์อัตโนมัติ"}
          confirmDisabled={!rescheduleConsentAccepted}
          isConfirming={isSubmitting}
          onConfirm={() => void handleConfirmedAction()}
          onCancel={() => setPendingAction(null)}
        >
          <div className="space-y-3">
            <div>
              <label htmlFor="reschedule-at" className="mb-1 block text-[12px] font-semibold text-owner-ink-2">
                เวลาที่ต้องการตั้งใหม่
              </label>
              <input
                id="reschedule-at"
                type="datetime-local"
                value={rescheduleValue}
                onChange={(event) => setRescheduleValue(event.target.value)}
                className="min-h-11 w-full rounded-[10px] border border-owner-border px-2.5 py-1.5 text-[12.5px]"
              />
            </div>
            <label className="flex min-h-11 cursor-pointer items-start gap-2 rounded-[10px] border border-owner-border p-2.5 text-[12px] text-owner-ink">
              <input
                type="checkbox"
                checked={rescheduleConsentAccepted}
                onChange={(event) => setRescheduleConsentAccepted(event.target.checked)}
                className="mt-0.5 h-4 w-4 shrink-0"
              />
              <span>ข้าพเจ้ารับทราบและยินยอมให้ระบบโพสต์เนื้อหานี้โดยอัตโนมัติตามเวลาใหม่ที่กำหนดไว้ข้างต้น</span>
            </label>
          </div>
        </ConfirmDialog>
      )}
    </div>
  );
}
