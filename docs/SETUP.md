# Setup guide: Home Dashboard + Common Auth Gate

## 1. Prerequisites
- Docker with Compose v2 (OrbStack on macOS recommended, or Docker Desktop), git.
- A data drive or folder; this guide calls it `<DRIVE>` (set `VOL1=<DRIVE>` in `.env`).
- On macOS use the real path (for example `/Volumes/Expansion`) in bind mounts, not a symlink alias that exists only on the host.

## Home-server layout

These apps are designed for a single always-on home server (Docker via OrbStack or Docker Desktop, Cloudflare tunnel in front). Each app lives at `<DRIVE>/apps/<port>-<name>/` and all its persistent data is bind-mounted from the drive (`${VOL1}` in `.env`). Ports bind to `127.0.0.1` only; the tunnel is the way in.

## 2. Get the code
```bash
git clone https://github.com/vishalprakash5909/home-dashboard.git <DRIVE>/apps/8300-dashboard
cd <DRIVE>/apps/8300-dashboard
```

## 3. Install dependencies
No npm install for the app itself (zero dependencies). The mounted access library (`security/access`: `users.yaml`, `lib.mjs`, `compiled/access.json`) is provided by the surrounding home-server repo/drive; see `docs/SETUP.md`.

## 4. Configure
```bash
cp .env.example .env
```
Edit `.env` (it is git-ignored). Settings: CF_ACCESS_TOKEN / CF_API_TOKEN (Cloudflare API tokens, optional: without them Management is read-only), TELEGRAM_BOT_TOKEN + TELEGRAM_CHAT_ID (optional access-request alerts), SYSMETRICS_DIR. Inject secrets from a vault at start time; never put them in `.env`.

## 5. Database / state
None. State is files: `users.yaml` (who can open what) and `compiled/access.json`, plus `requests.json` for access requests. No migrations.

Setup: Copy `users.example.yaml` to `<drive>/security/access/users.yaml` and edit the users, groups and apps. The dashboard reads and writes it.

## 6. Run
```bash
docker compose up -d
docker compose ps
curl -s http://127.0.0.1:8300/health
```

## 7. Test
`node --test test/` (gate tests)

## 8. Put it on the internet (optional)
Bind stays on `127.0.0.1:8300`. Add a Cloudflare tunnel route to `http://localhost:8300` and protect it with Cloudflare Access (login) before sharing. Never publish a private app without a login in front.

## Troubleshooting
- `docker compose logs -f` for the app's output.
- Container restarts on a blank `.env` value: compare with `.env.example`.
- Port already in use: pick another port and update `PORT` plus the compose folder name.
