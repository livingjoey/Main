// Inventory saves (index.html, main script, between the bps-inv markers). All of Medical Supplies is one record and
// all of Uniform/Gear is another, so two things used to go wrong: the page's own refresh threw away a + or - press that
// was not saved yet, and one admin's save wiped out what another admin (or a gear issue) had just saved.
// These tests run that exact page code against a real hub. Each "page" below is one admin's open browser page.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { startHub } from "./helpers.mjs";

const html = readFileSync(fileURLToPath(new URL("../index.html", import.meta.url)), "utf8");
const cut = (a, b) => html.slice(html.indexOf(a), html.indexOf(b));
const mergeSrc = cut("/*bps-merge-start*/", "/*bps-merge-end*/");
const invSrc = cut("/*bps-inv-start*/", "/*bps-inv-end*/");
assert.ok(mergeSrc.length > 500 && invSrc.length > 500, "the merge code and the inventory save code are in the page");
// Fleet saves go through the same code. Its change log helpers and its save are between two more markers; flClean and
// flAssets are single lines further up the page.
const line = (re) => { const m = re.exec(html); assert.ok(m, `the page has ${re}`); return m[0]; };
const fleetSrc = [line(/^function flClean\(x\)\{.*$/m), line(/^function flAssets\(\)\{.*$/m), cut("/*bps-fleet-start*/", "/*bps-fleet-end*/")].join("\n");
assert.ok(fleetSrc.length > 3000, "the Fleet save code is in the page");

const plain = (v) => JSON.parse(JSON.stringify(v));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let hub;
before(async () => { hub = await startHub(); });
after(async () => { await hub?.stop(); });

const stored = async (key) => (await hub.admin(`/store/config/${key}`)).body.data;
const version = async (key) => (await hub.admin("/store/snapshot")).body.docs.find((d) => d.collection === "config" && d.id === key)?.seq ?? 0;
// Another admin saving the whole record the way a page does, without going through a page here.
const put = async (key, data) => assert.equal((await hub.admin(`/store/config/${key}`, "PUT", { data })).status, 200);

// One admin's open page: the page's own inventory code, with stand-ins for the few page pieces it calls.
function openPage(who) {
  const seqs = new Map(), toasts = [], audits = [], dialogs = [], net = { down: false, loseAnswers: 0, sent: 0 };
  const show = (v) => Array.isArray(v) ? v.map(show).join("") : v && typeof v === "object" && "value" in v ? v.value : String(v ?? "");
  const box = {
    window: {}, console, setTimeout, clearTimeout,
    P: { invMed: null, invUni: null, fleet: null, fleetLog: [] },
    // Fleet: the few page pieces its save code calls.
    FL_STIDS: ["ok", "due", "out", "shop", "pickup"], FL_TIDS: ["truck", "atv", "boat", "ski", "trailer"],
    flDefaults: () => [{ id: "atv-1", unit: "ATV-1", type: "atv" }, { id: "t-1", unit: "T-1", type: "truck" }],
    flStName: (v) => ({ ok: "In Service", due: "Maintenance Due", out: "Out of Service", shop: "In the Shop", pickup: "Ready for Pickup" })[v] ?? v,
    flTypeName: (v) => v, flDate: (v) => v, ll: () => hub.today, Qe: { displayName: `Lt. ${who}` }, Yn: () => {},
    ne: (admin, action, detail) => audits.push({ admin, action, detail }),
    y: (strings, ...vals) => ({ value: strings.reduce((out, t, i) => out + t + (i < vals.length ? show(vals[i]) : ""), "") }),
    D: (sel) => (sel === "#modal" ? { hidden: true } : null),
    Ke: (html) => dialogs.push(html.value.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()),
    Yr: plain,
    Q: () => who,
    X: (text, kind = "ok") => toasts.push({ text, kind }),
    Hi: () => {},
    bpsSeqOf: (path) => seqs.get(path) ?? 0,
    // The page tries a failed save once more after a moment, then reports it. Hub answers keep their own words.
    Mt: async (fn) => {
      try { return await fn(); } catch {
        await sleep(30);
        try { return await fn(); } catch (e) { throw e.status ? e : new Error("Could not save. Check your connection and try again."); }
      }
    },
    pn: async (fn, msg) => { try { await fn(); msg && box.X(msg); } catch (e) { box.X(e.message || "Could not save.", "error"); } },
  };
  // What the page's store does when a record arrives: remember its version and hand it to the screen.
  const seen = (path, seq, rec) => { seqs.set(path, seq); const key = path.split("/")[1]; if (box.INV[key]) box.P[box.INV[key].p] = box.invSeen(key, rec); };
  const send = async (path, method, data) => {
    if (net.down) throw new TypeError("fetch failed");
    const r = await hub.admin(`/store/${path}`, method, data && { data });
    if (r.status !== 200) throw Object.assign(new Error(r.body.error), { status: r.status, body: r.body });
    return r.body;
  };
  box.at = {
    doc: (path) => ({
      get: () => send(path, "GET"),
      update: (patch) => send(path, "PATCH", plain(patch)),
      set: async (data, opt) => {
        const sent = plain(data);
        if (net.down) throw new TypeError("fetch failed");
        net.sent++;
        const r = await hub.admin(`/store/${path}`, "PUT", { data: sent, ...(opt?.ifSeq != null ? { ifSeq: opt.ifSeq === true ? box.bpsSeqOf(path) : opt.ifSeq } : {}) });
        if (net.loseAnswers > 0) { net.loseAnswers--; throw new TypeError("fetch failed"); } // the save arrived, its answer did not
        if (r.status === 409 && r.body.stale) { seen(path, r.body.seq, r.body.data); throw Object.assign(new Error(r.body.error), { status: 409, stale: true, body: r.body }); }
        if (r.status !== 200) throw Object.assign(new Error(r.body.error), { status: r.status, body: r.body });
        seen(path, r.body.seq, sent);
        return r.body;
      },
    }),
  };
  vm.runInNewContext([mergeSrc, invSrc, fleetSrc].join("\n"), box);
  const cap = (key) => box.INV[key].p;
  return {
    box, toasts, net, audits, dialogs,
    // The page's 4-second refresh.
    async refresh() {
      const docs = (await hub.admin("/store/snapshot")).body.docs;
      for (const key of ["invmed", "invuni", "fleet"]) {
        const d = docs.find((x) => x.collection === "config" && x.id === key);
        if (d && d.seq > (seqs.get(`config/${key}`) ?? 0)) seen(`config/${key}`, d.seq, d.data);
      }
    },
    screen: (key) => plain(box.P[cap(key)]),
    // A + or - press on one item, the way the page records it: an amount, not a number.
    press(key, find, d = 1) {
      box.invAdd(key, { step: (r) => { const n = plain(r ?? null), x = n && find(n); return x ? ((x.qty = Math.max(0, (x.qty ?? 0) + d)), n) : r; } });
    },
    // Any other edit: `change` alters a copy of the record on screen, and the whole record is saved at once.
    edit(key, change, msg = "Saved.") {
      const next = plain(box.P[cap(key)]);
      change(next);
      box.invPut(key, next, msg);
    },
    // Wait until everything waiting has been saved (or has failed).
    flush: (key) => box.invRun(key),
    waiting: (key) => box.INV[key].pend.length,
    errors: () => toasts.filter((t) => t.kind === "error").map((t) => t.text),
  };
}

const medRecord = () => ({
  cats: {
    trauma: [{ id: "t1", name: "Trauma Dressing", qty: 10 }, { id: "t2", name: "Sam Splints", qty: 4 }],
    aed: [{ id: "a1", name: "AED Pads", qty: 6 }],
    airway: [{ id: "w1", name: "Pocket Mask", qty: 8 }],
    diag: [{ id: "d1", name: "Pulse Oximeter", qty: 2 }],
    meds: [{ id: "m1", name: "Aspirin", qty: 20 }],
    medadm: [{ id: "n1", name: "Syringes", qty: 15 }],
    misc: [],
  },
  assigned: { airway: [], trauma: [], bags: [{ id: "b1", name: "Gear Bag 1", desc: "", log: [] }] },
  medkits: [{ id: "k1", name: "Med Kit 1", loc: "Tower", seal: "100", items: [{ id: "i1", name: "Aspirin", qty: 2, exp: "", spot: "" }], log: [] }],
  tkits: {}, akits: {},
});
const item = (cat, id) => (r) => r.cats[cat].find((x) => x.id === id);
const qty = async (cat, id) => (await stored("invmed")).cats[cat].find((x) => x.id === id).qty;

test("a press that is not saved yet stays on screen through a refresh, and is saved 0.7 seconds later", async () => {
  await put("invmed", medRecord());
  const A = openPage("ADMIN-A");
  await A.refresh();
  A.press("invmed", item("trauma", "t1"));
  assert.equal(item("trauma", "t1")(A.screen("invmed")).qty, 11, "the press shows at once");
  // Someone else saves another count, and this page's refresh brings the hub's record (which has no press in it yet).
  const other = medRecord(); other.cats.meds[0].qty = 25;
  await put("invmed", other);
  await A.refresh();
  assert.equal(item("trauma", "t1")(A.screen("invmed")).qty, 11, "the press is still on screen after the refresh");
  assert.equal(item("meds", "m1")(A.screen("invmed")).qty, 25, "and so is the other admin's count");
  assert.equal(await qty("trauma", "t1"), 10, "nothing is saved before the 0.7 seconds are up");
  await sleep(1100);
  assert.equal(await qty("trauma", "t1"), 11, "the press is saved on its own");
  assert.equal(await qty("meds", "m1"), 25, "without undoing the other admin's count");
  assert.equal(A.waiting("invmed"), 0);
  assert.deepEqual(A.errors(), []);
});

test("every press counts: thirty presses with refreshes and saves in between", async () => {
  await put("invmed", medRecord());
  const A = openPage("ADMIN-A");
  await A.refresh();
  const saves = [];
  for (let i = 0; i < 30; i++) {
    A.press("invmed", item("trauma", "t1"));
    if (i % 4 === 1) saves.push(A.flush("invmed")); // a save starts while more presses are coming
    if (i % 3 === 0) await A.refresh();
    if (i % 5 === 2) await sleep(15);
    assert.equal(item("trauma", "t1")(A.screen("invmed")).qty, 11 + i, `the screen shows press ${i + 1}`);
  }
  await Promise.all(saves);
  await A.flush("invmed");
  assert.equal(await qty("trauma", "t1"), 40);
  assert.equal(item("trauma", "t1")(A.screen("invmed")).qty, 40);
  assert.equal(A.waiting("invmed"), 0);
  // A press down never goes below zero, whatever the number was.
  for (let i = 0; i < 50; i++) A.press("invmed", item("trauma", "t2"), -1);
  await A.flush("invmed");
  assert.equal(await qty("trauma", "t2"), 0);
  assert.deepEqual(A.errors(), []);
});

test("two admins count different items at the same moment: both numbers stay", async () => {
  await put("invmed", medRecord());
  const A = openPage("ADMIN-A"), B = openPage("ADMIN-B");
  await A.refresh(); await B.refresh();
  A.edit("invmed", (r) => { item("trauma", "t1")(r).qty = 31; }, "Saved A.");
  B.edit("invmed", (r) => { item("airway", "w1")(r).qty = 3; }, "Saved B."); // B's page has not seen A's save
  await Promise.all([A.flush("invmed"), B.flush("invmed")]);
  const d = await stored("invmed");
  assert.equal(item("trauma", "t1")(d).qty, 31);
  assert.equal(item("airway", "w1")(d).qty, 3);
  assert.deepEqual([...A.errors(), ...B.errors()], []);
  assert.deepEqual(A.toasts.map((t) => t.text), ["Saved A."]);
  assert.deepEqual(B.toasts.map((t) => t.text), ["Saved B."]);
  // The same for other parts of the record: a count, a kit's contents and a bag check, from three old copies.
  const C = openPage("ADMIN-C");
  await A.refresh(); await B.refresh(); await C.refresh();
  A.edit("invmed", (r) => { item("meds", "m1")(r).qty = 18; });
  B.edit("invmed", (r) => { r.medkits[0].items[0].qty = 1; r.medkits[0].log.push({ id: "l1", at: "2026-12-28T10:00:00.000Z", by: "ADMIN-B", t: "c", text: "Checked" }); });
  C.edit("invmed", (r) => { r.assigned.bags[0].log.push({ id: "l2", at: "2026-12-28T10:00:01.000Z", by: "ADMIN-C", t: "a", res: "ok", text: "" }); r.assigned.bags.push({ id: "b2", name: "Gear Bag 2", desc: "", log: [] }); });
  await Promise.all([A.flush("invmed"), B.flush("invmed"), C.flush("invmed")]);
  const e = await stored("invmed");
  assert.equal(item("meds", "m1")(e).qty, 18);
  assert.equal(e.medkits[0].items[0].qty, 1);
  assert.equal(e.medkits[0].log.length, 1);
  assert.deepEqual(e.assigned.bags.map((b) => b.id), ["b1", "b2"]);
  assert.equal(e.assigned.bags[0].log.length, 1);
  assert.equal(item("trauma", "t1")(e).qty, 31, "earlier counts are still there");
  assert.deepEqual([...A.errors(), ...B.errors(), ...C.errors()], []);
});

test("two admins press + on the same item: both presses count", async () => {
  await put("invmed", medRecord());
  const A = openPage("ADMIN-A"), B = openPage("ADMIN-B");
  await A.refresh(); await B.refresh();
  for (let round = 0; round < 5; round++) {
    A.press("invmed", item("aed", "a1"));
    B.press("invmed", item("aed", "a1"));
    B.press("invmed", item("aed", "a1"));
    await Promise.all([A.flush("invmed"), B.flush("invmed")]); // neither page has seen the other's press
  }
  assert.equal(await qty("aed", "a1"), 6 + 15);
  // One admin types a new count while the other presses +: the press is added to the typed count.
  await A.refresh(); await B.refresh();
  A.edit("invmed", (r) => { item("aed", "a1")(r).qty = 50; });
  await A.flush("invmed");
  B.press("invmed", item("aed", "a1"));
  await B.flush("invmed");
  assert.equal(await qty("aed", "a1"), 51);
  assert.deepEqual([...A.errors(), ...B.errors()], []);
});

test("two admins type a different count for the same item: the first stays and the second admin is told which item", async () => {
  await put("invmed", medRecord());
  const A = openPage("ADMIN-A"), B = openPage("ADMIN-B");
  await A.refresh(); await B.refresh();
  A.edit("invmed", (r) => { item("trauma", "t2")(r).qty = 7; });
  await A.flush("invmed");
  B.edit("invmed", (r) => { item("trauma", "t2")(r).qty = 9; item("meds", "m1")(r).qty = 21; }, "Saved B.");
  await B.flush("invmed");
  const d = await stored("invmed");
  assert.equal(item("trauma", "t2")(d).qty, 7, "the count saved first stays");
  assert.equal(item("meds", "m1")(d).qty, 21, "the rest of the second admin's change is saved");
  assert.deepEqual(B.errors(), ["Someone else changed Sam Splints at the same time. It was left the way they saved it. Check it, and make your change again if it is still needed."]);
  assert.equal(B.toasts.length, 1, "no 'saved' message on top of that");
  assert.equal(item("trauma", "t2")(B.screen("invmed")).qty, 7, "and the second admin's screen shows what is stored");
});

test("a save that fails says so, puts the hub's numbers back on screen and is not saved later", async () => {
  await put("invmed", medRecord());
  const A = openPage("ADMIN-A");
  await A.refresh();
  A.net.down = true;
  for (let i = 0; i < 3; i++) A.press("invmed", item("trauma", "t1"));
  assert.equal(item("trauma", "t1")(A.screen("invmed")).qty, 13);
  await A.flush("invmed");
  assert.deepEqual(A.errors(), ["Could not save. Check your connection and try again."]);
  assert.equal(item("trauma", "t1")(A.screen("invmed")).qty, 10, "the last saved number is back on screen");
  assert.equal(A.waiting("invmed"), 0);
  // A typed count behaves the same way.
  A.edit("invmed", (r) => { item("meds", "m1")(r).qty = 99; });
  await A.flush("invmed");
  assert.equal(A.errors().length, 2);
  assert.equal(item("meds", "m1")(A.screen("invmed")).qty, 20);
  // The hub can be reached again: one more press saves one more, and none of the failed changes with it.
  A.net.down = false;
  A.press("invmed", item("trauma", "t1"));
  await A.flush("invmed");
  assert.equal(await qty("trauma", "t1"), 11);
  assert.equal(await qty("meds", "m1"), 20);
  assert.equal(A.errors().length, 2);
});

test("a save that arrived but whose answer was lost is not counted twice", async () => {
  await put("invmed", medRecord());
  const A = openPage("ADMIN-A");
  await A.refresh();
  A.net.loseAnswers = 1;
  A.press("invmed", item("trauma", "t1"));
  A.press("invmed", item("trauma", "t1"));
  await A.flush("invmed");
  assert.equal(await qty("trauma", "t1"), 12);
  assert.equal(item("trauma", "t1")(A.screen("invmed")).qty, 12);
  assert.deepEqual(A.errors(), []);
  // The same when the page's refresh brought its own save back before the second try.
  A.net.loseAnswers = 1;
  A.box.Mt = async (fn) => { try { return await fn(); } catch { await A.refresh(); return await fn(); } };
  A.press("invmed", item("trauma", "t1"));
  await A.flush("invmed");
  assert.equal(await qty("trauma", "t1"), 13);
  // And a typed count whose answer was lost is simply saved again.
  A.net.loseAnswers = 1;
  A.edit("invmed", (r) => { item("meds", "m1")(r).qty = 44; });
  await A.flush("invmed");
  assert.equal(await qty("meds", "m1"), 44);
  assert.deepEqual(A.errors(), []);
});

test("an item the other admin deleted is not brought back by a press or a count", async () => {
  await put("invmed", medRecord());
  const A = openPage("ADMIN-A"), B = openPage("ADMIN-B");
  await A.refresh(); await B.refresh();
  A.edit("invmed", (r) => { r.cats.trauma = r.cats.trauma.filter((x) => x.id !== "t2"); });
  await A.flush("invmed");
  B.press("invmed", item("trauma", "t2"));
  B.press("invmed", item("trauma", "t1"));
  await B.flush("invmed");
  const d = await stored("invmed");
  assert.deepEqual(d.cats.trauma.map((x) => [x.id, x.qty]), [["t1", 11]]);
});

test("the hub takes stock off for a gear issue: a page that has not seen it yet does not put the stock back", async () => {
  const lists = { "tops-a": [], "tops-b": [], "tops-u": [], "bot-a": [], "bot-b": [], "bot-u": [], gear: [{ id: "g0", name: "Whistles", qty: 30 }, { id: "g1", name: "Hats", qty: 10 }], special: [] };
  await put("invuni", { lists, topsSeed: 1 });
  const A = openPage("ADMIN-A");
  await A.refresh();
  const gear = (id) => (r) => r.lists.gear.find((x) => x.id === id);
  const whistles = async () => gear("g0")(await stored("invuni")).qty;
  const issue = async (n, note) => { const r = await hub.admin("/store/gear/issue", "POST", { guards: [String(hub.people[2].id)], items: [{ list: "gear", id: "g0", qty: n }], note }); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body; };
  // Two whistles are issued; this page still shows 30 and types a new count for the hats.
  await issue(2, "one");
  assert.equal(await whistles(), 28);
  A.edit("invuni", (r) => { gear("g1")(r).qty = 15; });
  await A.flush("invuni");
  assert.equal(await whistles(), 28, "a count typed from the old screen keeps the issued whistles off the shelf");
  assert.equal(gear("g1")(await stored("invuni")).qty, 15);
  // One more is issued, and the page (which has not seen that) presses + on the whistles themselves.
  await issue(1, "two");
  A.press("invuni", gear("g0"));
  await A.flush("invuni");
  assert.equal(await whistles(), 28, "30, less 3 issued, plus the 1 pressed");
  // Cancel and restock both issues: back to the start plus the one that was added.
  const log = (await hub.admin("/store/gear")).body.issues.filter((i) => i.status === "pending");
  assert.equal(log.length, 2);
  for (const i of log) assert.equal((await hub.admin("/store/gear/cancel", "POST", { id: i.id })).status, 200);
  assert.equal(await whistles(), 31);
  // The page still has not refreshed and types the hats again: the restocked whistles stay.
  A.edit("invuni", (r) => { gear("g1")(r).qty = 16; });
  await A.flush("invuni");
  assert.equal(await whistles(), 31);
  assert.equal(gear("g1")(await stored("invuni")).qty, 16);
  assert.equal(gear("g0")(A.screen("invuni")).qty, 31);
  assert.deepEqual(A.errors(), []);
  // The Issue window's own answer (the stock as the hub now has it) goes to the screen without waiting for a refresh.
  const out = await issue(4, "three");
  A.box.invSeen("invuni", { ...(A.box.INV.invuni.srv ?? {}), lists: out.inv });
  assert.equal(gear("g0")(A.screen("invuni")).qty, 27);
  A.press("invuni", gear("g0"), -1);
  await A.flush("invuni");
  assert.equal(await whistles(), 26);
});

test("a record that was removed meanwhile is not brought back by a save from an old screen", async () => {
  await put("invuni", { lists: { gear: [{ id: "g0", name: "Whistles", qty: 5 }] }, topsSeed: 1 });
  const A = openPage("ADMIN-A");
  await A.refresh();
  assert.equal((await hub.admin("/store/config/invuni", "DELETE")).status, 200);
  A.press("invuni", (r) => r.lists.gear[0]);
  await A.flush("invuni");
  assert.deepEqual(A.errors(), ["Someone else removed this a moment ago, so your change was not saved."]);
  assert.equal((await hub.admin("/store/config/invuni")).body.exists, false);
  assert.equal(A.waiting("invuni"), 0);
  assert.equal(A.screen("invuni"), null, "the screen now shows that there is no record");
});

test("the words for a clash name the items, and say so when there are many", async () => {
  const { box } = openPage("ADMIN-A");
  const rec = medRecord();
  rec.assigned.trauma = [{ id: "tk1", name: "Trauma Kit 1", desc: "", log: [] }];
  rec.tkits = { tk1: { seal: "1", items: [{ id: "x1", name: "Gauze", qty: 1, exp: "", sec: "" }] } };
  const text = (paths) => box.invClashText(paths, [rec]);
  assert.equal(text(["cats.trauma.#t1.qty"]), "Someone else changed Trauma Dressing at the same time. It was left the way they saved it. Check it, and make your change again if it is still needed.");
  assert.equal(text(["cats.trauma.#t1.qty", "cats.trauma.#t1.name"]), text(["cats.trauma.#t1.qty"]), "one item is named once");
  assert.equal(text(["medkits.#k1.items.#i1.qty", "assigned.bags.#b1.desc"]), "Someone else changed Med Kit 1, Gear Bag 1 at the same time. They were left the way the other person saved them. Check them, and make your change again if it is still needed.");
  assert.equal(text(["tkits.tk1.items.#x1.qty"]), "Someone else changed Trauma Kit 1 at the same time. It was left the way they saved it. Check it, and make your change again if it is still needed.");
  assert.match(text(["cats.trauma.#t1.qty", "cats.trauma.#t2.qty", "cats.aed.#a1.qty", "cats.meds.#m1.qty", "cats.diag.#d1.qty"]), /^Someone else changed Trauma Dressing, Sam Splints, AED Pads and 2 more at the same time\. They were left/);
  assert.equal(text(["cats.trauma.#gone.qty"]), "Someone else changed the same thing at the same time. It was left the way they saved it. Check it, and make your change again if it is still needed.");
  for (const t of [text(["cats.trauma.#t1.qty"]), text(["cats.trauma.#gone.qty"])]) assert.doesNotMatch(t, /409|stale|conflict|sync|payload|\u2014/i);
});

test("a page from before the newer medical categories still cannot drop them, with or without a version", async () => {
  await put("invmed", medRecord());
  const seq = await version("invmed");
  // Such a page sends only the lists it knows, and still lists the items that have since moved to a newer category.
  const old = plain(medRecord());
  delete old.cats.aed; delete old.cats.diag; delete old.cats.medadm;
  old.cats.trauma.push({ id: "a1", name: "AED Pads", qty: 6 });
  old.cats.trauma[0].qty = 12;
  const r1 = await hub.admin("/store/config/invmed", "PUT", { data: old, ifSeq: seq });
  assert.equal(r1.status, 200);
  let d = await stored("invmed");
  assert.deepEqual(d.cats.aed, medRecord().cats.aed);
  assert.deepEqual(d.cats.diag, medRecord().cats.diag);
  assert.deepEqual(d.cats.medadm, medRecord().cats.medadm);
  assert.deepEqual(d.cats.trauma.map((x) => [x.id, x.qty]), [["t1", 12], ["t2", 4]]);
  // Without a version (the way that page really saves) it is the same.
  old.cats.trauma[0].qty = 13;
  assert.equal((await hub.admin("/store/config/invmed", "PUT", { data: old })).status, 200);
  d = await stored("invmed");
  assert.deepEqual(d.cats.aed, medRecord().cats.aed);
  assert.equal(d.cats.trauma[0].qty, 13);
  // And a save that names an old version is refused with the newer record, kept categories included.
  const r3 = await hub.admin("/store/config/invmed", "PUT", { data: old, ifSeq: seq });
  assert.equal(r3.status, 409);
  assert.equal(r3.body.stale, true);
  assert.deepEqual(r3.body.data.cats.aed, medRecord().cats.aed);
  assert.equal(r3.body.data.cats.trauma[0].qty, 13);
});

// ---- Fleet: the whole fleet is one record too ----
const unit = (id, more = {}) => ({ id, unit: id.toUpperCase(), assetNo: "", type: "atv", model: "", status: "ok", assigned: "", lastService: "", usage: "", desc: "", ...more });
const fleetRecord = () => ({ assets: ["atv-1", "atv-2", "atv-3", "atv-4"].map((id) => unit(id)) });
const fleetUnit = async (id) => (await stored("fleet")).assets.find((a) => a.id === id);
const fleetLogNow = async (who) => Object.values((await stored(`fleetlog-${hub.today.slice(0, 7)}`))?.entries ?? {}).filter((e) => e.by === who).sort((a, b) => a.at.localeCompare(b.at)).map((e) => `${e.unit} ${e.action} ${e.changes.map((c) => `${c.f}:${c.from}>${c.to}`).join(",")}${e.reason ? ` (${e.reason})` : ""}`);
// The change log is written just after the save, on its own; give it a moment to hold `n` lines (or to stay empty).
const fleetLog = async (who, n = 0) => { for (let i = 0; i < 60 && (await fleetLogNow(who)).length < n; i++) await sleep(50); if (!n) await sleep(200); return fleetLogNow(who); };
// Another admin's page saving the whole fleet after changing one thing (what a page that is not updated yet does).
const otherSaves = async (change) => { const d = await stored("fleet"); d.assets = change(d.assets); await put("fleet", d); };
const otherSets = (id, patch) => otherSaves((l) => l.map((a) => (a.id === id ? { ...a, ...patch } : a)));
// A unit's edit window on a page: it remembers the list from when it opened, and Save or Delete say what changed since.
const openWindow = (page, id) => {
  const all = page.box.flAssets();
  return {
    save: (patch, reason = "") => page.box.flSave(all.map((a) => (a.id === id ? { ...a, ...patch } : a)), `${id} saved.`, `Edited ${id}`, reason, all),
    remove: () => page.box.flSave(all.filter((a) => a.id !== id), `${id} deleted.`, `Deleted ${id}`, undefined, all),
  };
};

test("Fleet: the very first save makes the record from the built-in list", async () => {
  assert.equal((await hub.admin("/store/config/fleet")).body.exists, false);
  const A = openPage("FLEET-A");
  await A.refresh();
  openWindow(A, "atv-1").save({ model: "First" });
  await A.flush("fleet");
  assert.deepEqual((await stored("fleet")).assets.map((a) => [a.id, a.model]), [["atv-1", "First"], ["t-1", ""]]);
  assert.deepEqual(A.toasts, [{ text: "atv-1 saved.", kind: "ok" }]);
  assert.deepEqual(await fleetLog("FLEET-A", 1), ["ATV-1 edited model:>First"]);
});

for (const refreshed of [false, true]) {
  const when = refreshed ? "after this page refreshed behind the window" : "before this page has seen it";
  test(`Fleet: saving one unit keeps another admin's change to a different unit (${when})`, async () => {
    await put("fleet", fleetRecord());
    const who = `FLEET-B${refreshed ? 2 : 1}`, A = openPage(who);
    await A.refresh();
    const win = openWindow(A, "atv-1");
    await otherSets("atv-3", { status: "shop" });
    if (refreshed) await A.refresh();
    win.save({ model: "Ranger" });
    assert.equal(A.screen("fleet").assets.find((a) => a.id === "atv-1").model, "Ranger", "the change shows at once");
    await A.flush("fleet");
    assert.equal((await fleetUnit("atv-3")).status, "shop", "the other admin's unit stays In the Shop");
    assert.equal((await fleetUnit("atv-1")).model, "Ranger");
    assert.deepEqual(await fleetLog(who, 1), ["ATV-1 edited model:>Ranger"], "the change log lists only what this admin changed");
    assert.deepEqual(A.audits.map((a) => a.detail), ["Edited atv-1"]);
    assert.deepEqual(A.toasts, [{ text: "atv-1 saved.", kind: "ok" }]);
    assert.deepEqual(A.dialogs, []);
    // An assignment made straight from the list (no window) is the same kind of change.
    await otherSets("atv-4", { model: "Theirs" });
    A.box.flSave(A.box.flAssets().map((a) => (a.id === "atv-2" ? { ...a, assigned: "Headquarters" } : a)), "ATV-2 assigned.", "Assigned ATV-2");
    await A.flush("fleet");
    assert.equal((await fleetUnit("atv-4")).model, "Theirs");
    assert.equal((await fleetUnit("atv-2")).assigned, "Headquarters");
  });
}

test("Fleet: two admins change the same unit: different fields both stay, the same field stays theirs and is named", async () => {
  await put("fleet", fleetRecord());
  const A = openPage("FLEET-C");
  await A.refresh();
  let win = openWindow(A, "atv-2");
  await otherSets("atv-2", { status: "due" });
  win.save({ model: "Foreman" });
  await A.flush("fleet");
  assert.deepEqual([(await fleetUnit("atv-2")).status, (await fleetUnit("atv-2")).model], ["due", "Foreman"]);
  assert.deepEqual(A.dialogs, []);
  // Now the same fields: where to keep it, and its status (with the reason a status change needs).
  await A.refresh();
  win = openWindow(A, "atv-2");
  await otherSets("atv-2", { assigned: "Manatee Beach", status: "out" });
  win.save({ assigned: "Headquarters", status: "shop", usage: "120" }, "Flat tire");
  await A.flush("fleet");
  const u = await fleetUnit("atv-2");
  assert.deepEqual([u.assigned, u.status, u.usage], ["Manatee Beach", "out", "120"], "theirs stays, the rest of mine is saved");
  assert.deepEqual(A.dialogs, ["Not everything was saved Someone else changed ATV-2 at the same time as you. Where you both changed the same thing, theirs was kept: Status: left as Out of Service (you chose In the Shop) Assigned to: left as Manatee Beach (you chose Headquarters) The rest of your change was saved. Open ATV-2 to check, and change it again if you still need to. OK"]);
  assert.deepEqual(await fleetLog("FLEET-C", 2), ["ATV-2 edited model:>Foreman", "ATV-2 edited usage:>120"], "only what was really saved is in the change log, and no reason for a status that did not change");
  assert.match(A.audits[1].detail, /^ATV-2: Miles \/ hours/);
  assert.deepEqual(A.toasts.map((t) => t.text), ["atv-2 saved."], "no 'saved' message for the second save");
  // Nothing of the change could be saved.
  await A.refresh();
  win = openWindow(A, "atv-2");
  await otherSets("atv-2", { status: "pickup" });
  win.save({ status: "ok" }, "Fixed");
  await A.flush("fleet");
  assert.equal((await fleetUnit("atv-2")).status, "pickup");
  assert.match(A.dialogs[1], /^Your change was not saved Someone else changed ATV-2 at the same time as you\. .* Status: left as Ready for Pickup \(you chose In Service\) Open ATV-2 to check/);
  assert.equal((await fleetLog("FLEET-C", 3)).length, 2);
  assert.equal(A.audits.length, 2);
  for (const d of A.dialogs) assert.doesNotMatch(d, /409|stale|conflict|sync|payload|\u2014/i);
});

test("Fleet: a unit someone else deleted is not brought back, and a unit someone else changed is not deleted", async () => {
  await put("fleet", fleetRecord());
  const A = openPage("FLEET-D");
  await A.refresh();
  let win = openWindow(A, "atv-4");
  await otherSaves((l) => l.filter((a) => a.id !== "atv-4"));
  win.save({ model: "Too late" });
  await A.flush("fleet");
  assert.deepEqual((await stored("fleet")).assets.map((a) => a.id).sort(), ["atv-1", "atv-2", "atv-3"]);
  assert.deepEqual(A.dialogs, ["ATV-4 was deleted Someone else deleted ATV-4 while you were changing it, so your changes to it were not saved. OK"]);
  assert.deepEqual(A.screen("fleet").assets.map((a) => a.id).sort(), ["atv-1", "atv-2", "atv-3"]);
  // The other way round: this admin deletes a unit the other admin has just changed.
  win = openWindow(A, "atv-1");
  await otherSets("atv-1", { status: "due" });
  win.remove();
  await A.flush("fleet");
  assert.equal((await fleetUnit("atv-1")).status, "due");
  assert.equal(A.dialogs[1], "ATV-1 was not deleted Someone else changed ATV-1 a moment ago, so it was kept. Open it to check, and delete it again if you still want to. OK");
  assert.deepEqual(await fleetLog("FLEET-D"), [], "neither change is in the change log");
  assert.deepEqual(A.audits, []);
  assert.deepEqual(A.toasts, []);
  // A delete nobody else touched goes through, with the units added or changed meanwhile left alone.
  await A.refresh();
  win = openWindow(A, "atv-3");
  await otherSaves((l) => [...l.map((a) => (a.id === "atv-2" ? { ...a, desc: "New seat" } : a)), unit("atv-9")]);
  win.remove();
  await A.flush("fleet");
  assert.deepEqual((await stored("fleet")).assets.map((a) => a.id).sort(), ["atv-1", "atv-2", "atv-9"]);
  assert.equal((await fleetUnit("atv-2")).desc, "New seat");
  assert.deepEqual(await fleetLog("FLEET-D", 1), ["ATV-3 deleted "]);
  assert.deepEqual(A.toasts.map((t) => t.text), ["atv-3 deleted."]);
});

test("Fleet: a save that fails says so, shows the hub's values again and leaves the change log alone", async () => {
  await put("fleet", fleetRecord());
  const A = openPage("FLEET-E");
  await A.refresh();
  A.net.down = true;
  openWindow(A, "atv-1").save({ status: "out" }, "Engine");
  assert.equal(A.screen("fleet").assets[0].status, "out");
  await A.flush("fleet");
  assert.deepEqual(A.errors(), ["Could not save. Check your connection and try again."]);
  assert.equal(A.screen("fleet").assets[0].status, "ok", "the screen is back to what the hub has");
  assert.deepEqual(A.audits, []);
  A.net.down = false;
  openWindow(A, "atv-2").save({ model: "Later" });
  await A.flush("fleet");
  assert.equal((await fleetUnit("atv-1")).status, "ok", "the failed change is not saved by a later save");
  assert.deepEqual(await fleetLog("FLEET-E", 1), ["ATV-2 edited model:>Later"]);
});

test("two admins count different sizes of one item: both stay, and nobody is told to do it again", async () => {
  await put("invuni", { lists: { "tops-a": [{ id: "ta0", name: "Shirt", qty: 9, sizes: { S: 4, M: 5 } }] }, topsSeed: 1 });
  const A = openPage("ADMIN-A"), B = openPage("ADMIN-B");
  await A.refresh(); await B.refresh();
  const count = (p, z, n) => p.edit("invuni", (r) => { const x = r.lists["tops-a"][0]; x.sizes[z] = n; x.qty = Object.values(x.sizes).reduce((s, v) => s + v, 0); }, `Saved ${z}.`);
  count(A, "S", 10); await A.flush("invuni");
  count(B, "M", 12); await B.flush("invuni"); // B's page has not seen A's count
  assert.deepEqual((await stored("invuni")).lists["tops-a"][0].sizes, { S: 10, M: 12 });
  assert.deepEqual(B.toasts.map((t) => t.text), ["Saved M."]);
  // The same size counted by both is still told.
  await A.refresh(); await B.refresh();
  count(A, "S", 20); await A.flush("invuni");
  count(B, "S", 30); await B.flush("invuni");
  assert.equal((await stored("invuni")).lists["tops-a"][0].sizes.S, 20);
  assert.match(B.errors().join(), /^Someone else changed Shirt at the same time\./);
});

test("the Edit Med Kit window saves only what was changed in it", async () => {
  const { box } = openPage("ADMIN-A");
  box.mkitSpots = (l) => new Map(l.map((i, n) => [i.id, i.spot ?? n])); // the page's own list of places in the box
  const open = { id: "k", name: "Med Kit 03", loc: "Stand 1", seal: "100", items: [{ id: "i1", name: "Aspirin", qty: 4, exp: "2027-05", spot: null }, { id: "i2", name: "Glucose", qty: 2, exp: "2027-06", spot: null }] };
  const form = (o, items = {}) => ({ name: open.name, loc: open.loc, seal: open.seal, ...o, items: open.items.map((i, n) => ({ ...i, spot: n, ...items[i.id] })) });
  // Meanwhile another admin put a new seal on it and counted the glucose.
  const now = { ...plain(open), seal: "200" }; now.items[1].qty = 9;
  let r = box.mkitOver(open, form({ loc: "Squad 7" }), now);
  assert.deepEqual([r.kit.loc, r.kit.seal, r.kit.items.map((i) => i.qty)], ["Squad 7", "200", [4, 9]]);
  assert.equal(r.left.length, 0);
  // Both changed the same boxes: theirs stays, and the admin is told which.
  r = box.mkitOver(open, form({ seal: "300", loc: "Squad 8" }, { i2: { qty: 1 } }), now);
  assert.deepEqual([r.kit.loc, r.kit.seal, r.kit.items[1].qty], ["Squad 8", "200", 9]);
  assert.equal(box.mkitLeftText("Med Kit 03", r.left), "Someone else changed Med Kit 03 while you had it open. This was left the way they saved it: seal number, Glucose. Open the kit to check, and change it again if you still need to.");
  // Alone, the kit is exactly what the window shows.
  assert.deepEqual(plain(box.mkitOver(open, form({ seal: "300" }, { i1: { qty: 3 } }), plain(open)).kit), form({ seal: "300" }, { i1: { qty: 3 } }));
});

test("presses that are still waiting are sent when the page is closed or put away", async () => {
  await put("invmed", medRecord());
  const A = openPage("ADMIN-A");
  await A.refresh();
  for (let i = 0; i < 3; i++) A.press("invmed", item("trauma", "t1"));
  A.box.invLeave(); // the phone is locked straight after the third press
  await sleep(250);
  assert.equal(await qty("trauma", "t1"), 13, "saved before the 0.7 seconds are up");
  A.box.invLeave();
  await sleep(900);
  assert.equal(await qty("trauma", "t1"), 13, "and only once");
  assert.equal(A.net.sent, 1);
});

test("a save whose answer was lost is not counted twice, even when another admin saves before the second try", async () => {
  await put("invmed", medRecord());
  const A = openPage("ADMIN-A"), B = openPage("ADMIN-B");
  await A.refresh(); await B.refresh();
  // A's three presses arrive but the answer does not; before A tries again, B presses + on the same item.
  A.net.loseAnswers = 1;
  for (let i = 0; i < 3; i++) A.press("invmed", item("trauma", "t1"));
  const tryAgain = A.box.Mt;
  A.box.Mt = async (fn) => { try { return await fn(); } catch { B.press("invmed", item("trauma", "t1")); await B.flush("invmed"); return fn(); } };
  await A.flush("invmed");
  A.box.Mt = tryAgain;
  assert.equal(await qty("trauma", "t1"), 14, "three presses and one, each counted once");
  assert.equal(item("trauma", "t1")(A.screen("invmed")).qty, 14);
  assert.deepEqual([...A.errors(), ...B.errors()], []);
});

test("a window that saves here stays open until the hub has it, and keeps everything when the connection is gone", async () => {
  await put("invmed", medRecord());
  const A = openPage("ADMIN-A"), log = [];
  await A.refresh();
  const go = { innerHTML: "Done", textContent: "", disabled: false, isConnected: true };
  const check = () => { const next = plain(A.screen("invmed")); next.medkits[0].seal = "200"; return A.box.invPut("invmed", next, "Med Kit 1: check logged."); };
  A.net.down = true;
  const first = A.box.bpsTillSaved(go, () => log.push("closed"), check);
  assert.deepEqual([go.disabled, go.textContent], [true, "Saving\u2026"], "a second press does nothing while it is on its way");
  await first;
  assert.deepEqual([log, go.disabled, go.innerHTML], [[], false, "Done"], "not saved: the window is still open and the button works again");
  assert.equal(A.errors().length, 1, "and the admin is told");
  assert.equal(A.screen("invmed").medkits[0].seal, "100", "the page shows what the hub has");
  A.net.down = false;
  await A.box.bpsTillSaved(go, () => log.push("closed"), check);
  assert.deepEqual(log, ["closed"], "saved: now it closes");
  assert.equal((await stored("invmed")).medkits[0].seal, "200");
  // Closed by hand while the save was on its way: another window that was opened since then is left alone.
  await A.box.bpsTillSaved({ ...go, isConnected: false }, () => log.push("closed again"), check);
  assert.deepEqual(log, ["closed"]);
});
