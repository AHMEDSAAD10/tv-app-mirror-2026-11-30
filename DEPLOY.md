# Deploy runbook (P3)

How the local mirror moves to a real cloud host. Nothing here changes the
mirror. Everything below is either already built or a decision to make.

## 0. What P3 delivers

| Piece | State |
|---|---|
| Portable Postgres schema | **built** — `app-local/db/schema.postgres.sql` (1:1 with `schema.sql`) |
| SQLite -> Postgres migration | **built** — `tools/db-to-postgres.mjs` |
| Backup / restore | **built** — `tools/backup-db.mjs` |
| Deploy prep check | **built** — `tools/p3-check.mjs` (no Postgres needed) |
| A host + Postgres + object storage + HTTPS + CDN | **to decide** (needs you) |

## 1. Prove the prep locally (no server)

```powershell
cd "C:\Users\Trading\Documents\Default Project\_captures\tv-app-mirror-dataonly"
node tools/p3-check.mjs     # schema parity + migration + backup, exit 0 = pass
```

## 2. Back up before anything

```powershell
node tools/backup-db.mjs            # data/cloud.db -> backups/cloud-<timestamp>.db
node tools/backup-db.mjs --list
node tools/backup-db.mjs --restore backups/cloud-YYYYMMDD-HHMMSS.db
```

`VACUUM INTO` writes one consistent file, so this is safe while the mirror runs.

## 3. Move the data to Postgres

```bash
psql "$DATABASE_URL" -f app-local/db/schema.postgres.sql   # create tables + indexes
node tools/db-to-postgres.mjs                              # data/cloud-postgres.sql
psql "$DATABASE_URL" -f data/cloud-postgres.sql            # load (idempotent)
```

The dump is FK-safe (parent tables first) and idempotent (`ON CONFLICT DO NOTHING`),
so re-running it never duplicates a row.

## 4. Point the app at Postgres

Today `app-local/db/index.js` is the **only** module that talks SQL, and it uses
`node:sqlite`. Postgres needs a second implementation of the same interface
(`users`, `sessions`, `resources`, `scripts`, `script_versions`, `drawings`,
`blobs`, `meta`, `stats`), selected by `DATABASE_URL`. That is the one code
change P3 still needs; the API and every caller stay untouched.

## 5. The rest of a deploy (decisions + config)

| Need | Choice to make | Notes |
|---|---|---|
| Host | a small VM or a PaaS | must allow a long-lived Node process + a WebSocket proxy (the data feed) |
| App secrets | `DATABASE_URL`, session settings | never commit; use the host's secret store |
| HTTPS (TLS) | terminate at the host/proxy | then set the session cookie `Secure` (today it is `SameSite=Lax` only) |
| Reverse proxy | nginx/Caddy | must pass WebSocket upgrade for the feed |
| Object storage | S3-compatible for `blobs` | big payloads move out of Postgres to a bucket + `storage_key` |
| CDN | content-hashed bundles | `serve.js` already serves the emulated TV bundles |

## 6. Hardening that pairs with a public host

- Login throttling / lockout (not in P2).
- Unique index on `users.email` (only `username` is unique today).
- Automated backups on a schedule (the tool is here; a cron/timer is not).
- Log rotation and a health check against `/api/cloud/v1/health`.

## 7. Licensing before a public launch (from `PLATFORM-PLAN.md`)

- **PineTS is AGPL-3.0** — offer source, buy a licence, or swap the engine.
- **TradingView bundles/UI/data cannot ship.** A public product is your own
  implementation, built using the mirror as the spec.
- **Market data** is licensed to the buyer, not shipped by you.
