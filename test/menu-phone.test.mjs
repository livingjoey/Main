// On a phone the notes chat and Melvin fill the screen, opened from the bar at the top. The phone's Back button closes
// them and leaves the page where it is (bpsBack in index.html, main script, between the bps-back markers).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const page = readFileSync(fileURLToPath(new URL("../index.html", import.meta.url)), "utf8");
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));

// The Back button's code on a made-up phone history: #timeoff, then #schedule. Nothing in the page changes when Melvin
// closes, so nobody is told (the observer never fires here); he says it himself with bpsBack.sweep().
function phone() {
  const src = page.slice(page.indexOf("/*bps-back-start*/"), page.indexOf("/*bps-back-end*/"));
  const places = [{ href: "http://hub/#timeoff", state: null }, { href: "http://hub/#schedule", state: null }], on = { popstate: [], load: [], click: [] };
  let at = 1;
  const fire = (type) => { for (const l of [...on[type]]) { if (l.once) on[type].splice(on[type].indexOf(l), 1); l.fn({}); } };
  const back = () => setTimeout(() => { if (at) { at--; fire("popstate"); } }, 5);
  const box = {
    setTimeout, Promise, URL, Date, Math, parseInt, Set, wtBackBusy: null, D: (sel) => (sel === "#app .shell" ? {} : null), document: { documentElement: {} },
    addEventListener: (type, fn, o) => on[type].push({ fn, once: o?.once }),
    location: { get href() { return places[at].href; } },
    history: { get state() { return places[at].state; }, pushState(s) { places.splice(at + 1); places.push({ href: places[at].href, state: JSON.parse(JSON.stringify(s)) }); at++; }, back },
    MutationObserver: class { observe() {} disconnect() {} },
  };
  box.window = box;
  vm.runInNewContext(src, box);
  fire("load");
  return { box, back, where: () => `${at} ${places[at].href.split("/").pop()}` };
}

test("Back closes Melvin and stays on the page; the next Back leaves the page as usual", async () => {
  const p = phone(); let open = true;
  const isOpen = () => open, close = () => { open = false; p.box.bpsBack.sweep(); };
  p.box.bpsBack(isOpen, close, true);
  assert.equal(p.where(), "2 #schedule");
  p.back(); await wait(120);
  assert.equal(open, false);
  assert.equal(p.where(), "1 #schedule");
  p.back(); await wait(120);
  assert.equal(p.where(), "0 #timeoff");
});

test("Melvin closed with his own X leaves no dead press of Back behind", async () => {
  const p = phone(); let open = true;
  const isOpen = () => open, close = () => { open = false; p.box.bpsBack.sweep(); };
  for (let n = 0; n < 3; n++) { open = true; p.box.bpsBack(isOpen, close, true); await wait(20); close(); await wait(120); assert.equal(p.where(), "1 #schedule"); }
});

test("the notes chat and Melvin take part, on phones only", () => {
  const notes = page.slice(page.indexOf("function ntToggle("), page.indexOf("function flNPost("));
  assert.match(notes, /matchMedia\("\(max-width: 760px\)"\)\.matches&&bpsBack\(NT_UP,/);
  const melvin = page.slice(page.indexOf("async function open() {\n    if (!S.el) build();"), page.indexOf("window.bpsMelvin = "));
  assert.match(melvin, /if \(matchMedia\("\(max-width: 760px\)"\)\.matches\) window\.bpsBack\?\.\(isOpen, close, true\)/);
  assert.match(melvin, /function close\(\) \{[^\n]*window\.bpsBack\?\.sweep\?\.\(\); \}/);
});

test("the Admin shield goes by the guard's number, also on All Today and All Week (no number in their address)", () => {
  const src = page.slice(page.indexOf("function bpAdmBtn(){"), page.indexOf("// dest = admin page to open after signing in"));
  const shield = (hash, num, admin = false) => vm.runInNewContext(`${src};bpAdmBtn()`, { bpAdmIn: () => admin, location: { hash }, $i: () => "4827", Fu: () => num, y: () => "shield", L: () => "", $: (x) => x });
  for (const hash of ["#day", "#week"]) {
    assert.equal(shield(hash, "B1"), "shield", `a supervisor on ${hash}`);
    assert.equal(shield(hash, "LG10"), "", `a lifeguard on ${hash}`);
    assert.equal(shield(hash, "LG10", true), "shield", `a signed-in admin on ${hash}`);
  }
  assert.equal(shield("#my/B1", "B1"), "shield");
  assert.equal(shield("#my/LG10", "LG10"), "");
});
