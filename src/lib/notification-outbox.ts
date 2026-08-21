import { db } from "@/lib/db";

// Agenda CMO auto-publish worker, Round 7 (2026-08-30): Notification
// Outbox -- schema/model, transaction-safe enqueue, and a genuine
// read-only dry-run inspection path, for a future LINE OA/n8n delivery
// pipeline. NOTHING in this file (or anywhere else this round) ever
// calls the LINE Messaging API or posts to an n8n webhook -- there is no
// delivery worker yet, and nothing in Round 7's own code automatically
// enqueues an entry here (the 11 in-app notification events all go
// through notifications.ts instead; wiring some subset of them into this
// outbox too is explicitly a LATER round's decision, not guessed at
// here).

export class OutboxValidationError extends Error {
  errors: string[];

  constructor(errors: string[]) {
    super(`Invalid outbox payload: ${errors.join("; ")}`);
    this.name = "OutboxValidationError";
    this.errors = errors;
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// Structural validation, not a schema-validation library (none exists
// anywhere in this codebase -- checked before writing this) -- matches
// the hand-written `typeof x === "..."` convention every route handler
// in this session already uses. Generic for any future event_type
// (recipient/payload just need to be plain objects); event_type
// 'morning_brief' gets its own stricter shape check, matching the one
// concrete payload example this round's own requirement specifies --
// kept as the one deliberately-strict case rather than validating every
// hypothetical future shape speculatively.
export function validateOutboxPayload(
  eventType: string,
  recipient: unknown,
  payload: unknown,
): string[] {
  const errors: string[] = [];

  if (typeof eventType !== "string" || eventType.trim().length === 0) {
    errors.push("eventType must be a non-empty string");
  }

  if (!isPlainObject(recipient)) {
    errors.push("recipient must be a plain object");
  }

  if (!isPlainObject(payload)) {
    errors.push("payload must be a plain object");
    return errors;
  }

  if (eventType === "morning_brief") {
    const summary = payload.summary;
    if (!isPlainObject(summary)) {
      errors.push("morning_brief payload.summary must be a plain object");
    } else {
      for (const field of ["readyForReview", "publishingToday", "publishingTomorrow"] as const) {
        if (typeof summary[field] !== "number") {
          errors.push(`morning_brief payload.summary.${field} must be a number`);
        }
      }
    }
    if (typeof payload.reviewUrl !== "string" || payload.reviewUrl.trim().length === 0) {
      errors.push("morning_brief payload.reviewUrl must be a non-empty string");
    }
  }

  // Never contains a token, signed URL, or full caption -- this check is
  // deliberately shallow (top-level key names only, not a recursive
  // secret-scanner) matching the same discipline every event-detail
  // writer in this codebase already follows structurally (by simply
  // never having a field for one), not by pattern-matching after the
  // fact.
  const forbiddenKeys = ["token", "accessToken", "access_token", "signedUrl", "signed_url", "caption"];
  for (const key of Object.keys(payload)) {
    if (forbiddenKeys.includes(key)) {
      errors.push(`payload must not include a "${key}" field`);
    }
  }

  return errors;
}

export type EnqueueOutboxParams = {
  tenantId: number;
  eventId: string;
  eventType: string;
  recipient: Record<string, unknown>;
  payload: Record<string, unknown>;
  dedupKey: string;
};

export type EnqueueOutboxResult =
  | { outcome: "enqueued"; outboxId: number }
  | { outcome: "duplicate" };

type DbOrClient = Pick<typeof db, "query">;

// Transaction-safe: takes an executor (a plain db.query-shaped object OR
// a PoolClient already inside the caller's own transaction), so a caller
// that wants the enqueue to commit-or-rollback atomically with some other
// write can pass its own client. Idempotent via the SAME
// ON-CONFLICT-DO-NOTHING + (tenant_id, dedup_key) UNIQUE-constraint
// pattern notifications.ts uses -- one mechanism, reused, rather than a
// second ad-hoc idempotency scheme for this table.
export async function enqueueOutboxEvent(
  executor: DbOrClient,
  params: EnqueueOutboxParams,
): Promise<EnqueueOutboxResult> {
  const errors = validateOutboxPayload(params.eventType, params.recipient, params.payload);

  if (errors.length > 0) {
    throw new OutboxValidationError(errors);
  }

  const inserted = await executor.query<{ id: string }>(
    `
      INSERT INTO notification_outbox (tenant_id, event_id, event_type, recipient, payload, dedup_key)
      VALUES ($1, $2, $3, $4::jsonb, $5::jsonb, $6)
      ON CONFLICT (tenant_id, dedup_key) DO NOTHING
      RETURNING id;
    `,
    [
      params.tenantId,
      params.eventId,
      params.eventType,
      JSON.stringify(params.recipient),
      JSON.stringify(params.payload),
      params.dedupKey,
    ],
  );

  if (inserted.rows.length === 0) {
    return { outcome: "duplicate" };
  }

  const outboxId = Number(inserted.rows[0].id);

  await executor.query(
    `INSERT INTO notification_outbox_events (outbox_id, tenant_id, event_type, detail) VALUES ($1, $2, 'enqueued', $3::jsonb);`,
    [outboxId, params.tenantId, JSON.stringify({ eventId: params.eventId })],
  );

  return { outcome: "enqueued", outboxId };
}

export type OutboxPreview = {
  valid: boolean;
  errors: string[];
  wouldConflict: boolean;
};

// Genuine dry-run: validates the payload and checks for an existing
// dedup_key collision via a plain SELECT -- never an INSERT, never a
// write of any kind, so this is safe to call as often as needed to
// inspect what a real enqueue WOULD do without ever creating a row.
export async function previewOutboxEnqueue(
  tenantId: number,
  params: { eventType: string; recipient: unknown; payload: unknown; dedupKey: string },
): Promise<OutboxPreview> {
  const errors = validateOutboxPayload(params.eventType, params.recipient, params.payload);

  const existing = await db.query<{ id: string }>(
    `SELECT id FROM notification_outbox WHERE tenant_id = $1 AND dedup_key = $2;`,
    [tenantId, params.dedupKey],
  );

  return {
    valid: errors.length === 0,
    errors,
    wouldConflict: existing.rows.length > 0,
  };
}

export type OutboxCancelResult = "cancelled" | "already_terminal" | "not_found";

export async function cancelOutboxEntry(
  tenantId: number,
  outboxId: number,
  reason: string,
): Promise<OutboxCancelResult> {
  const existing = await db.query<{ status: string }>(
    `SELECT status FROM notification_outbox WHERE tenant_id = $1 AND id = $2;`,
    [tenantId, outboxId],
  );

  const row = existing.rows[0];

  if (!row) {
    return "not_found";
  }

  if (row.status === "delivered" || row.status === "cancelled") {
    return "already_terminal";
  }

  const updated = await db.query(
    `UPDATE notification_outbox SET status = 'cancelled', updated_at = NOW() WHERE tenant_id = $1 AND id = $2 AND status = $3;`,
    [tenantId, outboxId, row.status],
  );

  if ((updated.rowCount ?? 0) > 0) {
    await db.query(
      `INSERT INTO notification_outbox_events (outbox_id, tenant_id, event_type, detail) VALUES ($1, $2, 'cancelled', $3::jsonb);`,
      [outboxId, tenantId, JSON.stringify({ reason })],
    );
  }

  return "cancelled";
}
