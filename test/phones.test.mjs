// Phones: what a tapped alert does (the alert script /sw.js, run here with stand-in windows), and requests on a weak signal.
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { startHub } from "./helpers.mjs";

const ORIGIN = "https://hub.test";

/** Runs /sw.js with these open windows and taps an alert. Answers what each window was told and what was opened. */
async function tap(code, wins, data, { action = "", answers = true, fetchOk = true } = {}) {
  const did = { opened: [], shown: [], fetched: [] };
  const list = wins.map((w, i) => ({
    id: "w" + i, focused: false, visibilityState: "hidden", ...w, url: ORIGIN + w.path, told: [], went: [], fronted: 0,
    async focus() { this.fronted++; return this; },
    async navigate(u) { this.went.push(u); },
    postMessage(m, ports) { this.told.push(m); if (answers && ports?.[0]) ports[0].postMessage(true); },
  }));
  const on = {};
  const ctx = {
    URL, console, Promise, MessageChannel: class { constructor() { this.port1 = {}; this.port2 = { postMessage: (m) => setTimeout(() => this.port1.onmessage?.({ data: m }), 0) }; } }, setTimeout: (f) => setTimeout(f, 60),
    fetch: async (u) => { did.fetched.push(u); return { ok: fetchOk }; },
    addEventListener: (n, f) => { on[n] = f; },
    location: { origin: ORIGIN },
    registration: { showNotification: async (t, o) => { did.shown.push({ t, o }); } },
    clients: { matchAll: async () => list, get: async (id) => list.find((c) => c.id === id && !c.gone), openWindow: async (u) => { did.opened.push(u); } },
  };
  ctx.self = ctx;
  vm.runInNewContext(code, ctx);
  let done;
  on.notificationclick({ action, notification: { close() {}, data, actions: [] }, waitUntil: (p) => { done = p; } });
  await done;
  return { ...did, list };
}

test("a tapped alert tells the open Hub where to go and never loads its page again", async () => {
  const hub = await startHub();
  try {
    const code = await (await fetch(hub.base + "/sw.js")).text(), data = { url: "/?pa=week#my/LG10" }, to = ORIGIN + "/?pa=week#my/LG10";
    let r = await tap(code, [{ path: "/tv?x=1" }, { path: "/#my/LG10" }], data);
    assert.deepEqual(r.list[1].told.map((m) => m.pushGo), [to], "the Hub's window is told");
    assert.equal(r.list[1].fronted, 1, "and brought to the front");
    assert.deepEqual([r.list[0].told, r.list[0].went, r.list[0].fronted], [[], [], 0], "the TV board is left alone");
    assert.deepEqual([r.list[1].went, r.opened], [[], []], "nothing is loaded again and no second window opens");

    r = await tap(code, [{ path: "/" }, { path: "/#my/LG10", visibilityState: "visible" }], data);
    assert.deepEqual([r.list[0].told.length, r.list[1].told.length], [0, 1], "with two Hub windows, the one on screen");

    r = await tap(code, [{ path: "/tv" }], data);
    assert.deepEqual(r.opened, [to], "no Hub open: it is opened at the alert's address");

    r = await tap(code, [{ path: "/#my/LG10" }], data, { answers: false });
    assert.deepEqual(r.list[0].went, [to], "a page that does not answer is taken there as before");

    r = await tap(code, [{ path: "/#my/LG10" }], { url: "/?pa=wtlog", tok: "t", keep: { title: "Log", body: "", tag: "wtlog" } }, { action: "done" });
    assert.deepEqual([r.fetched, r.list[0].told.map((m) => m.pushNew), r.list[0].fronted], [["/public/push/wtlog"], [true], 0], "a button on the reminder still answers without opening the Hub");
  } finally { await hub.stop(); }
});

// The page's side of a tapped alert, run here with a stand-in address bar. Answers what the page did.
function alertTo(url, at, filling) {
  const src = readFileSync(new URL("../index.html", import.meta.url), "utf8"), last = "location.href=u});";
  const from = src.indexOf('SUP&&navigator.serviceWorker.addEventListener("message",e=>{let u=e.data&&e.data.pushGo'), did = [];
  let hear;
  vm.runInNewContext(src.slice(from, src.indexOf(last, from) + last.length), {
    SUP: true, navigator: { serviceWorker: { addEventListener: (_, f) => { hear = f; } } }, window: { bpsFilling: () => filling }, goAsk: (u) => did.push("asked " + u.slice(ORIGIN.length)),
    location: { origin: ORIGIN, reload: () => did.push("loaded again"), get href() { return ORIGIN + at; }, set href(u) { did.push("went to " + u.slice(ORIGIN.length)); } },
  });
  hear({ data: { pushGo: ORIGIN + url }, ports: [{ postMessage: () => did.push("answered") }] });
  return did;
}

test("an alert about the page on screen loads it again; nothing that is being filled in is lost", () => {
  assert.deepEqual(alertTo("/#projects", "/#projects", false), ["answered", "loaded again"], "Projects does not show news by itself");
  assert.deepEqual(alertTo("/#projects", "/#projects", true), ["answered"], "something is being filled in there: it stays");
  assert.deepEqual(alertTo("/?pa=week#my/LG10", "/#my/LG10", false), ["answered", "went to /?pa=week#my/LG10"]);
  assert.deepEqual(alertTo("/?pa=week#my/LG10", "/#my/LG10", true), ["answered", "asked /?pa=week#my/LG10"]);
});

// ---------- Weak signal: the part of the page between /*bps-net-start*/ and /*bps-net-end*/, with a hand-made clock ----------

const page = readFileSync(new URL("../index.html", import.meta.url), "utf8");
function net(answer, state = "complete") {
  const timers = [], box = {
    AbortController, Error, Object, Promise, document: { readyState: state }, addEventListener() {}, hn: new Map(), gvrKey: () => null, Yn() {},
    setTimeout: (f, ms) => { const t = { f, ms }; timers.push(t); return t; }, clearTimeout: (t) => { if (t) t.off = true; },
    fetch: (u, o) => new Promise((ok, no) => { o?.signal?.addEventListener("abort", () => no(new Error("aborted"))); answer && ok(answer); }),
  };
  vm.runInNewContext(page.slice(page.indexOf("/*bps-net-start*/"), page.indexOf("/*bps-net-end*/")) + "\nthis.bpsNet = bpsNet;", box);
  return { box, timers, pass: (ms) => timers.filter((t) => !t.off && t.ms <= ms).forEach((t) => { t.off = true; t.f(); }) };
}

test("weak signal: a request without an answer gives up after 15 seconds, a send is never cut off", async () => {
  const a = net(), r = a.box.bpsNet("/public/week", { credentials: "omit" }).then(() => "answered", (e) => e.message);
  a.pass(14000);
  assert.equal(await Promise.race([r, new Promise((ok) => setTimeout(() => ok("waiting"), 20))]), "waiting");
  a.pass(15000);
  assert.equal(await r, "No connection. Check your signal and try again.");
  const early = net(null, "loading");
  early.box.bpsNet("/public/schedule").catch(() => {});
  assert.deepEqual(early.timers.map((t) => t.ms), [60000], "while the page itself is still coming in, its answers wait behind it: 60 seconds");
  const form = net();
  for (const u of ["/public/watchtower/form?form=F1", "/public/watchtower/options?form=F1&item=n", "/public/watchtower/me?form=F1"]) form.box.bpsNet(u, { method: "GET" }).catch(() => {});
  assert.deepEqual(form.timers.map((t) => t.ms), [30000, 30000, 15000], "what the hub has to ask Watchtower for gets longer than the hub's own 15 seconds");
  const s = net(), sent = s.box.bpsNet("/public/watchtower/send", { method: "POST", body: "{}" }).then(() => "answered", (e) => e.message);
  assert.equal(s.timers.length, 0, "no clock runs for a send");
  assert.equal(await Promise.race([sent, new Promise((ok) => setTimeout(() => ok("waiting"), 20))]), "waiting");
  const quick = net({ ok: true }), got = await quick.box.bpsNet("/public/week");
  assert.equal(got.ok, true);
  assert.deepEqual(quick.timers.filter((t) => !t.off).map((t) => t.ms), [30000], "an answer that has begun gets 30 more seconds");
});
