import { db } from "@/lib/db";
import { createNotification, getScheduleNotificationContext } from "@/lib/notifications";
import type { NotificationEventData } from "@/lib/notification-events";

// Agenda CMO auto-publish worker, Round 7 corrective audit (2026-08-31):
// durability guarantee for finding #2 ("เหตุการณ์สำเร็จ แต่ Notification
// สูญหาย"). The fast path stays exactly as it was -- every hook site
// commits its state change + scheduled_post_events audit row in one
// transaction, THEN (after commit, through notifySafely()) creates the
// notification. That ordering is deliberate and unchanged: a
// notification failure must never roll back the real post/action
// (requirement, unconditional). What was missing is what happens if the
// PROCESS itself dies in the gap between "audit event committed" and
// "notification inserted" -- until this file, that notification was
// gone forever, with nothing to regenerate it.
//
// This file is that regeneration path. scheduled_post_events is already
// the durable, transactionally-committed record of what happened --
// this function reads it (never in-memory state, never a queue) and,
// for every event type that maps to one of the 12 required notification
// events, re-derives the EXACT SAME dedup_key the live hook would have
// used and calls createNotification() again. createNotification's own
// ON CONFLICT (tenant_id, dedup_key) DO NOTHING is what makes this safe
// to run as many times as needed, over any range, including a range
// that includes events already notified: nothing is ever duplicated,
// because the database's own unique constraint is the guarantee, not
// this function's own bookkeeping.
//
// NOT wired to a cron this round (per the explicit instruction) --
// callable directly (an Owner-triggered admin action, a future cron, or
// a test) and proven correct by scripts/tests/round7-notification-tests.mjs.

export type ReconciliationResult = {
  scanned: number;
  created: number;
  skippedNoMapping: number;
  skippedNoContext: number;
};

type ScheduledPostEventRow = {
  id: string;
  scheduled_post_id: string;
  tenant_id: string;
  event_type: string;
  detail: Record<string, unknown> | null;
};

async function countJobOutcomes(
  postGroupId: number,
): Promise<{ failedCount: number; totalCount: number } | null> {
  const result = await db.query<{ status: string }>(
    `SELECT status FROM publishing_jobs WHERE post_group_id = $1;`,
    [postGroupId],
  );

  if (result.rows.length === 0) {
    return null;
  }

  return {
    failedCount: result.rows.filter((row) => row.status === "failed").length,
    totalCount: result.rows.length,
  };
}

async function getPostGroupId(scheduledPostId: number): Promise<number | null> {
  const result = await db.query<{ post_group_id: string | null }>(
    `SELECT post_group_id FROM studio_scheduled_posts WHERE id = $1;`,
    [scheduledPostId],
  );

  const raw = result.rows[0]?.post_group_id;

  return raw === null || raw === undefined ? null : Number(raw);
}

// Re-derives {data, dedupKey} exactly as the live hook at each event's
// real trigger point does -- see that hook's own comment for the
// original. Returns null for any scheduled_post_events row that isn't
// one of the 12 required notification events (e.g. 'claimed',
// 'channel_attempted', 'blocked' with reason 'asset_missing' -- these
// never produce a notification, by design, not by omission).
async function mapEventToNotification(
  row: ScheduledPostEventRow,
): Promise<{ data: NotificationEventData; dedupKey: string } | null> {
  const scheduledPostId = Number(row.scheduled_post_id);
  const detail = row.detail ?? {};

  if (row.event_type === "blocked") {
    const reason = typeof detail.reason === "string" ? detail.reason : null;

    if (reason === "overdue_threshold_exceeded") {
      return { data: { type: "schedule_blocked_overdue", pageName: "" }, dedupKey: `schedule_blocked_overdue:${scheduledPostId}:${row.id}` };
    }
    if (reason === "tenant_inactive") {
      return { data: { type: "schedule_blocked_plan", pageName: "" }, dedupKey: `schedule_blocked_plan:${scheduledPostId}:${row.id}` };
    }
    if (reason === "connection_expired") {
      return { data: { type: "schedule_blocked_connection", pageName: "" }, dedupKey: `schedule_blocked_connection:${scheduledPostId}:${row.id}` };
    }

    return null;
  }

  if (row.event_type === "publishing_completed" || row.event_type === "publishing_partially_failed") {
    const aggregateStatus = typeof detail.aggregateStatus === "string" ? detail.aggregateStatus : null;
    const dedupKey = `schedule_finalize:${scheduledPostId}:${row.id}`;

    if (aggregateStatus === "published") {
      return { data: { type: "schedule_published", pageName: "" }, dedupKey };
    }
    if (aggregateStatus === "failed") {
      return { data: { type: "schedule_failed", pageName: "" }, dedupKey };
    }
    if (aggregateStatus === "needs_review") {
      return { data: { type: "schedule_needs_review", pageName: "" }, dedupKey };
    }
    if (aggregateStatus === "partially_failed") {
      const postGroupId = await getPostGroupId(scheduledPostId);
      const outcomes = postGroupId === null ? null : await countJobOutcomes(postGroupId);

      if (!outcomes) {
        return null;
      }

      return {
        data: {
          type: "schedule_partially_failed",
          pageName: "",
          failedCount: outcomes.failedCount,
          totalCount: outcomes.totalCount,
        },
        dedupKey,
      };
    }

    return null;
  }

  if (row.event_type === "cancelled") {
    const reason = typeof detail.reason === "string" ? detail.reason : null;
    return { data: { type: "schedule_cancelled", pageName: "", reason }, dedupKey: `schedule_cancelled:${scheduledPostId}:${row.id}` };
  }

  if (row.event_type === "manual_action") {
    const action = typeof detail.action === "string" ? detail.action : null;

    if (action === "reschedule_blocked") {
      return { data: { type: "schedule_rescheduled", pageName: "" }, dedupKey: `schedule_rescheduled:${scheduledPostId}:${row.id}` };
    }
    if (action === "confirmed_posted") {
      return { data: { type: "schedule_confirmed_posted", pageName: "" }, dedupKey: `schedule_confirmed_posted:${scheduledPostId}:${row.id}` };
    }
    if (action === "confirmed_not_posted") {
      return { data: { type: "schedule_confirmed_not_posted", pageName: "" }, dedupKey: `schedule_confirmed_not_posted:${scheduledPostId}:${row.id}` };
    }

    return null;
  }

  if (row.event_type === "retried_manual") {
    const outcome = typeof detail.nextStatus === "string" ? detail.nextStatus : "unknown";
    return {
      data: { type: "schedule_retried_manually", pageName: "", outcome },
      dedupKey: `schedule_retried_manually:${scheduledPostId}:${row.id}`,
    };
  }

  return null;
}

function withPageName(data: NotificationEventData, pageName: string): NotificationEventData {
  return { ...data, pageName } as NotificationEventData;
}

// tenantId is optional -- omit to reconcile across all tenants (an
// Owner-triggered "resync my notifications" action would always pass its
// own tenantId; a future cron sweep would omit it). sinceEventId lets a
// caller resume from where a previous pass left off instead of rescanning
// from the beginning every time.
export async function reconcileMissingNotifications(params: {
  tenantId?: number;
  sinceEventId?: number;
  limit?: number;
}): Promise<ReconciliationResult> {
  const limit = Math.min(Math.max(1, params.limit ?? 500), 2000);

  const conditions: string[] = ["event_type IN ('blocked', 'publishing_completed', 'publishing_partially_failed', 'cancelled', 'manual_action', 'retried_manual')"];
  const values: unknown[] = [];

  if (params.tenantId !== undefined) {
    values.push(params.tenantId);
    conditions.push(`tenant_id = $${values.length}`);
  }

  if (params.sinceEventId !== undefined) {
    values.push(params.sinceEventId);
    conditions.push(`id > $${values.length}`);
  }

  values.push(limit);

  const result = await db.query<ScheduledPostEventRow>(
    `
      SELECT id, scheduled_post_id, tenant_id, event_type, detail
      FROM scheduled_post_events
      WHERE ${conditions.join(" AND ")}
      ORDER BY id ASC
      LIMIT $${values.length};
    `,
    values,
  );

  let created = 0;
  let skippedNoMapping = 0;
  let skippedNoContext = 0;

  for (const row of result.rows) {
    const mapped = await mapEventToNotification(row);

    if (!mapped) {
      skippedNoMapping += 1;
      continue;
    }

    const tenantId = Number(row.tenant_id);
    const scheduledPostId = Number(row.scheduled_post_id);

    const context = await getScheduleNotificationContext(tenantId, scheduledPostId);

    if (!context) {
      skippedNoContext += 1;
      continue;
    }

    const before = await db.query<{ id: string }>(
      `SELECT id FROM notifications WHERE tenant_id = $1 AND dedup_key = $2;`,
      [tenantId, mapped.dedupKey],
    );

    if (before.rows.length > 0) {
      continue;
    }

    await createNotification(db, {
      tenantId,
      data: withPageName(mapped.data, context.pageName),
      targetUrl: `/app/agenda-cmo/${scheduledPostId}`,
      scheduledPostId,
      socialAccountId: context.socialAccountId,
      dedupKey: mapped.dedupKey,
    });

    created += 1;
  }

  return {
    scanned: result.rows.length,
    created,
    skippedNoMapping,
    skippedNoContext,
  };
}
