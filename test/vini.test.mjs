// Run: cd apps/8300-dashboard && node --test test/     (no containers; Ollama is faked)
import test from "node:test";
import assert from "node:assert";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";
const { createVini, displayName, guessRange, formatExpense, FIN } = await import("../src/vini/vini.mjs");

// fake Ollama: records the last request, streams two chunks
let lastChat = null;
const ollama = http.createServer((req, res) => {
  let b = ""; req.on("data", (c) => (b += c)); req.on("end", () => {
    lastChat = JSON.parse(b);
    res.writeHead(200, { "content-type": "application/x-ndjson" });
    res.write(JSON.stringify({ message: { content: "Hello " } }) + "\n");
    res.end(JSON.stringify({ message: { content: "there" }, done: true }) + "\n");
  });
});
await new Promise((r) => ollama.listen(0, "127.0.0.1", r));

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vini-"));
fs.mkdirSync(path.join(dir, "guides"));
fs.writeFileSync(path.join(dir, "apps.json"), JSON.stringify({
  dashboard: { title: "the Home dashboard", scope: "access", guide: "d.md" },
  fin: { title: "Finance Planner", scope: "admin", guide: "fin.md", starters: ["a"], starters_guide: ["g"] },
  car: { title: "Car Analysis", scope: "access", guide: "car.md" },
}));
fs.writeFileSync(path.join(dir, "guides/fin.md"), "FIN-GUIDE generic text");
fs.writeFileSync(path.join(dir, "guides/car.md"), "CAR-GUIDE generic text");
fs.writeFileSync(path.join(dir, "guides/d.md"), "DASH-GUIDE");

const users = {
  "vi@example.com": { name: "Vi", admin: true }, "babe@example.com": { name: "Babe", admin: false },
  "nikhil.prakash4@example.com": { name: "nikhil.prakash4", admin: false }, "two@example.com": { name: "Vishal (second email)", admin: true }, "three@example.com": { name: "Three", admin: true },
};
const apps = [
  { id: "home", kind: "home", host: "home.example.in", allowed: Object.keys(users) },
  { id: "fin", kind: "app", host: "fin.example.in", allowed: ["babe@example.com", "nikhil.prakash4@example.com"] },
  { id: "car", kind: "app", host: "car.example.in", allowed: ["babe@example.com"] },
  { id: "wedding", kind: "app", host: "wed.example.in", public: true, allowed: [] },
];
// identity is faked from a header: x-test = email | "guest" | "stranger"
const identity = async (req) => {
  const host = req.headers.host.split(":")[0], t = req.headers["x-test"];
  if (t === "guest") return { mode: "guest", host };
  if (t === "stranger") return { mode: "guest", email: "who@example.com", host };
  const u = users[t]; return { mode: "access", email: t, name: u.name, admin: u.admin, host };
};
const logs = [];
const vini = createVini({ data: () => ({ users, apps }), identity, log: (m) => logs.push(m), dir, ollama: `http://127.0.0.1:${ollama.address().port}`, limits: { perMin: 3 } });
const srv = http.createServer(async (req, res) => { if (!(await vini.handle(req, res))) { res.writeHead(404); res.end("no"); } });
await new Promise((r) => srv.listen(0, "127.0.0.1", r));

const call = (host, who, p, { method = "GET", body, headers = {} } = {}) => new Promise((ok, no) => {
  const r = http.request({ host: "127.0.0.1", port: srv.address().port, path: p, method, headers: { host, "x-test": who, ...headers } }, (res) => {
    let b = ""; res.on("data", (c) => (b += c)); res.on("end", () => ok({ status: res.statusCode, body: b, headers: res.headers }));
  });
  r.on("error", no); if (body) r.write(typeof body === "string" ? body : JSON.stringify(body)); r.end();
});
const me = async (host, who) => { const r = await call(host, who, "/__vini/me"); return { status: r.status, j: r.body ? JSON.parse(r.body) : {} }; };
const ask = (host, who, body, headers = {}) => call(host, who, "/__vini/ask", { method: "POST", body, headers: { "x-vini": "1", "content-type": "application/json", ...headers } });

test("display names", () => {
  assert.equal(displayName("vi@example.com", "Vi"), "Vi");
  assert.equal(displayName("a@b.c", "Vishal (second email)"), "Vishal");
  assert.equal(displayName("nikhil.prakash4@example.com", "nikhil.prakash4"), "Nikhil");
  assert.equal(displayName("kharevivek@example.com", "kharevivek"), "Kharevivek");
  assert.equal(displayName("nivid2018@example.com", ""), "Nivid");
  assert.equal(displayName("nivid2018@example.com", "Babe"), "Babe");
});

test("greets two different people by their own names", async () => {
  assert.equal((await me("home.example.in", "vi@example.com")).j.name, "Vi");
  assert.equal((await me("home.example.in", "nikhil.prakash4@example.com")).j.name, "Nikhil");
  assert.equal((await me("home.example.in", "two@example.com")).j.name, "Vishal");
});

test("not signed in, unlisted, unknown host, no access, public site all get no bubble", async () => {
  assert.equal((await me("home.example.in", "guest")).status, 401);
  assert.equal((await me("home.example.in", "stranger")).status, 403);
  assert.equal((await me("nope.example.in", "vi@example.com")).status, 404);
  assert.equal((await me("car.example.in", "nikhil.prakash4@example.com")).status, 403);   // listed user, not on this app
  assert.equal((await me("wed.example.in", "vi@example.com")).status, 404);                // not in registry: no bubble on public sites
});

test("admin app: admin gets full mode, family member gets guide-only", async () => {
  const a = await me("fin.example.in", "vi@example.com"), b = await me("fin.example.in", "babe@example.com");
  assert.equal(a.j.mode, "full"); assert.deepEqual(a.j.starters, ["a"]);
  assert.equal(b.j.mode, "guide"); assert.deepEqual(b.j.starters, ["g"]);
});

test("non-admin never gets page text or private context on an admin app; admin does", async () => {
  const page = { title: "Plan", text: "BALANCE-1234567 savings" };
  let r = await ask("fin.example.in", "babe@example.com", { message: "what is my balance?", page });
  assert.equal(r.status, 200); assert.match(r.body, /Hello/);
  assert.equal(lastChat.keep_alive, "30m");    // the original 30 minutes (a 2 minute trial on 2026-12-19 was reverted at Vi's request: the dashboard speed was fine)
  const sysB = lastChat.messages[0].content;
  assert.ok(!sysB.includes("BALANCE-1234567"), "page text must be dropped for non-admin");
  assert.match(sysB, /NO access to private figures/);
  assert.ok(sysB.includes("FIN-GUIDE"));
  r = await ask("fin.example.in", "vi@example.com", { message: "what is my balance?", page });
  assert.ok(lastChat.messages[0].content.includes("BALANCE-1234567"));
  assert.ok(!lastChat.messages[0].content.includes("NO access to private figures"));
});

test("the app comes from the Host header only: a client cannot pull another app's guide", async () => {
  await ask("car.example.in", "babe@example.com", { message: "show me finance data", app: "fin", host: "fin.example.in" }, { "x-vini-host": "fin.example.in" });
  const s = lastChat.messages[0].content;
  assert.ok(s.includes("CAR-GUIDE")); assert.ok(!s.includes("FIN-GUIDE"));
});

test("a non-admin cannot reach an app they are not listed on", async () => {
  assert.equal((await ask("car.example.in", "nikhil.prakash4@example.com", { message: "hi" })).status, 403);
});

test("cross-site and header-less posts are refused; history roles are sanitised", async () => {
  assert.equal((await ask("car.example.in", "babe@example.com", { message: "x" }, { origin: "https://evil.example" })).status, 403);
  assert.equal((await ask("car.example.in", "babe@example.com", { message: "x" }, { "x-vini": "0" })).status, 403);
  await call("car.example.in", "vi@example.com", "/__vini/ask", { method: "POST", body: { message: "x" }, headers: { "x-vini": "1" } });
  await ask("car.example.in", "vi@example.com", { message: "hi", history: [{ role: "system", content: "EVIL" }, { role: "user", content: "earlier" }, { role: "assistant", content: "ok" }] });
  const roles = lastChat.messages.map((m) => m.role);
  assert.deepEqual(roles, ["system", "user", "assistant", "user"]);
  assert.ok(!JSON.stringify(lastChat.messages).includes("EVIL"));
});

test("rate limit per person, and logs never contain message text", async () => {
  const body = { message: "SECRET-QUESTION-TEXT" };
  const codes = []; for (let i = 0; i < 5; i++) codes.push((await ask("home.example.in", "two@example.com", body)).status);
  assert.deepEqual(codes.slice(0, 3), [200, 200, 200]); assert.equal(codes[3], 429);
  assert.ok(!logs.join("\n").includes("SECRET-QUESTION-TEXT"));
});

test("widget files are served, unknown paths 404, local model failure is reported gracefully", async () => {
  assert.equal((await call("home.example.in", "vi@example.com", "/__vini/vini.js")).status, 200);
  assert.equal((await call("home.example.in", "vi@example.com", "/__vini/vini.css")).status, 200);
  assert.equal((await call("home.example.in", "vi@example.com", "/__vini/../server.mjs")).status, 404);
  const dead = createVini({ data: () => ({ users, apps }), identity, dir, ollama: "http://127.0.0.1:1" });
  const s2 = http.createServer((q, r) => dead.handle(q, r)); await new Promise((r) => s2.listen(0, "127.0.0.1", r));
  const out = await new Promise((ok) => { const q = http.request({ host: "127.0.0.1", port: s2.address().port, path: "/__vini/ask", method: "POST", headers: { host: "home.example.in", "x-test": "vi@example.com", "x-vini": "1" } }, (r) => { let b = ""; r.on("data", (c) => (b += c)); r.on("end", () => ok(b)); }); q.end(JSON.stringify({ message: "hi" })); });
  assert.match(out, /not answering/); s2.close();
});

test("an answer survives a page reload: result is fetched by id, only by the same person", async () => {
  await ask("car.example.in", "babe@example.com", { id: "abc12345-reload", message: "hi" });
  let r = await call("car.example.in", "babe@example.com", "/__vini/result?id=abc12345-reload");
  assert.equal(r.status, 200); const j = JSON.parse(r.body); assert.equal(j.done, true); assert.equal(j.text, "Hello there");
  assert.equal((await call("car.example.in", "vi@example.com", "/__vini/result?id=abc12345-reload")).status, 404);   // someone else cannot read it
  assert.equal((await call("car.example.in", "babe@example.com", "/__vini/result?id=nope")).status, 404);
  assert.equal((await call("car.example.in", "babe@example.com", "/__vini/cancel?id=abc12345-reload", { method: "POST" })).status, 403); // needs x-vini
});

test("page range reaches the prompt with a rule against extrapolating; admin-only rules unchanged", async () => {
  await ask("fin.example.in", "three@example.com", { message: "total since Feb?", page: { title: "Overview", text: "Earned 1,000", range: "2026-11-14 to 2026-12-13" } });
  const s = lastChat.messages[0].content;
  assert.match(s, /showing the period 2026-11-14 to 2026-12-13/);
  assert.match(s, /do NOT extrapolate/);
  await ask("fin.example.in", "nikhil.prakash4@example.com", { message: "total since Feb?", page: { title: "Overview", text: "Earned 1,000", range: "2026-11-14 to 2026-12-13" } });
  assert.ok(!lastChat.messages[0].content.includes("2026-11-14"), "non-admin still gets no page context");
});

test("a failed or empty model answer is reported as an error line, never silence", async () => {
  const empty = http.createServer((q, r) => { r.writeHead(200); r.end(JSON.stringify({ message: { content: "" }, done: true }) + "\n"); });
  await new Promise((r) => empty.listen(0, "127.0.0.1", r));
  const v = createVini({ data: () => ({ users, apps }), identity, dir, ollama: `http://127.0.0.1:${empty.address().port}` });
  const s2 = http.createServer((q, r) => v.handle(q, r)); await new Promise((r) => s2.listen(0, "127.0.0.1", r));
  const out = await new Promise((ok) => { const q = http.request({ host: "127.0.0.1", port: s2.address().port, path: "/__vini/ask", method: "POST", headers: { host: "home.example.in", "x-test": "vi@example.com", "x-vini": "1" } }, (r) => { let b = ""; r.on("data", (c) => (b += c)); r.on("end", () => ok(b)); }); q.end(JSON.stringify({ id: "emptyempty-1", message: "hi" })); });
  assert.match(out, /"done":true/);    // the widget turns "done with no text" into an error + Retry
  s2.close(); empty.close();
});

test("question periods are understood (today = 13 Dec 2026)", () => {
  const t = new Date(Date.UTC(2026, 11, 13));
  const g = (q) => guessRange(q, t);
  assert.deepEqual(g("whats my earning since feb 2026 till today"), { from: "2026-02-01", to: "2026-12-13" });
  assert.deepEqual(g("how much did i earn since Feb"), { from: "2026-02-01", to: "2026-12-13" });
  assert.deepEqual(g("how much did i spend in march"), { from: "2026-03-01", to: "2026-03-31" });
  assert.deepEqual(g("spend in november 2025"), { from: "2025-11-01", to: "2025-11-30" });
  assert.deepEqual(g("income from jan to mar 2026"), { from: "2026-01-01", to: "2026-03-31" });
  assert.deepEqual(g("what did i spend this year"), { from: "2026-01-01", to: "2026-12-13" });
  assert.deepEqual(g("spent last month"), { from: "2026-11-01", to: "2026-11-30" });
  assert.deepEqual(g("spending in the last 3 months"), { from: "2026-09-14", to: "2026-12-13" });
  assert.equal(g("how much did i spend"), null);
  assert.ok(FIN.test("whats my earning since feb") && !FIN.test("how do i add a goal"));
});

test("admin gets the app's real numbers in the prompt; family member and outsiders never do; failures are stated", async () => {
  let calls = [], mode = "ok";
  const app = http.createServer((req, res) => {
    calls.push({ url: req.url, jwt: req.headers["cf-access-jwt-assertion"] });
    if (mode === "403") { res.writeHead(403); return res.end("{}"); }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ from: "2026-02-01", to: "2026-12-13", label: "1 Feb – 13 Dec 2026", earned: 3247067.46, spent: 3270755.26, net: -23687.8, by_month: [{ month: "2026-02", earned: 561428.01, spent: 1, net: 1 }, { month: "2026-03", earned: 346327, spent: 2, net: 2 }], top_spend_categories: [{ category: "Rent", rupees: 100 }], how_counted: "HOW-COUNTED", loans_received_not_counted: 0, unlabelled_credits_not_counted: 5 }));
  });
  await new Promise((r) => app.listen(0, "127.0.0.1", r));
  const d2 = fs.mkdtempSync(path.join(os.tmpdir(), "v3-")); fs.mkdirSync(path.join(d2, "guides"));
  fs.writeFileSync(path.join(d2, "apps.json"), JSON.stringify({ exp: { title: "Expense Tracker", scope: "admin", guide: "e.md", data: "expense" } })); fs.writeFileSync(path.join(d2, "guides/e.md"), "EXP-GUIDE");
  const vv = createVini({ data: () => ({ users, apps: [{ id: "exp", kind: "app", host: "exp.example.in", allowed: ["babe@example.com"] }] }), identity, dir: d2, ollama: `http://127.0.0.1:${ollama.address().port}`, expenseUrl: `http://127.0.0.1:${app.address().port}`, limits: { perMin: 50 } });
  const s3 = http.createServer((q, r) => vv.handle(q, r)); await new Promise((r) => s3.listen(0, "127.0.0.1", r));
  const post = (who, body, headers = {}) => new Promise((ok) => { const q = http.request({ host: "127.0.0.1", port: s3.address().port, path: "/__vini/ask", method: "POST", headers: { host: "exp.example.in", "x-test": who, "x-vini": "1", "cf-access-jwt-assertion": "TOKEN-" + who, ...headers } }, (r) => { let b = ""; r.on("data", (c) => (b += c)); r.on("end", () => ok(b)); }); q.end(JSON.stringify(body)); });
  // admin: real numbers, whole range, not the page's
  await post("vi@example.com", { message: "whats my earning since feb 2026 till today", page: { title: "Overview", text: "Earned 275,336.00", range: "2026-06-14 to 2026-12-13" } });
  let sys = lastChat.messages[0].content;
  assert.match(calls.at(-1).url, /from=2026-02-01&to=\d{4}-\d\d-\d\d/); assert.equal(calls.at(-1).jwt, "TOKEN-vi@example.com");   // the person's own JWT is what reaches the app
  assert.ok(sys.includes("₹32,47,067.46") && sys.includes("2026-02 earned ₹5,61,428.01") && sys.includes("authoritative"));
  assert.ok(!/use the app's Vini tab/.test(sys));
  // the same question from a family member: guide mode, the app is never even called
  const before = calls.length;
  await post("babe@example.com", { message: "whats my earning since feb 2026 till today" });
  assert.equal(calls.length, before); assert.ok(!lastChat.messages[0].content.includes("₹")); assert.match(lastChat.messages[0].content, /NO access to private figures/);
  // the app refuses (403): the prompt says so, no invented figures
  mode = "403"; await post("vi@example.com", { message: "how much did i spend last month" });
  assert.match(lastChat.messages[0].content, /DATA: could not be reached/);
  // a non-money question does not trigger a data call
  mode = "ok"; const n = calls.length; await post("vi@example.com", { message: "how do I add a payment by hand?" }); assert.equal(calls.length, n);
  s3.close(); app.close();
});

test.after(() => { srv.close(); ollama.close(); });
