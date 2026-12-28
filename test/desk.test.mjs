// The Schedule on an office computer: a click beside the + pill, a page left open over night, and records built from
// what is really posted. These tests run the page's own code (index.html, main script) outside a browser.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const page = readFileSync(fileURLToPath(new URL("../index.html", import.meta.url)), "utf8");
const cut = (a, b) => { const i = page.indexOf(a), j = page.indexOf(b, i); assert.ok(i > 0 && j > i, `${a} ... ${b} is in the page`); return page.slice(i, j); };

test("a click on the blank part of a stand box takes the open slot first, the extra slot only when none is open", () => {
  let hear; vm.runInNewContext(cut("/* Tap the empty part of a stand box", "</script>"), { document: { addEventListener: (_, f) => { hear = f; } } });
  const click = (slots) => {
    const hit = [];
    const cell = { matches: () => false, querySelector: (q) => { const s = slots.find((x) => q === `.slot.${x}:not(:disabled)`); return s ? { click: () => hit.push(s) } : null; } };
    hear({ target: { closest: (q) => (q === ".grid .cell" ? cell : null) } });
    return hit;
  };
  assert.deepEqual(click(["empty", "more"]), ["empty"]);
  assert.deepEqual(click(["more"]), ["more"]);
  assert.deepEqual(click([]), []);
});

test("month reports and Today's View read the posted week while an Edit mode copy is open", () => {
  const box = { P: { rawWeeks: new Map([["2026-12-26", "posted"]]), weeks: new Map([["2026-12-26", "my copy"]]) } };
  vm.runInNewContext(cut("function bpeLive(fn){", "function bpeBuild(){"), box);
  const mine = box.P.weeks;
  assert.equal(box.bpeLive(() => box.P.weeks.get("2026-12-26")), "posted");
  assert.equal(box.P.weeks, mine, "the copy is back on screen afterwards");
  assert.throws(() => box.bpeLive(() => { throw new Error("no"); }));
  assert.equal(box.P.weeks, mine, "also when the work failed");
  for (const f of ["function mSections(m,inc,fmt=\"pdf\"){", "function tvDay(date,copy){"]) assert.match(cut(f, "let "), /P\.weeks!==P\.rawWeeks\)return bpeLive\(/);
});

test("a page left open over night moves on to the new day, and to the new week only from the current one", () => {
  let today = "2027-01-01", now = 1e12;
  const day = (d, n) => new Date(Date.parse(d + "T12:00:00Z") + n * 864e5).toISOString().slice(0, 10);
  const box = {
    Et: () => today, et: (d) => day(d, -((new Date(d + "T12:00:00Z").getUTCDay() + 1) % 7)), Date: { now: () => now },
    Z: { weekStart: "2026-12-26" }, _: { selected: { slotId: 1 }, attnIndex: 2 }, wdc: { day: "2027-01-01" }, dcState: {}, Qe: {}, location: { hash: "#schedule" },
    drawn: 0, We: () => { box.drawn++; }, c0: () => box.typing, typing: false, modal: { hidden: true }, D: (q) => (q === "#modal" ? box.modal : {}),
    on: {}, document: { addEventListener: (n, f) => { box.on[n] = f; }, querySelector: () => null }, addEventListener: () => {}, setInterval: () => 0
  };
  vm.runInNewContext(cut("var ndDay=Et()", "\"serviceWorker\" in navigator"), box);
  box.ndCheck(); assert.equal(box.drawn, 0, "same day: nothing happens");
  now += 63 * 36e5; today = "2027-01-04";
  box.typing = true; box.ndCheck(); box.typing = false; box.modal.hidden = false; box.ndCheck();
  assert.equal(box.drawn, 0, "it waits while somebody types or has a window open");
  box.on.pointerdown(); box.modal.hidden = true; box.ndCheck();
  assert.deepEqual([box.drawn, box.Z.weekStart, box._.selected, box.wdc.day], [1, "2027-01-02", null, "2027-01-04"], "found the next morning: it moves on at once");
  // At work right at midnight: only after a pause of a minute.
  now += 864e5 - 2e4; box.on.keydown(); now += 2e4; today = "2027-01-05"; box.ndCheck(); assert.equal(box.drawn, 1);
  now += 6e4; box.ndCheck(); assert.equal(box.drawn, 2);
  // Another week on screen stays.
  box.Z.weekStart = "2027-01-16"; now += 6 * 864e5; today = "2027-01-11"; box.ndCheck();
  assert.deepEqual([box.drawn, box.Z.weekStart], [3, "2027-01-16"]);
});

test("the PDF kept of a replaced week leaves the last names out, so the guard numbers keep their normal size", () => {
  assert.match(cut("async function bpePdf(", "async function bpeUpload("), /showNames:!1/);
});

test("Reset session after Discard copy: this admin's guards come off, somebody else's stay", async () => {
  const plain = (v) => JSON.parse(JSON.stringify(v)), D = "2027-01-11", slot = (k, who, locked = false) => ({ id: who * 10, date: D, slotId: k, personnelId: who, locked });
  const box = {
    window: {}, console, Yr: plain, wt: "hosted", Aa: null, at: null, bpsSeqOf: () => 0, Lv: () => ({}), Mt: async (f) => { await f(); }, Q: () => "BEACH1", ne: () => {},
    P: { rawWeeks: new Map(), weeks: new Map(), assignments: new Map(), personnel: new Map(), admins: new Map() }, setTimeout: () => 0, clearTimeout: () => {},
    Te: { undo: [], redo: [], session: new Map(), grouping: null, groupTimer: 0, replaying: false }, O1: 10,
    zv: () => ({ status: "draft", publishedAt: null, publishedBy: null, entries: {}, dayStatus: {}, slotCounts: {} })
  };
  vm.runInNewContext([
    cut("/*bps-merge-start*/", "/*bps-merge-end*/"), cut("/*bpw-start*/", "/*bpw-end*/"), cut("/*bpu-start*/", "/*bpu-end*/"), cut("function Rc(e,t){", "var Ac=class"),
    cut("var BPE_KEEP=", "// An earlier version of the hub could store"), cut("function bpeAdmin(", "/* ---------- Replace published puts only"), cut("/*bper-start*/", "/*bper-end*/"), cut("async function bpeDiscard(ws){", "function bpeB64("),
    cut("function Qs(e){", "var Js="), cut("function s1(e,t){", "function Zr(e,t){")
  ].join("\n"), box);
  const WS = "2027-01-09", key = (s) => `${D}|${s}`, week = (entries, more = {}) => ({ status: "draft", publishedAt: null, publishedBy: null, entries, dayStatus: {}, slotCounts: {}, ...more });
  // The draft: this admin places 17 and 18. Then the week is published (every slot locked) and a copy is started.
  const empty = week({}), draft = week({ [key("a")]: slot("a", 17), [key("b")]: slot("b", 18) });
  box.bpuRecord(WS, empty, { entries: draft.entries });
  const copy = plain(draft.entries), sched = { entries: copy, dayStatus: {}, slotCounts: {} };
  // In the copy 17 is taken off; meanwhile somebody else puts 50 on the live week.
  const mine = { ...plain(sched), entries: { [key("b")]: copy[key("b")] } };
  box.bpuRecord(WS, week(copy, { _edit: {} }), { entries: { [key("a")]: null } });
  const live = week({ [key("a")]: slot("a", 17, true), [key("b")]: slot("b", 18, true), [key("c")]: slot("c", 50, true) }, { status: "published", edit: { by: "BEACH1", startedAt: "2027-01-01T15:00:00Z", from: sched, data: mine } });
  box.bpeHad = new Map(); box.bpwChange = async (ws, make) => { box.saved = plain(await make(plain(live))); };
  await box.bpeDiscard(WS);
  assert.equal(box.saved.edit, null);
  // Unpublish leaves a draft with every slot unlocked; Reset session takes back what this admin did.
  const open = plain(box.saved); for (const e of Object.values(open.entries)) e.locked = false;
  const out = box.bpuTurn(box.Te.session.get(WS), box.bpuShape(open), false);
  assert.deepEqual(Object.keys(out.value.entries).filter((k) => out.value.entries[k]), [key("c")]);
  assert.equal(out.clashes.length, 0);
});
