// The page lays one admin's change on top of another's with bpsMerge3 / bpsSaveMerged (index.html, main script,
// between the bps-merge markers). These tests run that exact code, first on its own and then against a real hub.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { startHub } from "./helpers.mjs";

const page = readFileSync(fileURLToPath(new URL("../index.html", import.meta.url)), "utf8");
const src = page.slice(page.indexOf("/*bps-merge-start*/"), page.indexOf("/*bps-merge-end*/"));
assert.ok(src.length > 500, "the merge code is in the page");

// `store` stands in for the page's data store; `seqOf` for the version the page last saw.
function load(store = null, seqOf = () => 0) {
  const box = { window: {}, at: store, bpsSeqOf: seqOf };
  vm.runInNewContext(src, box);
  return box.window;
}
const { bpsMerge3, bpsEq } = load();
const plain = (v) => JSON.parse(JSON.stringify(v));
const merge = (b, m, t) => { const r = bpsMerge3(b, m, t); return { value: plain(r.value), clashes: [...r.clashes] }; };
const slot = (who) => ({ personnelId: who, locked: true });

test("deep equal treats a missing key and an undefined key as the same", () => {
  assert.equal(bpsEq({ a: 1, b: undefined }, { a: 1 }), true);
  assert.equal(bpsEq({ a: [1, { x: 2 }] }, { a: [1, { x: 2 }] }), true);
  assert.equal(bpsEq({ a: [1, 2] }, { a: [2, 1] }), false);
  assert.equal(bpsEq(null, {}), false);
  assert.equal(bpsEq([], {}), false);
});

test("two admins fill different slots of the same week: both stay", () => {
  const base = { status: "draft", entries: { "d1|s1": slot(10) } };
  const mine = { status: "draft", entries: { "d1|s1": slot(10), "d1|s2": slot(20) } };
  const theirs = { status: "draft", entries: { "d1|s1": slot(10), "d2|s1": slot(30), "d2|s2": slot(40) } };
  const r = merge(base, mine, theirs);
  assert.deepEqual(Object.keys(r.value.entries).sort(), ["d1|s1", "d1|s2", "d2|s1", "d2|s2"]);
  assert.deepEqual(r.clashes, []);
});

test("both change the very same slot: theirs is kept and the slot is named", () => {
  const base = { entries: { "d1|s1": slot(10) } };
  const r = merge(base, { entries: { "d1|s1": slot(20) } }, { entries: { "d1|s1": slot(30) } });
  assert.equal(r.value.entries["d1|s1"].personnelId, 30);
  assert.deepEqual(r.clashes, ["entries.d1|s1.personnelId"]);
});

test("removals: mine goes through unless they changed that same thing", () => {
  const base = { entries: { a: slot(1), b: slot(2), c: slot(3) } };
  const mine = { entries: { b: slot(2), c: slot(3) } };                       // I cleared slot a
  const r1 = merge(base, mine, { entries: { a: slot(1), b: slot(2), c: slot(9) } }); // they changed c
  assert.deepEqual(Object.keys(r1.value.entries), ["b", "c"]);
  assert.equal(r1.value.entries.c.personnelId, 9);
  assert.deepEqual(r1.clashes, []);
  const r2 = merge(base, mine, { entries: { a: slot(7), b: slot(2), c: slot(3) } }); // they changed a, which I removed
  assert.equal(r2.value.entries.a.personnelId, 7);
  assert.deepEqual(r2.clashes, ["entries.a"]);
  const r3 = merge(base, mine, { entries: { b: slot(2), c: slot(3) } });             // both removed a
  assert.deepEqual(Object.keys(r3.value.entries), ["b", "c"]);
});

test("the same new key from both sides: equal is fine, different is a clash", () => {
  assert.deepEqual(merge({}, { note: "x" }, { note: "x" }), { value: { note: "x" }, clashes: [] });
  assert.deepEqual(merge({}, { note: "x" }, { note: "y" }), { value: { note: "y" }, clashes: ["note"] });
  const r = merge({}, { day: { a: 1 } }, { day: { b: 2 } });
  assert.deepEqual(r, { value: { day: { b: 2, a: 1 } }, clashes: [] });
});

test("taking back one change (undo) leaves the other admin's work alone", () => {
  const before = { entries: {} };
  const after = { entries: { mine: slot(17) } };                                        // my change
  const live = { entries: { mine: slot(17), b1: slot(18), b2: slot(21), b3: slot(24) } }; // then three by someone else
  const undone = merge(after, before, live);
  assert.deepEqual(Object.keys(undone.value.entries).sort(), ["b1", "b2", "b3"]);
  const redone = merge(before, after, undone.value);
  assert.deepEqual(Object.keys(redone.value.entries).sort(), ["b1", "b2", "b3", "mine"]);
  // If the other admin has since put someone else in my slot, undo leaves that slot as they made it.
  const live2 = { entries: { mine: slot(99) } };
  const r = merge(after, before, live2);
  assert.equal(r.value.entries.mine.personnelId, 99);
  assert.deepEqual(r.clashes, ["entries.mine"]);
});

test("lists of things with ids are merged thing by thing", () => {
  const item = (id, qty, more = {}) => ({ id, name: `Item ${id}`, qty, ...more });
  const base = { cats: [{ id: "c1", name: "Trauma", items: [item("a", 1), item("b", 2), item("c", 3)] }, { id: "c2", name: "Airway", items: [item("x", 5)] }] };
  const mine = plain(base); mine.cats[0].items[0].qty = 12;                         // I count item a
  const theirs = plain(base); theirs.cats[1].items[0].qty = 7; theirs.cats[0].items[1].name = "Renamed b"; // they count x and rename b
  const r = merge(base, mine, theirs);
  assert.equal(r.value.cats[0].items[0].qty, 12);
  assert.equal(r.value.cats[0].items[1].name, "Renamed b");
  assert.equal(r.value.cats[1].items[0].qty, 7);
  assert.deepEqual(r.clashes, []);
  // Same item, same number, from both: theirs stays and the path says which item.
  const t2 = plain(base); t2.cats[0].items[0].qty = 4;
  const r2 = merge(base, mine, t2);
  assert.equal(r2.value.cats[0].items[0].qty, 4);
  assert.deepEqual(r2.clashes, ["cats.#c1.items.#a.qty"]);
  // I add an item while they remove another; I remove one while they add one.
  const m3 = plain(base); m3.cats[0].items.push(item("new1", 1)); m3.cats[0].items.splice(1, 1);        // + new1, - b
  const t3 = plain(base); t3.cats[0].items.splice(2, 1); t3.cats[0].items.push(item("new2", 2));          // - c, + new2
  const r3 = merge(base, m3, t3);
  assert.deepEqual(r3.value.cats[0].items.map((i) => i.id), ["a", "new1", "new2"]);
  assert.deepEqual(r3.clashes, []);
});

test("list order: my new order is kept when they did not reorder, theirs when they did", () => {
  const L = (...ids) => ids.map((id) => ({ id, v: 0 }));
  const base = { list: L(1, 2, 3) };
  const r1 = merge(base, { list: L(3, 1, 2) }, { list: [{ id: 1, v: 5 }, { id: 2, v: 0 }, { id: 3, v: 0 }, { id: 4, v: 0 }] });
  assert.deepEqual(r1.value.list.map((x) => x.id), [3, 1, 2, 4]);
  assert.equal(r1.value.list.find((x) => x.id === 1).v, 5);
  const r2 = merge(base, { list: [...L(1, 2, 3), { id: 9, v: 0 }] }, { list: L(2, 3, 1) });
  assert.deepEqual(r2.value.list.map((x) => x.id), [2, 3, 1, 9]);
});

test("plain lists and single values are whole: only one side may change them", () => {
  const base = { certs: ["BASIC"], at: [27.5, -82.7], n: 1 };
  assert.deepEqual(merge(base, { ...base, certs: ["BASIC", "EMR"] }, { ...base, n: 2 }).value, { certs: ["BASIC", "EMR"], at: [27.5, -82.7], n: 2 });
  const r = merge(base, { ...base, certs: ["BASIC", "EMR"] }, { ...base, certs: ["BASIC", "EMT"] });
  assert.deepEqual(r.value.certs, ["BASIC", "EMT"]);
  assert.deepEqual(r.clashes, ["certs"]);
  // Lists whose items have no id, or repeat an id, are treated as whole values too.
  const r2 = merge({ l: [{ id: 1 }, { id: 1 }] }, { l: [{ id: 1 }] }, { l: [{ id: 2 }] });
  assert.deepEqual(r2, { value: { l: [{ id: 2 }] }, clashes: ["l"] });
});

test("nothing changed on one side gives the other side back untouched", () => {
  const base = { a: { b: [1, 2, { c: 3 }] } }, other = { a: { b: [9] }, z: true };
  assert.deepEqual(merge(base, plain(base), other).value, other);
  assert.deepEqual(merge(base, other, plain(base)).value, other);
});

// --- against a real hub: the save loop ---
let hub;
before(async () => { hub = await startHub(); });
after(async () => { await hub?.stop(); });

// A stand-in for the page's store: saves through the hub the way the page does, and reports a refused save the same way.
const storeFor = (h) => ({
  doc: (key) => ({
    set: async (data, opt) => {
      const r = await h.admin(`/store/${key}`, "PUT", { data, ...(opt?.ifSeq != null ? { ifSeq: opt.ifSeq } : {}) });
      if (r.status === 409 && r.body.stale) throw Object.assign(new Error(r.body.error), { status: 409, stale: true, body: r.body });
      if (r.status !== 200) throw Object.assign(new Error(r.body.error), { status: r.status, body: r.body });
      return r.body;
    }
  })
});
const versionOf = async (collection, id) => (await hub.admin("/store/snapshot")).body.docs.find((d) => d.collection === collection && d.id === id)?.seq ?? 0;

test("a save made from an old copy is laid on top of the newer record", async () => {
  const key = `weeks/${hub.week}`;
  const mineSeq = await versionOf("weeks", hub.week);
  const beforeDoc = (await hub.admin(`/store/${key}`)).body.data;
  // Meanwhile another admin fills a slot on a later day.
  const theirs = plain(beforeDoc); theirs.entries["2099-01-01|3001"] = { id: 9001, date: "2099-01-01", slotId: 3001, personnelId: 1030 };
  assert.equal((await hub.admin(`/store/${key}`, "PUT", { data: theirs })).status, 200);
  // This admin, still looking at the old copy, fills a different slot.
  const next = plain(beforeDoc); next.entries["2099-01-02|3005"] = { id: 9002, date: "2099-01-02", slotId: 3005, personnelId: 1010 };
  const { bpsSaveMerged } = load(storeFor(hub), () => mineSeq);
  const out = await bpsSaveMerged(key, beforeDoc, next);
  assert.equal(out.merged, true);
  assert.deepEqual([...out.clashes], []);
  const stored = (await hub.admin(`/store/${key}`)).body.data;
  assert.ok(stored.entries["2099-01-01|3001"], "the other admin's slot is still filled");
  assert.ok(stored.entries["2099-01-02|3005"], "this admin's slot is filled too");
  assert.equal(Object.keys(stored.entries).length, Object.keys(beforeDoc.entries).length + 2);
});

test("a save from the latest copy goes straight through, and a removed record is reported", async () => {
  const seq = await versionOf("config", "settings");
  const cur = (await hub.admin("/store/config/settings")).body.data;
  const { bpsSaveMerged } = load(storeFor(hub), () => seq);
  const out = await bpsSaveMerged("config/settings", cur, { ...cur, patrolName: "Merged Save" });
  assert.equal(out.merged, false);
  assert.equal((await hub.admin("/store/config/settings")).body.data.patrolName, "Merged Save");
  // Someone removes a record while this admin edits an old copy of it.
  await hub.admin("/store/presets/7100", "PUT", { data: { id: 7100, name: "Short lived" } });
  const pSeq = await versionOf("presets", "7100");
  await hub.admin("/store/presets/7100", "DELETE");
  const again = load(storeFor(hub), () => pSeq);
  await assert.rejects(() => again.bpsSaveMerged("presets/7100", { id: 7100, name: "Short lived" }, { id: 7100, name: "Edited" }), (e) => e.removed === true && /removed/.test(e.message));
  assert.equal((await hub.admin("/store/presets/7100")).body.exists, false);
});
