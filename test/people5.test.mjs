// A guard's number changes hands: the records stay with the person, a new person starts clean, and people who left get no alerts.
// Run with: npm test
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { startHub, addDays, PIN } from "./helpers.mjs";

const source = readFileSync(new URL("../server.mjs", import.meta.url), "utf8");
const page = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const dir = mkdtempSync(join(tmpdir(), "people5-"));
let hub, db;
const ok = (r, what) => { assert.equal(r.status, 200, `${what}: ${JSON.stringify(r.body)}`); return r.body; };
const person = (id) => { const r = db.prepare("SELECT data FROM app_docs WHERE collection = 'personnel' AND id = ?").get(String(id)); return r?.data ? JSON.parse(r.data) : null; };
const put = (p, more = {}) => hub.admin(`/store/personnel/${p.id}`, "PUT", { data: { active: true, labelColor: "white", certs: ["BASIC"], daysOff: [], ...p }, ...more });
const patch = (id, data, more = {}) => hub.admin(`/store/personnel/${id}`, "PATCH", { data, ...more });
const pin = async (id) => ok(await hub.admin(`/store/guard-pins/${id}/assign`, "POST", { pin: PIN, official: true }), "PIN");

// ---------- What the hub's list says, read from the server's own text ----------
const listed = Function(`return ${/var NUM_COLS = (\{[\s\S]*?\n\});/.exec(source)[1]}`)();
const inText = { watchtower_responses: "named", watchtower_sends: "attest", incident_notes: "info", pj_items: "data", push_state: "k" };
// Tables of parts that are gone, still in the live database until the clean-up: a number that changes hands moves in them too.
const OLD = `CREATE TABLE IF NOT EXISTS watchtower_responses (id TEXT PRIMARY KEY, form_id TEXT NOT NULL, form_name TEXT, day TEXT, at TEXT, lg TEXT, wt_user TEXT, wt_name TEXT, seen TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS watchtower_training (id TEXT NOT NULL, lg TEXT NOT NULL, form_id TEXT, form_name TEXT, day TEXT, at TEXT, by_name TEXT, items TEXT, seen TEXT NOT NULL DEFAULT (datetime('now')), PRIMARY KEY (id, lg));
CREATE TABLE IF NOT EXISTS training_wt_sends (src TEXT NOT NULL, log_id INTEGER NOT NULL, guard TEXT, form_id TEXT, status TEXT NOT NULL, response_id TEXT, error TEXT, body TEXT, at TEXT NOT NULL DEFAULT (datetime('now')), PRIMARY KEY (src, log_id));
CREATE TABLE IF NOT EXISTS watchtower_disputes (lg TEXT NOT NULL, day TEXT NOT NULL, kind TEXT NOT NULL, text TEXT NOT NULL, name TEXT NOT NULL DEFAULT '', at TEXT NOT NULL DEFAULT (datetime('now')), PRIMARY KEY (lg, day, kind));
CREATE TABLE IF NOT EXISTS watchtower_sends (key TEXT PRIMARY KEY, form_id TEXT NOT NULL, form_name TEXT, sent_by TEXT, at TEXT NOT NULL DEFAULT (datetime('now')), status TEXT NOT NULL, response_id TEXT, error TEXT, summary TEXT, body TEXT);
CREATE TABLE IF NOT EXISTS log_streak_days (person TEXT NOT NULL, day TEXT NOT NULL, guard TEXT NOT NULL, status TEXT NOT NULL, rule TEXT NOT NULL, due TEXT NOT NULL, sent TEXT NOT NULL, streak INTEGER NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')), shown_at TEXT, PRIMARY KEY (person, day));
CREATE TABLE IF NOT EXISTS log_streaks (person TEXT PRIMARY KEY, guard TEXT NOT NULL, current INTEGER NOT NULL, best INTEGER NOT NULL, best_day TEXT NOT NULL DEFAULT '', shifts INTEGER NOT NULL, synced_day TEXT NOT NULL, updated_at TEXT NOT NULL DEFAULT (datetime('now')));`;
// Every table of the hub, made from its own CREATE TABLE text (most are only made when somebody first uses that part of the hub).
function createAll() {
  db.exec(OLD);
  const start = source.indexOf("// src/hosted.ts");
  for (const m of source.slice(start).matchAll(/CREATE TABLE IF NOT EXISTS (\w+) \(/g)) {
    let i = start + m.index + m[0].length, depth = 1;
    while (depth && i < source.length) { const c = source[i++]; if (c === "(") depth++; else if (c === ")") depth--; else if (c === "-" && source[i] === "-") i = source.indexOf("\n", i); }
    db.exec(source.slice(start + m.index, i).replaceAll("${LF_OPEN}", "('')"));
  }
  for (const [t, c] of [["watchtower_responses", "named TEXT"], ["watchtower_sends", "attest TEXT"], ["incident_notes", "info TEXT NOT NULL DEFAULT ''"], ["missing_events", "photo_by TEXT"], ["missing_events", "found_by TEXT"], ["missing_events", "closed_by TEXT"], ["lost_items", "status_by TEXT"]]) try { db.exec(`ALTER TABLE ${t} ADD COLUMN ${c}`); } catch {}
}
const tables = () => db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all().map((r) => r.name);
const columns = (t) => db.prepare("SELECT name, type, \"notnull\" AS nn, dflt_value AS d, pk FROM pragma_table_info(?)").all(t);
let n = 0;
// One row with the number in every listed column of the table; whatever else must be filled in gets a made-up value.
function addRow(t, set) {
  const all = columns(t), auto = all.filter((c) => c.pk).length === 1; // a single INTEGER key counts by itself
  const cols = all.filter((c) => c.name in set || c.pk && !/INT/i.test(c.type) || c.nn && c.d === null && !(c.pk && auto && /INT/i.test(c.type)));
  const val = (c) => c.name in set ? set[c.name] : /INT|REAL/i.test(c.type) ? ++n : c.name === "day" ? hub.today : c.name === "info" ? "{}" : c.name === "items" ? "[]" : `x${++n}`;
  db.prepare(`INSERT INTO ${t} (${cols.map((c) => c.name).join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`).run(...cols.map(val));
}
const textFor = (t, lg, other) => ({
  watchtower_responses: { named: `${other},${lg}` }, watchtower_sends: { attest: JSON.stringify({ by: lg, as: lg, name: "Somebody" }) },
  incident_notes: { info: JSON.stringify({ res: ["Stand 5"], who: { "Stand 5": [lg, other] } }) }
})[t] ?? {};
function fill(lg, other = "LG30") {
  for (const [t, cols] of Object.entries(listed)) addRow(t, { ...Object.fromEntries(cols.map((c) => [c, lg])), ...textFor(t, lg, other) });
  addRow("pj_items", { data: JSON.stringify({ kind: "task", title: "Rinse the boards", gd: [lg, other], prog: { [lg]: { seenAt: "x" } } }) });
  const doc = JSON.parse(db.prepare("SELECT data FROM app_docs WHERE collection = 'config' AND id = 'training'").get().data);
  db.prepare("UPDATE app_docs SET data = ? WHERE collection = 'config' AND id = 'training'").run(JSON.stringify({ ...doc, guardRequired: { ...doc.guardRequired, [lg]: 55 } }));
  for (const k of [`d|${lg}|${hub.today}`, `t|${lg}`, `L|${lg}|due|${hub.today}`, `M|${lg}|${hub.today}`, `gth|${lg}`]) db.prepare("INSERT OR REPLACE INTO push_state (k, v) VALUES (?, ?)").run(k, k.startsWith("gth") ? '"water"' : k.startsWith("M") ? '{"next":0}' : '{"sig":"[]"}');
}
// Where a number is stored right now: "table.column" for every text in the database that holds it as a whole word. The change
// log is left out: it says what happened with the numbers people had then, and it is never rewritten.
function where(lg) {
  const re = new RegExp(`(^|[^A-Z0-9])${lg}($|[^A-Z0-9-])`), out = new Set();
  for (const t of tables()) for (const c of columns(t)) {
    if (t === "app_docs" && c.name === "data") { for (const r of db.prepare("SELECT collection, id, data FROM app_docs WHERE data IS NOT NULL AND collection <> 'audit'").all()) if (re.test(r.data)) out.add(`${r.collection}/${r.collection === "personnel" ? r.id : r.id}`); continue; }
    if (/BLOB/i.test(c.type)) continue;
    if (db.prepare(`SELECT ${c.name} AS v FROM ${t} WHERE ${c.name} IS NOT NULL`).all().some((r) => typeof r.v === "string" && re.test(r.v))) out.add(`${t}.${c.name}`);
  }
  return [...out].sort();
}
const everyPlace = () => [...Object.entries(listed).flatMap(([t, cols]) => cols.map((c) => `${t}.${c}`)), ...Object.entries(inText).map(([t, c]) => `${t}.${c}`), "config/training"].sort();

before(async () => {
  hub = await startHub({ DB_PATH: join(dir, "hub.db") });
  db = new DatabaseSync(join(dir, "hub.db"));
  db.exec("PRAGMA busy_timeout = 5000");
  createAll();
});
after(async () => { try { db?.close(); } catch {} await hub?.stop(); rmSync(dir, { recursive: true, force: true }); });

test("every column that can hold a guard's number is on the list that moves", () => {
  // These hold the name of an admin, never a guard's number. A new column with such a name belongs here or in NUM_COLS.
  const admins = new Set(["week_pdfs.created_by", "month_reports.created_by", "training_reports.created_by", "guard_pins.assigned_by", "guard_pins.set_by", "log_streak_skips.by", "time_off_requests.by",
    "gear_issues.by", "gear_issues.cancelled_by", "medtrain_items.updated_by", "medtrain_assigns.by", "proto_docs.by", "proto_vers.live_by", "proto_checks.by", "tv_screens.added_by", "archive_months.created_by",
    "push_log.by", // the words of an alert as it went out
    "watchtower_training.by_name"]);
  const hubTables = new Set([...source.slice(source.indexOf("// src/hosted.ts")).matchAll(/CREATE TABLE IF NOT EXISTS (\w+) \(/g)].map((m) => m[1]));
  const found = [...hubTables].flatMap((t) => columns(t).map((c) => [t, c.name])).filter(([, c]) => /^(guard|lg|by|instructor|number)$|_by$|^by_/.test(c)).map((x) => x.join("."));
  const missing = found.filter((x) => !admins.has(x) && x !== "number_left.number" && !(listed[x.split(".")[0]] ?? []).includes(x.split(".")[1]));
  assert.deepEqual(missing, [], "add these to NUM_COLS in server.mjs, or to the list of admin names in this test");
  for (const [t, cols] of Object.entries(listed)) for (const c of cols) assert.ok(columns(t).some((x) => x.name === c), `${t}.${c} exists`);
});

test("a changed number takes every record along, and changed back everything is as it was", async () => {
  fill("LG10");
  assert.deepEqual(where("LG10"), [...everyPlace(), "personnel/1010"].sort(), "the number is in every place of the list");
  const dump = () => JSON.stringify([...Object.keys(listed), "pj_items", "push_state"].map((t) => db.prepare(`SELECT * FROM ${t} ORDER BY rowid`).all().map((r) => t === "push_state" ? r.k : t === "pj_items" ? r.data : r)));
  const was = dump();
  ok(await patch(1010, { lgNumber: "LG77" }), "LG10 becomes LG77");
  assert.deepEqual(where("LG10"), [], "nothing is left under the old number");
  assert.deepEqual(where("LG77"), [...everyPlace(), "personnel/1010"].sort(), "everything is under the new number");
  assert.equal(ok(await hub.guard("/public/push/status", "LG77", PIN), "alerts").phones, 1, "the phone goes along");
  ok(await patch(1010, { lgNumber: "LG10" }), "typed wrong, changed back");
  assert.deepEqual(where("LG77"), []);
  const sorted = (s) => JSON.stringify(JSON.parse(s).map((t) => t.map((r) => JSON.stringify(r)).sort()));
  assert.equal(sorted(dump()), sorted(was), "every record is as it was");
});

test("a supervisor's alert rules go along to the new number", async () => {
  ok(await hub.admin("/store/push/rules", "POST", { svg: { B1: { daily: true }, B2: { fleet: true } } }), "rules");
  ok(await patch(1001, { lgNumber: "B7" }), "B1 becomes B7");
  let svg = JSON.parse(db.prepare("SELECT data FROM app_docs WHERE collection = 'config' AND id = 'push'").get().data).svg;
  assert.deepEqual(Object.keys(svg).sort(), ["B2", "B7"]);
  ok(await patch(1001, { lgNumber: "B1" }), "and back");
  addRow("push_subs", { guard: "B1" });
  addRow("push_subs", { guard: "B2" });
  ok(await patch(1001, { active: false }), "B1 is made inactive");
  svg = JSON.parse(db.prepare("SELECT data FROM app_docs WHERE collection = 'config' AND id = 'push'").get().data).svg;
  assert.deepEqual(Object.keys(svg), ["B2"], "the rules of somebody who left are gone, the other one's stay");
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM push_subs WHERE guard = 'B1'").get().n, 0);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM push_subs WHERE guard = 'B2'").get().n, 1);
  ok(await patch(1001, { active: true }), "B1 is back");
});

test("inactive and back again: the phones are gone, every record is still there", async () => {
  ok(await patch(1010, { active: false }), "inactive");
  const phones = ["push_guard.guard", "push_subs.guard"];
  assert.deepEqual(where("LG10"), [...everyPlace(), "personnel/1010"].sort().filter((x) => !phones.includes(x)));
  ok(await patch(1010, { active: true }), "active again");
  assert.equal(ok(await hub.guard("/public/push/status", "LG10", PIN), "alerts").phones, 0, "they turn alerts on again themselves");
  assert.equal(ok(await hub.guard("/public/gear", "LG10", PIN), "gear").issues?.length ?? 0, 1);
});

test("the number of somebody active is refused, whatever is asked for", async () => {
  for (const more of [{}, { takeOver: true }]) {
    const r = await put({ id: 1101, lgNumber: "LG30", name: "New Hire" }, more);
    assert.equal(r.status, 409);
    assert.equal(r.body.error, "LG30 already belongs to someone else. Pick another number.");
  }
  assert.deepEqual(ok(await hub.admin("/store/number?id=1101&lg=LG30"), "ask"), { taken: true });
  assert.deepEqual(ok(await hub.admin("/store/number?id=1101&lg=LG55"), "ask"), {});
});

test("the number of an inactive person: they keep every record as LG10-OLD, the new person starts with nothing", async () => {
  ok(await patch(1010, { active: false }), "LG10 left");
  const had = where("LG10");
  const asked = ok(await hub.admin("/store/number?id=1102&lg=LG10"), "ask");
  assert.deepEqual(asked, { old: "LG10-OLD", gone: false });
  const old = await put({ id: 1102, lgNumber: "LG10", name: "New Hire" });
  assert.equal(old.status, 409, "a page from before the update still finds the number taken");
  assert.deepEqual(where("LG10"), had, "and nothing was moved");
  ok(await put({ id: 1102, lgNumber: "LG10", name: "New Hire" }, { takeOver: true }), "given to the new person");
  assert.equal(person(1010).lgNumber, "LG10-OLD");
  assert.deepEqual(where("LG10-OLD"), had, "all of it went along");
  assert.deepEqual(where("LG10"), ["personnel/1010", "personnel/1102"], "under LG10 there is only the new person, and the note who made room");
  assert.equal((await hub.guard("/public/push/status", "LG10", PIN)).status, 401, "the old PIN does not open it");
  await pin(1102);
  const s = ok(await hub.guard("/public/push/status", "LG10", PIN), "alerts");
  assert.deepEqual([s.phones, s.state, s.theme], [0, null, null]);
  const training = ok(await hub.guard("/public/training?id=LG10", "LG10", PIN), "training");
  assert.deepEqual([training.earned, training.required], [{}, 40], "no points, and the usual number of points to reach");
  assert.deepEqual(ok(await hub.guard("/public/gear", "LG10", PIN), "gear").issues, []);
  assert.deepEqual(ok(await hub.guard("/public/gtasks", "LG10", PIN), "tasks").tasks, []);
  assert.deepEqual(ok(await hub.guard("/public/tor", "LG10", PIN), "requests").mine, []);
});

test("the week still shows the old person, under LG10-OLD, on every screen", async () => {
  const w = ok(await hub.guard(`/public/week?id=LG30&week=${hub.week}`, "LG30", PIN), "week");
  assert.match(JSON.stringify(w), /LG10-OLD/);
  ok(await hub.guard("/public/schedule?id=LG10", "LG10", PIN), "the new person's own schedule");
});

test("next time it is LG10-OLD2, and two admins at the same moment: one gets it, the other is told", async () => {
  fill("LG10");
  ok(await patch(1102, { active: false }), "the second one left too");
  const both = await Promise.all([1103, 1104].map((id) => put({ id, lgNumber: "LG10", name: `Hire ${id}` }, { takeOver: true })));
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]);
  assert.match(both.find((r) => r.status === 409).body.error, /^LG10 already belongs to someone else\. Pick another number\.$/);
  assert.equal(person(1102).lgNumber, "LG10-OLD2");
  assert.equal(person(1010).lgNumber, "LG10-OLD");
  assert.ok(where("LG10-OLD2").includes("training_logs.guard") && where("LG10-OLD").includes("training_logs.guard"), "each has their own records");
});

test("a new person takes over the number of somebody active: one save, all or nothing", async () => {
  ok(await put({ id: 1301, lgNumber: "B8", name: "First Holder", certs: ["BASIC", "SUP"] }), "B8");
  fill("B8");
  const had = where("B8").filter((x) => x !== "push_subs.guard" && x !== "push_guard.guard");
  assert.equal((await put({ id: 1302, lgNumber: "B8", name: "Next Holder" }, { takeOver: true })).status, 409, "a plain yes is not enough for somebody active");
  assert.equal((await put({ id: 1302, lgNumber: "B8", name: "Next Holder" }, { takeOver: "1001" })).status, 409, "nor is the name of somebody else");
  assert.equal(person(1001).active, true);
  ok(await put({ id: 1302, lgNumber: "B8", name: "Next Holder" }, { takeOver: "1301" }), "taken over");
  assert.deepEqual([person(1301).lgNumber, person(1301).active], ["B8-OLD", false]);
  assert.deepEqual(where("B8-OLD"), had);
  assert.deepEqual(where("B8"), ["personnel/1301", "personnel/1302"]);
});

test("coming back: an old number cannot be switched on, a new one brings the records along", async () => {
  const no = await patch(1010, { active: true });
  assert.equal(no.status, 409);
  assert.equal(no.body.error, "LG10-OLD is an old number. Give this person a new number first, then make them active.");
  // A page that still has the record from before writes the old number back: somebody else has it now.
  const stale = await put({ id: 1010, lgNumber: "LG10", name: "Test Guard Ten" });
  assert.equal(stale.status, 409);
  const had = where("LG10-OLD");
  ok(await patch(1010, { lgNumber: "LG61" }), "a new number");
  ok(await patch(1010, { active: true }), "and active");
  assert.deepEqual(where("LG61"), had);
  assert.equal(ok(await hub.guard("/public/gear", "LG61", PIN), "gear").issues.length, 1, "with their old PIN and gear");
});

test("typed the wrong number and changed it back: the person who had to make room gets it back", async () => {
  fill("LG20");
  ok(await patch(1020, { active: false }), "LG20 left");
  const had = where("LG20");
  ok(await patch(1030, { lgNumber: "LG20" }, { takeOver: true }), "LG30 becomes LG20 by mistake");
  assert.equal(person(1020).lgNumber, "LG20-OLD");
  ok(await patch(1030, { lgNumber: "LG30" }), "and back");
  assert.equal(person(1020).lgNumber, "LG20");
  assert.deepEqual(where("LG20"), had);
  assert.deepEqual(where("LG20-OLD"), []);
  ok(await patch(1020, { active: true }), "LG20 is back");
});

test("an older LG07 beside a new LG7: the records under LG7 are left with the person who has been signing in with them", async () => {
  ok(await put({ id: 1201, lgNumber: "LG07", name: "Older Record" }), "a number with a zero in front");
  addRow("training_logs", { guard: "LG7" });
  ok(await put({ id: 1202, lgNumber: "LG7", name: "New Record" }), "stays possible, as before");
  assert.deepEqual(where("LG7"), ["personnel/1202", "training_logs.guard"]);
  assert.deepEqual(where("LG7-OLD"), []);
  // Once LG07 is inactive the number can change hands, with what lies under both spellings.
  ok(await hub.admin("/store/personnel/1202", "DELETE"), "the new one was a mistake");
  ok(await patch(1201, { active: false }), "LG07 left");
  addRow("gear_issues", { guard: "LG07" });
  ok(await put({ id: 1203, lgNumber: "LG7", name: "Next Hire" }, { takeOver: true }), "LG7 for somebody new");
  assert.equal(person(1201).lgNumber, "LG7-OLD");
  assert.deepEqual(where("LG7-OLD").filter((x) => /^(training_logs|gear)/.test(x)), ["gear_issues.guard", "training_logs.guard"]);
  assert.deepEqual([...where("LG7"), ...where("LG07")].filter((x) => !x.startsWith("personnel/")), []);
});

test("somebody deleted: no more alerts; the same person put back has their records, a new one starts clean", async () => {
  addRow("push_subs", { guard: "LG20" });
  const p = person(1020), had = where("LG20").filter((x) => !x.startsWith("personnel/") && x !== "push_subs.guard");
  ok(await hub.admin("/store/personnel/1020", "DELETE"), "deleted");
  assert.deepEqual(where("LG20").filter((x) => x !== "number_left.number"), had);
  ok(await put(p), "put back by a page that still had them");
  assert.deepEqual(where("LG20"), [...had, "personnel/1020"].sort(), "their records are theirs again");
  ok(await hub.admin("/store/personnel/1020", "DELETE"), "deleted again");
  assert.deepEqual(ok(await hub.admin("/store/number?id=1105&lg=LG20"), "ask"), { old: "LG20-OLD", gone: true });
  ok(await put({ id: 1105, lgNumber: "LG20", name: "Another Hire" }), "nobody has the number, so it can be given, by an older page too");
  assert.deepEqual(where("LG20"), ["personnel/1105"]);
  assert.deepEqual(where("LG20-OLD").filter((x) => x !== "number_left.number"), had);
});

test("all of it or nothing: when one record cannot be moved, nothing is changed", async () => {
  fill("LG30", "LG61");
  const had = where("LG30");
  db.exec("CREATE TRIGGER no_move BEFORE UPDATE ON gear_issues BEGIN SELECT RAISE(ABORT, 'test'); END");
  const r = await patch(1030, { lgNumber: "LG88" });
  db.exec("DROP TRIGGER no_move");
  assert.equal(r.status, 500);
  assert.equal(person(1030).lgNumber, "LG30");
  assert.deepEqual(where("LG30"), had);
  assert.deepEqual(where("LG88"), []);
});

test("at the start of the hub the phones of people who left are taken off once", async () => {
  addRow("push_subs", { guard: "LG99" });
  addRow("push_subs", { guard: "ADMIN:9001" });
  addRow("push_guard", { guard: "LG98" });
  const active = db.prepare("SELECT COUNT(*) AS n FROM push_subs WHERE guard = 'LG30'").get().n;
  assert.ok(active > 0);
  const port = await new Promise((r) => { const s = createServer().listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => r(p)); }); });
  const here = fileURLToPath(new URL(".", import.meta.url));
  const child = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", "--import", pathToFileURL(join(here, "no-network.mjs")).href, join(here, "..", "server.mjs")], { cwd: dir, env: { PATH: process.env.PATH, NODE_ENV: "test", PORT: String(port), DB_PATH: join(dir, "hub.db"), AUTH_SECRET: "test-secret-not-used-anywhere-else" }, stdio: "ignore" });
  try {
    for (let i = 0; i < 100 && !(await fetch(`http://127.0.0.1:${port}/healthz`).then((r) => r.ok, () => false)); i++) await new Promise((r) => setTimeout(r, 100));
    assert.deepEqual(where("LG99").concat(where("LG98")), []);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM push_subs WHERE guard = 'ADMIN:9001'").get().n, 1, "an admin's own browser stays");
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM push_subs WHERE guard = 'LG30'").get().n, active, "and so do the phones of people who work here");
  } finally { child.kill("SIGTERM"); await new Promise((r) => child.once("exit", r)); }
});
