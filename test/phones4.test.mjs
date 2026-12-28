// Guard pages on phones, fourth round. Run with: node --test test/phones4.test.mjs
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { startHub, PIN } from "./helpers.mjs";

let hub;
before(async () => { hub = await startHub(); });
after(async () => { await hub?.stop(); });

const page = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const cut = (from, to) => { const a = page.indexOf(from), b = page.indexOf(to, a); assert.ok(a > 0 && b > a, from); return page.slice(a, b); };

// ---------- All Today and All Week ask the hub before the later scripts of the page have arrived ----------
// The page's own loaders with nothing else of the page there, talking to the test hub.
function early(hash, remembered) {
  const sent = [], box = {
    AbortController, Error, Object, Promise, setTimeout: (f, ms) => { const t = setTimeout(f, ms); t.unref?.(); return t; }, clearTimeout, encodeURIComponent,
    document: { readyState: "loading" }, addEventListener() {}, hn: new Map(), gvrKey: () => null, Yn() {},
    wt: "hosted", location: { hash }, Fu: () => remembered,
    Xn: class extends Error { constructor(m, wrong) { super(m); this.wrong = wrong; } },
    fetch: (u, o) => { sent.push(o.headers); return fetch(hub.base + u, { ...o, headers: { ...o.headers, "x-forwarded-for": hub.addr() } }); }
  };
  vm.runInNewContext(`${cut("/*bps-net-start*/", "/*bps-net-end*/")}\n${cut("async function fg(e,t,r){", "var un=e=>")}\nthis.bpsNet = bpsNet; this.pg = pg; this.fg = fg;`, box);
  return { box, sent };
}

test("All Today and All Week say whose PIN it is, also before the later scripts of the page are there", async () => {
  const a = early("#day", "LG10"), week = await a.box.pg(undefined, PIN);
  assert.equal(week.weekStart, hub.week, "the week, and no question for a PIN");
  assert.equal(a.sent[0]["x-guard-id"], "LG10");
  const wrong = await early("#week", "LG10").box.pg(undefined, "1599").catch((e) => e);
  assert.equal(wrong.message, "That PIN is not right.", "a wrong PIN is still a wrong PIN");
  assert.equal(wrong.wrong, true);
  const nobody = early("#day", ""), ask = await nobody.box.pg(undefined, PIN).catch((e) => e);
  assert.equal(ask.message, "Enter your number and your PIN.", "a phone that remembers nobody is asked for both");
  assert.ok(!("x-guard-id" in nobody.sent[0]));
  const bare = early("#day", "LG10");
  await bare.box.pg(undefined, "").catch(() => {});
  assert.ok(!("x-guard-id" in bare.sent[0]), "no PIN, no number");
});

test("the number sent is the one on the page first, then the one the phone remembers, and never replaces one that is there", async () => {
  const a = early("#my/lg20", "LG10");
  assert.equal((await a.box.fg("LG20", undefined, PIN)).id, "LG20");
  assert.equal(a.sent[0]["x-guard-id"], "LG20");
  const b = early("#day", "LG10");
  await b.box.bpsNet("/public/week", { headers: { "x-access-pin": PIN, "x-guard-id": "LG30" } });
  assert.equal(b.sent[0]["x-guard-id"], "LG30");
  const c = early("#training/LG10", "LG10"), r = await c.box.bpsNet("/public/training/log", { method: "POST", headers: { "content-type": "application/json", "x-requested-with": "bps", "x-access-pin": PIN }, body: JSON.stringify({ id: "LG10", workout: "run1" }) });
  assert.equal(r.status, 200, "a workout logged that early is not refused either");
});

// ---------- A second guard on the same phone ----------
test("the task card of a second guard on the same phone is asked for at once", async () => {
  const from = page.indexOf('api("/public/gtasks")'), src = page.slice(page.lastIndexOf("async function refresh(force){", from), page.indexOf("function card(){", from));
  let who = "LG10";
  const asked = [], S = { lg: null, list: null, at: 0, busy: false }, box = { S, Date, Promise, lgNow: () => who, pin: () => PIN, card() {}, draw() {}, api: async () => { asked.push(S.lg); return { tasks: [{ id: S.lg }] }; } };
  vm.runInNewContext(src + "\nthis.refresh = refresh;", box);
  await box.refresh();
  await box.refresh();
  assert.deepEqual(asked, ["LG10"], "the same guard: once a minute");
  who = "LG20";
  await box.refresh();
  assert.deepEqual(asked, ["LG10", "LG20"], "another guard: straight away");
  assert.deepEqual(S.list.map((t) => t.id), ["LG20"]);
  await box.refresh();
  assert.equal(asked.length, 2, "and then once a minute again");
});

// ---------- What an iPhone is told about alerts ----------
test("the status answer says whether the Home Screen app on the same kind of phone has its alerts on", async () => {
  const keys = { p256dh: "B".repeat(87), auth: "a".repeat(22) }, status = async (id, device) => (await hub.guard(`/public/push/status?device=${encodeURIComponent(device)}`, id, PIN)).body;
  assert.equal((await status("LG10", "iPhone")).app, false, "nothing turned on yet");
  const on = await hub.guard("/public/push/subscribe", "LG10", PIN, { method: "POST", body: { sub: { endpoint: "https://web.push.apple.com/made-up-1", keys }, device: "iPhone (Home Screen)", prefs: {} } });
  assert.equal(on.status, 200, JSON.stringify(on.body));
  assert.equal((await status("LG10", "iPhone")).app, true, "the same guard in a browser tab on an iPhone");
  assert.equal((await status("LG10", "iPad")).app, false, "another kind of device");
  assert.equal((await status("LG20", "iPhone")).app, false, "another guard");
});

test("an iPhone that is too old for alerts is told that, a newer one is not", () => {
  const src = cut("const OLD=IOS&&", "\n// This is the browser, and the app"), ua = (v) => `Mozilla/5.0 (iPhone; CPU iPhone OS ${v} like Mac OS X) AppleWebKit/605.1.15`;
  const old = (userAgent, { IOS = true, home = false, SUP = false } = {}) => vm.runInNewContext(`${src};OLD`, { IOS, SUP, SA: () => home, navigator: { userAgent } });
  assert.equal(old(ua("15_8_1")), true);
  assert.equal(old(ua("16_3")), true);
  assert.equal(old(ua("16_4")), false);
  assert.equal(old(ua("26_0"), { home: true, SUP: true }), false);
  assert.equal(old(ua("17_5"), { home: true }), true, "opened from the Home Screen and still no alerts");
  assert.equal(old("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15"), false, "an iPad that says it is a Mac");
  assert.equal(old("Mozilla/5.0 (Linux; Android 9) Chrome/80", { IOS: false }), false);
});

// ---------- The same hour of training logged twice ----------
test("an hour of training that is logged already is asked about once, and never refused", async () => {
  const skill = (id, body) => hub.guard("/public/training/skill", id, PIN, { method: "POST", body: { id, note: "x", ...body } }), hours = async (id) => (await hub.guard(`/public/training?id=${id}`, id, PIN)).body.skTime.todayTotal;
  const first = await skill("LG20", { kind: "dive", start: "09:00", end: "10:00", ask: true });
  assert.equal(first.status, 200);
  assert.ok(first.body.logId, "nothing logged yet: no question");
  const again = await skill("LG20", { kind: "rescue", options: ["Board"], start: "09:30", end: "10:30", ask: true });
  assert.equal(again.status, 200);
  assert.deepEqual(again.body.same, [{ kind: "dive", start: 540, end: 600 }], "the question names what is there");
  assert.equal(again.body.logId, undefined);
  assert.equal(await hours("LG20"), 60, "nothing is saved while the question is open");
  assert.ok((await skill("LG20", { kind: "swift", start: "10:00", end: "11:00", ask: true })).body.logId, "the hour after it is another hour");
  assert.ok((await skill("LG20", { kind: "rescue", options: ["Board"], start: "09:30", end: "10:30" })).body.logId, "yes: it is saved as it is");
  assert.equal(await hours("LG20"), 180);
  assert.ok((await skill("LG10", { kind: "dive", start: "09:00", end: "10:00", ask: true })).body.logId, "another guard is not asked about it");
});
