// Records that move with a person: what Watchtower sends again must stay with the person it was given to.
// Run with: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createServer } from "node:http";
import { createECDH, randomBytes } from "node:crypto";
import { startHub, PIN } from "./helpers.mjs";
import { startStandIn, FORMS } from "./watchtower-standin.mjs";
import { sleep, FAST, GUARD_FORMS, quiet, check, minute } from "./watchtower-kit.mjs";

const ok = (r, what) => { assert.equal(r.status, 200, `${what}: ${JSON.stringify(r.body)}`); return r.body; };

test("a training entry with typed numbers stays with the people it was given to when a number changes hands", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hub-check5a-")), dbPath = join(dir, "hub.db"), wt = await startStandIn();
  FORMS["f-train"].fields[0].items.push({ id: "tr-names", label: "Names of guards", type: "text", required: false, submittable: true });
  let h = null, db = null;
  try {
    h = await startHub({ ...wt.env, ...FAST, DB_PATH: dbPath });
    ok(await h.admin("/store/config/watchtower", "PUT", { data: { guardForms: GUARD_FORMS } }), "forms");
    await quiet(h);
    db = new DatabaseSync(dbPath);
    const entry = (names) => ({ creationDateTime: minute(1), answers: [{ fieldId: "t1", items: [{ itemId: "tr-names", value: names }, { itemId: "tr-start", value: minute(1) }, { itemId: "tr-topic", value: "Rescue" }] }] });
    const seed = async (names) => (await (await fetch(`${wt.env.WATCHTOWER_API_BASE}/__seed`, { method: "POST", body: JSON.stringify({ form: "f-train", body: entry(names), by: { id: "u-x", name: "Somebody Else" } }) })).json()).id;
    const look = async () => { await sleep(80); await check(h, "LG30", "f-stand"); await quiet(h); };
    const who = (id) => db.prepare("SELECT lg FROM watchtower_training WHERE id = ? ORDER BY lg").all(id).map((r) => r.lg);
    const a = await seed("LG10, LG20");
    await look();
    assert.deepEqual(who(a), ["LG10", "LG20"], "found by the typed numbers");

    ok(await h.admin("/store/personnel/1010", "PATCH", { data: { active: false } }), "LG10 left");
    ok(await h.admin("/store/personnel/1102", "PUT", { data: { id: 1102, lgNumber: "LG10", name: "New Hire", active: true, certs: ["BASIC"], daysOff: [] }, takeOver: true }), "a new LG10");
    ok(await h.admin("/store/personnel/1020", "PATCH", { data: { lgNumber: "LG77" } }), "LG20 becomes LG77");
    assert.deepEqual(who(a), ["LG10-OLD", "LG77"]);
    await look();
    assert.deepEqual(who(a), ["LG10-OLD", "LG77"], "the same entry read again stays with them, and the new LG10 has nothing");

    // Somebody corrects the entry in Watchtower: it follows the numbers as they are typed now.
    const list = wt.responses("f-train");
    list.find((r) => r.id === a).answers[0].items[0].value = "LG30";
    await look();
    assert.deepEqual(who(a), ["LG30"], "a corrected entry goes to whoever it names now");
    // A new entry goes to the person who has the number today.
    const b = await seed("LG10");
    await look();
    assert.deepEqual(who(b), ["LG10"]);
  } finally { try { db?.close(); } catch {} await h?.stop(); await wt.stop?.(); rmSync(dir, { recursive: true, force: true }); }
});

test("deleted by mistake and typed in again with the same name and number: the records are there, somebody else starts clean", async () => {
  const h = await startHub();
  try {
    const G = (path, body) => h.guard(path, "LG10", PIN, body ? { method: "POST", body } : {});
    const add = (id, name, lgNumber = "LG10") => h.admin(`/store/personnel/${id}`, "PUT", { data: { id, lgNumber, name, active: true, certs: ["BASIC"], daysOff: [] }, takeOver: true });
    const ask = async (id, name) => ok(await h.admin(`/store/number?id=${id}&lg=LG10&name=${encodeURIComponent(name)}`), "ask");
    const earned = async (id) => { ok(await h.admin(`/store/guard-pins/${id}/assign`, "POST", { pin: PIN, official: true }), "PIN"); return ok(await G("/public/training?id=LG10"), "training").earned; };
    ok(await G("/public/training/log", { id: "LG10", workout: "run1" }), "a workout");
    ok(await h.admin("/store/personnel/1010", "DELETE"), "deleted");
    assert.deepEqual(await ask(1500, "test guard  ten"), { own: true }, "nothing to ask: it is the same person");
    ok(await add(1500, "Test Guard Ten"), "typed in again");
    assert.deepEqual(await earned(1500), { run1: 2 }, "the points are there");

    // Somebody who has a number already does not get the records of a namesake.
    ok(await h.admin("/store/personnel/1500", "DELETE"), "deleted again");
    ok(await h.admin("/store/personnel/1020", "PATCH", { data: { name: "Test Guard Ten" } }), "a namesake");
    ok(await h.admin("/store/personnel/1020", "PATCH", { data: { lgNumber: "LG10" }, takeOver: true }), "gets the number");
    assert.deepEqual(ok(await G("/public/training?id=LG10"), "training").earned, {}, "and starts with their own records");

    // Another name is a new person.
    ok(await G("/public/training/log", { id: "LG10", workout: "run1" }), "a workout");
    ok(await h.admin("/store/personnel/1020", "DELETE"), "deleted");
    assert.deepEqual(await ask(1600, "New Hire"), { old: "LG10-OLD2", name: "Test Guard Ten", gone: true });
    ok(await add(1600, "New Hire"), "a new person");
    assert.deepEqual(await earned(1600), {}, "starts with nothing");
  } finally { await h.stop(); }
});

test("a number that changes hands is not an edited schedule: supervisors get no alert about it, and still get one about a real edit", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hub-check5a-")), phone = createServer((q, r) => { q.resume(); r.writeHead(201); r.end(); });
  await new Promise((r) => phone.listen(0, "127.0.0.1", r));
  let h = null, db = null;
  try {
    h = await startHub({ DB_PATH: join(dir, "hub.db"), PUSH_TICK_MS: "200" });
    // Quiet hours are put where it is not now.
    const hour = (n) => new Intl.DateTimeFormat("en-GB", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit" }).format(new Date(Date.now() + n * 36e5));
    ok(await h.admin("/store/push/rules", "POST", { enabled: true, waitMin: 0, quietFrom: hour(10), quietTo: hour(11), svg: { B1: { sched: true } } }), "rules");
    db = new DatabaseSync(join(dir, "hub.db"));
    db.exec("PRAGMA busy_timeout = 5000");
    const key = createECDH("prime256v1");
    key.generateKeys();
    db.prepare("INSERT INTO push_subs (guard, endpoint, p256dh, auth) VALUES ('B1', ?, ?, ?)").run(`http://127.0.0.1:${phone.address().port}/b1`, key.getPublicKey("base64url"), randomBytes(16).toString("base64url"));
    const state = () => db.prepare("SELECT v FROM push_state WHERE k = ?").get(`sv|w|${h.week}`)?.v ?? "", told = () => db.prepare("SELECT body FROM push_log WHERE type = 'sv_sched'").all().map((r) => r.body);
    const until = async (what, f) => { for (let i = 0; i < 100; i++) { if (f()) return; await sleep(100); } assert.fail(`never happened: ${what}`); };
    await until("the hub knows the week", () => state().includes("|LG10|Stand 5") && state().includes("|LG20|Stand 1"));

    ok(await h.admin("/store/personnel/1010", "PATCH", { data: { lgNumber: "LG77" } }), "LG10 becomes LG77");
    ok(await h.admin("/store/personnel/1020", "PATCH", { data: { active: false } }), "LG20 left");
    ok(await h.admin("/store/personnel/1700", "PUT", { data: { id: 1700, lgNumber: "LG20", name: "New Hire", active: true, certs: ["BASIC"], daysOff: [] }, takeOver: true }), "a new LG20");
    await until("the hub looked again", () => state().includes("|LG77|Stand 5") && state().includes("|LG20-OLD|Stand 1") && !state().includes("pend"));
    await sleep(1000);
    assert.deepEqual(told(), [], "nobody edited the schedule");

    const week = ok(await h.admin(`/store/weeks/${h.week}`), "week").data;
    ok(await h.admin(`/store/weeks/${h.week}`, "PUT", { data: { ...week, entries: Object.fromEntries(Object.entries(week.entries).filter(([k]) => !k.endsWith("|3005"))) } }), "LG77 is taken off Stand 5");
    await until("the alert about it", () => told().length > 0);
    assert.match(told()[0], /LG77: off Stand 5$/);
  } finally { try { db?.close(); } catch {} await h?.stop(); phone.close(); rmSync(dir, { recursive: true, force: true }); }
});

test("a setting left under a number does not land on the person who had it before, and phones of somebody active are never taken", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hub-check5a-"));
  let h = null, db = null;
  try {
    h = await startHub({ DB_PATH: join(dir, "hub.db") });
    db = new DatabaseSync(join(dir, "hub.db"));
    db.exec("PRAGMA busy_timeout = 5000");
    const points = async (g) => { if (g) ok(await h.admin("/store/config/training", "PATCH", { data: { guardRequired: g } }), "points to reach"); return ok(await h.admin("/store/config/training"), "points to reach").data.guardRequired; };
    const add = async (id, name) => ok(await h.admin(`/store/personnel/${id}`, "PUT", { data: { id, lgNumber: "LG10", name, active: true, certs: ["BASIC"], daysOff: [] }, takeOver: true }), name);
    await points({ LG10: 55 });
    ok(await h.guard("/public/training/log", "LG10", PIN, { method: "POST", body: { id: "LG10", workout: "run1" } }), "a workout");
    ok(await h.admin("/store/personnel/1010", "PATCH", { data: { active: false } }), "the first LG10 left");
    await add(2001, "Second Holder");
    await points({ LG10: 35 });
    ok(await h.admin("/store/personnel/2001", "DELETE"), "the second one never came to work");
    assert.deepEqual(ok(await h.admin("/store/number?id=2002&lg=LG10&name=Third"), "ask"), {}, "no records, so nothing to ask");
    await add(2002, "Third Holder");
    assert.deepEqual(await points(), { "LG10-OLD": 55, "LG10-OLD2": 35 }, "each keeps their own, the third starts with the usual number");

    // An older list: an inactive person who still has the number of somebody active.
    db.prepare("INSERT INTO app_docs (collection, id, data, seq) VALUES ('personnel', '2100', ?, (SELECT MAX(seq) + 1 FROM app_docs))").run(JSON.stringify({ id: 2100, lgNumber: "LG20", name: "Old Double", active: false, certs: [], daysOff: [] }));
    db.exec("INSERT INTO push_subs (guard, endpoint, p256dh, auth) VALUES ('LG20', 'https://push.example/1', 'p', 'a')");
    const phones = () => db.prepare("SELECT COUNT(*) AS n FROM push_subs WHERE guard = 'LG20'").get().n;
    ok(await h.admin("/store/personnel/2100", "PATCH", { data: { radio: "7" } }), "the inactive one is saved");
    assert.equal(phones(), 1, "the active LG20 keeps the alerts");
    ok(await h.admin("/store/personnel/2100", "PATCH", { data: { lgNumber: "LG95" } }), "the inactive one gets another number");
    assert.equal(phones(), 1, "and nothing of the active LG20 goes along");
  } finally { try { db?.close(); } catch {} await h?.stop(); rmSync(dir, { recursive: true, force: true }); }
});
