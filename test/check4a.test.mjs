// A second look at batch 4: hours of events on days with a log, and alerts at the moment the hub is restarted.
// Run with: npm test
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { inflateRawSync } from "node:zlib";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { createServer, request } from "node:http";
import { createECDH, randomBytes } from "node:crypto";
import { startHub, addDays, PIN } from "./helpers.mjs";

let hub;
before(async () => { hub = await startHub(); });
after(async () => { await hub?.stop(); });
const ok = (r, what) => assert.equal(r.status, 200, `${what}: ${JSON.stringify(r.body)}`);
const read = (name) => readFileSync(new URL("../" + name, import.meta.url), "utf8");
const cut = (text, a, b) => { const i = text.indexOf(a), j = text.indexOf(b, i); assert.ok(i > 0 && j > i, `${a} ... ${b} is there`); return text.slice(i, j); };

// One day: [what, the event's times, on a stand too, the day's log, hours worked by hand, put back on the posts after the log]. The stand's shift is 9 to 17, 8 hours.
const EVE = [["18:00", "21:00"]], GONE = (whole, from, to, hours) => ({ kind: "out", reason: null, whole, from, to, hours }), OUT = (reason, time = null) => ({ kind: "out", reason, time }), MORE = (from, to, hours) => ({ kind: "extra", reason: "Late Out", from, to, hours });
const DAYS = [
  ["no log", EVE, true, null, 11],
  ["out the whole day", EVE, true, GONE(true, null, null, 8), 0],
  ["out the whole day, a long event only", [["08:00", "20:00"]], false, GONE(true, null, null, 8), 0],
  ["did not come", EVE, true, OUT("No call / No show"), 0],
  ["did not come, under the older name", EVE, true, OUT("No call / no show"), 0],
  ["has the day off, taken off the posts", EVE, true, OUT("Time off"), 0],
  ["left at 4 PM", EVE, true, OUT("Early Out", "4:00 PM"), 7],
  ["left the event at 7 PM", EVE, true, OUT("Early Out", "7:00 PM"), 9],
  ["went home at 1 PM", EVE, true, GONE(false, "13:00", "17:00", 4), 4],
  ["out from 9 to 11, back after that", EVE, true, GONE(false, "09:00", "11:00", 2), 9],
  ["out for 4 hours, no clock time", EVE, true, GONE(false, null, null, 4), 4],
  ["out for 4 hours, no clock time, put back on the event", EVE, true, GONE(false, null, null, 4), 7, true],
  ["an event before the shift, then out from 1 PM", [["07:00", "09:00"]], true, GONE(false, "13:00", "17:00", 4), 6],
  ["an event before the shift, came at 10", [["07:00", "09:00"]], true, OUT("Late In", "10:00 AM"), 7],
  ["a night event, left at 5 PM", [["20:00", "01:00"]], true, OUT("Early Out", "5:00 PM"), 8],
  ["only an event, out for its last hour", [["09:00", "12:00"]], false, GONE(false, "11:00", "12:00", 1), 2],
  ["extra time logged for the event", EVE, true, MORE("18:00", "21:00", 3), 11],
  ["extra time from the shift to the event's end", EVE, true, MORE("17:00", "21:00", 4), 12],
  ["extra time logged for the event, no stand", EVE, false, MORE("18:00", "21:00", 3), 3],
  ["extra time for a night event", [["20:00", "01:00"]], true, MORE("20:00", "01:00", 5), 13],
  ["extra time before the shift, the event after it", EVE, true, MORE("08:00", "09:00", 1), 12],
  ["extra time without a clock time", EVE, true, MORE(null, null, 1), 12],
  ["another reason: nothing is taken off", EVE, true, OUT("Other"), 11]
];

test("an event's hours do not count for a guard who was away, nor twice with extra time: Archive", async () => {
  const ws = addDays(hub.week, -7), entries = {}, dailyChanges = {}, want = {};
  for (const [i, [what, times, stand, log, hours, back]] of DAYS.entries()) {
    const id = 6001 + i, lg = `LG${201 + i}`, date = addDays(ws, 3), posts = stand ? [90000 + i] : [];
    ok(await hub.admin(`/store/personnel/${id}`, "PUT", { data: { id, lgNumber: lg, name: `Test Guard ${lg}`, active: true, labelColor: "white", certs: ["BASIC"], daysOff: [] } }), what);
    for (const [k, [startTime, endTime]] of times.entries()) { const a = 70000 + i * 10 + k; posts.push(a * 10); ok(await hub.admin(`/store/assignments/${a}`, "PUT", { data: { id: a, code: `EV${a}`, kind: "extra", displayName: `Event ${a}`, active: true, sortOrder: 900, openByDefault: true, minGuards: 0, startTime, endTime, slots: [{ id: a * 10, name: "Guard 1", mode: "custom", presetId: null, rule: null }] } }), what); }
    // out: the page takes the guard off the posts of the day and keeps them in the log
    const mine = Object.fromEntries(posts.map((slotId, k) => [`${date}|${slotId}`, { id: id * 100 + k, date, slotId, personnelId: id, locked: true, source: "manual" }])), off = log && log.kind !== "extra" && !back;
    if (!off) Object.assign(entries, mine);
    if (log) dailyChanges[`c${i}`] = { id: `c${i}`, date, personnelId: id, who: lg, by: "BEACH1", at: `${date}T18:00:00.000Z`, ...log, ...(off ? { off: mine } : {}) };
    want[lg] = [what, hours];
  }
  ok(await hub.admin("/store/assignments/2099", "PUT", { data: { id: 2099, code: "STAND-9", kind: "stand", displayName: "Stand 9", active: true, sortOrder: 90, openByDefault: true, startTime: null, endTime: null, minGuards: 1, slots: DAYS.map((_, i) => ({ id: 90000 + i, name: `Slot ${i + 1}`, mode: "default", presetId: null, rule: null })) } }), "stand");
  ok(await hub.admin(`/store/weeks/${ws}`, "PUT", { data: { status: "published", publishedAt: `${ws}T12:00:00.000Z`, publishedBy: "BEACH1", dayStatus: {}, slotCounts: {}, eventTimes: {}, entries, dailyChanges } }), "week");
  const r = await fetch(`${hub.base}/store/archive/zip?range=week&key=${ws}`, { headers: { cookie: hub.cookie, "x-requested-with": "bps" } });
  assert.equal(r.status, 200);
  const rows = csvIn(Buffer.from(await r.arrayBuffer()), "timecard-audit/weeks.csv");
  assert.deepEqual(DAYS.map((d, i) => [d[0], Number(rows.find((x) => x.guard === `LG${201 + i}`)?.workedH ?? 0)]), DAYS.map((d) => [d[0], d[4]]));
});

test("the Timecard page counts the same hours", () => {
  const page = read("index.html"), pid = 1, date = "2026-12-09", ws = "2026-12-05";
  for (const [what, times, stand, log, hours, back] of DAYS) {
    const asg = [...stand ? [{ assignmentId: 1, kind: "stand", displayName: "Stand 1" }] : [], ...times.map((_, k) => ({ assignmentId: 10 + k, kind: "extra", displayName: "Event" }))], off = log && log.kind !== "extra" && !back;
    const day = { date, assignments: off ? [] : asg.map((a) => ({ ...a, slots: [{ entry: { personnelId: pid } }] })), offPosts: new Map(off ? [[pid, asg]] : []) };
    const box = { $t: () => 0, av: () => ({ days: [day] }), et: () => ws, shOn: () => ({ start: "09:00", end: "17:00", hoursPerShift: 8 }), dcNum: (h) => Math.round((Number(h) || 0) * 100) / 100, swOff: () => false, o1: () => new Set(), Na: () => 0, Gt: () => ({ reason: null }), Ys: (e) => { const [h, m] = e.split(":").map(Number); return h * 60 + (m || 0); }, tv: (e) => Math.round(e * 4) / 4, dcOldReasons: { "Late arrival": "Late In", "Left early": "Early Out", "No call / no show": "No call / No show" }, P: { assignments: new Map(), weeks: new Map() }, ze: addDays };
    vm.runInNewContext(["function dcTo24", "dcTo24="].some((x) => page.includes(x)) ? cut(page, "dcTo24=t=>", ",dcTo12").replace(/^/, "var ") : "", box);
    vm.runInNewContext(cut(page, "function tcMin(", "\nfunction tcDur") + cut(page, "function bpEvAsg(", "// A new time in Settings > Assign") + cut(page, "function $s(", "function yr(") + cut(page, "function _s(", "var qi=null") + cut(page, "function dcOutWhy(", "\nfunction dcHp(") + cut(page, "function bpoWorks(", "\nfunction bpoWeekOf("), box);
    const ev = Object.fromEntries(times.map(([start, end], k) => [`${10 + k}|${date}`, { start, end }]));
    const ctx = { view: () => ({ days: [day] }), rules: new Map([[pid, { timeOff: [] }]]), events: () => ev, flags: () => new Map(log ? [[`${pid}|${date}`, [{ date, personnelId: pid, ...log, ...(off ? { off: {} } : {}) }]]] : []) };
    assert.equal(box.bpoBase(ctx, { id: pid, active: true }, date).worked, hours, what);
  }
});

test("a new event time in Settings > Assign never moves into days that were over, also when their week is corrected later", async () => {
  const ws = addDays(hub.week, -14), day = addDays(ws, 3), next = addDays(ws, 5), id = 70900;
  // 9 to 12 until the evening of the day after `day`, 9 to 14 from then on. The week was corrected (Replace) long after that.
  const ev = { id, code: `EV${id}`, kind: "extra", displayName: "Changed Event", active: true, sortOrder: 900, openByDefault: true, minGuards: 0, startTime: "09:00", endTime: "14:00", timeWas: [{ until: `${addDays(day, 1)}T22:00:00.000Z`, start: "09:00", end: "12:00" }], slots: [{ id: id * 10, name: "Guard 1", mode: "custom", presetId: null, rule: null }] };
  const post = (date, n) => [`${date}|${id * 10}`, { id: n, date, slotId: id * 10, personnelId: 1010, locked: true, source: "manual" }];
  const w = { status: "published", publishedAt: `${addDays(ws, 10)}T15:00:00.000Z`, publishedBy: "BEACH1", dayStatus: {}, slotCounts: {}, eventTimes: {}, dailyChanges: {}, entries: Object.fromEntries([post(day, 1), post(next, 2)]) };
  ok(await hub.admin(`/store/assignments/${id}`, "PUT", { data: ev }), "event"); ok(await hub.admin(`/store/weeks/${ws}`, "PUT", { data: w }), "week");
  const r = await hub.guard(`/public/schedule?id=LG10&week=${ws}`, "LG10", PIN), h = (d) => r.body.days.find((x) => x.date === d).hours;
  assert.deepEqual([h(day), h(next)], [3, 5], "the phone: the old time on the day that was over, the new one after that");
  const box = { P: { assignments: new Map(), weeks: new Map() }, ze: addDays };
  vm.runInNewContext(cut(read("index.html"), "function bpEvAsg(", "function bpEvTimes("), box);
  assert.deepEqual([box.bpEvTime(w, ev, day).end, box.bpEvTime(w, ev, next).end, box.bpEvTime({ ...w, status: "draft", publishedAt: null }, ev, day).end], ["12:00", "14:00", "12:00"], "the page: the same, and in Edit mode too");
});

test("a restart loses no alert: one on its way is finished, one that waits for its second try goes out first", async () => {
  // LG10's push service is slow, LG20's is busy at the first try, LG30's never answers
  const tries = { LG10: 0, LG20: 0, LG30: 0 }, taken = { LG10: 0, LG20: 0, LG30: 0 }, wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const push = createServer((req, res) => {
    const lg = req.url.slice(6), n = ++tries[lg];
    req.resume().on("end", async () => {
      if (lg === "LG30") return;
      if (lg === "LG20" && n === 1) { res.writeHead(503); return res.end(); }
      await wait(900);
      if (!res.destroyed) taken[lg]++, res.writeHead(201), res.end();
    });
  });
  await new Promise((r) => push.listen(0, "127.0.0.1", r));
  const h = await startHub({ PUSH_TEST_HOSTS: "127.0.0.1" });
  try {
    for (const lg of Object.keys(tries)) ok(await h.guard("/public/push/subscribe", lg, PIN, { method: "POST", body: { sub: { endpoint: `http://127.0.0.1:${push.address().port}/push/${lg}`, keys: { p256dh: createECDH("prime256v1").generateKeys().toString("base64url"), auth: randomBytes(16).toString("base64url") } }, device: "Android", prefs: {} } }), lg);
    const week = structuredClone(h.docs.find((d) => d.collection === "weeks").data);
    ok(await h.admin(`/store/weeks/${h.week}`, "PUT", { data: { ...week, status: "draft" } }), "nobody is ruled out: everybody is alerted");
    // The admin's page waits for the push services; it is closed again before the restart. A plain request on a connection of its
    // own: fetch opens a new, silent one after an abort, and the hub gives such a connection 15 seconds.
    const sender = request(`${h.base}/store/push/message`, { method: "POST", agent: false, headers: { cookie: h.cookie, "content-type": "application/json", "x-requested-with": "bps" } });
    sender.on("error", () => {}), sender.end(JSON.stringify({ to: "all", text: "Red flags today" }));
    await wait(400);
    assert.deepEqual([tries, taken], [{ LG10: 1, LG20: 1, LG30: 1 }, { LG10: 0, LG20: 0, LG30: 0 }], "all on their way");
    sender.destroy();
    await wait(100); // the hub sees that page go away before it is asked to stop
  } finally { await h.stop(); push.closeAllConnections(); push.close(); }
  assert.deepEqual([tries.LG10, taken.LG10], [1, 1], "the slow one was finished, and not sent twice");
  assert.deepEqual([tries.LG20, taken.LG20], [2, 1], "the second try went out before the hub stopped");
});

function csvIn(buf, name) {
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
}
