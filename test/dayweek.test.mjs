// The week an admin makes, and what guards see of it.
// Run with: npm test
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { startHub, addDays, PIN } from "./helpers.mjs";

let hub;
before(async () => { hub = await startHub(); });
after(async () => { await hub?.stop(); });

test("a guard who is called in and put on a stand sees the hours that were logged, not a whole shift", async () => {
  const ws = addDays(hub.week, -21), stand = 880100, slot = 880101, day = addDays(ws, 2), next = addDays(ws, 3);
  const ok = (r, what) => assert.equal(r.status, 200, `${what}: ${JSON.stringify(r.body)}`);
  ok(await hub.admin(`/store/assignments/${stand}`, "PUT", { data: { id: stand, code: "ST88", kind: "stand", displayName: "Stand 88", short: "88", active: true, sortOrder: 88, defaultPresetId: null, openByDefault: true, minGuards: 0, startTime: null, endTime: null, slots: [{ id: slot, name: "Slot 1", mode: "custom", presetId: null, rule: null }] } }), "stand");
  const post = (id, date) => ({ [`${date}|${slot}`]: { id, date, slotId: slot, personnelId: 1030, locked: true, source: "manual", overrideReason: "Called in, extra time" } });
  const log = { id: "c1", date: day, personnelId: 1030, who: "LG30", where: "Stand 88", kind: "extra", reason: "Called in", from: "09:00", to: "13:00", hours: 4, called: true, put: true, by: "BEACH1", at: `${day}T14:00:00.000Z` };
  const save = async (dailyChanges) => { ok(await hub.admin(`/store/weeks/${ws}`, "PUT", { data: { status: "published", publishedAt: "2026-01-05T15:00:00.000Z", publishedBy: "BEACH1", dayStatus: {}, slotCounts: {}, dailyChanges, entries: { ...post(1, day), ...post(2, next) } } }), "week"); const r = await hub.guard(`/public/schedule?id=LG30&week=${ws}`, "LG30", PIN); ok(r, "My Week"); const d = (x) => { const v = r.body.days.find((y) => y.date === x); return [v.stands.join(), v.start, v.end, v.hours]; }; return { day: d(day), next: d(next), total: r.body.totalHours }; };
  const plain = await save({});
  assert.deepEqual([plain.day, plain.total], [plain.next, 2 * plain.next[3]], "without a log both days are a whole shift");
  const r = await save({ c1: log });
  assert.deepEqual(r.day, ["Stand 88", "0900", "1300", 4], "the day he was called in");
  assert.deepEqual(r.next, plain.next, "the other day is a whole shift as before");
  assert.equal(r.total, 4 + plain.next[3], "and the week's total");
  assert.deepEqual((await save({ c1: { ...log, called: false, reason: "Late Out", from: "17:00", to: "19:00", hours: 2 } })).day, plain.day, "extra time after a shift changes nothing on My Week");
  assert.deepEqual((await save({ c1: { ...log, from: null, to: null } })).day, ["Stand 88", null, null, 4], "only hours typed: no times are made up");
});

test("two admins in Stand changes at the same moment: no guard on two stands, no guard gone from the day", async () => {
  const page = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  const cut = (a, b) => { const i = page.indexOf(a), j = page.indexOf(b, i); assert.ok(i > 0 && j > i, `${a} is there`); return page.slice(i, j); };
  const ws = addDays(hub.week, -28), day = addDays(ws, 2), key = (s) => `${day}|${s}`;
  const stands = [1, 2, 3].map((n) => ({ id: 7700 + n, slots: [1, 2].map((k) => ({ id: 7700 + n * 10 + k }))}));
  const at = { doc: () => ({ update: async (data, { ifSeq }) => { const r = await hub.admin(`/store/weeks/${ws}`, "PATCH", { data, ifSeq }); if (r.status === 409) throw Object.assign(new Error("newer"), { stale: true, body: r.body }); assert.equal(r.status, 200, JSON.stringify(r.body)); } }) };
  const box = { window: {}, P: { assignments: new Map(stands.map((a) => [a.id, a])) }, wdc: {}, wdcUI() {}, bpsSeqOf: () => box.seq, xe: class extends Error {}, Yr: (v) => JSON.parse(JSON.stringify(v)), Mt: (f) => f(), at };
  vm.runInNewContext(`${cut("function bpsEq(", "/*bps-merge-end*/")}\n${cut("/*wdc-send-start*/", "/*wdc-send-end*/")}\nthis.sender=wdcSender;`, box);
  const guard = (id, slotId) => ({ id, date: day, slotId, personnelId: id, locked: true });
  const read = async () => (await hub.admin(`/store/weeks/${ws}`)).body.data;
  // What one admin's page sends: guard `who` from slot `from` to slot `to`, worked out from the week as that page shows it.
  const move = (shown, who, from, to) => { const change = { entries: { [key(from)]: null, [key(to)]: guard(who, to) } }, id = `m${who}${to}`; box.seq = shown.seq; return box.sender(ws, day, change, shown.week)({ entries: change.entries, dayMoves: { [day]: { moves: { [id]: { id, text: `${who} to ${to}` } } } } }, id).then(() => "saved", (e) => e.message); };
  const fresh = async () => { const r = await hub.admin(`/store/weeks/${ws}`, "PUT", { data: { status: "published", dayStatus: {}, slotCounts: {}, dailyChanges: {}, dayMoves: {}, entries: { [key(7711)]: guard(1010, 7711), [key(7721)]: guard(1030, 7721) } } }); assert.equal(r.status, 200); assert.ok(r.body.seq > 0, "the hub answers the version"); return { week: await read(), seq: r.body.seq }; };
  const posts = async () => Object.values((await read()).entries).filter(Boolean).map((e) => `${e.personnelId} on ${e.slotId}`).sort().join(", ");
  const no = "Someone else just changed this guard or stand. Your change was not saved. Look at the screen and make it again.";

  let shown = await fresh();
  assert.deepEqual([await move(shown, 1010, 7711, 7722), await move(shown, 1010, 7711, 7731)], ["saved", no], "the same guard to two stands");
  assert.equal(await posts(), "1010 on 7722, 1030 on 7721");
  shown = await fresh();
  assert.deepEqual([await move(shown, 1010, 7711, 7731), await move(shown, 1030, 7721, 7731)], ["saved", no], "two guards into the same slot");
  assert.equal(await posts(), "1010 on 7731, 1030 on 7721");
  shown = await fresh();
  assert.deepEqual([await move(shown, 1010, 7711, 7731), await move(shown, 1030, 7721, 7732)], ["saved", "saved"], "two guards who have nothing to do with each other");
  assert.equal(await posts(), "1010 on 7731, 1030 on 7732");
  shown = await fresh();
  assert.equal((await hub.admin(`/store/weeks/${ws}`, "PATCH", { data: { dayStatus: { [`7703|${day}`]: false } } })).status, 200);
  assert.equal(await move(shown, 1010, 7711, 7731), no, "onto a stand that was closed a moment ago");
  shown = await fresh();
  assert.deepEqual([await move(shown, 1010, 7711, 7731), await move(shown, 1010, 7711, 7731)], ["saved", "saved"], "the same change sent again after its answer was lost");
  assert.equal(await posts(), "1010 on 7731, 1030 on 7721");
});
