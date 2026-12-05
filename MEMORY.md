
## Security tab (2026-12-05)
Admin-only tab 'Security' (/api/admin/system): reads logs/heartbeat/system-metrics.jsonl (collector monitoring/system/bin/collect.py via launchd com.vol1.sysmetrics) and security/vapt/reports (mounted /vapt:ro). Charts are plain SVG built in app.js (CSP: no inline style). Assets v17.

## PWA + Open app (2026-12-05)
manifest.webmanifest is served per host by server.mjs; icons/sw.js in src/public. Open app = Android intent app.alextran.immich (Play Store fallback); Admin (web) for admins. Guide: docs/Dashboard-App-Install.pdf. Service worker registration unverified (test pane could not register it).
