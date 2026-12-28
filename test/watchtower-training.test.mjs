// Training logs sent into the Master Training Log: an unclear send is never doubled and never dropped.
// Every test here has a hub of its own and its own stand-in Watchtower (test/watchtower-standin.mjs). Run with: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { startHub, PIN } from "./helpers.mjs";
import { startStandIn } from "./watchtower-standin.mjs";
import { sleep, FAST, GUARD_FORMS, quiet, fresh, check, NO_PROOF } from "./watchtower-kit.mjs";

// ---------- 7. Training logs sent into the Master Training Log ----------

test("Master Training Log: an unclear send is recognised when it shows up, sent once more only after a full look shows it is not there, and listed for the admin", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hub-training-"));
  const dbPath = join(dir, "hub.db");
  const wt3 = await startStandIn();
  let h = null, db = null;
  try {
    // The hub's own sender runs every 0.3 s here (every 2 minutes on the live hub).
    h = await startHub({ ...wt3.env, ...FAST, WTT_TICK_MS: "300", DB_PATH: dbPath });
    assert.equal((await h.admin("/store/config/watchtower", "PUT", { data: { guardForms: GUARD_FORMS } })).status, 200);
    assert.equal((await h.admin("/store/config/wttrain", "PUT", { data: { on: true, from: new Date(Date.now() - 36e5).toISOString() } })).status, 200);
    await quiet(h);
    db = new DatabaseSync(dbPath);
    // A workout is sent 15 minutes after it was logged (after Undo runs out): the test makes it that old.
    const logWorkout = async (lg) => {
      assert.equal((await h.guard("/public/training/log", lg, PIN, { method: "POST", body: { id: lg, workout: "run1" } })).status, 200);
      db.prepare("UPDATE training_logs SET created_at = datetime('now', '-20 minutes') WHERE created_at > datetime('now', '-15 minutes')").run();
    };
    const card = async () => (await h.admin("/store/watchtower/training")).body;
    const history = async (lg) => (await h.guard(`/public/training/history?id=${lg}`, lg, PIN)).body.entries;
    const look = async () => { await sleep(60); await check(h, "LG10", "f-stand"); };   // the hub reads Watchtower now
    const until = async (what, ok) => { for (let i = 0; i < 150; i++) { if (await ok()) return; await sleep(100); } throw new Error(`never happened: ${what}`); };
    const entriesFor = (uid) => wt3.responses("f-train").filter((r) => JSON.stringify(r.answers).includes(`"${uid}"`)).length;

    // (a) Watchtower stored the entry but the answer was lost.
    wt3.set({ post: "lost" });
    await logWorkout("LG10");
    await until("the hub tried to send LG10's workout", async () => (await card()).counts.unknown === 1);
    wt3.set({ post: "ok" });
    assert.equal(entriesFor("u-10"), 1, "Watchtower has the entry");
    let c = await card();
    assert.deepEqual(c.open.map((r) => [r.guard, r.status, r.day, r.title]), [["LG10", "unknown", h.today, "Run 1 mile"]], "listed for the admin with guard, date and training");
    await look();
    c = await card();
    assert.equal(c.counts.sent, 1, "recognised at the next look");
    assert.equal(c.counts.unknown, undefined);
    assert.deepEqual(c.open, []);
    const mine = await history("LG10");
    assert.equal(mine.length, 1, "listed once in the guard's history, not twice");
    assert.equal(mine[0].src, "hub");
    assert.equal(mine[0].wt, "sent");
    assert.equal(wt3.sends().length, 1, "and it was not sent again");

    // (b) The entry never reached Watchtower.
    wt3.set({ post: "hang" });
    await logWorkout("LG20");
    await until("the hub tried to send LG20's workout", async () => (await card()).counts.unknown === 1);
    wt3.set({ post: "ok" });
    const posts = wt3.sends().length;
    await look();
    assert.equal((await card()).counts.unknown, 1, "a look straight after the try proves nothing yet");
    await sleep(400);
    assert.equal(wt3.sends().length, posts, "nothing is sent again on a guess");
    await sleep(3000);
    await look();
    await until("the hub sent LG20's workout once more", async () => (await card()).counts.sent === 2);
    assert.equal(wt3.sends().length, posts + 1, "sent once more, exactly once");
    assert.equal(entriesFor("u-20"), 1, "one entry in Watchtower");
    assert.equal((await history("LG20")).length, 1);

    // (c) The hub sends a log again by itself only once. A second unclear answer is left for a person to decide.
    wt3.set({ post: "hang" });
    await logWorkout("B1");
    await until("the hub tried to send B1's workout", async () => (await card()).counts.unknown === 1);
    const tries = () => wt3.sends().length;
    const n0 = tries();
    await sleep(3100);
    await look();
    await until("the hub tried B1's workout once more", async () => tries() === n0 + 1 && (await card()).counts.unknown === 1);
    await sleep(3100);
    await look();
    await sleep(1000);
    assert.equal(tries(), n0 + 1, "no third try by itself");
    // A plain failure is listed too.
    wt3.set({ post: "500" });
    await logWorkout("B2");
    await until("the hub tried to send B2's workout", async () => (await card()).counts.failed === 1);
    c = await card();
    assert.deepEqual(c.open.map((r) => [r.guard, r.status]).sort(), [["B1", "unknown"], ["B2", "failed"]]);
    assert.ok(c.open.every((r) => r.day === h.today && r.title === "Run 1 mile"));

    // "Retry" on the admin card covers both.
    wt3.set({ post: "ok" });
    assert.equal((await h.admin("/store/watchtower/training", "POST", { retry: true })).status, 200);
    await until("both were sent", async () => (await card()).counts.sent === 4);
    c = await card();
    assert.deepEqual(c.open, []);
    assert.equal(entriesFor("u-b1"), 1);
    assert.equal(entriesFor("u-b2"), 1);
  } finally {
    db?.close();
    await h?.stop();
    await wt3.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Master Training Log in a Watchtower that puts its own time on entries: the hub does not send an entry a second time by itself", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hub-training-own-"));
  try {
    await fresh(async (h, w) => {
      assert.equal((await h.admin("/store/config/wttrain", "PUT", { data: { on: true, from: new Date(Date.now() - 36e5).toISOString() } })).status, 200);
      w.set({ made: "own", post: "lost" });
      assert.equal((await h.guard("/public/training/log", "LG10", PIN, { method: "POST", body: { id: "LG10", workout: "run1" } })).status, 200);
      const db = new DatabaseSync(join(dir, "hub.db"));
      db.prepare("UPDATE training_logs SET created_at = datetime('now', '-20 minutes')").run();
      db.close();
      const card = async () => (await h.admin("/store/watchtower/training")).body;
      for (let i = 0; i < 100 && (await card()).counts.unknown !== 1; i++) await sleep(100);
      w.set({ post: "ok" });
      assert.equal(w.stored("f-train"), 1, "Watchtower has the entry, only the answer was lost");
      await sleep(3100);
      await check(h, "LG10", "f-stand");
      await sleep(1500);   // the hub's own sender has had several turns
      assert.equal(w.stored("f-train"), 1, "still one entry");
      const c = await card();
      assert.equal(c.counts.unknown, 1, "it waits for a person");
      assert.equal(c.open[0].error, NO_PROOF, "and the card says why");
    }, { WTT_TICK_MS: "300", DB_PATH: join(dir, "hub.db") });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
