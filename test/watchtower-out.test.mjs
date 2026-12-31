// Watchtower, its forms and the daily logs are out of the hub (2026-12-31). Guards fill out every log in Watchtower itself.
// What was logged before sits read only in Settings > Old records until it is deleted.
// Run with: node --test test/watchtower-out.test.mjs
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { startHub, PIN } from "./helpers.mjs";

const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
const dir = mkdtempSync(join(tmpdir(), "hub-wtout-")), file = join(dir, "hub.db");
let hub;
before(async () => {
  // A hub that was in use before: it has the old tables, with what was sent and what was read back.
  const db = new DatabaseSync(file);
  db.exec(`CREATE TABLE watchtower_sends (key TEXT PRIMARY KEY, form_id TEXT NOT NULL, form_name TEXT, sent_by TEXT, at TEXT NOT NULL DEFAULT (datetime('now')), status TEXT NOT NULL, response_id TEXT, error TEXT, summary TEXT, body TEXT, attest TEXT, meta TEXT);
CREATE TABLE watchtower_responses (id TEXT PRIMARY KEY, form_id TEXT NOT NULL, form_name TEXT, day TEXT, at TEXT, lg TEXT, wt_user TEXT, wt_name TEXT, seen TEXT NOT NULL DEFAULT (datetime('now')));`);
  const sent = db.prepare("INSERT INTO watchtower_sends (key, form_id, form_name, sent_by, at, status, response_id) VALUES (?, ?, ?, ?, ?, ?, ?)");
  sent.run("k1", "f1", "Daily Cleaning Log", "LG10", "2026-12-20 20:00:00", "sent", "r1");
  sent.run("k2", "f1", "Daily Cleaning Log", "LG30", "2026-12-20 21:00:00", "failed", null);
  sent.run("k3", "f2", "BP Leadership Daily Updates", "B1", "2026-12-20 22:00:00", "sent", "r3");
  sent.run("k4", "f3", "Daily Check Out", "LG10", "2026-12-20 14:00:00", "sent", "r4");
  const back = db.prepare("INSERT INTO watchtower_responses (id, form_id, form_name, day, at, lg, wt_name) VALUES (?, ?, ?, ?, ?, ?, ?)");
  back.run("r1", "f1", "Daily Cleaning Log", "2026-12-20", "2026-12-20T20:00:00Z", "LG10", "Test Guard Ten");
  back.run("r5", "f1", "Daily Cleaning Log", "2026-12-21", "2026-12-21T20:00:00Z", "LG20", "Test Guard Twenty");
  back.run("r6", "f4", "M.O.T.E. - Conditions Report", "2026-12-20", "2026-12-20T15:00:00Z", "B2", "Test Captain");
  db.close();
  hub = await startHub({ DB_PATH: file });
});
after(async () => { await hub?.stop(); rmSync(dir, { recursive: true, force: true }); });

test("a page that is still open on a form hears that nothing was sent, and to use Watchtower", async () => {
  for (const [path, method] of [["send", "POST"], ["forms", "GET"], ["mine", "GET"], ["photo", "POST"]]) {
    const r = await hub.guard(`/public/watchtower/${path}`, "LG10", PIN, { method, ...(method === "POST" ? { body: { id: "LG10" } } : {}) });
    assert.equal(r.status, 410, path);
    assert.match(r.body.error, /NOTHING WAS SENT.*Watchtower/);
  }
  for (const path of ["overview", "forms", "log-report", "status", "lost"]) assert.ok([400, 404].includes((await hub.admin(`/store/watchtower/${path}`)).status), path);
});

test("the page has no form, no daily log and no link to Watchtower left", () => {
  const page = read("index.html"), found = page.match(/watchtower/gi) ?? [];
  assert.equal(found.length, 1, "only the line in Old records that says where the Cleaning Log is filled out now");
  assert.ok(page.includes("Guards now fill it out in Watchtower."));
  assert.ok(!/watchtower/i.test(read("tv.html")));
  for (const gone of ["Daily Logs", "Logs Complete", "Squad Check", "Leadership Daily", "Log Report", "Log streak", "log-report"]) assert.ok(!page.includes(gone), gone);
  // The server asks nobody for a Watchtower key and never calls it.
  assert.ok(!/WATCHTOWER_|https?:\/\/[^"`]*watchtower/.test(read("server.mjs")));
  assert.ok(!/watchtower/i.test(read("render.yaml")));
});

test("Old records: who sent the Cleaning Log, each log once, and only what was really sent", async () => {
  const r = await hub.admin("/store/old/cleaning");
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.days.map((d) => [d.day, d.logs.map((l) => l.by)]), [["2026-12-21", ["LG20"]], ["2026-12-20", ["LG10"]]]);
  assert.ok(!/Test Guard|Test Captain/.test(JSON.stringify(r.body)), "numbers only");
});

test("Old records: an item that is still held can be marked, and it is for admins only", async () => {
  await hub.admin("/store/old/lost"); // makes the table on a new hub
  const db = new DatabaseSync(file);
  db.prepare("INSERT INTO lost_items (key, kind, by, at, stand, note, status) VALUES ('wtout-0001', 'found', 'LG10', '2026-12-20T15:00:00Z', 5, 'Red towel', 'holding')").run();
  db.close();
  const [item] = (await hub.admin("/store/old/lost")).body.items;
  assert.equal(item.note, "Red towel");
  assert.equal((await hub.admin("/store/old/lost/status", "POST", { id: item.id, status: "returned" })).status, 200);
  assert.equal((await hub.admin("/store/old/lost")).body.items[0].status, "returned");
  for (const path of ["missing", "lost", "cleaning"]) {
    assert.equal((await fetch(`${hub.base}/store/old/${path}`)).status, 401, path);
    assert.notEqual((await hub.guard(`/store/old/${path}`, "LG10", PIN)).status, 200, path);
  }
});

test("the LT Checklist keeps the days that a form had ticked off", async () => {
  const db = new DatabaseSync(file);
  const rows = db.prepare("SELECT day, item, by FROM lt_checks ORDER BY item").all().map((r) => ({ ...r }));
  db.close();
  assert.deepEqual(rows, [{ day: "2026-12-20", item: "ltlog", by: "B1" }, { day: "2026-12-20", item: "mote", by: "B2" }]);
});

test("a profile keeps no Watchtower ID, also when an old page sends one", async () => {
  assert.equal((await hub.admin("/store/personnel/1010", "PATCH", { data: { wtId: 77 } })).status, 200);
  const doc = (await hub.admin("/store/snapshot")).body.docs.find((d) => d.collection === "personnel" && String(d.id) === "1010");
  assert.equal(doc.data.wtId, undefined);
});
