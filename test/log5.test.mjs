// The change log can only be added to and the hub writes who and when itself; the B units' training is only in a captain's .zip.
// Run with: npm test
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { inflateRawSync } from "node:zlib";
import { startHub, addDays, beachToday, weekStartOf, ADMIN, PIN } from "./helpers.mjs";
import { createHash, pbkdf2Sync } from "node:crypto";
import { readFileSync } from "node:fs";

let hub, b2, b5;
const PASS2 = "Second-Pass-2026", PASS5 = "Third-Pass-2026";
const hashed = (password, salt) => ({ salt, hash: pbkdf2Sync(password, Buffer.from(salt, "utf8"), 15e4, 32, "sha256").toString("hex") });
const account = (id, identifier, password, more = {}) => ({ id, identifier, displayName: `Admin ${identifier}`, ...hashed(password, createHash("md5").update(identifier + password).digest("hex")), canOverride: false, active: true, createdAt: new Date().toISOString(), ...more });
const headers = (cookie) => ({ cookie, "x-requested-with": "bps", "content-type": "application/json" });
// Another admin's own page: a function like hub.admin, with that admin's sign-in.
async function signIn(identifier, password, h = hub) {
  const r = await fetch(`${h.base}/auth/login`, { method: "POST", headers: headers(""), body: JSON.stringify({ identifier, password }) });
  assert.equal(r.status, 200, `${identifier} signs in`);
  const cookie = String(r.headers.get("set-cookie")).split(";")[0];
  const call = async (path, method = "GET", body) => { const a = await fetch(h.base + path, { method, headers: headers(cookie), body: body ? JSON.stringify(body) : undefined }); return { status: a.status, body: await a.json().catch(() => null) }; };
  call.cookie = cookie;
  return call;
}
// Two sign-ins of one admin in the same second can be one and the same sign-in to the hub.
const signInLater = async (identifier, password) => { await new Promise((r) => setTimeout(r, 1100)); return signIn(identifier, password); };
const ok = (r, what) => (assert.equal(r.status, 200, `${what}: ${JSON.stringify(r.body)}`), r);
const DAY = beachToday(), LOG = `/store/audit/${DAY}`;
const log = async (h = hub) => Object.values((await h.admin(LOG)).body.data?.events ?? {}).sort((a, b) => a.id - b.id);
const last = async (n = 1) => (await log()).slice(-n).map((e) => [e.admin, e.action, e.detail]);
let next = 5000;
// What the page sends for one entry.
const entry = (admin, action, detail = "", more = {}) => { const id = Math.floor(Date.now() / 1e3) * 1e6 + ++next; return { data: { events: { [id]: { id, at: new Date().toISOString(), admin, action, detail, ...more } } } }; };

before(async () => {
  hub = await startHub();
  ok(await hub.admin("/store/personnel/1002", "PATCH", { data: { captain: true } }), "B2 is the captain");
  ok(await hub.admin("/store/personnel/1005", "PUT", { data: { id: 1005, lgNumber: "B55", name: "Test Supervisor Five", active: true, certs: [], daysOff: [] } }), "B55");
  ok(await hub.admin("/store/guard-pins/1005/assign", "POST", { pin: PIN, official: true }), "PIN for B55");
  ok(await hub.admin("/store/admins/9002", "PUT", { data: account("9002", "BEACH2", PASS2) }), "BEACH2");
  ok(await hub.admin("/store/admins/9005", "PUT", { data: account("9005", "BEACH55", PASS5) }), "BEACH55");
  b2 = await signIn("BEACH2", PASS2);
  b5 = await signIn("BEACH55", PASS5);
});
after(async () => { await hub?.stop(); });

// ---------- The change log ----------
test("an entry in another admin's name is written under the name of who is signed in, with the hub's own time", async () => {
  const from = Date.now();
  ok(await b5(LOG, "PATCH", entry("BEACH2", "Cleared week", "2026-12-26", { at: "2020-01-01T00:00:00.000Z", extra: "x" })), "an entry");
  const e = (await log()).at(-1);
  assert.deepEqual([e.admin, e.action, e.detail], ["BEACH55", "Cleared week", "2026-12-26"]);
  assert.ok(Date.parse(e.at) >= from && Date.parse(e.at) <= Date.now(), `the hub's time, not ${e.at}`);
  assert.equal(Math.floor(e.id / 1e3), Date.parse(e.at), "its place in the list is its time");
  assert.equal(e.extra, undefined);
  // Under a name nobody has, or none at all, it is the same.
  for (const name of ["BEACH99", "", undefined, "BEACH2, on BEACH1's sign-in"]) { ok(await b5(LOG, "PATCH", entry(name, "Cleared day", "x")), String(name)); assert.deepEqual((await last())[0], ["BEACH55", "Cleared day", "x"]); }
});

test("an entry named for another day is added today, and that day stays as it is", async () => {
  const other = addDays(DAY, -3);
  ok(await b5(`/store/audit/${other}`, "PUT", entry("BEACH55", "Moved", "for another day")), "PUT for another day");
  assert.deepEqual((await last())[0], ["BEACH55", "Moved", "for another day"]);
  assert.equal((await hub.admin(`/store/audit/${other}`)).body.exists, false);
});

test("with the other admin's PIN their name stays, and it says on whose sign-in", async () => {
  ok(await b5("/auth/verify", "POST", { identifier: "BEACH2", pin: PIN }), "BEACH2 approves");
  ok(await b5(LOG, "PATCH", entry("BEACH2", "Rate updated", "LG10")), "an approved entry");
  assert.deepEqual((await last())[0], ["BEACH2, on BEACH55's sign-in", "Rate updated", "LG10"]);
  // Only for the admin who approved, and only on this sign-in.
  ok(await b5(LOG, "PATCH", entry("BEACH1", "Rate updated", "LG20")), "someone who did not approve");
  assert.equal((await last())[0][0], "BEACH55");
  const again = await signInLater("BEACH55", PASS5);
  ok(await again(LOG, "PATCH", entry("BEACH2", "Rate updated", "LG30")), "another sign-in of BEACH55");
  assert.equal((await last())[0][0], "BEACH55");
  // Your own PIN: just your name.
  ok(await b5("/auth/verify", "POST", { identifier: "BEACH55", pin: PIN }), "BEACH55 approves");
  ok(await b5(LOG, "PATCH", entry("BEACH55", "Rate updated", "LG10")), "own approval");
  assert.equal((await last())[0][0], "BEACH55");
  // A wrong PIN is no approval.
  assert.equal((await again("/auth/verify", "POST", { identifier: "BEACH2", pin: "1590" })).status, 422);
  ok(await again(LOG, "PATCH", entry("BEACH2", "Rate updated", "LG30")), "after a wrong PIN");
  assert.equal((await last())[0][0], "BEACH55");
});

test("Unpublish and Replace: an approver the hub saw no PIN from is marked", async () => {
  const fresh = await signInLater("BEACH55", PASS5);
  const text = (who) => `${hub.week} · approved by ${who} · reason: two are sick, approved by BEACH1 · all slots unlocked`;
  ok(await fresh(LOG, "PATCH", entry("BEACH55", "Unpublished week", text("BEACH2"))), "without a PIN");
  assert.equal((await last())[0][2], `${hub.week} · approved by BEACH2 (the hub saw no PIN) · reason: two are sick, approved by BEACH1 · all slots unlocked`);
  ok(await fresh("/auth/verify", "POST", { identifier: "beach2", pin: PIN }), "BEACH2 approves");
  for (const action of ["Unpublished week", "Replaced published week"]) {
    ok(await fresh(LOG, "PATCH", entry("BEACH55", action, text("BEACH2"))), action);
    assert.deepEqual((await last())[0], ["BEACH55", action, text("BEACH2")]);
  }
  ok(await fresh(LOG, "PATCH", entry("BEACH55", "Denied time off request", "LG10: not approved by BEACH1")), "other entries keep their text");
  assert.equal((await last())[0][2], "LG10: not approved by BEACH1");
});

test("an approval counts for a short time only", async () => {
  const h = await startHub({ APPROVAL_MS: "700" });
  try {
    ok(await h.admin("/store/admins/9002", "PUT", { data: account("9002", "BEACH2", PASS2) }), "BEACH2");
    ok(await h.admin("/auth/verify", "POST", { identifier: "BEACH2", pin: PIN }), "BEACH2 approves");
    ok(await h.admin(LOG, "PATCH", entry("BEACH2", "Rate updated", "a")), "in time");
    await new Promise((r) => setTimeout(r, 900));
    ok(await h.admin(LOG, "PATCH", entry("BEACH2", "Rate updated", "b")), "too late");
    assert.deepEqual((await log(h)).slice(-2).map((e) => [e.admin, e.detail]), [["BEACH2, on BEACH1's sign-in", "a"], ["BEACH1", "b"]]);
  } finally { await h.stop(); }
});

test("nothing in the log can be changed or removed", async () => {
  ok(await b2(LOG, "PATCH", entry("BEACH2", "Published week", "the real one")), "an entry");
  const was = await log(), e = was.at(-1);
  const del = await b5(LOG, "DELETE");
  assert.equal(del.status, 403);
  assert.equal(del.body.error, "The change log can only be added to. Nothing was removed.");
  assert.equal((await b5(`${LOG}?ifSeq=999999`, "DELETE")).status, 403);
  // PUT and PATCH: an entry that is there stays as it is, under its own number and under the number the page gave it.
  for (const method of ["PUT", "PATCH"]) for (const [who, key] of [[b5, e.id], [b2, e.id], [b2, e.ref], [b5, was[0].id]]) {
    ok(await who(LOG, method, { data: { events: { [key]: { id: Number(key), at: e.at, admin: "BEACH55", action: "Nothing", detail: "changed" } } } }), `${method} ${key}`);
    assert.deepEqual(await log(), was, `${method} of ${key} changes nothing`);
  }
  for (const data of [{}, { events: {} }, { events: null }, { events: { [e.id]: null } }, { events: [] }, { events: "x" }, { gone: true }]) for (const method of ["PUT", "PATCH"]) ok(await b5(LOG, method, { data }), `${method} ${JSON.stringify(data)}`);
  assert.deepEqual(await log(), was, "an empty day does not empty the log");
  assert.deepEqual(Object.keys((await hub.admin(LOG)).body.data), ["events"], "and nothing else gets into it");
  assert.equal((await b5(LOG, "PATCH", { data: { events: Object.fromEntries(Array.from({ length: 21 }, (_, i) => [9e15 + i, { action: "Opened", detail: `${i}` }])) } })).status, 400);
  assert.deepEqual(await log(), was, "a pile of entries at once is refused");
  // A PUT of a whole day adds what is new and keeps the rest.
  ok(await b5(LOG, "PUT", entry("BEACH55", "Opened", "Stand 1")), "PUT");
  const now = await log();
  assert.deepEqual(now.slice(0, -1), was);
  assert.equal(now.at(-1).action, "Opened");
});

test("a page from before the update: its entries get no errors and are not written twice", async () => {
  const n = (await log()).length;
  // The page tries again with the same number when no answer came.
  const same = entry("BEACH2", "Ran Auto-Fill", "whole week");
  ok(await b2(LOG, "PATCH", same), "first try"); ok(await b2(LOG, "PATCH", same), "second try"); ok(await b2(LOG, "PUT", same), "as a new day");
  assert.equal((await log()).length, n + 1);
  // What the hub writes itself, sent by that page as well.
  const words = ["Signed in", "Added admin", "Deleted admin", "Activated admin", "Deactivated admin", "Changed override permission", "Reset password", "Gave Captain Privileges", "Removed Captain Privileges"];
  for (const w of words) { const r = ok(await b2(LOG, "PATCH", entry("BEACH2", w, "BEACH55")), w); assert.ok(r.body.seq > 0); }
  assert.equal((await log()).length, n + 1);
  // The day is sent out again, so that page does not keep its own version on its screen.
  const seq = (await hub.admin("/store/snapshot")).body.seq;
  ok(await b2(LOG, "PATCH", entry("BEACH2", "Signed in")), "sign-in of an old page");
  const feed = (await hub.admin(`/store/changes?since=${seq}`)).body.docs;
  assert.deepEqual(feed.map((d) => `${d.collection}/${d.id}`), [`audit/${DAY}`]);
  assert.equal(Object.keys(feed[0].data.events).length, n + 1);
});

test("the page and the hub have the same list of what the hub writes itself", () => {
  const page = readFileSync(new URL("../index.html", import.meta.url), "utf8"), server = readFileSync(new URL("../server.mjs", import.meta.url), "utf8");
  const mine = JSON.parse(/var NE_HUB=new Set\((\[[^\]]+\])\)/.exec(page)[1]), theirs = new Set(JSON.parse(/var AU_HUB = .*?new Set\((\[[^\]]+\])\)/.exec(server)[1]));
  assert.ok(mine.length > 5);
  for (const w of mine) assert.ok(theirs.has(w.toLowerCase()), `the hub writes "${w}"`);
});

test("two admins at the same moment: every entry is kept", async () => {
  const first = (await log()).length, same = Object.keys(entry("", "x").data.events)[0], twice = (admin) => ({ data: { events: { [same]: { id: Number(same), at: "", admin, action: "Opened", detail: "Stand 5" } } } });
  await Promise.all([b2(LOG, "PATCH", twice("BEACH2")), b5(LOG, "PATCH", twice("BEACH55"))]);
  assert.deepEqual((await log()).slice(first).map((e) => e.admin).sort(), ["BEACH2", "BEACH55"], "also when both pages picked the same number");
  const n = first + 2;
  const all = await Promise.all(Array.from({ length: 40 }, (_, i) => (i % 2 ? b2 : b5)(LOG, i % 4 < 2 ? "PATCH" : "PUT", entry(i % 2 ? "BEACH2" : "BEACH55", "Swapped", `#${i}`))));
  all.forEach((r, i) => ok(r, `#${i}`));
  const now = (await log()).slice(n);
  assert.deepEqual(now.map((e) => e.detail).sort(), Array.from({ length: 40 }, (_, i) => `#${i}`).sort());
  for (const e of now) assert.equal(e.admin, Number(e.detail.slice(1)) % 2 ? "BEACH2" : "BEACH55");
  assert.equal(new Set(now.map((e) => e.id)).size, 40);
});

test("the hub writes sign-ins, admin accounts, PINs, Captain Privileges and names itself", async () => {
  const n = (await log()).length, NEW = "Fresh-Pass-2026", since = async () => (await log()).slice(n).map((e) => `${e.admin}: ${e.action}${e.detail ? ` | ${e.detail}` : ""}`);
  const acct = async (id) => { const { salt: _s, hash: _h, ...a } = (await hub.admin(`/store/admins/${id}`)).body.data; return a; };
  ok(await b5("/store/admins/9007", "PUT", { data: account("9007", "BEACH77", PASS2, { canOverride: true }) }), "add");
  const b7 = await signIn("BEACH77", PASS2);
  ok(await b5("/store/admins/9007", "PUT", { data: { ...await acct("9007"), ...hashed(NEW, "aa".repeat(16)) } }), "reset");
  ok(await b2("/store/admins/9007", "PUT", { data: { ...await acct("9007"), canOverride: false } }), "rights");
  ok(await b2("/store/admins/9007", "PUT", { data: { ...await acct("9007"), active: false } }), "off");
  ok(await b2("/store/admins/9007", "PATCH", { data: { active: true } }), "on");
  ok(await b2("/store/admins/9007", "PATCH", { data: { identifier: "BEACH88", displayName: "Someone Else" } }), "renamed");
  ok(await b2("/store/admins/9007", "PATCH", { data: { lastLoginAt: new Date().toISOString() } }), "nothing to log");
  ok(await b2("/store/admins/9007", "DELETE"), "delete");
  ok(await b2("/store/admins/9007", "DELETE"), "delete again");
  assert.equal((await b7("/store/snapshot")).status, 401);
  assert.deepEqual(await since(), [
    "BEACH55: Added admin | BEACH77 · can approve overrides", "BEACH77: Signed in", "BEACH55: Reset password | BEACH77", "BEACH2: Changed override permission | BEACH77: no",
    "BEACH2: Deactivated admin | BEACH77", "BEACH2: Activated admin | BEACH77", "BEACH2: Changed admin ID | BEACH77 → BEACH88", "BEACH2: Changed admin name | BEACH88: Admin BEACH77 → Someone Else", "BEACH2: Deleted admin | BEACH88"]);
  const m = (await log()).length, more = async () => (await log()).slice(m).map((e) => `${e.admin}: ${e.action}${e.detail ? ` | ${e.detail}` : ""}`);
  // Your own password.
  const own = await signIn("BEACH55", PASS5);
  ok(await own("/store/admins/9005", "PATCH", { data: hashed("Own-New-Pass-26", "bb".repeat(16)) }), "own password");
  b5 = await signIn("BEACH55", "Own-New-Pass-26");
  assert.equal((await fetch(`${hub.base}/auth/login`, { method: "POST", headers: headers(""), body: JSON.stringify({ identifier: "BEACH55", password: "not-it-at-all" }) })).status, 401);
  // PINs: temporary, official, removed; a PIN that is refused and a person without one leave nothing.
  ok(await b5("/store/guard-pins/1030/assign", "POST", { pin: "3719" }), "temporary");
  ok(await b5("/store/guard-pins/1030/assign", "POST", { pin: "8261", official: true }), "official");
  assert.equal((await b5("/store/guard-pins/1030/assign", "POST", { pin: "1111", official: true })).status, 400);
  ok(await b5("/store/guard-pins/1030", "DELETE"), "removed");
  ok(await b5("/store/guard-pins/1030", "DELETE"), "nothing to remove");
  // People.
  ok(await b5("/store/personnel/1001", "PATCH", { data: { captain: true } }), "captain");
  ok(await b5("/store/personnel/1001", "PATCH", { data: { captain: false } }), "no captain");
  ok(await b5("/store/personnel/1030", "PATCH", { data: { name: "Somebody New" } }), "name");
  ok(await b5("/store/personnel/1030", "PATCH", { data: { labelColor: "red" } }), "nothing to log");
  ok(await b5("/store/personnel/1077", "PUT", { data: { id: 1077, lgNumber: "B77", name: "New Captain", active: true, captain: true, certs: [], daysOff: [] } }), "a new person who is a captain");
  ok(await b5("/store/personnel/1077", "DELETE"), "and gone");
  assert.deepEqual(await more(), [
    "BEACH55: Signed in", "BEACH55: Changed own password", "BEACH55: Signed in", "BEACH55: Set temporary PIN | LG30", "BEACH55: Set official PIN | LG30", "BEACH55: Removed PIN | LG30",
    "BEACH55: Gave Captain Privileges | B1", "BEACH55: Removed Captain Privileges | B1", "BEACH55: Changed name | LG30: Test Guard Thirty → Somebody New", "BEACH55: Gave Captain Privileges | B77"]);
});

test("a save that is refused leaves no entry", async () => {
  const n = (await log()).length;
  // One name, one admin: nobody can call themselves, or a new account, by another admin's name.
  for (const [id, method, data] of [["9005", "PATCH", { identifier: "beach2 " }], ["1", "PUT", account("1", "BEACH2", PASS2)]]) {
    const r = await b5(`/store/admins/${id}`, method, { data });
    assert.equal(r.status, 409); assert.equal(r.body.error, "BEACH2 is already taken.");
  }
  assert.equal((await b5("/store/admins/9005", "DELETE")).status, 409);
  assert.equal((await b5("/store/admins/9005", "PATCH", { data: { active: false } })).status, 409);
  assert.equal((await b5("/store/personnel/1030", "PATCH", { data: { lgNumber: "LG10", name: "Not Saved" } })).status, 409);
  assert.equal((await b5("/store/personnel/1030", "PATCH", { data: { name: "Not Saved" }, ifSeq: 1 })).status, 409);
  assert.equal((await log()).length, n);
});

test("the reset tool on the server leaves an entry too, without the password", async () => {
  const { execFileSync } = await import("node:child_process"), { mkdtempSync, rmSync } = await import("node:fs"), { tmpdir } = await import("node:os"), { join } = await import("node:path"), { fileURLToPath } = await import("node:url");
  const dir = mkdtempSync(join(tmpdir(), "log5-reset-")), DB_PATH = join(dir, "hub.db"), h = await startHub({ DB_PATH });
  try {
    const was = await log(h);
    const said = execFileSync(process.execPath, ["--disable-warning=ExperimentalWarning", fileURLToPath(new URL("../reset-admin.mjs", import.meta.url)), "beach1"], { env: { PATH: process.env.PATH, DB_PATH } }).toString();
    const password = /BEACH1: (\S+)/.exec(said)[1], back = await signIn("BEACH1", password, h), now = Object.values((await back(LOG)).body.data.events).sort((a, b) => a.id - b.id);
    assert.deepEqual(now.slice(0, was.length), was, "what was there stays");
    assert.deepEqual(now.slice(was.length).map((e) => [e.admin, e.action, e.detail]), [["Server", "Reset password", "BEACH1 · with the reset tool on the server"], ["BEACH1", "Signed in", ""]]);
    assert.ok(!JSON.stringify(now).includes(password));
  } finally { await h.stop(); rmSync(dir, { recursive: true, force: true }); }
});

test("no PIN and no password is in any entry", async () => {
  const text = JSON.stringify((await hub.admin("/store/snapshot")).body.docs.filter((d) => d.collection === "audit").map((d) => Object.values(d.data.events).map(({ admin, action, detail }) => [admin, action, detail])));
  assert.ok(text.includes("Set temporary PIN") && text.includes("Reset password"));
  for (const secret of [PIN, "3719", "8261", "1590", "1111", ADMIN.password, PASS2, PASS5, "Fresh-Pass-2026", "Own-New-Pass-26", "aa".repeat(16), "bb".repeat(16)]) assert.ok(!text.includes(secret), `no ${secret}`);
});

// ---------- B units' training in the Archive ----------
const THIS = DAY.slice(0, 7), LAST = addDays(`${THIS}-01`, -1).slice(0, 7), lastDay = addDays(`${THIS}-01`, -1);
const FILES = ["training/physical.csv", "training/skills.csv"];
// Every file of a .zip: name -> text (or bytes for the PDF and Excel files).
async function zipOf(cookie, query) {
  const r = await fetch(`${hub.base}/store/archive/zip?${query}`, { headers: { cookie, "x-requested-with": "bps" } });
  assert.equal(r.status, 200, query);
  const buf = Buffer.from(await r.arrayBuffer()), out = new Map();
  let end = buf.length - 22;
  while (buf.readUInt32LE(end) !== 0x06054b50) end--;
  let at = buf.readUInt32LE(end + 16);
  for (let i = 0, n = buf.readUInt16LE(end + 10); i < n; i++) {
    const len = buf.readUInt16LE(at + 28), local = buf.readUInt32LE(at + 42), size = buf.readUInt32LE(at + 20), name = buf.subarray(at + 46, at + 46 + len).toString();
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28), part = buf.subarray(start, start + size), raw = buf.readUInt16LE(at + 10) === 8 ? inflateRawSync(part) : part;
    out.set(name, /\.(pdf|xlsx)$/.test(name) ? raw : raw.toString("utf8"));
    at += 46 + len + buf.readUInt16LE(at + 30) + buf.readUInt16LE(at + 32);
  }
  return out;
}
// The marks of the B units' and the lifeguards' logs in a download, from the .csv files and from every data.json.
function marks(files) {
  const inCsv = new Set(), inJson = new Set(), find = (text, into) => { for (const m of text.match(/(?:BUNIT|GUARD)-(?:run|note|wt)-\w+/g) ?? []) into.add(m); };
  for (const [name, text] of files) if (FILES.some((f) => name.endsWith(f))) find(text, inCsv);
  for (const [name, text] of files) if (name.endsWith("data.json")) find(text, inJson);
  assert.deepEqual([...inCsv].sort(), [...inJson].sort(), "data.json has the same logs as the .csv files");
  return [...inCsv].sort();
}

test("the .zip has the B units' training only when a captain downloads it: every range, saved months too", async () => {
  const { DatabaseSync } = await import("node:sqlite");
  const { mkdtempSync, rmSync } = await import("node:fs"), { tmpdir } = await import("node:os"), { join } = await import("node:path");
  const dir = mkdtempSync(join(tmpdir(), "log5-")), DB_PATH = join(dir, "hub.db"), outer = hub;
  hub = await startHub({ DB_PATH });
  const db = new DatabaseSync(DB_PATH);
  db.exec("PRAGMA busy_timeout = 5000");
  try {
    ok(await hub.admin("/store/admins/9002", "PUT", { data: account("9002", "BEACH2", PASS2) }), "BEACH2");
    const captain = (await signIn("BEACH2", PASS2)).cookie, other = hub.cookie;
    // The tables with every column are there once the ledger was asked for.
    ok(await hub.admin(`/store/training/logs?from=${DAY}&to=${DAY}`), "ledger");
    const put = (day, tag) => {
      const at = `${day} 17:00:00`, week = weekStartOf(day);
      for (const [guard, who] of [["B1", "BUNIT"], ["LG10", "GUARD"]]) {
        db.prepare("INSERT INTO training_logs (guard, week, workout, points, name, cat, created_at) VALUES (?, ?, 'gone', 2, ?, 'land', ?)").run(guard, week, `${who}-run-${tag}`, at);
        db.prepare("INSERT INTO training_skill_logs (guard, week, kind, options, note, created_at) VALUES (?, ?, 'dive', '[]', ?, ?)").run(guard, week, `${who}-note-${tag}`, at);
        db.prepare("INSERT INTO watchtower_training (id, lg, form_id, form_name, day, at, by_name, items) VALUES (?, ?, 'f1', 'Master Training Log', ?, ?, '', ?)").run(`wt-${who}-${tag}`, guard, day, `${day}T17:00:00.000Z`, JSON.stringify([{ label: "Topic", type: "text", value: `Dive ${who}-wt-${tag}` }]));
      }
    };
    put(DAY, "now"); put(lastDay, "last");
    ok(await hub.admin("/store/timeoff/8001", "PUT", { data: { id: 8001, personnelId: 1020, startDate: lastDay, endDate: lastDay, type: "vacation", note: "", createdBy: "BEACH1" } }), "the hub was in use last month");
    ok(await hub.admin(`/store/archive/save?month=${LAST}`, "POST"), "last month is saved");
    // Gone from the hub since: only the saved copy still has last month.
    db.prepare("DELETE FROM training_logs WHERE name LIKE '%-last'").run(); db.prepare("DELETE FROM training_skill_logs WHERE note LIKE '%-last'").run(); db.prepare("DELETE FROM watchtower_training WHERE id LIKE '%-last'").run();
    const all = (who, tag) => [`${who}-note-${tag}`, `${who}-run-${tag}`, `${who}-wt-${tag}`];
    const ranges = [[`range=month&key=${THIS}`, ["now"]], [`range=week&key=${DAY}`, weekStartOf(DAY) <= lastDay ? ["now", "last"] : ["now"]], [`range=month&key=${LAST}`, ["last"]], [`range=week&key=${lastDay}`, weekStartOf(DAY) <= lastDay ? ["now", "last"] : ["last"]], [`range=year&key=${THIS.slice(0, 4)}`, THIS.slice(0, 4) === LAST.slice(0, 4) ? ["now", "last"] : ["now"]], ["range=all", ["now", "last"]], [`range=month&key=${THIS}&sets=training`, ["now"]]];
    for (const [q, tags] of ranges) {
      const mine = await zipOf(captain, q), theirs = await zipOf(other, q);
      assert.deepEqual(marks(mine), tags.flatMap((t) => [...all("BUNIT", t), ...all("GUARD", t)]).sort(), `${q}: the captain gets both`);
      assert.deepEqual(marks(theirs), tags.flatMap((t) => all("GUARD", t)).sort(), `${q}: another admin gets the lifeguards`);
      assert.deepEqual([...theirs.keys()], [...mine.keys()], `${q}: the same files`);
      assert.ok(mine.get("README.txt").includes("\r\nB units' training: included, because a captain downloaded this. Other admins' downloads leave it out.\r\n"), q);
      assert.ok(theirs.get("README.txt").includes("\r\nB units' training: left out. Only a captain's download has it.\r\n"), q);
      // Everything else is the same for both.
      for (const [name, text] of mine) if (/\.csv$/.test(name) && !FILES.some((f) => name.endsWith(f))) assert.equal(theirs.get(name), text, `${q}: ${name}`);
    }
    assert.ok(!(await zipOf(other, `range=month&key=${THIS}&sets=fleet`)).get("README.txt").includes("B units"), "nothing to say when Training is not ticked");
    // The same rule as the ledger, and it follows Captain Privileges at once.
    ok(await hub.admin("/store/personnel/1002", "PATCH", { data: { captain: false } }), "no captain any more");
    assert.deepEqual(marks(await zipOf(captain, `range=month&key=${LAST}`)), all("GUARD", "last"));
    ok(await hub.admin("/store/personnel/1001", "PATCH", { data: { captain: true } }), "B1 is the captain now");
    assert.equal(marks(await zipOf(other, "range=all")).length, 12);
    assert.equal((await hub.admin(`/store/training/logs?from=${DAY}&to=${DAY}`)).body.captain, true);
    // The monthly files that were saved go along for everybody: they list lifeguards only (next test).
    for (const [fmt, bytes] of [["pdf", "%PDF-1.4 lifeguards"], ["xlsx", "PK lifeguards"]]) {
      const r = await fetch(`${hub.base}/store/training-report?month=${LAST}&kind=skills&fmt=${fmt}`, { method: "POST", headers: { cookie: captain, "x-requested-with": "bps", "content-type": "application/octet-stream" }, body: bytes });
      assert.equal(r.status, 200);
      for (const c of [captain, other]) assert.equal(String((await zipOf(c, `range=month&key=${LAST}`)).get(`training/skills-training-${LAST}.${fmt}`)), bytes);
    }
  } finally { db.close(); await hub.stop(); hub = outer; rmSync(dir, { recursive: true, force: true }); }
});

test("the monthly training files list lifeguards only, also when a captain's page saves them", () => {
  const page = readFileSync(new URL("../index.html", import.meta.url), "utf8"), line = (start) => { const i = page.indexOf(start); assert.ok(i > 0, start); return page.slice(i, page.indexOf("\n", i)); };
  const people = [{ lgNumber: "B1", active: true }, { lgNumber: "LG10", active: true }, { lgNumber: "b2", active: false }];
  const run = new Function("P", "wdWeekOf", "ze", "mLabel", `${line("function tlaMonthWeeks(")}\n${line("function tlaPeriod(")}\n${line("function tlaGuards(")}\n${/function tlaMonthEnd\([^\n]*/.exec(page)[0]}\nreturn { tlaPeriod, tlaGuards };`);
  const { tlaPeriod, tlaGuards } = run({ personnel: new Map(people.map((p, i) => [i, p])) }, weekStartOf, addDays, (m) => m);
  // Both places that save them ask for the month without naming the B units.
  const saves = [...page.matchAll(/tlaPeriod\("month",\s*null,\s*m\)/g)];
  assert.equal(saves.length, 2);
  const per = tlaPeriod("month", null, LAST);
  assert.equal(per.who, "lg");
  assert.deepEqual(tlaGuards(per.who, new Set(["B1", "B2", "LG10"])).map((p) => p.lgNumber), ["LG10"]);
});
