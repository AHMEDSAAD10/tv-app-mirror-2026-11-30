# Cloud deploy runbook (P3)

Everything runs on a rented machine in a datacenter. Your laptop only needs a
browser and `git push`. Close the laptop — the app keeps running.

```
you (browser + git)
   |
 GitHub  --- Actions: test -> build image -> deploy --->  the cloud machine
                                                            |  Docker Compose
                                                            |  serve.js + wsproxy.js
                                                            |  Caddy (TLS)  Postgres
   your domain  ->  Cloudflare  ->  Caddy  ->  app:8288
```

## 1. Which service and why

| Need | Service | Why |
|---|---|---|
| The machine | **Oracle Cloud "Always Free"** — Ampere ARM, up to 4 vCPU / 24 GB, always on, $0 | strongest free always-on box; full control |
| | *or* **Fly.io** (~$5/mo) | zero OS admin; `fly deploy`; choose this if you want the least work |
| TLS + CDN + WebSocket | **Cloudflare** (free) | not a host — the front door in front of the machine |
| Database | **Postgres** (in the box, or Neon/Supabase managed) | many users; a network DB |
| Code + deploy | **GitHub + Actions** | your control room |

**Cloudflare is not a host.** It cannot run `serve.js` or the WebSocket. It sits
in front of the machine that does. **Oracle/Fly is a host; Cloudflare is the
edge.**

### Why Oracle/Cloudflare over `fly deploy` first

- `fly deploy` = managed container host. Fast, no OS. Costs money.
- Oracle Always Free = a real always-on VM, free forever, strongest hardware in
  the free tier. Costs you some admin (Docker makes it small).
- Cloudflare = always in front, either way. Free TLS + CDN + WebSocket.

Pick **Oracle** for strength at $0, **Fly** for zero admin. The Docker image is
identical, so switching later is a config change.

## 2. One-time setup

1. **GitHub repo.** From the project folder:
   ```bash
   cd "_captures/tv-app-mirror-dataonly"
   git init && git add . && git commit -m "initial"
   git branch -M main
   git remote add origin git@github.com:YOU/tv-cloud.git
   git push -u origin main
   ```
   `.gitignore` keeps databases, backups and logs out of the repo.

2. **Oracle VM.** Create an Ampere ARM instance (Ubuntu 22.04). Open ports
   **80** and **443** in the security list. SSH in and install Docker:
   ```bash
   curl -fsSL https://get.docker.com | sh
   sudo usermod -aG docker $USER && newgrp docker
   ```

3. **Put the project on the VM.**
   ```bash
   sudo mkdir -p /opt/tv && sudo chown $USER /opt/tv
   git clone git@github.com:YOU/tv-cloud.git /opt/tv
   cd /opt/tv/deploy
   cp .env.example .env      # edit DOMAIN, POSTGRES_PASSWORD
   ```

4. **DNS + Cloudflare.** Point your domain's A record at the VM's public IP.
   Add the domain to Cloudflare (proxy ON) to get free TLS + CDN + WebSocket.
   Set `DOMAIN` in `.env` to that hostname.

5. **Start it.**
   ```bash
   cd /opt/tv/deploy
   docker compose up -d --build
   docker compose logs -f app
   ```

6. **CI/CD.** In GitHub: Settings → Secrets and variables → Actions:
   - Variable `DEPLOY_ENABLED = true`
   - Secrets `DEPLOY_HOST` (VM IP), `DEPLOY_USER`, `DEPLOY_SSH_KEY` (a deploy key
     whose public half is in the VM's `~/.ssh/authorized_keys`).
   Then every push to `main` tests, builds and deploys.

## 3. Day-to-day (you are a normal user)

- Fix a bug: edit the code (or GitHub's web editor) → commit → push → the fix
  ships itself in ~2 minutes.
- Watch it: GitHub → Actions (the deploy log) and the host dashboard.
- Use it: open `https://your-domain` in any browser, like any website.

## 4. Data and backups

- Today the app stores data in **SQLite** on the `app-data` volume (fine, and it
  persists across restarts). The `postgres` service is already running, ready for
  step 5.
- Backups, on the VM:
  ```bash
  docker compose exec app node tools/backup-db.mjs
  ```
  Put that on a cron/timer. Managed Postgres gives automatic backups instead.

## 5. The one code change still open

`app-local/db/index.js` is synchronous SQLite. Postgres (`pg`) is asynchronous.
To move the data to Postgres: write `app-local/db/pg.js` behind the same
interface, make the repository methods async, add `await` at the call sites, and
set `DATABASE_URL`. The schema and the migration are already built and tested
(`app-local/db/schema.postgres.sql`, `tools/db-to-postgres.mjs`,
`tools/p3-check.mjs`). Until then the app runs on SQLite inside the same box.

## 6. Fly.io alternative (no OS admin)

```bash
fly launch --no-deploy        # writes fly.toml
fly postgres create
fly postgres attach <name>    # sets DATABASE_URL
fly deploy
fly certs add your-domain
```
Cloudflare still goes in front. Same Docker image.

## 7. Before a public launch (not code)

- **TradingView bundles/UI/data cannot ship.** A public product is your own
  implementation; the mirror is the private spec. `PLATFORM-PLAN.md` §13.
- **PineTS is AGPL-3.0** — offer source, buy a licence, or swap the engine.
- **Market data** is licensed to the buyer, not reshipped by you.
