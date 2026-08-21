// Agenda CMO auto-publish worker, Round 5 (2026-08-27): shared status
// vocabulary for both the list view (AgendaCmoView.tsx) and the job-
// detail view -- one place so the two can never show different copy for
// the same underlying status. Every label pairs with a short icon glyph
// (not relying on badge color alone -- item 8's own accessibility
// requirement, "ห้ามใช้เพียงสีในการสื่อสารสถานะ").
import type { ScheduledPostStatus, PublishingJobStatus } from "@/lib/studio-schedule-types";

export type StatusPresentation = {
  label: string;
  icon: string;
  className: string;
};

// Schedule-level (studio_scheduled_posts.status) -- the 9 real values.
// "overdue" (the <15-minute kind) is deliberately NOT a member of this
// map -- it's never stored (see agenda-cmo-worker.ts's own comment: a
// computed view over status='scheduled' AND scheduled_at < NOW()), so
// callers render it as an additional badge alongside the 'scheduled'
// status, not as a status value of its own.
export const SCHEDULE_STATUS_PRESENTATION: Record<ScheduledPostStatus, StatusPresentation> = {
  scheduled: { label: "รอตามเวลาที่กำหนด", icon: "🕒", className: "bg-owner-plane text-owner-ink-2" },
  claimed: { label: "กำลังเตรียมโพสต์", icon: "🕒", className: "bg-owner-warning-bg text-owner-warning" },
  publishing: { label: "กำลังโพสต์", icon: "📤", className: "bg-owner-warning-bg text-owner-warning" },
  published: { label: "โพสต์สำเร็จ", icon: "✅", className: "bg-owner-good-bg text-owner-good" },
  partially_failed: { label: "สำเร็จบางช่องทาง", icon: "⚠️", className: "bg-amber-100 text-amber-800" },
  failed: { label: "โพสต์ไม่สำเร็จ", icon: "❌", className: "bg-owner-critical-bg text-owner-critical" },
  cancelled: { label: "ยกเลิกแล้ว", icon: "🚫", className: "bg-owner-plane text-owner-ink-2" },
  blocked: { label: "ถูกระงับ", icon: "⛔", className: "bg-owner-critical-bg text-owner-critical" },
  needs_review: { label: "ต้องตรวจสอบ", icon: "🔍", className: "bg-amber-100 text-amber-800" },
};

// Human-readable reason for a 'blocked' row -- error_message carries a
// machine-readable code, never shown raw to the Owner (item 2's own "ห้าม
// แสดง...ข้อมูลภายในที่ไม่ควรให้ลูกค้าเห็น" requirement extends to raw
// internal reason codes, not only secrets). Falls back to a generic
// message for any code this map doesn't recognize yet, rather than
// leaking the raw string.
export const BLOCKED_REASON_LABEL: Record<string, string> = {
  overdue_threshold_exceeded: "เลยกำหนดเวลาที่ตั้งไว้เกิน 15 นาที",
  tenant_inactive: "บัญชีผู้ใช้งานถูกระงับ",
  connection_expired: "การเชื่อมต่อบัญชีโซเชียลหมดอายุหรือถูกตัดการเชื่อมต่อ",
  asset_missing: "ไม่พบไฟล์ผลงานที่จะใช้โพสต์",
  consent_missing_fingerprint: "ไม่พบข้อมูลการยินยอมให้โพสต์อัตโนมัติ",
  consent_fingerprint_mismatch: "ข้อมูลของรายการนี้เปลี่ยนไปหลังจากยืนยันสิทธิ์โพสต์อัตโนมัติไว้",
  consent_unsupported_consent_version: "การยินยอมใช้เวอร์ชันเก่าที่ไม่รองรับแล้ว",
  consent_cross_tenant_account: "บัญชีที่ใช้โพสต์ไม่ได้อยู่ในสิทธิ์ของท่านแล้ว",
};

export function blockedReasonLabel(errorMessage: string | null): string {
  if (!errorMessage) {
    return "ระบบระงับรายการนี้ไว้ กรุณาตรวจสอบรายละเอียด";
  }

  return BLOCKED_REASON_LABEL[errorMessage] ?? "ระบบระงับรายการนี้ไว้ กรุณาตรวจสอบรายละเอียด";
}

// Overdue-and-blocked is the ONLY blocked reason that gets the
// post-now/reschedule/cancel three-action treatment (decision 7) -- every
// other blocked reason's remedy lives outside Agenda CMO (reconnect the
// account, go to billing, etc.).
export function isOverdueBlocked(status: ScheduledPostStatus, errorMessage: string | null): boolean {
  return status === "blocked" && errorMessage === "overdue_threshold_exceeded";
}

// Per-channel (publishing_jobs.status).
export const JOB_STATUS_PRESENTATION: Record<PublishingJobStatus, StatusPresentation> = {
  pending: { label: "รอโพสต์", icon: "🕒", className: "bg-owner-plane text-owner-ink-2" },
  retrying: { label: "กำลังโพสต์", icon: "📤", className: "bg-owner-warning-bg text-owner-warning" },
  posted: { label: "โพสต์แล้ว", icon: "✅", className: "bg-owner-good-bg text-owner-good" },
  failed: { label: "ล้มเหลว", icon: "❌", className: "bg-owner-critical-bg text-owner-critical" },
  needs_review: { label: "ต้องตรวจสอบก่อน", icon: "🔍", className: "bg-amber-100 text-amber-800" },
};

const PLATFORM_POST_URL: Record<"facebook", (externalPostId: string) => string> = {
  facebook: (externalPostId) => `https://www.facebook.com/${externalPostId}`,
};

// Round 5 disclosed limitation: Instagram's real permalink
// (instagram.com/p/{shortcode}/) is NOT derivable from the raw media/post
// id this app stores -- that requires a separate Graph API call this
// round never adds (scope discipline: don't fetch-and-fabricate a link
// this codebase has no live data for). Facebook's own post id DOES
// resolve to a working URL pattern already used nowhere else in this
// codebase but documented as valid by Meta's own URL scheme -- shown as a
// real link; Instagram shows the raw id as plain text only, never a fake
// link.
export function externalPostUrl(platform: "facebook" | "instagram", externalPostId: string | null): string | null {
  if (!externalPostId) {
    return null;
  }

  if (platform === "facebook") {
    return PLATFORM_POST_URL.facebook(externalPostId);
  }

  return null;
}

// The account's own destination (Page/profile), for needs_review's "เปิด
// ช่องทางปลายทางเพื่อตรวจสอบ" action -- distinct from externalPostUrl
// above (which links a SPECIFIC post, and needs_review by definition has
// no confirmed post id to link). Facebook's page_id resolves to a real
// Page URL directly. Instagram's own pageName is already the @handle
// (confirmed: every render site in this codebase already shows it as
// "Instagram: @{pageName}"), so instagram.com/{pageName}/ is a real,
// reliable profile URL too -- both platforms get a real link here, no
// guessing involved.
export function accountDestinationUrl(
  platform: "facebook" | "instagram",
  pageId: string,
  pageName: string,
): string {
  if (platform === "facebook") {
    return `https://www.facebook.com/${pageId}`;
  }

  return `https://www.instagram.com/${pageName}/`;
}
