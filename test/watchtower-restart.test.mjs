// Sending logs to Watchtower: a hub that stops in the middle of a send, and sends an older hub left behind.
// Every test here has a hub of its own and its own stand-in Watchtower (test/watchtower-standin.mjs). Run with: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { startHub, PIN, addDays } from "./helpers.mjs";
import { startStandIn } from "./watchtower-standin.mjs";
import { sleep, FAST, GUARD_FORMS, minute, quiet, standLog, send, startAgain } from "./watchtower-kit.mjs";

// ---------- 6. The hub stops in the middle of a send ----------

test("a hub that stops in the middle of a send does not leave the form \"sending\" for good, and never counts it as done", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hub-restart-"));
  const dbPath = join(dir, "hub.db");
  const wt2 = await startStandIn();
  let h1 = null, h2 = null;
  try {
    h1 = await startHub({ ...wt2.env, ...FAST, WT_SEND_TIMEOUT_MS: "20000", DB_PATH: dbPath });
    assert.equal((await h1.admin("/store/config/watchtower", "PUT", { data: { guardForms: GUARD_FORMS } })).status, 200);
    assert.equal((await h1.admin("/store/watchtower/training")).status, 200);
    await quiet(h1);

    // Watchtower stores the form but has not answered yet when the hub is stopped.
    wt2.set({ post: "hangStored" });
    const log = standLog("LG10");
    const inFlight = send(h1, "LG10", log).catch(() => null);
    for (let i = 0; i < 100 && !wt2.sends().length; i++) await sleep(50);
    assert.equal(wt2.sends().length, 1, "the form reached Watchtower");
    await h1.stop();
    await inFlight;
    wt2.set({ post: "ok", get: "500" });   // for now Watchtower cannot be read, so nothing can confirm the send

    // What the stopped hub left behind, read straight from its database; a Master Training Log send is left the same way.
    const db = new DatabaseSync(dbPath);
    assert.equal(db.prepare("SELECT status FROM watchtower_sends WHERE key = ?").get(log.key).status, "sending");
    db.prepare("INSERT INTO training_wt_sends (src, log_id, guard, form_id, status, body) VALUES ('physical', 999, 'LG10', 'f-train', 'sending', '{}')").run();
    db.close();

    h2 = await startAgain(dbPath, { ...wt2.env, ...FAST });
    const admin = async (path) => (await fetch(h2.base + path, { headers: { cookie: h1.cookie, "x-requested-with": "bps" } })).json();
    const guard = async (path) => (await fetch(h2.base + path, { headers: { "x-guard-id": "LG10", "x-access-pin": PIN, "x-requested-with": "bps", "x-forwarded-for": "10.8.0.1" } })).json();
    const row = (await admin("/store/watchtower/sends")).sends.find((x) => x.key === log.key);
    assert.equal(row.status, "unknown", "no longer \"sending\"");
    assert.equal(row.error, "The hub restarted while this was being sent, so it never heard Watchtower's answer.");
    const counts = (await admin("/store/watchtower/training")).counts;
    assert.equal(counts.sending, undefined, "the training send is not left \"sending\" either");
    assert.equal(counts.unknown, 1);
    const t = (await guard("/public/schedule?id=LG10")).wtToday;
    assert.equal(t.stand.done, false, "not counted as done");
    assert.ok(t.stand.pending, "shown as not confirmed yet");

    // The next look in Watchtower finds the form, so it is settled as sent: one form, no second send.
    wt2.set({ get: "ok" });
    for (let i = 0; i < 100 && (await admin("/store/watchtower/overview")).pull.reading; i++) await sleep(100);
    await sleep(60);
    const c = await guard(`/public/watchtower/form?form=f-stand&id=LG10&check=${log.key}`);
    assert.equal(c.pending, undefined);
    assert.deepEqual(c.last, { key: log.key, status: "sent" });
    assert.equal(wt2.sends().length, 1);
  } finally {
    await h2?.stop();
    await h1?.stop();
    await wt2.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---------- Sends stored before this change ----------

test("unclear sends an older hub left behind: the last two days are checked, older ones stay \"not confirmed\", and nothing is sent again", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hub-old-"));
  const dbPath = join(dir, "hub.db");
  const wt4 = await startStandIn();
  let h1 = null, h2 = null;
  try {
    h1 = await startHub({ ...wt4.env, ...FAST, DB_PATH: dbPath });
    assert.equal((await h1.admin("/store/config/watchtower", "PUT", { data: { guardForms: GUARD_FORMS } })).status, 200);
    assert.equal((await h1.admin("/store/config/wttrain", "PUT", { data: { on: true, from: new Date(Date.now() - 10 * 864e5).toISOString() } })).status, 200);
    assert.equal((await h1.admin("/store/watchtower/sends")).status, 200);
    assert.equal((await h1.admin("/store/watchtower/training")).status, 200);
    // Two workouts, so the Master Training Log sends below belong to real logs.
    for (const lg of ["LG10", "LG20"]) assert.equal((await h1.guard("/public/training/log", lg, PIN, { method: "POST", body: { id: lg, workout: "run1" } })).status, 200);
    await quiet(h1);
    await h1.stop();

    // What an older hub left behind, written straight into its database.
    const old = minute(5), recent = minute(1.25), oldDay = addDays(h1.today, -5);
    const db = new DatabaseSync(dbPath);
    const put = (key, lg, status, ago, when) => db.prepare("INSERT INTO watchtower_sends (key, form_id, form_name, sent_by, at, status, summary, body) VALUES (?, 'f-stand', 'Daily Check Out Log', ?, datetime('now', ?), ?, 'old', ?)")
      .run(key, lg, ago, status, JSON.stringify({ creationDateTime: when, answers: standLog(lg, { when }).answers }));
    put("old-unclear", "LG10", "unknown", "-5 days", old);          // five days old: too old to check
    put("old-sending", "LG20", "sending", "-5 days", old);          // the hub stopped in the middle of it, five days ago
    put("recent-lost", "B1", "unknown", "-30 hours", recent);       // yesterday, and Watchtower does not have it
    put("recent-there", "B2", "unknown", "-30 hours", recent);      // yesterday, and Watchtower has it
    wt4.seed("f-stand", { creationDateTime: recent, answers: standLog("B2", { when: recent }).answers });
    // One of its sends that did get its answer: it shows that Watchtower keeps the created time the hub sends.
    put("recent-sent", "LG30", "sent", "-3 days", minute(4));
    db.prepare("UPDATE watchtower_sends SET response_id = ? WHERE key = 'recent-sent'").run(wt4.seed("f-stand", { creationDateTime: minute(4), answers: standLog("LG30", { when: minute(4) }).answers }));
    const logs = db.prepare("SELECT id, guard FROM training_logs ORDER BY id").all();
    assert.equal(logs.length, 2);
    db.prepare("UPDATE training_logs SET created_at = datetime('now', '-5 days')").run();
    // Master Training Log sends without a clear answer: one five days old, one from yesterday with nothing kept to
    // recognise it by (the older hub did not keep the form it sent).
    db.prepare("INSERT INTO training_wt_sends (src, log_id, guard, form_id, status, body, at) VALUES ('physical', ?, ?, 'f-train', 'unknown', ?, datetime('now', '-5 days'))").run(logs[0].id, logs[0].guard, JSON.stringify({ creationDateTime: old }));
    db.prepare("INSERT INTO training_wt_sends (src, log_id, guard, form_id, status, body, at) VALUES ('physical', ?, ?, 'f-train', 'unknown', NULL, datetime('now', '-30 hours'))").run(logs[1].id, logs[1].guard);
    db.close();

    // The new hub starts on that database. Its own sender runs every 0.3 s here.
    h2 = await startAgain(dbPath, { ...wt4.env, ...FAST, WTT_TICK_MS: "300" });
    const admin = async (path) => (await fetch(h2.base + path, { headers: { cookie: h1.cookie, "x-requested-with": "bps" } })).json();
    const asGuard = (lg, path, o = {}) => fetch(h2.base + path, { method: o.body ? "POST" : "GET", headers: { "x-guard-id": lg, "x-access-pin": PIN, "x-requested-with": "bps", "x-forwarded-for": "10.8.0.2", ...(o.body ? { "content-type": "application/json" } : {}) }, body: o.body ? JSON.stringify(o.body) : undefined });
    for (let i = 0; i < 100 && (await admin("/store/watchtower/overview")).pull.reading; i++) await sleep(100);
    await sleep(60);
    await (await asGuard("B1", "/public/watchtower/form?form=f-stand&id=B1&check=look")).json();   // the hub reads Watchtower now
    await sleep(1500);                                                                           // and its sender has had several turns

    const rows = Object.fromEntries((await admin("/store/watchtower/sends")).sends.map((r) => [r.key, r]));
    assert.equal(rows["old-unclear"].status, "unknown", "five days old: left as it is");
    assert.equal(rows["old-sending"].status, "unknown", "no longer \"sending\", and not called failed either");
    assert.equal(rows["old-sending"].error, "The hub restarted while this was being sent, so it never heard Watchtower's answer.");
    assert.equal(rows["recent-lost"].status, "failed", "yesterday's try that never arrived is settled");
    assert.equal(rows["recent-lost"].error, "Watchtower has no record of this form, so it did not arrive. It can be sent again.");
    assert.equal(rows["recent-there"].status, "sent", "yesterday's try that did arrive is settled too");
    assert.equal(rows["recent-there"].responseId, wt4.responses("f-stand").find((r) => r.creationDateTime === recent).id, "tied to the record Watchtower holds");

    // Nothing was sent to Watchtower again: no form, and neither Master Training Log entry.
    assert.equal(wt4.sends().length, 0, "the hub sent nothing by itself");
    const card = await admin("/store/watchtower/training");
    assert.equal(card.counts.unknown, 2, "both training sends still wait for a person");
    assert.equal(card.waiting, 0, "and neither is back in the queue");
    assert.deepEqual(card.open.map((r) => r.guard).sort(), ["LG10", "LG20"], "both are listed for the admin");

    // The old day reads "not confirmed" on the Overview (no sent time), and the old try does not hold today's log.
    const day = (await admin(`/store/watchtower/overview?week=${oldDay}`)).guards.find((g) => g.lg === "LG10").days.find((d) => d.date === oldDay);
    assert.equal(day.sent.stand, null);
    assert.ok(day.unsure.stand, "shown as not confirmed");
    const t = (await (await asGuard("LG10", "/public/schedule?id=LG10")).json()).wtToday;
    assert.equal(t.stand.done, false);
    assert.equal(t.stand.pending, null, "today's log is plainly due, not held by the old try");
    const again = await asGuard("LG10", "/public/watchtower/send", { body: standLog("LG10") });
    assert.equal(again.status, 200, "and today's log can be sent");
    assert.equal(wt4.sends().length, 1);
  } finally {
    await h2?.stop();
    await h1?.stop();
    await wt4.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});
