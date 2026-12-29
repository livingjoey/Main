// Closing a Missing Person event in two ways, skipping the welcome animation, and incident reports that wait for their release.
// Run with: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { createServer } from "node:http";
import { createECDH, randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { startHub, PIN } from "./helpers.mjs";

const KEY = "guard5-read-key-for-the-test-only-0123456789";
const page = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const until = async (what, f) => { for (const end = Date.now() + 8000; Date.now() < end; await new Promise((r) => setTimeout(r, 40))) { const v = await f(); if (v) return v; } assert.fail(`not in time: ${what}`); };

// A hub where two supervisors and two guards have alerts on. The push service is a stand-in that takes everything.
async function patrol(env = {}) {
  const srv = createServer((req, res) => { req.resume(); req.on("end", () => { res.writeHead(201); res.end(); }); });
  await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
  const h = await startHub({ PUSH_TEST_HOSTS: "127.0.0.1", HUB_READ_KEY: KEY, ...env });
  for (const lg of ["B1", "B2", "LG10", "LG20"]) {
    const sub = { endpoint: `http://127.0.0.1:${srv.address().port}/push/${lg}`, keys: { p256dh: createECDH("prime256v1").generateKeys().toString("base64url"), auth: randomBytes(16).toString("base64url") } };
    assert.equal((await h.guard("/public/push/subscribe", lg, PIN, { method: "POST", body: { sub, device: "Android", prefs: {} } })).status, 200);
  }
  let n = 0;
  const post = (path, id, body) => h.guard(`/public/missing${path}`, id, PIN, { method: "POST", body });
  const report = async (id, more = {}) => { const r = await post("/report", id, { key: `guard5-report-${++n}`, sex: "male", age: "34", stand: 5, ...more }); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body.id; };
  const see = async (id) => { const r = await h.guard("/public/missing", id, PIN); assert.equal(r.status, 200); return r.body; };
  const alerts = async () => (await h.admin("/store/push/log")).body.rows.filter((r) => r.type === "missing");
  const alert = (title) => until(`the alert "${title}"`, async () => (await alerts()).find((r) => r.title === title));
  const log = async (id) => (await h.admin("/store/watchtower/missing")).body.events.find((e) => e.id === id);
  const ro = async (id) => (await h.anyone("/ro/missing-persons", { headers: { "x-hub-read-key": KEY } })).body.events.find((e) => e.id === id);
  const stop = async () => { await h.stop(); await new Promise((ok) => { srv.close(ok); srv.closeAllConnections(); }); };
  return { h, post, report, see, alerts, alert, log, ro, stop };
}
const NOTE = "Same person as LG10's report";

// ---------- 1. Closing a Missing Person event ----------

test("two reports of the same person: one closed as a duplicate sends the note, and nobody is told to stop searching", async () => {
  const t = await patrol();
  try {
    const real = await t.report("LG10"), twin = await t.report("LG20");
    for (const note of [undefined, "", "   "]) {
      const r = await t.post("/close", "B1", { id: twin, how: "notfound", note });
      assert.equal(r.status, 400, "a note is needed");
      assert.equal(r.body.error, "Say why you are closing it. Everyone on duty gets your note.");
    }
    assert.equal((await t.post("/close", "B1", { id: twin, how: "maybe", note: NOTE })).status, 400, "an answer nobody knows is not taken for found");
    assert.deepEqual((await t.see("B1")).open.map((e) => e.id), [twin, real], "both are still open");
    assert.equal((await t.post("/close", "LG20", { id: twin, how: "notfound", note: NOTE })).status, 403, "only a supervisor closes");

    const r = await t.post("/close", "B1", { id: twin, how: "notfound", note: NOTE });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const a = await t.alert("Closed, not found: man, 34");
    assert.equal(a.body, `Still missing: man, 34, Stand 5. Keep searching. B1 closed this event: ${NOTE}.`);
    assert.ok(!(await t.alerts()).some((x) => /stop searching/i.test(x.body) || /, found$/.test(x.title)), "no alert says found or stop searching");

    const s = await t.see("LG10");
    assert.deepEqual(s.open.map((e) => e.id), [real]);
    assert.equal(s.ended.length, 1);
    assert.equal(s.ended[0].title, "Closed, not found: man, 34");
    assert.match(s.ended[0].text, /^Still missing: man, 34, Stand 5\. Keep searching\. B1 closed this event at \d+:\d\d [AP]M: Same person as LG10's report\.$/);
    assert.deepEqual(s.closed, [], "a page from before the update, which can only say found, hears nothing wrong");
    assert.match((await t.see("LG20")).log.find((e) => e.k === `m${twin}`).text, /Closed, not found, \d+:\d\d [AP]M by B1: Same person/, "the reporter's own log");
    const e = await t.log(twin);
    assert.deepEqual([e.status, e.how, e.closeNote], ["closed", "notfound", NOTE], "the admin's log");
    assert.equal((await t.ro(twin)).closedAs, "not found");
    assert.equal((await t.ro(real)).closedAs, null);
    assert.ok(!JSON.stringify(await t.ro(twin)).includes("Same person"), "the typed note stays out of /ro");
  } finally { await t.stop(); }
});

test("found: everybody is told to stop, but not while somebody else is still missing", async () => {
  const t = await patrol();
  try {
    const man = await t.report("LG10"), girl = await t.report("LG20", { sex: "female", age: "7", stand: 1 });
    assert.equal((await t.post("/close", "B1", { id: man, how: "found", note: "With family" })).status, 200);
    assert.equal((await t.alert("Closed: man, 34, found")).body, "Still missing: girl, 7, Stand 1. Keep searching. B1 closed this event.");
    let s = await t.see("LG10");
    assert.match(s.ended[0].text, /^Still missing: girl, 7, Stand 1\. Keep searching\. /);
    assert.deepEqual(s.closed, [], "a page from before the update does not say stop searching either");

    // Marked found by a guard, but not closed yet: still an open event.
    const boy = await t.report("LG10", { age: "9", stand: 5 });
    assert.equal((await t.post("/found", "LG20", { id: girl, where: "Stand 2" })).status, 200);
    assert.equal((await t.post("/close", "B2", { id: boy, how: "found", note: "" })).status, 200);
    assert.equal((await t.alert("Closed: boy, 9, found")).body, "Still open: girl, 7, Stand 1, marked found. B2 closed this event.");

    // The last one, and the page is one from before the update: no choice is sent.
    await new Promise((r) => setTimeout(r, 1100)); // the hub keeps whole seconds
    assert.equal((await t.post("/close", "B1", { id: girl, note: "" })).status, 200);
    assert.equal((await t.alert("Closed: girl, 7, found")).body, "B1 closed the event. Stop searching for this person.");
    s = await t.see("LG20");
    assert.deepEqual(s.open, []);
    assert.equal(s.ended.at(-1).id, girl, "the last one closed comes last");
    assert.match(s.ended.at(-1).text, /^B1 closed the event at \d+:\d\d [AP]M\. Stop searching for this person\.$/);
    assert.ok(s.closed.some((c) => c.id === girl && c.who === "girl, 7" && c.closedBy === "B1" && c.closedAt), "what an old page reads");
    assert.match(s.log.find((e) => e.k === `m${girl}`).text, /Found \d+:\d\d [AP]M, Stand 2\. Closed \d+:\d\d [AP]M by B1/);
    assert.match((await t.see("LG10")).log.find((e) => e.k === `m${man}`).text, /Closed, found, \d+:\d\d [AP]M by B1: With family/);
    assert.deepEqual([(await t.log(girl)).how, (await t.ro(girl)).closedAs], ["found", "found"]);
  } finally { await t.stop(); }
});

test("an event a guard marked as found can still be closed without finding, and two supervisors cannot both close one", async () => {
  const t = await patrol();
  try {
    const id = await t.report("LG10");
    assert.equal((await t.post("/found", "LG20", { id, where: "" })).status, 200);
    const both = await Promise.all([t.post("/close", "B1", { id, how: "notfound", note: "Reported by mistake." }), t.post("/close", "B2", { id, how: "found", note: "" })]);
    assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]);
    const first = both[0].status === 200 ? "B1" : "B2", how = first === "B1" ? "not found" : "found";
    assert.equal(both.find((r) => r.status === 409).body.error, `${first} already closed this event as ${how}.`);
    const e = await t.log(id);
    assert.equal(e.closedBy, first);
    assert.equal(e.updates.filter((u) => u.kind === "close").length, 1);
    await t.alert(first === "B1" ? "Closed, not found: man, 34" : "Closed: man, 34, found");
    assert.equal((await t.alerts()).filter((a) => /^Closed/.test(a.title)).length, 1, "one alert, not two");

    const again = await t.report("LG10", { age: "35" });
    assert.equal((await t.post("/found", "LG20", { id: again, where: "Stand 1" })).status, 200);
    assert.equal((await t.post("/close", "B1", { id: again, how: "notfound", note: "x".repeat(400) })).status, 200);
    const a = await t.alert("Closed, not found: man, 35");
    assert.ok(a.body.length < 200, "a long note is cut in the alert");
    assert.match((await t.see("LG10")).log.find((x) => x.k === `m${again}`).text, /Marked found \d+:\d\d [AP]M, Stand 1\. Closed, not found, /);
  } finally { await t.stop(); }
});

test("events closed before the hub kept how they ended read as found, as they always did", async () => {
  const dir = mkdtempSync(join(tmpdir(), "guard5-")), file = join(dir, "hub.db"), old = new DatabaseSync(file);
  old.exec(`CREATE TABLE missing_events (id INTEGER PRIMARY KEY AUTOINCREMENT, key TEXT NOT NULL UNIQUE, status TEXT NOT NULL DEFAULT 'live', by TEXT NOT NULL, at TEXT NOT NULL DEFAULT (datetime('now')), info TEXT NOT NULL,
    found_by TEXT, found_at TEXT, found_where TEXT, closed_by TEXT, closed_at TEXT, close_note TEXT)`);
  old.prepare("INSERT INTO missing_events (key, status, by, info, closed_by, closed_at, close_note) VALUES ('guard5-old-1', 'closed', 'LG10', ?, 'B1', datetime('now'), 'Back with family')").run(JSON.stringify({ age: "34", name: "", sex: "male", swim: "", wear: {}, stand: 5, loc: "" }));
  old.close();
  const t = await patrol({ DB_PATH: file });
  try {
    const e = await t.log(1);
    assert.deepEqual([e.status, e.how, e.closeNote], ["closed", "found", "Back with family"]);
    assert.equal((await t.ro(1)).closedAs, "found");
    const s = await t.see("LG10");
    assert.match(s.log[0].text, /Man, 34\. Closed \d+:\d\d [AP]M by B1: Back with family\./);
    assert.match(s.ended[0].text, /^B1 closed the event at .* Stop searching for this person\.$/);
  } finally { await t.stop(); rmSync(dir, { recursive: true, force: true }); }
});

// ---------- 2. One tap skips the welcome animation ----------

// The page's own player, with a clock and a stand-in for the few things of the browser it uses.
function welcome({ look = "Original", replay = false, slow = false } = {}) {
  const a = page.indexOf("function gpWelcome(id,replay){"), b = page.indexOf("window.gpWelcome=gpWelcome;");
  assert.ok(a > 0 && b > a, "the page has the welcome player");
  let now = 1000, timers = [];
  const on = {}, keys = new Set(), cls = new Set(), started = [];
  const ov = { style: {}, classList: { add: (c) => cls.add(c) }, setAttribute() {}, querySelectorAll: () => [{ decode: () => slow ? new Promise(() => {}) : Promise.resolve() }], addEventListener: (t, f) => { on[t] = f; }, remove() { ov.gone = true; } };
  const box = {
    document: { createElement: () => ov, body: { append() {} } }, window: {}, gpEmblem: () => "", esc: String, matchMedia: () => ({ matches: false }),
    Date: { now: () => now }, setTimeout: (f, ms) => timers.push({ f, at: now + ms }), Promise,
    addEventListener: (t, f) => keys.add(f), removeEventListener: (t, f) => keys.delete(f)
  };
  if (look === "Christmas") box.window.xmasWelcome = { on: () => true, dress() {}, start: () => started.push(now) };
  vm.runInNewContext(`${page.slice(a, b)}; this.play = gpWelcome;`, box);
  box.play("LG10", replay);
  const go = async (ms) => { for (const end = now + ms; ;) { await new Promise((r) => setImmediate(r)); const t = timers.filter((x) => x.at <= end).sort((x, y) => x.at - y.at)[0]; if (!t) { now = end; return; } timers.splice(timers.indexOf(t), 1); now = t.at; t.f(); } };
  const key = (k, repeat = false) => { let stopped = false; const e = { key: k, repeat, preventDefault() {}, stopImmediatePropagation() { stopped = true; } }; for (const f of [...keys]) f(e); return stopped ? "kept" : "to the page"; };
  return { ov, cls, on, go, key, started, ended: () => cls.has("out") };
}

test("one tap skips the welcome, in both looks, also while its pictures are still loading", async () => {
  assert.match(page, /\.gp-wb\.out\{[^}]*pointer-events:none/, "while it fades, taps go to the page");
  for (const look of ["Original", "Christmas"]) for (const slow of [false, true]) for (const replay of [false, true]) {
    const w = welcome({ look, slow, replay });
    await w.go(300);
    assert.equal(w.cls.has("go"), !slow, "playing, unless its pictures are still loading");
    assert.equal(w.ended(), false);
    w.on.pointerdown?.();
    assert.equal(w.ended(), false, "not on the first touch: the rest of the tap would press the page underneath");
    w.on.click();
    assert.equal(w.ended(), true, "one tap ends it");
    await w.go(300); w.on.click();
    assert.equal(w.ov.style.pointerEvents, "auto", "the second tap of a double tap presses nothing underneath either");
    await w.go(100);
    assert.equal(w.ov.style.pointerEvents, "", "after that taps go to the page, though it is still fading"); assert.ok(!w.ov.gone);
    await w.go(300);
    assert.equal(w.ov.gone, true);
    const n = w.started.length; await w.go(9000);
    assert.deepEqual([w.started.length, w.cls.has("go")], [n, !slow], "it does not start after it was skipped");
  }
});

test("Escape and Enter skip the welcome too, and press nothing underneath", async () => {
  for (const k of ["Escape", "Enter"]) {
    const w = welcome();
    await w.go(300);
    assert.equal(w.key("a"), "to the page"); assert.equal(w.ended(), false, "no other key");
    assert.equal(w.key(k, true), "kept"); assert.equal(w.ended(), false, "a key that was already down when it began does not skip it");
    assert.equal(w.key(k), "kept"); assert.equal(w.ended(), true);
    assert.equal(w.key(k, true), "kept", "held down, it does not press the page");
    assert.equal(w.key(k), "to the page", "the next press does");
  }
});

test("untouched, the welcome ends by itself; a finger that is down at that moment is waited for", async () => {
  const w = welcome();
  await w.go(5200); assert.equal(w.ended(), false);
  await w.go(200); assert.equal(w.ended(), true);
  assert.equal(w.key("Enter"), "to the page");
  const f = welcome();
  await f.go(5200); f.on.pointerdown(); await f.go(400);
  assert.equal(f.ended(), false, "the tap still belongs to the welcome");
  await f.go(1000); assert.equal(f.ended(), true, "and it never stays");
});

// ---------- 3. Incident reports wait for their release ----------

const INCIDENT = { key: "guard5-incident-1", cat: "Rescue", what: "Rip current", place: { k: "stand", stand: 5, loc: "" }, people: 2, note: "Two swimmers brought in", res: ["Stand 1"] };
const SOON = "Report Incident is coming soon. For now, enter incidents in Watchtower.";

test("the hub refuses incident reports until they are released, and keeps and shows the ones it has", async () => {
  const dir = mkdtempSync(join(tmpdir(), "guard5-")), file = join(dir, "hub.db"), h = await startHub({ DB_PATH: file });
  try {
    const post = (path, id, body) => h.guard(`/public/missing/${path}`, id, PIN, { method: "POST", body }), see = async (id) => (await h.guard("/public/missing", id, PIN)).body;
    assert.equal((await see("LG10")).incOpen, false, "the page hears it from the hub");
    const r = await post("incident", "LG10", INCIDENT);
    assert.deepEqual([r.status, r.body.error], [403, SOON]);
    assert.deepEqual([(await see("LG10")).log, (await see("LG10")).incs], [[], []], "nothing was stored");
    // One that is already in the hub, with another guard on it.
    const db = new DatabaseSync(file);
    db.prepare("INSERT INTO incident_notes (key, by, day, at, cat, stand, loc, note, what, info, alerted) VALUES ('guard5-had-1', 'LG10', ?, ?, 'Medical', 5, '', 'Cleaned and covered', 'Cut or scrape', ?, 1)").run(h.today, new Date().toISOString(), JSON.stringify({ res: ["Stand 1"], who: { "Stand 1": ["LG20"] } }));
    const row = () => JSON.stringify(db.prepare("SELECT * FROM incident_notes").all()), had = row(), id = JSON.parse(had)[0].id;
    for (const [path, body] of [["incedit", { id, note: "changed" }], ["incundo", { key: "guard5-had-1" }], ["incident", { ...INCIDENT, key: "guard5-had-1" }]]) {
      const x = await post(path, "LG10", body);
      assert.deepEqual([x.status, x.body.error], [403, SOON], path);
    }
    assert.equal(row(), had, "the stored one is untouched");
    db.close();
    const s = await see("LG10");
    assert.match(s.log[0].text, /Cut or scrape\. .*Cleaned and covered\./, "it is still in the guard's Log");
    assert.equal((await see("LG20")).incs.length, 1, "and with the guard who was added to it");
    assert.equal((await post("logmark", "LG10", { k: s.log[0].k, on: true })).body.log[0].done, true, "and can be marked as submitted");
    // Missing Person and Lost and found are not incidents.
    assert.equal((await post("report", "LG10", { key: "guard5-open-1", age: "8", stand: 5 })).status, 200);
    assert.equal((await post("lost", "LG10", { key: "guard5-open-2", at: new Date(Date.now() - 6e5).toISOString(), stand: 5, note: "Blue cooler" })).status, 200);
  } finally { await h.stop(); rmSync(dir, { recursive: true, force: true }); }
});

test("released, incident reports work as before, and the page has no switch of its own", async () => {
  const h = await startHub({ INCIDENT_REPORTS: "on" });
  try {
    const post = (path, body) => h.guard(`/public/missing/${path}`, "LG10", PIN, { method: "POST", body });
    const r = await post("incident", INCIDENT);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.incOpen, true);
    assert.equal((await post("incedit", { id: r.body.inc, note: "Two swimmers, both fine" })).status, 200);
    assert.match((await h.guard("/public/missing", "LG10", PIN)).body.log[0].text, /Rip current\. 2 people involved\. Also there: Stand 1\. Two swimmers, both fine\./);
    assert.equal((await post("incident", { ...INCIDENT, key: "guard5-incident-2" })).status, 200);
    const undone = await post("incundo", { key: "guard5-incident-2" });
    assert.deepEqual([undone.status, undone.body.log.length], [200, 1]);
  } finally { await h.stop(); }
  assert.ok(page.includes("const incSoon=()=>S.d?.incOpen!==true"), "the page asks the hub");
  assert.ok(!page.includes("INC_SOON"), "and has no second switch");
});
