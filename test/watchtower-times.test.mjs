// Sending logs to Watchtower: odd dates and created times, and two people with one Watchtower ID.
// Every test here has a hub of its own and its own stand-in Watchtower (test/watchtower-standin.mjs). Run with: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { sleep, minute, hourAgo, fresh, standLog, send, rowOf, todayOf, check, NO_PROOF, ASK } from "./watchtower-kit.mjs";

test("a date the hub does not read back (later than now, or weeks ago): the guard is not told to wait for an answer that cannot come", () => fresh(async (h, w) => {
  assert.equal((await send(h, "LG20", standLog("LG20", { when: hourAgo() }))).status, 200);
  for (const when of [minute(-0.02), minute(12)]) {
    w.set({ post: "reset" });
    const log = standLog("LG10", { when });
    assert.equal((await send(h, "LG10", log)).status, 502);
    w.set({ post: "ok" });
    await sleep(3100);
    const c = await check(h, "LG10", "f-stand", log.key);
    assert.equal(c.body.last, undefined);
    assert.equal(c.body.pending.text, ASK);
    assert.equal((await rowOf(h, log.key)).error, "The date or time on this form is outside what the hub reads from Watchtower, so the hub cannot tell if it arrived. Look in Watchtower.");
  }
}));

test("a Watchtower that puts its own time on forms: a form that did arrive is never called \"did not arrive\"", () => fresh(async (h, w) => {
  assert.equal((await send(h, "LG20", standLog("LG20", { when: hourAgo() }))).status, 200, "kept, so there is proof at first");
  w.set({ made: "own" });
  assert.equal((await send(h, "B1", standLog("B1", { when: hourAgo() }))).status, 200, "this one comes back with another time");
  w.set({ post: "lost" });
  const log = standLog("LG10", { when: hourAgo() });
  assert.equal((await send(h, "LG10", log)).status, 502);
  w.set({ post: "ok" });
  assert.equal(w.stored("f-stand"), 3, "Watchtower has LG10's form");
  await sleep(3100);
  const c = await check(h, "LG10", "f-stand", log.key);
  assert.equal(c.body.last, undefined, "one that keeps its time does not outweigh one that does not");
  assert.equal((await rowOf(h, log.key)).error, NO_PROOF);
  assert.equal((await send(h, "LG10", standLog("LG10"))).status, 409);
  assert.equal(w.stored("f-stand"), 3, "still one form of LG10's in Watchtower");
  assert.equal((await todayOf(h, "LG10")).stand.done, true, "and the log counts, from Watchtower's own record");
}));

test("a confirmed form that is missing from what the hub reads: the reading is not trusted to show what did not arrive", () => fresh(async (h, w) => {
  assert.equal((await send(h, "LG20", standLog("LG20", { when: hourAgo() }))).status, 200);
  assert.equal((await send(h, "B1", standLog("B1", { when: hourAgo() }))).status, 200);
  w.responses("f-stand").shift();
  w.set({ post: "hang" });
  const log = standLog("LG10");
  assert.equal((await send(h, "LG10", log)).status, 502);
  w.set({ post: "ok" });
  await sleep(3100);
  await check(h, "LG10", "f-stand", log.key);
  const row = await rowOf(h, log.key);
  assert.equal(row.status, "unknown");
  assert.equal(row.error, NO_PROOF);
}));

test("Watchtower's times without an offset are beach time: a form that arrived is found", () => fresh(async (h, w) => {
  w.set({ made: "local", post: "lost" });
  const log = standLog("LG10");
  assert.equal((await send(h, "LG10", log)).status, 502);
  w.set({ post: "ok" });
  await sleep(60);
  assert.deepEqual((await check(h, "LG10", "f-stand", log.key)).body.last, { key: log.key, status: "sent" });
}));

test("two people with the same Watchtower ID on the Personnel page: a form that arrived is not taken for another guard's", () => fresh(async (h, w) => {
  assert.equal((await send(h, "LG20", standLog("LG20", { when: hourAgo() }))).status, 200);
  for (const id of ["1010", "1030"]) {
    const p = h.people.find((x) => String(x.id) === id);
    assert.equal((await h.admin(`/store/personnel/${id}`, "PUT", { data: { ...p, wtId: "u-30" } })).status, 200);
  }
  w.set({ post: "lost" });
  const log = standLog("LG30");
  assert.equal((await send(h, "LG30", log)).status, 502);
  w.set({ post: "ok" });
  await sleep(3100);
  const c = await check(h, "LG30", "f-stand", log.key);
  assert.notEqual(c.body.last?.status, "failed", "Watchtower has it");
}));
