// The Archive's overtime file and the full backup.
// Run with: npm test
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { inflateRawSync, crc32 } from "node:zlib";
import { mkdtempSync, mkdirSync, openSync, closeSync, rmSync, readdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import http from "node:http";
import net from "node:net";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { startHub, addDays, beachToday, PIN } from "./helpers.mjs";

let hub, fb, fbDir;
before(async () => { hub = await startHub(); });
after(async () => {
  await hub?.stop();
  await fb?.stop();
  if (fbDir) rmSync(fbDir, { recursive: true, force: true });
});

// ---------- small readers for what the hub sends back ----------
const download = async (path) => {
  const r = await fetch(hub.base + path, { headers: { cookie: hub.cookie, "x-requested-with": "bps" } });
  return { status: r.status, headers: r.headers, bytes: Buffer.from(await r.arrayBuffer()) };
};
// Reads a .zip from its list of files at the end (works for stored and deflated files).
function unzip(buf) {
  let end = buf.length - 22;
  while (end >= 0 && buf.readUInt32LE(end) !== 0x06054b50) end--;
  assert.ok(end >= 0, "the download is a .zip");
  const files = new Map();
  let at = buf.readUInt32LE(end + 16);
  for (let i = 0, n = buf.readUInt16LE(end + 10); i < n; i++) {
    assert.equal(buf.readUInt32LE(at), 0x02014b50);
    const method = buf.readUInt16LE(at + 10), size = buf.readUInt32LE(at + 20), nameLen = buf.readUInt16LE(at + 28), extraLen = buf.readUInt16LE(at + 30), noteLen = buf.readUInt16LE(at + 32), local = buf.readUInt32LE(at + 42);
    const name = buf.subarray(at + 46, at + 46 + nameLen).toString("utf8");
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const body = buf.subarray(start, start + size);
    files.set(name, method === 8 ? inflateRawSync(body) : Buffer.from(body));
    assert.equal(crc32(files.get(name)) >>> 0, buf.readUInt32LE(at + 16), `${name} arrived whole`);
    at += 46 + nameLen + extraLen + noteLen;
  }
  return files;
}
function csvRows(buf) {
  const text = buf.toString("utf8").replace(/^\uFEFF/, "");
  const rows = [];
  let row = [], cell = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') quoted = false; else cell += c; }
    else if (c === '"') quoted = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n") { row.push(cell); rows.push(row); row = []; cell = ""; }
    else if (c !== "\r") cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const [head, ...body] = rows.filter((r) => r.length > 1 || r[0]);
  return head ? body.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ""]))) : [];
}
const total = (rows, key) => Math.round(rows.reduce((s, r) => s + (Number(r[key]) || 0), 0) * 100) / 100;
const ok = (r, what) => assert.equal(r.status, 200, `${what}: ${JSON.stringify(r.body)}`);

// ---------- Overtime in the Archive ----------
// Joey's rule since Dec 21, 2026: overtime starts only after 40 hours actually worked in the week (Saturday to Friday).
// Sick time is not time worked. A shift on a regular day off and Extra time are not overtime by themselves.
// The overtime file and the Timecard audit file in the same .zip must tell the same story.
const lastWeek = () => addDays(hub.week, -7);
const day = (n) => addDays(lastWeek(), n);
let nextId = 7000;
const entry = (date, slotId, personnelId) => [`${date}|${slotId}`, { id: ++nextId, date, slotId, personnelId, locked: true, source: "manual", overrideReason: null, overrideBy: null, by: "BEACH1" }];
const change = (o) => { const id = String(++nextId); return [id, { id, by: "BEACH1", at: new Date().toISOString(), reason: null, time: null, details: null, ...o }]; };

async function lastWeekZip(pay = true) {
  // A month that has already ended may have been saved by the hub's own monthly job: save it again so it holds this test's week.
  const thisMonth = beachToday().slice(0, 7);
  for (const m of new Set([day(0).slice(0, 7), day(6).slice(0, 7)])) if (m < thisMonth) ok(await hub.admin(`/store/archive/save?month=${m}`, "POST"), `save ${m} again`);
  const z = await download(`/store/archive/zip?range=week&key=${lastWeek()}${pay ? "&pay=1" : ""}`);
  assert.equal(z.status, 200);
  return unzip(z.bytes);
}
const rowsFor = (files, name, guard) => csvRows(files.get(name)).filter((r) => r.guard === guard);

test("overtime in the Archive: set up last week for five people", async () => {
  // Two more stands so five people can work the same days.
  const stand = (id, n, slotId) => ({ id, code: `STAND-${n}`, kind: "stand", displayName: `Stand ${n}`, active: true, sortOrder: n * 10, defaultPresetId: null, openByDefault: true, startTime: null, endTime: null, slots: [{ id: slotId, name: "Slot 1", mode: "default", presetId: null, rule: null }], minGuards: 1 });
  ok(await hub.admin("/store/assignments/2007", "PUT", { data: stand(2007, 7, 3007) }), "stand 7");
  ok(await hub.admin("/store/assignments/2008", "PUT", { data: stand(2008, 8, 3008) }), "stand 8");
  // LG10: Monday and Tuesday are regular days off (0 = Saturday). LG30: the pay rate changes on the sixth day of the week.
  ok(await hub.admin("/store/personnel/1010", "PATCH", { data: { hourlyRate: 19.25, daysOff: [2, 3] } }), "LG10");
  ok(await hub.admin("/store/personnel/1020", "PATCH", { data: { hourlyRate: 17.5 } }), "LG20");
  ok(await hub.admin("/store/personnel/1030", "PATCH", { data: { hourlyRate: 20.33, rateHistory: [{ rate: 19.25, from: "0000-01-01", by: "BEACH1", at: "2026-01-01T12:00:00.000Z" }, { rate: 20.33, from: day(6), by: "BEACH1", at: "2026-01-01T12:00:00.000Z" }] } }), "LG30");
  ok(await hub.admin("/store/personnel/1001", "PATCH", { data: { hourlyRate: 28, partTime: true } }), "B1");
  ok(await hub.admin("/store/personnel/1002", "PATCH", { data: { hourlyRate: 30 } }), "B2");
  const entries = Object.fromEntries([
    // LG10: 8 h Saturday, 8 h Sunday, and a shift on Monday, a regular day off. 2 h Extra time on Sunday. 26 h in all.
    entry(day(0), 3005, 1010), entry(day(1), 3005, 1010), entry(day(2), 3005, 1010),
    // LG20: on a stand on Saturday, logged sick for the whole shift.
    entry(day(0), 3001, 1020),
    // LG30: six 8 h shifts, Sunday to Friday, plus 2.25 h Extra time on Tuesday. 50.25 h in all.
    ...[1, 2, 3, 4, 5, 6].map((n) => entry(day(n), 3001, 1030)),
    // B1 (10 h shifts, part time): five shifts, 50 h.
    ...[0, 1, 2, 3, 4].map((n) => entry(day(n), 3007, 1001)),
    // B2 (10 h shifts): three shifts, a Comp time day, a fourth shift, then a Vacation day.
    ...[0, 1, 2, 4].map((n) => entry(day(n), 3008, 1002)),
  ]);
  const dailyChanges = Object.fromEntries([
    change({ date: day(1), personnelId: 1010, kind: "extra", reason: "Late Out", hours: 2, from: "17:00", to: "19:00" }),
    change({ date: day(0), personnelId: 1020, kind: "sick" }),
    change({ date: day(3), personnelId: 1030, kind: "extra", reason: "Late Out", hours: 2.25, from: "17:00", to: "19:15" }),
  ]);
  ok(await hub.admin(`/store/weeks/${lastWeek()}`, "PUT", { data: { status: "published", publishedAt: new Date().toISOString(), publishedBy: "BEACH1", entries, dailyChanges, dayStatus: {}, slotCounts: {} } }), "last week");
  ok(await hub.admin("/store/timeoff/8001", "PUT", { data: { id: 8001, personnelId: 1002, startDate: day(3), endDate: day(3), type: "comp", note: "", createdBy: "BEACH1" } }), "comp day");
  ok(await hub.admin("/store/timeoff/8002", "PUT", { data: { id: 8002, personnelId: 1002, startDate: day(5), endDate: day(5), type: "vacation", note: "", createdBy: "BEACH1" } }), "vacation day");
});

test("a shift on a regular day off and Extra time are not overtime while the week is under 40 hours", async () => {
  const files = await lastWeekZip();
  const rows = rowsFor(files, "overtime.csv", "LG10");
  assert.deepEqual(rows.map((r) => [r.date, r.dayOff, r.workedH, r.otH, r.otPaid, r.why]), [
    [day(0), "", "8", "0", "", ""],
    [day(1), "", "10", "0", "", ""],
    [day(2), "yes", "8", "0", "", ""],
  ]);
  assert.equal(total(rows, "workedH"), 26);
});

test("a day logged sick counts as 0 hours worked in the overtime file", async () => {
  const files = await lastWeekZip();
  const rows = rowsFor(files, "overtime.csv", "LG20");
  assert.deepEqual(rows.map((r) => [r.date, r.posts, r.workedH, r.otH]), [[day(0), "Stand 1", "0", "0"]]);
  assert.equal(rowsFor(files, "timecard-audit/days.csv", "LG20")[0].sickH, "8");
});

test("past 40 hours worked the overtime is counted, and paid at the rate of each day, to the cent", async () => {
  const files = await lastWeekZip();
  const rows = rowsFor(files, "overtime.csv", "LG30");
  assert.deepEqual(rows.map((r) => [r.date, r.workedH, r.otH, r.hourly, r.otRate, r.otPaid]), [
    [day(1), "8", "0", "19.25", "28.88", ""],
    [day(2), "8", "0", "19.25", "28.88", ""],
    [day(3), "10.25", "0", "19.25", "28.88", ""],
    [day(4), "8", "0", "19.25", "28.88", ""],
    [day(5), "8", "2.25", "19.25", "28.88", "64.98"],   // 42.25 h by Thursday: 2.25 h over, at 1.5 x $19.25
    [day(6), "8", "8", "20.33", "30.5", "244"],         // 50.25 h by Friday: all 8 h over, at 1.5 x $20.33
  ]);
  assert.equal(rows[4].why, "Over 40 h worked this week (42.25 h by Thu)");
  assert.equal(rows[5].why, "Over 40 h worked this week (50.25 h by Fri)");
  assert.equal(total(rows, "otH"), 10.25);
  assert.equal(total(rows, "otPaid"), 308.98);
});

test("part time never earns overtime; Comp time counts toward the 40 hours and Vacation does not", async () => {
  const files = await lastWeekZip();
  const partTime = rowsFor(files, "overtime.csv", "B1");
  assert.equal(total(partTime, "workedH"), 50);
  assert.equal(total(partTime, "otH"), 0);
  assert.deepEqual(partTime.map((r) => r.why), ["", "", "", "", "Part time: not overtime"]);
  const comp = rowsFor(files, "overtime.csv", "B2");
  assert.deepEqual(comp.map((r) => [r.date, r.posts, r.workedH, r.otH, r.otPaid, r.why]), [
    [day(0), "Stand 8", "10", "0", "", ""],
    [day(1), "Stand 8", "10", "0", "", ""],
    [day(2), "Stand 8", "10", "0", "", ""],
    [day(3), "", "10", "0", "", "Comp time (10 h) counts toward the 40 h"],
    [day(4), "Stand 8", "10", "10", "450", "Over 40 h worked this week (50 h by Wed)"],
  ]);
});

test("the overtime file, the Timecard audit file and data.json in one .zip agree for every person", async () => {
  const files = await lastWeekZip();
  const overtime = csvRows(files.get("overtime.csv"));
  const weeks = csvRows(files.get("timecard-audit/weeks.csv")).filter((r) => r.week === lastWeek());
  for (const guard of ["LG10", "LG20", "LG30", "B1", "B2"]) {
    const mine = overtime.filter((r) => r.guard === guard), week = weeks.find((r) => r.guard === guard);
    assert.ok(week, `${guard} has a Timecard audit row`);
    assert.equal(total(mine, "workedH"), Number(week.workedH), `${guard}: hours worked`);
    assert.equal(total(mine, "otH"), Number(week.otH), `${guard}: overtime hours`);
  }
  assert.deepEqual(weeks.map((r) => [r.guard, r.workedH, r.otH]), [["B1", "50", "0"], ["B2", "50", "10"], ["LG10", "26", "0"], ["LG20", "0", "0"], ["LG30", "50.25", "10.25"]]);
  const json = JSON.parse(files.get("data.json").toString("utf8"));
  assert.deepEqual(json.data.overtime.map((r) => [r.date, r.guard, String(r.workedH), String(r.otH), String(r.$otPaid)]), overtime.map((r) => [r.date, r.guard, r.workedH, r.otH, r.otPaid]));
});

test("a Daily change saved under an old reason name still comes off the hours worked", async () => {
  // Two weeks back: LG20 works three 8 h shifts. Late by 1.5 h, left 2 h early, and a no-show, all under the old names.
  const week = addDays(hub.week, -14), d = (n) => addDays(week, n);
  const entries = Object.fromEntries([0, 1, 2].map((n) => entry(d(n), 3001, 1020)));
  const out = (date, reason, time) => change({ date, personnelId: 1020, kind: "out", reason, time });
  const dailyChanges = Object.fromEntries([out(d(0), "Late arrival", "10:30"), out(d(1), "Left early", "3:00 PM"), out(d(2), "No call / no show", null)]);
  ok(await hub.admin(`/store/weeks/${week}`, "PUT", { data: { status: "published", publishedAt: new Date().toISOString(), publishedBy: "BEACH1", entries, dailyChanges, dayStatus: {}, slotCounts: {} } }), "two weeks back");
  const thisMonth = beachToday().slice(0, 7);
  for (const m of new Set([d(0).slice(0, 7), d(6).slice(0, 7)])) if (m < thisMonth) ok(await hub.admin(`/store/archive/save?month=${m}`, "POST"), `save ${m} again`);
  const files = unzip((await download(`/store/archive/zip?range=week&key=${week}`)).bytes);
  assert.deepEqual(rowsFor(files, "overtime.csv", "LG20").map((r) => [r.date, r.workedH]), [[d(0), "6.5"], [d(1), "6"], [d(2), "0"]]);
  const days = rowsFor(files, "timecard-audit/days.csv", "LG20");
  assert.deepEqual(days.map((r) => [r.date, r.lateInMin, r.earlyOutMin, r.noCallNoShow, r.workedH]), [[d(0), "90", "", "", "6.5"], [d(1), "", "120", "", "6"], [d(2), "", "", "yes", "0"]]);
  assert.equal(rowsFor(files, "timecard-audit/weeks.csv", "LG20").find((r) => r.week === week).workedH, "12.5");
});

test("pay stays out of the overtime file unless it is asked for", async () => {
  const files = await lastWeekZip(false);
  const rows = csvRows(files.get("overtime.csv"));
  assert.ok(rows.length > 0);
  for (const key of ["hourly", "otRate", "otPaid"]) assert.equal(key in rows[0], false, key);
  assert.equal("otH" in rows[0], true);
  const json = JSON.parse(files.get("data.json").toString("utf8"));
  assert.equal(Object.keys(json.data.overtime[0]).some((k) => k.startsWith("$")), false);
});

// ---------- The full backup ----------
// Settings > Archive > Download full backup: one .zip with a copy of the whole database and the Lost and Found pictures.
// Only a signed-in admin can make it or fetch it. The copy is a temporary file beside the database, and it never stays.
const READ_KEY = "test-read-key-" + "k".repeat(30);
const jpeg = (fill, n = 3000) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(n, fill)]);
const asPhoto = (buf) => "data:image/jpeg;base64," + buf.toString("base64");
const LOST_PIC = jpeg(7), MISSING_PIC = jpeg(9);
const tempCopies = (dir = fbDir) => readdirSync(dir).filter((f) => f.startsWith("full-backup-"));
const fullFacts = async (h = fb) => (await h.admin("/store/archive")).body.fullBackup;
const fetchFull = async (id, h = fb) => {
  const r = await fetch(`${h.base}/store/backup/full?id=${id}`, { headers: { cookie: h.cookie } });
  return { status: r.status, headers: r.headers, bytes: Buffer.from(await r.arrayBuffer()) };
};
const until = async (what, check, ms = 8000) => {
  for (const end = Date.now() + ms; !(await check()); ) { assert.ok(Date.now() < end, what); await new Promise((r) => setTimeout(r, 50)); }
};
const tableCounts = (db) => Object.fromEntries(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all().map((t) => [t.name, db.prepare(`SELECT COUNT(*) AS n FROM "${t.name}"`).get().n]));
const liveCounts = () => { const db = new DatabaseSync(join(fbDir, "hub.db"), { readOnly: true }); try { return tableCounts(db); } finally { db.close(); } };

test("full backup: a temporary copy left behind by a crash is removed when the hub starts", async () => {
  fbDir = mkdtempSync(join(tmpdir(), "hub-backup-test-"));
  writeFileSync(join(fbDir, "full-backup-0123456789abcdef.tmp"), "left behind");
  writeFileSync(join(fbDir, "full-backup-0123456789abcdef.tmp-journal"), "left behind");
  writeFileSync(join(fbDir, "someone-elses-file.tmp"), "not the hub's");
  fb = await startHub({ DB_PATH: join(fbDir, "hub.db"), HUB_READ_KEY: READ_KEY });
  assert.deepEqual(tempCopies(), []);
  assert.ok(existsSync(join(fbDir, "someone-elses-file.tmp")), "only the hub's own leftovers are removed");
  assert.match(fb.log.join(""), /\[backup\] removed a leftover temporary copy: full-backup-0123456789abcdef\.tmp/);
});

test("full backup: only a signed-in admin can make it or fetch it", async () => {
  // The read-only key and the guard's PIN are both good ones, so a refusal below is about who is asking.
  assert.equal((await fb.anyone("/ro", { headers: { "x-hub-read-key": READ_KEY } })).status, 200);
  assert.equal((await fb.guard("/public/schedule?id=LG10", "LG10", PIN)).status, 200);
  const callers = {
    "no sign-in": (path, method) => fb.anyone(path, { method, headers: { "x-requested-with": "bps" } }),
    "the read-only key": (path, method) => fb.anyone(path, { method, headers: { "x-hub-read-key": READ_KEY, "x-requested-with": "bps" } }),
    "the read-only key sent as Bearer": (path, method) => fb.anyone(path, { method, headers: { authorization: `Bearer ${READ_KEY}`, "x-requested-with": "bps" } }),
    "a guard PIN": (path, method) => fb.guard(path, "LG10", PIN, { method }),
  };
  for (const [who, call] of Object.entries(callers)) {
    for (const [path, method] of [["/store/backup/full", "POST"], ["/store/backup/full?id=0123456789abcdef0123456789abcdef", "GET"], ["/store/backup", "GET"]]) {
      const r = await call(path, method);
      assert.equal(r.status, 401, `${who}: ${method} ${path}`);
      assert.equal(r.body.error, "Sign in required.");
    }
  }
  // The read-only addresses have no backup at all.
  for (const path of ["/ro/backup", "/ro/backup/full", "/ro/store/backup/full"]) assert.equal((await fb.anyone(path, { headers: { "x-hub-read-key": READ_KEY } })).status, 404, path);
  assert.deepEqual(tempCopies(), [], "no copy was made for any of them");
  assert.equal((await fullFacts()).busy, false);
  assert.equal((await fullFacts()).last, null);
});

test("full backup: one .zip holds the whole database and the Lost and Found pictures, and the temporary copy is removed", async () => {
  // A used hub: a Lost and Found item with a picture, and an open Missing Person report with a photo.
  ok(await fb.guard("/public/missing/lost", "LG10", PIN, { method: "POST", body: { key: "test-lost-0001", at: new Date(Date.now() - 6e5).toISOString(), stand: 5, loc: "", note: "Blue cooler", img: asPhoto(LOST_PIC) } }), "lost item");
  const report = await fb.guard("/public/missing/report", "LG10", PIN, { method: "POST", body: { key: "test-miss-0001", age: 8, name: "Test Child", stand: 5 } });
  ok(report, "missing person report");
  ok(await fb.guard("/public/missing/photo", "LG10", PIN, { method: "POST", body: { id: report.body.id, img: asPhoto(MISSING_PIC) } }), "missing person photo");
  const lostPics = readdirSync(join(fbDir, "lost-photos"));
  assert.equal(lostPics.length, 1);
  assert.equal(readdirSync(join(fbDir, "missing-photos")).length, 1);

  const before = liveCounts();
  const made = await fb.admin("/store/backup/full", "POST");
  ok(made, "make the backup");
  const after = liveCounts();
  assert.match(made.body.name, /^beach-patrol-full-backup-\d{4}-\d{2}-\d{2}\.zip$/);
  assert.equal(made.body.pictures, 1);
  assert.equal(tempCopies().length, 1, "the copy waits beside the database");
  assert.match(tempCopies()[0], /^full-backup-[0-9a-f]{16}\.tmp$/);
  assert.equal((await fullFacts()).busy, true);

  // One at a time, and said in plain words.
  const second = await fb.admin("/store/backup/full", "POST");
  assert.equal(second.status, 409);
  assert.equal(second.body.error, "A backup is already being made. Wait a few minutes, then try again.");
  // A wrong address does not get the file and does not spoil the one that is waiting.
  for (const id of ["", "0123456789abcdef0123456789abcdef"]) assert.equal((await fetchFull(id)).status, 404);

  const got = await fetchFull(made.body.id);
  assert.equal(got.status, 200);
  assert.equal(got.headers.get("content-type"), "application/zip");
  assert.equal(got.headers.get("content-disposition"), `attachment; filename="${made.body.name}"`);
  assert.equal(got.headers.get("cache-control"), "no-store");
  assert.equal(Number(got.headers.get("content-length")), got.bytes.length);
  const files = unzip(got.bytes);
  assert.deepEqual([...files.keys()], ["README.txt", "beach-patrol.db", `lost-photos/${lostPics[0]}`]);
  assert.ok(files.get(`lost-photos/${lostPics[0]}`).equals(LOST_PIC), "the Lost and Found picture is the one that was sent in");
  assert.ok(!got.bytes.includes(MISSING_PIC), "the Missing Person photo is nowhere in the download");
  assert.match(files.get("README.txt").toString(), /Keep this file somewhere safe\. It holds everyone's sign-in records\./);
  assert.match(files.get("README.txt").toString(), /Not inside:\s+- The photo on an open Missing Person report/);

  // The database inside opens, passes SQLite's own check, and has every table with every row.
  assert.equal(files.get("beach-patrol.db").length, made.body.databaseBytes);
  const copyPath = join(fbDir, "copy-under-test.db");
  writeFileSync(copyPath, files.get("beach-patrol.db"));
  const copy = new DatabaseSync(copyPath, { readOnly: true });
  try {
    assert.equal(copy.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
    assert.equal(copy.prepare("PRAGMA journal_mode").get().journal_mode, "delete", "one plain file, nothing beside it");
    const inCopy = tableCounts(copy);
    assert.deepEqual(Object.keys(inCopy), Object.keys(before));
    for (const [t, n] of Object.entries(inCopy)) assert.ok(n >= Math.min(before[t], after[t]) && n <= Math.max(before[t], after[t]), `${t}: ${n} rows in the copy, ${before[t]} to ${after[t]} in the hub`);
    assert.equal(inCopy.guard_pins, 5);
    assert.equal(inCopy.lost_items, 1);
    assert.equal(inCopy.missing_events, 1);
    // The sign-in records are the hub's own, so the same password and PINs work after a restore.
    const live = new DatabaseSync(join(fbDir, "hub.db"), { readOnly: true });
    try {
      const admins = (db) => db.prepare("SELECT id, data FROM app_docs WHERE collection = 'admins' ORDER BY id").all();
      assert.deepEqual(admins(copy), admins(live));
      assert.ok(JSON.parse(admins(copy)[0].data).hash, "the admin's scrambled password is inside");
      assert.deepEqual(copy.prepare("SELECT person, state, salt, hash FROM guard_pins ORDER BY person").all(), live.prepare("SELECT person, state, salt, hash FROM guard_pins ORDER BY person").all());
    } finally { live.close(); }
  } finally { copy.close(); rmSync(copyPath, { force: true }); }

  // Afterwards: the temporary copy is gone, the hub remembers the backup, and the server log names the admin.
  await until("the temporary copy is removed after the download", () => tempCopies().length === 0);
  await until("the hub is ready for the next backup", async () => (await fullFacts()).busy === false);
  const facts = await fullFacts();
  assert.equal(facts.last.by, "BEACH1");
  assert.equal(facts.last.bytes, got.bytes.length);
  assert.equal(made.body.bytes, got.bytes.length, "the size the page was told is the size that arrived");
  assert.equal(facts.last.pictures, 1);
  assert.ok(Math.abs(Date.now() - Date.parse(facts.last.at)) < 60000);
  assert.ok(facts.about > 0);
  assert.match(fb.log.join(""), new RegExp(`\\[backup\\] full backup downloaded by BEACH1 at ${facts.last.at.replace(/[.]/g, "\\.")}: ${got.bytes.length} bytes`));
  assert.equal((await fetchFull(made.body.id)).status, 404, "the same address does not work twice");
});

test("full backup: a download that is cut off leaves no temporary copy and does not block the next backup", async () => {
  // Make the database big enough that the download cannot finish in one gulp.
  const db = new DatabaseSync(join(fbDir, "hub.db"));
  try {
    db.exec("PRAGMA busy_timeout = 5000; CREATE TABLE IF NOT EXISTS zz_test_filler (data BLOB NOT NULL)");
    const add = db.prepare("INSERT INTO zz_test_filler (data) VALUES (?)");
    for (let i = 0; i < 40; i++) add.run(randomBytes(1 << 20));
  } finally { db.close(); }
  const lastBefore = (await fullFacts()).last;
  const made = await fb.admin("/store/backup/full", "POST");
  ok(made, "make the backup");
  assert.ok(made.body.databaseBytes > 40 << 20);
  assert.equal(tempCopies().length, 1);
  // Start the download and hang up after the first piece.
  const taken = await new Promise((resolve, reject) => {
    const req = http.get(`${fb.base}/store/backup/full?id=${made.body.id}`, { headers: { cookie: fb.cookie } }, (res) => {
      let n = 0;
      res.once("data", (d) => { n = d.length; req.destroy(); });
      res.once("close", () => resolve(n));
    });
    req.on("error", () => {});
    setTimeout(() => reject(new Error("the download never started")), 8000).unref();
  });
  assert.ok(taken > 0 && taken < made.body.databaseBytes);
  await until("the temporary copy is removed after a cut-off download", () => tempCopies().length === 0);
  await until("the hub is ready for the next backup", async () => (await fullFacts()).busy === false);
  assert.deepEqual((await fullFacts()).last, lastBefore, "a download that did not finish is not remembered as a backup");
  assert.match(fb.log.join(""), /\[backup\] the full backup download for BEACH1 did not finish/);
  assert.equal((await fetchFull(made.body.id)).status, 404);

  // The next one works, and the big file arrives whole (unzip checks every file against its checksum).
  const next = await fb.admin("/store/backup/full", "POST");
  ok(next, "make the next backup");
  assert.equal(next.body.pictures, 1);
  // A picture the hub deletes between the two steps is left out, and the download is still a whole .zip.
  for (const f of readdirSync(join(fbDir, "lost-photos"))) rmSync(join(fbDir, "lost-photos", f));
  const got = await fetchFull(next.body.id);
  assert.equal(got.status, 200);
  assert.equal(Number(got.headers.get("content-length")), got.bytes.length);
  const files = unzip(got.bytes);
  assert.deepEqual([...files.keys()], ["README.txt", "beach-patrol.db"]);
  assert.equal(files.get("beach-patrol.db").length, next.body.databaseBytes);
  assert.match(files.get("README.txt").toString(), /the Lost and Found pictures \(0\)/);
  await until("the temporary copy is removed", () => tempCopies().length === 0);
  assert.equal((await fullFacts()).last.pictures, 0);
});

test("full backup: a copy that is never fetched is removed after the wait", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hub-backup-test-"));
  const h = await startHub({ DB_PATH: join(dir, "hub.db"), FULL_BACKUP_WAIT_MS: "300" });
  try {
    const made = await h.admin("/store/backup/full", "POST");
    ok(made, "make the backup");
    await until("the copy nobody fetched is removed", () => tempCopies(dir).length === 0);
    await until("the hub is ready for the next backup", async () => (await fullFacts(h)).busy === false);
    assert.equal((await fetchFull(made.body.id, h)).status, 404);
    assert.equal((await fullFacts(h)).last, null);
    assert.match(h.log.join(""), /\[backup\] the full backup made for BEACH1 was not downloaded; the temporary copy was removed/);
  } finally { await h.stop(); rmSync(dir, { recursive: true, force: true }); }
});

test("the old /store/backup download still works and says it is not a full backup", async () => {
  const r = await fb.admin("/store/backup");
  ok(r, "old backup");
  assert.equal(r.body.app, "beach-patrol-scheduler");
  assert.ok(r.body.docs.some((d) => d.collection === "personnel"));
  assert.match(r.body.note, /This is not a full backup/);
  assert.ok(!JSON.stringify(r.body).includes('"hash"'), "no scrambled passwords in this one");
});

// ---------- Putting a full backup back ----------
// restore-check.mjs checks a backup file and, when asked, unpacks it for a hub to start from (DEPLOY.md, "Restoring from a
// full backup"). It must refuse a damaged file, must never delete what is already there, and a hub started from what it
// unpacks must know the same admins, PINs and pictures.
const checkScript = fileURLToPath(new URL("../restore-check.mjs", import.meta.url));
const serverScript = fileURLToPath(new URL("../server.mjs", import.meta.url));
const restoreCheck = (args, env = {}) => spawnSync(process.execPath, ["--disable-warning=ExperimentalWarning", checkScript, ...args], { encoding: "utf8", env: { PATH: process.env.PATH, ...env } });
let backupZip, restoredPic;

test("restore-check: a good full backup passes, a damaged or cut-off one is refused", async () => {
  ok(await fb.guard("/public/missing/lost", "LG20", PIN, { method: "POST", body: { key: "test-lost-0002", at: new Date(Date.now() - 6e5).toISOString(), stand: 1, loc: "", note: "Red towel", img: asPhoto(LOST_PIC) } }), "lost item");
  const made = await fb.admin("/store/backup/full", "POST");
  ok(made, "make the backup");
  const got = await fetchFull(made.body.id);
  assert.equal(got.status, 200);
  restoredPic = [...unzip(got.bytes).keys()].find((n) => n.startsWith("lost-photos/"));
  mkdirSync(join(fbDir, "dl"));
  backupZip = join(fbDir, "dl", made.body.name);
  writeFileSync(backupZip, got.bytes);

  const good = restoreCheck([backupZip]);
  assert.equal(good.status, 0, good.stderr);
  assert.match(good.stdout, /Database: SQLite's own check says ok\./);
  assert.match(good.stdout, /Admins\s+1 \(BEACH1\)/);
  assert.match(good.stdout, /Guards with a PIN\s+5\n/);
  // The earlier test deleted the first report's picture behind the hub's back: the check says so and still passes.
  assert.match(good.stdout, /Lost and Found pictures\s+2 named in the database, 1 of them in this backup/);
  assert.match(good.stdout, /NOTE: 1 picture\(s\) named in the database are not in the backup\./);
  assert.match(good.stdout, /Rows in each of the \d+ tables:\n.*guard_pins 5 /);
  assert.match(good.stdout, /This backup looks good\.\n$/);
  assert.deepEqual(readdirSync(join(fbDir, "dl")), [made.body.name], "the check leaves nothing behind");

  const damaged = join(fbDir, "dl", "damaged.zip"), hurt = Buffer.from(got.bytes);
  hurt.fill(0x58, 5 << 20, (5 << 20) + 64);
  writeFileSync(damaged, hurt);
  const bad = restoreCheck([damaged]);
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /STOP: beach-patrol\.db inside the \.zip is damaged/);
  const cut = join(fbDir, "dl", "cut-off.zip");
  writeFileSync(cut, got.bytes.subarray(0, got.bytes.length - 4000));
  const short = restoreCheck([cut]);
  assert.equal(short.status, 1);
  assert.match(short.stderr, /STOP: The end of the \.zip is missing/);
  assert.equal(restoreCheck([join(fbDir, "dl", "no-such-file.zip")]).status, 1);
  rmSync(damaged); rmSync(cut);
});

test("restore-check --unpack: refuses while the hub uses the database, and moves old files aside instead of deleting them", async () => {
  // A folder that already holds a database and a picture, like a server's disk before a restore.
  const disk = join(fbDir, "disk");
  mkdirSync(join(disk, "lost-photos"), { recursive: true });
  writeFileSync(join(disk, "beach-patrol.db"), "the old database");
  writeFileSync(join(disk, "beach-patrol.db-wal"), "its helper file");
  writeFileSync(join(disk, "lost-photos", "old.jpg"), "an old picture");
  const before = () => readdirSync(disk).sort().join(" ");
  // The hub is still set to use it: nothing happens.
  const inUse = restoreCheck([backupZip, "--unpack", disk], { DB_PATH: join(disk, "beach-patrol.db") });
  assert.equal(inUse.status, 1);
  assert.match(inUse.stderr, /STOP: The hub is set to use the database in .* right now \(DB_PATH\)\. Nothing was changed\./);
  assert.equal(before(), "beach-patrol.db beach-patrol.db-wal lost-photos");
  // A running program has the file open: nothing happens (this is looked up the Linux way).
  if (process.platform === "linux") {
    const held = openSync(join(disk, "beach-patrol.db"), "r");
    try {
      const open = restoreCheck([backupZip, "--unpack", disk]);
      assert.equal(open.status, 1);
      assert.match(open.stderr, /STOP: A running program \(the hub\) has the database in .* open right now\. Nothing was changed\./);
    } finally { closeSync(held); }
    assert.equal(before(), "beach-patrol.db beach-patrol.db-wal lost-photos");
  }
  // Free to go: the backup is checked, the old files are moved aside, the new ones are put in place.
  const done = restoreCheck([backupZip, "--unpack", disk], { DB_PATH: join(disk, "standby", "standby.db") });
  assert.equal(done.status, 0, done.stderr);
  assert.match(done.stdout, /This backup looks good\.\n.*Nothing was deleted\.\nUnpacked into /);
  const aside = readdirSync(disk).filter((f) => f.startsWith("before-restore-"));
  assert.equal(aside.length, 1);
  assert.equal(readFileSync(join(disk, aside[0], "beach-patrol.db"), "utf8"), "the old database");
  assert.equal(readFileSync(join(disk, aside[0], "beach-patrol.db-wal"), "utf8"), "its helper file");
  assert.equal(readFileSync(join(disk, aside[0], "lost-photos", "old.jpg"), "utf8"), "an old picture");
  assert.deepEqual(readdirSync(disk).sort(), [aside[0], "beach-patrol.db", "lost-photos"].sort());
  assert.deepEqual(readdirSync(join(disk, "lost-photos")), [restoredPic.split("/")[1]]);
  assert.ok(readFileSync(join(disk, "lost-photos", restoredPic.split("/")[1])).equals(LOST_PIC));
});

test("a brand-new hub started from an unpacked full backup knows the same admin, PINs and pictures", async () => {
  const disk = join(fbDir, "disk");
  const port = await new Promise((done, fail) => { const s = net.createServer(); s.on("error", fail); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => done(p)); }); });
  const base = `http://127.0.0.1:${port}`, log = [];
  // A new server: its own secret and setup code, nothing shared with the hub the backup came from.
  const child = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", "--import", new URL("./no-network.mjs", import.meta.url).href, serverScript], {
    cwd: disk, env: { PATH: process.env.PATH, NODE_ENV: "test", PORT: String(port), DB_PATH: join(disk, "beach-patrol.db"), AUTH_SECRET: "a-new-secret-for-the-new-server", SETUP_CODE: "another-setup-code" }, stdio: ["ignore", "pipe", "pipe"]
  });
  child.stdout.on("data", (d) => log.push(String(d)));
  child.stderr.on("data", (d) => log.push(String(d)));
  try {
    await until(`the restored hub starts:\n${log.join("")}`, () => fetch(`${base}/healthz`).then((r) => r.ok, () => false));
    const call = async (path, { method = "GET", headers = {}, body } = {}) => {
      const r = await fetch(base + path, { method, headers: { "x-requested-with": "bps", ...(body ? { "content-type": "application/json" } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
      const bytes = Buffer.from(await r.arrayBuffer());
      let json = null; try { json = JSON.parse(bytes.toString()); } catch {}
      return { status: r.status, headers: r.headers, bytes, body: json };
    };
    assert.equal((await call("/auth/status")).body.setupNeeded, false, "it is not a blank hub");
    assert.equal((await call("/store/snapshot", { headers: { cookie: fb.cookie } })).status, 401, "sign-ins from the old server do not carry over");
    assert.equal((await call("/auth/login", { method: "POST", body: { identifier: "BEACH1", password: "not-the-password" } })).status, 401);
    const signIn = await call("/auth/login", { method: "POST", body: { identifier: "BEACH1", password: "Test-Pass-2026" } });
    assert.equal(signIn.status, 200, "the admin's own password works");
    const cookie = String(signIn.headers.get("set-cookie")).split(";")[0];
    const people = (await call("/store/snapshot", { headers: { cookie } })).body.docs.filter((d) => d.collection === "personnel" && d.data);
    assert.equal(people.length, 5);
    const asGuard = (id, pin) => ({ "x-guard-id": id, "x-access-pin": pin, "x-forwarded-for": fb.addr() });
    assert.equal((await call("/public/schedule?id=LG20", { headers: asGuard("LG20", PIN) })).status, 200, "the guard's own PIN works");
    assert.equal((await call("/public/schedule?id=LG20", { headers: asGuard("LG20", "0000") })).status, 401);
    const items = (await call("/store/watchtower/lost", { headers: { cookie } })).body.items;
    const towel = items.find((i) => i.note === "Red towel");
    assert.ok(towel, "the Lost and Found report is there");
    const pic = await call(`/store/watchtower/lost/photo?id=${towel.id}`, { headers: { cookie } });
    assert.equal(pic.status, 200);
    assert.ok(pic.bytes.equals(LOST_PIC), "with its picture");
    assert.equal((await call("/public/training/log", { method: "POST", headers: asGuard("LG20", PIN), body: { id: "LG20", workout: "run1" } })).status, 200, "and the restored hub takes new work");
    // The pictures are still there after the hub's own clean-up has run at start.
    assert.deepEqual(readdirSync(join(disk, "lost-photos")), [restoredPic.split("/")[1]]);
  } finally {
    child.kill("SIGTERM");
    await new Promise((r) => { child.once("exit", r); setTimeout(() => { child.kill("SIGKILL"); r(); }, 3000).unref(); });
  }
});

// ---------- Saving a month again ----------
// A saved month is a frozen copy. It changes only when an admin asks for it to be saved again (the "Save again" button
// in Settings > Archive), and then it holds what the hub holds for that month now.
test("a saved month stays as it was until an admin saves it again", async () => {
  const month = addDays(`${beachToday().slice(0, 7)}-01`, -200).slice(0, 7); // a month that ended long ago
  const timeOff = async () => {
    const z = await download(`/store/archive/zip?range=month&key=${month}`);
    assert.equal(z.status, 200);
    const files = unzip(z.bytes), name = [...files.keys()].find((n) => n.endsWith("time-off.csv"));
    return csvRows(files.get(name)).map((r) => `${r.from} ${r.guard} ${r.note}`);
  };
  const dayOff = (id, date, note) => hub.admin(`/store/timeoff/${id}`, "PUT", { data: { id, personnelId: 1010, startDate: date, endDate: date, type: "vacation", note, createdBy: "BEACH1" } });
  ok(await dayOff(8101, `${month}-10`, "first"), "a day off");
  const first = await hub.admin(`/store/archive/save?month=${month}`, "POST");
  ok(first, "save the month");
  assert.equal(first.body.month, month);
  assert.deepEqual(await timeOff(), [`${month}-10 LG10 first`]);

  // The hub changes afterwards: the saved month does not.
  ok(await hub.admin("/store/timeoff/8101", "DELETE"), "the day off is deleted");
  ok(await dayOff(8102, `${month}-12`, "second"), "another day off");
  assert.deepEqual(await timeOff(), [`${month}-10 LG10 first`], "the saved month is still the copy from before");

  // Saved again: now it holds what the hub holds.
  const again = await hub.admin(`/store/archive/save?month=${month}`, "POST");
  ok(again, "save the month again");
  assert.deepEqual(await timeOff(), [`${month}-12 LG10 second`]);
  const listed = (await hub.admin("/store/archive")).body.months.find((m) => m.month === month);
  assert.equal(listed.kind, "manual");

  // Only a month that has ended, and only an admin.
  const thisMonth = await hub.admin(`/store/archive/save?month=${beachToday().slice(0, 7)}`, "POST");
  assert.equal(thisMonth.status, 409);
  assert.equal(thisMonth.body.error, "A month is saved after it ends.");
  assert.equal((await hub.admin("/store/archive/save?month=2026-13", "POST")).status, 400);
  assert.equal((await hub.anyone(`/store/archive/save?month=${month}`, { method: "POST", headers: { "x-requested-with": "bps" } })).status, 401);
  assert.equal((await hub.guard(`/store/archive/save?month=${month}`, "LG10", PIN, { method: "POST" })).status, 401);
});

