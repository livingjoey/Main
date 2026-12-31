// The clean-up (Joey 2026-12-31, "Delete everything, old reports too"): what the hub stored for the parts that were taken out is
// deleted for good at the first start, and nothing else is.
// Run with: node --test test/clean-up.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { gunzipSync, gzipSync } from "node:zlib";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startHub, PIN, addDays, beachToday } from "./helpers.mjs";
import { startAgain } from "./again.mjs";

const KEY = "clean-up-read-key-for-the-test-0123456789";
// Made-up words that must be nowhere in the hub's files afterwards.
const SECRET = ["Quillfeather", "Marmaduke", "31.77", "Tangerine", "Zanzibar", "Periwinkle", "Rutabaga", "386-555-0100", "Marzipan", "Kaleidoscope", "Wt-Fullname"];

test("names, pay, Watchtower, old reports and Melvin chats are gone from every file; schedules, hours and training stay", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hub-clean-")), DB_PATH = join(dir, "hub.db");
  let h = await startHub({ DB_PATH });
  const cookie = h.cookie, { today, week } = h, last = addDays(`${today.slice(0, 7)}-01`, -1), lastMonth = last.slice(0, 7);
  let db = null;
  try {
    assert.equal((await h.guard("/public/training/log", "LG10", PIN, { method: "POST", body: { id: "LG10", workout: "run1" } })).status, 200);
    assert.equal((await h.admin("/store/timeoff/8001", "PUT", { data: { id: 8001, personnelId: 1020, startDate: last, endDate: last, type: "vacation", note: "asked early", createdBy: "BEACH1" } })).status, 200);
    assert.equal((await h.admin(`/store/archive/save?month=${lastMonth}`, "POST")).status, 200);
    assert.equal((await h.admin("/store/gear/issues")).status < 500, true);
    await h.stop();

    // As the hub stored things before.
    db = new DatabaseSync(DB_PATH);
    const doc = (c, id) => JSON.parse(db.prepare("SELECT data FROM app_docs WHERE collection = ? AND id = ?").get(c, id).data);
    const put = (c, id, d) => db.prepare("INSERT INTO app_docs (collection, id, data, seq, updated_at) VALUES (?, ?, ?, 900, datetime('now')) ON CONFLICT(collection, id) DO UPDATE SET data = excluded.data").run(c, id, JSON.stringify(d));
    db.prepare("DELETE FROM app_docs WHERE collection = 'config' AND id = 'cleanout'").run();
    put("personnel", "1010", { ...doc("personnel", "1010"), name: "Quillfeather", hourlyRate: 31.77, rateHistory: [{ from: "2026-01-01", rate: 31.77 }], wtId: 5 });
    put("admins", "9001", { ...doc("admins", "9001"), displayName: "Marmaduke" });
    const w = doc("weeks", week), c = { id: "s1", kind: "out", whole: true, date: today, personnelId: 1020, who: "LG20", at: `${today}T12:00:00.000Z` };
    put("weeks", week, { ...w, weekNote: "Swim test with LG10 Quillfeather at nine", dailyChanges: { s1: c } });
    put("audit", today, { events: { 1: { id: 1, at: `${today}T15:00:00.000Z`, admin: "BEACH1", action: "Logged sick", detail: "LG10 Quillfeather · Stand 5" }, 2: { id: 2, at: `${today}T15:01:00.000Z`, admin: "BEACH1", action: "Rate updated", detail: "LG10 $31.77 → $32.10 from 2026-12-28" }, 3: { id: 3, at: `${today}T15:02:00.000Z`, admin: "BEACH1", action: "Updated fleet", detail: "ATV-3: repair was $75" } } });
    put("config", "wttrain", { on: true, names: { Tangerine: "LG10" } });
    put("config", "logsched", { squad: { note: "Tangerine" } });
    put("config", `fleetnotes-${today.slice(0, 7)}`, { entries: { a: { id: "a", at: `${today}T15:00:00.000Z`, by: "BEACH1", byName: "Marmaduke", text: "Tyre is flat" } } });
    db.exec(`CREATE TABLE watchtower_sends (key TEXT PRIMARY KEY, form_id TEXT, form_name TEXT, sent_by TEXT, at TEXT, status TEXT, response_id TEXT, body TEXT);
CREATE TABLE watchtower_responses (id TEXT PRIMARY KEY, form_id TEXT, form_name TEXT, day TEXT, at TEXT, lg TEXT, wt_name TEXT);
CREATE TABLE missing_events (id INTEGER PRIMARY KEY, key TEXT, status TEXT, by TEXT, at TEXT, info TEXT);
CREATE TABLE incident_notes (id INTEGER PRIMARY KEY, by TEXT, note TEXT);
CREATE TABLE lost_items (id INTEGER PRIMARY KEY, by TEXT, note TEXT, owner TEXT, phone TEXT);
CREATE TABLE IF NOT EXISTS ai_chats (id TEXT PRIMARY KEY, admin TEXT NOT NULL, created TEXT NOT NULL DEFAULT (datetime('now')), updated TEXT NOT NULL DEFAULT (datetime('now')), messages TEXT NOT NULL, view TEXT NOT NULL, notes TEXT NOT NULL);
INSERT INTO watchtower_sends VALUES ('k', 'f', 'Daily Cleaning Log', 'LG10', '2026-12-20 20:00:00', 'sent', 'r', 'Tangerine');
INSERT INTO watchtower_responses VALUES ('r', 'f', 'Daily Cleaning Log', '2026-12-20', '2026-12-20T20:00:00Z', 'LG10', 'Wt-Fullname');
INSERT INTO missing_events VALUES (1, 'a', 'closed', 'LG10', '2026-12-20 20:00:00', '{"name":"Zanzibar"}');
INSERT INTO incident_notes VALUES (1, 'LG10', 'Periwinkle');
INSERT INTO lost_items VALUES (1, 'LG10', 'Red towel Rutabaga', 'Rutabaga', '386-555-0100');
INSERT INTO ai_chats (id, admin, messages, view, notes) VALUES ('c', 'BEACH1', '["Marzipan"]', '[]', '[]');`);
    const alert = db.prepare("INSERT INTO push_log (day, type, title, body) VALUES (?, ?, ?, ?)");
    alert.run(today, "missing", "Missing person", "Boy, 6, Zanzibar"); alert.run(today, "message", "Message", "Meeting with LG10 Quillfeather at noon");
    db.prepare("INSERT INTO month_reports (month, size, data) VALUES (?, 12, ?)").run(lastMonth, Buffer.from("Kaleidoscope"));
    db.prepare("INSERT INTO week_pdfs (id, week, version, size, data) VALUES ('p1', ?, 1, 9, ?)").run(week, Buffer.from("%PDF-kept"));
    const saved = db.prepare("SELECT data FROM archive_months WHERE month = ?").get(lastMonth), snap = JSON.parse(gunzipSync(saved.data).toString());
    snap.data.personnel = snap.data.personnel.map((r) => ({ ...r, name: "Quillfeather", $rate: 31.77 }));
    snap.data.wtSends = [{ date: last, by: "LG10", form: "Tangerine" }]; snap.data.daily = [{ date: last, guard: "LG10", name: "Quillfeather", change: "Sick" }];
    snap.data.pushAlerts = [{ date: last, at: "a", type: "missing", title: "Missing person", message: "Zanzibar" }, { date: last, at: "b", type: "message", title: "Hello", message: "kept" }];
    snap.data.pushDeliveries = [{ date: last, alertAt: "a", title: "Missing person", guard: "LG10" }, { date: last, alertAt: "b", title: "Hello", guard: "LG10" }];
    snap.raw.personnel = snap.raw.personnel.map((r) => ({ ...r, name: "Quillfeather", hourlyRate: 31.77 }));
    db.prepare("UPDATE archive_months SET data = ? WHERE month = ?").run(gzipSync(Buffer.from(JSON.stringify(snap))), lastMonth);
    db.close(); db = null;
    for (const d of ["missing-photos", "lost-photos"]) { mkdirSync(join(dir, d)); writeFileSync(join(dir, d, "x.jpg"), "Zanzibar"); }

    const again = await startAgain(DB_PATH, { HUB_READ_KEY: KEY });
    h = again;
    assert.match(again.log.join(""), /\[clean-up\] \d+ records and 1 saved months cleaned, 5 tables deleted|\[clean-up\] \d+ records and 1 saved months cleaned, 6 tables deleted/);
    const get = async (path) => (await fetch(again.base + path, { headers: { cookie, "x-requested-with": "bps" } })).json();
    const zipped = await fetch(`${again.base}/store/archive/zip?range=month&key=${lastMonth}`, { headers: { cookie, "x-requested-with": "bps" } });
    assert.equal(zipped.status, 200, "the saved month still downloads");
    assert.equal((await get("/store/training/logs?from=" + today + "&to=" + today)).physical.length, 1, "training stays");
    const said = await (await fetch(`${again.base}/ro/clean-up`, { headers: { "x-hub-read-key": KEY } })).json();
    assert.deepEqual([said.months, said.disk, said.left], [1, true, []], "the read key can see that it finished");
    await h.stop();

    // Not one of the words is left in the database file or beside it, not even in deleted space.
    for (const f of ["hub.db", "hub.db-wal"]) if (existsSync(join(dir, f))) { const b = readFileSync(join(dir, f)); for (const s of SECRET) assert.ok(!b.includes(s), `${s} in ${f}`); }
    assert.deepEqual(["missing-photos", "lost-photos"].map((d) => existsSync(join(dir, d))), [false, false]);
    db = new DatabaseSync(DB_PATH);
    const kept = JSON.parse(gunzipSync(db.prepare("SELECT data FROM archive_months WHERE month = ?").get(lastMonth).data).toString());
    for (const s of SECRET) assert.ok(!JSON.stringify(kept).includes(s), `${s} in the saved month`);
    assert.deepEqual([kept.data.daily[0].change, kept.data.pushAlerts.length, kept.data.pushDeliveries.length, kept.data.timeOff.length, kept.data.personnel.length], ["Out", 1, 1, 1, 5]);
    // What was not part of it is as it was.
    const wk = doc("weeks", week);
    assert.deepEqual([wk.dailyChanges.s1.kind, wk.dailyChanges.s1.personnelId, wk.weekNote, Object.keys(wk.entries).length], ["out", 1020, "Swim test with LG10 at nine", 2]);
    const ev = doc("audit", today).events;
    assert.deepEqual([ev[1].action, ev[1].detail, ev[2].detail, ev[3].detail], ["Logged out", "LG10 · Stand 5", "LG10 (pay left out) → (pay left out) from 2026-12-28", "ATV-3: repair was $75"]);
    assert.equal(doc("config", `fleetnotes-${today.slice(0, 7)}`).entries.a.text, "Tyre is flat");
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM week_pdfs").get().n, 1, "a published schedule has numbers only and stays");
    assert.deepEqual(db.prepare("SELECT type, body FROM push_log WHERE type IN ('missing', 'message')").all().map((r) => ({ ...r })), [{ type: "message", body: "Meeting with LG10 at noon" }]);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM guard_pins").get().n, 5);
    const at = doc("config", "cleanout").at;
    db.close(); db = null;

    // It runs once.
    h = await startAgain(DB_PATH, {});
    assert.doesNotMatch(h.log.join(""), /\[clean-up\]/);
    await h.stop();
    db = new DatabaseSync(DB_PATH);
    assert.equal(doc("config", "cleanout").at, at);
  } finally { try { db?.close(); } catch {} await h.stop(); rmSync(dir, { recursive: true, force: true }); }
});
