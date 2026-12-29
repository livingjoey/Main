// Time off on a published day: the page names the post that stays (it never moves by itself) and opens Stand changes on that day.
// Run with: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const page = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const cut = (a, b) => { const i = page.indexOf(a), j = page.indexOf(b, i + a.length); assert.ok(i > 0 && j > i, `${a} ... ${b} is there`); return page.slice(i, j); };
const line = (a) => cut(a, "\n");

// The page's own schedule rules (who is off, who is posted where) around a small made-up patrol. Today is Mon, Dec 28, 2026.
function desk() {
  const slot = (id) => ({ id, name: `Guard ${id % 10}`, mode: "custom", presetId: null, rule: null });
  const asg = (id, kind, displayName, more = {}) => [id, { id, code: `A${id}`, kind, displayName, short: displayName, active: true, sortOrder: id, defaultPresetId: null, openByDefault: true, minGuards: 0, startTime: null, endTime: null, slots: [slot(id * 10 + 1), slot(id * 10 + 2)], ...more }];
  const P = {
    personnel: new Map([[12, "LG12", []], [13, "LG13", []], [5, "B5", []]].map(([id, lgNumber, daysOff]) => [id, { id, lgNumber, name: "Test", active: true, labelColor: "white", certs: [], daysOff }])),
    assignments: new Map([asg(1, "stand", "Stand 1"), asg(2, "stand", "Stand 2"), asg(3, "boat", "Rescue Boat"), asg(4, "extra", "Junior Guards")]),
    presets: new Map(), certs: { list: [], equivalencies: [] }, timeOff: new Map(), rawWeeks: new Map(), weeks: new Map(),
  };
  const shown = { card: null, log: [], fresh: 0 };
  const box = {
    P, console, Map, Set, Qe: { id: 1 }, Z: { weekStart: "2026-12-26" }, today: "2026-12-28", location: { hash: "#timeoff" },
    y: (s, ...v) => { const flat = (x) => Array.isArray(x) ? x.map(flat).join("") : x?.value ?? String(x); return { value: s.reduce((o, t, i) => o + t + (i < v.length ? flat(v[i]) : ""), "") }; },
    L: () => ({ value: "" }), D: (q) => q === ".tofs" ? shown.card : q === "#toasts" ? { before: (el) => { shown.card = el; } } : null,
    document: { createElement: () => ({ setAttribute() {}, classList: { toggle() {} }, innerHTML: "", offsetHeight: 100, remove() { shown.card = null; } }), documentElement: { style: { getPropertyValue: () => "", setProperty() {}, removeProperty() {} } }, addEventListener: (t, f) => { shown[t] = f; } },
    addEventListener() {}, setInterval: () => 1, clearInterval() {}, setTimeout() {}, bpsGlass() {},
    bpwFresh: async () => { shown.fresh++; await shown.onFresh?.(); },
    wdcOpenModal: (day, ws) => { shown.log.push(["open", ws, day]); box.wdc.sel = box.wdc.pick = null; }, wdcUI: () => shown.log.push(["drawn"]), wdc: { sel: null, pick: null },
    wdcRaw: (ws) => P.rawWeeks.get(ws), Fo: (id) => ({ label: id === "training" ? "Training" : id }),
    g1: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"], yt: { sat: "Sat", sun: "Sun", mon: "Mon", tue: "Tue", wed: "Wed", thu: "Thu", fri: "Fri" },
    we: (d) => `${box.g1[Number(d.slice(5, 7)) - 1]} ${Number(d.slice(8, 10))}`, zc: (ws) => P.weeks.get(ws)?.status === "published",
  };
  vm.runInNewContext([
    cut('var lt=["sat"', "function Et(){"), "function Et(){return today}", cut("function ev(e,t){", "function _s(e,t,r){"), cut("function yo(){", "var Vv=()=>"),
    line("function dcOffPosts("), line("function dcJoin("), cut("function bpeLive(fn){", "function bpeBuild(){"),
    line("function wdcData("), line("function wdcBand("), line("function wdcKeyOf("), line("var wdcOffWhy="), cut("/*bps-tofs-start*/", "/*bps-tofs-end*/"),
  ].join("\n"), box);
  let n = 0;
  const week = (ws, status, posts) => {
    const entries = {};
    for (const [pid, date, slotId, more] of posts) entries[`${date}|${slotId}`] = { id: ++n, date, slotId, personnelId: pid, locked: true, source: "manual", overrideReason: null, ...more };
    P.rawWeeks = new Map(P.rawWeeks).set(ws, { status, entries, dayStatus: {}, slotCounts: {}, dailyChanges: {} });
    P.weeks = new Map(P.rawWeeks);
  };
  const off = (pid, from, to, type = "vacation") => { const id = ++n; P.timeOff = new Map(P.timeOff).set(id, { id, personnelId: pid, startDate: from, endDate: to, type, note: "" }); return id; };
  const on = (id) => { P.timeOff = new Map(P.timeOff); P.timeOff.delete(id); };
  const posts = (...a) => JSON.parse(JSON.stringify(box.tofsPosts(...a)));
  const text = () => shown.card?.innerHTML.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim() ?? null;
  return { box, P, shown, week, off, on, posts, text };
}

test("only posts of published weeks count, from today on, and every post of the day is named", () => {
  const d = desk();
  d.week("2026-12-26", "published", [[12, "2026-12-27", 11], [12, "2026-12-28", 11], [12, "2026-12-31", 11], [12, "2026-12-31", 31], [13, "2026-12-31", 12], [12, "2027-01-01", 41]]);
  d.week("2027-01-02", "published", [[12, "2027-01-04", 21]]);
  d.week("2027-01-09", "draft", [[12, "2027-01-10", 11]]);
  const l = d.posts(12, "2026-12-20", "2027-02-01");
  assert.deepEqual(l.map((x) => [x.date, x.where]), [["2026-12-28", "Stand 1"], ["2026-12-31", "Stand 1 and Rescue Boat"], ["2027-01-01", "Junior Guards"], ["2027-01-04", "Stand 2"]], "not yesterday, not the draft");
  assert.deepEqual(d.posts(12, "2026-12-29", "2026-12-30"), [], "no post on these days");
  assert.deepEqual(d.posts(5, "2026-12-26", "2027-02-01"), [], "somebody without a post");
});

test("the message and the yellow glow use the same rule", () => {
  const d = desk();
  d.week("2026-12-26", "published", [[12, "2026-12-30", 11], [12, "2026-12-31", 11, { overrideReason: "Came in" }]]);
  assert.deepEqual(d.posts(12, "2026-12-26", "2027-01-01").map((x) => x.off), [false, false], "working on both days");
  d.off(12, "2026-12-30", "2026-12-31");
  assert.deepEqual(d.posts(12, "2026-12-26", "2027-01-01").map((x) => x.off), [true, false], "posted on purpose with an override: no glow");
  assert.match(cut("function V1(e,t=\"\"){", "`,a=["), /g=zc\(Z\.weekStart\)&&tofsRule\(e\)/);
});

test("an open Edit mode copy does not change what is said about the published week", () => {
  const d = desk();
  d.week("2026-12-26", "published", [[12, "2026-12-30", 11]]);
  d.P.weeks = new Map(d.P.rawWeeks).set("2026-12-26", { status: "draft", entries: {}, _edit: true });
  assert.equal(d.posts(12, "2026-12-30", "2026-12-30").length, 1);
});

test("one tap: the message names the post and the day, and goes when the post or the day off is gone", async () => {
  const d = desk();
  d.week("2026-12-26", "published", [[12, "2027-01-01", 11], [13, "2026-12-30", 21]]);
  const id = d.off(12, "2027-01-01", "2027-01-01");
  await d.box.tofsTell(12, "2027-01-01", "2027-01-01", "vacation");
  assert.equal(d.text(), "LG12 is still on Stand 1 on Fri, Jan 1. A published post does not move by itself. Open Stand changes");
  assert.equal(d.shown.fresh, 1, "the hub is asked first");
  d.on(id), d.box.tofsPaint();
  assert.equal(d.text(), null, "tapped again: the guard works, nothing to say");
  d.off(12, "2027-01-01", "2027-01-01");
  await d.box.tofsTell(12, "2027-01-01", "2027-01-01", "vacation");
  d.week("2026-12-26", "published", [[13, "2026-12-30", 21]]);
  d.box.tofsPaint();
  assert.equal(d.text(), null, "the post is gone");
});

test("nothing is said about extra working days, drafts, past days and days without a post", async () => {
  const d = desk();
  d.week("2026-12-26", "published", [[12, "2026-12-27", 11], [12, "2027-01-01", 11]]);
  d.week("2027-01-02", "draft", [[12, "2027-01-04", 11]]);
  await d.box.tofsTell(12, "2027-01-01", "2027-01-01", "extra_workday");
  await d.box.tofsTell(12, "2027-01-01", "2027-01-01", "swap_in");
  await d.box.tofsTell(12, "2026-12-27", "2026-12-27", "vacation");
  await d.box.tofsTell(12, "2027-01-04", "2027-01-04", "vacation");
  await d.box.tofsTell(12, "2026-12-30", "2026-12-30", "vacation");
  assert.equal(d.text(), null);
});

test("several days: one button each, five at most, then how many more", async () => {
  const d = desk(), days = ["2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01"];
  d.week("2026-12-26", "published", days.map((x) => [12, x, 11]));
  d.week("2027-01-02", "published", ["2027-01-02", "2027-01-03", "2027-01-04"].map((x) => [12, x, 21]));
  d.off(12, "2026-12-28", "2027-01-04");
  await d.box.tofsTell(12, "2026-12-28", "2027-01-04", "vacation");
  assert.equal(d.text(), "LG12 still has a post on these days. A published post does not move by itself. Mon, Dec 28 Stand 1 Open Stand changes Tue, Dec 29 Stand 1 Open Stand changes Wed, Dec 30 Stand 1 Open Stand changes Thu, Dec 31 Stand 1 Open Stand changes Fri, Jan 1 Stand 1 Open Stand changes and 3 more days");
});

test("three people tapped one after another: one message, the newest first", async () => {
  const d = desk();
  d.week("2026-12-26", "published", [[12, "2026-12-30", 11], [13, "2026-12-30", 12], [5, "2026-12-31", 21]]);
  for (const [pid, date] of [[12, "2026-12-30"], [13, "2026-12-30"], [5, "2026-12-31"]]) { d.off(pid, date, date); await d.box.tofsTell(pid, date, date, "vacation"); }
  assert.equal(d.text(), "3 people still have a post on their day off. A published post does not move by itself. B5 · Stand 2 Thu, Dec 31 Open Stand changes LG13 · Stand 1 Wed, Dec 30 Open Stand changes LG12 · Stand 1 Wed, Dec 30 Open Stand changes");
});

test("an approved request: said at once, before the time off itself has reached the page, and gone when it is taken back", async () => {
  const d = desk();
  d.week("2026-12-26", "published", [[5, "2027-01-01", 11]]);
  await d.box.tofsTell(5, "2026-12-31", "2027-01-01", "vacation");
  assert.match(d.text(), /^B5 is still on Stand 1 on Fri, Jan 1\./);
  const id = d.off(5, "2026-12-31", "2027-01-01");
  d.box.tofsPaint();
  assert.match(d.text(), /^B5 is still on Stand 1/);
  d.on(id), d.box.tofsPaint();
  assert.equal(d.text(), null);
  assert.match(cut("async function torApprove(", "function torBind("), /tofsTell\(Number\(r\.pid\),r\.start,r\.end,r\.type\)/);
});

test("another admin took the guard off the post a moment ago: nothing is said", async () => {
  const d = desk();
  d.week("2026-12-26", "published", [[12, "2027-01-01", 11]]);
  d.off(12, "2027-01-01", "2027-01-01");
  d.shown.onFresh = () => d.week("2026-12-26", "published", []);
  await d.box.tofsTell(12, "2027-01-01", "2027-01-01", "vacation");
  assert.equal(d.text(), null);
});

test("a change of the regular days off names only the days that this change made free", async () => {
  const d = desk();
  d.week("2026-12-26", "published", [[12, "2027-01-01", 11], [12, "2026-12-30", 21]]);
  d.P.personnel.get(12).daysOff = [6]; // Friday is a day off already
  const done = await d.box.tofsPattern(12, async () => { d.P.personnel = new Map(d.P.personnel).set(12, { ...d.P.personnel.get(12), daysOff: [6, 4] }); return true; });
  assert.equal(done, true, "the caller gets the answer of the save");
  assert.match(d.text(), /^LG12 is still on Stand 2 on Wed, Dec 30\./);
});

test("the change is saved also when the posts cannot be worked out", async () => {
  const d = desk();
  d.week("2026-12-26", "published", [[12, "2026-12-30", 11]]);
  d.P.rawWeeks.get("2026-12-26").entries = null; // a broken record
  assert.equal(await d.box.tofsPattern(12, async () => true), true);
  await d.box.tofsTell(12, "2026-12-30", "2026-12-30", "vacation");
  assert.equal(d.text(), null);
});

test("the button opens that week and day with the guard picked", () => {
  const d = desk();
  d.week("2026-12-26", "published", []);
  d.week("2027-01-02", "published", [[12, "2027-01-05", 21], [13, "2027-01-05", 41]]);
  const press = (v) => d.shown.click({ target: { closest: () => ({ dataset: v }) } });
  press({ tofs: "12|2027-01-05" });
  assert.deepEqual(d.shown.log.splice(0), [["open", "2027-01-02", "2027-01-05"], ["drawn"]]);
  assert.equal(d.box.wdc.sel, "2027-01-05|21", "picked on the stand");
  press({ tofs: "13|2027-01-05" });
  assert.deepEqual({ ...d.box.wdc.pick }, { pid: 13, where: "Junior Guards", label: "LG13", date: "2027-01-05" }, "an event is not a row there, so the guard is picked by name");
});

test("the list says it later: one line for each day in the shown week, none for extra working days", () => {
  const d = desk(), said = (t) => { const v = d.box.tofsLine(t); return (v.value ?? v).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim(); };
  d.week("2026-12-26", "published", [[12, "2026-12-30", 11], [12, "2026-12-31", 21], [13, "2026-12-30", 12]]);
  d.week("2027-01-02", "published", [[12, "2027-01-02", 11]]);
  const a = d.off(13, "2026-12-30", "2026-12-30"), b = d.off(12, "2026-12-30", "2027-01-02"), one = d.P.timeOff.get(a), more = d.P.timeOff.get(b);
  assert.equal(said(one), "Still on Stand 1 Open Stand changes");
  assert.equal(said(more), "Still on Stand 1 on Wed, Dec 30 Open Stand changes Still on Stand 2 on Thu, Dec 31 Open Stand changes");
  assert.equal(said({ ...one, type: "extra_workday" }), "");
});

test("what the day off is, for the reason under Out / Other", () => {
  const d = desk();
  d.off(12, "2026-12-30", "2026-12-30"), d.off(13, "2026-12-30", "2026-12-30", "training");
  assert.deepEqual([d.box.tofsWhy(12, "2026-12-30"), d.box.tofsWhy(13, "2026-12-30"), d.box.tofsWhy(12, "2026-12-29"), d.box.tofsWhy(99, "2026-12-30")], ["Vacation", "Training", "", ""]);
});
