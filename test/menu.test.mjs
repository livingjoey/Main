// The admin app's menu: the side menu on a computer or tablet, and on a phone the bar at the bottom with the More sheet.
// These tests run the page's own code (index.html, main script) outside a browser.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const page = readFileSync(fileURLToPath(new URL("../index.html", import.meta.url)), "utf8");
const cut = (a, b) => { const i = page.indexOf(a), j = page.indexOf(b, i); assert.ok(i > 0 && j > i, `${a} ... ${b} is in the page`); return page.slice(i, j); };
const list = [...cut("var Eu=[{id:", "],Ok=").matchAll(/\{id:"(\w+)",label:"([^"]+)",icon:"(\w+)",(line:!0,)?view:.*?(?:,group:"(\w+)")?\}(?=,\{id:|$)/g)].map((m) => ({ id: m[1], label: m[2], icon: m[3], line: !!m[4], group: m[5] }));

function menu(at, { asked = 0, tasks = 0 } = {}) {
  const none = { addEventListener() {} };
  const box = {
    Eu: list, Ok: () => list.find((r) => r.id === at), Qe: { id: 1, identifier: "DEMO1", displayName: "Demo Admin" }, PJ: { n: tasks }, badges: [],
    Ze() {}, L: (n) => ({ value: `<svg class="${n}"><mask id="fl-g"/><g mask="url(#fl-g)"/></svg>` }),
    torPending: () => Array(asked), flNNew: () => 0, wdcOn: () => false, NT_KINDS: { schedule: { label: "Chat" }, fleet: { label: "Notes" }, training: { label: "Notes" } },
    Nr: () => none, window: {}, matchMedia: () => none, document: { addEventListener() {}, querySelectorAll: () => box.badges }, D: () => null, Y: () => [], setTimeout() {}
  };
  vm.runInNewContext(cut("var Ui=class{", "var D=(e,t=document)") + ";{let l=L;L=(n)=>$(l(n).value)}\n" + cut("/* ---------- The menu (Joey 2026-12-28, option A) ----------", "function Au(){") + "\nObject.assign(this, { mnu, mnuSide, mnuTop, mnuBottom, mnuLayer, mnuCounts });", box);
  const t = box.Ok(), go = (html) => [...html.value.matchAll(/href="#(\w+)"/g)].map((m) => m[1]);
  box.mnu.open = "more";
  return { box, side: box.mnuSide(t), top: box.mnuTop(t), bar: box.mnuBottom(t), more: box.mnuLayer(), go };
}

test("every page is one step away: in the side menu in the usual order, and on a phone once, in the bar or under More", () => {
  const main = list.filter((r) => !r.group).map((r) => r.id);
  assert.deepEqual(main, ["schedule", "training", "fleet", "watchtower", "inventory", "projects", "personnel", "timeoff", "settings", "admins"]);
  assert.equal(list.length, 19, "all pages were read from the list");
  const m = menu("schedule");
  assert.deepEqual(m.go(m.side), ["my", ...main]);
  assert.deepEqual(m.go(m.bar), ["schedule", "watchtower", "fleet", "timeoff"]);
  assert.deepEqual([...m.go(m.bar), ...m.go(m.more)].sort(), [...main].sort());
  assert.match(m.more.value, /data-mnu="out"/, "Sign out is under More");
  m.box.mnu.open = "me";
  assert.match(m.box.mnuLayer().value, /Signed in as <b class="mono">DEMO1<\/b><small>Demo Admin<\/small>[^]*data-mnu="out"/, "and in the name menu");
  m.box.mnu.open = "";
  assert.equal(m.box.mnuLayer(), "", "nothing is drawn while both are closed");
});

test("the page you are on is marked once, also from its sub-pages, and More is lit for a page inside it", () => {
  for (const r of list) {
    const m = menu(r.id), here = r.group || r.id, now = (h) => [...h.value.matchAll(/href="#(\w+)" aria-current="page"/g)].map((x) => x[1]), inBar = ["schedule", "watchtower", "fleet", "timeoff"].includes(here);
    assert.deepEqual(now(m.side), [here], r.id);
    assert.deepEqual([...now(m.bar), ...now(m.more)], [here], r.id);
    assert.equal(/class="mnu-b on" data-mnu="more"/.test(m.bar.value), !inBar, r.id);
    assert.ok(m.top.value.includes(`<b>${list.find((x) => x.id === here).label}</b>`), `${r.id}: the bar at the top says where you are`);
    if (r.group) assert.ok(m.top.value.includes(`<span>${r.label}</span>`), `${r.id}: and which part of it`);
  }
});

test("the two buttons that open a menu say if it is open", () => {
  const m = menu("projects"), says = (k, h) => h.value.match(new RegExp(`data-mnu="${k}"[^>]* aria-expanded="([^"]*)"`))[1];
  for (const [open, me, more] of [["", "false", "false"], ["me", "true", "false"], ["more", "false", "true"]]) {
    m.box.mnu.open = open;
    assert.deepEqual([says("me", m.box.mnuSide(m.box.Ok())), says("more", m.box.mnuBottom(m.box.Ok()))], [me, more]);
  }
});

test("counts: nothing for none, 99+ for many, words for a screen reader, and a dot on More only for a page inside it", () => {
  const badge = (k) => { const a = { l: null, getAttribute() { return this.l; }, setAttribute(_, v) { this.l = v; }, removeAttribute() { this.l = null; } }; return { dataset: { mnuN: k }, textContent: "", hidden: true, closest: () => a, a }; };
  const read = (asked, tasks) => { const m = menu("schedule", { asked, tasks }); m.box.badges = ["timeoff", "projects", "more"].map(badge); m.box.mnuCounts(); return m.box.badges.map((b) => [b.hidden, b.textContent, b.a.l]); };
  assert.deepEqual(read(0, 0), [[true, "", null], [true, "", null], [true, "", null]]);
  assert.deepEqual(read(1, 2), [[false, "1", "Time Off, 1 request waiting"], [false, "2", "Projects, 2 tasks waiting for you"], [false, "", "More. Projects, 2 tasks waiting for you"]]);
  assert.deepEqual(read(150, 0), [[false, "99+", "Time Off, 150 requests waiting"], [true, "", null], [true, "", null]]);
});

test("each copy of the Maintenance icon has masks of its own, and nothing of the old menu is left", () => {
  const m = menu("schedule"), all = m.side.value + m.bar.value, ids = [...all.matchAll(/<svg class="fleet"><mask id="([^"]+)"\/><g mask="url\(#([^)]+)\)"/g)];
  assert.equal(ids.length, 2);
  assert.ok(ids.every((x) => x[1] === x[2]) && ids[0][1] !== ids[1][1]);
  for (const old of ["railShow", "tor-rb", "pj-has", "--pjn"]) assert.ok(!page.includes(old), old);
});
