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
  const form = await box.bpsNet("/public/watchtower/send", { method: "POST", body: "{}" }).catch((e) => e);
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
  for (const call of ["let r = await bpsNet(u, o);", "await bpsNetTurn(`/public/schedule?id=", "await bpsNetTurn(`/public/week${", "r=await bpsNet(pub,{", "r=await bpsNet(path?`/public/training/"]) assert.ok(page.includes(call), call);
  // time off, gear and guard tasks keep their own small request helper; each says the same sentence
  assert.equal(page.split('new Error("No connection. Check your signal and try again.")').length - 1, 3);
  assert.ok(!/throw new Error\("Failed to fetch/.test(page));
});

// ---------- Sliding "all good" on a check-out window ----------

// A yes/no row as the page sees it: a hidden select ("" = no answer, "true" = ✓, "false" = ✗) and a ✓ button.
function ynRow(value = "") {
  const row = { sel: { value }, taps: 0 };
  row.btn = { click() { row.taps++; row.sel.value = "true"; } };
  row.querySelector = (s) => (s === "select" ? row.sel : row.btn);
  return row;
}
function slideHelpers() {
  const box = { timers: [], setTimeout: (fn) => box.timers.push(fn) };
  vm.runInNewContext(between("allgood") + "\nthis.wtFillYes = wtFillYes; this.wtBarTruth = wtBarTruth;", box);
  return box;
}

test("sliding 'all good' fills only the rows with no answer yet: a ✗ stays a ✗", () => {
  const p = slideHelpers();
  const rows = [ynRow(""), ynRow("false"), ynRow("true"), ynRow("")];
  p.wtFillYes(rows);
  assert.deepEqual(rows.map((r) => r.sel.value), ["true", "false", "true", "true"]);
  assert.deepEqual(rows.map((r) => r.taps), [1, 0, 0, 1], "only the empty rows were tapped");
  // The other order (slide first, then ✗) ends in the same answers.
  const other = [ynRow(""), ynRow(""), ynRow("true"), ynRow("")];
  p.wtFillYes(other);
  other[1].sel.value = "false";
  assert.deepEqual(other.map((r) => r.sel.value), rows.map((r) => r.sel.value));
});

test("the bar reads 'all good' only when every row really is: it is put right after the swipe has marked it done", () => {
  const p = slideHelpers();
  const cls = new Set();
  const bar = { classList: { toggle: (c, on) => (on ? cls.add(c) : cls.delete(c)), add: (c) => cls.add(c) } };
  const rows = [ynRow("false"), ynRow("")];
  const all = () => rows.every((r) => r.sel.value === "true");
  p.wtFillYes(rows);
  p.wtBarTruth(bar, all);
  assert.equal(cls.has("done"), false);
  bar.classList.add("done"); // what the swipe does right after the handler
  p.timers.splice(0).forEach((fn) => fn());
  assert.equal(cls.has("done"), false, "a ✗ row: the bar does not stay on 'All good'");
  rows[0].sel.value = "true";
  p.wtBarTruth(bar, all);
  p.timers.splice(0).forEach((fn) => fn());
  assert.equal(cls.has("done"), true, "every row ✓: the bar is done");
});

test("all three 'all good' bars use the fill-only-empty rule", () => {
  assert.equal(page.split(".onclick=()=>{wtFillYes(").length - 1, 3, "the three bars: vehicle check, bags, medical");
  assert.ok(!page.includes(`classList.remove("wt-xd");c.checked||`), "the bag slide no longer clears a tile marked missing");
  assert.ok(!page.includes(`dmg&&dmg[1].querySelector('[data-v="none"]')?.click();bar.classList.add("done")`), "the vehicle slide no longer replaces a damage report");
});

// ---------- A window of a form can wait for the hub's own rule (blank Cleaning Log, vehicle not in Watchtower's list) ----------

test("Next waits while a question's own rule says something is still missing", () => {
  const a = page.indexOf("function wtNeeds(q){"), b = page.indexOf("function wtChipQty(q){");
  assert.ok(a > 0 && b > a, "the page has wtNeeds");
  const box = { wtStepVal: (q) => q.value || "", Y: () => [] };
  vm.runInNewContext(page.slice(a, b) + "\nthis.wtNeeds = wtNeeds;", box);
  const q = (over = {}) => ({ dataset: {}, value: "", star: false, querySelector(s) { return s === ".wt-req" && this.star ? {} : null; }, ...over });
  assert.equal(box.wtNeeds(q()), false, "a question with no star and no rule never holds Next");
  assert.equal(box.wtNeeds(q({ star: true })), true, "a starred question with no answer holds Next (as before)");
  assert.equal(box.wtNeeds(q({ star: true, value: "x" })), false);
  let missing = true;
  const own = q({ _wtNeed: () => missing });
  assert.equal(box.wtNeeds(own), true, "the hub's own rule holds Next");
  missing = false;
  assert.equal(box.wtNeeds(own), false, "and lets go once it is met");
});

test("a blank Cleaning Log is refused: window 1 waits for a unit, window 2 for a kind of cleaning, Send says what to do", () => {
  assert.ok(page.includes(`need1=()=>!noFleet&&!ev.value`), "window 1: at least one unit (unless Fleet is empty)");
  assert.ok(page.includes(`need2=()=>kinds.length>0&&!kinds.some(el=>D("select",el)?.value==="true")`), "window 2: at least one kind, Flushed counts");
  assert.ok(page.includes(`kinds=[...tq.map(([,el])=>el),fq].filter(Boolean)`));
  assert.ok(page.includes(`aq._wtNeed=need1;`) && page.includes(`tq[0]&&(tq[0][1]._wtNeed=need2);`));
  assert.ok(page.includes(`dlg._wtStop=()=>need1()||need2()?"Pick what you cleaned.":"";`));
  assert.ok(page.includes(`hintEl.textContent="Pick what you cleaned.";`));
  // Send asks the form's own rule before anything else
  assert.ok(page.includes(`let stop=dlg._wtStop?.();if(stop){err.textContent=stop;err.hidden=!1;return}`));
});

// ---------- Daily Check Out: a Fleet unit that Watchtower's own vehicle list does not have ----------

test("window 1 waits for a pick from Watchtower's list, and Send says where to go", () => {
  assert.ok(page.includes(`needWt=()=>!!vq&&!!vh?.required&&!vq.classList.contains("wt-clhid")&&!D("select",vq)?.value,`), "the list is open and nothing is picked in it");
  assert.ok(page.includes(`pick._wtNeed=needWt;`), "window 1 waits");
  assert.ok(page.includes("dlg._wtStop=()=>needWt()?`Pick the vehicle from Watchtower's list${D(\"form\",dlg).classList.contains(\"wt-wiz\")?\" (window 1)\":\"\"}.`:\"\";"), "the words at Send");
  assert.ok(page.includes(`own&&!s.value&&was&&reveal()`), "the orange line and the list are brought onto the screen when they appear");
  assert.ok(page.includes(`s.value=o?o.value:man?man.v:"";`), "the guard's own pick is kept when the window is painted again");
});

test("the unit really used goes into the vehicle note, and the note box does not open for the hub's own sentences", () => {
  assert.ok(page.includes("own?`Used ${wtUnitNo(picked[0])}, not in Watchtower's list.`:\"\""));
  const m = page.match(/typed=!!v&&!!ta\.value\.replace\((\/.*?\/),""\)\.trim\(\);/);
  assert.ok(m, "the page has the test for typed text");
  const typed = (text) => !!text.replace(vm.runInNewContext(m[1]), "").trim();
  assert.equal(typed(""), false);
  assert.equal(typed("Used Large ATV - 68994, not in Watchtower's list."), false);
  assert.equal(typed("Also used: Small ATV - 70617."), false);
  assert.equal(typed("Used Large ATV - 68994, not in Watchtower's list. Also used: Small ATV - 70617, Gator 67251 #67251."), false);
  assert.equal(typed("Left rear tire low"), true);
  assert.equal(typed("Used Large ATV - 68994, not in Watchtower's list. Left rear tire low"), true);
  assert.equal(typed("Also used: Small ATV - 70617. Left rear tire low"), true);
  assert.equal(typed("Used Large ATV - 68994, not in Watchtower's list. Also used: Small ATV - 70617. Left rear tire low"), true);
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

test("a window that asked to be asked first (the Watchtower forms) is not closed by the X, a tap outside or Escape", () => {
  const w = windowHelper();
  let asked = 0, close;
  w.box.Ke({ value: "<form></form>" }, (dlg, c) => { close = c; dlg.bpsAsk = () => asked++; });
  w.closers[0].on(); w.closers[1].on(); w.escape();
  assert.equal(asked, 3, "the window was asked each time");
  assert.equal(w.modal.hidden, false, "and stays open until it closes itself");
  close();
  assert.equal(w.modal.hidden, true, "its own close still closes it at once (after a send, or Discard)");
});

test("closing a half-filled form: the question, its two buttons, and one history entry per open form", () => {
  const src = between("wtkeep");
  assert.ok(src.includes("`Discard this ${noun}?`") && src.includes("<h3>${title}</h3>"));
  assert.ok(src.includes(`noun = WT_CLEAN.test(f.name) ? "cleaning log" : /check/i.test(f.name) || wtIsStand(f) ? "check-out" : "form"`));
  assert.ok(src.includes(`<button type="button" class="btn" data-ask="discard">\${going ? "Close" : "Discard"}</button><button type="button" class="btn primary" data-ask="keep">\${going ? "Keep waiting" : "Keep filling"}</button>`));
  assert.ok(src.includes(`D('[data-ask="keep"]', q).focus();`), "Keep filling is the default button");
  assert.ok(src.includes(`if (!going && !filled()) return close();`), "an untouched form closes at once");
  assert.ok(src.includes(`going = !!D(".wt-att.sending", dlg)`) && src.includes(`"Still sending. Close anyway?"`), "a log that is on its way is never offered as something to discard");
  assert.ok(src.includes(`going = !!D(".wt-att.sending", dlg) || unsure`) && src.includes(`"Still checking. Close anyway?"`), "nor one that may be in Watchtower already");
  assert.ok(src.includes(`history.pushState({ wtForm: key }, "")`) && src.includes(`history.back();`), "the entry is added on opening and taken away on closing");
  assert.ok(page.includes(`wtKeepOpen(dlg,close,f);`), "every Watchtower form uses it");
});

test("the place in the history of a form that is gone is stepped over, so Back never seems to do nothing", () => {
  const src = between("wtkeep"), a = src.indexOf("var wtSkipGone = "), b = src.indexOf("function wtKeepOpen(", a);
  assert.ok(a > 0 && b > a, "the page has the step-over");
  const run = (state, formOpen, event) => {
    const on = {}; let backs = 0;
    vm.runInNewContext(src.slice(a, b), { history: { state, back: () => backs++ }, D: (q) => (q === "form.wt-fill" && formOpen ? {} : null), addEventListener: (t, fn) => { on[t] = fn; } });
    on[event]();
    return backs;
  };
  for (const event of ["popstate", "load"]) {
    assert.equal(run({ wtForm: "k1" }, false, event), 1, `${event}: the form is gone, step over its place`);
    assert.equal(run({ wtForm: "k1" }, true, event), 0, `${event}: the form is open, stay`);
    assert.equal(run(null, false, event), 0, `${event}: any other page, stay`);
  }
});

test("the Cleaning Log when the list of units does not load: it says so, and the guard can ask again", () => {
  const a = page.indexOf("function wtGroupClean("), b = page.indexOf("/* Daily Check Out Log = hub", a), src = page.slice(a, b);
  assert.ok(a > 0 && b > a);
  assert.ok(src.includes('class="btn wt-clagain">Try again</button>'), "the failed list has a Try again button");
  assert.ok(/D\("\.wt-clagain",list\)\.onclick=\(\)=>\{[^}]*loadFleet\(\)\}/.test(src), "which makes the same request again");
  assert.ok(src.includes('need1()&&!D(".wt-clagain",list)'), "and 'Pick what you cleaned.' is not shown while there is nothing to pick");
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
