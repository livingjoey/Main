// Hours and pay: the Timecard, the Personnel report and the Archive must say the same for every kind of day. These tests run
// the page's own code (index.html, main script) outside a browser, and the hub's own Archive through its API.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { inflateRawSync } from "node:zlib";

const page = readFileSync(fileURLToPath(new URL("../index.html", import.meta.url)), "utf8");
const cut = (a, b) => { const i = page.indexOf(a), j = page.indexOf(b, i); assert.ok(i > 0 && j > i, `${a} ... ${b} is in the page`); return page.slice(i, j); };
const eventTimes = () => cut("function bpEvAsg(", "// A new time in Settings > Assign");

test("hours and pay follow the posted week, not an admin's own open Edit mode copy", () => {
  const ws = "2026-12-26", wk = (n) => ({ who: n, eventTimes: { n }, dailyChanges: { a: { id: "a", personnelId: 1, date: ws, n } } });
  const box = {
    P: { rawWeeks: new Map([[ws, wk("posted")]]), weeks: new Map([[ws, wk("my copy")]]), assignments: new Map() }, Rr: () => new Map(),
    $t: (w) => ({ assignments: new Map(), who: box.P.weeks.get(w).who }), av: (d) => d.who, dcAll: (w) => Object.values(box.P.weeks.get(w).dailyChanges)
  };
  vm.runInNewContext(eventTimes() + cut("function bpeLive(fn){", "function bpeBuild(){") + cut("/* Hours come from the posted weeks", "/* Joey"), box);
  const mine = box.P.weeks, ctx = box.bpoCtx();
  assert.equal(ctx.view(ws), "posted");
  assert.equal(ctx.flags(ws).get(`1|${ws}`)[0].n, "posted");
  assert.equal(ctx.events(ws).n, "posted");
  assert.equal(box.P.weeks, mine, "the copy is back on screen afterwards");
  for (const [a, b] of [["function bpoBase(", "function bpoRange("], ["function bpoRange(", "function bpoSections("], ["function tcWeek(", "function tcAuditOf("]]) assert.doesNotMatch(cut(a, b), /P\.weeks/, `${a} asks ctx for the week`);
});

test("hours worked on a stand or event that was hidden from the schedule later still count", () => {
  const ws = "2026-12-05", shift = { 1: 8, 2: 3 };
  const box = {
    P: { weeks: new Map([[ws, { eventTimes: {} }]]), assignments: new Map() }, Rr: () => new Map(), dcAll: () => [{ kind: "extra", called: true, personnelId: 7, date: ws, hours: 6 }],
    // As in the page: new objects every time, and av leaves out what is not active.
    $t: () => ({ assignments: new Map([[1, { id: 1, active: true }], [2, { id: 2, active: false }]]) }),
    av: (d) => ({ days: [{ date: ws, on: [...d.assignments.values()].filter((a) => a.active).map((a) => a.id) }] }),
    _s: (day) => ({ onShift: true, hours: day.on.reduce((n, id) => n + shift[id], 0) })
  };
  box.Ta = () => box.av(box.$t());
  vm.runInNewContext(eventTimes() + cut("function bpeLive(fn){", "function bpeBuild(){") + cut("/* Hours come from the posted weeks", "/* Joey"), box);
  assert.deepEqual(box.Ta().days[0].on, [1], "the schedule itself still hides it");
  assert.deepEqual([...box.bpoCtx().view(ws).days[0].on], [1, 2], "Timecard and Personnel report");
  assert.equal(box.bpoShift(ws)({ id: 5 }, ws).hours, 11, "Hours by guard in the week and month reports");
  assert.equal(box.bpoShift(ws)({ id: 7 }, ws).hours, 6, "called in from a day off: the hours logged are the whole day");
  for (const a of ["function dcSections(", "function mSections("]) assert.doesNotMatch(cut(a, "inc.summary&&"), /_s\(/, `${a} counts every post`);
});

test("somebody marked inactive since keeps the paid leave they had, on the page as in the Archive", () => {
  const rule = { id: 1, active: false }, box = { Rr: () => new Map([[1, rule]]) };
  vm.runInNewContext(cut("function bpoCtx(){", "/* Joey"), box);
  assert.equal(box.bpoCtx().rules.get(1).active, true, "days off and leave are read as for everybody");
  const people = [["a", { active: true }], ["b", { active: false, vacH: 8 }], ["c", { active: false, worked: 4 }], ["d", { active: false }]];
  const all = { P: { personnel: new Map(people) }, yr: () => 0, bpoRange: (_, p) => ({ p, worked: 0, vacH: 0, phH: 0, outH: 0, ...p }) };
  vm.runInNewContext(cut("function bpoPeople(", "function bpoChgText("), all);
  assert.equal(all.bpoPeople({}, "2026-12-01", "2026-12-31").length, 3, "listed when they worked or had leave, otherwise not");
});

test("the Timecard's boxes count Late in, Early out and No show logs made under the earlier names", () => {
  const box = {
    bpoCtx: () => ({ rules: new Map() }), ze: () => "", dcNum: (h) => h, tcHm: (t) => t, tcDur: (m) => `${m}m`,
    bpoRange: () => ({ days: [["Late arrival", "11 am"], ["Left early", "4 pm"], ["No call / no show", null], ["Late In", "09:20"]].map(([reason, time]) => ({ date: "2026-12-08", sh: { start: "09:00", end: "17:00", hoursPerShift: 8 }, ot: 0, changes: [{ kind: "out", reason, time }] })) }),
    Ys: (e) => { const [h, m] = e.split(":").map(Number); return h * 60 + (m || 0); }
  };
  vm.runInNewContext("var " + cut("dcOldReasons={", ",dcTimed=") + ";var " + cut("dcTo24=t=>", ",dcTo12=") + ";" + cut("function tcMin(t){", "\n") + "\n" + cut("function dcOutWhy(", "function dcOutHrs(") + cut("function tcWeek(p,ws){", "function tcAuditOf("), box);
  const T = box.tcWeek({ id: 1 }, "2026-12-05").T;
  assert.deepEqual([[...T.li], [...T.eo], [...T.nc]], [[2, 140], [1, 60], [1, 0]]);
});

test("two admins call in the same guard at the same moment: one call-in, one post, and the second admin is told", async () => {
  const { startHub } = await import("./helpers.mjs"), hub = await startHub();
  try {
    const read = async () => { const d = (await hub.admin("/store/snapshot")).body.docs.find((x) => x.collection === "weeks" && x.id === hub.week); return { seq: d.seq, data: d.data }; };
    class xe extends Error {}
    let here = 0, go; const both = new Promise((r) => (go = r)); let ids = 9000;
    // One admin's page: it hears what is new only when it asks (bpwFresh) or when the hub refuses its save. Both ask before either saves.
    const admin = async (name, slot) => {
      const P = { rawWeeks: new Map(), weeks: new Map() }; let seq = 0, first = true;
      const hear = (r) => { seq = r.seq; P.rawWeeks.set(hub.week, r.data); P.weeks.set(hub.week, r.data); }; hear(await read());
      const box = {
        P, xe, ne() {}, X() {}, wdc: {}, Q: () => name, Et: () => hub.today, De: () => ++ids, Yr: (v) => JSON.parse(JSON.stringify(v)), Lv: () => ({ by: name }), wdcUI() {}, wdcIssues: () => [], dcReasonText: () => "", Mt: async (f) => { await f(); }, bpsSeqOf: () => seq,
        bpwFresh: async () => { hear(await read()); if (first) { first = false; if (++here === 2) go(); await both; } },
        wdcRaw: (ws) => P.rawWeeks.get(ws), wdcData: () => ({ e: { assignments: new Map([[slot, { id: slot, displayName: `Stand ${slot}`, slots: [{ id: slot }] }]]), slotLimit: new Map() } }), dcAll: (ws) => Object.values(P.weeks.get(ws).dailyChanges ?? {}).filter(Boolean),
        Ca: () => true, jn: (e, a) => a.slots, Zr: () => [], Kt: (d, s) => `${d}|${s}`, wdcRowName: (a) => a.displayName, wdcEntry: (b, slotId, date, personnelId) => ({ id: ++ids, date, slotId, personnelId, locked: true, source: "manual" }),
        at: { doc: (key) => ({ update: async (data, opt) => { const r = await hub.admin(`/store/${key}`, "PATCH", { data, ...(opt ?? {}) }); if (r.status === 409) { hear({ seq: r.body.seq, data: r.body.data }); throw Object.assign(new Error("refused"), { stale: true }); } assert.equal(r.status, 200); hear(await read()); } }) }
      };
      vm.runInNewContext(cut("async function wdcOffPut(", "/* clearing the log also takes") + cut("async function wdcCommit(", "\n"), box);
      const c = { id: `in-${name}`, kind: "extra", called: true, date: hub.today, personnelId: 7777, who: "LG77", hours: 6, by: name };
      return box.wdcOffPut(hub.week, c, slot).then(() => "saved", (e) => e.message);
    };
    const said = await Promise.all([admin("BEACH1", 90001), admin("BEACH2", 90002)]), w = (await read()).data;
    assert.equal(Object.values(w.dailyChanges ?? {}).filter((c) => c?.personnelId === 7777).length, 1, "logged once");
    assert.equal(Object.values(w.entries).filter((e) => e?.personnelId === 7777).length, 1, "on one post");
    assert.deepEqual(said.sort(), ["LG77 was just put on a post or logged by someone else.", "saved"]);
  } finally { await hub.stop(); }
});

test("one ID number, one person: the second of two admins who give out the same number is refused in plain words", async () => {
  const { startHub } = await import("./helpers.mjs"), hub = await startHub();
  try {
    const add = (id, lgNumber, name, more = {}) => hub.admin(`/store/personnel/${id}`, "PUT", { data: { id, lgNumber, name, active: true, labelColor: "white", certs: [], daysOff: [], ...more } });
    const said = await Promise.all([add(880001, "LG96", "New Guard One"), add(880002, "LG96", "New Guard Two")]);
    assert.deepEqual(said.map((r) => r.status).sort(), [200, 409]);
    assert.match(said.find((r) => r.status === 409).body.error, /^LG96 already belongs to New Guard (One|Two)\. Pick another number\.$/);
    assert.equal((await add(880003, "LG97", "New Guard Three")).status, 200);
    assert.equal((await hub.admin("/store/personnel/880003", "PATCH", { data: { lgNumber: "LG96" } })).status, 409, "changing an ID to a used one");
    assert.equal((await hub.admin("/store/personnel/880003", "PATCH", { data: { certs: ["EMT"] } })).status, 200, "everything else saves as before");
    assert.equal((await add(880003, "LG97", "New Guard Three", { active: false })).status, 200, "the same person saved again");
  } finally { await hub.stop(); }
});

test("the README in the Archive's .zip says which files are from the saved copy and which are read at the download", async () => {
  const { startHub, addDays } = await import("./helpers.mjs"), hub = await startHub();
  try {
    const month = addDays(`${hub.today.slice(0, 7)}-01`, -1).slice(0, 7);
    assert.equal((await hub.admin(`/store/archive/save?month=${month}`, "POST")).status, 200);
    const readme = async (more = "") => { // README.txt is the first file
      const b = Buffer.from(await (await fetch(`${hub.base}/store/archive/zip?range=month&key=${month}${more}`, { headers: { cookie: hub.cookie } })).arrayBuffer());
      const at = 30 + b.readUInt16LE(26) + b.readUInt16LE(28), body = b.subarray(at, at + b.readUInt32LE(18));
      assert.equal(b.subarray(30, 40).toString(), "README.txt");
      return (b.readUInt16LE(8) === 8 ? inflateRawSync(body) : body).toString("utf8");
    };
    assert.match(await readme(), /overtime\.csv still has the old hours\. Press Save again for that month/);
    assert.doesNotMatch(await readme("&sets=overtime"), /Press Save again/, "only when the timecard files are in the .zip");
  } finally { await hub.stop(); }
});
