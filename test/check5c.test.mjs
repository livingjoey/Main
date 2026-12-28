// What the last look at the Missing Person events found: nobody may read "stop searching", and no search may end unnoticed, while a
// person is still missing.
// Run with: node --test test/check5c.test.mjs
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createDecipheriv, createECDH, hkdfSync, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { startHub, PIN } from "./helpers.mjs";

const page = readFileSync(new URL("../index.html", import.meta.url), "utf8");
let hub, n = 0;
before(async () => { hub = await startHub(); });
after(async () => { await hub?.stop(); });
const post = (path, id, body) => hub.guard(`/public/missing${path}`, id, PIN, { method: "POST", body });
const report = async (id, more = {}) => { const r = await post("/report", id, { key: `check5c-report-${++n}`, sex: "male", age: "34", stand: 5, ...more }); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body.id; };
const see = async (id) => (await hub.guard("/public/missing", id, PIN)).body;

test("a guard who is off today and reported one of two events is not told to stop while the other one is open", async () => {
  const girl = await report("LG10", { sex: "female", age: "7", stand: 1 }), man = await report("LG30");
  let s = await see("LG30");
  assert.deepEqual(s.open.map((e) => e.id), [man], "LG30 has no post today and sees only the own report");
  assert.equal((await post("/close", "B1", { id: man, how: "found", note: "" })).status, 200);
  s = await see("LG30");
  assert.match(s.ended.at(-1).text, /^Still missing: girl, 7, Stand 1\. Keep searching\. B1 closed this event at \d+:\d\d [AP]M\.$/);
  assert.deepEqual(s.closed, [], "nor does a page from before the update say it");
  assert.equal((await post("/close", "B1", { id: girl, how: "found", note: "" })).status, 200);
  assert.match((await see("LG30")).ended.find((e) => e.id === man).text, /Stop searching for this person\.$/, "nobody is missing any more");
});

test("two supervisors close each other's duplicate at the same moment: the second is asked first, so the search does not end unnoticed", async () => {
  const a = await report("LG10", { age: "41", stand: 3 }), b = await report("LG20", { age: "41", stand: 4 });
  const both = await Promise.all([post("/close", "B1", { id: a, how: "notfound", note: "Same person as LG20's report", others: [b] }), post("/close", "B2", { id: b, how: "notfound", note: "Same person as LG10's report", others: [a] })]);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]);
  const second = both.find((r) => r.status === 409).body.error, late = both[0].status === 409 ? "B1" : "B2", left = late === "B1" ? a : b;
  assert.equal(second, late === "B1" ? "B2 just closed man, 41, Stand 4 as not found too. Slide again only if nobody is missing." : "B1 just closed man, 41, Stand 3 as not found too. Slide again only if nobody is missing.");
  assert.deepEqual((await see(late)).open.map((e) => e.id), [left], "one search is still open");
  // The page has read the list again: now it names no other event, and sliding again closes this one.
  assert.equal((await post("/close", late, { id: left, how: "notfound", note: "It was a mistake", others: [] })).status, 200);
  assert.equal((await see(late)).open.length, 0);
  // The answer got lost on the way and the supervisor slides again: it is closed as they wanted, not "somebody already closed it".
  assert.equal((await post("/close", late, { id: left, how: "notfound", note: "It was a mistake", others: [] })).status, 200);
  assert.equal((await post("/close", late, { id: left, how: "found", note: "" })).body.error, "You already closed this event as not found.");
});

test("closing several of your own, and a page from before the update, are not held up", async () => {
  const a = await report("LG10", { age: "50" }), b = await report("LG20", { age: "51" }), c = await report("LG30", { age: "52" });
  assert.equal((await post("/close", "B1", { id: a, how: "notfound", note: "Mistake", others: [b, c] })).status, 200);
  assert.equal((await post("/close", "B1", { id: b, how: "notfound", note: "Mistake", others: [a, c] })).status, 200, "one's own");
  assert.equal((await post("/close", "B2", { id: c, how: "found", note: "", others: [a, b] })).status, 200, "somebody was found");
  const d = await report("LG10", { age: "53" });
  assert.equal((await post("/close", "B2", { id: d, how: "notfound", note: "Mistake" })).status, 200, "a page that names no others");
});

test("the closing window reads the open events again when they change, and names them to the hub", () => {
  const i = page.indexOf("function closeAsk(e){"), code = page.slice(i, page.indexOf("function ask(id,t,who", i));
  assert.ok(i > 0);
  assert.match(code, /S\.pop\._now=\(\)=>\{others=S\.d\.open\.filter\(x=>x\.id!==e\.id\);draw\(\)\}/);
  assert.match(code, /send\(P,"\/close",\{id:e\.id,how,note:i\.value,others:others\.map\(x=>x\.id\)\}/);
  assert.match(page, /paint\(\);S\.log\?\.\(\);S\.pop\?\._now\?\.\(\);/);
});

test("the phone's Back button asks in the guards' windows with a text box too: closing note, update", () => {
  assert.match(page, /\/\*bps-back-end\*\/\nwindow\.bpsBackAsk = bpsBackAsk;/);
  const i = page.indexOf("function layer(cls,h,label){"), layer = page.slice(i, page.indexOf("\n", i));
  const asks = [], back = [], unpop = () => "unpop", open = (ask, more = {}) => { back.length = asks.length = 0; const o = { firstElementChild: "sheet", append() {}, ...more }, document = { createElement: () => o, body: { append() {} }, documentElement: { classList: { add() {} } } };
    const make = new Function("S", "document", "window", "unpop", "shut", `${layer}; return layer`)({}, document, { bpsBack: (el, close) => back.push(close), ...(ask ? { bpsBackAsk: (el, close) => { asks.push([el, close]); return () => "asks first"; } } : {}) }, unpop, () => "shut");
    make(" pop", "", ""); make("", "", ""); return back.map((close) => close()); };
  assert.deepEqual(open(true), ["asks first", "shut"], "a window on top asks, the sheet below closes");
  assert.deepEqual(asks, [["sheet", unpop]], "the question stands in the white box");
  assert.deepEqual(open(true, { _keep: () => "picks kept" }), ["picks kept", "shut"], "a window that keeps what was picked has nothing to ask");
  assert.deepEqual(open(false), ["unpop", "shut"], "and Back works also without it");
  // A time off request that was started is kept (see dayboss.test.mjs), so its window has nothing to ask.
  assert.match(page, /classList\.add\("tor-lock"\);window\.bpsBack\?\.\(ov,close\);/);
});

test("a closing alert that needs its second try does not say stop searching when somebody was reported in between", async () => {
  // A push service that says no to the first try of the closing, and a phone that can read what it gets.
  const got = [], keys = createECDH("prime256v1"), pub = keys.generateKeys(), auth = randomBytes(16); let no = false;
  const read = (b) => {
    const salt = b.subarray(0, 16), as = b.subarray(21, 21 + b[20]), hk = (s, k, i, n) => Buffer.from(hkdfSync("sha256", k, s, i, n));
    const ikm = hk(auth, keys.computeSecret(as), Buffer.concat([Buffer.from("WebPush: info\0"), pub, as]), 32), data = b.subarray(21 + b[20]);
    const d = createDecipheriv("aes-128-gcm", hk(salt, ikm, "Content-Encoding: aes128gcm\0", 16), hk(salt, ikm, "Content-Encoding: nonce\0", 12)); d.setAuthTag(data.subarray(-16));
    const t = Buffer.concat([d.update(data.subarray(0, -16)), d.final()]); return JSON.parse(t.subarray(0, t.lastIndexOf(2)).toString());
  };
  const srv = createServer((req, res) => { const c = []; req.on("data", (x) => c.push(x)); req.on("end", () => { const m = read(Buffer.concat(c)); got.push({ ...m, taken: !no }); res.writeHead(no ? 503 : 201); res.end(); }); });
  await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
  const h = await startHub({ PUSH_TEST_HOSTS: "127.0.0.1" });
  try {
    const send = (path, id, body) => h.guard(`/public/missing${path}`, id, PIN, { method: "POST", body }), until = async (f) => { for (const end = Date.now() + 9000; Date.now() < end; await new Promise((r) => setTimeout(r, 40))) { const v = got.find(f); if (v) return v; } assert.fail(JSON.stringify(got)); };
    assert.equal((await h.guard("/public/push/subscribe", "LG20", PIN, { method: "POST", body: { sub: { endpoint: `http://127.0.0.1:${srv.address().port}/p`, keys: { p256dh: pub.toString("base64url"), auth: auth.toString("base64url") } }, device: "Android", prefs: {} } })).status, 200);
    const man = (await send("/report", "LG10", { key: "check5c-late-1", sex: "male", age: "34", stand: 5 })).body.id;
    await until((m) => m.title === "Missing: man, 34, Stand 5");
    no = true;
    assert.equal((await send("/close", "B1", { id: man, how: "found", note: "" })).status, 200);
    assert.equal((await until((m) => /^Closed/.test(m.title))).body, "B1 closed the event. Stop searching for this person.", "right when it was sent, but it did not arrive");
    no = false;
    assert.equal((await send("/report", "LG10", { key: "check5c-late-2", sex: "female", age: "7", stand: 1 })).status, 200);
    const late = await until((m) => /^Closed/.test(m.title) && m.taken);
    assert.deepEqual([late.title, late.body], ["Closed: man, 34, found", "Still missing: girl, 7, Stand 1. Keep searching. B1 closed this event."]);
  } finally { await h.stop(); await new Promise((ok) => { srv.close(ok); srv.closeAllConnections(); }); }
});

test("the title and labels of a report window follow dark mode", () => {
  assert.match(page, /\.wo-pop \.dl-h h2\{color:var\(--ink\)\}\.wo-pop \.wo-mpd small\{color:var\(--muted\)\}/);
});
