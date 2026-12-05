// Gate for apps with open sign-in. Cloudflare Access only proves "this person owns that email" (one-time PIN, anyone can get one).
// This gate decides: allowed email -> the request is proxied to the app on its port; anyone else -> a "Request access" page.
// Revoking someone in users.yaml takes effect on their very next request (no waiting for the Access session to expire).
// Fail-closed: no identity, no proxy.
import http from "node:http";
import crypto from "node:crypto";

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const PAGE = (nonce, title, body) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="dark light"><title>${esc(title)}</title><style nonce="${nonce}">
body{margin:0;min-height:100vh;display:grid;place-items:center;font:16px/1.5 system-ui,sans-serif;background:#0f1218;color:#e8ecf3}
@media(prefers-color-scheme:light){body{background:#f4f6fa;color:#161a22}.c{background:#fff!important;border-color:#dde2ea!important}}
.c{max-width:420px;margin:16px;padding:28px;border:1px solid #262c38;border-radius:16px;background:#171b24}
h1{font-size:1.25rem;margin:0 0 8px}p{margin:8px 0;opacity:.85}b{opacity:1}
button{margin-top:12px;width:100%;padding:12px;border:0;border-radius:10px;font:inherit;font-weight:600;background:#4f7cff;color:#fff;cursor:pointer}
textarea{width:100%;box-sizing:border-box;margin-top:8px;padding:10px;border-radius:10px;border:1px solid #394150;background:transparent;color:inherit;font:inherit}
small{opacity:.6}</style></head><body><div class="c">${body}</div></body></html>`;

const UP = process.env.UPSTREAM_HOST || "host.docker.internal";

export function createGate({ data, identity, requests, notify, log = () => {} }) {
  const appFor = (host) => data().apps.find((a) => a.host === host && a.open && a.port && a.kind !== "home" && !a.device_tokens) || null;
  const isGated = (req) => !!appFor(hostOf(req));
  const hostOf = (req) => (req.headers.host || "").split(":")[0].toLowerCase();
  const allowedFor = (app, id) => id.mode === "access" && (id.admin || app.public || app.allowed.includes(id.email));

  function page(res, code, title, body) {
    const nonce = crypto.randomBytes(12).toString("base64");
    res.writeHead(code, {
      "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff", "x-frame-options": "DENY",
      "content-security-policy": `default-src 'none'; style-src 'nonce-${nonce}'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'`,
    });
    res.end(PAGE(nonce, title, body));
  }
  function show(res, app, email, state) {
    const name = esc(app.name);
    if (state === "pending") return page(res, 200, "Request sent", `<h1>Request sent</h1><p>Your request to open <b>${name}</b> as <b>${esc(email)}</b> is waiting for the owner to approve it.</p><p><small>Reload this page later. You do not need to ask again.</small></p>`);
    if (state === "rejected") return page(res, 403, "Not approved", `<h1>Not approved</h1><p><b>${esc(email)}</b> does not have access to <b>${name}</b>.</p><p><small>You can ask again after a week.</small></p>`);
    if (state === "limited") return page(res, 429, "Try later", `<h1>Too many requests right now</h1><p>Please try again in an hour.</p>`);
    return page(res, 403, "Request access", `<h1>Request access</h1><p>You are signed in as <b>${esc(email)}</b>, but this email has not been given access to <b>${name}</b> yet.</p>
<form method="post" action="/__gate/request"><textarea name="note" rows="2" maxlength="200" placeholder="Who are you? (optional)"></textarea><button type="submit">Ask the owner for access</button></form>`);
  }

  const readForm = (req) => new Promise((ok) => { let b = ""; req.on("data", (c) => { if ((b += c).length > 4000) req.destroy(); }); req.on("end", () => ok(new URLSearchParams(b))); req.on("error", () => ok(new URLSearchParams())); });

  async function submit(req, res, app, id) {
    const o = req.headers.origin, site = req.headers["sec-fetch-site"];
    if ((o && new URL(o).host !== req.headers.host) || (site && !["same-origin", "none"].includes(site))) return page(res, 403, "Refused", "<h1>Refused</h1><p>Cross-site request.</p>");
    const f = await readForm(req);
    const ip = (req.headers["cf-connecting-ip"] || "").toString().slice(0, 64);
    let r;
    try { r = requests.submit({ email: id.email, host: app.host, app: app.name, note: f.get("note") || "", ip }); } catch (e) { return page(res, 400, "Error", `<h1>Could not send</h1><p>${esc(e.message)}</p>`); }
    if (r.status === "new") {
      const note = r.record.note ? `\nNote: ${r.record.note}` : "";
      notify(`Access request: ${id.email} wants ${app.name} (${app.host}).${note}\nTap a button here or use the dashboard.`, r.record).catch(() => {});
      log(`access request from ${id.email} for ${app.host}`);
    }
    return show(res, app, id.email, r.status === "new" ? "pending" : r.status);
  }

  async function handle(req, res) {
    const app = appFor(hostOf(req));
    const id = await identity(req);
    if (!id.email) { res.writeHead(401, { "content-type": "text/plain" }); return res.end("Sign in required."); }
    if (allowedFor(app, id)) {
      if (req.url.startsWith("/__gate/")) { res.writeHead(404, { "content-type": "text/plain" }); return res.end("not found"); }
      return proxy(req, res, app, id);
    }
    // signed in (valid Access JWT) but not on the list
    if (req.method === "POST" && req.url.split("?")[0] === "/__gate/request") return submit(req, res, app, id);
    const rec = requests.get(id.email);
    const rejected = rec?.status === "rejected" && Date.now() - rec.decided < 7 * 864e5;
    return show(res, app, id.email, rejected ? "rejected" : rec?.status === "pending" ? "pending" : "form");
  }

  function headersFor(req, app, id) {
    const h = { ...req.headers };
    for (const k of Object.keys(h)) if (k.toLowerCase().startsWith("x-vol1-")) delete h[k];
    h["x-vol1-user"] = id.email; h["x-vol1-name"] = id.name || ""; h["x-forwarded-host"] = req.headers.host;
    return h;
  }
  function proxy(req, res, app, id) {
    const up = http.request({ host: UP, port: app.port, method: req.method, path: req.url, headers: headersFor(req, app, id) }, (r) => {
      res.writeHead(r.statusCode, r.headers); r.pipe(res);
    });
    up.setTimeout(60000, () => up.destroy(new Error("upstream timeout")));
    up.on("error", () => { if (!res.headersSent) { res.writeHead(502, { "content-type": "text/plain" }); res.end("The app is not answering."); } else res.destroy(); });
    req.pipe(up);
  }

  // WebSocket / upgrade requests
  async function upgrade(req, socket, head) {
    try {
      const app = appFor(hostOf(req));
      const id = app && await identity(req);
      if (!app || !id || !allowedFor(app, id)) return socket.end("HTTP/1.1 403 Forbidden\r\nconnection: close\r\n\r\n");
      const up = http.request({ host: UP, port: app.port, method: req.method, path: req.url, headers: headersFor(req, app, id) });
      up.on("upgrade", (r, s, h) => {
        socket.write(`HTTP/1.1 101 Switching Protocols\r\n${Object.entries(r.headers).map(([k, v]) => `${k}: ${v}`).join("\r\n")}\r\n\r\n`);
        if (h?.length) socket.write(h);
        s.pipe(socket); socket.pipe(s);
        s.on("error", () => socket.destroy()); socket.on("error", () => s.destroy());
      });
      up.on("response", () => socket.end("HTTP/1.1 502 Bad Gateway\r\nconnection: close\r\n\r\n"));
      up.on("error", () => socket.end("HTTP/1.1 502 Bad Gateway\r\nconnection: close\r\n\r\n"));
      up.end(head);
    } catch { socket.destroy(); }
  }
  return { isGated, handle, upgrade };
}
