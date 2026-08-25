// Agenda CMO auto-publish worker, Round 7 (2026-08-30): notification
// event-type -> display-text mapping, deliberately kept separate from
// notifications.ts's write/read API -- this file is the ONLY place that
// knows what a given system event should look like on screen. A future
// localization pass replaces this module's return values, never the
// event_type strings themselves (which are what's actually stored and
// deduplicated on).
//
// Reverted to Thai (2026-08-26): was English-only per that round's
// explicit instruction ("UI ใช้ข้อความภาษาอังกฤษได้ตามสถานะ Facebook App
// Review") while Facebook App Review was pending -- Owner confirmed
// review has now passed, so this goes back to matching the rest of the
// codebase's Thai convention.

export type NotificationSeverity = "info" | "success" | "warning" | "critical";

export type NotificationEventType =
  | "schedule_published"
  | "schedule_partially_failed"
  | "schedule_failed"
  | "schedule_needs_review"
  | "schedule_blocked_overdue"
  | "schedule_blocked_plan"
  | "schedule_blocked_connection"
  | "schedule_cancelled"
  | "schedule_confirmed_posted"
  | "schedule_confirmed_not_posted"
  | "schedule_retried_manually"
  | "schedule_rescheduled";

export type NotificationContent = {
  severity: NotificationSeverity;
  title: string;
  message: string;
};

// Data each event type needs to render its own message -- pageName is
// never a secret (it's the Owner's own connected Page/account name,
// already shown throughout the rest of this app); channelCount/platform
// are opaque identifiers, not content. Never includes caption, a token,
// or a signed URL -- this is enforced structurally by the type itself
// simply never having a field for any of those.
export type NotificationEventData =
  | { type: "schedule_published"; pageName: string }
  | { type: "schedule_partially_failed"; pageName: string; failedCount: number; totalCount: number }
  | { type: "schedule_failed"; pageName: string }
  | { type: "schedule_needs_review"; pageName: string }
  | { type: "schedule_blocked_overdue"; pageName: string }
  | { type: "schedule_blocked_plan"; pageName: string }
  | { type: "schedule_blocked_connection"; pageName: string }
  | { type: "schedule_cancelled"; pageName: string; reason: string | null }
  | { type: "schedule_confirmed_posted"; pageName: string }
  | { type: "schedule_confirmed_not_posted"; pageName: string }
  | { type: "schedule_retried_manually"; pageName: string; outcome: string }
  | { type: "schedule_rescheduled"; pageName: string };

export function buildNotificationContent(data: NotificationEventData): NotificationContent {
  switch (data.type) {
    case "schedule_published":
      return {
        severity: "success",
        title: "โพสต์สำเร็จแล้ว",
        message: `โพสต์ที่ตั้งเวลาไว้ไปยัง ${data.pageName} เผยแพร่สำเร็จแล้ว`,
      };
    case "schedule_partially_failed":
      return {
        severity: "warning",
        title: "โพสต์สำเร็จบางส่วน",
        message: `เผยแพร่สำเร็จ ${data.totalCount - data.failedCount} จาก ${data.totalCount} ช่องทางสำหรับ ${data.pageName} ส่วนที่เหลือ ${data.failedCount} ช่องทางไม่สำเร็จ กรุณาตรวจสอบรายละเอียด`,
      };
    case "schedule_failed":
      return {
        severity: "critical",
        title: "โพสต์ไม่สำเร็จ",
        message: `โพสต์ที่ตั้งเวลาไว้ไปยัง ${data.pageName} ไม่สำเร็จหลังจากลองใหม่อัตโนมัติครบทุกครั้งแล้ว กรุณาตรวจสอบรายละเอียดและลองโพสต์ใหม่ด้วยตนเองหากต้องการ`,
      };
    case "schedule_needs_review":
      return {
        severity: "warning",
        title: "ต้องตรวจสอบ",
        message: `ไม่สามารถยืนยันผลการโพสต์ไปยัง ${data.pageName} ได้ กรุณาตรวจสอบบนแพลตฟอร์มโดยตรงก่อนดำเนินการใดๆ`,
      };
    case "schedule_blocked_overdue":
      return {
        severity: "warning",
        title: "โพสต์เลยกำหนดเวลา",
        message: `โพสต์ที่ตั้งเวลาไว้ไปยัง ${data.pageName} เลยกำหนดเวลามากกว่า 15 นาทีและถูกระงับไว้ กรุณาเลือกโพสต์ทันที ตั้งเวลาใหม่ หรือยกเลิก`,
      };
    case "schedule_blocked_plan":
      return {
        severity: "critical",
        title: "ถูกระงับ — ปัญหาบัญชี",
        message: `โพสต์ที่ตั้งเวลาไว้ไปยัง ${data.pageName} ถูกระงับเนื่องจากปัญหาบัญชี/แพ็กเกจ กรุณาตรวจสอบสถานะบัญชีของคุณ`,
      };
    case "schedule_blocked_connection":
      return {
        severity: "critical",
        title: "ถูกระงับ — ปัญหาการเชื่อมต่อ",
        message: `โพสต์ที่ตั้งเวลาไว้ไปยัง ${data.pageName} ถูกระงับเนื่องจากการเชื่อมต่อหมดอายุหรือใช้งานไม่ได้ กรุณาเชื่อมต่อบัญชีใหม่`,
      };
    case "schedule_cancelled":
      return {
        severity: "info",
        title: "ยกเลิกโพสต์แล้ว",
        message: `โพสต์ที่ตั้งเวลาไว้ไปยัง ${data.pageName} ถูกยกเลิกแล้ว${data.reason ? `: ${data.reason}` : ""}`,
      };
    case "schedule_confirmed_posted":
      return {
        severity: "info",
        title: "ยืนยันแล้วว่าโพสต์สำเร็จ (โดยคุณ)",
        message: `คุณยืนยันแล้วว่าโพสต์ไปยัง ${data.pageName} เผยแพร่อยู่บนแพลตฟอร์มจริง`,
      };
    case "schedule_confirmed_not_posted":
      return {
        severity: "info",
        title: "ยืนยันแล้วว่าโพสต์ไม่สำเร็จ (โดยคุณ)",
        message: `คุณยืนยันแล้วว่าโพสต์ไปยัง ${data.pageName} ไม่ได้อยู่บนแพลตฟอร์ม ตอนนี้สามารถลองโพสต์ใหม่ได้แล้ว`,
      };
    case "schedule_retried_manually":
      return {
        severity: "info",
        title: "ลองโพสต์ใหม่ด้วยตนเอง",
        message: `คุณลองโพสต์ไปยัง ${data.pageName} ใหม่ด้วยตนเอง (ผลลัพธ์: ${data.outcome})`,
      };
    case "schedule_rescheduled":
      return {
        severity: "info",
        title: "ตั้งเวลาโพสต์ใหม่แล้ว",
        message: `คุณตั้งเวลาโพสต์ไปยัง ${data.pageName} ใหม่แล้ว โพสต์นี้จะต้องเผยแพร่สำเร็จตามเวลาใหม่ที่กำหนด`,
      };
  }
}
