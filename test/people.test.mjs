// Personnel profile and Settings > Assign: a change must never put an earlier change back, whether the earlier one
// was this admin's own (made a moment before, on a slow connection) or another admin's on the same record.
// These tests run the page's own save code (index.html, main script, between the bps-people-save markers, on top of
// the merge code between the bps-merge markers) against a real hub. `pageFor` stands in for one admin's open page:
// its own copy of the records, the versions it last saw, and saves that go through the hub the way the page's do.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { startHub, weekStartOf } from "./helpers.mjs";

const html = readFileSync(fileURLToPath(new URL("../index.html", import.meta.url)), "utf8");
const cut = (a, b) => html.slice(html.indexOf(a), html.indexOf(b));
const mergeSrc = cut("/*bps-merge-start*/", "/*bps-merge-end*/");
const saveSrc = cut("/*bps-people-save-start*/", "/*bps-people-save-end*/");
assert.ok(mergeSrc.length > 500 && saveSrc.length > 500, "the merge code and the people save code are in the page");

const plain = (v) => JSON.parse(JSON.stringify(v));
// Stand-ins for the page's own small date helpers (the week starts on Saturday; "Mon", "Dec 28").
const dayOf = (d) => (new Date(`${d}T12:00:00Z`).getUTCDay() + 1) % 7;
const dateWords = {
  et: weekStartOf,
  qt: (d) => ["sat", "sun", "mon", "tue", "wed", "thu", "fri"][dayOf(d)],
  yt: { sat: "Sat", sun: "Sun", mon: "Mon", tue: "Tue", wed: "Wed", thu: "Thu", fri: "Fri" },
  we: (d) => `${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][Number(d.slice(5, 7)) - 1]} ${Number(d.slice(8, 10))}`
};
const sleep =(ms) => new Promise((r) => setTimeout(r, ms));

let hub;
before(async () => { hub = await startHub(); });
after(async () => { await hub?.stop(); });

// One admin's open page. slowMs = how long each save takes to reach the hub.
async function pageFor({ slowMs = 0 } = {}) {
  const cache = new Map(), seqs = new Map(), sent = [];
  let failures = 0, betweenTries = null;
  const sync = async () => {
    const snap = (await hub.admin("/store/snapshot")).body;
    cache.clear(); seqs.clear();
    for (const d of snap.docs) { cache.set(`${d.collection}/${d.id}`, d.data); seqs.set(`${d.collection}/${d.id}`, d.seq); }
  };
  const at = {
    doc: (key) => ({
      set: async (data, opt) => {
        if (slowMs) await sleep(slowMs);
        if (failures > 0) { failures--; throw new TypeError("fetch failed"); }
        sent.push({ key, ifSeq: opt?.ifSeq });
        const r = await hub.admin(`/store/${key}`, "PUT", { data, ...(opt?.ifSeq != null ? { ifSeq: opt.ifSeq } : {}) });
        if (r.status === 409 && r.body.stale) {
          // Like the page's store: a refused save puts the latest record on screen before the error is passed on.
          r.body.data == null ? cache.delete(key) : cache.set(key, r.body.data);
          seqs.set(key, r.body.seq);
          throw Object.assign(new Error(r.body.error), { status: 409, stale: true, body: r.body });
        }
        if (r.status !== 200) throw Object.assign(new Error(r.body.error), { status: r.status, body: r.body });
        cache.set(key, structuredClone(data)); seqs.set(key, r.body.seq);
        return r.body;
      }
    })
  };
  class xe extends Error {}
  const box = {
    window: {}, at, xe, ...dateWords,
    bpsSeqOf: (key) => seqs.get(key) ?? 0,
    Yr: plain,
    // The page's Mt: try, wait a moment, try once more, then a plain message.
    Mt: async (fn) => {
      try { await fn(); } catch {
        if (betweenTries) await betweenTries();
        try { await fn(); } catch (e) { throw new xe(e?.status ? e.message : "Could not save. Check your connection and try again."); }
      }
    }
  };
  vm.runInContext(`${mergeSrc}\n${saveSrc}`, vm.createContext(box));
  await sync();
  const save = (key, change) => box.bpsRecSave(key, () => cache.get(key), change);
  return { box, xe, cache, seqs, sent, sync, save, failNext: (n = 1) => { failures = n; }, between: (fn) => { betweenTries = fn; } };
}
const stored = async (key) => (await hub.admin(`/store/${key}`)).body.data;
const addCert = (code) => (cur) => ({ ...cur, certs: cur.certs.includes(code) ? cur.certs : [...cur.certs, code] });

test("profile: three certifications tapped quickly on a slow connection are all stored", async () => {
  const key = `personnel/${hub.people[2].id}`;
  const page = await pageFor({ slowMs: 120 });
  // The taps arrive before the first save has come back: each one waits its turn and builds on the one before.
  const taps = ["EMR", "EMT", "PMD"].map((c) => page.save(key, addCert(c)));
  await page.save(key, (cur) => ({ ...cur, name: "Renamed Straight After" }));
  await Promise.all(taps);
  const now = await stored(key);
  assert.deepEqual(now.certs, ["BASIC", "EMR", "EMT", "PMD"]);
  assert.equal(now.name, "Renamed Straight After");
  assert.equal(page.sent.length, 4, "four saves, one after the other");
  assert.ok(page.sent.every((s) => Number.isInteger(s.ifSeq) && s.ifSeq > 0), "every save names the version it was worked out from");
});

test("profile: one admin renames a guard while another ticks a certification, and both are stored", async () => {
  const key = `personnel/${hub.people[3].id}`;
  const a = await pageFor(), b = await pageFor();
  const ra = await a.save(key, (cur) => ({ ...cur, name: "Renamed By A" }));
  // B's page has not heard of A's change yet.
  const rb = await b.save(key, addCert("EMR"));
  assert.deepEqual([...ra.clashes], []);
  assert.deepEqual([...rb.clashes], []);
  const now = await stored(key);
  assert.equal(now.name, "Renamed By A");
  assert.deepEqual(now.certs, ["BASIC", "EMR"]);
  assert.equal(b.cache.get(key).name, "Renamed By A", "B's page now shows A's change too");
});

test("profile: two admins tick different certifications at the same moment, and both are stored", async () => {
  const key = `personnel/${hub.people[4].id}`;
  const a = await pageFor(), b = await pageFor();
  await a.save(key, addCert("EMT"));
  const rb = await b.save(key, addCert("PMD"));
  assert.deepEqual([...rb.clashes], [], "a list is worked out again from the latest record, so nothing is left to report");
  assert.deepEqual((await stored(key)).certs, ["BASIC", "EMT", "PMD"]);
  // Taking one off while the other admin adds another works the same way.
  await a.sync();
  await a.save(key, (cur) => ({ ...cur, certs: cur.certs.filter((c) => c !== "EMT") }));
  await b.save(key, addCert("SUP"));
  assert.deepEqual((await stored(key)).certs, ["BASIC", "PMD", "SUP"]);
});

test("profile: both admins change the very same box: the first one stays and the second admin is told", async () => {
  const key = `personnel/${hub.people[0].id}`;
  const a = await pageFor(), b = await pageFor();
  await a.save(key, (cur) => ({ ...cur, name: "Name From A", radio: "R-1" }));
  const rb = await b.save(key, (cur) => ({ ...cur, name: "Name From B", captain: true }));
  assert.deepEqual([...rb.clashes], ["name"]);
  const now = await stored(key);
  assert.equal(now.name, "Name From A");
  assert.equal(now.radio, "R-1");
  assert.equal(now.captain, true, "the part of B's change that did not clash is stored");
  const note = b.box.bpsClashNote("B1", ["name"]);
  assert.equal(note, "Someone else changed B1's name at the same moment. It was left the way they made it. Check it, and change it again if you still need to.");
});

test("profile: a change that asks for what is already stored sends nothing", async () => {
  const key = `personnel/${hub.people[1].id}`;
  const page = await pageFor();
  const r = await page.save(key, (cur) => ({ ...cur, captain: true }));
  assert.equal(r.same, true);
  assert.equal(page.sent.length, 0);
});

test("profile: a second try after a dropped connection cannot wipe out a change that arrived in between", async () => {
  const key = `personnel/${hub.people[1].id}`;
  const page = await pageFor();
  page.failNext(1);
  // Between the two tries another admin gives the guard a radio, and this page hears about it.
  page.between(async () => {
    assert.equal((await hub.admin(`/store/${key}`, "PATCH", { data: { radio: "R-99" } })).status, 200);
    await page.sync();
  });
  await page.save(key, (cur) => ({ ...cur, name: "Saved On The Second Try" }));
  const now = await stored(key);
  assert.equal(now.name, "Saved On The Second Try");
  assert.equal(now.radio, "R-99", "the other admin's change is still there");
});

test("profile: when the connection is down the save fails with plain words and nothing is stored", async () => {
  const key = `personnel/${hub.people[1].id}`;
  const page = await pageFor();
  const was = await stored(key);
  page.failNext(2);
  await assert.rejects(() => page.save(key, (cur) => ({ ...cur, name: "Never Stored" })), (e) => e instanceof page.xe && e.message === "Could not save. Check your connection and try again.");
  assert.deepEqual(await stored(key), was);
  assert.equal(page.box.bpsNotSaved(new page.xe("Could not save. Check your connection and try again."), "B2", ["name"]), "B2's name was not saved. Check your connection and try again.");
  // The next change goes through as usual: a failed save does not block the ones after it.
  await page.save(key, (cur) => ({ ...cur, name: "Stored After All" }));
  assert.equal((await stored(key)).name, "Stored After All");
});

test("profile: a change to someone another admin has just removed is refused, and they are not brought back", async () => {
  assert.equal((await hub.admin("/store/personnel/1099", "PUT", { data: { id: 1099, lgNumber: "LG99", name: "Leaving Today", active: true, labelColor: "white", certs: [], daysOff: [] } })).status, 200);
  const page = await pageFor();
  assert.equal((await hub.admin("/store/personnel/1099", "DELETE")).status, 200);
  await assert.rejects(() => page.save("personnel/1099", (cur) => ({ ...cur, name: "Edited Too Late" })), (e) => e instanceof page.xe && /removed this a moment ago/.test(e.message));
  assert.equal((await hub.admin("/store/personnel/1099")).body.exists, false);
});

test("words shown to admins are plain: no programmer words and no long dashes", async () => {
  const page = await pageFor();
  const texts = [
    page.box.bpsClashNote("LG10", ["name", "ID"]),
    page.box.bpsClashNote("Stand 4", []),
    page.box.bpsNotSaved(new page.xe("Could not save. Check your connection and try again."), "LG10", ["hourly rate"]),
    page.box.bpsNotSaved(new Error("boom"), "LG10", []),
    ...Object.values(page.box.bpsPBox).map((x) => x[1])
  ];
  for (const t of texts) assert.doesNotMatch(t, /409|stale|conflict|sync|payload|undefined|null|\u2014|\u2013/i, t);
  assert.equal(texts[3], "LG10's change was not saved. Try again.");
});

// --- Settings > Assign: the same save code, with a stand's record. Slots are named by id, never by their row. ---
const mutate = (mut) => (cur) => (mut(cur), cur);
const newSlot = (id, name) => ({ id, name, mode: "default", presetId: null, rule: null });

test("assign: 'Closed every day' then 'Add slot' twice on a slow connection are all stored", async () => {
  const key = `assignments/${hub.assignments[0].id}`;
  const page = await pageFor({ slowMs: 120 });
  const a = page.save(key, mutate((s) => { s.openByDefault = false; }));
  const b = page.save(key, mutate((s) => { s.slots.push(newSlot(3101, `Slot ${s.slots.length + 1}`)); }));
  const c = page.save(key, mutate((s) => { s.slots.push(newSlot(3102, `Slot ${s.slots.length + 1}`)); }));
  await Promise.all([a, b, c]);
  const now = await stored(key);
  assert.equal(now.openByDefault, false);
  assert.deepEqual(now.slots.map((s) => s.name), ["Slot 1", "Slot 2", "Slot 3"]);
});

test("assign: one admin renames a slot while another adds a slot and renames the stand, and all of it is stored", async () => {
  const key = `assignments/${hub.assignments[1].id}`, slot = hub.assignments[1].slots[0].id;
  const a = await pageFor(), b = await pageFor();
  await a.save(key, mutate((s) => { s.slots[a.box.bpsSlotAt(s, slot)].name = "Tower"; }));
  const rb = await b.save(key, mutate((s) => { s.slots.push(newSlot(3201, "Slot 2")); s.displayName = "Renamed Stand"; }));
  assert.deepEqual([...rb.clashes], []);
  const now = await stored(key);
  assert.equal(now.displayName, "Renamed Stand");
  assert.deepEqual(now.slots.map((s) => s.name), ["Tower", "Slot 2"]);
  // Both rename the very same slot: the first stays, and the second admin's page is told which part clashed.
  await a.sync(); await b.sync();
  await a.save(key, mutate((s) => { s.slots[a.box.bpsSlotAt(s, slot)].name = "North Tower"; }));
  const clash = await b.save(key, mutate((s) => { s.slots[b.box.bpsSlotAt(s, slot)].name = "South Tower"; }));
  assert.deepEqual([...clash.clashes], [`slots.#${slot}.name`]);
  assert.equal((await stored(key)).slots[0].name, "North Tower");
});

test("assign: a change to a slot that was removed a moment before is refused in plain words", async () => {
  const key = `assignments/${hub.assignments[0].id}`;
  const page = await pageFor();
  // "Remove" then "rename" of the same row, quickly: the rename must not land on whichever slot took that row.
  const gone = page.save(key, mutate((s) => { s.slots.splice(page.box.bpsSlotAt(s, 3101), 1); }));
  const late = page.save(key, mutate((s) => { s.slots[page.box.bpsSlotAt(s, 3101)].name = "Wrong Slot"; }));
  await gone;
  await assert.rejects(() => late, (e) => e instanceof page.xe && e.message === "That slot was removed a moment ago, so your change was not saved.");
  assert.deepEqual((await stored(key)).slots.map((s) => s.name), ["Slot 1", "Slot 3"]);
});

// --- Settings > Assign: removing a slot, hiding a stand, closing a stand. Who is posted there decides what happens. ---
// TODAY is the Monday of a week that began on Saturday the 26th. Slot 61 is posted every day of that published week.
// Slot 62 was used only in weeks that are over and on the Saturday just gone. Slot 63 is used only in next week's
// draft. Slot 64 was never used.
const TODAY = "2026-12-28";
const post = (date, slotId, personnelId) => [`${date}|${slotId}`, { id: `${date}-${slotId}`, date, slotId, personnelId }];
const WEEKS = new Map([
  ["2026-12-12", { status: "published", entries: Object.fromEntries([post("2026-12-13", 62, 1), post("2026-12-14", 62, 2)]) }],
  ["2026-12-19", { status: "published", entries: Object.fromEntries([post("2026-12-20", 62, 1), post("2026-12-21", 62, 404)]) }],
  ["2026-12-26", { status: "published", entries: Object.fromEntries([
    post("2026-12-26", 61, 3), post("2026-12-27", 61, 3), post("2026-12-28", 61, 1), post("2026-12-29", 61, 2), post("2026-12-30", 61, 3),
    post("2026-12-26", 62, 2), ["2026-12-31|61", null]]) }],
  ["2027-01-02", { status: "draft", entries: Object.fromEntries([post("2027-01-03", 63, 1), post("2027-01-04", 63, 2)]) }]
]);
const LG = (id) => ({ 1: "LG10", 2: "LG20", 3: "LG30" })[id];
const known = (id) => id !== 404;

test("assign: posts in a slot are sorted into on the published schedule from today, past, and draft", async () => {
  assert.equal(weekStartOf(TODAY), "2026-12-26");
  const { box } = await pageFor();
  const use = plain(box.bpsSlotUse([61], WEEKS, TODAY, known));
  assert.deepEqual(use.live.map((p) => [p.date, p.personnelId]), [["2026-12-28", 1], ["2026-12-29", 2], ["2026-12-30", 3]]);
  assert.deepEqual(use.past.map((p) => p.date), ["2026-12-26", "2026-12-27"]);
  assert.deepEqual(use.draft, []);
  // Someone who is no longer on the roster is not counted, the same as on the Schedule. Ids may be text or numbers.
  const old = plain(box.bpsSlotUse(["62"], WEEKS, TODAY, known));
  assert.deepEqual([old.live.length, old.past.length, old.draft.length], [0, 4, 0]);
  assert.deepEqual(old.past.map((p) => p.week), ["2026-12-12", "2026-12-12", "2026-12-19", "2026-12-26"]);
  const next = plain(box.bpsSlotUse([63], WEEKS, TODAY, known));
  assert.deepEqual([next.live.length, next.past.length, next.draft.length], [0, 0, 2]);
  assert.deepEqual(plain(box.bpsSlotUse([64], WEEKS, TODAY, known)), { live: [], past: [], draft: [] });
});

test("assign: a slot with a guard posted today or later in a published week is not removed, and the words say who and when", async () => {
  const { box } = await pageFor();
  const w = box.bpsRemoveWords("Stand 1", "Slot 6", box.bpsSlotUse([61], WEEKS, TODAY, known), TODAY, LG);
  assert.equal(w.refuse, true);
  assert.equal(w.title, "Slot 6 is on the published schedule");
  assert.deepEqual([...w.lines], ["Slot 6 of Stand 1 has LG10 today and 2 more shifts later this week. Move them first, then remove the slot."]);
  assert.equal(w.note, "If the slot were removed now, their phones would show a day off.");
  // Nobody today: the first one is named with the day. Several today: counted. Later weeks: "after today".
  const live = (rows) => rows.map(([date, personnelId]) => ({ week: weekStartOf(date), date, slotId: 61, personnelId }));
  assert.equal(box.bpsUseWords(live([["2026-12-29", 2]]), TODAY, LG), "LG20 on Tue Dec 29");
  assert.equal(box.bpsUseWords(live([["2026-12-29", 2], ["2026-12-30", 3], ["2027-01-05", 1]]), TODAY, LG), "LG20 on Tue Dec 29 and 2 more shifts after that");
  assert.equal(box.bpsUseWords(live([["2026-12-28", 1]]), TODAY, LG), "LG10 today");
  assert.equal(box.bpsUseWords(live([["2026-12-28", 1], ["2026-12-29", 1]]), TODAY, LG), "LG10 today and 1 more shift later this week");
  assert.equal(box.bpsUseWords(live([["2026-12-28", 1], ["2026-12-28", 2], ["2027-01-02", 3]]), TODAY, LG), "2 guards today and 1 more shift after today");
});

test("assign: a slot used only in the past or in a draft asks first with the counts, and an unused slot asks nothing", async () => {
  const { box } = await pageFor();
  const words = (ids, weeks = WEEKS) => box.bpsRemoveWords("Squad 4", "Slot 2", box.bpsSlotUse(ids, weeks, TODAY, known), TODAY, LG);
  const past = words([62]);
  assert.equal(past.refuse, false);
  assert.equal(past.title, "Remove Slot 2 from Squad 4?");
  assert.deepEqual([...past.lines], ["4 shifts in 2 past weeks and earlier this week will no longer show on the schedule or count in hours."]);
  assert.equal(past.note, "Adding a slot again later does not bring them back.");
  assert.deepEqual([...words([63]).lines], ["2 shifts in 1 draft week will come off the schedule."]);
  assert.deepEqual([...words([62, 63]).lines], [
    "4 shifts in 2 past weeks and earlier this week will no longer show on the schedule or count in hours.",
    "2 shifts in 1 draft week will come off the schedule."
  ]);
  const oneOld = new Map([["2026-12-19", { status: "published", entries: Object.fromEntries([post("2026-12-20", 62, 1)]) }]]);
  assert.deepEqual([...words([62], oneOld).lines], ["1 shift in 1 past week will no longer show on the schedule or count in hours."]);
  const thisWeek = new Map([["2026-12-26", { status: "published", entries: Object.fromEntries([post("2026-12-26", 62, 1), post("2026-12-27", 62, 2)]) }]]);
  assert.deepEqual([...words([62], thisWeek).lines], ["2 shifts earlier this week will no longer show on the schedule or count in hours."]);
  assert.equal(words([64]), null);
});

test("assign: hiding or closing a stand with guards posted says their phones keep showing the post, in plain words", async () => {
  const { box } = await pageFor();
  const live = box.bpsSlotUse([61], WEEKS, TODAY, known).live;
  const hide = box.bpsStandWords("Stand 6", "hide", live, TODAY, LG), close = box.bpsStandWords("Stand 7", "close", live, TODAY, LG);
  assert.equal(hide.title, "Hide Stand 6 from the schedule?");
  assert.deepEqual([...hide.lines], ["On the published schedule, Stand 6 has LG10 today and 2 more shifts later this week."]);
  assert.match(hide.note, /their phones keep showing Stand 6 as their post/);
  assert.equal(hide.go, "Hide anyway");
  assert.equal(close.title, "Close Stand 7 every day?");
  assert.match(close.note, /their phones keep showing it as their post/);
  assert.equal(close.go, "Close anyway");
  const refused = box.bpsRemoveWords("Stand 1", "Slot 6", box.bpsSlotUse([61], WEEKS, TODAY, known), TODAY, LG);
  const asked = box.bpsRemoveWords("Squad 4", "Slot 2", box.bpsSlotUse([62, 63], WEEKS, TODAY, known), TODAY, LG);
  for (const t of [hide, close, refused, asked].flatMap((w) => [w.title, ...w.lines, w.note]))
    assert.doesNotMatch(t, /409|stale|conflict|sync|payload|undefined|null|NaN|\u2014|\u2013/i, t);
});

// --- Time Off tab: the "Add date override" form is drawn from what the admin picked, not from scratch. ---
test("time off: the override form remembers who was picked, and its button says who the override is for", async () => {
  const { box } = await pageFor();
  const list = [{ id: 1, lgNumber: "B1" }, { id: 40, lgNumber: "LG40" }];
  // Nothing picked yet: the first person on the list, and the button says so before anything is saved.
  assert.equal(box.bpsOvLabel(box.bpsOvWho(list)), "Add override for B1");
  box.bpsOvForm.p = 40;
  assert.equal(box.bpsOvWho(list).lgNumber, "LG40", "a redraw of the tab draws the form for the person picked");
  assert.equal(box.bpsOvLabel(box.bpsOvWho(list)), "Add override for LG40");
  // The person picked is no longer on the list: the form goes to the first person, and the button shows that too.
  assert.equal(box.bpsOvLabel(box.bpsOvWho(list.slice(0, 1))), "Add override for B1");
  assert.equal(box.bpsOvLabel(box.bpsOvWho([])), "Add override");
  // After an override is added the form starts again.
  Object.assign(box.bpsOvForm, { type: "training", note: "CPR class", from: "2026-12-29", to: "2026-12-29", phase: "end", month: "2027-01" });
  box.bpsOvClear();
  assert.deepEqual(plain(box.bpsOvForm), { p: null, type: null, note: "", from: null, to: null, phase: "start", month: null });
});

// The days-off card's own buttons (function hk of the page), pressed on rows that are drawn once and not drawn again:
// that is what an admin on a slow connection has in front of them.
const rowsSrc = `${cut("var un=e=>e.daysOffCycle", "var $c=(e,t,r)=>")}\n${cut("function hk(e,t){let r=un(t),", "function bpcalInit(root){")}`;
assert.ok(rowsSrc.length > 1500, "the days-off card's code is in the page");
async function weeksCard(id, slowMs) {
  const page = await pageFor({ slowMs }), key = `personnel/${id}`, said = [], btn = {};
  const el = (dataset) => ({ dataset, addEventListener() {} }), n = page.cache.get(key).daysOffCycle.length, idx = [...Array(n).keys()];
  const sets = {
    "[data-row-day]": idx.flatMap((w) => [0, 1, 2, 3, 4, 5, 6].map((d) => (btn[`day${w}:${d}`] = el({ rowDay: `${w}:${d}` })))),
    "[data-row-up]": idx.map((w) => (btn[`up${w}`] = el({ rowUp: String(w) }))),
    "[data-row-down]": idx.map((w) => (btn[`down${w}`] = el({ rowDown: String(w) }))),
    "[data-row-del]": idx.map((w) => (btn[`del${w}`] = el({ rowDel: String(w) }))),
  };
  Object.assign(page.box, {
    P: { personnel: { get: () => page.cache.get(key) } }, X: (t, k = "ok") => said.push(`${k}: ${t}`), Y: (sel) => sets[sel] ?? [], D: () => null,
    ne: () => {}, Q: () => "B1", ll: () => hub.today, Et: () => hub.today, lt: ["sat", "sun", "mon", "tue", "wed", "thu", "fri"], bc: () => 0, setTimeout, Ec: null,
    tofsPattern: (pid, save) => save() // the message about posts that stay (test/off5.test.mjs)
  });
  vm.runInContext(rowsSrc, page.box);
  page.box.hk({}, page.cache.get(key));
  return { said, press: (name) => btn[name].onclick(), weeks: async () => (await stored(key)).daysOffCycle };
}

test("days off: a double tap on a week's Remove button on a slow connection removes that week only", async () => {
  const id = hub.people.at(-1).id, start = [[0, 1], [2, 3], [4, 5], [5, 6]];
  const reset = async () => hub.admin(`/store/personnel/${id}`, "PUT", { data: { ...(await stored(`personnel/${id}`)), daysOff: start[0], daysOffCycle: start, cycleStart: weekStartOf(hub.today) } });
  await reset();
  let card = await weeksCard(id, 150);
  card.press("del1"); await sleep(40); card.press("del1");
  await sleep(700);
  assert.deepEqual(await card.weeks(), [[0, 1], [4, 5], [5, 6]], "the week after it is still there");
  assert.deepEqual(card.said, ["warn: One moment. The last change to the weeks is still being saved. Try again when it shows.", "ok: Week 2 removed."]);
  // A double tap on Move moves the week once, not there and back.
  await reset(); card = await weeksCard(id, 150);
  card.press("down0"); await sleep(40); card.press("down0");
  await sleep(700);
  assert.deepEqual(await card.weeks(), [[2, 3], [0, 1], [4, 5], [5, 6]]);
  // A day tapped before the new order is on screen does not land on another week.
  await reset(); card = await weeksCard(id, 150);
  card.press("down0"); await sleep(40); card.press("day0:6");
  await sleep(700);
  assert.deepEqual(await card.weeks(), [[2, 3], [0, 1], [4, 5], [5, 6]]);
  // Days tapped quickly one after the other still all count.
  await reset(); card = await weeksCard(id, 60);
  card.press("day1:4"); card.press("day1:5"); card.press("day0:6");
  await sleep(700);
  assert.deepEqual(await card.weeks(), [[0, 1, 6], [2, 3, 4, 5], [4, 5], [5, 6]]);
});

test("time off: a double tap adds one override, and the next one picked while it saves is not wiped", async () => {
  const { box } = await pageFor(), F = box.bpsOvForm, saved = [], slow = (who) => async () => { await sleep(60); saved.push(who); };
  // The page's submit: nothing happens on a second tap, otherwise the picks are saved.
  const submit = (who) => (box.bpsOvTwice() ? null : box.bpsOvSave(slow(who)));
  F.p = 40; F.note = "Approved";
  const first = submit("LG40");
  assert.equal(submit("LG40"), null, "the same picks are being saved already");
  await first;
  assert.equal(F.p, null, "the form starts over once it is saved");
  assert.equal(submit("first on the list"), null, "a second tap that lands just after that does not add one for a person nobody picked");
  assert.deepEqual(saved, ["LG40"]);
  // The next one, picked while the last one is still being saved.
  F.p = 41; const second = submit("LG41");
  F.p = 42; F.type = "comp"; F.note = "Next";
  await second;
  assert.deepEqual([F.p, F.type, F.note], [42, "comp", "Next"], "still what the admin picked");
  await submit("LG42");
  assert.deepEqual(saved, ["LG40", "LG41", "LG42"]);
  // A save that fails keeps the form, and it can be sent again.
  F.p = 43;
  await assert.rejects(box.bpsOvSave(async () => { throw new Error("no"); }));
  assert.equal(F.p, 43);
  assert.equal(box.bpsOvTwice(), false);
});

test("a refused save says whose change was not saved, whatever the reason", async () => {
  const { box, xe } = await pageFor();
  assert.equal(box.bpsNotSaved(new xe("Could not save. Check your connection and try again."), "LG10", ["name"]), "LG10's name was not saved. Check your connection and try again.");
  assert.equal(box.bpsNotSaved(new xe("Something went wrong on the server."), "LG10", ["name"]), "LG10's name was not saved. Something went wrong on the server.");
  assert.equal(box.bpsNotSaved(new xe("Someone else removed this a moment ago, so your change was not saved."), "LG10", []), "Someone else removed this a moment ago, so your change was not saved.");
  assert.equal(box.bpsNotSaved(new xe("Slot 2 has guards on the published schedule now, so it was not removed."), "Stand 4", ["slots"]), "Slot 2 has guards on the published schedule now, so it was not removed.");
});

test("assign: a slot is not removed when another admin posted a guard in it a moment ago", async () => {
  const { box } = await pageFor(), week = weekStartOf(hub.today), windows = [];
  let removed = 0, asked = 0;
  const weeks = new Map([[week, { status: "published", entries: {} }]]);
  Object.assign(box, {
    wt: "hosted", P: { weeks, personnel: new Map([[7, { id: 7, lgNumber: "LG7" }]]) }, ll: () => hub.today,
    // The other admin's post reaches this page only when it asks the hub.
    Aa: { stop() {}, async poll() { asked++; await sleep(10); weeks.set(week, { status: "published", entries: { x: { date: hub.today, slotId: 5, personnelId: 7 } } }); } },
    y: (s, ...v) => ({ value: s.reduce((o, t, i) => o + t + (i < v.length ? [v[i]].flat().map((x) => x?.value ?? x ?? "").join("") : ""), "") }),
    D: () => ({}), Ke: (html) => windows.push(html.value)
  });
  const stand = { id: 1, displayName: "Stand 4", slots: [{ id: 5, name: "Slot 2" }] };
  await box.bpsSlotRemove(stand, stand.slots[0], () => removed++);
  assert.equal(removed, 0, "the slot stays");
  assert.match(windows.join(), /Slot 2 of Stand 4 has LG7 today/);
  assert.equal(asked, 1);
  await box.bpsSlotRemove(stand, { id: 6, name: "Slot 3" }, () => removed++);
  assert.equal(removed, 1, "an unused slot is still removed at once");
});
