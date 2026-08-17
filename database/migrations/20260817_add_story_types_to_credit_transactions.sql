BEGIN;

ALTER TABLE credit_transactions DROP CONSTRAINT credit_transactions_type_check;

ALTER TABLE credit_transactions ADD CONSTRAINT credit_transactions_type_check CHECK (
  type IN (
    'studio_image', 'studio_video', 'studio_edit', 'topup', 'manual_adjustment',
    'studio_character_sheet', 'studio_story'
  )
);

COMMIT;
