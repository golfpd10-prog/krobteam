BEGIN;

-- Contact-form leads from the agency site (krobteam.com "/", the static
-- site under /var/www/krobteam/site), posted to POST /api/public/leads and
-- managed at /dashboard/leads (admin only). Plan approved 2026-12-11.
--
-- No tenant_id: these are the agency's own prospects, not any tenant's
-- data -- only platform admins ever read them.
--
-- consent_at is the SERVER's time of the accepted request, never a
-- client-supplied timestamp. updated_at is set by the app on every UPDATE
-- (this project uses no triggers). The visitor's IP is deliberately NOT
-- stored -- it's only used in memory for rate limiting (data minimisation).
--
-- Retention (privacy policy, 2026-12-15): kept no longer than 2 years from
-- the last contact unless the person becomes a customer.
--
-- Rollback: DROP TABLE IF EXISTS leads;  (export first if real leads exist)
CREATE TABLE IF NOT EXISTS leads (
  id             BIGSERIAL PRIMARY KEY,
  name           TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  phone          TEXT NOT NULL CHECK (char_length(phone) BETWEEN 9 AND 32),
  business_type  TEXT CHECK (char_length(business_type) <= 120),
  services       TEXT[] NOT NULL DEFAULT '{}' CHECK (cardinality(services) <= 10),
  brief          TEXT CHECK (char_length(brief) <= 1200),
  consent_given  BOOLEAN NOT NULL CHECK (consent_given = TRUE),
  consent_at     TIMESTAMPTZ NOT NULL,
  utm_source     TEXT CHECK (char_length(utm_source) <= 100),
  utm_medium     TEXT CHECK (char_length(utm_medium) <= 100),
  utm_campaign   TEXT CHECK (char_length(utm_campaign) <= 100),
  referrer       TEXT CHECK (char_length(referrer) <= 500),
  landing_page   TEXT CHECK (char_length(landing_page) <= 500),
  status         TEXT NOT NULL DEFAULT 'new'
                 CHECK (status IN ('new', 'contacted', 'quoted', 'won', 'lost')),
  notes          TEXT CHECK (char_length(notes) <= 5000),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS leads_created_at_idx ON leads (created_at DESC);
CREATE INDEX IF NOT EXISTS leads_status_created_at_idx ON leads (status, created_at DESC);

COMMENT ON TABLE leads IS
  'Agency-site contact form submissions (POST /api/public/leads). Not tenant data; admin-only.';
COMMENT ON COLUMN leads.consent_at IS
  'Server time the request carrying consent=true was accepted.';

COMMIT;
