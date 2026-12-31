// Somebody guesses the PIN of a number while its guard signs in on a new phone: the guard keeps the place in the line and is
// never left without an answer, and the phone on which the own PIN was chosen is known at once. An Archive download
// has no pay in it, the change log included.
// Run with: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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

