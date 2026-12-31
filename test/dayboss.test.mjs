// A time off request that was started and closed on the guard page.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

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
