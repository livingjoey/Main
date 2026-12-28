// Typing numbers one after another (stock counts, workout points): a change in one box redraws the page while the admin is
// already on the way to the next box. The redraw waits until they are there and leaves them in that box (bpsHop in
// index.html, main script, between the bps-hop markers). These tests run that exact code against a made-up page.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const page = readFileSync(fileURLToPath(new URL("../index.html", import.meta.url)), "utf8");
const src = page.slice(page.indexOf("/*bps-hop-start*/"), page.indexOf("/*bps-hop-end*/"));
assert.ok(src.length > 500, "the code is in the page");
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));

// A page with three count boxes. Every redraw makes new boxes, as the real page does.
function hub() {
  const on = {}, log = [];
  const box = (item, of) => ({
    item, of, tagName: "INPUT", id: "", type: "number", selectionStart: null, selectionEnd: null, picked: false,
    attributes: [{ name: "class", value: "input" }, { name: "data-id", value: item }],
    focus() { if (app.boxes.includes(this)) box_.document.activeElement = this; }, select() { this.picked = true; },
  });
  const app = {
    boxes: [], contains: (e) => app.boxes.includes(e),
    querySelectorAll: (by) => app.boxes.filter((b) => by === `input[data-id="${b.item}"]`),
  };
  const draw = () => { app.boxes = ["a", "b", "c"].map((i) => box(i)); if (!app.boxes.includes(box_.document.activeElement)) box_.document.activeElement = body; log.push("draw"); };
  const body = { tagName: "BODY", attributes: [] };
  const box_ = {
    setTimeout, clearTimeout, CSS: { escape: (s) => s }, document: { activeElement: body }, Nr: () => app, log, draw,
    addEventListener: (type, fn) => (on[type] ??= []).push(fn),
  };
  box_.window = box_;
  vm.runInNewContext(src + "\nfunction Yn(e=!1){if(e&&bpsHopWait())return;draw()}", box_);
  draw(); log.length = 0;
  const fire = (type, then, target = { type: "number" }) => { box_.event = { type, target }; (on[type] ?? []).forEach((f) => f({ type })); then?.(); box_.event = undefined; };
  return { box_, app, log, fire, at: () => box_.document.activeElement.item ?? "nowhere", go: (n) => app.boxes[n].focus() };
}

test("the tap on the next box arrives although the change before it redraws the page", async () => {
  const h = hub(); h.go(0);
  h.fire("pointerdown");
  h.fire("change", () => h.box_.Yn(true));
  assert.deepEqual(h.log, [], "the page stays as it is while the finger is down");
  h.go(1);
  h.fire("pointerup"); await wait(20);
  assert.deepEqual(h.log, ["draw"], "then it is redrawn, once");
  assert.equal(h.at(), "b", "the admin is in the box they went to");
  assert.equal(h.box_.document.activeElement.picked, true, "and the next number replaces the old one");
});

test("the Tab key goes on to the next box as well", async () => {
  const h = hub(); h.go(1);
  h.fire("change", () => h.box_.Yn(true));
  h.go(2); await wait(20);
  assert.deepEqual(h.log, ["draw"]);
  assert.equal(h.at(), "c");
});

test("a finger that never comes up does not hold the page back, and any other redraw happens at once", async () => {
  const h = hub(); h.go(0);
  h.fire("pointerdown"); h.fire("change", () => h.box_.Yn(true));
  await wait(800);
  assert.deepEqual(h.log, ["draw"]);
  h.fire("click", () => h.box_.Yn(true));
  h.box_.Yn(true);
  assert.deepEqual(h.log, ["draw", "draw", "draw"]);
});

test("a list or a tick box redraws the page at once: nobody is on the way to another box then", () => {
  const h = hub();
  for (const type of ["select-one", "checkbox", "radio", "date"]) {
    h.log.length = 0; h.fire("pointerdown"); // a list that opens can swallow the end of the tap
    h.fire("change", () => h.box_.Yn(true), { type });
    assert.deepEqual(h.log, ["draw"], type);
  }
});

test("a report names the real weekdays of its first and last day", () => {
  const from = page.indexOf("bpsDow=e=>"), code = page.slice(from, page.indexOf(";function f1(", from));
  const { ol } = vm.runInNewContext(`let wc=(e)=>e.slice(5),${code};({ol})`, { Date });
  assert.equal(ol("2026-12-01", "2026-12-31"), "Tue 12-01 \u2013 Thu 12-31, 2026", "a month");
  assert.equal(ol("2026-12-26", "2027-01-01"), "Sat 12-26 \u2013 Fri 01-01, 2027", "a week, as before");
});

test("a double tap on a day in Time Off marks it once, also while the save is still on its way", async () => {
  const from = page.indexOf("var gkTap={};"), code = page.slice(from, page.indexOf("function Wg(e)", from)), saved = [];
  const box = {
    Date, setTimeout, Promise, Map, P: { personnel: new Map([[1, { lgNumber: "LG10" }]]), timeOff: new Map() }, De: () => saved.length + 1, Q: () => "BEACH1",
    swBlockClick: () => false, Vi: () => [], Na: () => "mon", we: (d) => d, ne() {}, X() {}, tofsTell() {}, Fo: () => ({ label: "" }),
    Oc: async (r) => { await wait(100); saved.push(r); box.P.timeOff.set(r.id, r); }, Nc: async (id) => { box.P.timeOff.delete(id); }, Qi: async (f) => { await f(); },
  };
  vm.runInNewContext(code, box);
  box.gk(1, "2026-12-28"); box.gk(1, "2026-12-28"); await wait(150); box.gk(1, "2026-12-28"); await wait(150);
  assert.equal(box.P.timeOff.size, 1, "one record");
  await wait(500); box.gk(1, "2026-12-28"); await wait(20);
  assert.equal(box.P.timeOff.size, 0, "a later tap takes it back");
});

test("the patrol name and the override switch are saved without undoing each other", () => {
  assert.doesNotMatch(page, /Kn\(\{\.\.\.P\.settings,(patrolName|overridesEnabled)/);
  assert.equal(page.match(/bpsSaveMerged\("config\/settings",P\.settings,/g)?.length, 2);
});

// The workouts page (tlaSave between the bps-tlasave markers, with the page's own merge between the bps-merge markers).
function workouts(stored) {
  const cut = (n) => page.slice(page.indexOf(`/*bps-${n}-start*/`), page.indexOf(`/*bps-${n}-end*/`));
  const rec = { seq: 5, data: structuredClone(stored) }, copy = (o) => JSON.parse(JSON.stringify(o));
  const box = {
    window: {}, structuredClone, Q: () => "BEACH1", Yr: copy, bpsSeqOf: () => rec.seq,
    tlTypes: (d) => copy(d.types), tlCfg: (d) => ({ types: copy(d.types), required: d.required, landMin: d.landMin, aquaMin: d.aquaMin, guards: { ...d.guardRequired } }),
    at: { doc: () => ({ set: async (data, { ifSeq }) => {
      if (ifSeq < rec.seq) throw Object.assign(new Error("changed"), { stale: true, body: { seq: rec.seq, data: copy(rec.data) } });
      rec.data = copy(data); rec.seq++;
    } }) },
  };
  vm.runInNewContext(cut("merge") + cut("tlasave"), box);
  // one admin's page: what it read, and the changes made on it
  const open = () => { const base = { raw: copy(rec.data), cfg: box.tlCfg(rec.data), seq: rec.seq }, now = box.tlCfg(rec.data); return { now, save: () => box.tlaSave(base, now) }; };
  return { rec, open };
}
const list = { enabled: true, required: 40, landMin: 12, aquaMin: 18, guardRequired: {}, types: [{ id: "l1", name: "Run", points: 2 }, { id: "l2", name: "Sprint", points: 2 }] };

test("two admins change the workouts at the same time: both changes are kept", async () => {
  const w = workouts(list), a = w.open(), b = w.open();
  a.now.types[0].name = "Beach run"; b.now.types[1].points = 6; b.now.guards.LG12 = 25;
  await a.save(); const r = await b.save();
  assert.deepEqual(w.rec.data.types, [{ id: "l1", name: "Beach run", points: 2 }, { id: "l2", name: "Sprint", points: 6 }]);
  assert.deepEqual(w.rec.data.guardRequired, { LG12: 25 });
  assert.equal(w.rec.data.enabled, true);
  assert.equal(r.clashes.length, 0);
});

test("two admins rename the same workout: the first name stays and the second admin is told", async () => {
  const w = workouts(list), a = w.open(), b = w.open();
  a.now.types[0].name = "Beach run"; b.now.types[0].name = "Sand run";
  await a.save(); const r = await b.save();
  assert.equal(w.rec.data.types[0].name, "Beach run");
  assert.equal(r.clashes.length, 1);
});
