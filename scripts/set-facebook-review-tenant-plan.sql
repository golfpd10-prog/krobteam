-- One-off data fix, part of this round's plan-based menu-visibility
-- deployment checklist (2026-08-23) -- run this AFTER (or as part of the
-- same maintenance window as) deploying the plan-access.ts change that
-- makes tenants.plan actually gate the sidebar/menus.
--
-- tenant id=27 ("Facebook Review Test", tenant_id='facebook-review-test')
-- is the tenant Facebook/Instagram App Review reviewers log into --
-- currently plan='starter'. Under the new gating rules, starter only
-- sees Studio + Company + Billing, which would hide Publishing and
-- Marketing (the FB/IG-permission-dependent screens reviewers need to
-- see) and could jeopardize the pending App Review. Move it to
-- 'business' so it keeps seeing every menu, matching its pre-existing
-- (already unrestricted) behavior.
--
-- Confirmed via direct query (2026-08-23) this is the only tenant of the
-- 5 total in the system that needs this treatment -- the other 4 are
-- either already 'business' (id=13, KrobTeam QA Test) or are fine
-- staying/starting on 'starter' (id=1, 25, 26 -- internal demo/QA
-- tenants, not reviewer-facing).

UPDATE tenants
SET plan = 'business', updated_at = NOW()
WHERE id = 27
  AND tenant_id = 'facebook-review-test'
RETURNING id, tenant_name, tenant_id, plan;

-- Rollback (only if this tenant should go back to being restricted --
-- not expected while Facebook App Review is active):
--
--   UPDATE tenants SET plan = 'starter', updated_at = NOW() WHERE id = 27;
