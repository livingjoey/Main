// The guards' phone screens: sign-in dead ends and the guard forms (index.html).
// What can be checked without a browser is checked here: the server answers the page relies on (through the API),
// and the page's own small helpers, run exactly as they are in the page (the code between the bps-… markers).
// Run with: npm test
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { startHub, PIN } from "./helpers.mjs";

const page = readFileSync(fileURLToPath(new URL("../index.html", import.meta.url)), "utf8");
const between = (name) => {
  const a = page.indexOf(`/*bps-${name}-start*/`), b = page.indexOf(`/*bps-${name}-end*/`);
  assert.ok(a >= 0 && b > a, `the page has the ${name} code`);
  return page.slice(a, b);
};

let hub;
before(async () => { hub = await startHub(); });
after(async () => { await hub?.stop(); });

// ---------- Sign-in with no number to send (All Today / All Week) ----------

test("a PIN sent with no guard number is answered 'sign in', not 'wrong PIN'", async () => {
  // This is the answer the page turns into "go to the sign-in page": pinRequired, and no wrongPin.
  for (const path of ["/public/week", "/public/week?week=" + hub.week]) {
    const r = await hub.guard(path, "", PIN);
    assert.equal(r.status, 401);
    assert.equal(r.body.pinRequired, true);
    assert.equal(r.body.wrongPin, undefined);
  }
  const none = await hub.guard("/public/week", "", "");
  assert.equal(none.status, 401);
  assert.equal(none.body.pinRequired, true);
  // With the number and the PIN the whole schedule opens.
  const ok = await hub.guard("/public/week", "LG10", PIN);
  assert.equal(ok.status, 200);
  assert.ok(ok.body.weekStart);
});

// The page's helpers around that answer, with stand-ins for the page's own state.
function signIn({ savedNumber = "", hash = "#day", mode = "hosted" } = {}) {
  class Xn extends Error { constructor(m, wrong) { super(m); this.wrong = wrong; } }
  const box = {
    Xn, wt: mode, hn: new Map(), saved: savedNumber, replaced: [],
    Fu: () => box.saved, Ak: (id) => { box.saved = id; },
    location: { hash, replace(h) { box.replaced.push(h); box.location.hash = h === "#" ? "" : h; } },
    Date
  };
  vm.runInNewContext(between("qanext") + "\nthis.qaToSignIn = qaToSignIn; this.qaLand = qaLand; this.peek = () => qaNext;", box);
  return box;
}

test("All Today / All Week with no number: the guard is sent to the sign-in page and lands back there after signing in", () => {
  const p = signIn({ hash: "#day/2026-12-29" });
  p.hn.set("|2026-12-26", { state: "loading", at: Date.now() });
  const asked = new p.Xn("Enter your number and your PIN.", false);
  assert.equal(p.qaToSignIn("", asked, "|2026-12-26"), true, "handled: no PIN box is drawn");
  assert.deepEqual(p.replaced, ["#"], "the sign-in page replaces the dead end (Back does not return to it)");
  assert.equal(p.hn.has("|2026-12-26"), false, "nothing about the refused request is remembered");
  // The guard signs in on the landing page, which opens their own week first.
  assert.equal(p.qaLand({ id: "LG10", week: null }), false, "not before the schedule has answered");
  p.hn.set("LG10|", { state: "loading", at: Date.now() });
  assert.equal(p.qaLand({ id: "LG10", week: null }), false);
  p.hn.set("LG10|", { state: "done", result: { found: true, id: "LG10" }, at: Date.now() });
  assert.equal(p.qaLand({ id: "LG10", week: null }), true);
  assert.deepEqual(p.replaced, ["#", "#day/2026-12-29"], "they land where they were going");
  assert.equal(p.saved, "LG10", "the number is kept for the next request");
  assert.equal(p.qaLand({ id: "LG10", week: null }), false, "only once");
});

test("the PIN box stays where it can work: a number in the link, a saved number, a wrong PIN", () => {
  const withId = signIn({ hash: "#my/LG10" });
  assert.equal(withId.qaToSignIn("LG10", new withId.Xn("Enter your PIN.", false), "LG10|"), false);
  const saved = signIn({ savedNumber: "LG10", hash: "#week" });
  assert.equal(saved.qaToSignIn("", new saved.Xn("That PIN is not right.", true), "|"), false);
  assert.deepEqual(saved.replaced, []);
  const other = signIn({ hash: "#week" });
  assert.equal(other.qaToSignIn("", new Error("Could not load the schedule. Try again."), "|"), false, "an ordinary error is not a sign-in question");
  const local = signIn({ hash: "#week", mode: "local" });
  assert.equal(local.qaToSignIn("", new local.Xn("Enter the access PIN.", false), "|"), false, "only the hosted hub signs in by number");
});

test("the remembered place is dropped when the guard is not found, or after 10 minutes", () => {
  const p = signIn({ hash: "#week" });
  p.qaToSignIn("", new p.Xn("Enter your number and your PIN.", false), "|");
  p.hn.set("LG999|", { state: "done", result: { found: false, id: "LG999" }, at: Date.now() });
  assert.equal(p.qaLand({ id: "LG999", week: null }), false, "an unknown number goes nowhere");
  assert.equal(p.saved, "");
  const late = signIn({ hash: "#week" });
  late.qaToSignIn("", new late.Xn("Enter your number and your PIN.", false), "|");
  late.peek().at -= 11 * 60 * 1000;
  late.hn.set("LG10|", { state: "done", result: { found: true, id: "LG10" }, at: Date.now() });
  assert.equal(late.qaLand({ id: "LG10", week: null }), false);
  assert.deepEqual(late.replaced, ["#"], "no jump long after");
  // The answer came back after the guard had already left that view: no jump, nothing remembered.
  const gone = signIn({ hash: "#my/LG20" });
  assert.equal(gone.qaToSignIn("", new gone.Xn("Enter your number and your PIN.", false), "|"), true);
  assert.deepEqual(gone.replaced, []);
  assert.equal(gone.peek(), null);
});

test("the words under the PIN box and on the sign-in page", () => {
  assert.ok(page.includes('"Enter your own PIN."'));
  assert.ok(!page.includes("Enter the access PIN from your supervisor."));
  assert.ok(page.includes('"Enter your number."'));
});

// ---------- No signal: plain words, and nothing remembered once the phone is back online ----------

function net({ fail = true } = {}) {
  const handlers = {}, box = {
    hn: new Map(), drawn: 0, key: { k: "|" },
    fetch: (u, o) => (fail ? Promise.reject(new TypeError("Failed to fetch")) : Promise.resolve({ ok: true, url: u, opts: o })),
    addEventListener: (name, fn) => { handlers[name] = fn; },
    gvrKey: () => box.key, Yn: () => { box.drawn++; },
    Error, Object, Promise
  };
  vm.runInNewContext(between("net") + "\nthis.bpsNet = bpsNet;", box);
  return { box, handlers };
}

test("a request that never reached the hub is reported in plain words, never the browser's own", async () => {
  const { box } = net();
  const page1 = await box.bpsNet("/public/week", { credentials: "omit", headers: {} }).catch((e) => e);
  assert.equal(page1.message, "No connection. Check your signal and try again.");
  assert.equal(page1.offline, true);
  const form = await box.bpsNet("/public/training/log", { method: "POST", body: "{}" }).catch((e) => e);
  assert.equal(form.message, "No connection. Your answers are still here. Try again when you have signal.");
  const bare = await box.bpsNet("/public/week").catch((e) => e);
  assert.equal(bare.message, "No connection. Check your signal and try again.");
  // An answer from the hub, whatever it says, is handed on untouched.
  const ok = net({ fail: false });
  const r = await ok.box.bpsNet("/public/week", { headers: { a: 1 } });
  assert.equal(r.url, "/public/week");
  assert.deepEqual(r.opts, { headers: { a: 1 } });
});

test("back online: every remembered 'could not load' is dropped and the view on screen asks again", () => {
  const { box, handlers } = net();
  assert.equal(typeof handlers.online, "function");
  box.hn.set("|", { state: "error", message: "No connection. Check your signal and try again.", at: Date.now() });
  box.hn.set("LG10|2027-01-02", { state: "error", message: "x", at: Date.now() });
  box.hn.set("LG10|", { state: "done", result: { found: true }, at: Date.now() });
  handlers.online();
  assert.deepEqual([...box.hn.keys()], ["LG10|"], "what did load is kept");
  assert.equal(box.drawn, 1, "the error card on screen is replaced by a fresh request");
  // Nothing wrong on screen: nothing is drawn again (an open form or a typed note is left alone).
  handlers.online();
  assert.equal(box.drawn, 1);
  box.key = null; // not on a guard view at all (the sign-in page, an admin page)
  box.hn.set("|", { state: "error", message: "x", at: Date.now() });
  handlers.online();
  assert.equal(box.drawn, 1);
  assert.equal(box.hn.has("|"), false);
});

test("every guard request that can fail for lack of signal uses those words", () => {
  // bpsNetTurn is bpsNet that asks again when the hub says "wait a few seconds"
  for (const call of ["let r = await bpsNet(u, o);", "await bpsNetTurn(`/public/schedule?id=", "await bpsNetTurn(`/public/week${", "r=await bpsNet(path?`/public/training/"]) assert.ok(page.includes(call), call);
  // time off, gear and guard tasks keep their own small request helper; each says the same sentence
  assert.equal(page.split('new Error("No connection. Check your signal and try again.")').length - 1, 3);
  assert.ok(!/throw new Error\("Failed to fetch/.test(page));
});

// ---------- The shared window helper: a window may ask before it closes ----------

// Ke() as it is in the page, with stand-ins for the page around it.
function windowHelper() {
  const a = page.indexOf("function Ke(e,t,r=!1){"), b = page.indexOf("function gv(e){", a);
  assert.ok(a > 0 && b > a, "the page has the window helper");
  const keys = new Set();
  const closers = [{ on: null, addEventListener(_, fn) { this.on = fn; } }, { on: null, addEventListener(_, fn) { this.on = fn; } }];
  const dialog = { querySelector: () => null };
  const modal = { hidden: true, html: "", set innerHTML(v) { this.html = v; }, get innerHTML() { return this.html; }, querySelectorAll: () => closers, querySelector: () => (modal.html ? dialog : null) };
  const box = { D: () => modal, document: { addEventListener: (_, fn) => keys.add(fn), removeEventListener: (_, fn) => keys.delete(fn) } };
  vm.runInNewContext(page.slice(a, b) + "\nthis.Ke = Ke;", box);
  const escape = () => [...keys].forEach((fn) => fn({ key: "Escape" }));
  return { box, modal, dialog, closers, escape, keys };
}

test("every window still closes at once on the X, a tap outside and Escape", () => {
  for (const how of ["x", "outside", "escape"]) {
    const w = windowHelper();
    let given;
    const close = w.box.Ke({ value: "<p>hello</p>" }, (dlg, c) => { given = c; });
    assert.equal(w.modal.hidden, false);
    assert.equal(given, close, "the window is handed the same close as before");
    how === "escape" ? w.escape() : w.closers[how === "x" ? 1 : 0].on();
    assert.equal(w.modal.hidden, true, `${how} closes the window`);
    assert.equal(w.modal.html, "");
    assert.equal(w.keys.size, 0, "the Escape listener is taken away");
  }
});

test("a window that asked to be asked first is not closed by the X, a tap outside or Escape", () => {
  const w = windowHelper();
  let asked = 0, close;
  w.box.Ke({ value: "<form></form>" }, (dlg, c) => { close = c; dlg.bpsAsk = () => asked++; });
  w.closers[0].on(); w.closers[1].on(); w.escape();
  assert.equal(asked, 3, "the window was asked each time");
  assert.equal(w.modal.hidden, false, "and stays open until it closes itself");
  close();
  assert.equal(w.modal.hidden, true, "its own close still closes it at once (after a send, or Discard)");
});

// ---------- The task window and the gear window when their list does not load ----------

// refresh() of the two guard scripts, as it is in the page.
function listScript(path, key) {
  const at = page.indexOf(`await api("${path}")`), a = page.lastIndexOf("async function refresh(force){", at), b = page.indexOf("\nfunction card(){", at);
  assert.ok(a > 0 && b > at, `the page has the refresh of ${path}`);
  const S = { lg: "LG10", list: null, busy: false }, w = { S, asked: 0, drawn: 0, answer: null };
  const box = { S, lgNow: () => "LG10", pin: () => "4827", card() {}, menu() {}, draw: () => w.drawn++, Date, Promise, api: async (p) => { w.asked++; await null; if (!w.answer) throw new Error("No connection. Check your signal and try again."); return { [key]: w.answer }; } };
  vm.runInNewContext(page.slice(a, b) + "\nthis.refresh = refresh;", box);
  w.refresh = box.refresh;
  return w;
}

test("a task or gear list that does not load leaves its reason for the window, and a later list takes it away", async () => {
  for (const [path, key] of [["/public/gtasks", "tasks"], ["/public/gear", "issues"]]) {
    const w = listScript(path, key);
    await w.refresh(true);
    assert.equal(w.S.fail, "No connection. Check your signal and try again.", path);
    assert.equal(w.S.list, null);
    assert.equal(w.drawn, 0, "a failure does not redraw by itself (that would make the page ask again and again)");
    w.answer = [];
    await w.refresh(true);
    assert.equal(w.S.fail, "");
    assert.equal(w.S.list.length, 0);
    assert.equal(w.drawn, 1, "the window that was waiting is drawn with the list");
  }
});

test("several windows waiting for the same failed request all get an answer", async () => {
  for (const [path, key] of [["/public/gtasks", "tasks"], ["/public/gear", "issues"]]) {
    const w = listScript(path, key);
    await Promise.all([w.refresh(), w.refresh(true), w.refresh(true)]);
    assert.equal(w.S.busy, false);
    assert.ok(w.S.fail, "each of them ends with the reason, none on Loading");
    assert.equal(w.asked, 3, "one request each, no endless loop");
  }
});

test("both windows show the reason with a Try again button", () => {
  for (const x of ["g", "t"]) assert.ok(page.includes(`S.fail?\`<p class="tor-err" role="alert">\${esc(S.fail)}</p><button type="button" class="tor-go" data-${x}="again">Try again</button>\`:`));
});
