-- Resolve the Marketing-vs-Growth open decision (product-bible/04-department-structure.md,
-- ADR-006-marketing-first-strategy.md): Khaohom is relabeled from Growth Manager to
-- Marketing Manager. No schema change -- Department is still collapsed into
-- managers.role at this stage (see docs/database/02-departments-and-teams.md).
-- Idempotent: safe to re-run.

UPDATE managers
SET role = 'Marketing Manager',
    updated_at = NOW()
FROM tenants
WHERE managers.tenant_id = tenants.id
  AND tenants.tenant_id = 'goblin_demo'
  AND managers.name = 'Khaohom'
  AND managers.role <> 'Marketing Manager';
