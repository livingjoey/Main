// The phone's Back button and windows with unsaved work, and what the review of batch 4 found besides.
// Run with: node --test test/check4b.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const page = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const cut = (from, to) => { const a = page.indexOf(from), b = page.indexOf(to, a); assert.ok(a > 0 && b > a, from); return page.slice(a, b); };

// A window with just enough of a page around it: text boxes, one listener for typing, and the question Back puts on top.
function win(fields = []) {
  let typed, asked = null, closed = 0;
  const dlg = {
    addEventListener: (type, f) => { type === "input" && (typed = f); },
    querySelector: (s) => (s === ".bps-ask" ? asked : null),
    append: (q) => { asked = q; }
  };
  const node = () => ({ style: {}, setAttribute() {}, querySelector: () => ({ focus() {} }), remove() { asked = null; } });
  const document = { createElement: node, getElementById: (id) => fields.find((f) => f.id === id && f.isConnected) ?? null };
  const back = new Function("document", "getComputedStyle", `${cut("/*bps-backask-start*/", "/*bps-backask-end*/")}; return bpsBackAsk`)(document, () => ({}))(dlg, () => { closed++; });
  return {
    dlg, back, type: (f, v) => { f.value = v; typed({ target: f }); }, asks: () => !!asked, closed: () => closed,
    press: (what) => asked.onclick({ target: { closest: () => ({ dataset: { ask: what } }) }, stopPropagation() {} })
  };
}
const box = (id, type = "text", value = "") => ({ id, type, value, defaultValue: value, isConnected: true });

test("Back closes a window at once when nothing was typed in it", () => {
  const name = box("np-name"), w = win([name]);
  w.back();
  assert.equal(w.closed(), 1);
  // Typed and taken out again, a search, a choice: nothing is lost.
  const q = win([name]);
  q.type(name, "Al"); q.type(name, "");
  q.type(box("", "search"), "LG20"); q.type({ ...box("gi-q"), placeholder: "Search LG # or name" }, "LG20"); q.type(box("", "radio"), "pdf");
  q.back();
  assert.equal(q.asks(), false);
  assert.equal(q.closed(), 1);
});

test("Back asks first when something was typed, and only Close closes", () => {
  const note = box("fl-desc", "textarea", "Old note"), w = win([note]);
  w.type(note, "Left mirror is loose");
  w.back();
  assert.equal(w.asks(), true); assert.equal(w.closed(), 0);
  w.press("keep");
  assert.equal(w.asks(), false); assert.equal(w.closed(), 0);
  w.back(); w.back(); // Back on the question itself: the window stays
  assert.equal(w.asks(), false); assert.equal(w.closed(), 0);
  w.back(); w.press("close");
  assert.equal(w.asks(), false); assert.equal(w.closed(), 1);
});

test("Back finds typed text again when the window drew its boxes anew, and forgets a box that is gone", () => {
  const fields = [box("wdc-asg-name")], w = win(fields);
  w.type(fields[0], "Beach cleanup");
  fields[0].isConnected = false;
  fields.push({ ...box("wdc-asg-name", "text", "Beach cleanup") });
  w.back();
  assert.equal(w.asks(), true);
  const gone = [box("tk-n")], v = win(gone);
  v.type(gone[0], "Tourniquet");
  gone[0].isConnected = false; // saved: the little form is off the window
  v.back();
  assert.equal(v.closed(), 1);
});

test("Back: ticks in a kit check count, a box inside the window closes first, a window's own question is used", () => {
  const w = win(); let ticks = 0;
  w.dlg.bpsWork = () => ticks > 0;
  ticks = 3; w.back(); assert.equal(w.asks(), true); w.press("keep");
  ticks = 0; w.back(); assert.equal(w.closed(), 1);
  const s = win(); let open = true;
  s.dlg.bpsStep = () => open && !(open = false);
  s.back(); assert.equal(s.closed(), 0, "only the box");
  s.back(); assert.equal(s.closed(), 1, "then the window");
  const own = win(), f = box("mdt-en");
  own.dlg.bpsAsk = () => {};
  own.type(f, "Heat illness"); own.back();
  assert.equal(own.asks(), false); assert.equal(own.closed(), 1, "handed to the window, which asks its own question");
  assert.match(page, /d\.bpsAsk=leave;/, "the quiz editor has one");
});

test("signing in with the right PIN after a wrong one asks the hub again", () => {
  const code = `f=>{${cut('f.preventDefault();let h=s.value.trim();d.classList.remove("ok");', "matchMedia(\"(pointer: fine)\").matches&&s.focus()").replace(/\),\s*$/, "")}`;
  const hn = new Map([["LG10|", { state: "pin", message: "That PIN is not right.", at: Date.now() }]]), pins = [], location = { hash: "" };
  const cls = () => ({ remove() {}, add() {}, contains: () => false }), at = {};
  const e = { querySelector: (q) => ({ value: "4827", classList: cls(), setAttribute() {}, focus() {} }) };
  new Function("s", "d", "l", "e", "wt", "Ml", "hn", "location", "matchMedia", "setTimeout", `return ${code}`)(
    { value: "10", focus() {} }, { classList: cls() }, { value: "LG" }, e, "hosted", (p) => pins.push(p), hn, location, () => ({ matches: true }), (f) => { at.f = f; }
  )({ preventDefault() {} });
  assert.deepEqual(pins, ["4827"]);
  assert.equal(hn.size, 0, "the kept answer to the wrong PIN is gone before the schedule is asked for");
  at.f();
  assert.equal(location.hash, "#my/LG10");
});

test("the look a guard picked is for the guard pages, not for the admins' Training page", () => {
  const code = page.match(/const page=\(\)=>\{let m=location\.hash\.match\([^\n]*?return m\?m\[1\]:null\};/)?.[0];
  assert.ok(code, "the theme script says which pages it covers");
  const on = (hash) => new Function("location", `${code} return page()`)({ hash });
  for (const [hash, want] of [["#training", null], ["#training/LG10", "training"], ["#training/LG10/quiz", "training"], ["#my/LG10", "my"], ["#day", "day"], ["#week/2026-12-26", "week"], ["#schedule", null], ["", null]]) assert.equal(on(hash), want, hash);
});

test("On Call on an admin's phone takes part in Back, like the ordinary windows", () => {
  const phone = 'matchMedia("(max-width: 760px), (pointer: coarse) and (max-height: 480px)").matches';
  assert.ok(page.includes(`bpsBack(ov,shut,${phone})`), "On Call");
  assert.ok(page.includes(`bpsBack?.(i,bpsBackAsk(i,u),${phone})`), "the ordinary windows");
});
