BEGIN;

-- Agenda CMO auto-publish worker, Round 7 (2026-08-30): in-app
-- notifications + a Notification Outbox for a future LINE OA/n8n
-- integration. Genuinely new domain -- confirmed via direct grep before
-- this round started: no notification concept of any kind exists
-- anywhere in this codebase yet (the plan doc's own §1 survey said the
-- same thing back at Round 1).
--
-- Recipient scope is tenant_id, not a specific user_id -- notifications
-- broadcast to whichever owner-role user(s) of that tenant are looking,
-- with ONE shared read_at (whoever marks it read, marks it read for the
-- whole tenant). Matches the exact field list this round's own
-- requirement specifies (a single read_at column, not a per-user
-- junction table) and matches how every other feature in this codebase
-- already treats "the tenant's Owner" as one unit rather than tracking
-- per-individual state.
CREATE TABLE IF NOT EXISTS notifications (
  id BIGSERIAL PRIMARY KEY,
  tenant_id BIGINT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,

  -- The underlying system fact (e.g. 'schedule_published',
  -- 'schedule_needs_review') -- see notification-events.ts for the full
  -- list and the event_type -> {severity, title, message} mapping.
  -- Deliberately NOT a CHECK-constrained enum here (unlike
  -- scheduled_post_events.event_type) -- the mapping module, not the
  -- database, is the single source of truth for which event types are
  -- valid, so adding a new one never needs a migration.
  event_type TEXT NOT NULL,
  severity TEXT NOT NULL
    CONSTRAINT notifications_severity_check
    CHECK (severity IN ('info', 'success', 'warning', 'critical')),

  -- title/message are the RENDERED display text, computed once at
  -- creation time from event_type + the triggering fact (never a live
  -- join at read time) -- this is the "separate the system event from
  -- the display message" requirement: event_type is what a future
  -- localization pass would key off of, title/message is what English
  -- happens to render to today.
  title TEXT NOT NULL,
  message TEXT NOT NULL,

  -- Where clicking this notification navigates -- always
  -- /app/agenda-cmo/{scheduled_post_id} for every schedule-related event
  -- this round produces (that page, built in Round 5, already does
  -- tenant-scoped lookup + notFound() for anything not owned by the
  -- session's tenant -- the exact "safe message, no cross-tenant leak"
  -- behavior this round's own requirement asks for, with no new code
  -- needed there).
  target_url TEXT,

  -- Nullable, ON DELETE SET NULL (not CASCADE) -- deliberately: a
  -- schedule being deleted/cancelled later must not destroy notification
  -- history that already rendered its own static title/message text.
  -- Same "must outlive its parent" reasoning as social_account_events'
  -- own relationship to social_accounts, applied here to a nullable FK
  -- instead of a plain unlinked BIGINT since a notification's reference
  -- is advisory (drives the deep link) rather than definitional.
  scheduled_post_id BIGINT REFERENCES studio_scheduled_posts(id) ON DELETE SET NULL,
  social_account_id BIGINT REFERENCES social_accounts(id) ON DELETE SET NULL,

  -- Non-secret structured context only -- never a token, signed URL, or
  -- full caption. See notification-events.ts's own comment for exactly
  -- what each event type puts here (ids, counts, short reason codes).
  metadata JSONB,

  -- Idempotency/dedup key -- see notifications.ts's own comment for how
  -- this is derived per event type (almost always tied to the specific
  -- scheduled_post_events.id or social_account_events.id that triggered
  -- it, so a genuinely NEW occurrence of the same event_type for the
  -- same schedule -- e.g. blocked-overdue after a reschedule -- gets its
  -- own distinct key, never collides with the earlier one).
  dedup_key TEXT NOT NULL,

  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  read_at TIMESTAMPTZ,

  CONSTRAINT notifications_tenant_dedup_key_unique UNIQUE (tenant_id, dedup_key)
);

CREATE INDEX IF NOT EXISTS notifications_tenant_created_at_idx
  ON notifications(tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS notifications_tenant_unread_idx
  ON notifications(tenant_id, read_at);

COMMENT ON TABLE notifications IS
  'Agenda CMO auto-publish worker, Round 7 (2026-08-30): in-app notifications, tenant-scoped (broadcast, single shared read_at). See src/lib/notification-events.ts for the event_type -> display-text mapping and src/lib/notifications.ts for the write/read API.';

-- =====================================================================
-- Notification Outbox -- schema/model only this round. Nothing in this
-- codebase ever calls the LINE Messaging API or posts to an n8n webhook
-- as a result of this table existing; enqueueOutboxEvent() (Round 7) is
-- a standalone, tested, transaction-safe INSERT with no delivery worker
-- reading from it yet. That worker, the real HTTP call, and the LINE OA
-- settings page are explicitly out of THIS round's scope, per your own
-- instruction.
-- =====================================================================
CREATE TABLE IF NOT EXISTS notification_outbox (
  id BIGSERIAL PRIMARY KEY,
  tenant_id BIGINT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,

  -- Caller-supplied external event id (e.g.
  -- "brief_20260812_company_123", matching the sample payload this
  -- round's own requirement gave) -- kept alongside dedup_key rather
  -- than replacing it: event_id is the OUTWARD-facing identifier a
  -- future LINE/n8n payload would carry, dedup_key is this table's own
  -- internal uniqueness scope (always tenant_id-qualified; event_id
  -- alone is not guaranteed globally unique the way dedup_key is
  -- enforced to be).
  event_id TEXT NOT NULL,
  event_type TEXT NOT NULL,

  -- {"line_user_id": "..."} shape today (matches the sample payload) --
  -- a plain JSONB rather than a dedicated column so a future recipient
  -- shape (a different channel entirely) doesn't need a migration.
  recipient JSONB NOT NULL,
  payload JSONB NOT NULL,

  status TEXT NOT NULL DEFAULT 'pending'
    CONSTRAINT notification_outbox_status_check
    CHECK (status IN ('pending', 'processing', 'delivered', 'failed', 'cancelled')),
  attempt_count INT NOT NULL DEFAULT 0
    CONSTRAINT notification_outbox_attempt_count_nonnegative_check CHECK (attempt_count >= 0),
  next_attempt_at TIMESTAMPTZ,
  last_error TEXT,

  dedup_key TEXT NOT NULL,

  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT notification_outbox_tenant_dedup_key_unique UNIQUE (tenant_id, dedup_key)
);

CREATE INDEX IF NOT EXISTS notification_outbox_status_next_attempt_at_idx
  ON notification_outbox(status, next_attempt_at);
CREATE INDEX IF NOT EXISTS notification_outbox_tenant_created_at_idx
  ON notification_outbox(tenant_id, created_at DESC);

COMMENT ON TABLE notification_outbox IS
  'Agenda CMO auto-publish worker, Round 7 (2026-08-30): schema/model for a future LINE OA/n8n delivery pipeline. No delivery worker exists yet -- rows are enqueued and stay pending indefinitely until a later round adds one. See src/lib/notification-outbox.ts.';

-- Lifecycle audit trail for the outbox, separate from notification_outbox's
-- own current-state columns -- same reasoning as scheduled_post_events
-- existing alongside studio_scheduled_posts.status. Only 'enqueued' and
-- 'cancelled' are reachable this round (no delivery attempt code exists
-- yet to produce 'processing'/'delivered'/'failed' transitions) -- the
-- other values are declared now so a later round's delivery worker
-- doesn't need its own migration just to start logging them.
CREATE TABLE IF NOT EXISTS notification_outbox_events (
  id BIGSERIAL PRIMARY KEY,
  outbox_id BIGINT NOT NULL REFERENCES notification_outbox(id) ON DELETE CASCADE,
  tenant_id BIGINT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL
    CONSTRAINT notification_outbox_events_event_type_check
    CHECK (event_type IN ('enqueued', 'processing_started', 'delivered', 'delivery_failed', 'cancelled')),
  detail JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS notification_outbox_events_outbox_id_idx
  ON notification_outbox_events(outbox_id);

COMMIT;

-- Rollback (verified against an isolated schema-only clone of the real
-- database, 2026-08-30 -- NOT applied to Production by this commit):
--
-- BEGIN;
-- DROP TABLE IF EXISTS notification_outbox_events;
-- DROP INDEX IF EXISTS notification_outbox_status_next_attempt_at_idx;
-- DROP INDEX IF EXISTS notification_outbox_tenant_created_at_idx;
-- DROP TABLE IF EXISTS notification_outbox;
-- DROP INDEX IF EXISTS notifications_tenant_created_at_idx;
-- DROP INDEX IF EXISTS notifications_tenant_unread_idx;
-- DROP TABLE IF EXISTS notifications;
-- COMMIT;
--
-- Safe at any point -- three purely additive new tables, nothing else
-- references them (no other existing table has an FK pointing INTO any
-- of these three).
