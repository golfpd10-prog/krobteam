import { db } from "@/lib/db";
import {
  buildNotificationContent,
  type NotificationEventData,
  type NotificationSeverity,
} from "@/lib/notification-events";

// Agenda CMO auto-publish worker, Round 7 (2026-08-30): notifications
// write/read API. Server-only (imports db.ts/pg) -- never import this
// from a "use client" component, same convention as every other *.ts
// lib file in this codebase; the UI reaches this exclusively through
// /api/app/notifications/* routes.

type DbOrClient = Pick<typeof db, "query">;

export type ScheduleNotificationContext = {
  socialAccountId: number;
  pageName: string;
};

// Shared by every hook site across agenda-cmo-worker.ts,
// agenda-cmo-schedule-runner.ts, agenda-cmo-publish-execution.ts, and
// agenda-cmo-manual-recovery.ts that needs a display name for the
// notification message -- one query, reused, instead of each call site
// writing its own copy of this join. Returns null if the schedule or its
// account no longer exists (e.g. raced with a hard delete) -- callers
// treat that as "skip the notification" rather than throwing, since a
// notification is never allowed to fail an otherwise-successful pipeline
// step (see each hook site's own comment).
export async function getScheduleNotificationContext(
  tenantId: number,
  scheduledPostId: number,
): Promise<ScheduleNotificationContext | null> {
  const result = await db.query<{ social_account_id: string; page_name: string }>(
    `
      SELECT sp.social_account_id, sa.page_name
      FROM studio_scheduled_posts sp
      JOIN social_accounts sa ON sa.id = sp.social_account_id
      WHERE sp.id = $1 AND sp.tenant_id = $2;
    `,
    [scheduledPostId, tenantId],
  );

  const row = result.rows[0];

  if (!row) {
    return null;
  }

  return { socialAccountId: Number(row.social_account_id), pageName: row.page_name };
}

// Idempotency design: dedup_key is (tenant_id, dedup_key) UNIQUE at the
// database level, and every INSERT here uses ON CONFLICT DO NOTHING --
// this is what makes createNotification safe to call from a crash-retry
// path (agenda-cmo-schedule-runner.ts's resume sweeps re-invoking
// executeClaimedSchedule) AND from a genuinely concurrent worker, with
// the SAME mechanism covering both: Postgres's own unique-constraint
// enforcement, not an application-level check-then-insert that could
// itself race. Callers derive dedup_key from the specific audit-event
// row (scheduled_post_events.id or social_account_events.id) that
// triggered this notification wherever one exists -- see each call
// site's own comment for its exact key shape.
export async function createNotification(
  executor: DbOrClient,
  params: {
    tenantId: number;
    data: NotificationEventData;
    targetUrl: string | null;
    scheduledPostId: number | null;
    socialAccountId: number | null;
    dedupKey: string;
    metadata?: Record<string, unknown>;
  },
): Promise<void> {
  const content = buildNotificationContent(params.data);

  await executor.query(
    `
      INSERT INTO notifications (
        tenant_id, event_type, severity, title, message, target_url,
        scheduled_post_id, social_account_id, metadata, dedup_key
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10)
      ON CONFLICT (tenant_id, dedup_key) DO NOTHING;
    `,
    [
      params.tenantId,
      params.data.type,
      content.severity,
      content.title,
      content.message,
      params.targetUrl,
      params.scheduledPostId,
      params.socialAccountId,
      JSON.stringify(params.metadata ?? {}),
      params.dedupKey,
    ],
  );
}

export type NotificationSummary = {
  id: number;
  eventType: string;
  severity: NotificationSeverity;
  title: string;
  message: string;
  targetUrl: string | null;
  scheduledPostId: number | null;
  createdAt: string;
  readAt: string | null;
};

type NotificationRow = {
  id: string;
  event_type: string;
  severity: NotificationSeverity;
  title: string;
  message: string;
  target_url: string | null;
  scheduled_post_id: string | null;
  created_at: string;
  read_at: string | null;
};

function mapNotification(row: NotificationRow): NotificationSummary {
  return {
    id: Number(row.id),
    eventType: row.event_type,
    severity: row.severity,
    title: row.title,
    message: row.message,
    targetUrl: row.target_url,
    scheduledPostId: row.scheduled_post_id === null ? null : Number(row.scheduled_post_id),
    createdAt: row.created_at,
    readAt: row.read_at,
  };
}

const LIST_NOTIFICATIONS_LIMIT_MAX = 50;

// Corrective audit, Round 7 (2026-08-31): read state is per-(notification,
// user) now, via a LEFT JOIN against notification_reads scoped to the
// CALLING user only -- notifications is still one tenant-wide broadcast
// table (unchanged), but whether THIS session's user has personally read
// a given row is looked up independently per user_id. userId must always
// come from the server-derived session (see each API route's own
// resolveAuthorizedTenantId call), never from a client-supplied value.
export async function listNotifications(
  tenantId: number,
  userId: number,
  limit = 20,
): Promise<NotificationSummary[]> {
  const clampedLimit = Math.min(Math.max(1, limit), LIST_NOTIFICATIONS_LIMIT_MAX);

  const result = await db.query<NotificationRow>(
    `
      SELECT n.id, n.event_type, n.severity, n.title, n.message, n.target_url,
             n.scheduled_post_id, n.created_at, nr.read_at
      FROM notifications n
      LEFT JOIN notification_reads nr ON nr.notification_id = n.id AND nr.user_id = $2
      WHERE n.tenant_id = $1
      ORDER BY n.created_at DESC
      LIMIT $3;
    `,
    [tenantId, userId, clampedLimit],
  );

  return result.rows.map(mapNotification);
}

export async function countUnreadNotifications(tenantId: number, userId: number): Promise<number> {
  const result = await db.query<{ count: string }>(
    `
      SELECT COUNT(*)::text AS count
      FROM notifications n
      WHERE n.tenant_id = $1
        AND NOT EXISTS (
          SELECT 1 FROM notification_reads nr
          WHERE nr.notification_id = n.id AND nr.user_id = $2
        );
    `,
    [tenantId, userId],
  );

  return Number(result.rows[0]?.count ?? 0);
}

export type MarkReadOutcome = "marked" | "already_read" | "not_found";

// Tenant-scoped existence check + per-user read receipt insert -- a
// notification id from another tenant is indistinguishable from one that
// doesn't exist at all (not_found in both cases), never a 403 that would
// confirm the id belongs to someone else. Idempotent AND
// concurrency-safe: the INSERT's own ON CONFLICT (notification_id,
// user_id) DO NOTHING is a single atomic statement, not a
// check-then-write race -- two concurrent mark-read calls for the same
// (notification, user) always converge on exactly one read_at.
export async function markNotificationRead(
  tenantId: number,
  userId: number,
  notificationId: number,
): Promise<MarkReadOutcome> {
  const existing = await db.query<{ id: string }>(
    `SELECT id FROM notifications WHERE tenant_id = $1 AND id = $2;`,
    [tenantId, notificationId],
  );

  if (existing.rows.length === 0) {
    return "not_found";
  }

  const inserted = await db.query(
    `INSERT INTO notification_reads (notification_id, user_id) VALUES ($1, $2) ON CONFLICT (notification_id, user_id) DO NOTHING;`,
    [notificationId, userId],
  );

  return (inserted.rowCount ?? 0) > 0 ? "marked" : "already_read";
}

// Single atomic statement (no read-then-write) -- every currently-unread
// notification for this tenant gets a read_at for THIS user only, in one
// INSERT ... SELECT ... ON CONFLICT DO NOTHING. Idempotent under a
// double-click and safe under concurrency for the same reason
// markNotificationRead is: the conflict target does the deduplication,
// not application logic.
export async function markAllNotificationsRead(tenantId: number, userId: number): Promise<number> {
  const result = await db.query(
    `
      INSERT INTO notification_reads (notification_id, user_id)
      SELECT n.id, $2
      FROM notifications n
      WHERE n.tenant_id = $1
        AND NOT EXISTS (
          SELECT 1 FROM notification_reads nr
          WHERE nr.notification_id = n.id AND nr.user_id = $2
        )
      ON CONFLICT (notification_id, user_id) DO NOTHING;
    `,
    [tenantId, userId],
  );

  return result.rowCount ?? 0;
}
