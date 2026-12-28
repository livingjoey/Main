// The Schedule's two-row top, its small menus (Build, View, More) and the three-dots menu of each day.
// These tests run the page's own code (index.html, main script) outside a browser.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const page = readFileSync(fileURLToPath(new URL("../index.html", import.meta.url)), "utf8");
const cut = (a, b) => { const i = page.indexOf(a), j = page.indexOf(b, i); assert.ok(i > 0 && j > i, `${a} ... ${b} is in the page`); return page.slice(i, j); };

const menus = cut("var SM={name:", "/* ---------- The Schedule's top: two rows");
const lines = cut("var smLocked=", "/* Fits the two rows to the window.");
const view = cut("var Og={render(){", "},bind(e){bpeBind(e),scBind(e)");

// A stand-in for the page around the menus: the template helper, one week and the clock.
function hub(week) {
  const text = (v) => (v === false || v == null ? "" : Array.isArray(v) ? v.map(text).join("") : typeof v === "object" ? v.value : String(v));
  const names = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  const box = {
    y: (s, ...v) => ({ value: s.reduce((all, part, i) => all + text(v[i - 1]) + part) }), $: (value) => ({ value }), L: () => "",
    P: { weeks: new Map([["2027-01-02", week]]), rawWeeks: new Map(), settings: {} }, Z: { weekStart: "2027-01-02" }, _: {}, Ne: names,
    qt: (d) => new Date(`${d}T12:00:00Z`).getUTCDay(), we: (d) => d.slice(5), matchMedia: () => ({ matches: false }),
    document: { addEventListener() {} }, addEventListener() {}, localStorage: { getItem: () => null }, dcBtn: () => "", ak: () => "", $e: () => 0
  };
  vm.runInNewContext(menus + lines, box);
  return box;
}

test("a day's menu names its day, every line acts on that day, and it is never drawn for another week", () => {
  const box = hub({ status: "draft", notes: { "2027-01-04": "Drill at noon" }, training: {}, entries: {} });
  assert.equal(box.scDay().value, "", "nothing is drawn while no menu is open");
  Object.assign(box.SM, { name: "day", ws: "2027-01-02", day: "2027-01-04" });
  const html = box.scDay().value;
  assert.match(html, /role="menu" aria-label="Monday, 01-04"/);
  const days = [...html.matchAll(/data-[a-z-]+="(\d{4}-\d\d-\d\d)"/g)].map((m) => m[1]);
  assert.equal(days.length, 5);
  assert.deepEqual([...new Set(days)], ["2027-01-04"]);
  assert.match(html, /Has a note/);
  box.Z.weekStart = "2027-01-09";
  assert.equal(box.scDay().value, "", "the menu does not move on to the next week");
});

test("on a published week the lines that change the week are switched off", () => {
  const off = (html) => [...html.matchAll(/<button[^>]*?(?:id|data-[a-z-]+)="([^"]+)"[^>]*? disabled>/g)].length;
  const count = (status) => { const box = hub({ status, notes: {}, training: {}, entries: {} }); Object.assign(box.SM, { name: "day", ws: "2027-01-02", day: "2027-01-04" }); return { build: off(box.scBuild(status === "published").value), day: off(box.scDay().value) }; };
  assert.deepEqual(count("draft"), { build: 0, day: 0 });
  assert.equal(count("published").build, 4, "Auto-Fill, Copy last week, Layouts and Clear week");
  assert.ok(count("published").day >= 1);
});

test("everything the Schedule's top listens to is drawn exactly once", () => {
  const drawn = [...(view + lines).matchAll(/\bid(?:="|:")([a-z-]+)"/g)].map((m) => m[1]);
  for (const id of ["prev", "next", "today", "attn", "today-view", "bpe-discard", "bpe-replace", "publish", "undo", "redo", "autofill", "copy", "layouts-btn", "clear", "roster-btn", "preview-btn", "export", "export-data", "export-month", "reset-session", "nv-sched", "lcf-sched"])
    assert.equal(drawn.filter((x) => x === id).length, id === "publish" ? 2 : 1, `#${id}`); // Publish week: ready, or not yet
});

test("the hub does not load a new version while one of these menus is open", () => {
  assert.ok(cut("function ndBusy(){", "function ndCheck(){").includes(".smn:not([hidden])"));
});
