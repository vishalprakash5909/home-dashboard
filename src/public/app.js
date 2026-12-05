const $ = (s) => document.querySelector(s);
const h = (tag, props = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) k === "class" ? (e.className = v) : k.startsWith("on") ? e.addEventListener(k.slice(2), v) : e.setAttribute(k, v);
  for (const c of kids.flat()) if (c != null) e.append(c.nodeType ? c : document.createTextNode(c));
  return e;
};
const api = async (path, body) => {
  const r = await fetch(path, body ? { method: "POST", headers: { "content-type": "application/json", "x-dash": "1" }, body: JSON.stringify(body) } : {});
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `Error ${r.status}`);
  return j;
};
const toast = (msg, err) => { const t = $("#toast"); t.textContent = msg; t.className = "toast" + (err ? " err" : ""); t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => (t.hidden = true), err ? 7000 : 3500); };
const hue = (s) => [...s].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 360, 7);
const ago = (iso) => { const m = Math.round((Date.now() - new Date(iso)) / 60000); return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`; };

let me, tiles = [], domain = "all";
const STATE = { up: "Online", down: "Offline", degraded: "Degraded", unknown: "Checking", link: "" };

function render() {
  const q = $("#q").value.trim().toLowerCase();
  const shown = tiles.filter((t) => (domain === "all" || t.domain === domain || (!t.domain && domain === "all")) && (!q || (t.name + t.desc + (t.host || "")).toLowerCase().includes(q)));
  const grid = $("#grid"); grid.replaceChildren();
  for (const [title, kind] of [["Apps", "app"], ["Infrastructure", "infra"]]) {
    const list = shown.filter((t) => t.kind === kind);
    if (!list.length) continue;
    grid.append(h("div", { class: "group" }, title), h("div", { class: "grid" + (list.some((t) => t.kind === "app") ? " stack" : "") }, list.map(tile)));
  }
  if (!shown.length && me.mode !== "guest") grid.append(h("div", { class: "empty" }, tiles.length ? "Nothing matches your search." : "No apps have been shared with you yet."));
}
const GB = (b) => (b / 2 ** 30).toFixed(2) + " GB";
function bar(pct, cls) { const i = h("i"); i.style.width = Math.max(2, Math.min(100, pct)) + "%"; return h("div", { class: "sbar " + (cls || "") }, i); }  // CSSOM, not a style attribute: the CSP blocks inline styles
const files = (n) => `${n} file${n === 1 ? "" : "s"}`;
function storageBox(st) {
  const kids = [], left = [], T = st.totals;
  if (T && T.total.original) {
    const sv = (d) => d.original - d.now, pc = (d) => (d.original ? Math.round((100 * sv(d)) / d.original) : 0);
    left.push(h("div", { class: "sthead" }, h("span", { class: "sttitle" }, "Compression"), h("span", { class: "stbig" }, `${GB(sv(T.total))} saved`, h("small", {}, ` · ${pc(T.total)}%`))));
    const row = (label, d, cls) => d.files ? h("div", { class: "strowbox " + (cls || "") },
      h("div", { class: "strow" }, h("span", { class: "l" }, label), h("span", { class: "n" }, files(d.files)), h("span", { class: "r" }, `${GB(d.original)} → ${GB(d.now)}`)),
      bar(pc(d), "good small"), h("div", { class: "stpc" }, `${GB(sv(d))} saved · ${pc(d)}%`)) : null;
    left.push(h("div", { class: "strows" }, [row("Photos", T.photos), row("Videos", T.videos), row("Total", T.total, "tot")].filter(Boolean)));
  }
  if (st.users.length) {
    kids.push(h("div", { class: "stsep" }, T ? "Per person" : "Your storage"));
    const cards = [];
    for (const u of st.users) {
      const pct = u.quota ? (100 * u.now) / u.quota : 0;
      cards.push(h("div", { class: "stuser" },
        h("div", { class: "stu1" }, h("b", {}, u.name), h("span", {}, u.quota ? `${GB(u.now)} of ${GB(u.quota)}` : `${GB(u.now)} used`)),
        u.quota ? bar(pct, pct > 85 ? "warn" : "") : null,
        h("div", { class: "stu2" }, `Uploaded ${GB(u.original)} → now ${GB(u.now)}`),
        h("div", { class: "stu2" }, u.quota ? `${GB(u.available)} free of ${GB(u.quota)} quota` : `No quota · ${GB(u.available)} free on the drive`)));
    }
    kids.push(h("div", { class: "stcards" }, cards));
  }
  if (T) kids.push(h("div", { class: "stfoot" }, `Library on the drive: ${GB(T.library)}`));
  const body = left.length ? [h("div", { class: "stleft" }, left), h("div", { class: "stright" }, kids)] : kids;
  return body.length ? h("div", { class: "extra" + (left.length ? " two" : "") }, body) : null;
}
// Opens the installed Immich app when there is one (Android intent / iOS scheme), otherwise the website.
function openPhoneApp(t) {
  const ua = navigator.userAgent, web = t.url;
  if (/Android/i.test(ua)) { location.href = `intent://#Intent;scheme=immich;package=app.alextran.immich;S.browser_fallback_url=${encodeURIComponent("https://play.google.com/store/apps/details?id=app.alextran.immich")};end`; return; }
  if (/iPhone|iPad|iPod/i.test(ua)) { const t0 = Date.now(); location.href = "immich://"; setTimeout(() => { if (!document.hidden && Date.now() - t0 < 2500) location.href = web; }, 1500); return; }
  window.open(web, "_blank", "noopener");
}
function tile(t) {
  const s = t.status || { state: "link" };
  // apps with phone setup (Immich): the tile opens the setup guide first, a small link opens the app itself
  const link = h("a", { class: "tile" + (t.storage && t.storage.totals ? " wide" : ""), href: t.setup || t.url || "#", ...(!t.setup && t.url && !t.url.includes(location.host) ? { rel: "noopener" } : {}) });
  link.append(...[
    h("div", { class: "r1" },
      (() => { const m = h("div", { class: "mono" }, t.name[0].toUpperCase()); m.style.background = `linear-gradient(135deg,hsl(${hue(t.id)} 70% 55%),hsl(${(hue(t.id) + 40) % 360} 70% 45%))`; return m; })(),
      h("div", {}, h("h3", {}, t.name), h("div", { class: "host" }, t.host || (t.url ? new URL(t.url).host : "")))),
    h("p", {}, t.desc),
    t.setup ? h("div", { class: "setupnote" }, "Tap for setup guide & phone keys", h("span", { class: "pills" },
      h("span", { class: "openapp", role: "link", tabindex: "0", onclick: (e) => { e.preventDefault(); e.stopPropagation(); openPhoneApp(t); } }, "Open app ↗"),
      me.admin ? h("span", { class: "openapp", role: "link", tabindex: "0", title: "Immich in the browser (Administration is in the user menu)", onclick: (e) => { e.preventDefault(); e.stopPropagation(); window.open(t.url, "_blank", "noopener"); } }, "Admin (web) ↗") : null)) : null,
    t.storage ? storageBox(t.storage) : null,
    s.state !== "link" ? h("div", { class: "st " + s.state }, h("span", { class: "dot" }), STATE[s.state] || "", s.detail ? ` · ${s.detail}` : "", t.local_only ? h("span", { class: "tag" }, "this Mac only") : null) : null].filter(Boolean));
  return link;
}

async function loadTiles() {
  const r = await api("/api/tiles");
  tiles = r.tiles;
  const domains = [...new Set(tiles.map((t) => t.domain).filter(Boolean))];
  $("#chips").replaceChildren(...(domains.length > 1 ? ["all", ...domains].map((d) => h("button", { class: "chip" + (d === domain ? " on" : ""), onclick: () => { domain = d; loadTiles(); } }, d === "all" ? "All" : d)) : []));
  const mon = tiles.filter((t) => t.status.state !== "link").length;
  $("#summary").textContent = tiles.length ? `${r.up} of ${mon} services online${r.down ? `, ${r.down} need attention` : ""}.` : "";
  render();
}

async function init() {
  me = await api("/api/me");
  $("#brand").textContent = me.domain || "Home";
  document.title = me.domain || "Home";
  const hr = new Date().getHours();
  $("#greet").textContent = `${hr < 12 ? "Good morning" : hr < 18 ? "Good afternoon" : "Good evening"}${me.name && me.mode === "access" ? ", " + me.name.split(" ")[0] : ""}`;
  $("#who").replaceChildren(me.mode === "guest" ? "Not signed in" : me.mode === "local" ? h("span", {}, h("b", {}, "This Mac"), " · admin") : h("span", {}, h("b", {}, me.email), me.admin ? " · admin" : ""));
  $("#logout").hidden = !(me.mode === "access" || me.email);   // Cloudflare Access logout (ends the SSO session for all apps)
  if (me.mode === "guest") {
    $("#guest").hidden = false;
    $("#q").hidden = true;
    if (me.email) {
      $("#who").replaceChildren(h("b", {}, me.email));
      const sent = me.request === "pending", no = me.request === "rejected";
      const note = h("textarea", { rows: "2", maxlength: "200", placeholder: "Who are you? (optional)", class: "note-in" });
      const btn = h("button", { class: "btn primary", onclick: async () => {
        btn.disabled = true;
        try { const r = await api("/api/request-access", { note: note.value }); toast(r.status === "limited" ? "Too many requests right now, try again later." : r.status === "rejected" ? "Not approved." : "Request sent. You will get access once it is approved.", r.status === "limited" || r.status === "rejected"); if (r.status !== "limited") { btn.hidden = true; note.hidden = true; } } catch (e) { toast(e.message, true); btn.disabled = false; }
      } }, "Ask for access");
      $("#guest").replaceChildren(h("b", {}, sent ? "Request sent. " : no ? "Not approved. " : "You are signed in, but not on the list yet. "),
        sent ? "The owner will review it. Reload this page later." : no ? "You can ask again after a week." : "Send a request and the owner will approve it.", ...(sent || no ? [] : [h("div", {}, note), btn]));
    } else $("#guest").replaceChildren(h("b", {}, "Nothing to show. "), me.reason || "", " ", "If you expected access, ask the owner to approve your email.");
    return;
  }
  if (me.admin) { $("#tabs").hidden = false; $("#manageTab").hidden = false; $("#healthTab").hidden = false; loadManage(true); }
  await loadTiles();
  setInterval(() => { if (!document.hidden && !$("#apps").hidden) loadTiles(); }, 30000);
}

// ---- tabs ----
document.querySelectorAll(".tab").forEach((b) => b.addEventListener("click", () => {
  document.querySelectorAll(".tab").forEach((x) => x.classList.toggle("on", x === b));
  $("#apps").hidden = b.dataset.tab !== "apps"; $("#manage").hidden = b.dataset.tab !== "manage"; $("#health").hidden = b.dataset.tab !== "health";
  if (b.dataset.tab === "manage") loadManage();
  if (b.dataset.tab === "health") loadHealth();
}));
$("#q").addEventListener("input", render);
addEventListener("keydown", (e) => { if (e.key === "/" && !/INPUT|TEXTAREA/.test(document.activeElement.tagName)) { e.preventDefault(); $("#q").focus(); } });


// ---- Security & System ----
let hRange = "24h", hTimer;
const NS = "http://www.w3.org/2000/svg";
const sv = (tag, attrs = {}, ...kids) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); kids.forEach((c) => e.append(c)); return e; };
const rate = (b) => b >= 2 ** 20 ? (b / 2 ** 20).toFixed(2) + " MB/s" : (b / 1024).toFixed(1) + " KB/s";
const uptime = (s) => s == null ? "n/a" : s >= 86400 ? `${Math.floor(s / 86400)} d ${Math.floor((s % 86400) / 3600)} h` : `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} m`;
function chart(title, sub, series, lines, fmt, fixedMax) {
  const W = 400, H = 150, L = 34, R = 6, T = 6, Bm = 18, pts = series.length;
  const vals = lines.flatMap((l) => series.map((p) => p[l.k])).filter((v) => v != null);
  const max = fixedMax || Math.max(1, ...vals) * 1.15;
  const x = (i) => L + (pts <= 1 ? 0 : (i * (W - L - R)) / (pts - 1)), y = (v) => T + (H - T - Bm) * (1 - Math.min(v, max) / max);
  const svg = sv("svg", { viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: "none", role: "img", "aria-label": title });
  for (const f of [0, 0.5, 1]) { const yy = T + (H - T - Bm) * (1 - f); svg.append(sv("line", { class: f ? "gl" : "ax", x1: L, x2: W - R, y1: yy, y2: yy }), sv("text", { x: 2, y: yy + 3 }, fmt(max * f))); }
  const t0 = series[0]?.t, t1 = series[pts - 1]?.t, tf = (t) => new Date(t * 1000).toLocaleString([], hRange === "1h" || hRange === "6h" || hRange === "24h" ? { hour: "2-digit", minute: "2-digit" } : { month: "short", day: "numeric" });
  if (t0) svg.append(sv("text", { x: L, y: H - 4 }, tf(t0)), sv("text", { x: W - R, y: H - 4, "text-anchor": "end" }, tf(t1)));
  lines.forEach((l, li) => {
    let d = "", seg = false; series.forEach((p, i) => { if (p[l.k] == null) { seg = false; return; } d += `${seg ? "L" : "M"}${x(i).toFixed(1)} ${y(p[l.k]).toFixed(1)} `; seg = true; });
    if (li === 0 && d) { const ok = series.map((p, i) => [i, p[l.k]]).filter((q) => q[1] != null); if (ok.length > 1) svg.append(sv("path", { class: "a1", d: `M${x(ok[0][0])} ${H - Bm} ` + ok.map((q) => `L${x(q[0]).toFixed(1)} ${y(q[1]).toFixed(1)}`).join(" ") + ` L${x(ok[ok.length - 1][0])} ${H - Bm} Z` })); }
    if (d) svg.append(sv("path", { class: l.c, d }));
  });
  if (!vals.length) svg.append(sv("text", { x: W / 2, y: H / 2, "text-anchor": "middle" }, "No data yet"));
  return h("div", { class: "card chart" }, h("h3", {}, title), h("div", { class: "sub2" }, sub), svg,
    h("div", { class: "legend" }, lines.map((l) => h("span", {}, h("i", { class: l.cc }), l.label))));
}
const hcard = (k, v, unit, d) => h("div", { class: "card hcard" }, h("div", { class: "k" }, k), h("div", { class: "v" }, v, unit ? h("small", {}, " " + unit) : null), h("div", { class: "d" }, d));
function secPanel(S) {
  if (!S || !S.reports) return h("div", { class: "card note" }, h("b", {}, "No security scan has run yet. "), "The scans run in the quiet window (01:00 to 05:00 IST) once the schedule is installed.");
  const st = { green: "All clear", amber: "Needs a look", red: "Needs attention now" }[S.status];
  const ex = S.exposure, cards = [];
  cards.push(h("div", { class: "card" }, h("h3", {}, h("span", { class: "dotc " + S.status }), "Security: " + st),
    h("div", { class: "hint" }, `Public hostnames checked ${ex?.day || "never"}. Image scan ${S.imagesDay || "not run yet"}. Update check ${S.updatesDay || "not run yet"}.`)));
  if (ex) cards.push(h("div", { class: "card" }, h("h3", {}, "Outside-in and config"), h("div", {}, `${ex.pass} checks passed`, ex.fail.length ? ` · ${ex.fail.length} failed` : "", ex.warn.length ? ` · ${ex.warn.length} warnings` : ""),
    (ex.fail.length || ex.warn.length) ? h("ul", {}, [...ex.fail, ...ex.warn].slice(0, 8).map((l) => h("li", {}, l))) : h("div", { class: "hint" }, "Every public hostname asks for a login. No secrets found in files.")));
  if (S.vulns) cards.push(h("div", { class: "card" }, h("h3", {}, "Container vulnerabilities (fix available)"), h("div", {}, `${S.vulns.CRITICAL} critical · ${S.vulns.HIGH} high`),
    S.imageSummary ? h("ul", {}, S.imageSummary.slice(0, 8).map((l) => h("li", {}, l))) : null));
  const waiting = (S.apps || []).filter((a) => a.status !== "current");
  cards.push(h("div", { class: "card" }, h("h3", {}, "Updates"),
    h("div", {}, waiting.length ? `${waiting.length} app${waiting.length === 1 ? " has" : "s have"} an update` : "All apps are current"),
    h("ul", {}, [...waiting.map((a) => h("li", {}, `${a.name}${a.holds_data ? " (holds data, needs your OK)" : ""}: ${a.findings.map((f) => f.class + " " + f.note).join("; ")}`)),
      ...((S.host?.macos || []).map((m) => h("li", {}, "macOS: " + m.trim())))])));
  return h("div", { class: "sec" }, cards);
}
async function loadHealth() {
  clearTimeout(hTimer);
  let d; try { d = await api("/api/admin/system?range=" + hRange); } catch (e) { return toast(e.message, true); }
  $("#hRange").replaceChildren(...["1h", "6h", "24h", "7d", "14d"].map((r) => h("button", { class: "chip" + (r === hRange ? " on" : ""), onclick: () => { hRange = r; loadHealth(); } }, r)));
  const L = d.latest;
  $("#hSub").textContent = d.collecting ? `Live · updated ${ago(new Date(d.updated * 1000).toISOString())} · MacBook Air, 10 cores, 16 GB RAM` : "The collector is not running yet. Install the launch agent to start the graphs.";
  $("#hAdvice").replaceChildren(...d.advice.map((a) => h("div", { class: "adv " + a.level }, a.text)));
  $("#hSecurity").replaceChildren(secPanel(d.security));
  $("#hCapacity").replaceChildren(h("div", { class: "card capsum" }, h("div", { class: "caph" }, h("span", { class: "dotc " + ({ ok: "green", warn: "amber", bad: "red" })[d.capacity.level] }), h("b", {}, "Capacity summary"), h("span", { class: "hint" }, " " + d.capacity.headline)),
    ...d.capacity.items.map((i) => h("div", { class: "caprow" }, h("span", { class: "dotc " + ({ ok: "green", warn: "amber", bad: "red" })[i.level] }), h("b", {}, i.name), h("span", {}, i.text)))));
  const cards = [];
  if (L) {
    const memp = L.mem ? Math.round((100 * L.mem.used) / L.mem.total) : null, ds = L.disk?.system, dd = L.disk?.drive;
    const net = d.series.filter((p) => p.rx != null).slice(-1)[0];
    cards.push(hcard("CPU", L.cpu ?? "?", "%", `Load ${L.load?.map((x) => x.toFixed(1)).join(" / ")} · peak ${Math.round(d.peaks.cpu)}%`),
      hcard("Memory", memp ?? "?", "%", L.mem ? `${GB(L.mem.used)} of ${GB(L.mem.total)} · swap ${(L.mem.swap_mb / 1024).toFixed(1)} GB` : ""),
      hcard("Mac disk", ds ? Math.round((100 * ds.used) / ds.total) : "?", "% used", ds ? `${GB(ds.free)} free of ${GB(ds.total)}` : ""),
      hcard("Expansion drive", dd ? Math.round((100 * dd.used) / dd.total) : "?", "% used", dd ? `${GB(dd.free)} free of ${GB(dd.total)}` : ""),
      hcard("Network", net ? rate(net.rx) : "n/a", "", net ? `down now · up ${rate(net.tx)} · peak ${rate(d.peaks.rx)} / ${rate(d.peaks.tx)}` : "collecting"),
      hcard("Battery", L.battery ? L.battery.pct : "?", "%", `${L.battery?.ac ? "On charger" : "On battery"} · ${L.battery?.state || ""} · throttle ${L.cpu_speed_limit}%`),
      hcard("Tunnel", L.tunnel ? L.tunnel.state : "n/a", "", L.tunnel ? `${L.tunnel.edge} edge connections · ${L.tunnel.cf}` : "no heartbeat"),
      hcard("Drive health", L.drive?.rw_ok ? "OK" : "CHECK", "", L.drive ? `read/write ${L.drive.probe_ms ?? "?"} ms · SMART ${L.drive.smart}${L.drive.ioerr_1h != null ? " · " + L.drive.ioerr_1h + " I/O errors/h" : ""}` : ""),
      L.temp ? hcard("Temperature", Math.round(L.temp.cpu), "°C", `CPU · GPU ${Math.round(L.temp.gpu)} °C · peak ${Math.round(d.peaks.temp || L.temp.cpu)} °C · ${L.cpu_speed_limit >= 100 ? "not throttled" : "THROTTLED " + L.cpu_speed_limit + "%"}`) : hcard("Temperature", L.cpu_speed_limit >= 100 ? "Normal" : "Throttled", "", `CPU limit ${L.cpu_speed_limit}% (degrees need macmon)`),
      L.power_w ? hcard("Power draw", L.power_w.sys.toFixed(1), "W", `chip ${L.power_w.chip.toFixed(1)} W · charger input ${L.power_w.dc_in.toFixed(0)} W`) : null,
      hcard("Uptime", uptime(L.uptime_s), "", "since last restart"));
  } else cards.push(h("div", { class: "card note" }, "No samples yet."));
  $("#hCards").replaceChildren(...cards.filter(Boolean));
  const S = d.series;
  $("#hCharts").replaceChildren(
    chart("CPU", "Percent busy (all 10 cores)", S, [{ k: "cpu", c: "l1", cc: "c1", label: "CPU %" }], (v) => Math.round(v) + "%", 100),
    chart("Memory", "Percent of the 16 GB in use", S, [{ k: "mem", c: "l1", cc: "c1", label: "Memory %" }], (v) => Math.round(v) + "%", 100),
    chart("Network", "Wi-Fi throughput (this Mac)", S, [{ k: "rx", c: "l1", cc: "c1", label: "Download" }, { k: "tx", c: "l2", cc: "c2", label: "Upload" }], (v) => rate(v)),
    chart("Temperature", "Degrees Celsius (throttling starts near 100)", S, [{ k: "tcpu", c: "l3", cc: "c3", label: "CPU" }, { k: "tgpu", c: "l1", cc: "c1", label: "GPU" }], (v) => Math.round(v) + "°", 110),
    chart("Power draw", "Whole-Mac watts", S, [{ k: "pw", c: "l1", cc: "c1", label: "System W" }], (v) => v.toFixed(0) + " W"),
    chart("Load average", "Processes waiting for a core (10 = full)", S, [{ k: "load", c: "l3", cc: "c3", label: "1-minute load" }], (v) => v.toFixed(1)),
    chart("Disk usage", "Percent used", S, [{ k: "dsys", c: "l1", cc: "c1", label: "Mac disk" }, { k: "ddrv", c: "l2", cc: "c2", label: "Expansion drive" }], (v) => Math.round(v) + "%", 100),
    chart("Battery", "Stays on the charger", S, [{ k: "bat", c: "l2", cc: "c2", label: "Battery %" }], (v) => Math.round(v) + "%", 100));
  const C = d.containers;
  $("#hContainers").replaceChildren(C ? h("table", { class: "ctab" }, h("tr", {}, h("th", {}, "Container"), h("th", {}, "CPU"), h("th", {}, "Memory"), h("th", { class: "hm" }, "Network I/O"), h("th", { class: "hm" }, "Disk I/O")),
    ...C.rows.sort((a, b) => b.cpu - a.cpu).map((r) => h("tr", {}, h("td", {}, r.n), h("td", {}, (r.cpu / 100).toFixed(2) + " cores", h("small", {}, ` (${(r.cpu / 10).toFixed(0)}% of the Mac)`)), h("td", {}, r.mem), h("td", { class: "hm" }, r.net), h("td", { class: "hm" }, r.blk)))) : h("div", { class: "empty" }, "No container samples yet."));
  hTimer = setTimeout(() => { if (!document.hidden && !$("#health").hidden) loadHealth(); }, 30000);
}

// ---- management ----
let ov;
async function loadManage(badgeOnly) {
  try { ov = await api("/api/admin/overview"); } catch (e) { return toast(e.message, true); }
  const nWait = ov.requests.length;
  const b = $("#badge"); b.hidden = !nWait; b.textContent = nWait;
  if (badgeOnly) return;
  const note = $("#mgmtNote");
  note.hidden = ov.token && ov.team;
  note.replaceChildren(!ov.token ? h("span", {}, h("b", {}, "Cloudflare is not connected. "), "You can edit people here, but changes only reach the login gate after the sync command is run in the terminal.")
    : h("span", {}, h("b", {}, "Sign-in is not switched on yet. "), "Finish the one-time Cloudflare Access setup, then run the sync (see the README)."));

  $("#requests").replaceChildren(...(ov.requests.length ? ov.requests.map((r) => h("div", { class: "item" },
    h("div", { class: "grow" }, h("div", { class: "t" }, r.email), h("div", { class: "m" }, `Asked for ${r.hosts.length ? r.hosts.join(", ") : "the dashboard"}${r.count > 1 ? ` (${r.count} times)` : ""} · ${ago(r.last)}${r.note ? " · “" + r.note + "”" : ""}`)),
    h("button", { class: "btn primary", onclick: () => pick({ email: r.email, name: "", apps: ov.apps.filter((a) => r.hosts.includes(a.host)).map((a) => a.id), request: true }) }, "Approve"),
    h("button", { class: "btn danger", onclick: () => reject(r) }, "Reject"))) :
    [h("div", { class: "empty" }, ov.open ? "No pending requests." : "Open sign-in is off, so nobody can send requests.")]));

  if (!badgeOnly) loadDenied();

  $("#people").replaceChildren(...ov.users.map((u) => h("div", { class: "item" },
    h("div", { class: "grow" }, h("div", { class: "t" }, u.name, u.admin ? h("span", { class: "pill admin" }, "admin") : null), h("div", { class: "m" }, u.email),
      h("div", {}, u.admin ? h("span", { class: "pill" }, "everything") : u.apps.length ? u.apps.map((id) => h("span", { class: "pill" }, ov.apps.find((a) => a.id === id)?.name || id)) : h("span", { class: "pill" }, "dashboard only"))),
    h("button", { class: "btn", onclick: () => pick({ key: u.key, email: u.email, name: u.name, apps: u.apps, admin: u.admin }) }, "Edit access"),
    h("button", { class: "btn danger", onclick: () => remove(u) }, "Remove"))));
}

function renderDenied(rows, error, loading) {
  $("#denied").replaceChildren(...(rows.length ? rows.map((d) => h("div", { class: "item" },
    h("div", { class: "grow" }, h("div", { class: "t" }, d.email), h("div", { class: "m" }, `Tried ${d.host} ${d.count > 1 ? d.count + " times" : "once"} · ${ago(d.last)}${d.country ? " · " + d.country : ""}`)),
    h("button", { class: "btn primary", onclick: () => pick({ email: d.email, name: "", apps: [] }) }, "Give access"))) :
    [h("div", { class: "empty" }, loading ? "Checking…" : error ? `Can't read login attempts: ${error}` : "No one has been turned away in the last 14 days.")]));
}
// Loaded after the page is already usable: the Cloudflare log lookup is slow and cached on the server.
async function loadDenied() {
  renderDenied([], null, true);
  try { const d = await api("/api/admin/denied"); renderDenied(d.rows, d.error, d.loading); if (d.loading) setTimeout(loadDenied, 4000); } catch (e) { renderDenied([], e.message); }
}

function pick(who) {
  const dlg = $("#dlg"), editing = !!who.key;
  $("#dlgTitle").textContent = editing ? `Access for ${who.name || who.email}` : `Give ${who.email} access`;
  $("#dlgOk").textContent = editing ? "Save" : "Grant access";
  const boxes = ov.apps.map((a) => h("label", { class: "check" }, h("input", { type: "checkbox", value: a.id, ...(who.apps.includes(a.id) ? { checked: "" } : {}) }), h("span", {}, a.name, h("small", {}, a.domain || ""))));
  const adminBox = editing && who.email !== me.email ? h("label", { class: "check" }, h("input", { type: "checkbox", id: "adm", ...(who.admin ? { checked: "" } : {}) }), h("span", {}, "Administrator", h("small", {}, "Can open everything and manage people"))) : null;
  $("#dlgApps").replaceChildren(...boxes, adminBox);
  $("#dlgCancel").onclick = () => dlg.close();
  $("#dlgForm").onsubmit = async (e) => {
    e.preventDefault();
    const apps = [...$("#dlgApps").querySelectorAll("input[value]:checked")].map((i) => i.value);
    const btn = $("#dlgOk"); btn.disabled = true; btn.textContent = "Saving…";
    try {
      const r = editing ? await api("/api/admin/user", { key: who.key, apps, admin: adminBox ? $("#adm").checked : undefined }) : await api(who.request ? "/api/admin/approve" : "/api/admin/grant", { email: who.email, name: who.name, apps });
      dlg.close();
      toast("Done. Cloudflare is updating in the background.");
      loadManage();
    } catch (err) { toast(err.message, true); } finally { btn.disabled = false; }
  };
  dlg.showModal();
}
async function reject(r) {
  if (!confirm(`Reject ${r.email}? They cannot ask again for a week.`)) return;
  try { await api("/api/admin/reject", { email: r.email }); toast("Rejected."); loadManage(); } catch (e) { toast(e.message, true); }
}
async function remove(u) {
  if (!confirm(`Remove ${u.name} (${u.email})? They lose access straight away and cannot ask again for a week.`)) return;
  try { const r = await api("/api/admin/remove", { key: u.key }); toast(r.synced ? "Removed." : r.note, !r.synced); loadManage(); } catch (e) { toast(e.message, true); }
}
$("#addForm").addEventListener("submit", (e) => { e.preventDefault(); const f = new FormData(e.target); pick({ email: String(f.get("email")), name: String(f.get("name") || ""), apps: [] }); e.target.reset(); });

init().catch((e) => { $("#guest").hidden = false; $("#guest").textContent = "Could not load: " + e.message; });

if ("serviceWorker" in navigator) addEventListener("load", () => navigator.serviceWorker.register("/sw.js").catch(() => {}));

// ---- Install app button (works when the browser's own install pop-up does not show) ----
let installEv = null;
const standalone = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone;
const installBtn = $("#installBtn");
const showInstall = () => { installBtn.hidden = standalone(); };
addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installEv = e; showInstall(); });
addEventListener("appinstalled", () => { installBtn.hidden = true; toast("Installed. Open it from your home screen."); });
if (/iPhone|iPad|iPod|Android/i.test(navigator.userAgent)) showInstall();
installBtn.addEventListener("click", async () => {
  if (installEv) { installEv.prompt(); await installEv.userChoice.catch(() => {}); installEv = null; return; }
  const ios = /iPhone|iPad|iPod/i.test(navigator.userAgent);
  toast(ios ? "On iPhone: tap the Share button in Safari, then Add to Home Screen." : "In Chrome: open the three-dot menu, then Install app or Add to Home screen.", false);
});
