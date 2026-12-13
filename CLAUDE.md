# CLAUDE.md: Home Dashboard + Common Auth Gate

Guidance for Claude (or any AI/code assistant) working in this repo.

## What this is
Home-server landing dashboard and shared sign-in gate: per-user app tiles, live status, admin management of who may open which app (Cloudflare Access sync).

## Stack and layout
Node 22 (no framework, ES modules), static PWA front end in `src/public`, runs in `node:22-alpine`.
- `compose.yaml` runs it (port 8300, bound to 127.0.0.1). `src/` holds the code. `docs/` holds guides (PDFs, plans).
- `.env.example` lists every setting; the real `.env` is git-ignored.

## Commands
- Run: `docker compose up -d`
- Health: `http://127.0.0.1:8300/health`
- Tests: `node --test test/` (gate tests)
- Install: No npm install for the app itself (zero dependencies). The mounted access library (`security/access`: `users.yaml`, `lib.mjs`, `compiled/access.json`) is provided by the surrounding home-server repo/drive; see `docs/SETUP.md`.

## Data and database
None. State is files: `users.yaml` (who can open what) and `compiled/access.json`, plus `requests.json` for access requests. No migrations.

## Rules (this repo is public or may become public)
1. Never commit secrets, tokens, `.env`, databases, dumps, media, personal documents, real emails or phone numbers. Use `example.com` placeholders.
2. Secrets are injected at runtime from a vault or the shell; never echo, log or hard-code them.
3. Keep ports bound to `127.0.0.1`; public access goes through a tunnel with a login (Cloudflare Access).
4. Docker bind mounts use the real drive path via `${VOL1}`.
5. When you change behaviour, update this file, `README.md`, `docs/SETUP.md` and `.env.example` in the same change.
6. Run a secret scan (for example `gitleaks git --staged`) before every commit.
7. Port 8300 binds to 127.0.0.1 only; expose it through a Cloudflare tunnel with Cloudflare Access in front.

## Vini bubble
src/vini/ serves the shared chat bubble (/__vini/*). Rules: app and access are decided server-side from Host + verified identity; admin-scope apps give non-admins guide-only mode (no page text); the model has no tools; never log message text. Keep test/vini.test.mjs green. Config + guides live outside the repo in monitoring/app-chat/vini (apps.json, guides/*.md).
