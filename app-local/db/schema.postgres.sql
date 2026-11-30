-- Cloud-shaped schema — Postgres edition (P3).
--
-- 1:1 with schema.sql (SQLite). Same tables, same columns, same index names,
-- so the two stay in step and a dump maps cleanly. Type mapping:
--   SQLite TEXT    -> TEXT
--   SQLite INTEGER -> BIGINT   (timestamps are Unix milliseconds)
--   SQLite BLOB    -> BYTEA
--   JSON columns   -> JSONB    (resources.data, script_versions.metainfo, drawings.data)
--
-- The SQLite-only PRAGMAs are gone: Postgres enforces foreign keys by default.
-- Run once per database:  psql "$DATABASE_URL" -f schema.postgres.sql

CREATE TABLE IF NOT EXISTS schema_meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id            TEXT PRIMARY KEY,
  username      TEXT NOT NULL UNIQUE,
  email         TEXT,
  password_hash TEXT,
  created_at    BIGINT NOT NULL,
  deleted_at    BIGINT
);

CREATE TABLE IF NOT EXISTS sessions (
  token      TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at BIGINT NOT NULL,
  expires_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);

CREATE TABLE IF NOT EXISTS resources (
  id          TEXT PRIMARY KEY,
  owner_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type        TEXT NOT NULL,
  external_id TEXT,
  name        TEXT,
  data        JSONB NOT NULL DEFAULT '{}'::jsonb,
  version     INTEGER NOT NULL DEFAULT 1,
  created_at  BIGINT NOT NULL,
  updated_at  BIGINT NOT NULL,
  deleted_at  BIGINT
);
CREATE UNIQUE INDEX IF NOT EXISTS resources_owner_type_ext
  ON resources(owner_id, type, external_id) WHERE external_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS resources_owner_type
  ON resources(owner_id, type, updated_at DESC);

CREATE TABLE IF NOT EXISTS scripts (
  id             TEXT PRIMARY KEY,
  owner_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  script_id_part TEXT NOT NULL,
  name           TEXT NOT NULL,
  title          TEXT,
  kind           TEXT,
  created_at     BIGINT NOT NULL,
  updated_at     BIGINT NOT NULL,
  deleted_at     BIGINT
);
CREATE UNIQUE INDEX IF NOT EXISTS scripts_owner_part
  ON scripts(owner_id, script_id_part);

CREATE TABLE IF NOT EXISTS script_versions (
  id         TEXT PRIMARY KEY,
  script_id  TEXT NOT NULL REFERENCES scripts(id) ON DELETE CASCADE,
  version    TEXT NOT NULL,
  source     TEXT NOT NULL DEFAULT '',
  metainfo   JSONB,
  created_at BIGINT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS script_versions_script_version
  ON script_versions(script_id, version);

CREATE TABLE IF NOT EXISTS drawings (
  id          TEXT PRIMARY KEY,
  owner_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  layout_id   TEXT,
  storage_key TEXT,
  symbol      TEXT,
  data        JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at  BIGINT NOT NULL,
  deleted_at  BIGINT
);
CREATE UNIQUE INDEX IF NOT EXISTS drawings_owner_key
  ON drawings(owner_id, storage_key) WHERE storage_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS drawings_owner_layout
  ON drawings(owner_id, layout_id);

CREATE TABLE IF NOT EXISTS blobs (
  id          TEXT PRIMARY KEY,
  owner_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  mime        TEXT,
  bytes       BYTEA,
  storage_key TEXT,
  created_at  BIGINT NOT NULL
);

INSERT INTO schema_meta(key, value) VALUES ('version', '1')
  ON CONFLICT(key) DO NOTHING;
