// Run: cd apps/8300-dashboard && node --test test/     (no containers, no network)
import test from "node:test";
import assert from "node:assert";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";

process.env.UPSTREAM_HOST = "127.0.0.1";
process.env.ACCESS_REQUESTS = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "req-")), "requests.json");
const requests = await import("../../../security/access/requests.mjs");
const { createGate } = await import("../src/gate.mjs");

// fake upstream app
const upstream = http.createServer((req, res) => { res.writeHead(200, { "content-type": "text/plain" }); res.end(`hello ${req.headers["x-vol1-user"]}`); });
await new Promise((r) => upstream.listen(0, "127.0.0.1", r));
const port = upstream.address().port;
const apps = [
  { id: "fin", name: "Finance", host: "fin.example.in", port, open: true, kind: "app", allowed: ["ok@x.com"] },
  { id: "pho", name: "Photos", host: "photos.example.in", port, open: false, kind: "app", device_tokens: true, allowed: [] },
];
const ids = {};
const sent = [];
const gate = createGate({ data: () => ({ apps }), identity: async (req) => ids[req.headers["x-test"]] || { mode: "guest", reason: "no" }, requests, notify: async (t) => sent.push(t) });
const gw = http.createServer((req, res) => (gate.isGated(req) ? gate.handle(req, res) : (res.writeHead(404), res.end("not gated"))));
await new Promise((r) => gw.listen(0, "127.0.0.1", r));
const call = (host, who, opts = {}) => new Promise((ok, no) => {
  const r = http.request({ host: "127.0.0.1", port: gw.address().port, path: opts.path || "/", method: opts.method || "GET", headers: { host, "x-test": who, ...(opts.headers || {}) } }, (res) => {
    let b = ""; res.on("data", (c) => (b += c)); res.on("end", () => ok({ status: res.statusCode, text: async () => b }));
  });
  r.on("error", no); r.end(opts.body);
});

test("allowed user is proxied", async () => {
  ids.a = { mode: "access", email: "ok@x.com", name: "OK", admin: false };
  const r = await call("fin.example.in", "a"); assert.equal(r.status, 200); assert.equal(await r.text(), "hello ok@x.com");
});
test("user header cannot be spoofed", async () => {
  ids.a = { mode: "access", email: "ok@x.com" };
  const r = await call("fin.example.in", "a", { headers: { "x-vol1-user": "admin@evil" } }); assert.equal(await r.text(), "hello ok@x.com");
});
test("no identity -> 401, never proxied", async () => {
  const r = await call("fin.example.in", "nobody"); assert.equal(r.status, 401);
});
test("unknown email sees request page, not the app", async () => {
  ids.b = { mode: "guest", email: "new@x.com" };
  const r = await call("fin.example.in", "b"); const t = await r.text();
  assert.equal(r.status, 403); assert.match(t, /Request access/); assert.doesNotMatch(t, /hello/);
});
test("request is stored once, alerts once, and is pending", async () => {
  const post = () => call("fin.example.in", "b", { method: "POST", path: "/__gate/request", body: "note=hi", headers: { "content-type": "application/x-www-form-urlencoded" } });
  let t = await (await post()).text(); assert.match(t, /Request sent/);
  await post(); assert.equal(sent.length, 1); assert.match(sent[0], /new@x\.com/);
  assert.equal(requests.pending().length, 1);
  assert.match(await (await call("fin.example.in", "b")).text(), /Request sent/);
});
test("cross-site POST is refused", async () => {
  const r = await call("fin.example.in", "b", { method: "POST", path: "/__gate/request", body: "", headers: { origin: "https://evil.example" } }); assert.equal(r.status, 403);
});
test("rejected email gets the rejected page and cannot re-request", async () => {
  requests.decide("new@x.com", "rejected");
  assert.match(await (await call("fin.example.in", "b")).text(), /Not approved/);
  const r = await call("fin.example.in", "b", { method: "POST", path: "/__gate/request", body: "" }); assert.match(await r.text(), /Not approved/);
  assert.equal(sent.length, 1);
});
test("revoked user loses access immediately", async () => {
  ids.a = { mode: "access", email: "ok@x.com" }; apps[0].allowed = [];
  assert.equal((await call("fin.example.in", "a")).status, 403); apps[0].allowed = ["ok@x.com"];
});
test("strict (device token) apps are never handled by the gate", async () => {
  assert.equal((await call("photos.example.in", "a")).status, 404);
});
test("rate limits: per-IP and global", async () => {
  for (let i = 0; i < 3; i++) assert.equal(requests.submit({ email: `u${i}@x.com`, ip: "1.1.1.1" }).status, "new");
  assert.equal(requests.submit({ email: "u9@x.com", ip: "1.1.1.1" }).status, "limited");
  for (let i = 0; i < 20; i++) requests.submit({ email: `v${i}@x.com`, ip: `2.2.2.${i}` });
  assert.equal(requests.submit({ email: "w@x.com", ip: "9.9.9.9" }).status, "limited");
  assert.throws(() => requests.submit({ email: "not-an-email" }));
});
test.after(() => { upstream.close(); gw.close(); });
