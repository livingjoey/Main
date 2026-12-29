// The phone's Back button closes the window on top on a guard's phone, and nothing else (bpsBack in index.html, main
// script, between the bps-back markers). These tests run that exact code against a made-up phone history.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const page = readFileSync(fileURLToPath(new URL("../index.html", import.meta.url)), "utf8");
const src = page.slice(page.indexOf("/*bps-back-start*/"), page.indexOf("/*bps-back-end*/"));
assert.ok(src.length > 500, "the Back button code is in the page");
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));

// A phone with two pages behind it: #day, then #my. `state` is what the place on top holds when the page is loaded.
// keepsMark: location.replace() leaves the state of the place as it was, as Safari does; other browsers empty it.
function phone({ state = null, admin = false, keepsMark = false } = {}) {
  const places = [{ href: "http://hub/#day", state: null }, { href: "http://hub/#my", state: null }], on = { popstate: [], load: [], click: [] };
  if (state) places.push({ href: "http://hub/#my", state });
  let at = places.length - 1, watching = null;
  const fire = (type, ev = {}) => { for (const l of [...on[type]]) { if (l.once) on[type].splice(on[type].indexOf(l), 1); l.fn(ev); } };
  const go = (n) => setTimeout(() => { if (places[at + n]) { at += n; fire("popstate"); } }, 5);
  const box = {
    setTimeout, Promise, URL, Date, Math, parseInt, Set, wtBackBusy: null,
    addEventListener: (type, fn, o) => on[type].push({ fn, once: o?.once }),
    D: (sel) => (sel === "#app .shell" && admin ? {} : null),
    document: { documentElement: {} },
    location: {
      get href() { return places[at].href; },
      replace(to) { places[at] = { href: new URL(to, places[at].href).href, state: keepsMark ? places[at].state : null }; fire("popstate"); },
    },
    history: { get state() { return places[at].state; }, pushState(s) { places.splice(at + 1); places.push({ href: places[at].href, state: JSON.parse(JSON.stringify(s)) }); at++; }, replaceState(s) { places[at].state = s; }, back: () => go(-1) },
    MutationObserver: class { constructor(fn) { this.fn = fn; } observe() { watching = this.fn; } disconnect() { watching = null; } },
  };
  box.window = box;
  vm.runInNewContext(src, box);
  fire("load");
  return {
    box, back: () => go(-1), forward: () => go(1),
    where: () => `${at} ${places[at].href.split("/").pop()}`,
    // a window as the page makes them: it can be closed by its own X, and may refuse to close
    open(name) {
      const w = { name, isConnected: true, hidden: false, stays: false, x() { if (w.stays) return; w.hidden = true; watching?.(); } };
      box.bpsBack(w, () => w.x());
      return w;
    },
  };
}

test("Back closes the window and leaves the page where it is", async () => {
  const p = phone(), w = p.open("Settings");
  p.back(); await wait(120);
  assert.equal(w.hidden, true);
  assert.equal(p.where(), "1 #my");
  p.back(); await wait(120);
  assert.equal(p.where(), "0 #day", "the next Back does what it always did");
});

test("a window closed with its own X leaves nothing behind, also five times in a row", async () => {
  const p = phone();
  for (let n = 0; n < 5; n++) { const w = p.open("Logs"); await wait(10); n % 2 ? p.back() : w.x(); await wait(110); assert.equal(w.hidden, true); }
  assert.equal(p.where(), "1 #my");
  p.back(); await wait(120);
  assert.equal(p.where(), "0 #day");
});

test("with two windows open Back closes the one on top only, and two quick Backs close both", async () => {
  const p = phone(), under = p.open("Missing Person"), top = p.open("Age");
  p.back(); await wait(100);
  assert.deepEqual([under.hidden, top.hidden, p.where()], [false, true, "2 #my"]);
  const again = p.open("Photo"); p.back(); p.back(); await wait(150);
  assert.deepEqual([under.hidden, again.hidden, p.where()], [true, true, "1 #my"]);
});

test("a window that may not close yet (it is sending) stays, and Back still reaches it afterwards", async () => {
  const p = phone(), w = p.open("Task");
  w.stays = true; p.back(); await wait(100);
  assert.deepEqual([w.hidden, p.where()], [false, "2 #my"]);
  w.stays = false; p.back(); await wait(100);
  assert.deepEqual([w.hidden, p.where()], [true, "1 #my"]);
});

test("a window that takes over from another keeps one place, and both can be closed", async () => {
  const p = phone(), list = p.open("LT Checklist");
  await wait(10); list.x(); const form = p.open("Form"); await wait(100);
  assert.equal(p.where(), "2 #my");
  form.x(); await wait(20); const back = p.open("LT Checklist again"); await wait(100);
  assert.deepEqual([back.hidden, p.where()], [false, "2 #my"]);
  p.back(); await wait(100);
  assert.deepEqual([back.hidden, p.where()], [true, "1 #my"]);
});

test("a place whose window is gone (the phone loaded the page again, or Forward) is stepped over", async () => {
  const p = phone({ state: { bpsWin: 5 } }); await wait(120);
  assert.equal(p.where(), "1 #my");
  p.forward(); await wait(200);
  assert.equal(p.where(), "1 #my");
  const w = p.open("Gear"); await wait(10); p.back(); await wait(100);
  assert.deepEqual([w.hidden, p.where()], [true, "1 #my"], "and windows still work afterwards");
});

test("the admin pages take no part", async () => {
  const p = phone({ admin: true }), w = p.open("Kit"); await wait(20);
  assert.equal(p.where(), "1 #my");
  w.x(); await wait(100);
  assert.equal(p.where(), "1 #my");
});

for (const keepsMark of [false, true]) {
  const on = keepsMark ? "an iPhone" : "other phones";
  test(`a page opened from a window stays open, and Back returns to the schedule (${on})`, async () => {
    const p = phone({ keepsMark }), w = p.open("Daily Logs"); await wait(10);
    w.x(); p.box.bpsWinGo("#training"); await wait(200); // as the Training Log row does it
    assert.equal(p.where(), "2 #training");
    p.back(); await wait(120);
    assert.equal(p.where(), "1 #my");
  });
  test(`a link in a window that is still open closes the window and opens the page (${on})`, async () => {
    const p = phone({ keepsMark }), w = p.open("Daily Logs"); await wait(10);
    p.box.bpsWinGo("#training"); await wait(200);
    assert.deepEqual([w.hidden, p.where()], [true, "2 #training"]);
  });
}
