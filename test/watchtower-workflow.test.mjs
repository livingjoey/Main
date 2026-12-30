// A form that became a workflow form in Watchtower: Watchtower takes none from the hub, people fill it out there.
// Every test has a hub and a stand-in Watchtower of its own. Run with: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { PIN } from "./helpers.mjs";
import { UID, minute, fresh, standLog, cleanLog, send, open, rowOf, todayOf, sleep } from "./watchtower-kit.mjs";

const NOT_HERE = /does not take this form from the hub right now\. Fill it out in Watchtower itself/;

test("a refused workflow form: the guard is told where to fill it out, and the next guard before filling it in", () => fresh(async (h, w) => {
  w.set({ post: "workflow" });
  const log = standLog("LG10"), r = await send(h, "LG10", log);
  assert.equal(r.status, 409);
  assert.match(r.body.error, NOT_HERE);
  assert.match(r.body.error, /^Nothing was sent/);
  const row = await rowOf(h, log.key);
  assert.equal(row.status, "failed");
  assert.equal(row.doneSince, false);
  const t = await todayOf(h, "LG10");
  assert.equal(t.stand.done, false);
  assert.equal(t.stand.pending, null, "not held as unconfirmed: it plainly did not go");
  const next = await open(h, "LG20", "f-stand");
  assert.equal(next.status, 409);
  assert.match(next.body.closed.text, NOT_HERE);
  assert.doesNotMatch(next.body.closed.text, /Nothing was sent/, "this guard sent nothing yet");
  assert.equal((await open(h, "LG20", "f-clean")).status, 200, "other forms open as before");
}));

test("a form that says it cannot be sent does not open for guards, and opens again once Watchtower takes it", () => fresh(async (h, w) => {
  w.set({ closed: ["f-stand"] });
  const o = await open(h, "LG10", "f-stand");
  assert.equal(o.status, 409);
  assert.match(o.body.closed.text, NOT_HERE);
  assert.equal(w.sends().length, 0);
  w.set({ closed: [] });
  const again = await open(h, "LG10", "f-stand");
  assert.equal(again.status, 200);
  assert.ok(again.body.form.fields.length);
}));

test("filled out in Watchtower afterwards: the log is done and the failed try no longer reads as missing", () => fresh(async (h, w) => {
  w.set({ post: "workflow" });
  const mine = standLog("LG10"), other = standLog("LG20"), clean = cleanLog("LG10");
  for (const [lg, l] of [["LG10", mine], ["LG20", other], ["LG10", clean]]) assert.equal((await send(h, lg, l)).status, 409);
  w.seed("f-stand", standLog("LG10", { when: minute() }), { id: UID.LG10, name: "Test Guard Ten" });
  await sleep(100);
  for (let i = 0; i < 100 && !(await todayOf(h, "LG10")).stand.done; i++) { await h.guard("/public/watchtower/form?form=f-clean&id=LG10&check=look", "LG10", PIN); await sleep(100); }
  assert.equal((await todayOf(h, "LG10")).stand.done, true);
  assert.equal((await rowOf(h, mine.key)).doneSince, true);
  assert.equal((await rowOf(h, mine.key)).status, "failed", "the try itself is still on record as not sent");
  assert.equal((await rowOf(h, other.key)).doneSince, false, "the other guard has no log");
  assert.equal((await rowOf(h, clean.key)).doneSince, false, "another form of the same guard does not count");
}));
