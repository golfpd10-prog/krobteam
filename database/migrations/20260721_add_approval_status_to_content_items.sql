BEGIN;

-- Phase 2 per-card review (Owner Mode redesign): each content_items row is
-- now "one card" the Owner approves individually (caption + whatever
-- image/video plan shares its sequence) instead of one Approve/Reject pair
-- for the whole batch. approval_status is separate from the existing
-- status column (generated/revision_requested/revising/revised/
-- revision_failed, which tracks in-flight AI work) -- this tracks only
-- whether the Owner has personally signed off on this exact content.
ALTER TABLE content_items
  ADD COLUMN IF NOT EXISTS approval_status VARCHAR(20)
    NOT NULL DEFAULT 'pending';

ALTER TABLE content_items
  DROP CONSTRAINT IF EXISTS content_items_approval_status_check;

ALTER TABLE content_items
  ADD CONSTRAINT content_items_approval_status_check
  CHECK (approval_status IN ('pending', 'approved'));

COMMENT ON COLUMN content_items.approval_status IS
  'Owner sign-off per card, independent of status (which tracks AI revision progress). Resets to pending whenever this card''s caption, image, or video changes for any reason -- an approval is only ever valid for the exact content it was given for.';

COMMIT;
