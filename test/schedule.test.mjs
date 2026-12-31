// The Schedule saves a week as one record. These tests cover the page code that keeps one admin's whole-week save
// (Undo, Redo, Reset session, Publish, Unpublish, Replace published, Auto-Fill) from wiping out another admin's work.
// They run the page's own code (index.html, main script, between the bps-merge and the bpw markers) outside a browser.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { startHub, ADMIN } from "./helpers.mjs";

const page = readFileSync(fileURLToPath(new URL("../index.html", import.meta.url)), "utf8");
const cut = (a, b) => { const i = page.indexOf(a), j = page.indexOf(b); assert.ok(i > 0 && j > i, `${a} ... ${b} is in the page`); return page.slice(i, j); };
const src = [
  cut("/*bps-merge-start*/", "/*bps-merge-end*/"), cut("/*bpw-start*/", "/*bpw-end*/"), cut("/*bpu-start*/", "/*bpu-end*/"),
  cut("function Rc(e,t){", "var Ac=class"),                 // the page's copy of the hub's one-field save
  cut("var BPE_KEEP=", "function bpeMine("),                // which fields belong to an Edit mode copy
  cut("function bpeWho(", "/* ---------- Replace published puts only"), cut("/*bper-start*/", "/*bper-end*/"),
  cut("// Publish: locks every slot", "async function A1("), cut("// Unpublish: in one safe step", "// The warning in the Unpublish window"),
  cut("// What changed on a week between", "function gl(){"), cut("async function bpeStart(ws,over)", "function bpeB64("),
  cut("function bpeMine(", "function bpeView("), cut("function bpeRaw(", "// Saves the whole copy"), cut("function bpeAdmin(", "function bpeWho("),
  cut("/*bpf-start*/", "/*bpf-end*/"),
  cut("// Takes one step of the history back (fwd false) or lays", "async function au(e,t,r,n){"),
  cut("function Qs(e){", "var Js="), cut("function s1(e,t){", "function Zr(e,t){")      // do two posts overlap?
].join("\n");
const plain = (v) => JSON.parse(JSON.stringify(v));

// A stand-in for the page around the Schedule code: `P` is the page's copy of the hub's records.
const stand = (id, n, slots) => ({ id, code: `STAND-${n}`, kind: "stand", displayName: `Stand ${n}`, slots: slots.map((s, i) => ({ id: s, name: `Slot ${i + 1}` })) });
function pageBox(more = {}) {
  const box = {
    window: {}, console,
    P: { assignments: new Map([[2001, stand(2001, 1, [3001, 3002])], [2005, stand(2005, 5, [3005])]]), rawWeeks: new Map(), weeks: new Map(),
      personnel: new Map([1010, 1020, 1030].map((id) => [id, { id, lgNumber: `LG${id - 1000}`, name: "" }])) },
    Et: () => "2026-12-28",
    Yr: plain, Lv: () => ({ by: "BEACH1", at: "2026-12-28T15:00:00.000Z" }), Mt: async (f) => { await f(); },
    bpsSeqOf: () => 0, at: null, wt: "hosted", Aa: null,
    Te: { undo: [], redo: [], session: new Map(), grouping: null, groupTimer: 0, replaying: false }, O1: 10,
    zv: () => ({ status: "draft", publishedAt: null, publishedBy: null, entries: {}, dayStatus: {}, slotCounts: {} }),
    setTimeout: () => 0, clearTimeout: () => {},
    ...more
  };
  vm.runInNewContext(src, box);
  return box;
}
const slot = (who, more = {}) => ({ id: who * 10, date: "2026-12-29", slotId: 3005, personnelId: who, locked: false, source: "manual", by: "BEACH1", ...more });

test("the parts of a week record: maps merge key by key, the list of past versions is one whole value", () => {
  const { bpsMerge3 } = pageBox();
  const base = {
    status: "published", entries: { "2026-12-29|3005": slot(1010) }, dayStatus: {}, slotCounts: {}, notes: {}, eventTimes: {},
    dailyChanges: { c1: { id: "c1", kind: "out", whole: true, personnelId: 1020 } },
    dayMoves: { "2026-12-28": { original: { savedBy: "BEACH1", entries: {} }, moves: { m1: { id: "m1", text: "first" } } } },
    versions: [{ n: 1, pdfId: "a" }]
  };
  // This admin: fills a slot, writes a day note, logs one Stand change. The other admin, at the same time: closes a
  // stand, logs a sick call, logs another Stand change on the same day.
  const mine = plain(base);
  mine.entries["2026-12-30|3001"] = slot(1030, { date: "2026-12-30", slotId: 3001 });
  mine.notes["2026-12-29"] = "Red flag";
  mine.dayMoves["2026-12-28"].moves.m2 = { id: "m2", text: "mine" };
  const theirs = plain(base);
  theirs.dayStatus["2005|2026-12-31"] = false;
  theirs.dailyChanges.c2 = { id: "c2", kind: "out", personnelId: 1010 };
  theirs.dayMoves["2026-12-28"].moves.m3 = { id: "m3", text: "theirs" };
  const r = bpsMerge3(base, mine, theirs);
  assert.deepEqual([...r.clashes], []);
  const v = plain(r.value);
  assert.deepEqual(Object.keys(v.entries).sort(), ["2026-12-29|3005", "2026-12-30|3001"]);
  assert.equal(v.notes["2026-12-29"], "Red flag");
  assert.equal(v.dayStatus["2005|2026-12-31"], false);
  assert.deepEqual(Object.keys(v.dailyChanges).sort(), ["c1", "c2"]);
  assert.deepEqual(Object.keys(v.dayMoves["2026-12-28"].moves).sort(), ["m1", "m2", "m3"]);
  // Past versions are a list whose items have no `id`: it counts as one value. Only "Replace published" adds to it,
  // and it always adds to the list as stored at that moment, so two admins never add at once from the same base.
  const m2 = plain(base); m2.versions.push({ n: 2, pdfId: "b" });
  assert.equal(plain(bpsMerge3(base, m2, theirs).value).versions.length, 2);
  const t2 = plain(base); t2.versions.push({ n: 2, pdfId: "c" });
  const both = bpsMerge3(base, m2, t2);
  assert.deepEqual([...both.clashes], ["versions"]);
  assert.equal(plain(both.value).versions[1].pdfId, "c");
});

test("a slot is one whole value: two people's entries are never mixed", () => {
  const { bpwMerge3, bpsMerge3 } = pageBox();
  const k = "2026-12-29|3005", wk = (e, more = {}) => ({ status: "draft", entries: e == null ? {} : { [k]: e }, dayStatus: {}, slotCounts: {}, ...more });
  // The slot held an Auto-Fill backup placement. This admin puts it back (an Undo); the other admin has put someone else there.
  const before = slot(1010, { source: "autofill", backup: true, overrideReason: "short day", overrideBy: "BEACH1" });
  const base = wk(slot(1020)), mine = wk(before), theirs = wk(slot(1030, { by: "BEACH2" }), { notes: { "2026-12-29": "Theirs" } });
  const r = bpwMerge3(base, mine, theirs);
  assert.deepEqual([...r.clashes], [`entries.${k}`]);
  assert.deepEqual(plain(r.value.entries[k]), slot(1030, { by: "BEACH2" }), "exactly the other admin's entry");
  assert.equal(r.value.notes["2026-12-29"], "Theirs");
  // (The shared merge alone would have handed the other admin's guard this admin's override and backup mark.)
  assert.equal(plain(bpsMerge3(base, mine, theirs).value).entries[k].backup, true);
  // Both emptied the slot, one by leaving it out and one as null: nothing to tell.
  assert.deepEqual([...bpwMerge3(base, wk(null), wk(null, { entries: { [k]: null } })).clashes], []);
  // Only one side changed the slot: that side's entry, whole.
  assert.deepEqual(plain(bpwMerge3(base, mine, base).value.entries[k]), before);
  assert.deepEqual(plain(bpwMerge3(base, base, theirs).value.entries[k]), slot(1030, { by: "BEACH2" }));
  // Everything that is not a slot still merges the usual way.
  const both = bpwMerge3(wk(null), wk(null, { dayStatus: { "2005|2026-12-30": false } }), wk(null, { weekNote: "Hi", slotCounts: { "2001|2026-12-30": 1 } }));
  assert.deepEqual(plain(both.value), { status: "draft", dayStatus: { "2005|2026-12-30": false }, slotCounts: { "2001|2026-12-30": 1 }, weekNote: "Hi", entries: {} });
});

test("what the admin is told when someone else changed the very same slot", () => {
  const { bpwTell, bpwWhere } = pageBox();
  assert.equal(bpwWhere("entries.2026-12-29|3005.personnelId").text, "Stand 5, Tue Dec 29");
  assert.equal(bpwWhere("entries.2026-12-29|3002").text, "Stand 1 Slot 2, Tue Dec 29");
  assert.equal(bpwWhere("lastChange.at"), null);
  const one = bpwTell(["entries.2026-12-29|3005.personnelId", "entries.2026-12-29|3005.id", "lastChange.by"], "now");
  assert.equal(one.text, "Someone else changed Stand 5, Tue Dec 29 at the same moment. Their change was kept; yours to that slot was not applied.");
  assert.equal(one.title, "One change was not applied");
  const many = bpwTell(["entries.2026-12-29|3005", "entries.2026-12-30|3001", "notes.2026-12-31"], "now");
  assert.equal(many.title, "3 changes were not applied");
  assert.deepEqual([...many.list], ["Stand 5, Tue Dec 29", "Stand 1 Slot 1, Wed Dec 30", "the day note for Thu Dec 31"]);
  const undo = bpwTell(["entries.2026-12-29|3005"], "since");
  assert.equal(undo.text, "Someone else changed Stand 5, Tue Dec 29 after you did. That slot was left as they made it.");
  assert.equal(bpwTell([], "now"), null);
  assert.equal(bpwTell(["lastChange.at"], "now"), null);
  for (const m of [one, many, undo]) assert.doesNotMatch(`${m.title} ${m.text}`, /409|stale|conflict|sync|payload|\u2014/i);
});

// A stand-in for one admin's page: `week` is the page's copy, `change` is what the Schedule does for every change
// (the history is told first, then the change is saved), `others` is another admin's change arriving on this page.
function historyPage() {
  const box = pageBox();
  const page = { box, week: box.zv(), id: "2026-12-26" };
  page.change = (patch) => { box.bpuRecord(page.id, plain(page.week), patch); page.week = box.Rc(page.week, plain(patch)); box.Te.grouping = null; };
  page.others = (patch) => { page.week = box.Rc(page.week, plain(patch)); };
  page.step = (fwd) => {                                    // what Undo (fwd false) and Redo (fwd true) do to the week
    const from = fwd ? box.Te.redo : box.Te.undo, to = fwd ? box.Te.undo : box.Te.redo, e = from.pop(), now = box.bpuShape(page.week);
    const m = box.bpuTurn(e.get(page.id), now, fwd);
    box.bpuNote(page.id, now, m.value); to.push(e); page.week = plain(box.bpuWhole(page.week, m.value));
    return [...m.clashes];
  };
  page.reset = () => { const m = box.bpuTurn(box.Te.session.get(page.id), box.bpuShape(page.week), false); page.week = plain(box.bpuWhole(page.week, m.value)); return [...m.clashes]; };
  page.who = () => Object.fromEntries(Object.entries(page.week.entries).filter(([, v]) => v).map(([k, v]) => [k, v.personnelId]));
  return page;
}
const at = (k, who) => ({ entries: { [k]: who == null ? null : slot(who) } });

test("Undo and Redo move this admin's own change only", () => {
  const p = historyPage();
  p.change(at("mon|1", 17));                                           // this admin places one guard
  p.others({ entries: { "mon|2": slot(18), "mon|3": slot(21), "mon|4": slot(24) }, dayStatus: { "2005|mon": false }, notes: { mon: "Theirs" } });
  assert.deepEqual(p.step(false), []);                                 // Undo
  assert.deepEqual(p.who(), { "mon|2": 18, "mon|3": 21, "mon|4": 24 }, "the other admin's three guards are still there");
  assert.equal(p.week.dayStatus["2005|mon"], false);
  assert.equal(p.week.notes.mon, "Theirs");
  assert.deepEqual(p.step(true), []);                                  // Redo
  assert.deepEqual(p.who(), { "mon|1": 17, "mon|2": 18, "mon|3": 21, "mon|4": 24 });
});

test("Undo leaves a slot alone when the other admin changed it after this admin did, and says which", () => {
  const p = historyPage();
  p.change(at("2026-12-29|3005", 17));
  p.others(at("2026-12-29|3005", 99));                                 // the other admin puts someone else in that very slot
  const left = p.step(false);
  assert.equal(p.who()["2026-12-29|3005"], 99, "their guard stays");
  assert.equal(p.box.bpwTell(left, "since").text, "Someone else changed Stand 5, Tue Dec 29 after you did. That slot was left as they made it.");
  // Taking back a change that is already gone is quiet: nothing to do, nothing to tell.
  const q = historyPage();
  q.change(at("2026-12-29|3005", 17));
  q.others(at("2026-12-29|3005", null));
  assert.deepEqual(q.step(false), []);
  assert.deepEqual(q.who(), {});
});

test("Reset session takes back every change of this admin and nothing else", () => {
  const p = historyPage();
  p.change(at("mon|1", 17));
  p.others({ entries: { "mon|2": slot(18) } });
  p.change(at("tue|1", 21));
  p.change({ notes: { tue: "Mine" }, dayStatus: { "2005|tue": false } });
  p.others({ entries: { "wed|1": slot(30) }, weekNote: "Theirs" });
  p.step(false);                                                       // one Undo before the reset: still fine
  assert.deepEqual(p.reset(), []);
  assert.deepEqual(p.who(), { "mon|2": 18, "wed|1": 30 });
  assert.equal(p.week.weekNote, "Theirs");
  assert.equal(p.week.notes?.tue ?? null, null);
  assert.equal(p.week.dayStatus["2005|tue"] ?? null, null);
  // The other admin changed a slot between two of this admin's changes to it: the reset goes back to THEIR guard.
  const q = historyPage();
  q.change(at("mon|1", 17));
  q.others(at("mon|1", 55));
  q.change(at("mon|1", 21));
  q.reset();
  assert.deepEqual(q.who(), { "mon|1": 55 });
});

test("the history stays small: ten steps, and one pair of weeks for Reset session however many changes are made", () => {
  const p = historyPage();
  for (let i = 0; i < 40; i++) p.change(at(`mon|${i}`, 100 + i));
  assert.equal(p.box.Te.undo.length, 10);
  assert.equal(p.box.Te.session.size, 1);
  assert.deepEqual(Object.keys(p.box.Te.session.get(p.id)).sort(), ["a", "b"]);
  assert.deepEqual(p.reset(), []);
  assert.deepEqual(p.who(), {});
  // Changes made within the same moment (one click that saves twice) are one step.
  const q = historyPage();
  q.box.bpuRecord(q.id, plain(q.week), at("mon|1", 17)); q.week = q.box.Rc(q.week, at("mon|1", 17));
  q.box.bpuRecord(q.id, plain(q.week), at("mon|2", 18)); q.week = q.box.Rc(q.week, at("mon|2", 18));
  assert.equal(q.box.Te.undo.length, 1);
  q.step(false);
  assert.deepEqual(q.who(), {});
});

test("a second change made while the first is still being saved: Reset session takes both back", () => {
  // On a slow connection the page's copy of the week does not have the first change yet when the second one is made.
  const p = historyPage(), { box } = p, first = at("mon|1", 17), second = at("mon|2", 18);
  let saved;
  box.bpuRecord(p.id, plain(p.week), first); box.bpuSend(p.id, first, () => new Promise((ok) => { saved = ok; })); box.Te.grouping = null;
  box.bpuRecord(p.id, plain(p.week), second); box.Te.grouping = null;
  p.others(first); p.others(second);                                   // both are on the week now
  saved();
  assert.deepEqual(p.reset(), []);
  assert.deepEqual(p.who(), {});
});

test("Ctrl+Z three times quickly is three steps, one after the other, and Reset session still takes everything back", async () => {
  // Every read and save of the hub takes a moment here, so the second key press comes long before the first step is saved.
  const box = pageBox({ ne: () => {}, xe: class extends Error {}, Q: () => "BEACH1" }), id = "2026-12-26", slow = () => new Promise((ok) => setTimeout(ok, 3));
  let week = box.zv();
  const show = () => { box.P.weeks.set(id, week); box.P.rawWeeks.set(id, week); };
  Object.assign(box, { bpwFresh: slow, bpwNotice: (m) => assert.equal(m, null), qv: async (e, next) => { await slow(); week = plain(next); show(); return { value: week, clashes: [] }; } });
  const change = (patch) => { box.bpuRecord(id, plain(week), patch); week = box.Rc(week, plain(patch)); show(); box.Te.grouping = null; };
  const who = () => Object.fromEntries(Object.entries(week.entries).filter(([, v]) => v).map(([k, v]) => [k, v.personnelId]));
  change(at("mon|1", 17)); change(at("mon|2", 18)); change(at("mon|3", 21)); change(at("mon|2", null));
  await Promise.all([box.ru(), box.ru(), box.ru()]);
  assert.deepEqual(who(), { "mon|1": 17 });
  await Promise.all([box.nu(), box.nu(), box.nu()]);
  assert.deepEqual(who(), { "mon|1": 17, "mon|3": 21 });
  await Promise.all([box.ru(), box.nu(), box.vg()]);                   // Undo, Redo and Reset session without waiting
  assert.deepEqual(who(), {});
});

test("the first removal and the first day note of a week can be taken back when someone else made one too", () => {
  // The week has no `keepOpen` and no `notes` yet. Each admin takes a guard off and writes a note for another day.
  const p = historyPage(), k = "2026-12-29|3005", k2 = "2026-12-29|3001";
  p.others({ entries: { [k]: slot(17), [k2]: slot(18) } });
  p.change({ entries: { [k]: null }, keepOpen: { "3005|2026-12-29": true } });
  p.change({ notes: { "2026-12-29": "Mine" } });
  p.others({ entries: { [k2]: null }, keepOpen: { "3001|2026-12-29": true }, notes: { "2026-12-30": "Theirs" } });
  assert.deepEqual(p.step(false), []);                                 // Undo the note
  assert.deepEqual(p.week.notes, { "2026-12-30": "Theirs" });
  assert.deepEqual(p.step(false), []);                                 // Undo the removal
  assert.deepEqual(p.who(), { [k]: 17 });
  assert.deepEqual(p.week.keepOpen, { "3001|2026-12-29": true });
  // One admin alone: a week that had no such marks before has none after the Undo either.
  const q = historyPage();
  q.change({ entries: { [k]: null }, keepOpen: { "3005|2026-12-29": true } });
  q.step(false);
  assert.ok(!("keepOpen" in q.week));
});

test("changes to a published week are not put in the history, and Edit mode keeps its copy's schedule only", () => {
  const p = historyPage();
  p.box.bpuRecord(p.id, { ...p.box.zv(), status: "published" }, at("mon|1", 17));
  assert.equal(p.box.Te.undo.length, 0);
  const view = { ...p.box.zv(), entries: { "mon|1": slot(17) }, dailyChanges: { c1: { id: "c1" } }, versions: [{ n: 1 }], edit: { by: "BEACH1", data: {} }, _edit: { by: "BEACH1" }, lastChange: { by: "BEACH1", at: "x" } };
  assert.deepEqual(Object.keys(p.box.bpuShape(view)).sort(), ["dayStatus", "entries", "slotCounts"]);
});

test("Undo and Redo never publish or unpublish a week; after an Unpublish, Undo puts the earlier locks back", () => {
  const p = historyPage();
  p.change({ entries: { "mon|1": slot(17, { locked: true }), "mon|2": slot(18, { locked: false }) } });
  // Publish: every slot is locked. The history is told like for any other change.
  const lockAll = { status: "published", publishedAt: "2026-12-20T10:00:00.000Z", publishedBy: "BEACH1", entries: { "mon|2": slot(18, { locked: true }) } };
  p.change(lockAll);
  assert.equal(p.week.status, "published");
  // Unpublish (never part of the history): the week is a draft again and every slot is unlocked.
  p.others({ status: "draft", publishedAt: null, publishedBy: null, unpublished: { by: "BEACH1" }, entries: { "mon|1": slot(17, { locked: false }), "mon|2": slot(18, { locked: false }) } });
  assert.deepEqual(p.step(false), []);                                 // Undo of the Publish step
  assert.equal(p.week.status, "draft");
  assert.deepEqual([p.week.entries["mon|1"].locked, p.week.entries["mon|2"].locked], [true, false], "locks as they were before publishing");
  assert.deepEqual(p.week.unpublished, { by: "BEACH1" });
  assert.deepEqual(p.step(true), []);                                  // Redo
  assert.equal(p.week.status, "draft", "Redo does not publish the week again");
  assert.equal(p.week.publishedAt, null);
  assert.deepEqual([p.week.entries["mon|1"].locked, p.week.entries["mon|2"].locked], [false, false]);
  // No step ever carries anything but the schedule.
  for (const step of [...p.box.Te.undo, ...p.box.Te.redo]) for (const pair of step.values()) for (const side of [pair.a, pair.b])
    assert.deepEqual(Object.keys(side).filter((k) => p.box.BPE_KEEP.includes(k)), []);
});

test("a guard someone else has put on another stand meanwhile is not put on a second stand", () => {
  // This admin takes LG17 off Stand 5. The other admin sees LG17 free and puts LG17 on Stand 1. Then: Undo, or Reset session.
  const k = "2026-12-29|3005", there = "2026-12-29|3001", lg17 = slot(1017);
  const story = (more = {}) => {
    const p = historyPage(); p.box.P.personnel.set(1017, { id: 1017, lgNumber: "LG17", name: "" });
    p.others({ entries: { [k]: { ...lg17, ...more } } });
    p.change({ entries: { [k]: null }, keepOpen: { "3005|2026-12-29": true } });
    p.others({ entries: { [there]: { ...lg17, id: 5, slotId: 3001, by: "BEACH2" } } });
    return p;
  };
  for (const act of [(p) => p.step(false), (p) => p.reset()]) {
    const p = story(), left = act(p), told = p.box.bpwTell(left, "since");
    assert.deepEqual(p.who(), { [there]: 1017 });
    assert.deepEqual(p.week.keepOpen, { "3005|2026-12-29": true });
    assert.equal(told.title, "One slot was left as it is");
    assert.equal(told.text, "LG17 is on Stand 1 Slot 1 that day now, so Stand 5, Tue Dec 29 was left as it is.");
  }
  // Two stands with an override reason were somebody's decision: they come back as they were.
  const own = story({ overrideReason: "Short day", overrideBy: "BEACH1" });
  assert.deepEqual(own.step(false), []);
  assert.deepEqual(own.who(), { [k]: 1017, [there]: 1017 });
  // The guard moved in this admin's own next change: nothing in the way, Undo twice gives the first picture back.
  const q = historyPage();
  q.others({ entries: { [k]: lg17 } });
  q.change({ entries: { [k]: null } }); q.change({ entries: { [there]: { ...lg17, slotId: 3001 } } });
  assert.deepEqual([...q.step(false), ...q.step(false)], []);
  assert.deepEqual(q.who(), { [k]: 1017 });
});

test("Replace published does not put a guard on a second stand when a Stand change moved that guard meanwhile", () => {
  // In the copy LG20 goes from Stand 5 to Stand 1 Slot 2 on Wednesday. On the live week LG20 was moved to Stand 1 Slot 1.
  const moved = (slotId, more = {}) => on(WED, slotId, 1020, { id: 77, ...more });
  const copy = { entries: { [`${WED}|3005`]: null, [`${WED}|3002`]: moved(3002, { locked: false }) } }, live = { entries: { [`${WED}|3005`]: null, [`${WED}|3001`]: moved(3001, { by: "BEACH2" }) } };
  const { box, raw } = weekWithCopy({ copy, live }), plan = box.bperPlan(raw);
  const where = (v) => Object.values(plain(v).entries).filter((e) => e && e.date === WED && e.personnelId === 1020).map((e) => e.slotId);
  assert.deepEqual(where(plan.value), [3001]);
  assert.deepEqual(lines(plan.mine), []);
  assert.deepEqual(Array.from(plan.kept, (c) => [c.where, c.to, c.yours]), [["Wed Dec 30 \u00b7 Stand 1 Slot 2", "Open", "LG20"]]);
  // A copy that does not know what it was started from: the same, and what was ticked is told.
  const old = weekWithCopy({ copy, live, known: false }), p2 = old.box.bperPlan(old.raw, new Map([[`entries.${WED}|3002`, "Open"]]));
  assert.deepEqual(where(p2.value), [3001]);
  assert.deepEqual(Array.from(p2.kept, (c) => [c.where, c.to, c.yours]), [["Wed Dec 30 \u00b7 Stand 1 Slot 2", "Open", "LG20"]]);
});

test("a save that went through although its answer was lost counts as saved", async () => {
  // The hub stores the record, then the connection drops before the answer. The page tries again and is refused, because
  // the version is newer now; but what the hub has is exactly what this page sent.
  const id = "2026-12-26"; let stored = { status: "draft", entries: {}, dayStatus: {}, slotCounts: {} }, seq = 5, lose = true, asked = 0, between = null;
  const box = pageBox({
    Mt: async (f) => { try { await f(); } catch { between?.(); await f(); } }, bpsSeqOf: () => seq,
    at: { doc: () => ({ set: async (data, { ifSeq }) => {
      if (ifSeq < seq) { box.P.rawWeeks.set(id, stored); throw Object.assign(new Error("Newer"), { stale: true, body: { seq, data: stored } }); }
      stored = plain(data); seq++;
      if (lose) { lose = false; throw new TypeError("Failed to fetch"); }
    } }) }
  });
  const publish = () => box.bpwChange(id, (raw) => { asked++; if (raw.status === "published") throw new Error("Someone published this week a moment ago."); return { ...raw, status: "published" }; });
  box.P.rawWeeks.set(id, stored);
  assert.equal((await publish()).status, "published");
  assert.equal(asked, 1, "no second try, and no word about someone else");
  // When someone else really saved in that moment, the change is worked out again from their record.
  stored = { status: "draft", entries: {}, dayStatus: {}, slotCounts: {} }; lose = true; asked = 0; box.P.rawWeeks.set(id, stored);
  between = () => { stored = { ...stored, status: "draft", weekNote: "Theirs" }; seq++; };
  assert.deepEqual(plain(await publish()), { ...stored, status: "published", weekNote: "Theirs" });
  assert.equal(asked, 2);
});

test("a clash over a place that is empty either way is not told", () => {
  const { bpwNothing } = pageBox();
  const e = (v) => ({ entries: v });
  assert.equal(bpwNothing("entries.k", e({ k: slot(1) }), e({}), e({ k: null })), true, "both emptied it");
  assert.equal(bpwNothing("entries.k", e({ k: null }), e({}), e({ k: slot(2) })), true, "this change did nothing there");
  assert.equal(bpwNothing("entries.k", e({ k: slot(1) }), e({ k: null }), e({ k: slot(2) })), false, "they put someone else there");
  assert.equal(bpwNothing("entries.k", e({}), e({ k: slot(1) }), e({ k: null })), false, "this change wanted a guard there");
  assert.equal(bpwNothing("entries.k.personnelId", e({ k: slot(1) }), e({ k: slot(2) }), e({ k: slot(3) })), false);
  assert.equal(bpwNothing("weekNote", { weekNote: "a" }, {}, { weekNote: "b" }), false);
  assert.equal(bpwNothing("entries.a.b", e({}), e({}), e({})), false, "a path it cannot follow is always told");
});

// --- Replace published ---
// A published week with an Edit mode copy. `started` is the schedule when the copy was started; `copy` and `live` say
// what the admin did in the copy and what happened on the live week since. `known: false` = a copy from before the
// hub remembered what a copy was started from.
const MON = "2026-12-28", WED = "2026-12-30";
const on = (date, slotId, who, more = {}) => ({ id: who * 10 + slotId, date, slotId, personnelId: who, locked: true, source: "manual", by: "BEACH1", ...more });
function weekWithCopy({ copy = {}, live = {}, known = true } = {}) {
  const box = pageBox();
  const started = { entries: { [`${MON}|3005`]: on(MON, 3005, 1010), [`${WED}|3005`]: on(WED, 3005, 1020), [`${WED}|3001`]: on(WED, 3001, 1030) }, dayStatus: {}, slotCounts: {} };
  const unlocked = plain(started);
  for (const e of Object.values(unlocked.entries)) e.locked = false;
  const raw = box.Rc({ status: "published", publishedAt: "2026-12-20T10:00:00.000Z", publishedBy: "BEACH1", ...plain(started), dailyChanges: {}, versions: [] }, plain(live));
  raw.edit = { by: "BEACH1", startedAt: "2026-12-27T10:00:00.000Z", ...(known ? { from: plain(unlocked) } : {}), data: box.Rc(plain(unlocked), plain(copy)) };
  return { box, raw };
}
const lines = (l) => Array.from(l, (c) => `${c.where}: ${c.from} -> ${c.to}`);   // Array.from: the lists come from the page's own box

test("Replace published puts this admin's changes on the live week and leaves what happened there meanwhile", () => {
  // The admin takes the guard off Stand 5 on Wednesday in the copy. Meanwhile a sick call takes today's guard off
  // Stand 5 on the live week, with its Sick entry and the day's Stand changes history.
  const { box, raw } = weekWithCopy({
    copy: { entries: { [`${WED}|3005`]: null }, keepOpen: { [`3005|${WED}`]: true } },
    live: { entries: { [`${MON}|3005`]: null }, dailyChanges: { c1: { id: "c1", kind: "out", whole: true, personnelId: 1010, date: MON } }, dayMoves: { [MON]: { moves: { m1: { id: "m1" } } } } }
  });
  const plan = box.bperPlan(raw);
  assert.deepEqual(lines(plan.mine), ["Wed Dec 30 \u00b7 Stand 5 Slot 1: LG20 -> Open"]);
  assert.deepEqual(lines(plan.stay), ["Mon Dec 28 \u00b7 Stand 5 Slot 1: LG10 -> Open"]);
  assert.deepEqual(lines(plan.kept), []);
  const next = plain(box.bpuWhole(raw, plan.value));
  assert.equal(next.entries[`${MON}|3005`] ?? null, null, "the sick guard stays off the stand");
  assert.equal(next.entries[`${WED}|3005`] ?? null, null, "the admin's Wednesday change is in");
  assert.equal(next.keepOpen[`3005|${WED}`], true);
  assert.deepEqual(next.entries[`${WED}|3001`], on(WED, 3001, 1030), "an untouched slot is exactly as it is on the live week");
  assert.deepEqual(Object.keys(next.dailyChanges), ["c1"]);
  assert.deepEqual(Object.keys(next.dayMoves), [MON], "the day's Stand changes history is kept");
  assert.ok(Object.values(next.entries).every((e) => !e || e.locked === true), "every slot of a published week is locked");
});

test("Replace published: a slot both changed is kept as it is on the live week, and both values are shown", () => {
  const { box, raw } = weekWithCopy({
    copy: { entries: { [`${MON}|3005`]: on(MON, 3005, 1030, { locked: false, by: "BEACH1" }) }, notes: { [WED]: "Mine" } },
    live: { entries: { [`${MON}|3005`]: on(MON, 3005, 1020, { by: "BEACH2" }) }, notes: { [MON]: "Theirs" } }
  });
  const plan = box.bperPlan(raw);
  assert.deepEqual(lines(plan.mine), ['Wed Dec 30 \u00b7 Day note: none -> "Mine"']);
  assert.deepEqual(Array.from(plan.kept, (c) => [c.where, c.to, c.yours]), [["Mon Dec 28 \u00b7 Stand 5 Slot 1", "LG20", "LG30"]]);
  assert.deepEqual(lines(plan.stay), ['Mon Dec 28 \u00b7 Day note: none -> "Theirs"']);
  assert.deepEqual(plain(plan.value.entries[`${MON}|3005`]), on(MON, 3005, 1020, { by: "BEACH2" }));
  assert.deepEqual(plain(plan.value.notes), { [MON]: "Theirs", [WED]: "Mine" });
  // Nothing of the admin's in the copy: Replace would publish the live week again as it is.
  const same = weekWithCopy({ live: { entries: { [`${MON}|3005`]: null } } });
  const p2 = same.box.bperPlan(same.raw);
  assert.deepEqual([p2.mine.length, p2.stay.length, p2.kept.length], [0, 1, 0]);
  assert.equal(p2.value.entries[`${MON}|3005`] ?? null, null);
});

test("Replace published with a copy that does not know what it was started from: only ticked differences are applied", () => {
  // Same story as the first test, but the copy was started before the fix. Today is Monday.
  const made = () => weekWithCopy({
    known: false,
    copy: { entries: { [`${WED}|3005`]: null }, keepOpen: { [`3005|${WED}`]: true }, weekNote: "Mine" },
    live: { entries: { [`${MON}|3005`]: null } }
  });
  const { box, raw } = made();
  const plan = box.bperPlan(raw);
  assert.deepEqual(Array.from(plan.loose, (c) => [c.where, c.from, c.to, c.on]), [
    ["Mon Dec 28 \u00b7 Stand 5 Slot 1", "Open", "LG10", false],      // today: not ticked (this is the sick call)
    ["Wed Dec 30 \u00b7 Stand 5 Slot 1", "LG20", "Open", true],       // after today: ticked
    ["Weekly note", "none", '"Mine"', false]                          // no day: not ticked
  ]);
  assert.equal(plan.value.entries[`${MON}|3005`] ?? null, null, "as ticked for the admin, the sick guard stays off");
  assert.equal(plan.value.entries[`${WED}|3005`] ?? null, null);
  assert.equal(plan.value.keepOpen[`3005|${WED}`], true, "the keep-open mark goes with its slot");
  assert.equal(plan.value.weekNote ?? null, null);
  // The admin ticks the weekly note too and unticks Wednesday.
  const ticked = box.bperPlan(raw, new Map([["weekNote", "none"]]));
  assert.equal(ticked.value.weekNote, "Mine");
  assert.equal(ticked.value.entries[`${WED}|3005`].personnelId, 1020);
  assert.deepEqual(lines(ticked.mine), ['Weekly note: none -> "Mine"']);
  // Ticked, but the live week changed at that place after the window was drawn: it is left as it is and reported.
  const late = made();
  late.raw.entries[`${WED}|3005`] = on(WED, 3005, 1030, { by: "BEACH2" });
  const p3 = late.box.bperPlan(late.raw, new Map([[`entries.${WED}|3005`, "LG20"]]));
  assert.equal(p3.value.entries[`${WED}|3005`].personnelId, 1030);
  assert.deepEqual(Array.from(p3.kept, (c) => c.path), [`entries.${WED}|3005`]);
  assert.deepEqual(lines(p3.mine), []);
});

// --- Auto-Fill ---
// A made-up day: stands 3001, 3002, 3005 and a boat slot 4001. `seen` is the week when the plan was made.
const DAY = "2026-12-29", ask = { stand: (id) => id < 4000, gone: () => null, close: () => true };
const planned = (slotId, personnelId, more = {}) => ({ date: DAY, slotId, personnelId, ...more });
const day = (...list) => ({ entries: Object.fromEntries(list.map((e) => [`${e.date}|${e.slotId}`, e])), keepOpen: {} });
const at2 = (slotId, who, more = {}) => ({ id: slotId * 100 + who, date: DAY, slotId, personnelId: who, locked: false, source: "manual", ...more });
const planOf = (seen, assign, more = {}) => ({ seen, assign, remove: [], close: [], ...more });
const placedOn = (fit) => Array.from(fit.assign, (i) => `${i.slotId}:${i.personnelId}`);
const skippedOn = (fit) => Array.from(fit.skipped, (i) => `${i.slotId}:${i.personnelId} ${i.why}`);

test("Auto-Fill applies the whole plan when nothing changed since it was made", () => {
  const { bpfFit } = pageBox();
  const old = at2(3005, 1010, { source: "autofill" }), seen = day(old);
  const fit = bpfFit(planOf(seen, [planned(3001, 1020), planned(4001, 1020), planned(3005, 1030)], { remove: [old.id], close: [{ assignmentId: 9, date: DAY }] }), plain(seen), ask);
  assert.deepEqual(placedOn(fit), ["3001:1020", "4001:1020", "3005:1030"]);
  assert.deepEqual([fit.skipped.length, fit.close.length, Array.from(fit.remove).join()], [0, 1, `${DAY}|3005`]);
});

test("Auto-Fill skips a slot or a guard that changed since the plan was made", () => {
  const { bpfFit, bpfWhy } = pageBox();
  const seen = day(), assign = [planned(3001, 1020), planned(4001, 1020), planned(3002, 1030), planned(3005, 1010)];
  // Someone put 1010 on Stand 1 Slot 1 by hand: that slot is taken, 1020 loses the stand and so the boat, and 1010 is
  // not placed a second time.
  let fit = bpfFit(planOf(seen, assign), day(at2(3001, 1010)), ask);
  assert.deepEqual(placedOn(fit), ["3002:1030"]);
  assert.deepEqual(skippedOn(fit), ["3001:1020 taken", "3005:1010 elsewhere", "4001:1020 nostand"]);
  assert.deepEqual(Array.from(fit.skipped, bpfWhy), ["LG10 is there now", "LG10 was placed somewhere else that day", "LG20 is not on a stand that day after all"]);
  // Someone placed a guard there and took them off again: the slot is marked "keep open" and stays empty.
  fit = bpfFit(planOf(seen, [planned(3001, 1020)]), { entries: { [`${DAY}|3001`]: null }, keepOpen: { [`3001|${DAY}`]: true } }, ask);
  assert.deepEqual(skippedOn(fit), ["3001:1020 changed"]);
  // The boat was crewed by hand: the stand placement of the planned guard still stands.
  fit = bpfFit(planOf(seen, [planned(3001, 1020), planned(4001, 1020)]), day(at2(4001, 1030)), ask);
  assert.deepEqual([placedOn(fit), skippedOn(fit)], [["3001:1020"], ["4001:1020 taken"]]);
  // A stand that was closed, a guard who is off now.
  fit = bpfFit(planOf(seen, assign), day(), { ...ask, gone: (i) => i.slotId === 3002 ? "closed" : i.personnelId === 1010 ? "off" : null });
  assert.deepEqual([placedOn(fit), skippedOn(fit)], [["3001:1020", "4001:1020"], ["3002:1030 closed", "3005:1010 off"]]);
  // A placement the guard already had when the plan was made does not count as "elsewhere".
  const boat = at2(4001, 1020);
  fit = bpfFit(planOf(day(boat), [planned(3001, 1020)]), day(boat), ask);
  assert.deepEqual(placedOn(fit), ["3001:1020"]);
});

test("Auto-Fill's fresh shuffle only empties slots nobody touched since", () => {
  const { bpfFit } = pageBox();
  const a = at2(3001, 1010, { source: "autofill" }), b2 = at2(3002, 1020, { source: "autofill" }), seen = day(a, b2);
  const plan = planOf(seen, [planned(3001, 1020), planned(3002, 1010)], { remove: [a.id, b2.id] });
  // The other admin locked the guard on 3001 and changed the guard on 3002 (the entry keeps its number).
  const fit = bpfFit(plan, day({ ...a, locked: true }, { ...b2, personnelId: 1030 }), ask);
  assert.deepEqual([placedOn(fit), Array.from(fit.remove)], [[], []]);
  assert.deepEqual(skippedOn(fit), ["3001:1020 taken", "3002:1010 taken"]);
});

// --- against a real hub ---
let hub;
before(async () => { hub = await startHub(); });
after(async () => { await hub?.stop(); });

// Saves through the hub the way the page's store does, and reports a refused save the same way.
const storeFor = (h) => ({
  doc: (key) => ({
    set: async (data, opt) => {
      const r = await h.admin(`/store/${key}`, "PUT", { data, ...(opt?.ifSeq != null ? { ifSeq: opt.ifSeq } : {}) });
      if (r.status === 409 && r.body.stale) throw Object.assign(new Error(r.body.error), { status: 409, stale: true, body: r.body });
      if (r.status !== 200) throw Object.assign(new Error(r.body.error), { status: r.status, body: r.body });
      return r.body;
    },
    update: async (data, opt) => {
      const r = await h.admin(`/store/${key}`, "PATCH", { data, ...(opt?.ifSeq != null ? { ifSeq: opt.ifSeq } : {}) });
      if (r.status === 409 && r.body.stale) throw Object.assign(new Error(r.body.error), { status: 409, stale: true, body: r.body });
      if (r.status !== 200) throw Object.assign(new Error(r.body.error), { status: r.status, body: r.body });
      return r.body;
    }
  })
});
const versionOf = async (id) => (await hub.admin("/store/snapshot")).body.docs.find((d) => d.collection === "weeks" && d.id === id)?.seq ?? 0;
const stored = async (id) => (await hub.admin(`/store/weeks/${id}`)).body.data;
const entry = (id, date, slotId, personnelId, by) => ({ id, date, slotId, personnelId, locked: false, source: "manual", overrideReason: null, overrideBy: null, by });

test("a whole-week save from a copy that is a few seconds old keeps the other admin's slot", async () => {
  const week = "2031-03-01", key = `weeks/${week}`;
  const start = { status: "draft", publishedAt: null, publishedBy: null, entries: { "2031-03-03|3005": entry(1, "2031-03-03", 3005, 1010, "BEACH1") }, dayStatus: {}, slotCounts: {}, lastChange: { by: "BEACH1", at: "2031-02-27T10:00:00.000Z" } };
  assert.equal((await hub.admin(`/store/${key}`, "PUT", { data: start })).status, 200);
  const seq = await versionOf(week);
  // The other admin fills Stand 1 one second ago; this page has not heard yet.
  assert.equal((await hub.admin(`/store/${key}`, "PATCH", { data: { entries: { "2031-03-03|3001": entry(2, "2031-03-03", 3001, 1020, "BEACH2") }, lastChange: { by: "BEACH2", at: "2031-02-27T10:00:05.000Z" } } })).status, 200);
  // This admin takes their own guard off Stand 5 with a whole-week save (what Undo does).
  const box = pageBox({ at: storeFor(hub), bpsSeqOf: () => seq });
  box.P.rawWeeks.set(week, plain(start));
  const out = await box.bpwSave(week, { ...plain(start), entries: {} });
  assert.equal(out.merged, true);
  assert.deepEqual([...out.clashes], []);
  const now = await stored(week);
  assert.deepEqual(Object.keys(now.entries), ["2031-03-03|3001"], "the other admin's guard is still there, this admin's is gone");
  assert.equal(now.entries["2031-03-03|3001"].personnelId, 1020);
});

test("both change the very same slot: the other admin's guard stays and the slot is named", async () => {
  const week = "2031-03-08", key = `weeks/${week}`, k = "2031-03-10|3005";
  const start = { status: "draft", publishedAt: null, publishedBy: null, entries: {}, dayStatus: {}, slotCounts: {} };
  await hub.admin(`/store/${key}`, "PUT", { data: start });
  const seq = await versionOf(week);
  await hub.admin(`/store/${key}`, "PATCH", { data: { entries: { [k]: entry(5, "2031-03-10", 3005, 1020, "BEACH2") }, lastChange: { by: "BEACH2", at: "2031-03-05T10:00:05.000Z" } } });
  const box = pageBox({ at: storeFor(hub), bpsSeqOf: () => seq });
  box.P.rawWeeks.set(week, plain(start));
  const out = await box.bpwSave(week, { ...plain(start), entries: { [k]: { ...entry(6, "2031-03-10", 3005, 1010, "BEACH1"), backup: true, overrideReason: "mine" } }, notes: { "2031-03-10": "Mine" } });
  assert.ok(out.clashes.length > 0);
  assert.ok(out.clashes.every((c) => c.startsWith(`entries.${k}`)), "only the slot is a clash, never the last-change stamp");
  assert.equal(box.bpwTell(out.clashes, "now").text, "Someone else changed Stand 5, Mon Mar 10 at the same moment. Their change was kept; yours to that slot was not applied.");
  const now = await stored(week);
  assert.deepEqual(now.entries[k], entry(5, "2031-03-10", 3005, 1020, "BEACH2"), "their guard was kept, exactly as they saved it");
  assert.equal(now.notes["2031-03-10"], "Mine", "the rest of this admin's change went in");
});

test("an Undo saved in the very moment someone else publishes the week changes nothing on the published week", async () => {
  // This admin took LG10 off Stand 5 and presses Undo. The other admin publishes the week, without LG10, one instant earlier.
  const week = "2031-03-29", key = `weeks/${week}`, k = "2031-03-31|3005";
  const start = { status: "draft", publishedAt: null, publishedBy: null, entries: { "2031-03-31|3001": entry(1, "2031-03-31", 3001, 1020, "BEACH2") }, dayStatus: {}, slotCounts: {} };
  await hub.admin(`/store/${key}`, "PUT", { data: start });
  const seq = await versionOf(week);
  await hub.admin(`/store/${key}`, "PATCH", { data: { status: "published", publishedAt: "2031-03-20T10:00:00.000Z", publishedBy: "BEACH2", entries: { "2031-03-31|3001": { locked: true } } } });
  const before = await stored(week), box = pageBox({ at: storeFor(hub), bpsSeqOf: () => seq, xe: class extends Error {} });
  await assert.rejects(box.bpwSave(week, { ...plain(start), entries: { ...plain(start.entries), [k]: entry(2, "2031-03-31", 3005, 1010, "BEACH1") } }, plain(start), seq), /That week was published since\. Unpublish it first to undo changes\./);
  assert.deepEqual(await stored(week), before);
});

test("a save from the latest copy goes straight through and carries this admin's stamp", async () => {
  const week = "2031-03-15", key = `weeks/${week}`;
  const start = { status: "draft", publishedAt: null, publishedBy: null, entries: {}, dayStatus: {}, slotCounts: {}, lastChange: { by: "BEACH2", at: "2031-03-12T10:00:00.000Z" } };
  await hub.admin(`/store/${key}`, "PUT", { data: start });
  const seq = await versionOf(week);
  const box = pageBox({ at: storeFor(hub), bpsSeqOf: () => seq });
  box.P.rawWeeks.set(week, plain(start));
  const out = await box.bpwSave(week, { ...plain(start), weekNote: "Hello" });
  assert.equal(out.merged, false);
  const now = await stored(week);
  assert.equal(now.weekNote, "Hello");
  assert.deepEqual(now.lastChange, { by: "BEACH1", at: "2026-12-28T15:00:00.000Z" });
});

test("a brand-new week is only created when nobody else has made it meanwhile", async () => {
  const key = "weeks/2031-03-22", fresh = { status: "draft", publishedAt: null, publishedBy: null, entries: {}, dayStatus: {}, slotCounts: {} };
  // Two pages that have never seen this week both try to create it (the page's first save of a new week sends version 0).
  const first = await hub.admin(`/store/${key}`, "PUT", { data: { ...fresh, entries: { "2031-03-24|3005": entry(7, "2031-03-24", 3005, 1010, "BEACH2") } }, ifSeq: 0 });
  assert.equal(first.status, 200);
  const second = await hub.admin(`/store/${key}`, "PUT", { data: { ...fresh, entries: { "2031-03-24|3001": entry(8, "2031-03-24", 3001, 1020, ADMIN.identifier) } }, ifSeq: 0 });
  assert.equal(second.status, 409);
  assert.equal(second.body.stale, true);
  assert.deepEqual(Object.keys((await stored("2031-03-22")).entries), ["2031-03-24|3005"], "the first admin's week was not replaced");
});

// --- Publish, Unpublish and Edit mode copies, against a real hub ---
// One admin's page: its copy of the week, the "what is new" check every page makes before such a change, and what it
// was told. `who` is the admin. The page's copy is the week as it was when `look()` was last called.
async function adminPage(week, who) {
  const told = [], log = [], docs = async () => (await hub.admin("/store/snapshot")).body.docs.filter((d) => d.collection === "weeks" && d.id === week);
  const page = { told, log, box: null, seq: 0, look: async () => { for (const d of await docs()) { page.box.P.rawWeeks.set(week, plain(d.data)); page.seq = d.seq; } } };
  page.box = pageBox({
    at: storeFor(hub), bpsSeqOf: () => page.seq, xe: class extends Error {}, Q: () => who, Lv: () => ({ by: who, at: new Date().toISOString() }),
    Ov: null, D1: () => 0, A1: async (id) => id, ne: (by, what, detail) => log.push(`${what} | ${detail}`),
    Aa: { get seq() { return 0; }, apply: () => {} }, Tr: async () => { await page.look(); return { docs: [] }; }, bpeHad: new Map()
  });
  page.box.bpwNotice = (m) => { if (m) told.push(plain(m)); };        // instead of opening a window
  page.box.P.admins = new Map([["1", { identifier: "BEACH1", displayName: "Lt. One" }], ["2", { identifier: "BEACH2", displayName: "Lt. Two" }]]);
  await page.look();
  return page;
}
const publishedWeek = (d1, d2) => ({ status: "published", publishedAt: "2031-04-01T10:00:00.000Z", publishedBy: "BEACH1", entries: { [`${d1}|3005`]: { ...entry(1, d1, 3005, 1010, "BEACH1"), locked: true }, [`${d2}|3001`]: { ...entry(2, d2, 3001, 1020, "BEACH1"), locked: true } }, dayStatus: {}, slotCounts: {} });
const words = async (f) => { try { await f(); return "no error"; } catch (e) { return e.message; } };

test("Publish and Unpublish work on the week as it is on the hub, not as the page last saw it", async () => {
  const week = "2031-04-05", key = `weeks/${week}`, mon = "2031-04-07";
  await hub.admin(`/store/${key}`, "PUT", { data: { status: "draft", publishedAt: null, publishedBy: null, entries: { [`${mon}|3005`]: entry(1, mon, 3005, 1010, "BEACH1") }, dayStatus: {}, slotCounts: {} } });
  const a = await adminPage(week, "BEACH1");
  // A moment later the other admin takes that guard off and fills another slot. This page has not heard.
  await hub.admin(`/store/${key}`, "PATCH", { data: { entries: { [`${mon}|3005`]: null, [`${mon}|3001`]: entry(2, mon, 3001, 1020, "BEACH2") } } });
  await a.box.ig(week);
  let now = await stored(week);
  assert.equal(now.status, "published");
  assert.equal(now.entries[`${mon}|3005`], null, "the guard they took off is not put back");
  assert.equal(now.entries[`${mon}|3001`].locked, true, "the slot they filled is locked with the rest");
  assert.equal(a.told.length, 1);
  assert.deepEqual(a.told[0].list, ["Mon Apr 7 \u00b7 Stand 1 Slot 1: Open \u2192 LG20", "Mon Apr 7 \u00b7 Stand 5 Slot 1: LG10 \u2192 Open"]);
  // The same for Unpublish: a sick call logged a moment earlier stays.
  await a.look();
  await hub.admin(`/store/${key}`, "PATCH", { data: { entries: { [`${mon}|3001`]: null }, dailyChanges: { c1: { id: "c1", kind: "out", whole: true, personnelId: 1020, date: mon } } } });
  await a.box.sg(week, "BEACH1", "0000", "rework it");
  now = await stored(week);
  assert.equal(now.status, "draft");
  assert.equal(now.publishedAt, null);
  assert.equal(now.entries[`${mon}|3001`], null, "the sick guard is not put back on the stand");
  assert.deepEqual(Object.keys(now.dailyChanges), ["c1"]);
  assert.equal(now.unpublished.reason, "rework it");
  assert.equal(await words(() => a.box.sg(week, "BEACH1", "0000", "again")), "This week is not published any more. Nothing was changed.");
});

test("a week an earlier version left stuck with an Edit mode mark is a normal draft again", async () => {
  // Edit mode, Discard, Unpublish and then Undo used to store the page's own `_edit` mark, and the old copy, with the draft week.
  const week = "2031-05-24", d = "2031-05-26", start = publishedWeek(d, d), copy = { by: "BEACH1", startedAt: "2031-04-02T10:00:00.000Z", data: { entries: {} } };
  await hub.admin(`/store/weeks/${week}`, "PUT", { data: { ...start, status: "draft", publishedAt: null, publishedBy: null, edit: copy, _edit: copy } });
  const page = await adminPage(week, "BEACH1"), seen = page.box.bpeTidy(page.box.P.rawWeeks.get(week));
  assert.ok(!("_edit" in seen), "the mark is not read, so changes are saved to the week itself");
  assert.equal(Object.keys(seen.entries).length, 2);
  assert.equal(page.box.bpeTidy(undefined), undefined);
  await page.box.ig(week);
  const now = await stored(week);
  assert.equal(now.status, "published");
  assert.equal(now.edit, null, "the old copy does not come back to life when the week is published");
});

test("another admin's Edit mode copy is never thrown away without asking", async () => {
  const week = "2031-04-12", key = `weeks/${week}`;
  await hub.admin(`/store/${key}`, "PUT", { data: publishedWeek("2031-04-14", "2031-04-15") });
  const a = await adminPage(week, "BEACH1"), b = await adminPage(week, "BEACH2");
  await a.box.bpeStart(week);
  let now = await stored(week);
  assert.equal(now.edit.by, "BEACH1");
  assert.deepEqual(now.edit.from, now.edit.data, "the copy remembers the schedule it was started from");
  assert.ok(Object.values(now.edit.data.entries).every((e) => e.locked === false) && Object.values(now.entries).every((e) => e.locked === true));
  const theirs = plain(now.edit);
  // The other admin's page has not heard of the copy. Unpublish and Edit mode both stop and name whose copy it is.
  assert.match(await words(() => b.box.sg(week, "BEACH2", "0000", "rework it")), /^Lt\. One \(BEACH1\) started a working copy of this week \(.+\)\. Nothing was changed\. Tick the box above/);
  assert.match(await words(() => b.box.bpeStart(week)), /^Lt\. One \(BEACH1\) started a working copy of this week \(.+\)\. Yours was not started\./);
  // Now the page knows about it, and the box in the window is not ticked.
  assert.equal(await words(() => b.box.sg(week, "BEACH2", "0000", "rework it")), "Tick the box about the working copy first.");
  // Agreeing to one copy does not cover another one that was started since.
  assert.match(await words(() => b.box.bpeStart(week, { by: "BEACH1", startedAt: "2031-01-01T00:00:00.000Z" })), /Yours was not started/);
  // Nobody can discard a copy that is not theirs.
  assert.match(await words(() => b.box.bpeDiscard(week)), /^Your working copy is gone\. Lt\. One \(BEACH1\) started their own copy/);
  assert.deepEqual(plain((await stored(week)).edit), theirs, "after all of that the copy is untouched");
  // Asked and agreed: the other admin's copy takes its place, and the first admin can no longer discard it by mistake.
  await b.box.bpeStart(week, theirs);
  now = await stored(week);
  assert.equal(now.edit.by, "BEACH2");
  assert.match(await words(() => a.box.bpeDiscard(week)), /^Your working copy is gone\. Lt\. Two \(BEACH2\)/);
  assert.equal((await stored(week)).edit.by, "BEACH2");
  // Unpublish with the box ticked for that very copy.
  await a.look();
  await a.box.sg(week, "BEACH1", "0000", "rework it", { by: now.edit.by, startedAt: now.edit.startedAt });
  now = await stored(week);
  assert.equal(now.status, "draft");
  assert.equal(now.edit, null);
  assert.ok(Object.values(now.entries).every((e) => e.locked === false));
  assert.match(a.log.at(-1), /threw away BEACH2's working copy$/);
});

test("a change made in Edit mode only ever goes into this admin's own copy", async () => {
  const week = "2031-04-19", key = `weeks/${week}`, mon = "2031-04-21", k = `${mon}|3001`;
  await hub.admin(`/store/${key}`, "PUT", { data: publishedWeek(mon, "2031-04-22") });
  const a = await adminPage(week, "BEACH1"), b = await adminPage(week, "BEACH2");
  await a.box.bpeStart(week);
  await a.look();
  // The usual case, with a sick call on the live week in between: the change is in the copy, the live week is untouched.
  await hub.admin(`/store/${key}`, "PATCH", { data: { dailyChanges: { c1: { id: "c1", kind: "out", whole: true, personnelId: 1010, date: mon } } } });
  await a.box.bpeWrite(week, { entries: { [k]: entry(9, mon, 3001, 1030, "BEACH1") } }, false);
  let now = await stored(week);
  assert.equal(now.edit.data.entries[k].personnelId, 1030);
  assert.equal(now.entries[k] ?? null, null);
  assert.deepEqual(Object.keys(now.dailyChanges), ["c1"]);
  // The other admin agrees to throw this copy away and starts their own. This page has not heard yet and places a guard.
  await b.look();
  await b.box.bpeStart(week, now.edit);
  const theirs = plain((await stored(week)).edit);
  assert.equal(theirs.by, "BEACH2");
  const said = await words(() => a.box.bpeWrite(week, { entries: { [`${mon}|3002`]: entry(10, mon, 3002, 1020, "BEACH1") } }, false));
  now = await stored(week);
  assert.deepEqual(plain(now.edit), theirs, "the other admin's copy is exactly as they left it");
  assert.match(said, /^Your working copy is gone\./);
});
