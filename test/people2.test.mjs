// People, hours and training, second round: paid leave on days off, ID numbers, training entries, kit checks.
// Run with: npm test
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { inflateRawSync } from "node:zlib";
import { readFileSync } from "node:fs";
import { startHub, addDays, beachToday, PIN } from "./helpers.mjs";

let hub;
before(async () => { hub = await startHub(); });
after(async () => { await hub?.stop(); });

const page = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const ok = (r, what) => assert.equal(r.status, 200, `${what}: ${JSON.stringify(r.body)}`);

// ---------- Paid leave counts hours only on days the person would have worked ----------
const lastWeek = () => addDays(hub.week, -7);
const day = (n) => addDays(lastWeek(), n); // 0 = Saturday ... 6 = Friday
let nextId = 7000;
async function csvFile(name) {
  const thisMonth = beachToday().slice(0, 7);
  for (const m of new Set([day(0).slice(0, 7), day(6).slice(0, 7)])) if (m < thisMonth) ok(await hub.admin(`/store/archive/save?month=${m}`, "POST"), `save ${m} again`);
  const r = await fetch(`${hub.base}/store/archive/zip?range=week&key=${lastWeek()}&pay=1`, { headers: { cookie: hub.cookie, "x-requested-with": "bps" } });
  assert.equal(r.status, 200);
  const buf = Buffer.from(await r.arrayBuffer());
  let end = buf.length - 22;
  while (buf.readUInt32LE(end) !== 0x06054b50) end--;
  let at = buf.readUInt32LE(end + 16);
  for (let i = 0, n = buf.readUInt16LE(end + 10); i < n; i++) {
    const len = buf.readUInt16LE(at + 28), local = buf.readUInt32LE(at + 42), size = buf.readUInt32LE(at + 20);
    if (buf.subarray(at + 46, at + 46 + len).toString() === name) {
      const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28), body = buf.subarray(start, start + size);
      const text = (buf.readUInt16LE(at + 10) === 8 ? inflateRawSync(body) : body).toString("utf8").replace(/^\uFEFF/, "");
      const [head, ...rows] = text.split(/\r?\n/).filter(Boolean).map((l) => l.split(","));
      return rows.map((c) => Object.fromEntries(head.map((h, k) => [h, c[k] ?? ""])));
    }
    at += 46 + len + buf.readUInt16LE(at + 30) + buf.readUInt16LE(at + 32);
  }
  assert.fail(`${name} is in the .zip`);
}
async function weekOf(guard) {
  const w = (await csvFile("timecard-audit/weeks.csv")).find((r) => r.guard === guard), o = (await csvFile("overtime.csv")).filter((r) => r.guard === guard);
  const sum = (k) => Math.round(o.reduce((s, r) => s + Number(r[k] || 0), 0) * 100) / 100;
  assert.equal(sum("workedH"), Number(w.workedH), "overtime.csv and weeks.csv agree on hours worked");
  assert.equal(sum("otH"), Number(w.otH), "overtime.csv and weeks.csv agree on overtime");
  return { worked: Number(w.workedH), ot: Number(w.otH), paid: sum("otPaid"), vacation: Number(w.vacationH), holiday: Number(w.personalHolidayH), comp: Number(w.compH), sick: Number(w.sickH) };
}
const none = { worked: 0, ot: 0, paid: 0, vacation: 0, holiday: 0, comp: 0, sick: 0 };
const leave = async (pid, type, from, to = from) => { const id = ++nextId; ok(await hub.admin(`/store/timeoff/${id}`, "PUT", { data: { id, personnelId: pid, startDate: day(from), endDate: day(to), type, note: "", createdBy: "BEACH1" } }), `${type}`); return id; };
const person = async (pid, patch) => ok(await hub.admin(`/store/personnel/${pid}`, "PATCH", { data: { hourlyRate: 20, ...patch } }), `person ${pid}`);

test("a week of vacation counts the working days, not the days off", async () => {
  await person(1010, { daysOff: [5, 6] });
  await leave(1010, "vacation", 0, 6);
  assert.deepEqual(await weekOf("LG10"), { ...none, vacation: 40 });
  const off = (await csvFile("timecard-audit/days.csv")).filter((r) => r.guard === "LG10" && r.vacationH === "");
  assert.deepEqual(off.map((r) => [r.date, r.other]), [[day(5), "Vacation on a day off (no hours)"], [day(6), "Vacation on a day off (no hours)"]], "the days off keep a note");
});

test("days off that change every week: the days off of that week count, not the usual ones", async () => {
  await person(1001, { daysOff: [1, 2, 3], daysOffCycle: [[1, 2, 3], [4, 5, 6, 0]], cycleStart: day(-7) });
  await leave(1001, "vacation", 0, 6);
  assert.deepEqual(await weekOf("B1"), { ...none, vacation: 30 }, "Sunday, Monday and Tuesday, 10 h each");
});

test("comp time on days off is no overtime; an extra day in that week counts", async () => {
  await person(1020, { daysOff: [0, 1] });
  await leave(1020, "comp", 0, 6);
  assert.deepEqual(await weekOf("LG20"), { ...none, worked: 40, comp: 40 });
  const extra = await leave(1020, "extra_workday", 1);
  assert.deepEqual(await weekOf("LG20"), { ...none, worked: 48, ot: 8, paid: 240, comp: 48 });
  // They came in on that extra day: the shift counts, and no comp time is used for it.
  const entries = { [`${day(1)}|3001`]: { id: ++nextId, date: day(1), slotId: 3001, personnelId: 1020, locked: true, source: "manual", overrideReason: null, overrideBy: null, by: "BEACH1" } };
  ok(await hub.admin(`/store/weeks/${lastWeek()}`, "PUT", { data: { status: "published", publishedAt: new Date().toISOString(), publishedBy: "BEACH1", entries, dailyChanges: {}, dayStatus: {}, slotCounts: {} } }), "last week");
  assert.deepEqual(await weekOf("LG20"), { ...none, worked: 48, ot: 8, paid: 240, comp: 40 });
  ok(await hub.admin(`/store/timeoff/${extra}`, "DELETE"), "extra day removed");
});

test("a personal holiday on a day off uses no hours; on a day taken over in a swap it does", async () => {
  await person(1030, { daysOff: [2, 3] });
  await leave(1030, "leave", 2);
  assert.deepEqual(await weekOf("LG30"), none);
  await leave(1030, "swap_in", 2);
  assert.deepEqual(await weekOf("LG30"), { ...none, holiday: 8 });
});

test("sick hours: none on a day off, the shift on a working day or on a day they were posted", async () => {
  await person(1002, { daysOff: [0, 1, 2] });
  const sick = (n) => { const id = String(++nextId); return [id, { id, date: day(n), personnelId: 1002, kind: "sick", reason: null, time: null, details: null, by: "BEACH1", at: new Date().toISOString() }]; };
  const entries = { [`${day(2)}|3005`]: { id: ++nextId, date: day(2), slotId: 3005, personnelId: 1002, locked: true, source: "manual", overrideReason: null, overrideBy: null, by: "BEACH1" } };
  ok(await hub.admin(`/store/weeks/${lastWeek()}`, "PUT", { data: { status: "published", publishedAt: new Date().toISOString(), publishedBy: "BEACH1", entries, dailyChanges: Object.fromEntries([sick(0), sick(2), sick(4)]), dayStatus: {}, slotCounts: {} } }), "last week");
  assert.deepEqual(await weekOf("B2"), { ...none, sick: 20 }, "Saturday is a day off; Monday was a post on a day off; Wednesday is a working day");
});

test("no days off set: every day counts, as before", async () => {
  await person(1010, { daysOff: [] });
  assert.deepEqual(await weekOf("LG10"), { ...none, vacation: 56 });
});

test("the page follows the same rule for leave as the Archive", () => {
  const src = /function bpoWorks\(rp,date,off,posted\)\{.*\}\n/.exec(page);
  assert.ok(src, "the page has bpoWorks");
  const works = new Function(`${src[0]};return bpoWorks`)();
  const rp = (...types) => ({ timeOff: types.map((type) => ({ type, startDate: "2026-12-19", endDate: "2026-12-25" })) });
  const D = "2026-12-20";
  assert.equal(works(rp("vacation"), D, false, false), true, "a working day");
  assert.equal(works(rp("vacation"), D, true, false), false, "a day off");
  assert.equal(works(rp("comp", "extra_workday"), D, true, false), true, "an extra day");
  assert.equal(works(rp("comp", "extra_workday"), D, true, true), false, "an extra day they were posted on");
  assert.equal(works(rp("comp", "extra_workday", "swap_off"), D, true, false), false, "swapped out of the extra day");
  assert.equal(works(null, D, false, false), true, "nothing known about the person");
});

// ---------- ID numbers with a zero in front ----------
test("a person saved with a zero in front can sign in with either spelling, and the plain number wins", async () => {
  const add = async (id, lgNumber) => {
    ok(await hub.admin(`/store/personnel/${id}`, "PUT", { data: { id, lgNumber, name: `Test ${lgNumber}`, active: true, labelColor: "white", certs: ["BASIC"], daysOff: [] } }), lgNumber);
    ok(await hub.admin(`/store/guard-pins/${id}/assign`, "POST", { pin: PIN, official: true }), `PIN for ${lgNumber}`);
  };
  await add(1077, "LG077");
  for (const typed of ["LG077", "LG77", "77"]) {
    const r = await hub.guard(`/public/schedule?id=${typed}`, typed, PIN);
    assert.equal(r.status, 200, `signs in as ${typed}: ${JSON.stringify(r.body)}`);
    assert.equal(r.body.found, true, `the week is found for ${typed}`);
    assert.equal(r.body.id, "LG077");
  }
  await add(1078, "LG77");
  const r = await hub.guard("/public/schedule?id=LG77", "LG77", PIN);
  assert.equal(r.body.id, "LG77", "LG77 is the person saved as LG77");
});

// ---------- Points stay as they were logged ----------
test("taking a workout off the list keeps the points, the category and the name it was logged with", async () => {
  const type = (id, cat, name, points) => ({ id, cat, name, desc: "", points, max: 10 });
  const list = (types) => hub.admin("/store/config/training", "PUT", { data: { enabled: true, required: 40, types } });
  ok(await list([type("run1", "land", "Run 1 mile", 2), type("pad1", "paddle", "Test paddle", 3)]), "the list");
  for (const workout of ["run1", "pad1", "pad1"]) ok(await hub.guard("/public/training/log", "LG10", PIN, { method: "POST", body: { id: "LG10", workout } }), workout);
  ok(await list([type("run1", "land", "Run 1 mile", 9)]), "one workout off the list, the other worth more now");
  const me = await hub.guard("/public/training?id=LG10", "LG10", PIN);
  assert.deepEqual(me.body.earned, { run1: 2, pad1: 6 });
  assert.deepEqual(me.body.gone, [{ workout: "pad1", cat: "paddle", name: "Test paddle" }]);
  const mine = (await hub.guard("/public/training/history?id=LG10", "LG10", PIN)).body.entries.filter((e) => e.workout === "pad1");
  assert.deepEqual(mine.map((e) => [e.cat, e.name, e.points]), [["paddle", "Test paddle", 3], ["paddle", "Test paddle", 3]]);
  const today = beachToday(), ledger = await hub.admin(`/store/training/logs?from=${today}&to=${today}`);
  assert.deepEqual(ledger.body.physical.filter((r) => r.workout === "pad1").map((r) => [r.guard, r.cat, r.name, r.points]), [["LG10", "paddle", "Test paddle", 3], ["LG10", "paddle", "Test paddle", 3]]);
});

// ---------- Undo in the Master Training Log ----------
test("the guard's training list says how long a log can still be undone, and Undo removes that log only", async () => {
  const id = "LG20", post = (path, body) => hub.guard(`/public/training/${path}`, id, PIN, { method: "POST", body: { id, ...body } });
  ok(await post("log", { workout: "run1" }), "a run");
  ok(await post("log", { workout: "run1" }), "the same run by mistake");
  ok(await post("skill", { kind: "rescue", options: ["Board"], start: "09:00", end: "10:00" }), "a rescue drill");
  const list = async () => (await hub.guard(`/public/training/history?id=${id}`, id, PIN)).body.entries;
  const l = await list();
  assert.equal(l.length, 3);
  for (const e of l) assert.ok(e.undoS > 840 && e.undoS <= 900, `${e.kind}: ${e.undoS} seconds left`);
  const skill = l.find((e) => e.kind === "skill"), run = l.find((e) => e.kind === "physical");
  assert.deepEqual((await post("undo", { logId: skill.id, skill: true })).body.skills, {});
  assert.deepEqual((await post("undo", { logId: run.id })).body.earned, { run1: 9 });
  assert.deepEqual((await list()).map((e) => [e.kind, e.id]), l.filter((e) => e.kind === "physical" && e.id !== run.id).map((e) => [e.kind, e.id]));
  assert.equal((await hub.guard("/public/training/undo", "LG30", PIN, { method: "POST", body: { id: "LG30", logId: (await list())[0].id } })).status, 409, "nobody else can take it back");
});

// ---------- The trauma and airway kit windows ----------
test("two admins in the same kit: each one's changes to the item list stay", async () => {
  const { readFileSync } = await import("node:fs"), { default: vm } = await import("node:vm");
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8"), cut = (a, b) => html.slice(html.indexOf(a), html.indexOf(b));
  const fn = /function tkOver\([\s\S]*?\n\}/.exec(html)?.[0];
  assert.ok(fn, "the page has tkOver");
  const box = { window: {} };
  vm.runInNewContext(`${cut("/*bps-merge-start*/", "/*bps-merge-end*/")}\n${fn}\nglobalThis.over=(...a)=>JSON.stringify(tkOver(...a));`, box);
  const over = (...a) => JSON.parse(box.over(...a)), it = (id, name, qty, exp = "") => ({ id, name, qty, exp, sec: "red" });
  const open = [it("a", "Gauze", 2), it("b", "Tape", 1), it("c", "Gloves", 4)];
  // different items, a new one on each side, one removed
  let r = over(open, [it("a", "Gauze", 3), it("b", "Tape", 1), it("c", "Gloves", 4), it("n1", "Splint", 1)], [it("a", "Gauze", 2), it("c", "Gloves", 9), it("n2", "Razor", 2)]);
  assert.deepEqual(r.items.map((i) => [i.id, i.qty]).sort(), [["a", 3], ["c", 9], ["n1", 1], ["n2", 2]]);
  assert.deepEqual(r.left, []);
  // the same item, different boxes: both stay
  r = over(open, [it("a", "Gauze 4x4", 2), open[1], open[2]], [it("a", "Gauze", 5, "2027-09"), open[1], open[2]]);
  assert.deepEqual(r.items[0], it("a", "Gauze 4x4", 5, "2027-09"));
  // the same box: the other admin's stays, and the item is named
  r = over(open, [it("a", "Gauze", 3), open[1], open[2]], [it("a", "Gauze", 5), open[1], open[2]]);
  assert.equal(r.items[0].qty, 5);
  assert.deepEqual(r.left, ["Gauze"]);
});
