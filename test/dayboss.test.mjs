// Who is told about a missing person when a guard came in late or left early today, at any hour of the day.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const src = readFileSync(new URL("../server.mjs", import.meta.url), "utf8");
const line = (start) => { const i = src.indexOf(start); assert.ok(i >= 0, `not found: ${start}`); return src.slice(i, src.indexOf("\n", i)); };
const block = (start) => { const i = src.indexOf(start); assert.ok(i >= 0, `not found: ${start}`); return src.slice(i, src.indexOf("\n}\n", i) + 3); };

// mpDuty of the real server with a small made-up patrol: LG10 is off their stand with one log today, LG20 is on a stand, B3 too.
function onDuty(change, now) {
  const people = [{ id: 1, lgNumber: "LG10" }, { id: 2, lgNumber: "LG20" }, { id: 3, lgNumber: "B3" }];
  const stubs = {
    pushCtx: () => ({ people, timeoff: [], asg: (p) => (p.id === 1 ? [] : ["Stand 1"]) }), beachToday: () => "2026-12-28", weekStartOf: () => "2026-12-26", pushHM: () => now,
    readDoc: () => ({ dailyChanges: { a: { id: "a", date: "2026-12-28", personnelId: 1, kind: "out", ...change } } }), pushIsSv: (g) => /^B/.test(g), torAbsent: () => true, regularDaysOff: () => new Set(), weekdayIndex: () => 0
  };
  const run = new Function(...Object.keys(stubs), `${line("var mpCmd = ")}\n${src.includes("var arTcMin = ") ? line("var arTcMin = ") : block("function arTcMin(")}\n${src.includes("var arMin = ") ? line("var arMin = ") : block("function arMin(")}\n${src.slice(src.indexOf("var AR_OUT_OLD"), src.indexOf("function dcOutH("))}\n${block("function mpDuty(")}\nreturn mpDuty({});`);
  return run(...Object.values(stubs)).all.includes("LG10");
}

test("a guard who came in late is alerted from the time they came, however the time is written", () => {
  for (const time of ["9:30 AM", "09:30"]) {
    assert.equal(onDuty({ reason: "Late In", time }, "09:15"), false, `${time}: not here yet at 9:15`);
    for (const now of ["09:30", "10:15", "14:00", "17:45"]) assert.equal(onDuty({ reason: "Late In", time }, now), true, `${time}: on the beach at ${now}`);
  }
  assert.equal(onDuty({ reason: "Late In", time: "1:00 PM" }, "11:00"), false);
  assert.equal(onDuty({ reason: "Late In", time: "1:00 PM" }, "14:00"), true);
  assert.equal(onDuty({ reason: "Late In", time: "12:15 PM" }, "12:20"), true);
});

test("a guard who left early is alerted until then and not afterwards", () => {
  for (const time of ["1:00 PM", "13:00"]) {
    assert.equal(onDuty({ reason: "Early Out", time }, "12:45"), true, `${time}: still here at 12:45`);
    assert.equal(onDuty({ reason: "Early Out", time }, "09:00"), true, `${time}: still here at 9:00`);
    for (const now of ["13:00", "14:00", "17:45"]) assert.equal(onDuty({ reason: "Early Out", time }, now), false, `${time}: gone at ${now}`);
  }
});

test("a log without a time is not clear, so the guard is alerted; a no show is not", () => {
  assert.equal(onDuty({ reason: "Late In", time: null }, "14:00"), true);
  assert.equal(onDuty({ reason: "Early Out", time: "" }, "14:00"), true);
  assert.equal(onDuty({ reason: "No call / No show", time: null }, "14:00"), false);
});

// Request time off on the guard page: open(), close() and what sending leaves behind, with the page's own code.
const page = readFileSync(new URL("../index.html", import.meta.url), "utf8");
function requestForm(day = "2026-12-28") {
  const from = page.indexOf('function open(view){S.lg=curLg()'), to = page.indexOf("function calHTML(){", from);
  assert.ok(from > 0 && to > from, "the time off request form is where the test looks for it");
  const list = { add() {}, remove() {} }, ov = { hidden: true, querySelector: () => null };
  const S = { cal: {} }, me = { lg: "B3", day };
  const names = { S, ov, shell() {}, curLg: () => me.lg, today: () => me.day, draw() {}, load: async () => {}, setTimeout() {}, window: {}, document: { documentElement: { classList: list }, querySelector: () => null } };
  const form = new Function(...Object.keys(names), `${page.slice(from, to)}\nreturn { open, close, fresh };`)(...Object.values(names));
  const shown = () => ({ type: S.type, from: S.a, to: S.b, note: S.note });
  return { S, me, shown, ...form, type() { Object.assign(S, { type: "leave", a: "2027-01-11", b: "2027-01-13", note: "Family trip" }); } };
}
const EMPTY = { type: "vacation", from: null, to: null, note: "" }, TYPED = { type: "leave", from: "2027-01-11", to: "2027-01-13", note: "Family trip" };

test("a time off request that was started and closed is there again when it is opened next", () => {
  const f = requestForm();
  f.open("new"); assert.deepEqual(f.shown(), EMPTY);
  f.type(); f.close(); f.open("new"); assert.deepEqual(f.shown(), TYPED);
  assert.equal(f.S.ym, "2027-01", "the calendar shows the month of the days");
  f.close(); f.open("cal"); f.close(); f.open("new"); assert.deepEqual(f.shown(), TYPED, "looking at the calendar in between changes nothing");
});

test("a request that was sent, somebody else's and one for days that are over do not come back", () => {
  const sent = requestForm();
  sent.open("new"); sent.type(); sent.S.view = "mine"; sent.fresh(); sent.close(); sent.open("new"); assert.deepEqual(sent.shown(), EMPTY);
  const other = requestForm();
  other.open("new"); other.type(); other.close(); other.me.lg = "B4"; other.open("new"); assert.deepEqual(other.shown(), EMPTY);
  const late = requestForm();
  late.open("new"); late.type(); late.close(); late.me.day = "2027-01-12"; late.open("new"); assert.deepEqual(late.shown(), EMPTY);
});
