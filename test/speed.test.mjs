// The server stays fast and alive as the patrol and the history grow.
// Run with: npm test
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createHmac, randomBytes } from "node:crypto";
import http from "node:http";
import { DatabaseSync } from "node:sqlite";
import vm from "node:vm";
import { startHub, PIN } from "./helpers.mjs";

const server = readFileSync(fileURLToPath(new URL("../server.mjs", import.meta.url)), "utf8");
// The hub's own code (what comes before it in the file is a bundled PDF library).
const hubCode = server.slice(server.indexOf("\n// src/server.ts"));

let hub;
before(async () => { hub = await startHub(); });
after(async () => { await hub?.stop(); });

// ---------------------------------------------------------------------------------------------------------------
// 1. Date formatters are built once and kept
// ---------------------------------------------------------------------------------------------------------------
const datesSrc = server.slice(server.indexOf("/*bps-dates-start*/"), server.indexOf("/*bps-dates-end*/"));
const datesThere = () => assert.ok(datesSrc.length > 500, "the kept date formatters are in server.mjs between the bps-dates markers");

// The text of one top-level function of server.mjs.
const fnSrc = (name) => { const i = hubCode.indexOf(`\nfunction ${name}(`); assert.ok(i >= 0, `function ${name} is in server.mjs`); return hubCode.slice(i, hubCode.indexOf("\n}\n", i) + 3); };

// A sandbox with the kept formatters loaded, and a count of how many formatters get built inside it.
function datesBox(more = "") {
  datesThere();
  const box = { BWX: { tz: /var BWX = \{[^}]*\btz: "([^"]+)"/.exec(hubCode)[1] }, day: "", built: 0 };
  vm.createContext(box);
  vm.runInContext(`{ const Real = Intl.DateTimeFormat; Intl.DateTimeFormat = new Proxy(Real, { construct(t, a, nt) { built++; return Reflect.construct(t, a, nt); } }); }`, box);
  vm.runInContext(datesSrc + more, box);
  return box;
}

// Every call of `name(...)` in the hub's code outside the kept-formatter block: the text of its arguments.
function callsOf(name) {
  const code = hubCode.replace(datesSrc, ""), out = [];
  const re = new RegExp(`(?<![\\w$.])${name}\\(`, "g");
  for (let m; (m = re.exec(code));) {
    const args = []; let depth = 0, from = m.index + m[0].length, quote = "";
    for (let i = from; ; i++) {
      const c = code[i];
      assert.ok(c !== undefined, `unfinished call of ${name}`);
      if (quote) { if (c === "\\") i++; else if (c === quote) quote = ""; continue; }
      if (c === '"' || c === "'" || c === "`") quote = c;
      else if ("([{".includes(c)) depth++;
      else if (")]}".includes(c)) { if (depth-- === 0) { args.push(code.slice(from, i).trim()); break; } }
      else if (c === "," && depth === 0) { args.push(code.slice(from, i).trim()); from = i + 1; }
    }
    out.push(args);
  }
  return out;
}

// Each place the server turns an instant into text: what it asks the kept formatter for now (exactly as written in
// server.mjs), and the built-in it called with those same arguments before, which built a new formatter on every call.
const HM = `"en-GB", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }`;
const T12 = `"en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/New_York" }`;
const DATE_USES = [
  ["weather (bwxParts)", `"en-US", { timeZone: BWX.tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }`, "formatToParts"],
  ["project due date (pjDueTxt)", `"en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" }`, "toLocaleDateString"],
  ["Watchtower training times (wttRowOf)", HM, "format"],
  ["beach clock time to an instant (wttIso)", `"en-US", { timeZone: "America/New_York", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }`, "formatToParts"],
  ["log schedule clock (lsNowHM)", HM, "format"],
  ["alerts clock (pushHM)", HM, "format"],
  ["alert day, weekday (pushDay)", `"en-US", { weekday: "short", timeZone: "UTC" }`, "toLocaleDateString"],
  ["alert day, date (pushDay)", `"en-US", { month: "short", day: "numeric", timeZone: "UTC" }`, "toLocaleDateString"],
  ["missing person times (mpTime)", T12, "toLocaleTimeString"],
  ["incident time edit", T12, "toLocaleTimeString"],
  ["lost and found alert", `"en-US", { ...day === beachToday() ? {} : { month: "short", day: "numeric" }, hour: "numeric", minute: "2-digit", timeZone: "America/New_York" }`, "toLocaleString"],
  ["incident reminder time", T12, "toLocaleTimeString"],
  ["archive hour (arBeachHour)", `"en-US", { timeZone: "America/New_York", hour: "numeric", hourCycle: "h23" }`, "format"],
  ["times in the archive's readme", `"en-US", { timeZone: "America/New_York", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }`, "format"]
];

// Instants on both sides of the beach's midnight, around both clock changes of 2026 and of 2027, and spread over two years.
function instants() {
  const out = [];
  const around = (iso, steps) => { const t = Date.parse(iso); for (const s of steps) out.push(t + s); };
  const MIN = 6e4, H = 36e5;
  // Clock changes in America/New_York: 2 AM on Mar 8 2026, Nov 1 2026, Mar 14 2027, Nov 7 2027.
  for (const iso of ["2026-03-08T07:00:00Z", "2026-11-01T06:00:00Z", "2027-03-14T07:00:00Z", "2027-11-07T06:00:00Z"]) around(iso, [-H, -30 * MIN, -1, 0, 1, 30 * MIN, H - 1, H, 90 * MIN]);
  // Beach midnight in winter (05:00 UTC) and in summer (04:00 UTC), and the nights the clocks change.
  for (const iso of ["2026-01-01T05:00:00Z", "2026-07-04T04:00:00Z", "2026-12-28T05:00:00Z", "2027-01-01T05:00:00Z", "2026-03-08T05:00:00Z", "2026-11-01T04:00:00Z", "2027-03-15T04:00:00Z", "2027-11-08T05:00:00Z", "2028-02-29T05:00:00Z"]) around(iso, [-H, -1, 0, 1, H]);
  for (let t = Date.parse("2025-12-20T00:07:00Z"), i = 0; i < 40; i++, t += 19 * 24 * H + 7 * H + 13 * MIN) out.push(t);
  return out;
}

test("no date formatter is built per call any more: every use goes through the kept ones", () => {
  datesThere();
  const rest = hubCode.replace(datesSrc, "");
  assert.equal(/new Intl\.DateTimeFormat\(/.test(rest), false, "a formatter is built outside the kept-formatter block: use dtf(locale, options) instead");
  assert.deepEqual(rest.match(/\.toLocale(?:Date|Time)?String\(/g) ?? [], [], "toLocaleString/DateString/TimeString with options builds a formatter on every call: use dtfText(date, locale, options) instead");
  const found = [...callsOf("dtf").map((a) => ({ args: a.join(", "), kept: "dtf" })), ...callsOf("dtfText").map((a) => ({ args: a.slice(1).join(", "), kept: "dtfText" }))];
  const known = DATE_USES.map(([, args, was]) => ({ args, kept: was.startsWith("toLocale") ? "dtfText" : "dtf" }));
  const key = (x) => `${x.kept}(${x.args})`;
  assert.deepEqual(found.map(key).sort(), known.map(key).sort(), "the list DATE_USES in this test must name every use of dtf / dtfText in server.mjs, so each one is compared with the built-in it replaced");
});

test("kept formatters give exactly what a newly built one gave, at every use, across midnights and clock changes", () => {
  const box = datesBox();
  const run = (code) => vm.runInContext(`(${code})`, box);
  const times = instants();
  let compared = 0;
  for (const [where, args, was] of DATE_USES) {
    const before = was === "format" ? run(`(t) => new Intl.DateTimeFormat(${args}).format(new Date(t))`)
      : was === "formatToParts" ? run(`(t) => JSON.stringify(new Intl.DateTimeFormat(${args}).formatToParts(new Date(t)))`)
      : run(`(t) => new Date(t).${was}(${args})`);
    const now = was === "format" ? run(`(t) => dtf(${args}).format(new Date(t))`)
      : was === "formatToParts" ? run(`(t) => JSON.stringify(dtf(${args}).formatToParts(new Date(t)))`)
      : run(`(t) => dtfText(new Date(t), ${args})`);
    // "lost and found" words the time differently for today and for another day: both are compared.
    for (const day of where === "lost and found alert" ? [box.beachToday(), "1999-01-01"] : [""]) {
      box.day = day;
      for (const t of times) { assert.equal(now(t), before(t), `${where} at ${new Date(t).toISOString()}`); compared++; }
      // A date that cannot be read: the old calls answered "Invalid Date" or threw, and the new ones do the same.
      if (was.startsWith("toLocale")) assert.equal(now(NaN), before(NaN), where);
      else { assert.throws(() => before(NaN), /RangeError/); assert.throws(() => now(NaN), /RangeError/); }
    }
  }
  assert.ok(compared > 1000, `compared ${compared} results`);
});

test("beachToday and wttIso answer exactly as before, and thousands of calls build one formatter", () => {
  const box = datesBox(fnSrc("wttIso"));
  // The two functions as they were before the change.
  const oldToday = (now, timeZone = "America/New_York") => new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  const oldIso = (day, min) => {
    const [y, mo, d] = day.split("-").map(Number), h = Math.floor(min / 60), m = min % 60;
    const guess = Date.UTC(y, mo - 1, d, h, m);
    const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(new Date(guess)).map((x) => [x.type, x.value]));
    const seen = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute);
    return new Date(guess + (guess - seen)).toISOString();
  };
  for (const t of instants()) {
    assert.equal(box.beachToday(new Date(t)), oldToday(new Date(t)), new Date(t).toISOString());
    for (const tz of ["UTC", "America/Los_Angeles", "Pacific/Auckland"]) assert.equal(box.beachToday(new Date(t), tz), oldToday(new Date(t), tz), `${tz} ${new Date(t).toISOString()}`);
  }
  assert.equal(box.beachToday(new Date("2026-12-29T04:59:59.999Z")), "2026-12-28");
  assert.equal(box.beachToday(new Date("2026-12-29T05:00:00.000Z")), "2026-12-29");
  assert.throws(() => box.beachToday(new Date(NaN)), /RangeError/);
  for (const day of ["2026-03-07", "2026-03-08", "2026-03-09", "2026-07-04", "2026-11-01", "2026-12-31", "2027-03-14", "2027-11-07"]) {
    for (const min of [0, 1, 59, 60, 61, 119, 120, 121, 150, 179, 180, 181, 240, 719, 720, 1380, 1439]) assert.equal(box.wttIso(day, min), oldIso(day, min), `${day} ${min}`);
  }
  // 20,000 more dates and clock times: no new formatter is built for them.
  const builtBefore = box.built;
  for (let i = 0; i < 20000; i++) { box.beachToday(new Date(17e11 + i * 36e5)); if (i % 4 === 0) box.wttIso("2026-06-01", i % 1440); }
  assert.equal(box.built, builtBefore, "formatters built during 20,000 calls");
  assert.equal(box.dtf("en-GB", { hour: "2-digit" }), box.dtf("en-GB", { hour: "2-digit" }), "the same formatter is handed back");
  // The kept lists cannot grow without end, and stay correct when they are emptied.
  const zones = Intl.supportedValuesOf("timeZone").slice(0, 150);
  for (const tz of zones) assert.equal(box.beachToday(new Date(17e11), tz), oldToday(new Date(17e11), tz), tz);
  for (let i = 0; i < 150; i++) box.dtf("en-US", { timeZone: zones[i], hour: "numeric" });
  assert.ok(box.beachDayKept.size <= 64 && box.dtfKept.size <= 64, `kept: ${box.beachDayKept.size} and ${box.dtfKept.size}`);
});

// A hub whose database file the test can also write to, to put a long history in place quickly.
async function hubWithDb(env = {}) {
  const dir = mkdtempSync(join(tmpdir(), "hub-speed-"));
  const path = join(dir, "hub.db");
  const h = await startHub({ DB_PATH: path, ...env });
  const stop = async () => { await h.stop(); rmSync(dir, { recursive: true, force: true }); };
  const sql = (fn) => { const db = new DatabaseSync(path); try { db.exec("PRAGMA busy_timeout = 5000"); return fn(db); } finally { db.close(); } };
  return { ...h, stop, sql, dbPath: path };
}

// Thousands of Watchtower logs sent through the hub, spread over the days before today (made-up guards and forms).
function fillWatchtowerLogs(db, { form, days, perDay, guards, tag = "" }) {
  const ins = db.prepare("INSERT INTO watchtower_sends (key, form_id, form_name, sent_by, at, status, response_id, summary, body) VALUES (?, ?, ?, ?, ?, 'sent', ?, ?, ?)");
  const pulled = db.prepare("INSERT INTO watchtower_responses (id, form_id, form_name, day, at, lg, wt_user, wt_name, made, towers, named, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', '')");
  const filler = Array.from({ length: 30 }, (_, i) => ({ itemId: `item-${i}`, value: i % 9 === 0 ? "Radio checked, kit sealed, flags up." : true }));
  let n = 0;
  db.exec("BEGIN");
  for (let k = 1; k <= days; k++) {
    const day = new Date(Date.now() - k * 864e5).toISOString().slice(0, 10);
    for (let g = 0; g < perDay; g++) {
      const lg = guards[(g + k) % guards.length], at = `${day} ${String(14 + g % 8).padStart(2, "0")}:${String(g * 7 % 60).padStart(2, "0")}:00`, rid = `r${tag}-${k}-${g}`;
      ins.run(`k${tag}-${k}-${g}`, form.id, form.name, lg, at, rid, `${form.name} ${day}`, JSON.stringify({ answers: [{ fieldId: "f1", items: filler }], creationDateTime: `${at.replace(" ", "T")}Z` }));
      pulled.run(rid, form.id, form.name, day, `${at.replace(" ", "T")}Z`, lg, `wt-${lg}`, `Test ${lg}`, `${at.replace(" ", "T")}Z`, String(1 + g % 11));
      n++;
    }
  }
  db.exec("COMMIT");
  return n;
}

test("a Log Report over a year of Watchtower logs does not eat memory", { timeout: 120000 }, async (t) => {
  const h = await hubWithDb();
  try {
    const form = { id: "f-stand", name: "Daily Check Out" };
    assert.equal((await h.admin("/store/config/watchtower", "PUT", { data: { guardForms: [form] } })).status, 200);
    const person = h.people.find((p) => p.lgNumber === "LG10");
    // The first report makes the tables; then a year of logs is put in (25 a day).
    assert.equal((await h.admin(`/store/watchtower/log-report?pid=${person.id}`)).status, 200);
    const rows = h.sql((db) => fillWatchtowerLogs(db, { form, days: 365, perDay: 25, guards: h.people.map((p) => p.lgNumber) }));
    assert.equal(rows, 9125);
    const first = await h.admin(`/store/watchtower/log-report?pid=${person.id}`);
    assert.equal(first.status, 200);
    const logged = first.body.days.filter((d) => d.logs && Object.keys(d.logs).length).length;
    assert.ok(logged > 300, `the report sees the guard's logs on ${logged} days`);
    const before = h.memoryMb();
    for (let i = 0; i < 4; i++) assert.equal((await h.admin(`/store/watchtower/log-report?pid=${h.people[i].id}`)).status, 200);
    // The guard's own streak request reads the same history.
    assert.equal((await h.guard("/public/streak", "LG10", PIN, { method: "POST", body: {} })).status, 200);
    const after = h.memoryMb();
    // Before the change each of these five requests built 9,000 formatters and grew the hub by about 300 MB.
    if (before != null && after != null) t.diagnostic(`the hub grew by ${Math.round(after - before)} MB (from ${Math.round(before)} MB)`);
    if (before != null && after != null) assert.ok(after - before < 400, `the hub grew by ${Math.round(after - before)} MB over four Log Reports and one streak request`);
  } finally {
    await h.stop();
  }
});

// ---------------------------------------------------------------------------------------------------------------
// 2. A PIN the slow check has just accepted is remembered for five minutes (guard sign-in only)
// ---------------------------------------------------------------------------------------------------------------
// A hub that leaves one mark in a file each time the slow check (PBKDF2) runs, so a test can count them exactly.
async function countingHub(env = {}) {
  const dir = mkdtempSync(join(tmpdir(), "hub-count-"));
  const file = join(dir, "slow-checks");
  writeFileSync(file, "");
  const h = await startHub({ NODE_OPTIONS: `--import ${new URL("./speed-count.mjs", import.meta.url).href}`, SLOW_CHECK_FILE: file, ...env });
  const slow = () => readFileSync(file).length;
  const stop = async () => { await h.stop(); rmSync(dir, { recursive: true, force: true }); };
  return { ...h, slow, stop };
}
// What the guard page asks for when it opens (recorded from the real page).
const firstLoad = (h, id) => [`/public/schedule?id=${id}`, "/public/push/status?endpoint=&device=Computer", "/public/conditions", `/public/pin?id=${id}`, `/public/tor?from=${h.week}&to=${h.week}`, "/public/gear", "/public/gtasks", "/public/missing"];

let counted;
const countedHub = async () => (counted ??= await countingHub());
after(async () => { await counted?.stop(); });

test("opening the hub costs a guard one slow PIN check, not one for every request", async () => {
  const h = await countedHub();
  const before = h.slow();
  for (const path of firstLoad(h, "LG10")) assert.equal((await h.guard(path, "LG10", PIN)).status, 200, path);
  assert.equal(h.slow() - before, 1, "slow checks for the first eight requests");
  // The page reloads, and asks again a minute later: still the same one.
  for (const path of [...firstLoad(h, "LG10"), "/public/schedule?id=LG10", "/public/gtasks", "/public/missing"]) assert.equal((await h.guard(path, "LG10", PIN)).status, 200, path);
  assert.equal(h.slow() - before, 1, "slow checks after nineteen requests");
  // Another guard pays for their own first check, and the same guard written another way does not pay again.
  assert.equal((await h.guard("/public/week", "LG20", PIN)).status, 200);
  assert.equal((await h.guard("/public/week", "lg020", PIN)).status, 200);
  assert.equal(h.slow() - before, 2);
});

test("a wrong PIN takes the slow check once, not with every request of a page that has an old PIN", async () => {
  const h = await countedHub();
  assert.equal((await h.guard("/public/week", "LG10", PIN)).status, 200);
  const before = h.slow();
  for (let i = 0; i < 3; i++) {
    const r = await h.guard("/public/week", "LG10", "1111");
    assert.equal(r.status, 401);
    assert.equal(r.body.wrongPin, true);
  }
  assert.equal(h.slow() - before, 1, "three times the same wrong PIN, one slow check");
  // The right PIN is still remembered, and a wrong one straight after it is still refused.
  assert.equal((await h.guard("/public/week", "LG10", PIN)).status, 200);
  assert.equal((await h.guard("/public/week", "LG10", "4828")).status, 401);
  assert.equal(h.slow() - before, 2, "another wrong PIN is checked again");
});

test("a changed, replaced or removed PIN stops working on the very next request", async () => {
  const h = await countedHub();
  const idOf = (lg) => h.people.find((p) => p.lgNumber === lg).id;
  // Changed by an admin.
  assert.equal((await h.guard("/public/week", "LG20", PIN)).status, 200);
  assert.equal((await h.admin(`/store/guard-pins/${idOf("LG20")}/assign`, "POST", { pin: "7391", official: true })).status, 200);
  assert.equal((await h.guard("/public/week", "LG20", PIN)).status, 401, "the old PIN after an admin changed it");
  assert.equal((await h.guard("/public/week", "LG20", "7391")).status, 200);
  // A temporary PIN, used, then swapped by the guard for their own.
  assert.equal((await h.admin(`/store/guard-pins/${idOf("LG30")}/assign`, "POST", { pin: "6183" })).status, 200);
  assert.equal((await h.guard("/public/week", "LG30", PIN)).status, 401, "the PIN from before the temporary one");
  assert.equal((await h.guard("/public/pin?id=LG30", "LG30", "6183")).body.state, "temp");
  assert.equal((await h.guard("/public/pin?id=LG30", "LG30", "6183")).status, 200);
  assert.equal((await h.guard("/public/pin/setup", "LG30", "6183", { method: "POST", body: { id: "LG30", temp: "6183", pin: "5802" } })).status, 200);
  assert.equal((await h.guard("/public/week", "LG30", "6183")).status, 401, "the temporary PIN after it was swapped");
  assert.equal((await h.guard("/public/week", "LG30", "5802")).status, 200);
  // Removed by an admin.
  assert.equal((await h.admin(`/store/guard-pins/${idOf("LG30")}`, "DELETE")).status, 200);
  const gone = await h.guard("/public/week", "LG30", "5802");
  assert.equal(gone.status, 401, "a removed PIN");
  assert.equal(gone.body.grid, undefined);
});

test("a guard who is made inactive or deleted is refused on the very next request", async () => {
  const h = await countingHub();
  try {
    const idOf = (lg) => h.people.find((p) => p.lgNumber === lg).id;
    for (const lg of ["LG10", "LG20"]) assert.equal((await h.guard("/public/week", lg, PIN)).status, 200);
    assert.equal((await h.admin(`/store/personnel/${idOf("LG10")}`, "PATCH", { data: { active: false } })).status, 200);
    const inactive = await h.guard("/public/week", "LG10", PIN);
    assert.equal(inactive.status, 401, "inactive guard with a PIN that was remembered a moment ago");
    assert.equal(inactive.body.grid, undefined);
    assert.equal((await h.admin(`/store/personnel/${idOf("LG20")}`, "DELETE")).status, 200);
    assert.equal((await h.guard("/public/week", "LG20", PIN)).status, 401, "deleted guard");
    // Made active again: the PIN works again.
    assert.equal((await h.admin(`/store/personnel/${idOf("LG10")}`, "PATCH", { data: { active: true } })).status, 200);
    assert.equal((await h.guard("/public/week", "LG10", PIN)).status, 200);
  } finally {
    await h.stop();
  }
});

test("approving with a PIN always runs the slow check, also right after that PIN was used to sign in", async () => {
  const h = await countedHub();
  assert.equal((await h.guard("/public/week", "B1", PIN)).status, 200);
  assert.equal((await h.guard("/public/week", "B1", PIN)).status, 200);
  const before = h.slow();
  // The admin BEACH1 approves an Unpublish or a Replace with B1's PIN.
  for (let i = 0; i < 3; i++) assert.equal((await h.admin("/auth/verify", "POST", { identifier: "BEACH1", pin: PIN })).status, 200);
  assert.equal(h.slow() - before, 3, "three approvals, three slow checks");
  assert.equal((await h.admin("/auth/verify", "POST", { identifier: "BEACH1", pin: "1111" })).status, 422);
  assert.equal(h.slow() - before, 4);
  // Only the sign-in gate asks the remembered PINs; the functions behind approvals, signatures and PIN set-up do not.
  const block = server.slice(server.indexOf("/*bps-pinseen-start*/"), server.indexOf("/*bps-pinseen-end*/"));
  assert.equal(hubCode.replace(block, "").split("gpSeenHas(").length - 1, 1, "places that ask for a remembered PIN");
  for (const name of ["gpVerify", "gpSetup"]) {
    assert.ok(fnSrc(name).includes("gpHashOk("), `${name} runs the slow check`);
    assert.equal(fnSrc(name).includes("gpSeen"), false, `${name} does not use remembered PINs`);
  }
});

test("remembered PINs: five minutes, tied to the stored salt and hash, never the PIN itself, and a bounded list", () => {
  const block = server.slice(server.indexOf("/*bps-pinseen-start*/"), server.indexOf("/*bps-pinseen-end*/"));
  assert.ok(block.length > 500, "the remembered-PIN code is in server.mjs between the bps-pinseen markers");
  const box = { createHmac, randomBytes3: randomBytes };
  vm.runInNewContext(block, box);
  const r = { person: "1010", salt: "aa".repeat(16), hash: "bb".repeat(32) };
  const t = 1_800_000_000_000;
  assert.equal(box.gpSeenHas(r, "4827", t), false);
  box.gpSeenAdd(r, "4827", t);
  assert.equal(box.gpSeenHas(r, "4827", t + 1), true);
  assert.equal(box.gpSeenHas(r, "4827", t + 5 * 60000 - 1), true);
  assert.equal(box.gpSeenHas(r, "4827", t + 5 * 60000), false, "after five minutes the slow check is due again");
  for (const other of [{ ...r, salt: "cc".repeat(16) }, { ...r, hash: "dd".repeat(32) }, { ...r, person: "1020" }]) assert.equal(box.gpSeenHas(other, "4827", t + 1), false);
  for (const pin of ["4828", "482", "48270", ""]) assert.equal(box.gpSeenHas(r, pin, t + 1), false, pin);
  // What is kept: one unreadable tag and a time. No PIN, no salt, no hash, no person.
  const [[key, until]] = [...box.gpSeen];
  assert.match(key, /^[A-Za-z0-9+/]{43}=$/);
  assert.equal(until, t + 5 * 60000);
  for (const secret of ["4827", r.salt, r.hash]) assert.equal(JSON.stringify([...box.gpSeen]).includes(secret), false);
  // What has run out is swept away when the next PIN is remembered a minute or more later.
  box.gpSeenAdd({ ...r, person: "1020" }, "1357", t + 6 * 60000);
  assert.equal(box.gpSeen.size, 1);
  // The list is capped: the oldest entries go first.
  for (let i = 0; i < box.GP_SEEN_MAX + 500; i++) box.gpSeenAdd({ ...r, person: `p${i}` }, "2468", t + 6 * 60000 + i);
  assert.ok(box.gpSeen.size <= box.GP_SEEN_MAX, `kept ${box.gpSeen.size}`);
  assert.equal(box.gpSeenHas({ ...r, person: "p0" }, "2468", t + 7 * 60000), false, "the oldest was dropped");
  assert.equal(box.gpSeenHas({ ...r, person: `p${box.GP_SEEN_MAX + 499}` }, "2468", t + 7 * 60000), true, "the newest is kept");
});

// ---------------------------------------------------------------------------------------------------------------
// 3. The sign-in limit: passes are counted per guard, failed tries per address
// ---------------------------------------------------------------------------------------------------------------
const many = async (n, fn) => { const seen = {}; for (let i = 0; i < n; i++) { const r = await fn(i); seen[r.status] = (seen[r.status] ?? 0) + 1; } return seen; };

test("a whole roll call behind one address is never refused: passing requests are not counted against the address", async () => {
  const h = await startHub();
  try {
    const wifi = h.addr();
    // Four guards on the station Wi-Fi make 70 requests each inside the same minute: 280 from one address.
    const ids = ["LG10", "LG20", "B1", "B2"];
    const seen = await many(280, (i) => h.guard("/public/week", ids[i % 4], PIN, { from: wifi }));
    assert.deepEqual(seen, { 200: 280 });
  } finally {
    await h.stop();
  }
});

test("a guard's own requests are counted per guard: 300 a minute, and nobody else is held back", async () => {
  const h = await startHub();
  try {
    const wifi = h.addr();
    assert.deepEqual(await many(300, () => h.guard("/public/gtasks", "LG30", PIN, { from: wifi })), { 200: 300 });
    const over = await h.guard("/public/gtasks", "LG30", PIN, { from: wifi });
    assert.equal(over.status, 429);
    assert.equal(over.body.error, "Too many lookups. Wait a minute and try again.");
    // The same guard is held back from another address too (it is the guard's own count), other guards are not.
    assert.equal((await h.guard("/public/gtasks", "LG30", PIN)).status, 429);
    assert.equal((await h.guard("/public/gtasks", "LG10", PIN, { from: wifi })).status, 200);
  } finally {
    await h.stop();
  }
});

test("failed tries are counted per address: after 100 the slow check stops, signed-in guards are still served, after 120 nothing is", async () => {
  const h = await countingHub({ PIN_WAIT_MS: "1" }); // a number that is being guessed answers slowly (door5.test.mjs); not in this test
  try {
    const wifi = h.addr(), elsewhere = h.addr();
    assert.equal((await h.guard("/public/week", "LG10", PIN, { from: wifi })).status, 200);
    // 100 wrong PINs for LG20 from the Wi-Fi address: each is answered "not right" after the slow check.
    let before = h.slow();
    assert.deepEqual(await many(100, (i) => h.guard("/public/week", "LG20", String(1000 + i), { from: wifi })), { 401: 100 });
    assert.equal(h.slow() - before, 100);
    before = h.slow();
    // LG10 signed in a moment ago: still served.
    assert.equal((await h.guard("/public/week", "LG10", PIN, { from: wifi })).status, 200);
    // A request that would need the slow check is refused at once, right PIN or wrong.
    const fresh = await h.guard("/public/week", "LG20", PIN, { from: wifi });
    assert.equal(fresh.status, 429);
    assert.equal(fresh.body.error, "Too many lookups. Wait a minute and try again.");
    assert.equal((await h.guard("/public/week", "LG20", "1111", { from: wifi })).status, 429);
    assert.equal(h.slow() - before, 0, "no slow check runs for an address that has used its failed tries");
    // LG20's number is not locked: from any other address the right PIN works straight away ...
    const signedIn = await h.guard("/public/week", "LG20", PIN, { from: elsewhere });
    assert.equal(signedIn.status, 200);
    // ... and once signed in, LG20's phone is served on the Wi-Fi address as well.
    assert.equal((await h.guard("/public/week", "LG20", PIN, { from: wifi, headers: { cookie: signedIn.headers.get("set-cookie").split(";")[0] } })).status, 200);
    // 18 more refused tries bring the address to 120: now nothing from it is looked at, not even a remembered PIN.
    before = h.slow();
    assert.deepEqual(await many(18, (i) => h.guard("/public/week", "B1", String(2000 + i), { from: wifi })), { 429: 18 });
    assert.equal((await h.guard("/public/week", "LG10", PIN, { from: wifi })).status, 429);
    assert.equal((await h.guard("/public/week", "LG10", "", { from: wifi })).status, 429);
    assert.equal(h.slow() - before, 0);
    // Other addresses are not touched.
    assert.equal((await h.guard("/public/week", "LG10", PIN, { from: elsewhere })).status, 200);
  } finally {
    await h.stop();
  }
});

test("one address can test at most 120 PINs a minute, also against a guard who is signed in right now", async () => {
  const h = await startHub({ PIN_WAIT_MS: "1" });
  try {
    // LG10 is signed in on their own phone, so the hub remembers that PIN for a few minutes.
    assert.equal((await h.guard("/public/week", "LG10", PIN)).status, 200);
    // Somebody else, from one address, goes through PINs for LG10. The right one comes as guess 131.
    const from = h.addr();
    const seen = await many(130, (i) => h.guard("/public/week", "LG10", String(5000 + i), { from }));
    assert.deepEqual(seen, { 401: 100, 429: 30 });
    const right = await h.guard("/public/week", "LG10", PIN, { from });
    assert.equal(right.status, 429, "past the limit even the right PIN gets no answer, so guessing cannot go on");
    assert.equal(right.body.grid, undefined);
    // LG10 on their own phone notices nothing.
    assert.equal((await h.guard("/public/week", "LG10", PIN)).status, 200);
  } finally {
    await h.stop();
  }
});

test("requests with no PIN are counted on their own and cannot use up anybody's sign-in", async () => {
  const h = await startHub();
  try {
    const wifi = h.addr();
    const blank = await many(280, () => h.guard("/public/week", "LG10", "", { from: wifi }));
    assert.deepEqual(blank, { 401: 240, 429: 40 });
    assert.equal((await h.anyone("/public/gear", { from: wifi })).status, 429, "no number and no PIN: same count");
    // Guards on that address sign in as usual, and a mistyped PIN is still answered as a mistyped PIN.
    assert.equal((await h.guard("/public/week", "LG10", PIN, { from: wifi })).status, 200);
    const typo = await h.guard("/public/week", "LG20", "1111", { from: wifi });
    assert.equal(typo.status, 401);
    assert.equal(typo.body.error, "That PIN is not right.");
    assert.equal((await h.guard("/public/week", "LG20", PIN, { from: wifi })).status, 200);
  } finally {
    await h.stop();
  }
});

test("no guard's number is ever locked, however many wrong PINs arrive for it", async () => {
  const h = await startHub({ PIN_WAIT_MS: "1" });
  try {
    // 120 wrong PINs for LG10 from each of two addresses (others each time: one that was found wrong a moment ago is no new try).
    for (let a = 0; a < 2; a++) {
      const from = h.addr();
      const seen = await many(120, (i) => h.guard("/public/week", "LG10", String(3000 + 200 * a + i), { from }));
      assert.deepEqual(seen, { 401: 100, 429: 20 });
    }
    assert.equal((await h.guard("/public/week", "LG10", PIN)).status, 200, "the real guard, on their own phone, signs in at once");
  } finally {
    await h.stop();
  }
});

test("the sign-in counters start again after a minute and their list cannot grow without end", () => {
  const block = server.slice(server.indexOf("/*bps-gatelimit-start*/"), server.indexOf("/*bps-gatelimit-end*/"));
  assert.ok(block.length > 500, "the sign-in counter is in server.mjs between the bps-gatelimit markers");
  const box = {};
  vm.runInNewContext(block, box);
  assert.deepEqual([box.GATE_FAILS, box.GATE_TRIES, box.GATE_BLANK, box.GATE_GUARD], [100, 120, 240, 300]);
  assert.ok(box.GATE_FAILS < box.GATE_TRIES && box.GATE_TRIES <= 120, "one address can never test more PINs a minute than before (120)");
  const c = box.gateCounter(), t = 1_800_000_000_000;
  assert.equal(c.seen("a|x", t), 0);
  assert.equal(c.add("a|x", t), 1);
  assert.equal(c.add("a|x", t + 59_999), 2);
  assert.equal(c.seen("a|x", t + 59_999), 2);
  assert.equal(c.seen("a|x", t + 60_000), 0, "a minute after the first one the count is over");
  assert.equal(c.add("a|x", t + 60_000), 1);
  // 12,000 different addresses in one minute: the list stays at its cap and the newest are still counted.
  for (let i = 0; i < 12000; i++) c.add(`a|10.0.${i >> 8}.${i & 255}`, t + 61_000);
  assert.ok(c.size() <= box.GATE_KEYS, `kept ${c.size()}`);
  assert.equal(c.seen("a|10.0.46.223", t + 61_001), 1);
  // A minute later they have all run out and are swept when the list is full again.
  for (let i = 0; i < box.GATE_KEYS + 10; i++) c.add(`n|${i}`, t + 200_000);
  assert.ok(c.size() <= box.GATE_KEYS);
});

// ---------------------------------------------------------------------------------------------------------------
// 4. A guard's Watchtower history is found by index
// ---------------------------------------------------------------------------------------------------------------
const WT_INDEXES = ["wr_form_day", "ws_form_at", "ws_form_resp"];
// The three lookups wtLogRows makes for every schedule request, as they are written in server.mjs.
function historyLookups() {
  const found = [...fnSrc("wtLogRows").matchAll(/all\(db2, "(SELECT [^"]+ FROM watchtower_(?:responses|sends) WHERE [^"]+)"/g)].map((m) => m[1]);
  assert.equal(found.length, 3, "wtLogRows makes three lookups");
  return found;
}
// The two tables as a hub from before the indexes made them: nothing to find rows by but the primary key.
function oldWatchtowerTables(db) {
  for (const [fn, table, added] of [["wtRespTable", "watchtower_responses", ["answers", "units", "made", "towers", "named", "notes"]], ["wtTable", "watchtower_sends", ["attest", "meta"]]]) {
    const m = new RegExp(`"(CREATE TABLE IF NOT EXISTS ${table} \\([^"]+\\))"`).exec(fnSrc(fn));
    assert.ok(m, `${fn} makes ${table}`);
    db.exec(m[1]);
    for (const c of added) db.exec(`ALTER TABLE ${table} ADD COLUMN ${c} TEXT`);
  }
}
const planOf = (db, q) => db.prepare(`EXPLAIN QUERY PLAN ${q}`).all(...Array(q.split("?").length - 1).fill("x")).map((r) => r.detail).join("; ");
const rowsOf = (db, q, args) => db.prepare(q).all(...args).map((r) => JSON.stringify(r)).sort();
const indexesOn = (db) => db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name IN ('watchtower_sends', 'watchtower_responses') AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map((r) => r.name);
// Watchtower itself is never contacted from a test: this stand-in on this computer answers "not now" to everything.
async function noWatchtower() {
  const srv = http.createServer((req, res) => { res.statusCode = 503; res.end(); });
  await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
  return { env: { WATCHTOWER_CLIENT_ID: "test", WATCHTOWER_CLIENT_SECRET: "test", WATCHTOWER_API_BASE: `http://127.0.0.1:${srv.address().port}/api`, STREAK_TICK_MS: "99999999" }, stop: () => new Promise((ok) => { srv.close(ok); srv.closeAllConnections(); }) };
}

test("a guard's Watchtower history is found by index, also in a database made before the indexes", { timeout: 60000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "hub-old-")), path = join(dir, "hub.db");
  const form = { id: "f-stand", name: "Daily Check Out" }, other = { id: "f-squad", name: "Squad Check-out" };
  const lookups = historyLookups(), guards = ["B1", "B2", "LG10", "LG20", "LG30"];
  const fromDay = new Date(Date.now() - 4 * 864e5).toISOString().slice(0, 10), args = [[form.id, fromDay], [form.id, fromDay], [form.id]];
  const wt = await noWatchtower();
  let h;
  try {
    // A database as the hub left it before this change: 150 days of logs on two forms, and no index on either table.
    const old = new DatabaseSync(path);
    oldWatchtowerTables(old);
    assert.equal(fillWatchtowerLogs(old, { form, days: 150, perDay: 20, guards }) + fillWatchtowerLogs(old, { form: other, days: 150, perDay: 5, guards, tag: "s" }), 3750);
    assert.deepEqual(indexesOn(old), []);
    const plansBefore = lookups.map((q) => planOf(old, q)), rowsBefore = lookups.map((q, i) => rowsOf(old, q, args[i]));
    old.close();
    // As it was: each of the three reads its whole table, on every schedule request.
    assert.deepEqual(plansBefore, ["SCAN watchtower_responses", "SCAN watchtower_sends", "SCAN watchtower_sends"]);
    assert.deepEqual(rowsBefore.map((r) => r.length), [80, 120, 3000], "rows the three lookups find");

    h = await startHub({ DB_PATH: path, ...wt.env });
    assert.equal((await h.admin("/store/config/watchtower", "PUT", { data: { guardForms: [form] } })).status, 200);
    const first = await h.guard(`/public/schedule?id=LG10`, "LG10", PIN);
    assert.equal(first.status, 200);
    assert.equal(first.body.wtToday.stand.done, false, "no stand log yet today");
    const db = new DatabaseSync(path);
    try {
      db.exec("PRAGMA busy_timeout = 5000");
      // The first request that reads the history has made the three indexes on the old tables.
      assert.deepEqual(indexesOn(db), WT_INDEXES);
      assert.match(planOf(db, lookups[0]), /^SEARCH watchtower_responses USING INDEX wr_form_day \(form_id=\? AND day>\?\)$/);
      assert.match(planOf(db, lookups[1]), /^SEARCH watchtower_sends USING INDEX ws_form_at \(form_id=\? AND at>\?\)$/);
      assert.match(planOf(db, lookups[2]), /^SEARCH watchtower_sends USING COVERING INDEX ws_form_resp \(form_id=\? AND response_id>\?\)$/);
      // The admin's notes list reads every send and keeps doing it straight through the table: going through an index would be slower there.
      const notes = /all\(db2, "(SELECT response_id, meta FROM watchtower_sends WHERE [^"]+)"/.exec(fnSrc("wtGuardNotes"));
      assert.ok(notes, "wtGuardNotes reads the sends that have notes");
      assert.equal(planOf(db, notes[1]), "SCAN watchtower_sends");
      // The same rows are found as before, not one more or less.
      assert.deepEqual(lookups.map((q, i) => rowsOf(db, q, args[i])), rowsBefore);
      // A log sent now is seen by the very next schedule request (new rows land in the indexes too).
      const at = new Date().toISOString().slice(0, 19);
      db.prepare("INSERT INTO watchtower_sends (key, form_id, form_name, sent_by, at, status, response_id, summary, body) VALUES ('k-now', ?, ?, 'LG10', ?, 'sent', 'r-now', '', ?)").run(form.id, form.name, at.replace("T", " "), JSON.stringify({ answers: [], creationDateTime: `${at}Z` }));
    } finally {
      db.close();
    }
    const next = await h.guard(`/public/schedule?id=LG10`, "LG10", PIN);
    assert.equal(next.status, 200);
    assert.equal(next.body.wtToday.stand.done, true, "the stand log sent a moment ago counts");
  } finally {
    await h?.stop();
    await wt.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a new database gets the same three indexes, and making them again changes nothing", async () => {
  const wt = await noWatchtower();
  const h = await hubWithDb(wt.env);
  try {
    assert.equal((await h.admin("/store/config/watchtower", "PUT", { data: { guardForms: [{ id: "f-stand", name: "Daily Check Out" }] } })).status, 200);
    assert.equal((await h.guard("/public/schedule?id=LG10", "LG10", PIN)).status, 200);
    const made = h.sql((db) => db.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'index' AND name IN ('wr_form_day', 'ws_form_at', 'ws_form_resp') ORDER BY name").all().map((r) => ({ ...r })));
    assert.deepEqual(made, [
      { name: "wr_form_day", sql: "CREATE INDEX wr_form_day ON watchtower_responses(form_id, day)" },
      { name: "ws_form_at", sql: "CREATE INDEX ws_form_at ON watchtower_sends(form_id, at)" },
      { name: "ws_form_resp", sql: "CREATE INDEX ws_form_resp ON watchtower_sends(form_id, response_id, key)" }
    ]);
    // More requests, a streak count and an admin Log Report: still exactly these three.
    assert.equal((await h.guard("/public/streak", "LG10", PIN, { method: "POST", body: {} })).status, 200);
    assert.equal((await h.admin(`/store/watchtower/log-report?pid=${h.people[2].id}`)).status, 200);
    assert.deepEqual(h.sql(indexesOn), WT_INDEXES);
  } finally {
    await h.stop();
    await wt.stop();
  }
});

// ---------------------------------------------------------------------------------------------------------------
// 5. The Training Log when no workout list was saved yet
// ---------------------------------------------------------------------------------------------------------------
// The placeholder workouts as the page has them (TL_DEFAULTS in index.html), read out of the page itself.
function pageWorkouts() {
  const page = readFileSync(fileURLToPath(new URL("../index.html", import.meta.url)), "utf8");
  const m = /TL_DEFAULTS=(\[\[[\s\S]*?\.flatMap\([\s\S]*?\}\)\)\))/.exec(page);
  assert.ok(m, "TL_DEFAULTS is in index.html, written as a list of lists with .flatMap");
  return JSON.parse(JSON.stringify(vm.runInNewContext(`(${m[1]})`)));
}
// The server's copy, and its rule for which list counts.
function serverWorkouts() {
  const block = server.slice(server.indexOf("/*bps-tldefaults-start*/"), server.indexOf("/*bps-tldefaults-end*/"));
  assert.ok(block.length > 500, "the placeholder workouts are in server.mjs between the bps-tldefaults markers");
  const box = {};
  vm.runInNewContext(block, box);
  return box;
}

test("the server's placeholder workout list is the page's, entry for entry", () => {
  const onPage = pageWorkouts(), box = serverWorkouts();
  assert.equal(onPage.length, 45);
  assert.deepEqual(JSON.parse(JSON.stringify(box.TL_DEFAULTS)), onPage);
  assert.equal(new Set(onPage.map((x) => x.id)).size, 45, "every placeholder workout has its own id");
  // Each entry is already in the form the page shows it in (the page's tlTypes changes nothing in it), so the points agree.
  for (const x of onPage) {
    assert.ok(typeof x.id === "string" && x.id && ["land", "swim", "paddle"].includes(x.cat) && x.name === x.name.trim() && x.name && x.desc === "", JSON.stringify(x));
    assert.ok(Number.isInteger(x.points) && x.points >= 1 && x.points <= 100 && Number.isInteger(x.max) && x.max >= 1 && x.max <= 1000, JSON.stringify(x));
  }
  // The page shows the placeholder list when the saved list is missing or empty; the server follows the same rule.
  const saved = [{ id: "run1", cat: "land", name: "Run 1 mile", points: 2, max: 10 }];
  assert.equal(box.trTypesOf({ enabled: true, types: saved }), saved);
  for (const none of [null, undefined, {}, { types: null }, { types: [] }, { types: "l1" }, { types: { id: "l1" } }]) assert.equal(box.trTypesOf(none), box.TL_DEFAULTS, JSON.stringify(none));
});

test("with no workout list saved, a Submit of a placeholder workout is taken, and points, totals, history and ledger agree", async () => {
  const h = await startHub();
  try {
    const shown = pageWorkouts(), pts = Object.fromEntries(shown.map((x) => [x.id, x.points]));
    // The Training Log switched on before anybody saved the workouts.
    assert.equal((await h.admin("/store/config/training", "PUT", { data: { enabled: true, required: 40 } })).status, 200);
    const open = await h.guard("/public/training?id=LG10", "LG10", PIN);
    assert.equal(open.status, 200);
    assert.equal(open.body.types, null, "nothing saved: the page shows its placeholder list");
    // Every workout the guard sees can be submitted, and earns the points the page shows for it.
    let last;
    for (const x of shown) {
      last = await h.guard("/public/training/log", "LG10", PIN, { method: "POST", body: { id: "LG10", workout: x.id } });
      assert.equal(last.status, 200, `${x.id} ${x.name}: ${JSON.stringify(last.body)}`);
      assert.equal(last.body.added, x.points, x.id);
    }
    assert.deepEqual(last.body.earned, pts, "this week's points for each workout");
    // A workout that is on neither list is still refused.
    for (const id of ["run1", "l16", "x1", ""]) {
      const no = await h.guard("/public/training/log", "LG10", PIN, { method: "POST", body: { id: "LG10", workout: id } });
      assert.equal(no.status, 400, id);
      assert.equal(no.body.error, "That workout isn't on the list anymore. Reload the page.");
    }
    // The guard's page, the guard's history and the admin's ledger hold the same 45 logs with the same points.
    const again = await h.guard("/public/training?id=LG10", "LG10", PIN);
    assert.deepEqual(again.body.earned, pts);
    const history = (await h.guard("/public/training/history?id=LG10", "LG10", PIN)).body.entries.filter((e) => e.kind === "physical");
    assert.deepEqual(Object.fromEntries(history.map((e) => [e.workout, e.points])), pts);
    assert.equal(history.length, 45);
    const ledger = (await h.admin(`/store/training/logs?from=${h.today}&to=${h.today}`)).body.physical.filter((r) => r.guard === "LG10");
    assert.deepEqual(Object.fromEntries(ledger.map((r) => [r.workout, r.points])), pts);
    assert.equal(ledger.reduce((n, r) => n + r.points, 0), shown.reduce((n, x) => n + x.points, 0), "the week's total");
    // An admin's Log Report names the workouts as the page does.
    const report = await h.admin(`/store/watchtower/log-report?pid=${h.people.find((p) => p.lgNumber === "LG10").id}`);
    assert.equal(report.status, 200);
    const named = report.body.days.flatMap((d) => d.logs?.training ?? []).map((l) => l.t).sort();
    assert.deepEqual(named, shown.map((x) => x.name).sort());
    // An undo takes the points off again.
    const undone = await h.guard("/public/training/undo", "LG10", PIN, { method: "POST", body: { id: "LG10", logId: last.body.logId } });
    assert.equal(undone.status, 200);
    assert.equal(undone.body.earned[shown.at(-1).id], undefined);

    // A saved list that is empty counts as none, as on the page.
    assert.equal((await h.admin("/store/config/training", "PUT", { data: { enabled: true, required: 40, types: [] } })).status, 200);
    assert.equal((await h.guard("/public/training/log", "LG20", PIN, { method: "POST", body: { id: "LG20", workout: "p15" } })).body.added, pts.p15);
    // Once a list is saved, that list alone counts: its own workouts with their own points, and no placeholder.
    assert.equal((await h.admin("/store/config/training", "PUT", { data: { enabled: true, required: 40, types: [{ id: "run1", cat: "land", name: "Run 1 mile", desc: "", points: 5, max: 10 }] } })).status, 200);
    assert.equal((await h.guard("/public/training/log", "LG20", PIN, { method: "POST", body: { id: "LG20", workout: "run1" } })).body.added, 5);
    assert.equal((await h.guard("/public/training/log", "LG20", PIN, { method: "POST", body: { id: "LG20", workout: "l1" } })).status, 400);
  } finally {
    await h.stop();
  }
});

test("a placeholder workout is filed under its own name and category when it goes on to Watchtower", () => {
  const box = { readDoc: () => box.saved, beachToday: () => "2026-12-28", WTT_SK: {}, saved: null };
  vm.runInNewContext(`${server.slice(server.indexOf("/*bps-tldefaults-start*/"), server.indexOf("/*bps-tldefaults-end*/"))}\nvar WTT_CATS = { land: "Land", swim: "Swim", paddle: "Paddle" };\n${fnSrc("wttLog")}`, box);
  const row = (workout) => ({ src: "physical", id: 7, guard: "lg10", workout, points: 2, created_at: "2026-12-28 15:00:00" });
  const pick = (o) => ({ title: o.title, cat: o.cat, catName: o.catName, points: o.points });
  for (const saved of [null, { enabled: true }, { enabled: true, types: [] }]) {
    box.saved = saved;
    assert.deepEqual(pick(box.wttLog(null, row("s3"))), { title: "Ocean swim", cat: "swim", catName: "Swim", points: 2 });
    assert.deepEqual(pick(box.wttLog(null, row("p10"))), { title: "Stand-up paddle", cat: "paddle", catName: "Paddle", points: 2 });
  }
  // With a saved list nothing changes: its names count, and an id it does not have is shown as it is.
  box.saved = { enabled: true, types: [{ id: "run1", cat: "land", name: "Run 1 mile", points: 2, max: 10 }] };
  assert.deepEqual(pick(box.wttLog(null, row("run1"))), { title: "Run 1 mile", cat: "land", catName: "Land", points: 2 });
  assert.deepEqual(pick(box.wttLog(null, row("s3"))), { title: "s3", cat: "land", catName: "Land", points: 2 });
});

// ---------------------------------------------------------------------------------------------------------------
// 6. A mistyped number is answered as a mistyped number
// ---------------------------------------------------------------------------------------------------------------
const NOT_FOUND = (n) => ({ error: `We couldn't find ${n}. Check your number.`, pinRequired: true });

test("a number that matches nobody is answered as that, not as a wrong PIN, and only a tidied number is repeated back", async () => {
  const h = await countingHub();
  try {
    const before = h.slow();
    const miss = await h.guard("/public/schedule?id=LG999", "LG999", PIN);
    assert.equal(miss.status, 401);
    // No wrongPin in the answer: the page keeps the PIN the guard typed, only the number has to be corrected.
    assert.deepEqual(miss.body, NOT_FOUND("LG999"));
    assert.equal(miss.headers.get("cache-control"), "no-store");
    // The number is repeated in its tidy form ...
    for (const [typed, tidy] of [["lg0999", "LG999"], ["999", "LG999"], ["b77", "B77"], ["Lg 55", "LG55"], ["abc0042", "ABC42"]]) {
      const r = await h.guard("/public/week", typed, PIN);
      assert.equal(r.status, 401, typed);
      assert.deepEqual(r.body, NOT_FOUND(tidy), typed);
    }
    // ... and anything that is not a plain number is never repeated back at all.
    for (const typed of ["<b>x</b>", "LG99999", "LG-10", "ABCD1", "10;DROP", "{{7*7}}"]) {
      const r = await h.guard("/public/week", typed, PIN);
      assert.equal(r.status, 401, typed);
      assert.deepEqual(r.body, NOT_FOUND("that number"), typed);
    }
    const inAddress = await h.guard(`/public/schedule?id=${encodeURIComponent("<i>9</i>")}`, "", PIN);
    assert.deepEqual(inAddress.body, NOT_FOUND("that number"));
    assert.equal(h.slow(), before, "no slow PIN check runs for a number that matches nobody");

    // A guard who was made inactive, or deleted, is not on the list either.
    const idOf = (lg) => h.people.find((p) => p.lgNumber === lg).id;
    assert.equal((await h.admin(`/store/personnel/${idOf("LG30")}`, "PATCH", { data: { active: false } })).status, 200);
    assert.deepEqual((await h.guard("/public/week", "LG30", PIN)).body, NOT_FOUND("LG30"));
    assert.equal((await h.admin(`/store/personnel/${idOf("LG20")}`, "DELETE")).status, 200);
    assert.deepEqual((await h.guard("/public/week", "LG20", PIN)).body, NOT_FOUND("LG20"));

    // Everything else is answered as before.
    assert.equal((await h.guard("/public/week", "LG10", PIN)).status, 200);
    assert.deepEqual((await h.guard("/public/week", "LG10", "1111")).body, { error: "That PIN is not right.", pinRequired: true, wrongPin: true });
    assert.deepEqual((await h.guard("/public/week", "LG999", "")).body, { error: "Enter your PIN.", pinRequired: true });
    assert.deepEqual((await h.guard("/public/week", "", "")).body, { error: "Enter your number and your PIN.", pinRequired: true });
    assert.equal((await h.admin(`/store/guard-pins/${idOf("B1")}`, "DELETE")).status, 200);
    assert.deepEqual((await h.guard("/public/week", "B1", PIN)).body, { error: "You don't have a PIN yet. Ask a supervisor to give you one.", pinRequired: true, wrongPin: true });
  } finally {
    await h.stop();
  }
});

test("mistyped numbers cannot use up the sign-in tries of their address, and lock nobody's number", async () => {
  const h = await startHub();
  try {
    const wifi = "10.60.0.9";
    // 60 guards behind one address each mistype their number once (the page sends about four requests for each).
    const seen = await many(240, (i) => h.guard("/public/week", `LG${900 + Math.floor(i / 4)}`, PIN, { from: wifi }));
    assert.deepEqual(seen, { 401: 240 });
    // Guards on that address still sign in for the first time ...
    assert.equal((await h.guard("/public/week", "LG10", PIN, { from: wifi })).status, 200);
    assert.equal((await h.guard("/public/week", "LG20", PIN, { from: wifi })).status, 200);
    // ... and the numbers that match nobody are held back after 240 in a minute.
    assert.equal((await h.guard("/public/week", "LG999", PIN, { from: wifi })).status, 429);
    assert.equal((await h.guard("/public/week", "LG999", PIN)).status, 401);
  } finally {
    await h.stop();
  }
});

test("the PIN screen shows the server's sentence for a mistyped number, and its usual line otherwise", () => {
  const page = readFileSync(fileURLToPath(new URL("../index.html", import.meta.url)), "utf8");
  // The one line of the PIN screen (function o0) that picks the text under the PIN box.
  const m = /\$\{o\.wrong\|\|(\/\^[^/]+\/)\.test\(o\.message\)\?o\.message:"Enter your own PIN\."\}<\/p>/.exec(page);
  assert.ok(m, "the PIN screen shows the server's sentence when it is about the number");
  const aboutTheNumber = vm.runInNewContext(m[1]);
  // The sentences the server really sends (see the test above), and the ones that must keep the usual line.
  for (const n of ["LG999", "B77", "that number"]) assert.ok(aboutTheNumber.test(NOT_FOUND(n).error), n);
  for (const usual of ["Enter your PIN.", "Enter your number and your PIN.", "", "undefined"]) assert.ok(!aboutTheNumber.test(usual), usual);
  // The server's side of the same sentence.
  assert.ok(hubCode.includes("`We couldn't find ${/^[A-Z]{1,3}\\d{1,4}$/.test(gid) ? gid : \"that number\"}. Check your number.`"), "the gate answers with that sentence");
});

// ---------------------------------------------------------------------------------------------------------------
// 7. Small server items
// ---------------------------------------------------------------------------------------------------------------
test("a brand-new database with the read-only key set: the guards' Training tab works from the first start", async () => {
  const key = "made-up-read-key-for-this-test-0123456789";
  const h = await hubWithDb({ HUB_READ_KEY: key });
  try {
    assert.equal((await h.guard("/public/training?id=LG10", "LG10", PIN)).status, 200);
    assert.equal((await h.guard("/public/training/history?id=LG10", "LG10", PIN)).status, 200);
    const skill = await h.guard("/public/training/skill", "LG10", PIN, { method: "POST", body: { id: "LG10", kind: "dive", start: "09:00", end: "10:00" } });
    assert.equal(skill.status, 200, JSON.stringify(skill.body));
    assert.equal((await fetch(`${h.base}/ro/training`, { headers: { "x-hub-read-key": key } })).status, 200);
    const cols = h.sql((db) => db.prepare("SELECT name FROM pragma_table_info('training_skill_logs')").all().map((r) => r.name));
    for (const c of ["day", "start_min", "end_min"]) assert.ok(cols.includes(c), `training_skill_logs has the column ${c}`);
    // Nothing at the first start ran before its tables were there.
    assert.doesNotMatch(h.log.join(""), /no such table|no such column|has no column named/);
    // The one-time imports are done at this first start, before anyone can type anything in, and not at the next start.
    assert.ok(h.sql((db) => db.prepare("SELECT 1 AS done FROM app_docs WHERE collection = 'config' AND id = 'wtuniseed' AND data IS NOT NULL").get())?.done, "the one-time Uniform/Gear import is marked done");
  } finally {
    await h.stop();
  }
});

test("the step that adds the skill-log columns is only remembered as done once the columns are there", () => {
  const box = {};
  vm.runInNewContext(`var tsReady = new WeakSet();\n${fnSrc("tsCols")}`, box);
  const db = new DatabaseSync(":memory:");
  let execs = 0;
  const counted = { exec: (sql) => { execs++; return db.exec(sql); }, prepare: (sql) => db.prepare(sql) };
  const cols = () => db.prepare("SELECT name FROM pragma_table_info('training_skill_logs')").all().map((r) => r.name);
  try {
    // The table is not there yet (a brand-new database): nothing is added, nothing is remembered, nothing is thrown.
    box.tsCols(counted);
    assert.deepEqual(cols(), []);
    // Once the table exists the next call adds the three columns ...
    db.exec("CREATE TABLE training_skill_logs (id INTEGER PRIMARY KEY, guard TEXT, week TEXT, kind TEXT, options TEXT, note TEXT, instructor TEXT, created_at TEXT)");
    box.tsCols(counted);
    assert.deepEqual(cols().slice(-3), ["day", "start_min", "end_min"]);
    // ... and from then on it does no more work.
    const before = execs;
    box.tsCols(counted);
    box.tsCols(counted);
    assert.equal(execs, before);
  } finally {
    db.close();
  }
});

test("the list of wrong Siri keys per address cannot grow without end", () => {
  const block = server.slice(server.indexOf("/*bps-aikeyfails-start*/"), server.indexOf("/*bps-aikeyfails-end*/"));
  assert.ok(block.length > 300, "the list is in server.mjs between the bps-aikeyfails markers");
  const box = {};
  vm.runInNewContext(block, box);
  const t = 1_800_000_000_000, quarter = 15 * 60_000;
  for (let i = 0; i < 10; i++) box.aiKeyFailed("10.0.0.1", t + i);
  assert.equal(box.aiKeyFails.get("10.0.0.1").n, 10);
  // 20,000 more addresses inside the same 15 minutes: the list stays at its cap and the newest are still counted.
  for (let i = 0; i < 20000; i++) box.aiKeyFailed(`10.1.${i >> 8}.${i & 255}`, t + 1000);
  assert.ok(box.aiKeyFails.size <= box.AI_KEY_FAILS_MAX, `kept ${box.aiKeyFails.size}`);
  assert.equal(box.aiKeyFails.get("10.1.78.31").n, 1);
  box.aiKeyFailed("10.1.78.31", t + 2000);
  assert.equal(box.aiKeyFails.get("10.1.78.31").n, 2, "an address on the list keeps its count");
  // After its 15 minutes an address starts again at one ...
  box.aiKeyFailed("10.1.78.31", t + 2000 + quarter + 1);
  assert.equal(box.aiKeyFails.get("10.1.78.31").n, 1);
  // ... and the next new address finds the list full and clears out every address whose time is over.
  box.aiKeyFailed("10.9.9.9", t + 1000 + quarter);
  assert.deepEqual([...box.aiKeyFails.keys()], ["10.1.78.31", "10.9.9.9"]);
});

test("ten wrong Siri keys from one address are still answered with a 15-minute wait, other addresses are not held back", async () => {
  const h = await startHub();
  try {
    const ask = (from) => h.anyone("/public/ask", { method: "POST", body: { text: "hello" }, from, headers: { authorization: `Bearer askhub_${"a".repeat(30)}` } });
    const seen = await many(12, () => ask("10.70.0.1"));
    assert.deepEqual(seen, { 401: 10, 429: 2 });
    assert.equal((await ask("10.70.0.1")).body.error, "Too many wrong keys. Wait 15 minutes.");
    assert.equal((await ask("10.70.0.2")).status, 401);
  } finally {
    await h.stop();
  }
});

test("HEAD for the page and for the health check answers like GET, without a body", async () => {
  const h = await startHub();
  try {
    for (const path of ["/", "/index.html"]) {
      const get = await fetch(h.base + path), head = await fetch(h.base + path, { method: "HEAD" });
      assert.equal(get.status, 200);
      assert.equal(head.status, 200, `HEAD ${path}`);
      for (const k of ["content-type", "cache-control", "etag", "content-security-policy", "x-content-type-options"]) assert.equal(head.headers.get(k), get.headers.get(k), `${path} ${k}`);
      assert.equal(head.headers.get("content-type"), "text/html; charset=utf-8");
      assert.equal(await head.text(), "");
      assert.ok((await get.text()).length > 1e6, "GET still sends the page");
      // A page that has not changed is answered 304 to both.
      const same = { "if-none-match": get.headers.get("etag") };
      assert.equal((await fetch(h.base + path, { method: "HEAD", headers: same })).status, 304);
      assert.equal((await fetch(h.base + path, { headers: same })).status, 304);
    }
    const ok = await fetch(`${h.base}/healthz`), okHead = await fetch(`${h.base}/healthz`, { method: "HEAD" });
    assert.equal(ok.status, 200);
    assert.equal(okHead.status, 200);
    assert.equal(okHead.headers.get("content-type"), ok.headers.get("content-type"));
    assert.equal(await okHead.text(), "");
    assert.deepEqual(await ok.json(), { ok: true });
    // Only GET and HEAD read the page.
    assert.equal((await fetch(`${h.base}/`, { method: "POST" })).status, 404);
  } finally {
    await h.stop();
  }
});
