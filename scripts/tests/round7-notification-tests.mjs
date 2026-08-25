// Agenda CMO auto-publish worker, Round 7 (2026-08-30, corrective audit
// 2026-08-31): Notification System test suite. Mirrors the real
// SQL/logic in notifications.ts, notification-outbox.ts,
// notification-reconciliation.ts, morning-brief.ts, and the
// finalizeScheduleAggregate dedup fix in agenda-cmo-publish-execution.ts
// -- same standalone-mirror-in-plain-JS approach as every prior round
// this session (no TS test runner exists in this repo).
//
// Network-call guard: nothing in this round calls a Provider, LINE, or
// n8n endpoint at all -- every hook site wraps its notification/outbox
// write in a "swallow, never throw" helper and none of this suite's own
// mirrors touch the network either.
import http from "node:http";
import https from "node:https";
import pg from "pg";

for (const mod of [http, https]) {
  mod.request = () => {
    throw new Error("Network call attempted during test run");
  };
}

const { Pool } = pg;
const pool = new Pool({
  host: process.env.DB_HOST || "127.0.0.1",
  port: Number(process.env.DB_PORT || 5432),
  user: process.env.DB_USER || "n8n",
  password: process.env.DB_PASSWORD || "",
  database: process.env.DB_NAME || "n8n_round7audit_test",
});

let pass = 0;
let fail = 0;
function assert(name, cond) {
  if (cond) {
    pass++;
    console.log(`PASS: ${name}`);
  } else {
    fail++;
    console.log(`FAIL: ${name}`);
  }
}

// ---- Mirror of notification-events.ts (current) -----------------------

function buildNotificationContent(data) {
  switch (data.type) {
    case "schedule_published":
      return { severity: "success", title: "โพสต์สำเร็จแล้ว", message: `โพสต์ที่ตั้งเวลาไว้ไปยัง ${data.pageName} เผยแพร่สำเร็จแล้ว` };
    case "schedule_partially_failed":
      return { severity: "warning", title: "โพสต์สำเร็จบางส่วน", message: `เผยแพร่สำเร็จ ${data.totalCount - data.failedCount} จาก ${data.totalCount} ช่องทางสำหรับ ${data.pageName} ส่วนที่เหลือ ${data.failedCount} ช่องทางไม่สำเร็จ กรุณาตรวจสอบรายละเอียด` };
    case "schedule_failed":
      return { severity: "critical", title: "โพสต์ไม่สำเร็จ", message: `โพสต์ที่ตั้งเวลาไว้ไปยัง ${data.pageName} ไม่สำเร็จหลังจากลองใหม่อัตโนมัติครบทุกครั้งแล้ว กรุณาตรวจสอบรายละเอียดและลองโพสต์ใหม่ด้วยตนเองหากต้องการ` };
    case "schedule_needs_review":
      return { severity: "warning", title: "ต้องตรวจสอบ", message: `ไม่สามารถยืนยันผลการโพสต์ไปยัง ${data.pageName} ได้ กรุณาตรวจสอบบนแพลตฟอร์มโดยตรงก่อนดำเนินการใดๆ` };
    case "schedule_blocked_overdue":
      return { severity: "warning", title: "โพสต์เลยกำหนดเวลา", message: `โพสต์ที่ตั้งเวลาไว้ไปยัง ${data.pageName} เลยกำหนดเวลามากกว่า 15 นาทีและถูกระงับไว้ กรุณาเลือกโพสต์ทันที ตั้งเวลาใหม่ หรือยกเลิก` };
    case "schedule_blocked_plan":
      return { severity: "critical", title: "ถูกระงับ — ปัญหาบัญชี", message: `โพสต์ที่ตั้งเวลาไว้ไปยัง ${data.pageName} ถูกระงับเนื่องจากปัญหาบัญชี/แพ็กเกจ กรุณาตรวจสอบสถานะบัญชีของคุณ` };
    case "schedule_blocked_connection":
      return { severity: "critical", title: "ถูกระงับ — ปัญหาการเชื่อมต่อ", message: `โพสต์ที่ตั้งเวลาไว้ไปยัง ${data.pageName} ถูกระงับเนื่องจากการเชื่อมต่อหมดอายุหรือใช้งานไม่ได้ กรุณาเชื่อมต่อบัญชีใหม่` };
    case "schedule_cancelled":
      return { severity: "info", title: "ยกเลิกโพสต์แล้ว", message: `โพสต์ที่ตั้งเวลาไว้ไปยัง ${data.pageName} ถูกยกเลิกแล้ว${data.reason ? `: ${data.reason}` : ""}` };
    case "schedule_confirmed_posted":
      return { severity: "info", title: "ยืนยันแล้วว่าโพสต์สำเร็จ (โดยคุณ)", message: `คุณยืนยันแล้วว่าโพสต์ไปยัง ${data.pageName} เผยแพร่อยู่บนแพลตฟอร์มจริง` };
    case "schedule_confirmed_not_posted":
      return { severity: "info", title: "ยืนยันแล้วว่าโพสต์ไม่สำเร็จ (โดยคุณ)", message: `คุณยืนยันแล้วว่าโพสต์ไปยัง ${data.pageName} ไม่ได้อยู่บนแพลตฟอร์ม ตอนนี้สามารถลองโพสต์ใหม่ได้แล้ว` };
    case "schedule_retried_manually":
      return { severity: "info", title: "ลองโพสต์ใหม่ด้วยตนเอง", message: `คุณลองโพสต์ไปยัง ${data.pageName} ใหม่ด้วยตนเอง (ผลลัพธ์: ${data.outcome})` };
    case "schedule_rescheduled":
      return { severity: "info", title: "ตั้งเวลาโพสต์ใหม่แล้ว", message: `คุณตั้งเวลาโพสต์ไปยัง ${data.pageName} ใหม่แล้ว โพสต์นี้จะต้องเผยแพร่สำเร็จตามเวลาใหม่ที่กำหนด` };
    default:
      throw new Error(`unknown event type: ${data.type}`);
  }
}

// ---- Mirror of notifications.ts (current, per-user read state) --------

async function createNotification(executor, params) {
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

async function listNotifications(tenantId, userId, limit = 20) {
  const clamped = Math.min(Math.max(1, limit), 50);
  const result = await pool.query(
    `
      SELECT n.id, n.event_type, n.severity, n.title, n.message, n.target_url,
             n.scheduled_post_id, n.created_at, nr.read_at
      FROM notifications n
      LEFT JOIN notification_reads nr ON nr.notification_id = n.id AND nr.user_id = $2
      WHERE n.tenant_id = $1
      ORDER BY n.created_at DESC
      LIMIT $3;
    `,
    [tenantId, userId, clamped],
  );
  return result.rows;
}

async function countUnreadNotifications(tenantId, userId) {
  const result = await pool.query(
    `
      SELECT COUNT(*)::text AS count
      FROM notifications n
      WHERE n.tenant_id = $1
        AND NOT EXISTS (SELECT 1 FROM notification_reads nr WHERE nr.notification_id = n.id AND nr.user_id = $2);
    `,
    [tenantId, userId],
  );
  return Number(result.rows[0]?.count ?? 0);
}

async function markNotificationRead(tenantId, userId, notificationId) {
  const existing = await pool.query(`SELECT id FROM notifications WHERE tenant_id = $1 AND id = $2;`, [tenantId, notificationId]);
  if (existing.rows.length === 0) return "not_found";

  const inserted = await pool.query(
    `INSERT INTO notification_reads (notification_id, user_id) VALUES ($1, $2) ON CONFLICT (notification_id, user_id) DO NOTHING;`,
    [notificationId, userId],
  );
  return (inserted.rowCount ?? 0) > 0 ? "marked" : "already_read";
}

async function markAllNotificationsRead(tenantId, userId) {
  const result = await pool.query(
    `
      INSERT INTO notification_reads (notification_id, user_id)
      SELECT n.id, $2
      FROM notifications n
      WHERE n.tenant_id = $1
        AND NOT EXISTS (SELECT 1 FROM notification_reads nr WHERE nr.notification_id = n.id AND nr.user_id = $2)
      ON CONFLICT (notification_id, user_id) DO NOTHING;
    `,
    [tenantId, userId],
  );
  return result.rowCount ?? 0;
}

async function getScheduleNotificationContext(tenantId, scheduledPostId) {
  const result = await pool.query(
    `
      SELECT sp.social_account_id, sa.page_name
      FROM studio_scheduled_posts sp
      JOIN social_accounts sa ON sa.id = sp.social_account_id
      WHERE sp.id = $1 AND sp.tenant_id = $2;
    `,
    [scheduledPostId, tenantId],
  );
  const row = result.rows[0];
  if (!row) return null;
  return { socialAccountId: Number(row.social_account_id), pageName: row.page_name };
}

// ---- Mirror of the finalizeScheduleAggregate dedup fix -----------------
// (agenda-cmo-publish-execution.ts, corrective audit 2026-08-31)

async function logScheduledPostEvent(scheduledPostId, tenantId, eventType, detail) {
  const result = await pool.query(
    `INSERT INTO scheduled_post_events (scheduled_post_id, tenant_id, event_type, detail) VALUES ($1, $2, $3, $4::jsonb) RETURNING id;`,
    [scheduledPostId, tenantId, eventType, JSON.stringify(detail)],
  );
  return Number(result.rows[0].id);
}

// Mirrors finalizeScheduleAggregate's fixed WHERE clause exactly --
// "AND status IS DISTINCT FROM $1" is the root-cause fix under test.
async function finalizeScheduleAggregateFixed(scheduledPostId, tenantId, aggregate, jobCount) {
  const updated = await pool.query(
    `
      UPDATE studio_scheduled_posts
      SET status = $1, completed_at = NOW()
      WHERE id = $2 AND status IN ('publishing', 'needs_review') AND status IS DISTINCT FROM $1;
    `,
    [aggregate, scheduledPostId],
  );

  if ((updated.rowCount ?? 0) > 0) {
    const eventId = await logScheduledPostEvent(scheduledPostId, tenantId, aggregate === "partially_failed" ? "publishing_partially_failed" : "publishing_completed", { aggregateStatus: aggregate, jobCount });
    const dedupKey = `schedule_finalize:${scheduledPostId}:${eventId}`;

    const context = await getScheduleNotificationContext(tenantId, scheduledPostId);
    if (context) {
      const typeMap = { published: "schedule_published", failed: "schedule_failed", needs_review: "schedule_needs_review" };
      if (typeMap[aggregate]) {
        await createNotification(pool, {
          tenantId,
          data: { type: typeMap[aggregate], pageName: context.pageName },
          targetUrl: `/app/agenda-cmo/${scheduledPostId}`,
          scheduledPostId,
          socialAccountId: context.socialAccountId,
          dedupKey,
        });
      }
    }
    return { fired: true, dedupKey };
  }

  return { fired: false, dedupKey: null };
}

// ---- Mirror of notification-reconciliation.ts (current) ---------------

async function countJobOutcomes(postGroupId) {
  const result = await pool.query(`SELECT status FROM publishing_jobs WHERE post_group_id = $1;`, [postGroupId]);
  if (result.rows.length === 0) return null;
  return { failedCount: result.rows.filter((r) => r.status === "failed").length, totalCount: result.rows.length };
}

async function getPostGroupId(scheduledPostId) {
  const result = await pool.query(`SELECT post_group_id FROM studio_scheduled_posts WHERE id = $1;`, [scheduledPostId]);
  const raw = result.rows[0]?.post_group_id;
  return raw === null || raw === undefined ? null : Number(raw);
}

async function mapEventToNotification(row) {
  const scheduledPostId = Number(row.scheduled_post_id);
  const detail = row.detail ?? {};

  if (row.event_type === "blocked") {
    const reason = typeof detail.reason === "string" ? detail.reason : null;
    if (reason === "overdue_threshold_exceeded") return { data: { type: "schedule_blocked_overdue", pageName: "" }, dedupKey: `schedule_blocked_overdue:${scheduledPostId}:${row.id}` };
    if (reason === "tenant_inactive") return { data: { type: "schedule_blocked_plan", pageName: "" }, dedupKey: `schedule_blocked_plan:${scheduledPostId}:${row.id}` };
    if (reason === "connection_expired") return { data: { type: "schedule_blocked_connection", pageName: "" }, dedupKey: `schedule_blocked_connection:${scheduledPostId}:${row.id}` };
    return null;
  }

  if (row.event_type === "publishing_completed" || row.event_type === "publishing_partially_failed") {
    const aggregateStatus = typeof detail.aggregateStatus === "string" ? detail.aggregateStatus : null;
    const dedupKey = `schedule_finalize:${scheduledPostId}:${row.id}`;
    if (aggregateStatus === "published") return { data: { type: "schedule_published", pageName: "" }, dedupKey };
    if (aggregateStatus === "failed") return { data: { type: "schedule_failed", pageName: "" }, dedupKey };
    if (aggregateStatus === "needs_review") return { data: { type: "schedule_needs_review", pageName: "" }, dedupKey };
    if (aggregateStatus === "partially_failed") {
      const postGroupId = await getPostGroupId(scheduledPostId);
      const outcomes = postGroupId === null ? null : await countJobOutcomes(postGroupId);
      if (!outcomes) return null;
      return { data: { type: "schedule_partially_failed", pageName: "", failedCount: outcomes.failedCount, totalCount: outcomes.totalCount }, dedupKey };
    }
    return null;
  }

  if (row.event_type === "cancelled") {
    const reason = typeof detail.reason === "string" ? detail.reason : null;
    return { data: { type: "schedule_cancelled", pageName: "", reason }, dedupKey: `schedule_cancelled:${scheduledPostId}:${row.id}` };
  }

  if (row.event_type === "manual_action") {
    const action = typeof detail.action === "string" ? detail.action : null;
    if (action === "reschedule_blocked") return { data: { type: "schedule_rescheduled", pageName: "" }, dedupKey: `schedule_rescheduled:${scheduledPostId}:${row.id}` };
    if (action === "confirmed_posted") return { data: { type: "schedule_confirmed_posted", pageName: "" }, dedupKey: `schedule_confirmed_posted:${scheduledPostId}:${row.id}` };
    if (action === "confirmed_not_posted") return { data: { type: "schedule_confirmed_not_posted", pageName: "" }, dedupKey: `schedule_confirmed_not_posted:${scheduledPostId}:${row.id}` };
    return null;
  }

  if (row.event_type === "retried_manual") {
    const outcome = typeof detail.nextStatus === "string" ? detail.nextStatus : "unknown";
    return { data: { type: "schedule_retried_manually", pageName: "", outcome }, dedupKey: `schedule_retried_manually:${scheduledPostId}:${row.id}` };
  }

  return null;
}

function withPageName(data, pageName) {
  return { ...data, pageName };
}

async function reconcileMissingNotifications(params) {
  const limit = Math.min(Math.max(1, params.limit ?? 500), 2000);
  const conditions = ["event_type IN ('blocked', 'publishing_completed', 'publishing_partially_failed', 'cancelled', 'manual_action', 'retried_manual')"];
  const values = [];

  if (params.tenantId !== undefined) {
    values.push(params.tenantId);
    conditions.push(`tenant_id = $${values.length}`);
  }
  if (params.sinceEventId !== undefined) {
    values.push(params.sinceEventId);
    conditions.push(`id > $${values.length}`);
  }
  values.push(limit);

  const result = await pool.query(
    `SELECT id, scheduled_post_id, tenant_id, event_type, detail FROM scheduled_post_events WHERE ${conditions.join(" AND ")} ORDER BY id ASC LIMIT $${values.length};`,
    values,
  );

  let created = 0, skippedNoMapping = 0, skippedNoContext = 0;

  for (const row of result.rows) {
    const mapped = await mapEventToNotification(row);
    if (!mapped) { skippedNoMapping++; continue; }

    const tenantId = Number(row.tenant_id);
    const scheduledPostId = Number(row.scheduled_post_id);
    const context = await getScheduleNotificationContext(tenantId, scheduledPostId);
    if (!context) { skippedNoContext++; continue; }

    const before = await pool.query(`SELECT id FROM notifications WHERE tenant_id = $1 AND dedup_key = $2;`, [tenantId, mapped.dedupKey]);
    if (before.rows.length > 0) continue;

    await createNotification(pool, {
      tenantId,
      data: withPageName(mapped.data, context.pageName),
      targetUrl: `/app/agenda-cmo/${scheduledPostId}`,
      scheduledPostId,
      socialAccountId: context.socialAccountId,
      dedupKey: mapped.dedupKey,
    });
    created++;
  }

  return { scanned: result.rows.length, created, skippedNoMapping, skippedNoContext };
}

// ---- Mirror of notification-outbox.ts (current, incl. claim/recovery) --

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validateOutboxPayload(eventType, recipient, payload) {
  const errors = [];
  if (typeof eventType !== "string" || eventType.trim().length === 0) errors.push("eventType must be a non-empty string");
  if (!isPlainObject(recipient)) errors.push("recipient must be a plain object");
  if (!isPlainObject(payload)) { errors.push("payload must be a plain object"); return errors; }
  if (eventType === "morning_brief") {
    const summary = payload.summary;
    if (!isPlainObject(summary)) {
      errors.push("morning_brief payload.summary must be a plain object");
    } else {
      for (const field of ["readyForReview", "publishingToday", "publishingTomorrow"]) {
        if (typeof summary[field] !== "number") errors.push(`morning_brief payload.summary.${field} must be a number`);
      }
    }
    if (typeof payload.reviewUrl !== "string" || payload.reviewUrl.trim().length === 0) errors.push("morning_brief payload.reviewUrl must be a non-empty string");
  }
  const forbiddenKeys = ["token", "accessToken", "access_token", "signedUrl", "signed_url", "caption"];
  for (const key of Object.keys(payload)) {
    if (forbiddenKeys.includes(key)) errors.push(`payload must not include a "${key}" field`);
  }
  return errors;
}

async function enqueueOutboxEvent(executor, params) {
  const errors = validateOutboxPayload(params.eventType, params.recipient, params.payload);
  if (errors.length > 0) throw new Error(`Invalid outbox payload: ${errors.join("; ")}`);
  const inserted = await executor.query(
    `INSERT INTO notification_outbox (tenant_id, event_id, event_type, recipient, payload, dedup_key) VALUES ($1, $2, $3, $4::jsonb, $5::jsonb, $6) ON CONFLICT (tenant_id, dedup_key) DO NOTHING RETURNING id;`,
    [params.tenantId, params.eventId, params.eventType, JSON.stringify(params.recipient), JSON.stringify(params.payload), params.dedupKey],
  );
  if (inserted.rows.length === 0) return { outcome: "duplicate" };
  const outboxId = Number(inserted.rows[0].id);
  await executor.query(`INSERT INTO notification_outbox_events (outbox_id, tenant_id, event_type, detail) VALUES ($1, $2, 'enqueued', $3::jsonb);`, [outboxId, params.tenantId, JSON.stringify({ eventId: params.eventId })]);
  return { outcome: "enqueued", outboxId };
}

async function previewOutboxEnqueue(tenantId, params) {
  const errors = validateOutboxPayload(params.eventType, params.recipient, params.payload);
  const existing = await pool.query(`SELECT id FROM notification_outbox WHERE tenant_id = $1 AND dedup_key = $2;`, [tenantId, params.dedupKey]);
  return { valid: errors.length === 0, errors, wouldConflict: existing.rows.length > 0 };
}

async function cancelOutboxEntry(tenantId, outboxId, reason) {
  const existing = await pool.query(`SELECT status FROM notification_outbox WHERE tenant_id = $1 AND id = $2;`, [tenantId, outboxId]);
  const row = existing.rows[0];
  if (!row) return "not_found";
  if (row.status === "delivered" || row.status === "cancelled") return "already_terminal";
  const updated = await pool.query(`UPDATE notification_outbox SET status = 'cancelled', updated_at = NOW() WHERE tenant_id = $1 AND id = $2 AND status = $3;`, [tenantId, outboxId, row.status]);
  if ((updated.rowCount ?? 0) > 0) {
    await pool.query(`INSERT INTO notification_outbox_events (outbox_id, tenant_id, event_type, detail) VALUES ($1, $2, 'cancelled', $3::jsonb);`, [outboxId, tenantId, JSON.stringify({ reason })]);
  }
  return "cancelled";
}

async function claimNextPendingOutboxEntries(limit) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const candidates = await client.query(`SELECT id FROM notification_outbox WHERE status = 'pending' AND (next_attempt_at IS NULL OR next_attempt_at <= NOW()) ORDER BY created_at ASC LIMIT $1 FOR UPDATE SKIP LOCKED;`, [limit]);
    if (candidates.rows.length === 0) { await client.query("COMMIT"); return []; }
    const ids = candidates.rows.map((r) => r.id);
    const claimed = await client.query(`UPDATE notification_outbox SET status = 'processing', updated_at = NOW() WHERE id = ANY($1::bigint[]) AND status = 'pending' RETURNING id, tenant_id, event_id, event_type, recipient, payload, attempt_count;`, [ids]);
    for (const row of claimed.rows) {
      await client.query(`INSERT INTO notification_outbox_events (outbox_id, tenant_id, event_type, detail) VALUES ($1, $2, 'processing_started', '{}'::jsonb);`, [row.id, row.tenant_id]);
    }
    await client.query("COMMIT");
    return claimed.rows;
  } catch (e) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw e;
  } finally {
    client.release();
  }
}

async function recoverStaleProcessingOutboxEntries(staleThresholdMs) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const stale = await client.query(`SELECT id, tenant_id FROM notification_outbox WHERE status = 'processing' AND updated_at < NOW() - ($1 || ' milliseconds')::interval FOR UPDATE SKIP LOCKED;`, [staleThresholdMs]);
    if (stale.rows.length === 0) { await client.query("COMMIT"); return 0; }
    const ids = stale.rows.map((r) => Number(r.id));
    await client.query(`UPDATE notification_outbox SET status = 'pending', updated_at = NOW() WHERE id = ANY($1::bigint[]) AND status = 'processing';`, [ids]);
    for (const row of stale.rows) {
      await client.query(`INSERT INTO notification_outbox_events (outbox_id, tenant_id, event_type, detail) VALUES ($1, $2, 'delivery_failed', $3::jsonb);`, [row.id, row.tenant_id, JSON.stringify({ reason: "stale_processing_recovery", thresholdMs: staleThresholdMs })]);
    }
    await client.query("COMMIT");
    return ids.length;
  } catch (e) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw e;
  } finally {
    client.release();
  }
}

// ---- Mirror of morning-brief.ts (current) -------------------------------

function isValidTimeZone(timezone) {
  try {
    Intl.DateTimeFormat(undefined, { timeZone: timezone });
    return true;
  } catch {
    return false;
  }
}

function zonedMidnightUtc(year, month, day, timeZone) {
  const guess = new Date(Date.UTC(year, month - 1, day, 0, 0, 0));
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false }).formatToParts(guess);
  const get = (type) => Number(parts.find((p) => p.type === type)?.value ?? "0");
  const hour = get("hour") === 24 ? 0 : get("hour");
  const zonedAsIfUtc = Date.UTC(get("year"), get("month") - 1, get("day"), hour, get("minute"), get("second"));
  const offsetMs = zonedAsIfUtc - guess.getTime();
  return new Date(guess.getTime() - offsetMs);
}

function zonedDateParts(date, timeZone) {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(date);
  return { year: Number(parts.find((p) => p.type === "year")?.value), month: Number(parts.find((p) => p.type === "month")?.value), day: Number(parts.find((p) => p.type === "day")?.value) };
}

async function getTenantTimezone(tenantId) {
  const result = await pool.query(`SELECT timezone FROM tenants WHERE id = $1;`, [tenantId]);
  const raw = result.rows[0]?.timezone;
  if (!raw || !isValidTimeZone(raw)) return { timezone: "Asia/Bangkok", fallbackApplied: true };
  return { timezone: raw, fallbackApplied: false };
}

function addCalendarDays(parts, days) {
  const d = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + days));
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
}

async function computeMorningBriefPreview(tenantId, now = new Date()) {
  const { timezone, fallbackApplied } = await getTenantTimezone(tenantId);
  const todayParts = zonedDateParts(now, timezone);
  const tomorrowParts = addCalendarDays(todayParts, 1);
  const dayAfterTomorrowParts = addCalendarDays(todayParts, 2);
  const todayStart = zonedMidnightUtc(todayParts.year, todayParts.month, todayParts.day, timezone);
  const tomorrowStart = zonedMidnightUtc(tomorrowParts.year, tomorrowParts.month, tomorrowParts.day, timezone);
  const dayAfterTomorrowStart = zonedMidnightUtc(dayAfterTomorrowParts.year, dayAfterTomorrowParts.month, dayAfterTomorrowParts.day, timezone);

  const result = await pool.query(
    `
      SELECT
        COUNT(*) FILTER (WHERE review_status = 'pending')::text AS ready_for_review,
        COUNT(*) FILTER (WHERE status = 'scheduled' AND scheduled_at >= $2 AND scheduled_at < $3)::text AS publishing_today,
        COUNT(*) FILTER (WHERE status = 'scheduled' AND scheduled_at >= $3 AND scheduled_at < $4)::text AS publishing_tomorrow,
        COUNT(*) FILTER (WHERE status = 'failed')::text AS failed,
        COUNT(*) FILTER (WHERE status = 'needs_review')::text AS needs_review,
        COUNT(*) FILTER (WHERE status = 'blocked' AND error_message = $5)::text AS overdue
      FROM studio_scheduled_posts WHERE tenant_id = $1;
    `,
    [tenantId, todayStart.toISOString(), tomorrowStart.toISOString(), dayAfterTomorrowStart.toISOString(), "overdue_threshold_exceeded"],
  );
  const row = result.rows[0];
  return {
    tenantId, timezone, timezoneFallbackApplied: fallbackApplied,
    readyForReview: Number(row?.ready_for_review ?? 0),
    publishingToday: Number(row?.publishing_today ?? 0),
    publishingTomorrow: Number(row?.publishing_tomorrow ?? 0),
    failed: Number(row?.failed ?? 0),
    needsReview: Number(row?.needs_review ?? 0),
    overdue: Number(row?.overdue ?? 0),
  };
}

// ---- Fixtures -----------------------------------------------------------

let seq = 0;
async function makeTenant(timezone) {
  seq += 1;
  const label = `r7a-${Date.now()}-${seq}`;
  const t = timezone
    ? await pool.query(`INSERT INTO tenants (tenant_id, tenant_name, timezone) VALUES ($1,$1,$2) RETURNING id;`, [label, timezone])
    : await pool.query(`INSERT INTO tenants (tenant_id, tenant_name) VALUES ($1,$1) RETURNING id;`, [label]);
  const tenantId = Number(t.rows[0].id);
  const u = await pool.query(`INSERT INTO users (email, password_hash, role, tenant_id) VALUES ($1,'x','owner',$2) RETURNING id;`, [`${label}@x.test`, tenantId]);
  const userId = Number(u.rows[0].id);
  const a = await pool.query(`INSERT INTO social_accounts (tenant_id, page_id, page_name, access_token_ciphertext, access_token_iv, connected_by, status) VALUES ($1,$2,$2,'x','x',$3,'active') RETURNING id;`, [tenantId, `page-${label}`, userId]);
  const accountId = Number(a.rows[0].id);
  const asset = await pool.query(`INSERT INTO studio_assets (tenant_id, type, file_url, source) VALUES ($1,'image',$2,'upload') RETURNING id;`, [tenantId, `/media/${label}.png`]);
  const assetId = Number(asset.rows[0].id);
  return { tenantId, userId, accountId, assetId, label };
}

async function addUserToTenant(tenantId, label) {
  const u = await pool.query(`INSERT INTO users (email, password_hash, role, tenant_id) VALUES ($1,'x','owner',$2) RETURNING id;`, [`${label}-${Date.now()}@x.test`, tenantId]);
  return Number(u.rows[0].id);
}

function futureIso(minutes) {
  return new Date(Date.now() + minutes * 60000).toISOString();
}

async function makeSchedule(t, status, opts = {}) {
  const row = await pool.query(
    `INSERT INTO studio_scheduled_posts (tenant_id, social_account_id, studio_asset_id, caption, scheduled_at, status, review_status, error_message)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id;`,
    [t.tenantId, t.accountId, t.assetId, opts.caption ?? "caption", opts.scheduledAt ?? futureIso(60), status, opts.reviewStatus ?? "approved", opts.errorMessage ?? null],
  );
  return Number(row.rows[0].id);
}

async function notificationCount(tenantId, dedupKey) {
  const r = await pool.query(`SELECT COUNT(*)::text AS c FROM notifications WHERE tenant_id = $1 AND dedup_key = $2;`, [tenantId, dedupKey]);
  return Number(r.rows[0].c);
}

async function run() {
  // === Requirement #1: per-user read state =================================

  // 1. User A reads a notification; User B in the SAME tenant still sees it unread.
  {
    const t = await makeTenant();
    const userB = await addUserToTenant(t.tenantId, "userB");
    const sid = await makeSchedule(t, "published");
    await createNotification(pool, { tenantId: t.tenantId, data: { type: "schedule_published", pageName: "P" }, targetUrl: `/app/agenda-cmo/${sid}`, scheduledPostId: sid, socialAccountId: t.accountId, dedupKey: "evt:multi-user-1" });
    const notif = (await listNotifications(t.tenantId, t.userId))[0];

    await markNotificationRead(t.tenantId, t.userId, notif.id);

    const listAsA = await listNotifications(t.tenantId, t.userId);
    const listAsB = await listNotifications(t.tenantId, userB);
    assert("1. User A's own view shows the notification as read", listAsA[0].read_at !== null);
    assert("1. User B (same tenant) still sees it UNREAD", listAsB[0].read_at === null);
    assert("1. User A's unread count is 0", (await countUnreadNotifications(t.tenantId, t.userId)) === 0);
    assert("1. User B's unread count is still 1", (await countUnreadNotifications(t.tenantId, userB)) === 1);
  }

  // 2. mark-all of A does not change B.
  {
    const t = await makeTenant();
    const userB = await addUserToTenant(t.tenantId, "userB2");
    const sid1 = await makeSchedule(t, "published");
    const sid2 = await makeSchedule(t, "failed");
    await createNotification(pool, { tenantId: t.tenantId, data: { type: "schedule_published", pageName: "P" }, targetUrl: `/app/agenda-cmo/${sid1}`, scheduledPostId: sid1, socialAccountId: t.accountId, dedupKey: "evt:ma-1" });
    await createNotification(pool, { tenantId: t.tenantId, data: { type: "schedule_failed", pageName: "P" }, targetUrl: `/app/agenda-cmo/${sid2}`, scheduledPostId: sid2, socialAccountId: t.accountId, dedupKey: "evt:ma-2" });

    const markedForA = await markAllNotificationsRead(t.tenantId, t.userId);
    assert("2. mark-all-read for A marks both notifications", markedForA === 2);
    assert("2. A's unread count is now 0", (await countUnreadNotifications(t.tenantId, t.userId)) === 0);
    assert("2. B's unread count is UNCHANGED at 2 -- A's mark-all never touched B", (await countUnreadNotifications(t.tenantId, userB)) === 2);
  }

  // 3. Cross-tenant read/list/mark-all rejected, no existence leak.
  {
    const a = await makeTenant();
    const b = await makeTenant();
    const sid = await makeSchedule(a, "published");
    await createNotification(pool, { tenantId: a.tenantId, data: { type: "schedule_published", pageName: "A" }, targetUrl: `/app/agenda-cmo/${sid}`, scheduledPostId: sid, socialAccountId: a.accountId, dedupKey: "evt:cross-3" });
    const notifA = (await listNotifications(a.tenantId, a.userId))[0];

    const listAsB = await listNotifications(b.tenantId, b.userId);
    assert("3. tenant B's list does not include tenant A's notification", listAsB.length === 0);

    const readAsB = await markNotificationRead(b.tenantId, b.userId, notifA.id);
    assert("3. marking tenant A's notification as tenant B/user B returns not_found (no existence leak)", readAsB === "not_found");

    const markAllAsB = await markAllNotificationsRead(b.tenantId, b.userId);
    assert("3. mark-all for tenant B affects 0 rows (nothing of B's exists)", markAllAsB === 0);

    assert("3. tenant A's notification remains unread after B's failed attempts", (await countUnreadNotifications(a.tenantId, a.userId)) === 1);
  }

  // 4. Concurrent mark-read for the SAME (notification, user) creates one read receipt.
  {
    const t = await makeTenant();
    const sid = await makeSchedule(t, "published");
    await createNotification(pool, { tenantId: t.tenantId, data: { type: "schedule_published", pageName: "P" }, targetUrl: `/app/agenda-cmo/${sid}`, scheduledPostId: sid, socialAccountId: t.accountId, dedupKey: "evt:concurrent-read" });
    const notif = (await listNotifications(t.tenantId, t.userId))[0];

    const outcomes = await Promise.all([
      markNotificationRead(t.tenantId, t.userId, notif.id),
      markNotificationRead(t.tenantId, t.userId, notif.id),
      markNotificationRead(t.tenantId, t.userId, notif.id),
      markNotificationRead(t.tenantId, t.userId, notif.id),
      markNotificationRead(t.tenantId, t.userId, notif.id),
    ]);
    assert("4. exactly one of 5 concurrent mark-read calls reports 'marked'", outcomes.filter((o) => o === "marked").length === 1);
    assert("4. the rest report 'already_read', not an error", outcomes.filter((o) => o === "already_read").length === 4);

    const receipts = await pool.query(`SELECT COUNT(*)::text AS c FROM notification_reads WHERE notification_id = $1 AND user_id = $2;`, [notif.id, t.userId]);
    assert("4. exactly one read receipt row persisted despite 5 concurrent calls", Number(receipts.rows[0].c) === 1);
  }

  // === Requirement #2: durable event -> notification guarantee =============

  // 5. Crash simulation: audit event committed, notification insert never happened -- reconciliation creates exactly one.
  {
    const t = await makeTenant();
    const sid = await makeSchedule(t, "published");
    // Simulate the crash window: the audit event exists (as it would from
    // the SAME transaction as the real state change), but NO notification
    // was ever created for it -- process died right after that commit.
    const eventId = await logScheduledPostEvent(sid, t.tenantId, "publishing_completed", { aggregateStatus: "published", jobCount: 1 });
    assert("5. pre-condition: no notification exists yet for this event", (await notificationCount(t.tenantId, `schedule_finalize:${sid}:${eventId}`)) === 0);

    const result = await reconcileMissingNotifications({ tenantId: t.tenantId });
    assert("5. reconciliation created exactly one notification for the missed event", result.created === 1);
    assert("5. the recreated notification uses the SAME dedup_key the live hook would have used", (await notificationCount(t.tenantId, `schedule_finalize:${sid}:${eventId}`)) === 1);
  }

  // 6. Crash simulation: notification WAS already created -- retry of reconciliation never duplicates.
  {
    const t = await makeTenant();
    const sid = await makeSchedule(t, "published");
    const eventId = await logScheduledPostEvent(sid, t.tenantId, "publishing_completed", { aggregateStatus: "published", jobCount: 1 });
    const context = await getScheduleNotificationContext(t.tenantId, sid);
    await createNotification(pool, { tenantId: t.tenantId, data: { type: "schedule_published", pageName: context.pageName }, targetUrl: `/app/agenda-cmo/${sid}`, scheduledPostId: sid, socialAccountId: context.socialAccountId, dedupKey: `schedule_finalize:${sid}:${eventId}` });

    const first = await reconcileMissingNotifications({ tenantId: t.tenantId });
    const second = await reconcileMissingNotifications({ tenantId: t.tenantId });
    assert("6. reconciliation run TWICE after the notification already exists creates zero more", first.created === 0 && second.created === 0);
    assert("6. exactly one notification row exists total", (await notificationCount(t.tenantId, `schedule_finalize:${sid}:${eventId}`)) === 1);
  }

  // 6b. Reconciliation itself never creates a duplicate when run repeatedly over an overlapping range.
  {
    const t = await makeTenant();
    const sid = await makeSchedule(t, "cancelled");
    await logScheduledPostEvent(sid, t.tenantId, "cancelled", { reason: "test" });
    await reconcileMissingNotifications({ tenantId: t.tenantId });
    await reconcileMissingNotifications({ tenantId: t.tenantId });
    await reconcileMissingNotifications({ tenantId: t.tenantId });
    const list = await listNotifications(t.tenantId, t.userId);
    assert("6b. reconciliation run 3x over the SAME event range never produces more than one notification", list.length === 1);
  }

  // === Requirement #3: needs_review dedup fixed at the state-transition layer ==

  // 7. Same needs_review occurrence "retried" (finalizeScheduleAggregate re-invoked with no real change) gets exactly one notification.
  {
    const t = await makeTenant();
    const sid = await makeSchedule(t, "publishing"); // starts at 'publishing', a real FROM-state
    const first = await finalizeScheduleAggregateFixed(sid, t.tenantId, "needs_review", 1);
    assert("7. first call (publishing -> needs_review) is a real transition and fires", first.fired === true);

    // Re-invoke with the SAME aggregate value again -- simulates
    // finalizeScheduleAggregate being called again (e.g. a crash-retry of
    // the caller) with nothing about the schedule's own value having
    // changed.
    const second = await finalizeScheduleAggregateFixed(sid, t.tenantId, "needs_review", 1);
    const third = await finalizeScheduleAggregateFixed(sid, t.tenantId, "needs_review", 1);
    assert("7. CRITICAL: re-invoking with the SAME needs_review value again does NOT re-fire", second.fired === false && third.fired === false);

    const list = await listNotifications(t.tenantId, t.userId);
    assert("7. exactly one schedule_needs_review notification exists for this schedule", list.filter((n) => n.event_type === "schedule_needs_review").length === 1);
  }

  // 8. A schedule genuinely reopened and retried, landing back on needs_review, DOES get a new notification.
  {
    const t = await makeTenant();
    const sid = await makeSchedule(t, "publishing");
    const first = await finalizeScheduleAggregateFixed(sid, t.tenantId, "needs_review", 1);
    assert("8. first needs_review transition fires", first.fired === true);

    // Simulate reopenScheduleIfTerminal resetting the schedule back to
    // 'publishing' before a genuine manual retry re-attempts the channel
    // -- this IS the real "edited/retried for real" path.
    await pool.query(`UPDATE studio_scheduled_posts SET status = 'publishing' WHERE id = $1 AND status = 'needs_review';`, [sid]);
    const second = await finalizeScheduleAggregateFixed(sid, t.tenantId, "needs_review", 1);
    assert("8. after a genuine reopen + retry, landing back on needs_review IS a real value change and fires again", second.fired === true);
    assert("8. the two occurrences got DIFFERENT dedup keys (distinct scheduled_post_events rows)", first.dedupKey !== second.dedupKey);

    const list = await listNotifications(t.tenantId, t.userId);
    assert("8. two distinct schedule_needs_review notifications now exist -- both are real occurrences", list.filter((n) => n.event_type === "schedule_needs_review").length === 2);
  }

  // === Requirement #4: badge / Notification Center behavior (server-side proof) ==

  // 9. Unread badge count is available immediately (no panel-open required) -- proven at the data layer the UI reads from.
  {
    const t = await makeTenant();
    const sid = await makeSchedule(t, "published");
    await createNotification(pool, { tenantId: t.tenantId, data: { type: "schedule_published", pageName: "P" }, targetUrl: `/app/agenda-cmo/${sid}`, scheduledPostId: sid, socialAccountId: t.accountId, dedupKey: "evt:badge-9" });
    // The list endpoint returns unreadCount alongside the list in ONE
    // response (see /api/app/notifications/route.ts) -- this is what lets
    // NotificationBell.tsx populate the badge on its very first mount
    // fetch without ever opening the panel.
    const unread = await countUnreadNotifications(t.tenantId, t.userId);
    assert("9. unread count is computable independently of any 'panel opened' state", unread === 1);
  }

  // 10. mark one / mark all update counts correctly and consistently.
  {
    const t = await makeTenant();
    const sid1 = await makeSchedule(t, "published");
    const sid2 = await makeSchedule(t, "failed");
    const sid3 = await makeSchedule(t, "cancelled");
    await createNotification(pool, { tenantId: t.tenantId, data: { type: "schedule_published", pageName: "P" }, targetUrl: `/app/agenda-cmo/${sid1}`, scheduledPostId: sid1, socialAccountId: t.accountId, dedupKey: "evt:10a" });
    await createNotification(pool, { tenantId: t.tenantId, data: { type: "schedule_failed", pageName: "P" }, targetUrl: `/app/agenda-cmo/${sid2}`, scheduledPostId: sid2, socialAccountId: t.accountId, dedupKey: "evt:10b" });
    await createNotification(pool, { tenantId: t.tenantId, data: { type: "schedule_cancelled", pageName: "P", reason: null }, targetUrl: `/app/agenda-cmo/${sid3}`, scheduledPostId: sid3, socialAccountId: t.accountId, dedupKey: "evt:10c" });

    assert("10. starts at 3 unread", (await countUnreadNotifications(t.tenantId, t.userId)) === 3);
    const first = (await listNotifications(t.tenantId, t.userId))[0];
    await markNotificationRead(t.tenantId, t.userId, first.id);
    assert("10. marking one drops the count to 2", (await countUnreadNotifications(t.tenantId, t.userId)) === 2);
    await markAllNotificationsRead(t.tenantId, t.userId);
    assert("10. mark-all drops the count to 0", (await countUnreadNotifications(t.tenantId, t.userId)) === 0);
  }

  // === Requirement #11: deep link safety + filter correctness (data-layer proof; UI wiring covered by AgendaCmoView's own deep-link filter) ==
  {
    const a = await makeTenant();
    const b = await makeTenant();
    const sidA = await makeSchedule(a, "published");
    const crossTenantLookup = await pool.query(`SELECT id FROM studio_scheduled_posts WHERE id = $1 AND tenant_id = $2;`, [sidA, b.tenantId]);
    assert("11. deep-link target lookup scoped to another tenant's id returns nothing (same guard getScheduledPostDetail uses)", crossTenantLookup.rows.length === 0);
  }

  // === Requirement #12: Morning Brief read-only + tenant/timezone correctness ==
  {
    const t = await makeTenant("Asia/Bangkok");
    const now = new Date("2026-08-12T04:00:00.000Z");
    await makeSchedule(t, "scheduled", { reviewStatus: "pending", scheduledAt: futureIso(600) });
    await makeSchedule(t, "scheduled", { scheduledAt: "2026-08-12T10:00:00.000Z" });
    await makeSchedule(t, "scheduled", { scheduledAt: "2026-08-13T03:00:00.000Z" });
    await makeSchedule(t, "failed");
    await makeSchedule(t, "needs_review");
    await makeSchedule(t, "blocked", { errorMessage: "overdue_threshold_exceeded" });
    await makeSchedule(t, "blocked", { errorMessage: "connection_expired" });

    const preview = await computeMorningBriefPreview(t.tenantId, now);
    assert("12. readyForReview correct", preview.readyForReview === 1);
    assert("12. publishingToday correct", preview.publishingToday === 1);
    assert("12. publishingTomorrow correct", preview.publishingTomorrow === 1);
    assert("12. failed correct", preview.failed === 1);
    assert("12. needsReview correct", preview.needsReview === 1);
    assert("12. overdue counts only the overdue-blocked row", preview.overdue === 1);
    assert("12. timezoneFallbackApplied is false for a valid stored timezone", preview.timezoneFallbackApplied === false);

    const before = await pool.query(`SELECT COUNT(*)::text AS c FROM notifications WHERE tenant_id = $1;`, [t.tenantId]);
    await computeMorningBriefPreview(t.tenantId, now);
    const after = await pool.query(`SELECT COUNT(*)::text AS c FROM notifications WHERE tenant_id = $1;`, [t.tenantId]);
    assert("12. Morning Brief preview is read-only -- zero notifications created by calling it", before.rows[0].c === after.rows[0].c);

    const outboxBefore = await pool.query(`SELECT COUNT(*)::text AS c FROM notification_outbox WHERE tenant_id = $1;`, [t.tenantId]);
    assert("12. Morning Brief never auto-populates the outbox", Number(outboxBefore.rows[0].c) === 0);
  }

  // 12b. Invalid timezone fallback is observable but never fails the request.
  {
    const t = await makeTenant();
    await pool.query(`UPDATE tenants SET timezone = 'Not/A_Real_Zone' WHERE id = $1;`, [t.tenantId]);
    const preview = await computeMorningBriefPreview(t.tenantId);
    assert("12b. invalid timezone falls back to Asia/Bangkok without throwing", preview.timezone === "Asia/Bangkok");
    assert("12b. timezoneFallbackApplied is observably true", preview.timezoneFallbackApplied === true);
  }

  // === Requirement #13: outbox dry-run zero writes (regression + claim/recovery) ==
  {
    const t = await makeTenant();
    const preview = await previewOutboxEnqueue(t.tenantId, { eventType: "morning_brief", recipient: { line_user_id: "U" }, payload: { summary: { readyForReview: 1, publishingToday: 1, publishingTomorrow: 1 }, reviewUrl: "x" }, dedupKey: "brief:dryrun-13" });
    assert("13. dry-run reports valid", preview.valid === true);
    const rows = await pool.query(`SELECT COUNT(*)::text AS c FROM notification_outbox WHERE tenant_id = $1;`, [t.tenantId]);
    assert("13. zero notification_outbox rows written by the dry-run", Number(rows.rows[0].c) === 0);
  }

  // 13b. Atomic claim: concurrent claimers never take the same row.
  {
    const t = await makeTenant();
    for (let i = 0; i < 5; i++) {
      await enqueueOutboxEvent(pool, { tenantId: t.tenantId, eventId: `brief_claim_${i}`, eventType: "morning_brief", recipient: { line_user_id: "U" }, payload: { summary: { readyForReview: 1, publishingToday: 1, publishingTomorrow: 1 }, reviewUrl: "x" }, dedupKey: `brief:claim:${i}` });
    }
    const [batchA, batchB] = await Promise.all([claimNextPendingOutboxEntries(3), claimNextPendingOutboxEntries(3)]);
    const idsA = batchA.map((r) => r.id);
    const idsB = batchB.map((r) => r.id);
    const overlap = idsA.filter((id) => idsB.includes(id));
    assert("13b. two concurrent claimers never claim the same outbox row", overlap.length === 0);
    assert("13b. all 5 rows were claimed across the two batches", idsA.length + idsB.length === 5);
    const stillPending = await pool.query(`SELECT COUNT(*)::text AS c FROM notification_outbox WHERE tenant_id = $1 AND status = 'pending';`, [t.tenantId]);
    assert("13b. no rows remain pending after both claims", Number(stillPending.rows[0].c) === 0);
  }

  // 13c. Stale-processing recovery puts an abandoned row back to pending, idempotently.
  {
    const t = await makeTenant();
    const enq = await enqueueOutboxEvent(pool, { tenantId: t.tenantId, eventId: "brief_stale", eventType: "morning_brief", recipient: { line_user_id: "U" }, payload: { summary: { readyForReview: 1, publishingToday: 1, publishingTomorrow: 1 }, reviewUrl: "x" }, dedupKey: "brief:stale" });
    await pool.query(`UPDATE notification_outbox SET status = 'processing', updated_at = NOW() - interval '1 hour' WHERE id = $1;`, [enq.outboxId]);

    const recovered = await recoverStaleProcessingOutboxEntries(30 * 60 * 1000);
    assert("13c. one stale-processing row recovered", recovered === 1);
    const status = await pool.query(`SELECT status FROM notification_outbox WHERE id = $1;`, [enq.outboxId]);
    assert("13c. recovered row is back to 'pending'", status.rows[0].status === "pending");

    const recoveredAgain = await recoverStaleProcessingOutboxEntries(30 * 60 * 1000);
    assert("13c. running recovery again finds nothing (idempotent -- the row is 'pending' now, not 'processing')", recoveredAgain === 0);
  }

  // 13d. Cancel is idempotent and cross-tenant safe (regression).
  {
    const t = await makeTenant();
    const other = await makeTenant();
    const enq = await enqueueOutboxEvent(pool, { tenantId: t.tenantId, eventId: "brief_cancel_13d", eventType: "morning_brief", recipient: { line_user_id: "U" }, payload: { summary: { readyForReview: 1, publishingToday: 1, publishingTomorrow: 1 }, reviewUrl: "x" }, dedupKey: "brief:cancel13d" });
    assert("13d. cancel succeeds", (await cancelOutboxEntry(t.tenantId, enq.outboxId, "test")) === "cancelled");
    assert("13d. re-cancel is idempotent (already_terminal, not an error)", (await cancelOutboxEntry(t.tenantId, enq.outboxId, "again")) === "already_terminal");
    assert("13d. another tenant cannot cancel this row", (await cancelOutboxEntry(other.tenantId, enq.outboxId, "cross")) === "not_found");
  }

  // 13e. No secrets in outbox payload (regression).
  {
    const withToken = { summary: { readyForReview: 1, publishingToday: 1, publishingTomorrow: 1 }, reviewUrl: "x", token: "abc" };
    assert("13e. payload with a token field is rejected", validateOutboxPayload("morning_brief", { line_user_id: "U" }, withToken).some((e) => e.includes("token")));
  }

  // === Requirement #14: migration apply/rollback/re-apply already verified via psql above (see report) ===
  // (Not re-verified inside this JS suite -- covered by the separate isolated migcheck clone run before this test file.)

  // === No-secrets sweep across all 12 event types (regression from the original Round 7 suite) ===
  {
    const samples = [
      { type: "schedule_published", pageName: "Test Page" },
      { type: "schedule_partially_failed", pageName: "Test Page", failedCount: 1, totalCount: 2 },
      { type: "schedule_failed", pageName: "Test Page" },
      { type: "schedule_needs_review", pageName: "Test Page" },
      { type: "schedule_blocked_overdue", pageName: "Test Page" },
      { type: "schedule_blocked_plan", pageName: "Test Page" },
      { type: "schedule_blocked_connection", pageName: "Test Page" },
      { type: "schedule_cancelled", pageName: "Test Page", reason: "x" },
      { type: "schedule_confirmed_posted", pageName: "Test Page" },
      { type: "schedule_confirmed_not_posted", pageName: "Test Page" },
      { type: "schedule_retried_manually", pageName: "Test Page", outcome: "posted" },
      { type: "schedule_rescheduled", pageName: "Test Page" },
    ];
    const forbidden = /token|secret|signed[_ ]?url|caption/i;
    let leak = false;
    for (const s of samples) {
      const c = buildNotificationContent(s);
      if (forbidden.test(c.title) || forbidden.test(c.message)) leak = true;
    }
    assert("regression: none of the 12 event types leak a token/secret/signedUrl/caption", !leak);
  }

  // Transaction rollback leaves no half-written notification (regression).
  {
    const t = await makeTenant();
    const sid = await makeSchedule(t, "published");
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await createNotification(client, { tenantId: t.tenantId, data: { type: "schedule_published", pageName: "P" }, targetUrl: `/app/agenda-cmo/${sid}`, scheduledPostId: sid, socialAccountId: t.accountId, dedupKey: "evt:rollback-regress" });
      await client.query("ROLLBACK");
    } finally {
      client.release();
    }
    assert("regression: notification inside a rolled-back transaction does not persist", (await notificationCount(t.tenantId, "evt:rollback-regress")) === 0);
  }

  // ON DELETE SET NULL survival (regression).
  {
    const t = await makeTenant();
    const sid = await makeSchedule(t, "published");
    await createNotification(pool, { tenantId: t.tenantId, data: { type: "schedule_published", pageName: "P" }, targetUrl: `/app/agenda-cmo/${sid}`, scheduledPostId: sid, socialAccountId: t.accountId, dedupKey: "evt:delete-schedule-regress" });
    await pool.query(`DELETE FROM studio_scheduled_posts WHERE id = $1;`, [sid]);
    const list = await listNotifications(t.tenantId, t.userId);
    assert("regression: notification survives its scheduled_post being deleted", list.length === 1 && list[0].scheduled_post_id === null);
  }

  // ON DELETE CASCADE from users for read receipts (new, since notification_reads FKs to users).
  {
    const t = await makeTenant();
    const userB = await addUserToTenant(t.tenantId, "userB-delete");
    const sid = await makeSchedule(t, "published");
    await createNotification(pool, { tenantId: t.tenantId, data: { type: "schedule_published", pageName: "P" }, targetUrl: `/app/agenda-cmo/${sid}`, scheduledPostId: sid, socialAccountId: t.accountId, dedupKey: "evt:user-delete" });
    const notif = (await listNotifications(t.tenantId, t.userId))[0];
    await markNotificationRead(t.tenantId, userB, notif.id);
    const before = await pool.query(`SELECT COUNT(*)::text AS c FROM notification_reads WHERE user_id = $1;`, [userB]);
    assert("new: read receipt exists before user deletion", Number(before.rows[0].c) === 1);
    await pool.query(`DELETE FROM users WHERE id = $1;`, [userB]);
    const after = await pool.query(`SELECT COUNT(*)::text AS c FROM notification_reads WHERE user_id = $1;`, [userB]);
    assert("new: deleting the user cascades away their own read receipts (no orphaned rows, no error)", Number(after.rows[0].c) === 0);
    assert("new: the notification itself is untouched by the user's deletion", (await listNotifications(t.tenantId, t.userId)).length === 1);
  }
}

run()
  .then(async () => {
    console.log(`\n${pass} passed, ${fail} failed`);
    await pool.end();
    process.exit(fail > 0 ? 1 : 0);
  })
  .catch(async (error) => {
    console.error("FATAL:", error);
    await pool.end();
    process.exit(1);
  });
