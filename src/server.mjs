// dashboard: tiles for every app/tool + admin Management tab. No npm deps (uses /access/lib.mjs + its yaml dep).
// Security model:
//  - Cloudflare Access is the real gate (per-host Access apps made by security/access).
//  - Requests that came through the tunnel must carry a valid Access JWT (signature, exp, iss, aud checked here);
//    the plain Cf-Access-Authenticated-User-Email header is never trusted by itself.
//  - Requests straight to localhost:8300 on this Mac (no cf-* headers) count as local admin.
//  - Open sign-in (settings.open_signin): Access only checks the email by one-time PIN, anyone can get a code. gate.mjs then proxies
//    app hosts for people on the list and shows everyone else a "Request access" page; Vi approves in the Management tab.
//  - Until security/access `apply` has stored the team domain + AUDs, tunnel visitors are guests and see nothing.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import * as access from "/access/lib.mjs";
import * as requests from "/access/requests.mjs";
import { createGate } from "./gate.mjs";
import { createVini } from "./vini/vini.mjs";

const PORT = +process.env.PORT || 8300;
const PUB = path.join(path.dirname(fileURLToPath(import.meta.url)), "public");
const COMPILED = access.OUT;
const HB = "/heartbeat";
// Telegram: plain alerts, or (when `rec` is given) a request card with Approve / Reject buttons. Taps are handled by the
// Telegram bridge (single poller) which calls /api/admin/tg below; only Vi's chat can tap.
const grantable = () => data().apps.filter((a) => a.grantable);
function keyboard(rec, approved) {
  const id = requests.rid(rec.email), granted = new Set(data().apps.filter((a) => a.allowed.includes(rec.email)).map((a) => a.id));
  const rows = grantable().filter((a) => !granted.has(a.id)).map((a) => [{ text: `${approved ? "+ " : "Approve: "}${a.name}`.slice(0, 40), callback_data: `ac:g:${id}:${a.id}`.slice(0, 64) }]);
  if (rows.length > 1) rows.push([{ text: "All apps", callback_data: `ac:all:${id}` }]);
  rows.push(approved ? [{ text: "Done", callback_data: `ac:k:${id}` }] : [{ text: "Dashboard only", callback_data: `ac:d:${id}` }, { text: "Reject", callback_data: `ac:x:${id}` }]);
  return { inline_keyboard: rows };
}
const notify = async (text, rec) => {
  const t = process.env.TELEGRAM_BOT_TOKEN, c = process.env.TELEGRAM_CHAT_ID;
  if (!t || !c) return;
  const body = { chat_id: c, text: text.slice(0, 900) };
  if (rec) body.reply_markup = keyboard(rec, false);
  await fetch(`https://api.telegram.org/bot${t}/sendMessage`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(8000) });
};
const applog = (m) => { try { fs.appendFileSync("/var/log/app/app.log", `${new Date().toISOString()} ${m}\n`); } catch {} };

// ---------- compiled access data ----------
let cache = { mtime: 0, data: { users: {}, apps: [], cf: {} } };
function data() {
  try {
    const st = fs.statSync(COMPILED);
    if (st.mtimeMs !== cache.mtime) cache = { mtime: st.mtimeMs, data: JSON.parse(fs.readFileSync(COMPILED, "utf8")) };
  } catch (e) { applog("cannot read compiled access.json: " + e.message); }
  return cache.data;
}

// ---------- Cloudflare Access JWT verification ----------
const jwks = new Map(); // team -> {at, keys}
async function keysFor(team, force) {
  const c = jwks.get(team);
  if (c && !force && Date.now() - c.at < 3600e3) return c.keys;
  const r = await fetch(`https://${team}/cdn-cgi/access/certs`, { signal: AbortSignal.timeout(8000) });
  const j = await r.json();
  const keys = Object.fromEntries((j.keys || []).map((k) => [k.kid, crypto.createPublicKey({ key: k, format: "jwk" })]));
  jwks.set(team, { at: Date.now(), keys });
  return keys;
}
const b64 = (s) => Buffer.from(s, "base64url");
async function verifyJwt(token, team, aud) {
  const [h, p, s] = String(token).split(".");
  if (!h || !p || !s) throw new Error("malformed");
  const head = JSON.parse(b64(h)), claims = JSON.parse(b64(p));
  if (head.alg !== "RS256") throw new Error("alg");
  let keys = await keysFor(team);
  if (!keys[head.kid]) keys = await keysFor(team, true);
  const key = keys[head.kid];
  if (!key) throw new Error("unknown kid");
  if (!crypto.verify("RSA-SHA256", Buffer.from(`${h}.${p}`), key, b64(s))) throw new Error("bad signature");
  const now = Date.now() / 1000;
  if (claims.exp && claims.exp < now) throw new Error("expired");
  if (claims.nbf && claims.nbf > now + 60) throw new Error("not yet valid");
  if (claims.iss !== `https://${team}`) throw new Error("issuer");
  if (![].concat(claims.aud || []).includes(aud)) throw new Error("audience");
  if (!claims.email) throw new Error("no email");
  return claims;
}
const cookie = (req, n) => (req.headers.cookie || "").split(/;\s*/).map((c) => c.split("=")).find(([k]) => k === n)?.[1];

async function identity(req) {
  const host = (req.headers.host || "").split(":")[0].toLowerCase();
  const tunneled = Object.keys(req.headers).some((h) => h.startsWith("cf-")) || "x-forwarded-for" in req.headers;
  if (!tunneled && (host === "localhost" || host === "127.0.0.1"))
    return { mode: "local", email: "this Mac", name: "This Mac", admin: true, local: true, host };
  const d = data(), team = d.cf?.team_domain, aud = d.cf?.auds?.[host];
  if (!team || !aud) return { mode: "guest", reason: "Sign-in is not switched on for this site yet.", host };
  const tok = req.headers["cf-access-jwt-assertion"] || cookie(req, "CF_Authorization");
  if (!tok) return { mode: "guest", reason: "Not signed in.", host };
  try {
    const c = await verifyJwt(tok, team, aud);
    const email = c.email.toLowerCase(), u = d.users[email];
    if (!u) return { mode: "guest", reason: `${email} is signed in but has not been given access.`, email, host };
    return { mode: "access", email, name: u.name, admin: !!u.admin, host };
  } catch (e) {
    applog(`jwt rejected from ${host}: ${e.message}`);
    return { mode: "guest", reason: "Your sign-in could not be verified. Reload the page.", host };
  }
}

// ---------- status probes ----------
const status = new Map(); // id -> {state, detail, ms, at}
async function probe(a) {
  const t0 = Date.now();
  try {
    const r = await fetch(`http://host.docker.internal:${a.port}${a.health || "/"}`, { signal: AbortSignal.timeout(3000), redirect: "manual" });
    const ok = r.status < 400 || [429, 472, 473].includes(r.status);
    return { state: ok ? "up" : "down", detail: ok ? "" : r.status === 503 ? "sealed or unavailable" : `HTTP ${r.status}`, ms: Date.now() - t0 };
  } catch (e) { return { state: "down", detail: "no answer", ms: Date.now() - t0 }; }
}
function heartbeat(name) {
  try {
    const f = path.join(HB, name + ".log"), st = fs.statSync(f);
    const fd = fs.openSync(f, "r"), len = Math.min(st.size, 2048), buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, st.size - len); fs.closeSync(fd);
    const last = buf.toString().trim().split("\n").pop();
    const age = Date.now() - st.mtimeMs;
    if (age > 5 * 60e3) return { state: "unknown", detail: `no heartbeat for ${Math.round(age / 60e3)} min` };
    const m = last.match(/\s(UP|DOWN|DEGRADED)\b/);
    return { state: m ? (m[1] === "UP" ? "up" : m[1] === "DOWN" ? "down" : "degraded") : "unknown", detail: m && m[1] !== "UP" ? last.slice(20, 120) : "" };
  } catch { return { state: "unknown", detail: "no heartbeat log" }; }
}
async function refresh() {
  for (const a of data().apps) {
    let s = null;
    if (a.heartbeat) s = heartbeat(a.heartbeat);
    if (a.port && (!s || s.state === "unknown")) s = await probe(a);
    if (s) status.set(a.id, { ...s, at: Date.now() });
  }
}
setInterval(refresh, 20e3); refresh();

function storageInfo(id) {
  try {
    const j = JSON.parse(fs.readFileSync(HB + "/family-photos-storage.json", "utf8"));
    const users = (j.users || []).filter((u) => id.admin || (id.email && u.email.toLowerCase() === String(id.email).toLowerCase()))
      .map((u) => ({ name: u.name, original: u.original, now: u.now, quota: u.quota, available: u.available }));
    return { totals: id.admin ? { photos: j.photos, videos: j.videos, total: j.total, library: j.library_bytes } : null, users, updated: j.updated };
  } catch { return null; }
}
// ---------- visibility ----------
function tilesFor(id) {
  const d = data();
  if (id.mode === "guest") return [];
  return d.apps.filter((a) => a.kind !== "home" && (id.mode === "local" || !a.local_only) && (id.admin || a.allowed.includes(id.email) || a.public))
    .map((a) => ({
      id: a.id, name: a.name, desc: a.desc, kind: a.kind, url: a.url, domain: a.domain, host: a.host, local_only: a.local_only,
      setup: a.device_tokens ? "https://" + String(a.host).split(".").slice(-2).join(".") + "/setup/" + a.id.replace(/^family-/, "") : null,
      storage: a.device_tokens ? storageInfo(id) : null,
      status: status.get(a.id) || (a.port || a.heartbeat ? { state: "unknown", detail: "checking" } : { state: "link" }),
    }));
}

// ---------- admin ----------
let lock = Promise.resolve();
const serial = (fn) => (lock = lock.then(fn, fn));
const tokenAttached = () => !!(process.env.CF_ACCESS_TOKEN || process.env.CF_API_TOKEN);

async function syncNow() {
  if (!tokenAttached()) return { synced: false, note: "Saved. Cloudflare is not connected on this dashboard, so run the sync command from the terminal." };
  try { const r = await access.sync("apply"); jwks.clear(); return { synced: true, changes: r.steps }; }
  catch (e) { applog("sync failed: " + e.message); return { synced: false, note: "Saved, but the Cloudflare sync failed: " + e.message.split("\n")[0] }; }
}
let lastSyncError = null, deniedCache = { at: 0, rows: [], error: null, busy: false };
// Cloudflare audit log is slow (seconds), so it is cached for 60 s and refreshed in the background; Management never waits on it.
function deniedNow() {
  const d = data();
  if (!tokenAttached()) return { rows: [], error: "Cloudflare is not connected to this dashboard." };
  if (Date.now() - deniedCache.at > 60e3 && !deniedCache.busy) {
    deniedCache.busy = true;
    access.deniedAttempts(14).then((rows) => { deniedCache = { at: Date.now(), busy: false, error: null, rows }; })
      .catch((e) => { deniedCache = { at: Date.now(), busy: false, rows: [], error: e.message.includes("not_enabled") ? "Cloudflare Access is not switched on yet." : e.message.split("\n")[0].slice(0, 200) }; });
  }
  const rows = deniedCache.rows.filter((r) => { const a = d.apps.find((x) => x.host === r.host); return !(a && a.allowed.includes(r.email)); });
  return { rows, error: deniedCache.error, loading: !deniedCache.at };
}
async function overview() {
  const d = data(), load = access.load();
  const out = {
    token: tokenAttached(), team: d.cf?.team_domain || null, synced: d.cf?.synced || null,
    apps: d.apps.filter((a) => a.grantable).map((a) => ({ id: a.id, name: a.name, domain: a.domain })),
    users: Object.entries(load.users).map(([key, u]) => ({
      key, email: u.email, name: u.name || u.email, admin: (u.groups || []).includes(load.settings.admin_group),
      apps: [],
    })),
    denied: [], deniedError: null,
    open: !!load.settings.open_signin,
    requests: requests.pending().map((r) => ({ email: r.email, hosts: r.hosts, app: r.app, note: r.note, count: r.count, first: new Date(r.first).toISOString(), last: new Date(r.last).toISOString() })),
  };
  // explicit per-app grants only (admins implicitly have everything, shown as such in the UI)
  for (const u of out.users) u.apps = u.admin ? [] : d.apps.filter((a) => a.grantable && a.allowed.includes(u.email)).map((a) => a.id);
  out.syncError = lastSyncError;
  return out;
}

async function requestAccess(req, res, id) {
  if (id.mode !== "guest" || !id.email) return json(res, 400, { error: "Sign in first." });
  if (req.headers["x-dash"] !== "1") return json(res, 400, { error: "missing header" });
  const origin = req.headers.origin;
  if (origin && new URL(origin).host !== req.headers.host) return json(res, 403, { error: "cross-site request refused" });
  const body = await readBody(req);
  try {
    const r = requests.submit({ email: id.email, host: id.host, app: "dashboard", note: body.note || "", ip: String(req.headers["cf-connecting-ip"] || "") });
    if (r.status === "new") { notify(`Access request: ${id.email} signed in to ${id.host} and asked for access.${r.record.note ? "\nNote: " + r.record.note : ""}\nTap a button here or use the dashboard.`, r.record).catch(() => {}); applog(`access request from ${id.email}`); }
    json(res, 200, { status: r.status === "new" ? "pending" : r.status });
  } catch (e) { json(res, 400, { error: e.message }); }
}

// Telegram button taps, forwarded by the bridge on this Mac. Local only (never through the tunnel), and the email comes from
// the stored request, not from the tap.
async function tgAction(res, id, body) {
  if (!id.local) return json(res, 403, { error: "local only" });
  const [, kind, rid, appId] = String(body.data || "").split(":");
  const rec = requests.byId(rid);
  if (!rec) return json(res, 200, { text: "That request no longer exists.", buttons: null });
  const email = rec.email, names = (ids) => ids.map((i) => data().apps.find((a) => a.id === i)?.name || i).join(", ");
  try {
    if (kind === "x") { if (rec.status !== "pending") return json(res, 200, { text: `${email}: already ${rec.status}.`, buttons: null }); requests.decide(email, "rejected"); applog(`tg: rejected ${email}`); return json(res, 200, { text: `Rejected ${email}. They cannot ask again for a week.`, buttons: null }); }
    if (rec.status === "rejected") return json(res, 200, { text: `${email} was rejected. Approve from the dashboard if you changed your mind.`, buttons: null });
    if (kind === "k") return json(res, 200, { text: `Done: ${email} can open ${names(data().apps.filter((a) => a.allowed.includes(email) && a.grantable).map((a) => a.id)) || "the dashboard only"}.`, buttons: null });
    const apps = kind === "g" ? [appId] : kind === "all" ? grantable().map((a) => a.id) : [];
    access.grant(email, rec.email.split("@")[0], apps); requests.decide(email, "approved");
    const s = await syncNow(); applog(`tg: approved ${email} ${apps.join(",")} synced=${s.synced}`);
    const now = data().apps.filter((a) => a.allowed.includes(email) && a.grantable).map((a) => a.id);
    return json(res, 200, { text: `Approved ${email}.\nCan open: ${names(now) || "dashboard only"}${s.synced ? "" : "\n(Saved, Cloudflare sync pending: " + (s.note || "") + ")"}\nTap + to add more apps.`, buttons: kind === "d" || kind === "all" ? null : keyboard(rec, true) });
  } catch (e) { return json(res, 200, { text: `Could not do that: ${e.message}`, buttons: null }); }
}


// ---------- system health + security summary (admins only) ----------
const RANGES = { "1h": 3600, "6h": 21600, "24h": 86400, "7d": 604800, "14d": 1209600 };
let sysCache = { at: 0, rows: [] };
function sysRows() {
  if (Date.now() - sysCache.at < 15e3) return sysCache.rows;
  let rows = [];
  try { rows = fs.readFileSync("/sysmetrics/system-metrics.jsonl", "utf8").split("\n").filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean); } catch {}
  sysCache = { at: Date.now(), rows }; return rows;
}
function securitySummary() {
  const R = "/vapt"; let out = { reports: false };
  try {
    const days = fs.readdirSync(R).filter((d) => /^\d{4}-\d\d-\d\d$/.test(d)).sort(); if (!days.length) return out;
    const read = (day, f) => { try { return fs.readFileSync(`${R}/${day}/${f}`, "utf8"); } catch { return null; } };
    const latest = (f) => { for (const d of [...days].reverse()) { const t = read(d, f); if (t) return { day: d, text: t }; } return null; };
    out = { reports: true, findings: [], updates: [], host: null };
    const ex = latest("exposure.txt");
    if (ex) { const L = ex.text.split("\n"); out.exposure = { day: ex.day, pass: L.filter((l) => l.startsWith("PASS")).length, fail: L.filter((l) => l.startsWith("FAIL")).map((l) => l.slice(5)), warn: L.filter((l) => l.startsWith("WARN")).map((l) => l.slice(5)) }; }
    const up = latest("updates.json");
    if (up) { const j = JSON.parse(up.text); out.updatesDay = up.day; out.apps = j.apps.map((a) => ({ name: a.name, image: a.image, holds_data: a.holds_data, status: a.status, findings: a.findings })); out.host = j.host; }
    const im = latest("images.json");
    if (im) { out.imagesDay = im.day; const c = { CRITICAL: 0, HIGH: 0 }; try { for (const r of JSON.parse(im.text)) for (const x of r.Results || []) for (const v of x.Vulnerabilities || []) c[v.Severity] = (c[v.Severity] || 0) + 1; } catch {} out.vulns = c; }
    const sm = latest("summary.txt"); if (sm) out.imageSummary = sm.text.split("\n").filter((l) => /^\S/.test(l)).slice(0, 30);
    const crit = (out.exposure?.fail.length || 0) + (out.vulns?.CRITICAL || 0);
    const warn = (out.exposure?.warn.length || 0) + (out.vulns?.HIGH || 0) + (out.apps || []).filter((a) => a.status !== "current").length;
    out.status = crit ? "red" : warn ? "amber" : "green";
  } catch {}
  return out;
}

function daysToFull(rows, key) {   // linear fit of used bytes over up to 14 days; needs >= 6 h of history
  const pts = rows.filter((r) => r.disk?.[key]).map((r) => [r.t, r.disk[key].used, r.disk[key].free]);
  if (pts.length < 20 || pts[pts.length - 1][0] - pts[0][0] < 6 * 3600) return { days: null, note: "needs about 6 hours of history" };
  const n = pts.length, mx = pts.reduce((a, p) => a + p[0], 0) / n, my = pts.reduce((a, p) => a + p[1], 0) / n;
  let num = 0, den = 0; for (const p of pts) { num += (p[0] - mx) * (p[1] - my); den += (p[0] - mx) ** 2; }
  const perDay = den ? (num / den) * 86400 : 0, free = pts[n - 1][2];
  if (perDay <= 1e6) return { days: null, perDay, note: "not growing" };
  return { days: Math.round(free / perDay), perDay, note: `growing ${(perDay / 2 ** 30).toFixed(2)} GB/day` };
}
function capacityInfo(rows, latest) {
  const nowS = Math.floor(Date.now() / 1000), d24 = rows.filter((r) => r.t >= nowS - 86400), out = [];
  const num = (a) => a.filter((x) => x != null && isFinite(x)), mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
  const cpu = num(d24.map((r) => r.cpu)), mem = num(d24.map((r) => (r.mem ? (100 * r.mem.used) / r.mem.total : null))), swap = num(d24.map((r) => r.mem?.swap_mb));
  if (cpu.length) { const m = mean(cpu), p = Math.max(...cpu); out.push({ name: "CPU", level: m > 70 ? "bad" : m > 40 || p > 95 ? "warn" : "ok", text: `Average ${Math.round(m)}%, peak ${Math.round(p)}% over the last day. ${m > 70 ? "Running hot: stagger heavy jobs." : m > 40 ? "Fine, but heavy jobs overlap at times." : "Plenty of headroom."}` }); }
  if (mem.length) { const p = Math.max(...mem), sw = Math.max(...swap, 0); out.push({ name: "Memory", level: sw > 6000 ? "bad" : sw > 2048 || p > 90 ? "warn" : "ok", text: `Peak ${Math.round(p)}% of 16 GB, swap up to ${(sw / 1024).toFixed(1)} GB. ${sw > 2048 ? "The 16 GB is the first limit: run compression, AI summaries and scans one at a time." : "Comfortable."}` }); }
  for (const [key, label] of [["system", "Mac disk"], ["drive", "Expansion drive"]]) {
    const dk = latest?.disk?.[key]; if (!dk) continue; const f = dk.free / dk.total, e = daysToFull(rows, key);
    out.push({ name: label, level: f < 0.1 || (e.days != null && e.days < 30) ? "bad" : f < 0.2 || (e.days != null && e.days < 90) ? "warn" : "ok", text: `${(dk.free / 2 ** 30).toFixed(0)} GB free (${Math.round(100 * f)}%). ${e.days != null ? `At this rate it is full in about ${e.days} days (${e.note}).` : `Days until full: ${e.note}.`}`, days: e.days });
  }
  const rx = num(d24.map((r, i) => null)), t = latest?.tunnel; // bandwidth peaks come from the series
  if (t) out.push({ name: "Tunnel", level: t.state === "UP" && t.age_s < 600 ? "ok" : "bad", text: `${t.state}, ${t.edge} edge connections, public check ${t.public}, last check ${Math.round(t.age_s / 60)} min ago.` });
  const dv = latest?.drive; if (dv) out.push({ name: "Drive health", level: dv.rw_ok === false || dv.ioerr_1h > 0 ? "bad" : "ok", text: `Read/write test ${dv.rw_ok ? "passed" : "FAILED"}${dv.probe_ms != null ? ` (${dv.probe_ms} ms)` : ""}, SMART ${dv.smart}${dv.ioerr_1h != null ? `, ${dv.ioerr_1h} I/O errors in the last hour` : ""}.${dv.smart === "Not Supported" ? " USB drives usually cannot report SMART; the read/write test and error log stand in for it." : ""}` });
  const worst = out.some((o) => o.level === "bad") ? "bad" : out.some((o) => o.level === "warn") ? "warn" : "ok";
  return { items: out, level: worst, headline: worst === "ok" ? "The Mac has comfortable headroom." : out.filter((o) => o.level !== "ok").map((o) => o.name).join(", ") + " need attention first." };
}

// Live drive read/write probe + tunnel health, done here because this container can read the external drive (launchd cannot).
let driveProbe = { rw_ok: null, probe_ms: null, fails: 0 };
function probeDrive() {
  try {
    const f = "/var/log/app/.probe", blob = crypto.randomBytes(262144), t0 = Date.now();
    const fd = fs.openSync(f, "w"); fs.writeSync(fd, blob); fs.fsyncSync(fd); fs.closeSync(fd);
    const ok = fs.readFileSync(f).equals(blob); fs.unlinkSync(f);
    driveProbe = { rw_ok: ok, probe_ms: Date.now() - t0, fails: ok ? 0 : driveProbe.fails + 1 };
  } catch { driveProbe = { rw_ok: false, probe_ms: null, fails: driveProbe.fails + 1 }; }
  if (driveProbe.fails === 3) notify("Expansion drive failed 3 read/write tests in a row. Check the drive and cable.").catch(() => {});
}
setInterval(probeDrive, 60e3); probeDrive();
function tunnelHealth() {
  try {
    const last = fs.readFileSync(HB + "/tunnel.log", "utf8").trim().split("\n").pop();
    const m = last.match(/^(\d{4}-\d\d-\d\d \d\d:\d\d:\d\d) tunnel (\w+)/); const age = Math.round((Date.now() - new Date(m[1].replace(" ", "T") + "+05:30").getTime()) / 1000);
    return { state: m[2], age_s: age, public: (last.match(/public=(\d+)/) || [])[1] || "", cf: (last.match(/cf_status=(\w+)/) || [])[1] || "", edge: +((last.match(/edge_conns=(\d+)/) || [])[1] || 0) };
  } catch { return null; }
}
let tunnelAlerted = 0;
setInterval(() => { const t = tunnelHealth(); if (t && (t.state !== "UP" || t.age_s > 600) && Date.now() - tunnelAlerted > 6 * 3600e3) { tunnelAlerted = Date.now(); notify(`Tunnel health: ${t.state}, last check ${Math.round(t.age_s / 60)} min ago.`).catch(() => {}); } }, 60e3);
function systemInfo(range) {
  const full = RANGES[range] || RANGES["24h"], rows = sysRows(); const nowS = Math.floor(Date.now() / 1000);
  const win = rows.filter((r) => r.t >= nowS - full);
  const span = win.length ? Math.max(120, nowS - win[0].t + 1) : full;  // graph starts at the first sample when there is less history than the range
  const latest0 = rows[rows.length - 1] || null, latest = latest0 ? { ...latest0, tunnel: tunnelHealth(), drive: { ...(latest0.drive || {}), ioerr_1h: ([...rows].reverse().find((r) => r.drive?.ioerr_1h != null && latest0.t - r.t < 7200) || {}).drive?.ioerr_1h, ...driveProbe } } : null, lastC = [...rows].reverse().find((r) => r.containers) || null;
  const B = Math.min(150, Math.max(1, Math.floor(win.length / 2))), step = span / B, ser = Array.from({ length: B }, () => ({ n: 0 }));
  let prev = null; const add = (b, k, v) => { if (v == null || !isFinite(v)) return; b[k] = (b[k] || 0) + v; b[k + "_n"] = (b[k + "_n"] || 0) + 1; };
  const peaks = { cpu: 0, memp: 0, rx: 0, tx: 0 };
  for (const r of win) {
    const b = ser[Math.min(B - 1, Math.floor((r.t - (nowS - span)) / step))]; b.n++;
    add(b, "cpu", r.cpu); add(b, "load", r.load?.[0]); if (r.mem) { const p = (100 * r.mem.used) / r.mem.total; add(b, "mem", p); add(b, "swap", r.mem.swap_mb); peaks.memp = Math.max(peaks.memp, p); }
    if (r.disk?.system) add(b, "dsys", (100 * r.disk.system.used) / r.disk.system.total); if (r.disk?.drive) add(b, "ddrv", (100 * r.disk.drive.used) / r.disk.drive.total);
    if (r.battery) add(b, "bat", r.battery.pct);
    if (r.temp) { add(b, "tcpu", r.temp.cpu); add(b, "tgpu", r.temp.gpu); peaks.temp = Math.max(peaks.temp || 0, r.temp.cpu); }
    if (r.power_w) add(b, "pw", r.power_w.sys);
    if (r.net && prev?.net && r.net.if === prev.net.if) { const dt = r.t - prev.t; const rx = (r.net.rx - prev.net.rx) / dt, tx = (r.net.tx - prev.net.tx) / dt; if (dt > 0 && dt < 600 && rx >= 0 && tx >= 0) { add(b, "rx", rx); add(b, "tx", tx); peaks.rx = Math.max(peaks.rx, rx); peaks.tx = Math.max(peaks.tx, tx); } }
    peaks.cpu = Math.max(peaks.cpu, r.cpu || 0); prev = r;
  }
  const avg = (b, k) => (b[k + "_n"] ? +(b[k] / b[k + "_n"]).toFixed(2) : null);
  const series = ser.map((b, i) => ({ t: Math.round(nowS - span + (i + 0.5) * step), cpu: avg(b, "cpu"), load: avg(b, "load"), mem: avg(b, "mem"), swap: avg(b, "swap"), dsys: avg(b, "dsys"), ddrv: avg(b, "ddrv"), bat: avg(b, "bat"), tcpu: avg(b, "tcpu"), tgpu: avg(b, "tgpu"), pw: avg(b, "pw"), rx: avg(b, "rx"), tx: avg(b, "tx") }));
  const mean = (k) => { const v = series.map((p) => p[k]).filter((x) => x != null); return v.length ? v.reduce((a, c) => a + c, 0) / v.length : null; };
  const adv = [];
  if (latest?.disk?.system && latest.disk.system.free / latest.disk.system.total < 0.15) adv.push({ level: "warn", text: `Mac internal disk is ${Math.round(100 * latest.disk.system.used / latest.disk.system.total)}% full (${(latest.disk.system.free / 2 ** 30).toFixed(0)} GB free). Docker/OrbStack data and Ollama models should stay on the Expansion drive.` });
  if (latest?.mem && latest.mem.swap_mb > 2048) adv.push({ level: "warn", text: `Swap in use is ${(latest.mem.swap_mb / 1024).toFixed(1)} GB. The 16 GB RAM is tight while compression, Immich and the AI summaries run together. Keep heavy jobs in the quiet window.` });
  if (peaks.cpu > 90) adv.push({ level: "info", text: `CPU peaked at ${Math.round(peaks.cpu)}% in this range (video compression and AI summaries are the heavy jobs).` });
  if (latest?.temp?.cpu >= 90) adv.push({ level: "warn", text: `CPU is at ${Math.round(latest.temp.cpu)} C. Apple Silicon throttles near 100 C; check ventilation and heavy jobs.` });
  else if (peaks.temp >= 90) adv.push({ level: "info", text: `CPU temperature peaked at ${Math.round(peaks.temp)} C in this range.` });
  if (latest?.battery && !latest.battery.ac) adv.push({ level: "warn", text: "The Mac is on battery, not on the charger." });
  if (latest && latest.cpu_speed_limit < 100) adv.push({ level: "warn", text: `The Mac is thermally throttling (CPU limited to ${latest.cpu_speed_limit}%).` });
  if (!adv.length) adv.push({ level: "ok", text: "Capacity looks comfortable for the current workload." });
  return { range: Object.keys(RANGES).includes(range) ? range : "24h", updated: latest?.t || null, collecting: !!latest && nowS - latest.t < 180, latest, containers: lastC ? { t: lastC.t, rows: lastC.containers } : null, series, peaks, means: { cpu: mean("cpu"), mem: mean("mem") }, advice: adv, capacity: capacityInfo(rows, latest), security: securitySummary() };
}

async function admin(req, res, id, url, body) {
  if (!id.admin) return json(res, 403, { error: "Admins only." });
  if (req.method === "GET" && url.pathname === "/api/admin/denied") return json(res, 200, deniedNow());
  if (req.method === "GET" && url.pathname === "/api/admin/system") return json(res, 200, systemInfo(url.searchParams.get("range") || "24h"));
  if (req.method === "GET" && url.pathname === "/api/admin/overview") return json(res, 200, await overview());
  if (req.method !== "POST") return json(res, 405, { error: "method" });
  if (req.headers["x-dash"] !== "1") return json(res, 400, { error: "missing header" });
  const origin = req.headers.origin;
  if (origin && new URL(origin).host !== req.headers.host) return json(res, 403, { error: "cross-site request refused" });
  if (url.pathname === "/api/admin/tg") return serial(() => tgAction(res, id, body));
  const run = (fn) => serial(async () => {
    try {
      fn(); applog(`admin ${id.email} ${url.pathname} ${JSON.stringify(body).slice(0, 300)}`);
      // The dashboard gate reads users.yaml directly, so open-sign-in apps change at once. Cloudflare is synced in the background.
      json(res, 200, { ok: true, synced: true, background: true });
      syncNow().then((s) => { lastSyncError = s.synced || !tokenAttached() ? null : s.note; deniedCache.at = 0; }).catch(() => {});
    } catch (e) { json(res, 400, { error: e.message }); }
  });
  switch (url.pathname) {
    case "/api/admin/grant": return run(() => access.grant(body.email, body.name, [].concat(body.apps || [])));
    case "/api/admin/user": {
      if (body.key && data().users && Object.values(data().users).find((u) => u.key === body.key)?.email === id.email && body.admin === false)
        return json(res, 400, { error: "You cannot remove your own admin rights." });
      return run(() => access.setUserApps(String(body.key), [].concat(body.apps || []), typeof body.admin === "boolean" ? body.admin : undefined));
    }
    case "/api/admin/remove": {
      const victim = Object.values(data().users).find((u) => u.key === body.key);
      if (victim?.email === id.email) return json(res, 400, { error: "You cannot remove yourself." });
      return run(() => { access.removeUser(String(body.key)); if (victim) requests.decide(victim.email, "rejected"); });
    }
    case "/api/admin/approve": return run(() => { access.grant(body.email, body.name, [].concat(body.apps || [])); requests.decide(body.email, "approved"); });
    case "/api/admin/reject": return run(() => { if (!requests.get(body.email)) throw new Error("no such request"); requests.decide(body.email, "rejected"); });
    case "/api/admin/sync": return run(() => {});
  }
  json(res, 404, { error: "not found" });
}


// ---------- family phone setup (apps with device_tokens: Immich) ----------
// A signed-in person who may open the app can create a Cloudflare service token for their own phone and sees the
// two header values ONCE (never stored or logged here). Needs the Cloudflare token permission "Access: Service Tokens: Edit".
const MAX_PHONES = 3;
const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 24);
async function setupApi(req, res, id, url, body) {
  const m = url.pathname.match(/^\/api\/setup\/([a-z0-9-]+)(?:\/(token|revoke))?$/);
  const app = m && data().apps.find((a) => (a.id === m[1] || a.id === "family-" + m[1]) && a.device_tokens);
  if (!app) return json(res, 404, { error: "not found" });
  if (id.mode === "guest" || !id.email) return json(res, 401, { error: "Sign in first." });
  const email = id.email;
  if (!(id.admin || id.local || app.allowed.includes(email))) return json(res, 403, { error: "You do not have access to this app yet. Ask the owner." });
  const ukey = id.local ? "admin" : (data().users[email]?.key || slug(email.split("@")[0]));
  const mine = async () => (await access.listDeviceTokens(app.id)).filter((t) => id.admin ? true : t.label.startsWith(ukey + "-"));
  const base = { app: app.id, name: app.name, host: app.host, url: app.url, who: id.name || email, max: MAX_PHONES, headers: ["CF-Access-Client-Id", "CF-Access-Client-Secret"], token: tokenAttached() };
  try {
    if (req.method === "GET" && !m[2]) {
      let phones = [], note = null;
      try { phones = (await mine()).map((t) => ({ label: t.label, created: t.created, expires: t.expires, own: t.label.startsWith(ukey + "-") })); } catch (e) { note = "Cannot read phones from Cloudflare: " + e.message.split("\n")[0].slice(0, 160); }
      return json(res, 200, { ...base, phones, note });
    }
    if (req.method !== "POST") return json(res, 405, { error: "method" });
    if (req.headers["x-dash"] !== "1") return json(res, 400, { error: "missing header" });
    const origin = req.headers.origin;
    if (origin && new URL(origin).host !== req.headers.host) return json(res, 403, { error: "cross-site request refused" });
    if (!tokenAttached()) return json(res, 503, { error: "Cloudflare is not connected to the dashboard. Ask the owner to create your phone token." });
    return await serial(async () => {
      if (m[2] === "revoke") {
        const label = String(body.label || "");
        if (!id.admin && !label.startsWith(ukey + "-")) return json(res, 403, { error: "That is not your phone." });
        await access.deleteDeviceToken(app.id, label); const s = await syncNow(); applog(`setup ${email} revoked ${app.id} ${label} synced=${s.synced}`);
        return json(res, 200, { ok: true });
      }
      const phone = slug(body.phone || "phone") || "phone";
      const own = (await mine()).filter((t) => t.label.startsWith(ukey + "-"));
      if (own.length >= MAX_PHONES) return json(res, 400, { error: `You already have ${MAX_PHONES} phones. Remove one first.` });
      const label = `${ukey}-${phone}`;
      const t = await access.createDeviceToken(app.id, label);
      const s = await syncNow();                       // adds the token to the app's device policy
      applog(`setup ${email} created ${app.id} ${label} synced=${s.synced}`);   // never log the secret
      notify(`New phone for ${app.name}: ${email} (${label}).`).catch(() => {});
      return json(res, 200, { label, client_id: t.client_id, client_secret: t.client_secret, ready: s.synced, note: s.synced ? null : s.note });
    });
  } catch (e) { applog(`setup error ${e.message.split("\n")[0].slice(0, 200)}`); return json(res, 400, { error: /already exists/.test(e.message) ? e.message : /403|Authentication|permission/i.test(e.message) ? "The dashboard's Cloudflare token lacks the permission to manage phone tokens (needs Access: Service Tokens: Edit). Ask the owner." : "Could not do that: " + e.message.split("\n")[0].slice(0, 160) }); }
}

// ---------- http plumbing ----------
const json = (res, code, obj) => { res.writeHead(code, { "content-type": "application/json", "cache-control": "no-store" }); res.end(JSON.stringify(obj)); };
const MIME = { ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript", ".svg": "image/svg+xml", ".webmanifest": "application/manifest+json", ".png": "image/png" };
const SEC = {
  "content-security-policy": "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  "x-content-type-options": "nosniff", "referrer-policy": "same-origin", "x-frame-options": "DENY",
  "permissions-policy": "geolocation=(), camera=(), microphone=()",
};
const readBody = (req) => new Promise((ok, no) => { let b = ""; req.on("data", (c) => { b += c; if (b.length > 20000) { req.destroy(); no(new Error("too big")); } }); req.on("end", () => { try { ok(b ? JSON.parse(b) : {}); } catch { no(new Error("bad json")); } }); });

const gate = createGate({ data, identity, requests, notify, log: applog });
const vini = createVini({ data, identity, log: applog });   // floating Vini chat bubble, /__vini/* on every host (local Ollama model)
const isTunneled = (req) => Object.keys(req.headers).some((h) => h.startsWith("cf-")) || "x-forwarded-for" in req.headers;

const server = http.createServer(async (req, res) => {
  if (req.url.startsWith("/__vini/") && (await vini.handle(req, res))) return;   // before the gate: the same bubble on every app host
  if (isTunneled(req) && gate.isGated(req)) {
    try { return await gate.handle(req, res); } catch (e) { applog("gate error " + e.stack); if (!res.headersSent) { res.writeHead(500, { "content-type": "text/plain" }); } return res.end("server error"); }
  }
  for (const [k, v] of Object.entries(SEC)) res.setHeader(k, v);
  const url = new URL(req.url, "http://x");
  const t0 = Date.now();
  res.on("finish", () => { try { fs.appendFileSync("/var/log/access/access.log", `${new Date().toISOString()} ${req.headers["cf-connecting-ip"] || "-"} ${req.headers.host} ${req.method} ${url.pathname} ${res.statusCode} ${Date.now() - t0}ms\n`); } catch {} });
  try {
    // One dashboard home: the bare vedas-family.com address sends people to vedassync.in. Paths (/setup/..., /api/...) and subdomains are unchanged.
    if ((url.pathname === "/" || url.pathname === "/index.html") && String(req.headers.host || "").split(":")[0] === "vedas-family.com") {
      res.writeHead(302, { location: "https://vedassync.in/", "cache-control": "no-store" }); return res.end();
    }
    if (url.pathname === "/manifest.webmanifest") {   // per-domain app name; served without caching so a rename shows up on the next open
      const name = "Vedas Sync", short = "VedasSync";   // one name on every domain (Vi, 2026-12-05)
      const icons = [{ src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" }, { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" }, { src: "/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" }];
      res.writeHead(200, { "content-type": "application/manifest+json", "cache-control": "no-cache" });
      return res.end(JSON.stringify({ name, short_name: short, description: "Your apps in one place", start_url: "/", scope: "/", display: "standalone", orientation: "portrait", background_color: "#0d1017", theme_color: "#0d1017", icons }));
    }
    if (url.pathname === "/health") { res.writeHead(200, { "content-type": "text/plain" }); return res.end("ok"); }
    if (url.pathname.startsWith("/api/")) {
      const id = await identity(req);
      if (url.pathname === "/api/me") return json(res, 200, { request: id.mode === "guest" && id.email ? (requests.get(id.email)?.status || null) : null, mode: id.mode, email: id.email, name: id.name, admin: !!id.admin, host: id.host, reason: id.reason, domain: (id.host || "").split(".").slice(-2).join(".") });
      if (url.pathname === "/api/request-access" && req.method === "POST") return await requestAccess(req, res, id);
      if (url.pathname === "/api/tiles") { const t = tilesFor(id); return json(res, 200, { tiles: t, up: t.filter((x) => x.status.state === "up").length, down: t.filter((x) => x.status.state === "down").length }); }
      if (url.pathname.startsWith("/api/setup/")) return await setupApi(req, res, id, url, req.method === "POST" ? await readBody(req) : {});
      if (url.pathname.startsWith("/api/admin/")) return await admin(req, res, id, url, req.method === "POST" ? await readBody(req) : {});
      return json(res, 404, { error: "not found" });
    }
    let f = url.pathname === "/" ? "/index.html" : /^\/setup\/[a-z0-9-]+\/?$/.test(url.pathname) ? "/setup.html" : url.pathname;
    const full = path.normalize(path.join(PUB, f));
    if (!full.startsWith(PUB + path.sep) || !fs.existsSync(full) || !fs.statSync(full).isFile()) { res.writeHead(404, { "content-type": "text/plain" }); return res.end("not found"); }
    res.writeHead(200, { "content-type": MIME[path.extname(full)] || "application/octet-stream", "cache-control": "no-cache" });
    fs.createReadStream(full).pipe(res);
  } catch (e) { applog("error " + e.stack); if (!res.headersSent) json(res, 500, { error: "server error" }); }
});
server.on("upgrade", (req, socket, head) => { if (isTunneled(req) && gate.isGated(req)) gate.upgrade(req, socket, head); else socket.destroy(); });
server.listen(PORT, "0.0.0.0", () => applog(`dashboard listening on ${PORT}`));
