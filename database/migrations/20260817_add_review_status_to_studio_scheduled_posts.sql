BEGIN;

-- UX audit Phase 1C (2026-08-17): Agenda CMO's 5-tab review-workflow ask
-- (รอตรวจ/อนุมัติแล้ว·ตั้งเวลา/เผยแพร่แล้ว/มีปัญหา -- อนุมัติแล้ว and ตั้งเวลา
-- merged into one tab per Owner decision, since every row already has a
-- scheduled_at from creation and nothing distinguishes "approved" from
-- "scheduled" today). This is the only new schema needed -- เผยแพร่แล้ว/
-- มีปัญหา are derived at read time by fuzzy-matching against
-- publishing_jobs (no FK; see AgendaCmoView.tsx's matcher), same
-- UI-layer-only approach the 2026-08-10 calendar merge used, not a new
-- table relationship.
--
-- Default 'approved', not 'pending' -- every row that exists before this
-- migration was already scheduled through the old flow with no review
-- step, so defaulting them to 'pending' would suddenly hide every
-- existing scheduled post behind a review gate nobody asked for. Only
-- rows created after this ships (if the create flow starts setting
-- 'pending' explicitly) will ever start in a pending state.
ALTER TABLE studio_scheduled_posts
  ADD COLUMN IF NOT EXISTS review_status TEXT NOT NULL DEFAULT 'approved';

ALTER TABLE studio_scheduled_posts
  ADD CONSTRAINT studio_scheduled_posts_review_status_check
  CHECK (review_status IN ('pending', 'approved'));

COMMENT ON COLUMN studio_scheduled_posts.review_status IS
  'Agenda CMO review gate -- "pending" = awaiting Owner review (รอตรวจ tab), "approved" = cleared (อนุมัติแล้ว·ตั้งเวลา tab, unless a matched publishing_jobs row moves it to เผยแพร่แล้ว/มีปัญหา at read time). Defaults to approved so existing rows are unaffected.';

COMMIT;
