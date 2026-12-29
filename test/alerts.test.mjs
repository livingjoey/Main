// Alerts and push services that are slow, silent, broken once, broken for good, or done with a phone: every phone gets each
// alert once, never twice, nobody waits for anybody else, and the admin reads what really went out. The push service and the
// phones are stand-ins on this computer; the phones run the hub's own alert script (/sw.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { createServer } from "node:http";
import { createECDH, createHmac, createDecipheriv, randomBytes } from "node:crypto";
import { startHub, PIN } from "./helpers.mjs";

const LIMIT = 2000, AGAIN = 2500;
const MISSING = { key: "alerts-test-1", sex: "female", age: "7", stand: 5, loc: "", swim: "no" };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (what, f, ms = 12e3) => { for (const end = Date.now() + ms; Date.now() < end; await wait(50)) if (await f()) return; assert.fail(`not in time: ${what}`); };

// One phone: its keys, how its push service behaves ("mode"), and what is on its screen after the hub's own script ran.
function phone(name, mode, swText) {
  const ecdh = createECDH("prime256v1"), pub = ecdh.generateKeys(), auth = randomBytes(16);
  const p = { name, mode, tries: [], taken: [], sounds: 0, list: new Map() };
  const store = new Map(), on = {};
  const cache = { match: async (k) => store.get(k), put: async (k, v) => void store.set(k, v), keys: async () => [...store.keys()], delete: async (k) => store.delete(k) };
  const self = { addEventListener: (t, f) => { on[t] = f; }, skipWaiting() {}, clients: { claim() {}, matchAll: async () => [] },
    registration: { showNotification: async (title, o) => { const had = o.tag && p.list.has(o.tag); if (!o.silent && (!had || o.renotify)) p.sounds++; p.list.set(o.tag || Symbol("no tag"), { title, body: o.body }); } } };
  vm.runInContext(swText, vm.createContext({ self, caches: { open: async () => cache }, Response, URL, setTimeout, console }));
  p.sub = (base) => ({ endpoint: `${base}/push/${name}`, keys: { p256dh: pub.toString("base64url"), auth: auth.toString("base64url") } });
  p.show = async (buf) => {
    const salt = buf.subarray(0, 16), as = buf.subarray(21, 21 + buf[20]), ct = buf.subarray(21 + buf[20]);
    const h = (k, d) => createHmac("sha256", k).update(d).digest(), ikm = h(h(auth, ecdh.computeSecret(as)), Buffer.concat([Buffer.from("WebPush: info\0"), pub, as, Buffer.from([1])]));
    const prk = h(salt, ikm), c = createDecipheriv("aes-128-gcm", h(prk, Buffer.from("Content-Encoding: aes128gcm\0\x01")).subarray(0, 16), h(prk, Buffer.from("Content-Encoding: nonce\0\x01")).subarray(0, 12));
    c.setAuthTag(ct.subarray(-16));
    const d = JSON.parse(Buffer.concat([c.update(ct.subarray(0, -16)), c.final()]).subarray(0, -1).toString());
    p.taken.push(d);
    let done; on.push({ data: { json: () => d }, waitUntil: (x) => { done = x; } }); await done;
  };
  return p;
}
async function pushService() {
  const phones = new Map();
  const srv = createServer((req, res) => {
    const parts = []; req.on("data", (d) => parts.push(d)); req.on("end", async () => {
      const p = phones.get(req.url.slice(6)), n = p.tries.push({ at: Date.now(), ttl: Number(req.headers.ttl) }), take = () => p.show(Buffer.concat(parts));
      const say = (code) => { res.writeHead(code); res.end(); };
      if (p.mode === "silent") return;                                                   // never answers, never delivers
      if (p.mode === "slow") { await take(); return void setTimeout(() => say(201), LIMIT * 0.6); }
      if (p.mode === "lost" && n === 1) { await take(); return void req.socket.destroy(); } // the phone has it, the answer gets lost
      if (p.mode === "late" && n === 1) { await take(); return; }                         // the phone has it, the answer never comes
      if (p.mode === "once" && n === 1 || p.mode === "always") return say(500);
      if (p.mode === "gone") return say(410);
      if (p.mode === "never") return say(403);
      await take(); say(201);
    });
  });
  await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
  return { phones, base: `http://127.0.0.1:${srv.address().port}`, stop: () => new Promise((ok) => { srv.close(ok); srv.closeAllConnections(); }) };
}
// A hub with guards LG101, LG102 ... one per mode, each with alerts on.
async function patrolWith(modes, env = {}) {
  const push = await pushService(), h = await startHub({ PUSH_TEST_HOSTS: "127.0.0.1", PUSH_LIMIT_MS: String(LIMIT), PUSH_AGAIN_MS: String(AGAIN), PUSH_TICK_MS: "200", ...env });
  const stop = async () => { await h.stop(); await push.stop(); };
  try {
    const sw = (await h.anyone("/sw.js")).body, all = [];
    assert.equal((await h.admin("/store/config/push", "PUT", { data: { enabled: true, waitMin: 0, quietFrom: "00:00", quietTo: "00:00", types: { logs: false, overdue: false } } })).status, 200);
    for (const [i, mode] of modes.entries()) {
      const id = 5001 + i, lg = `LG${101 + i}`;
      assert.equal((await h.admin(`/store/personnel/${id}`, "PUT", { data: { id, lgNumber: lg, name: `Test Guard ${lg}`, active: true, labelColor: "white", certs: ["BASIC"], daysOff: [] } })).status, 200);
      assert.equal((await h.admin(`/store/guard-pins/${id}/assign`, "POST", { pin: PIN, official: true })).status, 200);
      const p = phone(lg, mode, sw);
      push.phones.set(lg, p); all.push(Object.assign(p, { id }));
      assert.equal((await h.guard("/public/push/subscribe", lg, PIN, { method: "POST", body: { sub: p.sub(push.base), device: "Android", prefs: {} } })).status, 200);
    }
    const log = async () => (await h.admin("/store/push/log")).body.rows;
    return { h, push, phones: all, by: (mode) => all.find((p) => p.mode === mode), log, stop };
  } catch (e) { await stop(); throw e; }
}

test("a message to phones whose push services behave badly: once on every phone, never twice, and the answer says what went out", async () => {
  const t = await patrolWith(["ok", "slow", "silent", "once", "always", "gone", "never", "lost", "late", "ok"]);
  try {
    const t0 = Date.now(), r = await t.h.admin("/store/push/message", "POST", { to: "all", text: "Red flags today" });
    assert.equal(r.status, 200);
    const name = (m) => t.by(m).name;
    assert.equal(r.body.guards, 3, "only the phones whose service took it count as sent (two good ones and the slow one)");
    assert.deepEqual([...r.body.waiting].sort(), [name("silent"), name("once"), name("always"), name("lost"), name("late")].sort());
    assert.deepEqual([...r.body.gone].sort(), [name("gone"), name("never")].sort());
    const now = (await t.log()).find((x) => x.type === "message");
    assert.deepEqual([now.sent, now.waiting, now.failed], [3, 5, 1], "the list: the ones that get a second try are still being sent");
    await wait(LIMIT + AGAIN + LIMIT + 800);
    for (const [mode, tries] of [["ok", 1], ["slow", 1], ["silent", 2], ["once", 2], ["always", 2], ["gone", 1], ["never", 1], ["lost", 2], ["late", 2]]) assert.equal(t.by(mode).tries.length, tries, `tries for the phone "${mode}"`);
    for (const p of t.phones) {
      const gets = !["silent", "always", "gone", "never"].includes(p.mode);
      assert.equal(p.list.size, gets ? 1 : 0, `alerts on the screen of the phone "${p.mode}"`);
      assert.equal(p.sounds, gets ? 1 : 0, `times the phone "${p.mode}" rang`);
      if (p.tries[1]) assert.ok(p.tries[1].at - t0 < LIMIT + AGAIN + 600, "the second try comes soon");
    }
    const row = (await t.log()).find((x) => x.type === "message");
    assert.deepEqual([row.phones, row.sent, row.failed, row.waiting], [10, 6, 3, 0], "after the second try: 6 have it, 3 do not, 1 phone is gone");
    const ov = (await t.h.admin("/store/push/overview")).body;
    assert.equal(ov.stats.sent, 6);
    assert.deepEqual(ov.stats.failedWho.sort(), [name("silent"), name("always"), name("never")].sort());
    assert.equal(ov.guards.find((g) => g.lg === name("always")).phones[0].fails, 1, "two tries of one alert count as one failure");
    assert.equal(ov.guards.find((g) => g.lg === name("gone")).phones.length, 0);
  } finally { await t.stop(); }
});

test("schedule alerts: one silent push service holds up neither the other guards nor the next alerts", async () => {
  const t = await patrolWith(["silent", "silent", "silent", "ok"], { PUSH_LIMIT_MS: "30000" });
  try {
    await wait(700);   // the hub has seen everybody's day once
    const doc = structuredClone(t.h.docs.find((d) => d.collection === "weeks").data);
    t.phones.forEach((p, i) => { doc.entries[`${t.h.today}|300${5 + i * 100}x`] = { id: 7000 + i, date: t.h.today, slotId: 3005, personnelId: p.id, locked: true, source: "manual" }; });
    const t0 = Date.now();
    assert.equal((await t.h.admin(`/store/weeks/${t.h.week}`, "PUT", { data: doc })).status, 200);
    const last = t.phones[3];
    await until("the alert for the guard after three silent ones", () => last.taken.length, 4000);
    assert.match(last.taken[0].title, /^Today: you're on /);
    const first = Date.now() - t0;
    // and the next alert to the same guard is not held up either
    for (const [k, e] of Object.entries(doc.entries)) if (e.personnelId === last.id) delete doc.entries[k];
    assert.equal((await t.h.admin(`/store/weeks/${t.h.week}`, "PUT", { data: doc })).status, 200);
    await until("the second alert for the same guard", () => last.taken.length === 2, 4000);
    assert.ok(first < 3500, `first alert after ${first} ms`);
    assert.equal(last.tries.length, 2);
  } finally { await t.stop(); }
});

test("a newer alert of the same kind is not covered by the second try of an older one", async () => {
  const t = await patrolWith(["once"], { PUSH_AGAIN_MS: "2500" });
  try {
    await wait(700);
    const p = t.phones[0], doc = structuredClone(t.h.docs.find((d) => d.collection === "weeks").data);
    const put = async (slotId) => { doc.entries.x1 = { id: 7001, date: t.h.today, slotId, personnelId: p.id, locked: true, source: "manual" }; assert.equal((await t.h.admin(`/store/weeks/${t.h.week}`, "PUT", { data: doc })).status, 200); };
    await put(3005);
    await until("the first alert, refused", () => p.tries.length === 1);
    await put(3001);
    await until("the newer alert", () => p.taken.length === 1);
    await wait(3200);
    assert.equal(p.tries.length, 2, "the older alert is not sent again");
    assert.deepEqual([...p.list.values()].map((x) => x.title), ["Move to Stand 1"]);
  } finally { await t.stop(); }
});

test("a request that sets off an alert does not wait for the push service", async () => {
  const t = await patrolWith(["ok"], { PUSH_LIMIT_MS: "30000" });
  try {
    const sup = phone("B2", "silent", "");
    t.push.phones.set("B2", sup);
    assert.equal((await t.h.guard("/public/push/subscribe", "B2", PIN, { method: "POST", body: { sub: sup.sub(t.push.base), device: "Android", prefs: {} } })).status, 200);
    assert.equal((await t.h.admin("/store/push/rules", "PUT", { svg: { B2: { tor: true } } })).status, 200);
    const t0 = Date.now(), day = new Date(Date.now() + 20 * 864e5).toISOString().slice(0, 10);
    const r = await t.h.guard("/public/tor/new", "B1", PIN, { method: "POST", body: { type: "vacation", start: day, end: day } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    await until("the supervisor's alert is on its way", () => sup.tries.length === 1);
    assert.ok(Date.now() - t0 < 2000, "whoever asks has the answer at once");
  } finally { await t.stop(); }
});

test("a missing person alert: the second try comes after 3 seconds, and nobody waits for a silent phone", async () => {
  const t = await patrolWith(["ok", "once", "silent", "ok"]);
  try {
    assert.equal((await t.h.admin("/store/push/rules", "PUT", { types: { today: false } })).status, 200);   // no schedule alerts in between
    const week = structuredClone(t.h.docs.find((d) => d.collection === "weeks").data);
    t.phones.forEach((p, i) => { week.entries[`mp${i}`] = { id: 7100 + i, date: t.h.today, slotId: 3005, personnelId: p.id, locked: true, source: "manual" }; });
    assert.equal((await t.h.admin(`/store/weeks/${t.h.week}`, "PUT", { data: week })).status, 200);
    const t0 = Date.now(), r = await t.h.guard("/public/missing/report", "LG10", PIN, { method: "POST", body: MISSING });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.ok(Date.now() - t0 < 1500, "the guard who reports has the answer at once");
    await until("the good phones", () => t.phones.filter((p) => p.mode === "ok").every((p) => p.taken.length === 1), 1500);
    await until("the phone whose service failed once", () => t.by("once").taken.length === 1, 5000);
    assert.ok(Date.now() - t0 < 5000);
    await wait(1500);
    for (const p of t.phones.filter((x) => x.mode !== "silent")) assert.deepEqual([p.taken.length, p.sounds], [1, 1], `the phone "${p.name}" got it once`);
  } finally { await t.stop(); }
});
