// Agenda CMO auto-publish worker, Round 7 (2026-08-30): notification
// event-type -> display-text mapping, deliberately kept separate from
// notifications.ts's write/read API -- this file is the ONLY place that
// knows what a given system event should look like on screen. A future
// localization pass replaces this module's return values, never the
// event_type strings themselves (which are what's actually stored and
// deduplicated on).
//
// English throughout, per explicit instruction this round ("UI ใช้
// ข้อความภาษาอังกฤษได้ตามสถานะ Facebook App Review") -- everywhere else in
// this codebase is Thai; this is a deliberate, disclosed exception for
// this one feature's content, not a drift in convention.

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
        title: "Post published",
        message: `Your scheduled post to ${data.pageName} was published successfully.`,
      };
    case "schedule_partially_failed":
      return {
        severity: "warning",
        title: "Post partially published",
        message: `${data.totalCount - data.failedCount} of ${data.totalCount} channel(s) for ${data.pageName} published; ${data.failedCount} did not. Review the details.`,
      };
    case "schedule_failed":
      return {
        severity: "critical",
        title: "Post failed",
        message: `Your scheduled post to ${data.pageName} failed after all automatic retry attempts. Review the details and retry manually if needed.`,
      };
    case "schedule_needs_review":
      return {
        severity: "warning",
        title: "Needs review",
        message: `The result for your post to ${data.pageName} could not be confirmed. Please check the platform directly before taking action.`,
      };
    case "schedule_blocked_overdue":
      return {
        severity: "warning",
        title: "Post overdue",
        message: `Your scheduled post to ${data.pageName} is more than 15 minutes overdue and was blocked. Choose post now, reschedule, or cancel.`,
      };
    case "schedule_blocked_plan":
      return {
        severity: "critical",
        title: "Blocked -- account issue",
        message: `Your scheduled post to ${data.pageName} was blocked because of an account/plan issue. Please check your account status.`,
      };
    case "schedule_blocked_connection":
      return {
        severity: "critical",
        title: "Blocked -- connection issue",
        message: `Your scheduled post to ${data.pageName} was blocked because the connection is expired or unusable. Please reconnect the account.`,
      };
    case "schedule_cancelled":
      return {
        severity: "info",
        title: "Post cancelled",
        message: `Your scheduled post to ${data.pageName} was cancelled${data.reason ? `: ${data.reason}` : "."}`,
      };
    case "schedule_confirmed_posted":
      return {
        severity: "info",
        title: "Confirmed posted (by you)",
        message: `You confirmed the post to ${data.pageName} is live on the platform.`,
      };
    case "schedule_confirmed_not_posted":
      return {
        severity: "info",
        title: "Confirmed not posted (by you)",
        message: `You confirmed the post to ${data.pageName} is not on the platform. It's now eligible to retry.`,
      };
    case "schedule_retried_manually":
      return {
        severity: "info",
        title: "Manual retry attempted",
        message: `You retried the post to ${data.pageName} manually (result: ${data.outcome}).`,
      };
    case "schedule_rescheduled":
      return {
        severity: "info",
        title: "Post rescheduled",
        message: `You rescheduled your post to ${data.pageName}. It will need to publish successfully at the new time.`,
      };
  }
}
