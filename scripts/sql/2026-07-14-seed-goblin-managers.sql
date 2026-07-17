-- Seed the fixed Goblin AI manager roster onto the goblin_demo tenant.
-- Additive/idempotent only (upsert on the existing managers.(tenant_id, name)
-- unique constraint) -- no schema change.

INSERT INTO managers (tenant_id, name, role)
SELECT tenants.id, roster.name, roster.role
FROM tenants
CROSS JOIN (
  VALUES
    ('North', 'Development Manager'),
    ('Tiger', 'Revenue Manager'),
    ('Khaohom', 'Growth Manager'),
    ('May', 'Accounting Manager')
) AS roster(name, role)
WHERE tenants.tenant_id = 'goblin_demo'
ON CONFLICT (tenant_id, name)
DO UPDATE SET
  role = EXCLUDED.role,
  status = 'active',
  updated_at = NOW();
