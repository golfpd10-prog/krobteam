BEGIN;

-- Studio 8-item fix pass, item #7 (ledger clarity only -- the full
-- Generation Job System is deferred to a separate follow-up per Owner
-- decision, 2026-08-19). Every current deductCredits()/addCredits() call
-- site (src/lib/credits.ts) always passed reference_id=NULL and never had
-- a way to record a human-readable reason or prevent a duplicate
-- charge/refund -- these three columns close that gap without requiring
-- the job table this same pass explicitly does NOT build yet.
--
-- idempotency_key is nullable + UNIQUE (Postgres allows any number of
-- NULL values under a UNIQUE constraint -- only non-null duplicates are
-- rejected), so every pre-existing row (all of which have no key) is
-- unaffected. Callers that want protection against a duplicate charge/
-- refund pass a key (see credits.ts's own comment on how); callers that
-- don't are unaffected, same as before this migration.
ALTER TABLE credit_transactions
  ADD COLUMN IF NOT EXISTS reason TEXT,
  ADD COLUMN IF NOT EXISTS idempotency_key TEXT;

ALTER TABLE credit_transactions
  ADD CONSTRAINT credit_transactions_idempotency_key_unique UNIQUE (idempotency_key);

-- Additive only -- every existing type value stays valid, 'generation_refund'
-- is new. Deliberately NOT a generic 'generation_charge' replacing the
-- existing granular charge types (studio_image/studio_video/
-- studio_character_sheet/studio_story): those already identify what was
-- charged more precisely than a generic label would, so keeping them is a
-- strict improvement over homogenizing them. Refunds, on the other hand,
-- previously had no distinct type at all (always 'manual_adjustment',
-- indistinguishable from an actual manual balance correction by a human)
-- -- generation_refund fixes exactly that ambiguity, per Owner's Policy A
-- decision (2026-08-19): provider/generation failure -> full refund,
-- always tagged this way now instead of silently as 'manual_adjustment'.
ALTER TABLE credit_transactions DROP CONSTRAINT credit_transactions_type_check;

ALTER TABLE credit_transactions ADD CONSTRAINT credit_transactions_type_check CHECK (
  type IN (
    'studio_image', 'studio_video', 'studio_edit', 'topup', 'manual_adjustment',
    'studio_character_sheet', 'studio_story', 'generation_refund'
  )
);

COMMENT ON COLUMN credit_transactions.reason IS
  'Human-readable explanation for this ledger entry (e.g. "Veo generation failed: <error>"). NULL for rows written before this column existed.';
COMMENT ON COLUMN credit_transactions.idempotency_key IS
  'Caller-supplied key preventing this exact charge/refund from being recorded twice (UNIQUE constraint enforces it at the DB level, not just app logic) -- see DuplicateCreditTransactionError in src/lib/credits.ts. NULL for rows written before this column existed or by callers that did not supply one.';

COMMIT;
