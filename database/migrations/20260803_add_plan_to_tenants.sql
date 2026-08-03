BEGIN;

ALTER TABLE tenants
  ADD COLUMN IF NOT EXISTS plan VARCHAR(10) NOT NULL DEFAULT 'starter';

ALTER TABLE tenants
  ADD CONSTRAINT tenants_plan_check CHECK (
    plan IN ('starter', 'growth', 'business')
  );

COMMENT ON COLUMN tenants.plan IS
  'Which department set this tenant has unlocked (see credits-packages-mockup.jsx: starter=[studio], growth=[studio,marketing], business=[studio,marketing,marketplace]). Updated by src/app/api/app/billing/topup/verify-slip/route.ts on a verified package payment. All tenants start on starter (free) -- no enforcement of department access based on this column exists yet, this only tracks/bills the plan for now.';

COMMIT;
