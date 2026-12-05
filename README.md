# Home Dashboard + Common Auth Gate

Home-server landing dashboard and shared sign-in gate: per-user app tiles, live status, admin management of who may open which app (Cloudflare Access sync).

- **Port:** 8300 (localhost only) &nbsp; **Health:** `http://127.0.0.1:8300/health`
- **Stack:** Node 22 (no framework, ES modules), static PWA front end in `src/public`, runs in `node:22-alpine`.

## Quick start

```bash
git clone https://github.com/vishalprakash5909/home-dashboard.git <DRIVE>/apps/8300-dashboard
cd <DRIVE>/apps/8300-dashboard
cp .env.example .env      # fill the placeholders (no secrets in this file)
docker compose up -d
```

Full steps, dependencies and database setup: [docs/SETUP.md](docs/SETUP.md).

## Configuration

CF_ACCESS_TOKEN / CF_API_TOKEN (Cloudflare API tokens, optional: without them Management is read-only), TELEGRAM_BOT_TOKEN + TELEGRAM_CHAT_ID (optional access-request alerts), SYSMETRICS_DIR. Inject secrets from a vault at start time; never put them in `.env`.

Secrets are never stored in this repository. Inject them at start time from a vault or your shell environment.

## Database

None. State is files: `users.yaml` (who can open what) and `compiled/access.json`, plus `requests.json` for access requests. No migrations.

## Tests

`node --test test/` (gate tests)

## Using this repo with Claude

Open the folder in Claude Code. [CLAUDE.md](CLAUDE.md) tells it how the app is built, how to run and test it, and what it must never commit.

Detailed guide PDF(s) are in [`docs/`](docs/).

> Port 8300 binds to 127.0.0.1 only; expose it through a Cloudflare tunnel with Cloudflare Access in front.
