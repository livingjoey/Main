// A lifeguard's working day on a phone: double taps, the review of a check-out, and Back in a window with typed text.
// Run with: node --test test/guard-day.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const page = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const cut = (from, to) => { const a = page.indexOf(from), b = page.indexOf(to, a); assert.ok(a > 0 && b > a, from); return page.slice(a, b); };

// The Next button of a form with three windows, on a clock that the test moves.
function wizard(needs = () => false) {
  const s = { now: 1000, k: 0, err: { hidden: true, textContent: "" } };
  const next = { classList: { contains: () => false } };
  new Function("s", "next", "wtItemsOf", "wtNeeds", "wtAsked", "wtNavTap", "Date", `
    let k = 0, shown = 0, err = s.err, steps = [0, 1, 2].map((i) => ({ i, classList: { contains: () => false } })),
      show = () => { shown = Date.now(); s.k = k; err.hidden = true; };
    ${cut("  next.onclick=()=>{", "\n  form.addEventListener")}
    show();`)(s, next, (step) => [step.i], needs, String, () => {}, { now: () => s.now });
  return { s, tap: (after) => { s.now += after; next.onclick(); return s.k; } };
}

test("the second tap of a double tap on Next does not skip a window of the form", () => {
  const w = wizard();
  assert.equal(w.tap(3000), 1);
  assert.equal(w.tap(90), 1); // the same finger, once more: the window behind it was never seen
  assert.equal(w.tap(900), 2);
});

test("a double tap on Next does not ask for answers in a window that has only just come up", () => {
  const w = wizard((i) => i === 1);
  w.tap(3000);
  w.tap(90);
  assert.equal(w.s.err.hidden, true);
  w.tap(900);
  assert.equal(w.s.err.hidden, false);
  assert.equal(w.s.k, 1);
});

// What a question asks: its words come from the first line, a tag beside it is put behind it.
const words = (text) => ({ textContent: text });
function question({ label, head, tag = "", low = false }) {
  const h = { ...words(head === "o2" ? label + "Replace" + "PSI" : label + tag), matches: () => !!head, querySelector: (s) => (s === "span" ? words(label) : s === ".wt-expst" ? words(tag) : null) };
  return { firstElementChild: h, classList: { contains: (c) => (c === "wt-o2" ? head === "o2" : c === "low" && low) } };
}

test("the review reads the names of its questions without the tags run into them", () => {
  const asked = new Function(`${cut("function wtAsked(q){", "\nfunction wtNeeds(q){")}; return wtAsked`)();
  assert.equal(asked(question({ label: "Oxygen ", head: "o2" })), "Oxygen PSI");
  assert.equal(asked(question({ label: "Oxygen ", head: "o2", low: true })), "Oxygen PSI: replace");
  assert.equal(asked(question({ label: "Adult Pads *", head: "exp", tag: "Expired" })), "Adult Pads: Expired");
  assert.equal(asked(question({ label: "Components", head: "exp" })), "Components");
  assert.equal(asked(question({ label: "Lights Operational*" })), "Lights Operational*");
});

// The line on top of the review, for a form that shows these things.
function banner({ crosses = [], expired = [], low = false, damage = "", unchecked = [], stand = false }) {
  const label = (t) => ({ childNodes: [words(t)], textContent: t }), found = { ".wtb-prob": null };
  const all = {
    "label.wt-xd": [], ".wt-exp.expired:not(.wt-comp)": expired.map((t) => ({ "exphead": label(t) })),
    ".wt-sinv .wt-ynrow": unchecked.map((t) => ({ row: label(t) }))
  };
  const one = (s, root) => s === ".wt-o2.low" ? (low ? {} : null) : s === ".wt-dmg textarea" ? { value: damage } : s === "small" ? words(root.name)
    : s === ".wt-exphead>span" ? root.exphead : s === ":scope>span" ? root.row : s === "b" ? root.b : found[s] ?? null;
  let put = null;
  const document = { createElement: () => { const p = { b: words(""), set innerHTML(h) { this.html = h; } }; return p; } };
  new Function("$", "$$", "document", "ynState", "xs", "form", "rv", "dlg", cut('let names=xs.map(li=>$("small",li)', "}};\n  let later="))
    (one, (s) => all[s] ?? [], document, () => "", crosses.map((name) => ({ name })), { classList: { contains: () => stand } }, { prepend: (p) => { put = p; } }, {});
  return { ok: / ok$/.test(put.className), html: put.html, says: put.b.textContent };
}

test("the review says that all checks passed only when they did", () => {
  assert.equal(banner({ damage: "No damage" }).ok, true);
  const one = banner({ crosses: ["Tourniquet ×1"] });
  assert.equal(one.ok, false);
  assert.equal(one.says, "Tourniquet ×1 missing");
  assert.match(one.html, /1 thing to report/);
  const pads = banner({ expired: ["Adult Pads "] });
  assert.equal(pads.ok, false);
  assert.equal(pads.says, "Adult Pads expired");
  const many = banner({ crosses: ["Narcan ×2"], expired: ["Adult Pads "], low: true, damage: "Crack in the windshield" });
  assert.equal(many.says, "Narcan ×2 missing, Adult Pads expired, Oxygen low, Damage reported");
  assert.match(many.html, /4 things to report/);
});

test("checks of the stand and the vehicle that nobody answered are not called passed", () => {
  const b = banner({ stand: true, unchecked: ["Tower", "Vehicle"] });
  assert.equal(b.ok, false);
  assert.equal(b.says, "Tower not checked, Vehicle not checked");
});

// ---------- the phone's Back button with something typed or picked ----------
test("Back in a training sheet with typed text asks before it closes", () => {
  const sheet = cut("function tlSkill(root,kid){", "\nfunction tlSkRefresh(");
  let asked = null, closer = null;
  const box = { firstElementChild: { sheet: true }, querySelectorAll: () => [], querySelector: () => null };
  const line = sheet.match(/bpsBack\(box,[^;]*;/)[0];
  new Function("box", "bpsBack", "bpsBackAsk", "close", line)(box, (el, f) => { assert.equal(el, box); closer = f; }, (el, close) => { asked = el; return () => "asks"; }, () => "closes");
  assert.equal(asked, box.firstElementChild);
  assert.equal(closer(), "asks");
});

test("Back keeps what was picked for the clothing of a missing person", () => {
  const COL = {}, S = { pop: {} }, f = { wear: {} };
  let drawn = 0, click;
  const input = { value: "" }, P = { querySelector: () => input, querySelectorAll: () => [], set onclick(v) { click = v; }, set onkeydown(v) {} };
  const wearPop = new Function("WEAR", "COL", "S", "pop", "hd", "esc", "unpop", `${cut("function wearPop(k,f,done){", "\n/* ---------- incident: the fast window")}; return wearPop`)(
    { top: ["Top", "", ["T-shirt", "Tank top"]] }, COL, S, () => P, () => "", String, () => {});
  wearPop("top", f, () => { drawn++; });
  click({ target: { closest: () => ({ dataset: { c: "Pink" } }) } });
  click({ target: { closest: () => ({ dataset: { t: "T-shirt" }, classList: { toggle() {} }, setAttribute() {} }) } });
  S.pop._keep();
  assert.deepEqual(f.wear.top, { col: "Pink", tags: ["T-shirt"], txt: "" });
  assert.equal(drawn, 1);
  // Back goes to that, and closes a small window that keeps nothing as before.
  const layer = new Function("S", "document", "window", "unpop", "shut", `${cut("function layer(cls,h,label){", "\nfunction ")}; return layer`);
  let back, closed = 0;
  const doc = { createElement: () => ({}), body: { append() {} }, documentElement: { classList: { add() {} } } };
  const o = layer({}, doc, { bpsBack: (el, fn) => { back = fn; } }, () => { closed++; }, () => {})(" pop", "", "");
  back();
  assert.equal(closed, 1);
  let kept = 0;
  o._keep = () => { kept++; };
  back();
  assert.deepEqual([kept, closed], [1, 1]);
});

test("a note that is not sent yet is still there when the task is opened again", () => {
  const task = { id: "t1", note: "" }, other = { id: "t2", note: "" }, S = { lg: "LG10", sel: null, note: "" };
  let typed;
  const ov = { addEventListener: (type, fn) => { if (type === "input") typed = fn; } };
  new Function("ov", "S", cut('  ov.addEventListener("input",e=>{if(e.target.id==="gt-note")', "\n"))(ov, S);
  const pick = new Function("S", "get", "draw", "api", `${cut("function pick(id){S.sel=id;", "\n")}; return pick`)(S, (id) => [task, other].find((t) => t.id === id), () => {}, async () => {});
  pick("t1");
  typed({ target: { id: "gt-note", value: "Ramp was full of shells" } });
  pick("t2");
  assert.equal(S.note, "");
  pick("t1");
  assert.equal(S.note, "Ramp was full of shells");
  S.lg = "LG11"; // somebody else on the same phone
  pick("t1");
  assert.equal(S.note, "");
});

test("a missing person alert that was not sent says so where it can be seen on a short phone", () => {
  const fail = new Function("document", `${cut("const fail=(el,t)=>{", '.({block:"nearest"})};')}.({block:"nearest"})};return fail`);
  const sheet = { scrollTop: 0, scrollHeight: 800, clientHeight: 634 };
  const window_ = (under) => {
    let line = null;
    const next = { matches: (s) => s === under, before: (p) => { line = p; } };
    const p = { setAttribute() {}, closest: () => sheet, nextElementSibling: next, scrollIntoView() { p.shown = true; } };
    fail({ createElement: () => p })({ querySelector: (s) => (s === ".mp-err" ? line : next) }, "Not sent.");
    return line;
  };
  // the slider sticks to the bottom of the phone and would lie on top of the line: the window goes to its end
  assert.equal(window_(".mp-sl").textContent, "Not sent.");
  assert.equal(sheet.scrollTop, 800);
  // a window with an ordinary button only brings the line into view
  sheet.scrollTop = 0;
  assert.equal(window_(".mp-bt").shown, true);
  assert.equal(sheet.scrollTop, 0);
});
