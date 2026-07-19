BEGIN;

-- Human login accounts for this admin app itself (owner vs admin role) --
-- distinct from `managers` (internal AI "employee" records) and unrelated
-- to n8n's own "user" table living in this shared database.
CREATE TABLE users (
  id BIGSERIAL PRIMARY KEY,

  email TEXT NOT NULL UNIQUE,

  password_hash TEXT NOT NULL,

  role TEXT NOT NULL
    CHECK (role IN ('owner', 'admin')),

  -- Required for 'owner' (one Owner account scopes to exactly one shop),
  -- must be null for 'admin' (Goblin AI staff aren't scoped to a tenant).
  tenant_id BIGINT REFERENCES tenants(id),

  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'disabled')),

  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT users_role_tenant_check CHECK (
    (role = 'owner' AND tenant_id IS NOT NULL) OR
    (role = 'admin' AND tenant_id IS NULL)
  )
);

CREATE INDEX users_tenant_id_idx ON users(tenant_id);
CREATE INDEX users_role_idx ON users(role);

-- Server-side session store, looked up by proxy.ts on every gated request
-- (Next.js 16 Proxy runs on the Node.js runtime, so a DB-backed session is
-- viable here -- no Edge-runtime restriction to work around).
CREATE TABLE user_sessions (
  id BIGSERIAL PRIMARY KEY,

  -- SHA-256 of the random token issued in the session cookie -- the raw
  -- token is never persisted, so a DB read alone can't be replayed as a
  -- valid session cookie.
  token_hash TEXT NOT NULL UNIQUE,

  user_id BIGINT NOT NULL
    REFERENCES users(id)
    ON DELETE CASCADE,

  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX user_sessions_token_hash_idx ON user_sessions(token_hash);
CREATE INDEX user_sessions_user_id_idx ON user_sessions(user_id);

COMMENT ON TABLE users IS
  'Login accounts for this admin app (owner vs admin role). Not the same as managers (AI employee records) or n8n''s own "user" table in this shared database.';

COMMENT ON TABLE user_sessions IS
  'Server-side session store for users.id. token_hash is SHA-256 of the cookie token; the raw token is never persisted.';

COMMIT;
