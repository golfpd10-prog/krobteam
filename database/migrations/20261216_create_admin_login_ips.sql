BEGIN;

-- Admin login IPs seen in the last 30 days (2026-12-16), for the "admin
-- login from a new IP" email alert in POST /api/auth/login.
--
-- Only an HMAC-SHA256 of the IP is stored (key: LOGIN_IP_HASH_SECRET, never
-- in the DB), so the table alone can't be reversed to IP addresses even by
-- brute-forcing the IPv4 space. Rows not seen for 30 days are deleted by the
-- login route itself, so "not in this table" == "not seen in 30 days".
--
-- Rollback: DROP TABLE IF EXISTS admin_login_ips;
CREATE TABLE IF NOT EXISTS admin_login_ips (
  user_id        BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  ip_hash        TEXT NOT NULL CHECK (ip_hash ~ '^[0-9a-f]{64}$'),
  first_seen_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, ip_hash)
);

COMMENT ON TABLE admin_login_ips IS
  'HMAC of admin login IPs seen in the last 30 days (new-IP login alert). No raw IPs.';

COMMIT;
