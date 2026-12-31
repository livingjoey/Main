// Somebody who has the day off and is taken off a published post in Stand changes worked no hours that day (reason "Time off").
// Run with: npm test
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { inflateRawSync } from "node:zlib";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { startHub, addDays, PIN } from "./helpers.mjs";

const page = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const cut = (a, b) => { const i = page.indexOf(a), j = page.indexOf(b, i + a.length); assert.ok(i > 0 && j > i, `${a} ... ${b} is there`); return page.slice(i, j); };
let hub;
before(async () => { hub = await startHub(); });
after(async () => { await hub?.stop(); });
const ok = (r, what) => assert.equal(r.status, 200, `${what}: ${JSON.stringify(r.body)}`);

// One line of a .csv in the week's .zip from the Archive.
async function weekRow(ws, guard) {
  const r = await fetch(`${hub.base}/store/archive/zip?range=week&key=${ws}`, { headers: { cookie: hub.cookie, "x-requested-with": "bps" } });
  assert.equal(r.status, 200);
  const buf = Buffer.from(await r.arrayBuffer());
  let end = buf.length - 22;
  while (buf.readUInt32LE(end) !== 0x06054b50) end--;
  let at = buf.readUInt32LE(end + 16);
  for (let i = 0, n = buf.readUInt16LE(end + 10); i < n; i++) {
    const len = buf.readUInt16LE(at + 28), local = buf.readUInt32LE(at + 42), size = buf.readUInt32LE(at + 20);
    if (buf.subarray(at + 46, at + 46 + len).toString() === "timecard-audit/weeks.csv") {
      const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28), body = buf.subarray(start, start + size);
      const [head, ...rows] = (buf.readUInt16LE(at + 10) === 8 ? inflateRawSync(body) : body).toString("utf8").replace(/^\uFEFF/, "").split(/\r?\n/).filter(Boolean).map((l) => l.split(","));
      const row = rows.map((c) => Object.fromEntries(head.map((h, k) => [h, c[k] ?? ""]))).find((x) => x.guard === guard);
      return { worked: Number(row?.workedH || 0), vacation: Number(row?.vacationH || 0) };
    }
    at += 46 + len + buf.readUInt16LE(at + 30) + buf.readUInt16LE(at + 32);
  }
  assert.fail("weeks.csv is in the .zip");
}

test("the Archive: taken off the post for time off counts as vacation only, every other reason as before", async () => {
  const ws = addDays(hub.week, -14), day = addDays(ws, 2);
  const stand = (await hub.admin("/store/snapshot")).body.docs.find((d) => d.collection === "assignments" && d.data.kind === "stand").data, slot = stand.slots[0].id, key = `${day}|${slot}`;
  const post = { id: 1, date: day, slotId: slot, personnelId: 1010, locked: true, source: "manual", overrideReason: null, overrideBy: null, by: "BEACH1" };
  const week = async (reason) => ok(await hub.admin(`/store/weeks/${ws}`, "PUT", { data: { status: "published", publishedAt: `${addDays(ws, -3)}T15:00:00.000Z`, publishedBy: "BEACH1", dayStatus: {}, slotCounts: {}, eventTimes: {}, entries: reason ? {} : { [key]: post }, dailyChanges: reason ? { c: { id: "c", date: day, personnelId: 1010, who: "LG10", where: "Stand 1", kind: "out", reason, time: null, details: "Vacation", by: "BEACH1", at: `${day}T12:00:00.000Z`, off: { [key]: post } } } : {} } }), `week with ${reason}`);
  await week(null);
  const shift = (await weekRow(ws, "LG10")).worked;
  assert.ok(shift > 0, "a shift on the stand counts");
  ok(await hub.admin("/store/timeoff/77001", "PUT", { data: { id: 77001, personnelId: 1010, startDate: day, endDate: day, type: "vacation", note: "", createdBy: "BEACH1" } }), "time off");
  await week("Time off");
  assert.deepEqual(await weekRow(ws, "LG10"), { worked: 0, vacation: shift });
  await week("Other");
  assert.deepEqual(await weekRow(ws, "LG10"), { worked: shift, vacation: shift }, "Other stays as it was");
  await week("No call / No show");
  assert.equal((await weekRow(ws, "LG10")).worked, 0, "No call / No show stays as it was");
  await week("Time off");
  const r = await hub.guard(`/public/schedule?id=LG10&week=${ws}`, "LG10", PIN);
  assert.equal(r.body.days.find((x) => x.date === day).status === "work", false, "the phone shows no work that day");
});

test("the page counts it the same way as the Archive", () => {
  const day = "2026-12-30", run = (reason) => {
    const box = {
      et: () => "2026-12-26", shOn: () => ({ start: "09:00", end: "17:00", hoursPerShift: 8 }), swOff: () => false, o1: () => new Set(), Na: () => 0, dcNum: (h) => Math.round(h * 100) / 100, Ys: (e) => { const [h, m] = e.split(":").map(Number); return h * 60 + (m || 0); },
      _s: () => ({ worked: true, onShift: true, hours: 8, extra: 0 }), $s: () => ({ hours: 8, extra: 0 }), Gt: () => ({ available: false, reason: "vacation" }), bpoWorks: () => true, tcMin: () => null, dcOldReasons: {},
      ctx: { view: () => ({ days: [{ date: day, assignments: [], offPosts: new Map([[1, [{ displayName: "Stand 1" }]]]) }] }), rules: new Map([[1, {}]]), events: () => ({}), flags: () => new Map(reason ? [[`1|${day}`, [{ kind: "out", reason }]]] : []) },
    };
    vm.runInNewContext(cut("function dcOutWhy(", "function dcOutHrs(") + cut("function bpEvLost(", "\n}") + "\n}\n" + cut("function bpoBase(", "function bpoWeekOf("), box);
    const d = box.bpoBase(box.ctx, { id: 1, active: true }, day);
    return [d.worked, d.vacH, d.shift, d.outH];
  };
  assert.deepEqual([run(null), run("Other"), run("No call / No show"), run("Time off")], [[8, 8, true, 0], [8, 8, true, 0], [0, 8, false, 8], [0, 8, false, 0]], "hours worked, vacation, shift, out: vacation is not counted as Out a second time");
});

test("the reason is offered only for somebody who has the day off, and picked for them", () => {
  assert.match(cut("function dcReasonHtml(){", "dc-r-cancel"), /o==="Time off"\|\|tofsWhy\(p\.pid,p\.date\)\?\["Time off"\]:\[\],\.\.\.dcReasons/);
  assert.match(cut("function dcPlace(kind,", "function dcClear("), /opt:off\?"Time off":"whole",time:"",details:off/);
});
