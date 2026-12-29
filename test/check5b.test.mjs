// Somebody guesses the PIN of a number while its guard signs in on a new phone: the guard keeps the place in the line and is
// never left without an answer, and the phone on which the own PIN was chosen is known at once. A download without pay rates
// has none in the change log either.
// Run with: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inflateRawSync } from "node:zlib";
import { DatabaseSync } from "node:sqlite";
import { startHub, addDays, beachToday, PIN, ADMIN } from "./helpers.mjs";

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const timed = async (p) => { const t = Date.now(), r = await p; return { ...r, ms: Date.now() - t }; };
const cookieOf = (r) => String(r.headers.get("set-cookie") ?? "").split(";")[0];
const WEEK = "/public/week";

test("a new phone behind a long line is told in time to ask again, keeps its place and gets in", async () => {
  const h = await startHub({ PIN_WAIT_MS: "900", PIN_HOLD_MS: "1000" });
  try {
    for (let i = 0; i < 10; i++) await h.guard(WEEK, "LG10", String(1000 + i));
    // Six other addresses are in line first: more than 5 seconds of waiting.
    const others = Array.from({ length: 6 }, (_, i) => h.guard(WEEK, "LG10", String(2000 + i)));
    await wait(600); // time to get in line, also on a busy computer
    const from = h.addr(), t0 = Date.now(), seen = [];
    let last;
    for (let n = 0; n < 12; n++) {
      last = await timed(h.guard(WEEK, "LG10", PIN, { from }));
      seen.push(last.status);
      if (last.status !== 429) break;
      assert.equal(last.body.turn, true); assert.equal(last.body.error, "Wait a few seconds and try again."); assert.equal(last.body.wrongPin, undefined);
      assert.ok(last.ms < 1900, `asked to try again after ${last.ms} ms`);
      // New guesses keep coming from addresses nobody has seen: they stand behind this phone.
      others.push(h.guard(WEEK, "LG10", String(3000 + n)));
      await wait(300);
    }
    assert.equal(last.status, 200, `got in: ${seen}`);
    assert.ok(seen.length > 2, `the line was long enough for this test: ${seen}`);
    assert.ok(Date.now() - t0 < 9000, `in after ${Date.now() - t0} ms: ${seen}`);
    assert.match(cookieOf(last), /^bps_known=/);
    // The turn came while the page was about to ask again: the next request gets in at once, only from that address.
    await Promise.all(others);
  } finally { await h.stop(); }
});

test("a right PIN whose turn came between two requests of the page is let in with the next one", async () => {
  const h = await startHub({ PIN_WAIT_MS: "900", PIN_HOLD_MS: "300" });
  try {
    for (let i = 0; i < 10; i++) await h.guard(WEEK, "LG10", String(1000 + i));
    const guess = h.guard(WEEK, "LG10", "2000"); await wait(100);
    const from = h.addr(), first = await timed(h.guard(WEEK, "LG10", PIN, { from }));
    assert.equal(first.status, 429); assert.ok(first.ms < 800);
    await wait(700); // its turn comes now, nobody is waiting for it
    const more = h.guard(WEEK, "LG10", "2001"); await wait(60); // the next guess holds the turn
    const again = await timed(h.guard(WEEK, "LG10", PIN, { from }));
    assert.equal(again.status, 200); assert.ok(again.ms < 280, `waited ${again.ms} ms`);
    const stranger = await h.guard(WEEK, "LG10", PIN);
    assert.equal(stranger.status, 429, "another address learns nothing before its own turn");
    await Promise.all([guess, more]);
  } finally { await h.stop(); }
});

test("the phone on which a guard chose the own PIN is known at once", async () => {
  const h = await startHub({ PIN_WAIT_MS: "1500" });
  try {
    const id = h.people.find((p) => p.lgNumber === "LG20").id;
    assert.equal((await h.admin(`/store/guard-pins/${id}/assign`, "POST", { pin: "1234" })).status, 200);
    const phone = cookieOf(await h.guard(WEEK, "LG20", "1234"));
    for (let i = 0; i < 10; i++) await h.guard(WEEK, "LG20", String(1500 + i));
    const set = await h.guard("/public/pin/setup", "LG20", "1234", { method: "POST", headers: { cookie: phone }, body: { id: "LG20", temp: "1234", pin: "7391" } });
    assert.equal(set.status, 200, JSON.stringify(set.body));
    assert.match(set.headers.get("set-cookie") ?? "", /^bps_known=[\w.-]+; Path=\/; HttpOnly; SameSite=Strict; Max-Age=34560000$/);
    const guess = h.guard(WEEK, "LG20", "2000"); await wait(100);
    const mine = await timed(h.guard(WEEK, "LG20", "7391", { headers: { cookie: cookieOf(set) } }));
    assert.equal(mine.status, 200); assert.ok(mine.ms < 900, `waited ${mine.ms} ms`);
    // A setup that is refused makes nobody known.
    const no = await h.guard("/public/pin/setup", "LG20", "7391", { method: "POST", headers: { cookie: cookieOf(set) }, body: { id: "LG20", temp: "7391", pin: "8264" } });
    assert.equal(no.status, 409); assert.equal(no.headers.get("set-cookie"), null);
    await guess;
  } finally { await h.stop(); }
});

// The files of a .zip: name -> text.
function unzip(b) {
  const out = {};
  let i = b.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6])), p = b.readUInt32LE(i + 16);
  for (let n = b.readUInt16LE(i + 10); n--;) {
    const len = b.readUInt16LE(p + 28), at = b.readUInt32LE(p + 42), from = at + 30 + b.readUInt16LE(at + 26) + b.readUInt16LE(at + 28), data = b.subarray(from, from + b.readUInt32LE(p + 20));
    out[b.toString("utf8", p + 46, p + 46 + len)] = (b.readUInt16LE(p + 10) ? inflateRawSync(data) : data).toString("utf8");
    p += 46 + len + b.readUInt16LE(p + 30) + b.readUInt16LE(p + 32);
  }
  return out;
}

test("a download without pay rates has no pay in the change log either: week, month, everything, and a saved month", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hub-pay-")), dbPath = join(dir, "hub.db"), h = await startHub({ DB_PATH: dbPath });
  try {
    const today = beachToday(), month = today.slice(0, 7), before = addDays(`${month}-01`, -1);
    const entries = [["Rate updated", "LG10 $21.35 \u2192 $1,023.45 from 2026-12-28"], ["Rate replaced", "LG20 $21.35 \u2192 none"], ["Updated fleet", "ATV-3: note: repair was $75"]];
    const events = Object.fromEntries(entries.map(([action, detail], i) => [5001 + i, { id: 5001 + i, at: `${before}T15:00:00.000Z`, admin: ADMIN.identifier, action, detail }]));
    for (const [id, e] of Object.entries(events)) assert.equal((await h.admin(`/store/audit/${today}`, "PATCH", { data: { events: { [id]: e } } })).status, 200);
    const zip = async (range, key, pay) => { const r = await fetch(`${h.base}/store/archive/zip?range=${range}&key=${key}${pay ? "&pay=1" : ""}`, { headers: { cookie: h.cookie, "x-requested-with": "bps" } }); assert.equal(r.status, 200); return unzip(Buffer.from(await r.arrayBuffer())); };
    const look = async (range, key) => {
      const without = Object.entries(await zip(range, key, false)), all = without.map(([, t]) => t).join("\n");
      for (const [name, t] of without) for (const sum of ["21.35", "023.45"]) assert.equal(t.includes(sum), false, `${range} ${key}: ${name} has a rate`);
      assert.ok(all.includes("LG10 (pay left out) \u2192 (pay left out) from 2026-12-28"), "the entry itself is still there");
      assert.ok(all.includes("LG20 (pay left out) \u2192 none"));
      assert.ok(all.includes("repair was $75"), "any other entry stays as it is");
      assert.ok(Object.values(await zip(range, key, true)).join("\n").includes("LG10 $21.35 \u2192 $1,023.45 from 2026-12-28"), "with pay rates it says them");
    };
    await look("week", today); await look("month", month); await look("all", "");
    // The month before, saved as it was then.
    const db = new DatabaseSync(dbPath);
    db.prepare("INSERT INTO app_docs (collection, id, data, seq, updated_at) VALUES ('audit', ?, ?, 1, datetime('now'))").run(before, JSON.stringify({ events })); db.close();
    assert.equal((await h.admin(`/store/archive/save?month=${before.slice(0, 7)}`, "POST")).status, 200);
    await look("month", before.slice(0, 7));
    // On the hub itself nothing changes: the admins read the entry as it was written.
    assert.ok(JSON.stringify((await h.admin(`/store/audit/${today}`)).body).includes("$1,023.45"));
  } finally { await h.stop(); rmSync(dir, { recursive: true, force: true }); }
});
