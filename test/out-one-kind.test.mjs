// Sick became Out (Joey 2026-12-31): one kind of absence, all of it counted the same for hours.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import vm from "node:vm";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startHub, addDays } from "./helpers.mjs";
import { startAgain } from "./watchtower-kit.mjs";

let hub;
before(async () => { hub = await startHub(); });
after(async () => { await hub?.stop(); });
const ok = (r, what) => assert.equal(r.status, 200, `${what}: ${JSON.stringify(r.body)}`);
const week = async (ws) => (await hub.admin(`/store/weeks/${ws}`)).body.data;
const entry = (id, personnelId, date, more) => ({ [id]: { id, personnelId, date, who: "x", by: "BEACH1", at: `${date}T12:00:00.000Z`, ...more } });

test("a page from before the change still saves the old kind: the hub keeps it as Out", async () => {
  const ws = addDays(hub.week, -7), d = addDays(ws, 3);
  const old = { ...entry("a", 1010, d, { kind: "sick" }), ...entry("b", 1020, d, { kind: "sick", whole: false, hours: 3, from: "14:00", to: "17:00" }) };
  const moves = { m1: { id: "m1", k: "off", at: "1", text: "LG10 off Stand 1 (Sick)", dc: { a: { b: null, a: old.a } } } };
  ok(await hub.admin(`/store/weeks/${ws}`, "PUT", { data: { status: "published", entries: {}, dayStatus: {}, slotCounts: {}, dailyChanges: old, dayMoves: { [d]: { moves } } } }), "week");
  let w = await week(ws);
  assert.deepEqual([w.dailyChanges.a.kind, w.dailyChanges.a.whole, w.dailyChanges.a.reason], ["out", true, null]);
  assert.deepEqual([w.dailyChanges.b.kind, w.dailyChanges.b.whole, w.dailyChanges.b.hours, w.dailyChanges.b.from], ["out", false, 3, "14:00"]);
  assert.equal(w.dayMoves[d].moves.m1.text, "LG10 off Stand 1 (Out)");
  assert.equal(w.dayMoves[d].moves.m1.dc.a.a.kind, "out");
  ok(await hub.admin(`/store/weeks/${ws}`, "PATCH", { data: { dailyChanges: entry("c", 1030, d, { kind: "sick" }) } }), "patch");
  w = await week(ws);
  assert.equal(w.dailyChanges.c.kind, "out");
  assert.doesNotMatch(JSON.stringify(w), /sick/i);
});

test("the one-time step renames what was stored before, and sends no alert about it", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hub-out-")), dbPath = join(dir, "hub.db");
  let h1 = null, h2 = null;
  try {
    h1 = await startHub({ DB_PATH: dbPath });
    const ws = addDays(h1.week, -14), d = addDays(ws, 2), cookie = h1.cookie;
    ok(await h1.admin(`/store/weeks/${ws}`, "PUT", { data: { status: "published", entries: {}, dayStatus: {}, slotCounts: {}, dailyChanges: { ...entry("s", 1010, d, { kind: "out", whole: true, reason: null }), ...entry("o", 1020, d, { kind: "out", reason: "Other", details: "court" }) } } }), "week");
    await h1.stop();
    const db = new DatabaseSync(dbPath);
    db.prepare("UPDATE app_docs SET data = replace(data, ?, ?) WHERE collection = 'weeks' AND id = ?").run('"kind":"out","whole":true', '"kind":"sick","whole":true', ws);
    db.exec("DELETE FROM app_docs WHERE collection = 'config' AND id = 'sickout'");
    db.prepare("INSERT OR REPLACE INTO push_state (k, v) VALUES (?, ?)").run(`sv|dc|${ws}`, JSON.stringify({ sig: JSON.stringify([{ id: "s", d, t: "LG10 sick (Stand 1)" }, { id: "p", d, t: "LG20 sick" }]) }));
    assert.match(db.prepare("SELECT data FROM app_docs WHERE collection = 'weeks' AND id = ?").get(ws).data, /"sick"/);
    db.close();
    h2 = await startAgain(dbPath);
    const w = (await (await fetch(`${h2.base}/store/weeks/${ws}`, { headers: { cookie, "x-requested-with": "bps" } })).json()).data;
    assert.equal(w.dailyChanges.s.kind, "out");
    assert.deepEqual([w.dailyChanges.o.reason, w.dailyChanges.o.whole], ["Other", undefined], "an older Other keeps its hours");
    const db2 = new DatabaseSync(dbPath, { readOnly: true }), v = db2.prepare("SELECT v FROM push_state WHERE k = ?").get(`sv|dc|${ws}`)?.v ?? "";
    db2.close();
    assert.doesNotMatch(v, /sick/, "the alert's memory uses the new word");
  } finally {
    await h1?.stop(); await h2?.stop(); rmSync(dir, { recursive: true, force: true });
  }
});

test("Out hours: whole, part, late, early, no-show; the page and the hub have the same rule", () => {
  const sh = { start: "09:00", end: "17:00", hoursPerShift: 8 }, want = [
    [{ whole: true }, 8], [{ whole: false, hours: 3 }, 3], [{ whole: false, hours: 12 }, 8], [{ reason: "Late In", time: "9:30 AM" }, 0.5], [{ reason: "Early Out", time: "15:00" }, 2],
    [{ reason: "Late In", time: null }, 0], [{ reason: "No call / no show" }, 8], [{ reason: "Time off" }, 8], [{ reason: "Other" }, 0]
  ];
  const cut = (f, a, b) => { const t = readFileSync(new URL(`../${f}`, import.meta.url), "utf8"), i = t.indexOf(a), j = t.indexOf(b, i); assert.ok(i >= 0 && j > i, a); return t.slice(i, j); };
  const min = (e) => { const [h, m] = e.split(":").map(Number); return h * 60 + (m || 0); };
  const page = { Ys: min, dcOldReasons: { "No call / no show": "No call / No show" } }, hub2 = { arMin: min };
  vm.runInNewContext(`var ${cut("index.html", "dcTo24=t=>", ",dcTo12")};${cut("index.html", "function tcMin(", "\nfunction tcDur")};${cut("index.html", "function dcOutWhy(", "function dcOutHrs(")}`, page);
  vm.runInNewContext(cut("server.mjs", "var AR_OUT_OLD", "// A page that was open") + cut("server.mjs", "function arTcMin(", "function arWalk("), hub2);
  for (const [c, h] of want) assert.deepEqual([page.dcOutH({ kind: "out", ...c }, sh), hub2.dcOutH({ kind: "out", ...c }, sh)], [h, h], JSON.stringify(c));
});
