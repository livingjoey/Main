// Sending logs to Watchtower: what the hub may conclude from what it reads there, and what it may not.
// Every test here has a hub of its own and its own stand-in Watchtower (test/watchtower-standin.mjs). Run with: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { PIN } from "./helpers.mjs";
import { sleep, UID, minute, hourAgo, fresh, standLog, send, rowOf, todayOf, check, NO_PROOF, ASK } from "./watchtower-kit.mjs";

test("if Watchtower never gives a record number, an OK without one still counts as sent, as before", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hub-numbers-"));
  try {
    await fresh(async (h, w) => {
      assert.equal((await h.admin("/store/watchtower/sends")).status, 200);
      const db = new DatabaseSync(join(dir, "hub.db"));
      db.prepare("INSERT INTO watchtower_sends (key, form_id, form_name, sent_by, at, status, response_id, summary, body) VALUES ('older-send', 'f-stand', 'Daily Check Out Log', 'LG30', datetime('now', '-1 day'), 'sent', '', 'old', '{}')").run();
      db.close();
      w.set({ post: "noid" });
      assert.equal((await send(h, "LG10", standLog("LG10"))).status, 200);
      assert.equal((await todayOf(h, "LG10")).stand.done, true);
      w.set({ post: "garbage" });
      assert.equal((await send(h, "LG20", standLog("LG20"))).status, 502, "an answer the hub cannot read is still not a success");
    }, { DB_PATH: join(dir, "hub.db") });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// ---------- The hub first proves to itself that Watchtower keeps the created time ----------

test("the hub first proves that Watchtower keeps the created time: without a confirmed send to show it, a try is never called \"did not arrive\"", () => fresh(async (h, w) => {
  w.set({ post: "hang" });
  const log = standLog("LG10");
  assert.equal((await send(h, "LG10", log)).status, 502);
  w.set({ post: "ok" });
  await sleep(3100);
  const c = await check(h, "LG10", "f-stand", log.key);
  assert.equal(c.body.last, undefined, "neither sent nor failed");
  assert.equal(c.body.pending.text, ASK);
  let row = await rowOf(h, log.key);
  assert.equal(row.status, "unknown");
  assert.equal(row.error, NO_PROOF, "the reason says why");
  assert.equal((await send(h, "LG10", standLog("LG10"))).status, 409, "and nothing is sent again");
  // Another guard's form arrives and comes back with the time the hub sent: now the hub knows, and the try is settled.
  assert.equal((await send(h, "LG20", standLog("LG20", { when: hourAgo() }))).status, 200);
  await sleep(60);
  assert.deepEqual((await check(h, "LG10", "f-stand", log.key)).body.last, { key: log.key, status: "failed" });
  row = await rowOf(h, log.key);
  assert.equal(row.error, "Watchtower has no record of this form, so it did not arrive. It can be sent again.");
}));

test("a gateway that got no answer from Watchtower (504): the form may be stored, so it is not called failed", () => fresh(async (h, w) => {
  w.set({ post: "gateway" });
  const log = standLog("LG10");
  assert.equal((await send(h, "LG10", log)).status, 502);
  w.set({ post: "ok" });
  assert.equal((await rowOf(h, log.key)).status, "unknown");
  await sleep(60);
  assert.deepEqual((await check(h, "LG10", "f-stand", log.key)).body.last, { key: log.key, status: "sent" });
  assert.equal(w.stored("f-stand"), 1);
  w.set({ post: "500" });
  const other = standLog("LG20");
  assert.equal((await send(h, "LG20", other)).status, 502);
  assert.equal((await rowOf(h, other.key)).status, "failed", "a plain error from Watchtower itself is as before");
}));

test("two partners who name each other and send in the same minute: the one whose form arrived is never told it did not", () => fresh(async (h, w) => {
  assert.equal((await send(h, "B1", standLog("B1", { when: hourAgo() }))).status, 200);
  const when = minute(), both = (lg) => { const b = standLog(lg, { when }); b.answers[0].items[0].value = [{ id: UID.LG10 }, { id: UID.LG20 }]; return b; };
  w.set({ post: "reset" });
  const first = both("LG10");
  assert.equal((await send(h, "LG10", first)).status, 502, "LG10's never arrives");
  w.set({ post: "lost" });
  const second = both("LG20");
  assert.equal((await send(h, "LG20", second)).status, 502, "LG20's arrives, only the answer is lost");
  w.set({ post: "ok" });
  await sleep(60);
  await check(h, "LG20", "f-stand", second.key);
  await sleep(3100);
  await check(h, "LG20", "f-stand", second.key);
  assert.notEqual((await rowOf(h, second.key)).status, "failed");
  for (const lg of ["LG10", "LG20"]) assert.equal((await todayOf(h, lg)).stand.done, true, `${lg}: the one form counts for both`);
}));

test("when the hub cannot tell, an admin who looked in Watchtower can free the guard, and nobody else can", () => fresh(async (h, w) => {
  w.set({ post: "hang" });
  const log = standLog("LG10");
  assert.equal((await send(h, "LG10", log)).status, 502);
  w.set({ post: "ok" });
  await sleep(3100);
  await check(h, "LG10", "f-stand", log.key);
  assert.equal((await rowOf(h, log.key)).error, NO_PROOF);
  assert.equal((await rowOf(h, log.key)).ask, true, "the list offers the button");
  assert.match((await h.admin("/store/watchtower/overview")).body.pull.note, /some it cannot clear up by itself: see “Sent from the hub”/);
  assert.notEqual((await h.guard("/store/watchtower/sends", "LG10", PIN, { method: "POST", body: { notThere: log.key } })).status, 200, "not a guard");
  assert.equal((await rowOf(h, log.key)).status, "unknown");
  assert.equal((await h.admin("/store/watchtower/sends", "POST", { notThere: log.key })).status, 200);
  const row = await rowOf(h, log.key);
  assert.equal(row.status, "failed");
  assert.equal(row.error, "BEACH1 looked in Watchtower and this form is not there. It can be sent again.");
  assert.deepEqual((await check(h, "LG10", "f-stand", log.key)).body.last, { key: log.key, status: "failed" }, "the guard's window says it can be sent again");
  assert.equal((await send(h, "LG10", standLog("LG10"))).status, 200);
  assert.equal((await todayOf(h, "LG10")).stand.done, true);
  // The list is short: a send that is not confirmed stays on top of it, however many forms were sent after it.
  w.set({ post: "hang" });
  const open = standLog("B2");
  assert.equal((await send(h, "B2", open)).status, 502);
  w.set({ post: "ok" });
  await sleep(1100);
  assert.equal((await send(h, "LG20", standLog("LG20"))).status, 200);
  assert.equal((await h.admin("/store/watchtower/sends")).body.sends[0].key, open.key);
  // A send that did arrive cannot be marked as missing.
  const sent = (await h.admin("/store/watchtower/sends")).body.sends.find((s) => s.status === "sent");
  assert.equal((await h.admin("/store/watchtower/sends", "POST", { notThere: sent.key })).status, 409);
  assert.equal((await rowOf(h, sent.key)).status, "sent");
}));
