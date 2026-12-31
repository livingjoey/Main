// Events: the time typed for an event in Settings > Assign counts wherever no other time was set on the Schedule.
// Run with: npm test
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { inflateRawSync } from "node:zlib";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { startHub, addDays, beachToday, PIN } from "./helpers.mjs";

let hub;
before(async () => { hub = await startHub(); });
after(async () => { await hub?.stop(); });

const ok = (r, what) => assert.equal(r.status, 200, `${what}: ${JSON.stringify(r.body)}`);
let nextId = 9100;

// An event with room for five guards. `more` = its fields as Settings > Assign stores them.
async function event(name, more = {}) {
  const id = ++nextId * 100, slots = Array.from({ length: 5 }, (_, i) => ({ id: id + i + 1, name: `Guard ${i + 1}`, mode: "custom", presetId: null, rule: null }));
  ok(await hub.admin(`/store/assignments/${id}`, "PUT", { data: { id, code: `EV${id}`, kind: "extra", displayName: name, short: name, active: true, sortOrder: 900, defaultPresetId: null, openByDefault: true, minGuards: 0, startTime: null, endTime: null, slots, ...more } }), name);
  return { id, slots };
}
// A published week with these posts: [event, guard's record, day 0 = Saturday ... 6 = Friday].
async function week(ws, posts, more = {}) {
  const entries = {};
  for (const [ev, pid, i] of posts) { const date = addDays(ws, i), slot = ev.slots.find((s) => !entries[`${date}|${s.id}`]); entries[`${date}|${slot.id}`] = { id: ++nextId, date, slotId: slot.id, personnelId: pid, locked: true, source: "manual", overrideReason: null, overrideBy: null, by: "BEACH1" }; }
  ok(await hub.admin(`/store/weeks/${ws}`, "PUT", { data: { status: "published", publishedAt: "2026-01-05T15:00:00.000Z", publishedBy: "BEACH1", dayStatus: {}, slotCounts: {}, eventTimes: {}, dailyChanges: {}, ...more, entries } }), `week ${ws}`);
}
async function phoneDay(guard, ws, i) {
  const r = await hub.guard(`/public/schedule?id=${guard}&week=${ws}`, guard, PIN);
  ok(r, `${guard}'s week`);
  const d = r.body.days.find((x) => x.date === addDays(ws, i));
  return { start: d.start, end: d.end, hours: d.hours, units: d.units };
}
async function archiveHours(ws) {
  const thisMonth = beachToday().slice(0, 7);
  for (const m of new Set([ws.slice(0, 7), addDays(ws, 6).slice(0, 7)])) if (m < thisMonth) ok(await hub.admin(`/store/archive/save?month=${m}`, "POST"), `save ${m} again`);
  const r = await fetch(`${hub.base}/store/archive/zip?range=week&key=${ws}`, { headers: { cookie: hub.cookie, "x-requested-with": "bps" } });
  assert.equal(r.status, 200);
  const buf = Buffer.from(await r.arrayBuffer());
  const csv = (name) => {
    let end = buf.length - 22;
    while (buf.readUInt32LE(end) !== 0x06054b50) end--;
    let at = buf.readUInt32LE(end + 16);
    for (let i = 0, n = buf.readUInt16LE(end + 10); i < n; i++) {
      const len = buf.readUInt16LE(at + 28), local = buf.readUInt32LE(at + 42), size = buf.readUInt32LE(at + 20);
      if (buf.subarray(at + 46, at + 46 + len).toString() === name) {
        const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28), body = buf.subarray(start, start + size);
        const [head, ...rows] = (buf.readUInt16LE(at + 10) === 8 ? inflateRawSync(body) : body).toString("utf8").replace(/^\uFEFF/, "").split(/\r?\n/).filter(Boolean).map((l) => l.split(","));
        return rows.map((c) => Object.fromEntries(head.map((h, k) => [h, c[k] ?? ""])));
      }
      at += 46 + len + buf.readUInt16LE(at + 30) + buf.readUInt16LE(at + 32);
    }
    assert.fail(`${name} is in the .zip`);
  };
  const weeks = csv("timecard-audit/weeks.csv"), ot = csv("overtime.csv");
  return (guard) => {
    const w = weeks.find((x) => x.guard === guard), sum = Math.round(ot.filter((x) => x.guard === guard).reduce((s, x) => s + Number(x.workedH || 0), 0) * 100) / 100;
    assert.equal(sum, Number(w?.workedH || 0), `${guard}: overtime.csv and weeks.csv agree`);
    return Number(w?.workedH || 0);
  };
}

test("an event's time from Settings > Assign counts until another one is set on the Schedule", async () => {
  const ws = addDays(hub.week, -7);
  const morning = await event("Junior Guards", { startTime: "09:00", endTime: "12:00" }), moved = await event("Moved Event", { startTime: "09:00", endTime: "12:00" });
  const night = await event("Night Watch", { startTime: "20:00", endTime: "01:00" }), none = await event("Beach Cleanup"), half = await event("Half Typed", { startTime: "09:00" });
  const [a, b, c, d, e] = [1010, 1020, 1030, 1001, 1002];
  await week(ws, [[morning, a, 2], [moved, b, 2], [night, c, 2], [none, d, 2], [half, e, 2]], { eventTimes: { [`${moved.id}|${addDays(ws, 2)}`]: { start: "10:00", end: "15:00" } } });
  assert.deepEqual(await phoneDay("LG10", ws, 2), { start: "0900", end: "1200", hours: 3, units: ["Junior Guards \u00b7 0900\u20131200"] });
  assert.deepEqual(await phoneDay("LG20", ws, 2), { start: "1000", end: "1500", hours: 5, units: ["Moved Event \u00b7 1000\u20131500"] }, "the Schedule's own time counts");
  assert.deepEqual(await phoneDay("LG30", ws, 2), { start: "2000", end: "0100", hours: 5, units: ["Night Watch \u00b7 2000\u20130100"] }, "past midnight");
  assert.deepEqual(await phoneDay("B1", ws, 2), { start: null, end: null, hours: 0, units: ["Beach Cleanup"] }, "no time anywhere");
  assert.deepEqual(await phoneDay("B2", ws, 2), { start: null, end: null, hours: 0, units: ["Half Typed"] }, "a start without an end is no time");
  const h = await archiveHours(ws);
  assert.deepEqual(["LG10", "LG20", "LG30", "B1", "B2"].map(h), [3, 5, 5, 0, 0], "the Archive counts the same hours");
  const all = await hub.guard(`/public/week?week=${ws}`, "LG10", PIN);
  ok(all, "All Week");
  const names = JSON.stringify(all.body.grid.days.find((x) => x.date === addDays(ws, 2)).cells);
  assert.match(names, /Junior Guards \u00b7 0900\u20131200/);
  assert.match(names, /Moved Event \u00b7 1000\u20131500/);
});

test("a published week keeps the event time it went out with when Settings > Assign changes later", async () => {
  const ws = addDays(hub.week, -14);
  const was = [{ until: "2026-01-10T15:00:00.000Z", start: "09:00", end: "12:00" }, { until: "2026-01-20T15:00:00.000Z", start: "09:00", end: "13:00" }];
  const ev = await event("Changed Event", { startTime: "09:00", endTime: "14:00", timeWas: was });
  const hours = async (publishedAt) => { await week(ws, [[ev, 1010, 3]], { publishedAt }); return [(await phoneDay("LG10", ws, 3)).hours, (await archiveHours(ws))("LG10")]; };
  assert.deepEqual(await hours("2026-01-05T15:00:00.000Z"), [3, 3], "published before both changes");
  assert.deepEqual(await hours("2026-01-15T15:00:00.000Z"), [4, 4], "published between them");
  assert.deepEqual(await hours("2026-01-25T15:00:00.000Z"), [5, 5], "published after them");
});

test("a guard called in without a post sees the day on My Week, with the hours that were logged", async () => {
  const ws = addDays(hub.week, -21), log = (id, i, more) => ({ [id]: { id, date: addDays(ws, i), personnelId: 1030, who: "LG30", where: "Day off", kind: "extra", reason: "Called in", from: "10:00", to: "16:00", hours: 6, time: null, details: null, called: true, by: "BEACH1", at: `${addDays(ws, i)}T14:00:00.000Z`, ...more } });
  await week(ws, [], { dailyChanges: { ...log("c1", 2), ...log("c2", 3), ...log("s3", 3, { kind: "out", reason: null, whole: true, hours: 8, called: false }), ...log("x4", 4, { called: false, reason: "Late Out" }) } });
  assert.deepEqual(await phoneDay("LG30", ws, 2), { start: "1000", end: "1600", hours: 6, units: ["Called in"] });
  const r = await hub.guard(`/public/schedule?id=LG30&week=${ws}`, "LG30", PIN), by = Object.fromEntries(r.body.days.map((d) => [d.date, d.status]));
  assert.equal(by[addDays(ws, 2)], "work");
  assert.equal(by[addDays(ws, 3)], "off", "called in, then out for the whole shift");
  assert.equal(by[addDays(ws, 4)], "off", "extra time that is not a call-in changes nothing");
  assert.equal(r.body.totalHours, 6, "the week's total counts it");
  assert.equal((await archiveHours(ws))("LG30"), 18, "the Archive counts every log as before: three of 6 h");
});

test("the page and the server read an event's time by the same rule", () => {
  const read = (name) => readFileSync(new URL("../" + name, import.meta.url), "utf8");
  const cut = (text, a, b) => { const i = text.indexOf(a), j = text.indexOf(b, i); assert.ok(i > 0 && j > i, `${a} ... ${b} is there`); return text.slice(i, j); };
  const box = { P: { assignments: new Map(), weeks: new Map() }, ze: addDays, addDays, ll: beachToday };
  vm.runInNewContext(cut(read("index.html"), "function bpEvAsg(", "function bpEvSaid(") + cut(read("server.mjs"), "function evTimeOf(", "function personalWeek("), box);
  const day = "2026-12-09", nine = { id: 1, kind: "extra", startTime: "09:00", endTime: "12:00" }, later = { ...nine, endTime: "14:00", timeWas: [{ until: "2026-12-08T22:00:00.000Z", start: "09:00", end: "12:00" }] };
  const pub = (publishedAt, eventTimes) => ({ status: "published", publishedAt, eventTimes }), T = (start, end) => ({ start, end });
  const cases = [
    ["Assign only", pub("2026-12-04T12:00:00.000Z"), nine, T("09:00", "12:00")],
    ["the Schedule's time wins", pub("2026-12-04T12:00:00.000Z", { [`1|${day}`]: T("10:00", "15:00") }), nine, T("10:00", "15:00")],
    ["whole shift wins", { status: "draft", eventTimes: { [`1|${day}`]: { start: "", end: "", whole: true } } }, nine, { start: "", end: "", whole: true }],
    ["cleared on the Schedule", { status: "draft", eventTimes: { [`1|${day}`]: null } }, nine, T("09:00", "12:00")],
    ["another day's time does not count", { status: "draft", eventTimes: { "1|2026-12-08": T("10:00", "15:00") } }, nine, T("09:00", "12:00")],
    ["published before the change", pub("2026-12-04T12:00:00.000Z"), later, T("09:00", "12:00")],
    ["published after the change", pub("2026-12-11T12:00:00.000Z"), later, T("09:00", "14:00")],
    ["not published", { status: "draft" }, later, T("09:00", "14:00")],
    ["only a start", { status: "draft" }, { ...nine, endTime: null }, null],
    ["start and end the same", { status: "draft" }, { ...nine, endTime: "09:00" }, null],
    ["a stand's shift times are not an event's", { status: "draft" }, { ...nine, kind: "stand" }, null],
    ["no week yet", undefined, nine, T("09:00", "12:00")]
  ];
  const plain = (x) => JSON.parse(JSON.stringify(x));
  for (const [what, w, a, want] of cases) {
    assert.deepEqual(plain(box.evTimeOf(w, a, day)), want, `${what}: server`);
    assert.deepEqual(plain(box.bpEvTime(w, a, day)), want, `${what}: page`);
  }
  // Settings > Assign: a week that is out keeps the old time; a time corrected right after it was typed is not kept.
  const old = { ...nine, timeAt: "2026-01-02T12:00:00.000Z" }, fresh = { ...nine, timeAt: new Date(Date.now() - 6e4).toISOString() };
  box.bpEvSet(old, "endTime", "13:00"), box.bpEvSet(fresh, "endTime", "13:00");
  assert.deepEqual([old.endTime, plain(old.timeWas).map((x) => [x.start, x.end])], ["13:00", [["09:00", "12:00"]]]);
  assert.deepEqual([fresh.endTime, fresh.timeWas], ["13:00", undefined]);
  box.P.weeks.set("2026-12-05", pub(new Date(Date.now() - 1e4).toISOString()));
  const out = { ...nine, timeAt: new Date(Date.now() - 6e4).toISOString() };
  box.bpEvSet(out, "endTime", "13:00");
  assert.equal(out.timeWas.length, 1, "a week was published since: it keeps its time");
});
