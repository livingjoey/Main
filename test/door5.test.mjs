// The door: somebody who goes through PINs for one number is slowed down and the admins are told, nobody is ever locked out;
// Sign out on the admin side ends that sign-in on the hub.
// Run with: npm test
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHmac, createECDH, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { DatabaseSync } from "node:sqlite";
import vm from "node:vm";
import net from "node:net";
import { startHub, PIN, ADMIN } from "./helpers.mjs";
import { startAgain } from "./watchtower-kit.mjs";

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (what, f, ms = 8e3) => { for (const end = Date.now() + ms; Date.now() < end; await wait(50)) { const x = await f(); if (x) return x; } assert.fail(`not in time: ${what}`); };
const timed = async (p) => { const t = Date.now(), r = await p; return { ...r, ms: Date.now() - t }; };
const cookieOf = (r) => String(r.headers.get("set-cookie") ?? "").split(";")[0];
const WEEK = "/public/week";
// n different wrong PINs for one number, each from its own address unless one is named.
const guess = async (h, lg, n, first = 1000, from) => { const out = []; for (let i = 0; i < n; i++) out.push(await timed(h.guard(WEEK, lg, String(first + i), { from }))); return out; };
const pinsOf = async (h) => (await h.admin("/store/changes?since=999999")).body.pins;
const idOf = (h, lg) => h.people.find((p) => p.lgNumber === lg).id;
const QUICK = { PIN_WAIT_MS: "500" };

let hub;
before(async () => { hub = await startHub(); });
after(async () => { await hub?.stop(); });

test("a right PIN leaves a mark on the phone that names nobody, and only once", async () => {
  const first = await hub.guard(WEEK, "LG30", PIN);
  assert.equal(first.status, 200);
  const line = first.headers.get("set-cookie") ?? "";
  assert.match(line, /^bps_known=[\w-]{22}; Path=\/; HttpOnly; SameSite=Strict; Max-Age=34560000$/);
  for (const word of ["LG30", "1030", PIN]) assert.equal(line.replace("34560000", "").includes(word), false, `the mark does not say ${word}`);
  const again = await hub.guard(WEEK, "LG30", PIN, { headers: { cookie: cookieOf(first) } });
  assert.equal(again.status, 200);
  assert.equal(again.headers.get("set-cookie"), null, "a phone that has the mark gets no new one");
  // A second guard on the same phone: both are known from then on. A wrong PIN never leaves a mark.
  const second = await hub.guard(WEEK, "B1", PIN, { headers: { cookie: cookieOf(first) } });
  assert.match(cookieOf(second), /^bps_known=[\w-]{22}\.[\w-]{22}$/);
  assert.ok(cookieOf(second).endsWith(cookieOf(first).slice(10)));
  assert.equal((await hub.guard(WEEK, "LG30", "1111")).headers.get("set-cookie"), null);
  // A cookie that makes no sense changes nothing.
  assert.equal((await hub.guard(WEEK, "LG30", PIN, { headers: { cookie: "bps_known=%; x=%E0%A4%A" } })).status, 200);
});

test("the same wrong PIN again and again is one wrong PIN and gets its answer at once", async () => {
  for (let i = 0; i < 25; i++) {
    const r = await timed(hub.guard(WEEK, "LG20", "1111"));
    assert.equal(r.status, 401);
    assert.equal(r.body.wrongPin, true);
    assert.ok(r.ms < 1500, `answered in ${r.ms} ms`);
  }
  for (const r of await guess(hub, "LG20", 8, 1200)) assert.ok(r.status === 401 && r.ms < 1500);
  // Not 4 digits: no PIN at all, so no guess either.
  for (const pin of ["12", "123456", "abcd", "12345"]) assert.equal((await hub.guard(WEEK, "LG20", pin)).status, 401);
  assert.equal(await pinsOf(hub), undefined, "nine different wrong PINs: nobody is told yet");
});

test("after 10 different wrong PINs unknown phones wait a few seconds, and nobody else does", async () => {
  const phone = cookieOf(await hub.guard(WEEK, "LG10", PIN));
  for (const r of await guess(hub, "LG10", 10)) { assert.equal(r.status, 401); assert.ok(r.ms < 1500, `one of the first ten waited ${r.ms} ms`); }
  assert.deepEqual((await pinsOf(hub)).map((x) => x.lg), ["LG10"]);
  // The eleventh waits 3 seconds. Meanwhile the guard's own phone, and every other number, notice nothing.
  const eleventh = timed(hub.guard(WEEK, "LG10", "1010"));
  await wait(150);
  const own = await timed(hub.guard(WEEK, "LG10", PIN, { headers: { cookie: phone } }));
  assert.equal(own.status, 200); assert.ok(own.ms < 1200, `the guard's own phone waited ${own.ms} ms`);
  const typo = await timed(hub.guard(WEEK, "LG10", "4872", { headers: { cookie: phone } }));
  assert.equal(typo.status, 401); assert.ok(typo.ms < 1200, `a typing mistake on the own phone waited ${typo.ms} ms`);
  for (const [pin, status] of [[PIN, 200], ["1299", 401]]) { const o = await timed(hub.guard(WEEK, "B2", pin)); assert.equal(o.status, status); assert.ok(o.ms < 1200, `another number waited ${o.ms} ms`); }
  // LG10 on a new phone, all requests of the page at once: they work after the guess before them had its 3 seconds.
  const from = hub.addr(), page = await Promise.all(Array.from({ length: 10 }, () => timed(hub.guard(WEEK, "LG10", PIN, { from }))));
  assert.deepEqual([...new Set(page.map((r) => r.status))], [200]);
  assert.ok(Math.max(...page.map((r) => r.ms)) < 4500, `the new phone waited ${Math.max(...page.map((r) => r.ms))} ms`);
  const slow = await eleventh;
  assert.equal(slow.status, 401); assert.equal(slow.body.wrongPin, true);
  assert.ok(slow.ms >= 2900 && slow.ms < 5000, `the eleventh wrong PIN waited ${slow.ms} ms`);
  // From now on that phone is known, and the guesser's old wrong PINs still get their "no" at once.
  const now = await timed(hub.guard(WEEK, "LG10", PIN, { from, headers: { cookie: cookieOf(page[0]) } }));
  assert.equal(now.status, 200); assert.ok(now.ms < 1200);
  const old = await timed(hub.guard(WEEK, "LG10", "1003"));
  assert.equal(old.status, 401); assert.ok(old.ms < 1200);
});

test("the line for a number stays short: one try for each address, ten for the number, and a remembered PIN gives nothing away", async () => {
  const h = await startHub(QUICK);
  try {
    // LG10 is signed in right now, so the hub remembers the right PIN.
    const phone = cookieOf(await h.guard(WEEK, "LG10", PIN));
    await guess(h, "LG10", 10);
    const one = h.addr(), t0 = Date.now();
    const tries = Array.from({ length: 30 }, (_, i) => timed(h.guard(WEEK, "LG10", String(2000 + i))));
    await wait(120);
    const right = await timed(h.guard(WEEK, "LG10", PIN));
    assert.equal(right.status, 429, "the line is full: the right PIN from an unknown phone is not told either");
    assert.equal(right.body.error, "Wait a few seconds and try again.");
    assert.equal(right.body.wrongPin, undefined);
    assert.equal((await h.guard(WEEK, "LG10", PIN, { headers: { cookie: phone } })).status, 200, "the known phone passes the full line");
    assert.equal((await h.guard(WEEK, "LG20", PIN)).status, 200, "and so does every other number");
    const all = await Promise.all(tries), count = (s) => all.filter((r) => r.status === s).length;
    assert.deepEqual([count(401), count(429)], [11, 19], "one has its turn, ten wait, the rest is sent away");
    assert.ok(Date.now() - t0 >= 11 * 480, "they had their turns one after the other");
    // One address: a second PIN while its first one waits is sent away, the same PIN once more is the same try.
    const busy = h.guard(WEEK, "LG10", "3000"); await wait(60);
    const a = h.guard(WEEK, "LG10", "3001", { from: one }); await wait(60);
    const same = h.guard(WEEK, "LG10", "3001", { from: one }), other = await h.guard(WEEK, "LG10", "3002", { from: one });
    assert.equal(other.status, 429);
    assert.deepEqual([(await busy).status, (await a).status, (await same).status], [401, 401, 401]);
  } finally { await h.stop(); }
});

test("the guard on a new phone goes before the addresses that keep guessing", async () => {
  const h = await startHub(QUICK);
  try {
    await guess(h, "LG10", 10);
    // Twelve addresses that each had wrong tries before, and all are back in line.
    const from = Array.from({ length: 11 }, () => h.addr());
    await Promise.all(from.map((f, i) => h.guard(WEEK, "LG10", String(2100 + i), { from: f })));
    const back = from.map((f, i) => h.guard(WEEK, "LG10", String(2200 + i), { from: f }));
    await wait(100);
    const guard = await timed(h.guard(WEEK, "LG10", PIN));
    assert.equal(guard.status, 200);
    assert.ok(guard.ms < 1100, `the guard waited ${guard.ms} ms behind the guesses`);
    const seen = (await Promise.all(back)).map((r) => r.status);
    assert.equal(seen.filter((s) => s === 429).length, 1, "one of the guesses made room");
  } finally { await h.stop(); }
});

test("behind Cloudflare wrong tries count for the visitor who made them, not for everybody who comes the same way", async () => {
  const h = await startHub(QUICK);
  try {
    // What the live hub gets: whatever the visitor wrote, the visitor's address, one of Cloudflare's addresses.
    const via = (who, made = "") => `${made}${who}, 172.71.0.5`, one = "203.0.113.10", other = "203.0.113.11";
    const wrong = await Promise.all(Array.from({ length: 100 }, () => h.guard(WEEK, "LG20", "12345", { from: via(one) })));
    assert.deepEqual([...new Set(wrong.map((r) => r.status))], [401]);
    assert.equal((await h.guard(WEEK, "LG20", PIN, { from: via(one) })).status, 429, "this visitor used up the tries of the minute");
    assert.equal((await h.guard(WEEK, "LG20", PIN, { from: via(one, "198.51.100.1, ") })).status, 429, "and a made-up address in front does not help");
    assert.equal((await h.guard(WEEK, "LG20", PIN, { from: via(other) })).status, 200, "the next visitor notices nothing");
    // Admins: five wrong passwords make that visitor wait, and nobody else.
    const signIn = (password, from) => h.anyone("/auth/login", { method: "POST", body: { identifier: ADMIN.identifier, password }, from });
    for (let i = 0; i < 5; i++) assert.equal((await signIn("no", via(one))).status, 401);
    assert.equal((await signIn(ADMIN.password, via(one))).status, 429);
    assert.equal((await signIn(ADMIN.password, via(other))).status, 200);
    // LG10 is guessed from two windows of one visitor: one try has its turn and one is in line. The guard on a new phone still gets in line.
    await guess(h, "LG10", 10, 1000, via("203.0.113.20"));
    const windows = [h.guard(WEEK, "LG10", "1010", { from: via("203.0.113.20") })]; await wait(60);
    windows.push(h.guard(WEEK, "LG10", "1011", { from: via("203.0.113.20") })); await wait(60);
    assert.equal((await h.guard(WEEK, "LG10", PIN, { from: via("203.0.113.21") })).status, 200);
    assert.deepEqual((await Promise.all(windows)).map((r) => r.status), [401, 401]);
  } finally { await h.stop(); }
});

test("which address is the visitor's", () => {
  const src = readFileSync(new URL("../server.mjs", import.meta.url), "utf8"), box = { roNet: net };
  vm.runInNewContext(src.slice(src.indexOf("/*bps-visitorip-start*/"), src.indexOf("/*bps-visitorip-end*/")), box);
  const ip = (list, socket = "::ffff:127.0.0.1") => box.visitorIp({ headers: list === undefined ? {} : { "x-forwarded-for": list }, socket: { remoteAddress: socket } });
  assert.equal(ip(), "127.0.0.1", "nothing in front of the hub");
  assert.equal(ip("10.9.0.1"), "10.9.0.1");
  assert.equal(ip("203.0.113.7, 172.71.0.5"), "203.0.113.7");
  assert.equal(ip("192.0.2.1,198.51.100.1, 203.0.113.7:4431,172.71.0.5"), "203.0.113.7", "what the visitor wrote stands further left");
  assert.equal(ip("203.0.113.7, 198.51.100.7"), "198.51.100.7", "not Cloudflare: the last entry counts");
  assert.equal(ip("172.68.1.2, 172.71.0.5"), "172.68.1.2", "a visitor who has one of Cloudflare's addresses themselves");
  assert.equal(ip("172.71.0.5"), "172.71.0.5", "Cloudflare and nobody in front of it");
  for (const front of ["173.245.48.1", "104.27.255.255", "131.0.75.9", "2400:cb00:12::9", "2a06:98c7::1"]) assert.equal(ip(`203.0.113.7, ${front}`), "203.0.113.7", front);
  for (const near of ["172.72.0.1", "172.63.255.255", "104.28.0.1", "2a06:98c8::1"]) assert.notEqual(ip(`203.0.113.7, ${near}`), "203.0.113.7", near);
  assert.equal(ip("2001:db8:1:2:aaaa::5, 172.71.0.5"), "2001:db8:1:2::", "IPv6: the visitor's whole block");
  assert.equal(ip("2001:0DB8:1:2::9, 2606:4700::1"), "2001:db8:1:2::");
  assert.equal(ip(`${"x".repeat(200)}, 172.71.0.5`).length, 64);
});

test("a roll call on one Wi-Fi is never slowed, also when half of the phones still have an old PIN", async () => {
  const h = await startHub();
  try {
    const wifi = h.addr(), lgs = Array.from({ length: 80 }, (_, i) => `LG${201 + i}`);
    for (const [i, lg] of lgs.entries()) {
      assert.equal((await h.admin(`/store/personnel/${7001 + i}`, "PUT", { data: { id: 7001 + i, lgNumber: lg, name: `Test Guard ${lg}`, active: true, labelColor: "white", certs: ["BASIC"], daysOff: [] } })).status, 200);
      assert.equal((await h.admin(`/store/guard-pins/${7001 + i}/assign`, "POST", { pin: PIN, official: true })).status, 200);
    }
    const seen = {}, t0 = Date.now();
    for (let i = 0; i < 80; i += 8) await Promise.all(lgs.slice(i, i + 8).flatMap((lg, k) => Array.from({ length: 9 }, async () => {
      const old = k % 2 === 1, r = await h.guard(WEEK, lg, old ? "5938" : PIN, { from: wifi });
      const key = `${old ? "old" : "right"} ${r.status}`; seen[key] = (seen[key] ?? 0) + 1;
    })));
    assert.deepEqual(seen, { "right 200": 360, "old 401": 360 });
    assert.ok(Date.now() - t0 < 40e3, `took ${Date.now() - t0} ms`);
    assert.equal(await pinsOf(h), undefined);
  } finally { await h.stop(); }
});

// ---------- The admins are told ----------
async function pushBox() {
  const got = [];
  const srv = createServer((req, res) => { req.resume(); req.on("end", () => { got.push(req.url.slice(1)); res.writeHead(201); res.end(); }); });
  await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
  const sub = (name) => { const e = createECDH("prime256v1"); e.generateKeys(); return { endpoint: `http://127.0.0.1:${srv.address().port}/${name}`, keys: { p256dh: e.getPublicKey().toString("base64url"), auth: randomBytes(16).toString("base64url") } }; };
  return { got, sub, stop: () => new Promise((ok) => { srv.close(ok); srv.closeAllConnections(); }) };
}
const rules = (h, quietFrom, quietTo) => h.admin("/store/config/push", "PUT", { data: { enabled: true, waitMin: 0, quietFrom, quietTo, types: {}, svg: { B2: { tor: true } } } });

test("the admins get one alert for a number, not ten, and the line on their pages goes away with a new PIN", async () => {
  const box = await pushBox(), h = await startHub({ ...QUICK, PUSH_TEST_HOSTS: "127.0.0.1", PUSH_TICK_MS: "200" });
  try {
    await h.admin("/store/personnel/1003", "PUT", { data: { id: 1003, lgNumber: "B3", name: "Test Supervisor Three", active: true, labelColor: "white", certs: ["BASIC"], daysOff: [] } });
    await h.admin("/store/guard-pins/1003/assign", "POST", { pin: PIN, official: true });
    assert.equal((await rules(h, "00:00", "00:00")).status, 200);
    // The admin's browser, the admin's own phone (BEACH1 is B1), a supervisor who takes supervisor alerts, one who does not, a guard.
    assert.equal((await h.admin("/store/push/me", "POST", { sub: box.sub("browser"), device: "Computer" })).status, 200);
    for (const [lg, name] of [["B1", "admin-phone"], ["B2", "supervisor"], ["B3", "no-supervisor-alerts"], ["LG10", "guard"]]) assert.equal((await h.guard("/public/push/subscribe", lg, PIN, { method: "POST", body: { sub: box.sub(name), device: "Android", prefs: {} } })).status, 200);
    await guess(h, "LG10", 9);
    await wait(500);
    assert.deepEqual(box.got, [], "nine wrong PINs: nobody is told");
    const from = Array.from({ length: 6 }, () => h.addr());
    for (let k = 0; k < 2; k++) await Promise.all(from.map((f, i) => h.guard(WEEK, "LG10", String(3000 + 10 * k + i), { from: f })));
    await until("the alert", () => box.got.length >= 3);
    await wait(700);
    assert.deepEqual([...box.got].sort(), ["admin-phone", "browser", "supervisor"]);
    const rows = (await h.admin("/store/push/log")).body.rows.filter((r) => r.type === "pins");
    assert.equal(rows.length, 1);
    assert.equal(rows[0].title, "Wrong PINs for LG10");
    assert.equal(rows[0].body, "Someone typed 10 wrong PINs for LG10 in 15 minutes. If it was not LG10, give them a new PIN in Personnel. Nobody is locked out.");
    const line = await pinsOf(h);
    assert.equal(line.length, 1);
    assert.deepEqual([line[0].lg, line[0].n], ["LG10", 10]);
    // A new PIN from an admin: the line goes away, the count starts again, the new PIN works at once, also on an unknown phone.
    assert.equal((await h.admin(`/store/guard-pins/${idOf(h, "LG10")}/assign`, "POST", { pin: "7391", official: true })).status, 200);
    assert.equal(await pinsOf(h), undefined);
    const fresh = await timed(h.guard(WEEK, "LG10", "7391"));
    assert.equal(fresh.status, 200); assert.ok(fresh.ms < 450, `the new PIN waited ${fresh.ms} ms`);
    // Guessed again within the hour: the line is back, but no second alert.
    await guess(h, "LG10", 10, 4000);
    assert.deepEqual((await pinsOf(h)).map((x) => x.lg), ["LG10"]);
    await wait(500);
    assert.equal(box.got.length, 3);
    // Another number is told on its own.
    await guess(h, "LG20", 10, 4000);
    await until("the alert for LG20", () => box.got.length === 6);
  } finally { await h.stop(); await box.stop(); }
});

test("in the quiet hours the alert waits until they are over and says when it was", async () => {
  const box = await pushBox(), h = await startHub({ ...QUICK, PUSH_TEST_HOSTS: "127.0.0.1", PUSH_TICK_MS: "200" });
  try {
    assert.equal((await rules(h, "00:00", "23:59")).status, 200);
    assert.equal((await h.admin("/store/push/me", "POST", { sub: box.sub("browser"), device: "Computer" })).status, 200);
    await guess(h, "LG10", 10);
    await wait(700);
    assert.deepEqual(box.got, []);
    assert.deepEqual((await pinsOf(h)).map((x) => x.lg), ["LG10"], "the line is there at once");
    assert.equal((await rules(h, "00:00", "00:00")).status, 200);
    await until("the alert after the quiet hours", () => box.got.length === 1);
  } finally { await h.stop(); await box.stop(); }
});

test("approving with another admin's PIN counts and waits the same way, and the right PIN still approves", async () => {
  const h = await startHub(QUICK);
  try {
    const verify = (pin) => timed(h.admin("/auth/verify", "POST", { identifier: ADMIN.identifier, pin }));
    for (let i = 0; i < 10; i++) { const r = await verify(String(1000 + i)); assert.equal(r.status, 422); assert.ok(r.ms < 450); }
    assert.deepEqual((await pinsOf(h)).map((x) => x.lg), ["B1"]);
    const eleventh = await verify("1010");
    assert.equal(eleventh.status, 422); assert.equal(eleventh.body.error, "That PIN is not right."); assert.ok(eleventh.ms >= 480, `waited ${eleventh.ms} ms`);
    const right = await verify(PIN);
    assert.equal(right.status, 200); assert.equal(right.body.identifier, ADMIN.identifier);
    // The admin's own PIN: this computer is known from now on, so the next approval does not wait behind the guesses.
    const mark = cookieOf(right);
    assert.match(mark, /^bps_known=[\w-]{22}$/);
    const guesses = guess(h, "B1", 2, 5000); await wait(60);
    const again = await timed(fetch(`${h.base}/auth/verify`, { method: "POST", headers: { cookie: `${h.cookie}; ${mark}`, "x-requested-with": "bps", "content-type": "application/json" }, body: JSON.stringify({ identifier: ADMIN.identifier, pin: PIN }) }).then((r) => ({ status: r.status })));
    assert.equal(again.status, 200); assert.ok(again.ms < 400, `the known computer waited ${again.ms} ms`);
    await guesses;
    // Another admin's PIN typed here leaves no mark: this computer is not theirs.
    const made = await h.admin("/store/admins/9002", "PUT", { data: { id: "9002", identifier: "BEACH2", displayName: "Lt. Two", salt: "s", hash: "h", active: true } });
    assert.equal(made.status, 200, JSON.stringify(made.body));
    const other = await h.admin("/auth/verify", "POST", { identifier: "BEACH2", pin: PIN });
    assert.equal(other.status, 200, JSON.stringify(other.body)); assert.equal(other.headers.get("set-cookie"), null);
  } finally { await h.stop(); }
});

test("a form signed as another number and an instructor's signature on a guard's phone count and wait too", async () => {
  const h = await startHub(QUICK);
  try {
    // The admin side: a form signed as LG20.
    const sign = (pin) => timed(h.admin("/store/watchtower/forms/f1/responses", "POST", { key: "door5-form-1", attest: { agree: true, as: "LG20", pin } }));
    for (let i = 0; i < 10; i++) { const r = await sign(String(1000 + i)); assert.equal(r.status, 422); assert.ok(r.ms < 450); }
    assert.deepEqual((await pinsOf(h)).map((x) => x.lg), ["LG20"]);
    const eleventh = await sign("1010");
    assert.equal(eleventh.body.error, "That PIN is not right."); assert.ok(eleventh.ms >= 480, `waited ${eleventh.ms} ms`);
    // A guard's phone: the instructor B1 signs a scenario on it with B1's own PIN. LG10's phone is no known phone of B1.
    const made = await h.admin("/store/medtrain/item", "POST", { kind: "scenario", name: "Test scenario", story: "Somebody faints.", steps: ["Call for help"] });
    assert.equal(made.status, 200, JSON.stringify(made.body));
    assert.equal((await h.admin("/store/medtrain/assign", "POST", { item: made.body.saved, add: ["1010"] })).status, 200);
    const phone = cookieOf(await h.guard(WEEK, "LG10", PIN)), rev = made.body.items.find((x) => x.id === made.body.saved).rev;
    const off = (pin) => timed(h.guard("/public/training/medical/signoff", "LG10", PIN, { method: "POST", headers: { cookie: phone }, body: { id: "LG10", item: made.body.saved, instructor: "B1", pin, rev, done: [0] } }));
    for (let i = 0; i < 10; i++) { const r = await off(String(1000 + i)); assert.equal(r.status, 422, JSON.stringify(r.body)); assert.ok(r.ms < 450); }
    assert.deepEqual((await pinsOf(h)).map((x) => x.lg), ["B1", "LG20"]);
    const slow = await off("1010");
    assert.equal(slow.status, 422); assert.ok(slow.ms >= 480, `waited ${slow.ms} ms`);
    const right = await off(PIN);
    assert.equal(right.status, 200, JSON.stringify(right.body)); assert.equal(right.body.passed, true);
  } finally { await h.stop(); }
});

// ---------- The page ----------
const page = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const pick = (from, to) => { const i = page.indexOf(from); assert.ok(i >= 0, from); return page.slice(i, page.indexOf(to, i)); };

test("the page takes the mark of the phone along, and waits for its turn without throwing the PIN away", async () => {
  const asked = [];
  let answers = [];
  const box = vm.createContext({ location: { hash: "#my/LG10" }, document: { readyState: "complete" }, addEventListener() {}, hn: new Map(), gvrKey: () => null, Yn() {}, Fu: () => "LG10", AbortController, clearTimeout, setTimeout: (f, ms) => setTimeout(f, ms > 4000 ? ms : 1).unref?.() ?? 0, console, Math, Object, Error, Promise,
    fetch: async (u, o) => { asked.push(o ?? {}); const [status, body] = answers.shift() ?? [200, { ok: true }]; return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }); } });
  vm.runInContext(pick("/*bps-net-start*/", "/*bps-net-end*/"), box);
  const get = () => vm.runInContext(`bpsNetTurn("/public/week", { credentials: "omit", headers: { "x-access-pin": "4827" } })`, box);
  assert.equal((await get()).status, 200);
  assert.deepEqual([asked[0].credentials, asked[0].headers["x-guard-id"]], ["same-origin", "LG10"]);
  await vm.runInContext(`bpsNet("/public/conditions", { credentials: "omit", headers: {} })`, box);
  assert.equal(asked[1].credentials, "omit", "a request without a PIN stays as it was");
  const busy = [429, { turn: true, error: "Wait a few seconds and try again." }];
  asked.length = 0; answers = [busy, busy, [200, { ok: true }]];
  assert.equal((await get()).status, 200); assert.equal(asked.length, 3, "asked again by itself");
  asked.length = 0; answers = Array(9).fill(busy);
  const last = await get();
  assert.equal(last.status, 429); assert.equal(asked.length, 6, "not for ever");
  assert.equal((await last.json()).error, "Wait a few seconds and try again.", "the answer can still be read");
  asked.length = 0; answers = [[429, { error: "Too many lookups. Wait a minute and try again." }]];
  assert.equal((await get()).status, 429); assert.equal(asked.length, 1, "any other 429 is shown at once");
});

test("the line on the admin pages names the numbers, and OK puts it away until it happens again", () => {
  const said = [], kept = new Map(); let ok = null;
  const box = vm.createContext({ localStorage: { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v) }, bpsLine: (id, text, f) => { said.push(text || ""); ok = f; } });
  vm.runInContext(pick("function bpsPins(", "\nfunction bpsLine("), box);
  const say = (...l) => { box.list = l.length ? l : undefined; vm.runInContext("bpsPins(list)", box); return said.at(-1); };
  const x = (lg, since = 1) => ({ lg, since, n: 10 });
  assert.equal(say(), "");
  assert.equal(say(x("LG12")), "Someone typed 10 wrong PINs for LG12 in 15 minutes. If it was not LG12, give them a new PIN in Personnel. Nobody is locked out.");
  assert.equal(say(x("LG12"), x("LG14")), "Someone typed 10 wrong PINs each for LG12 and LG14 in 15 minutes. If it was not them, give them new PINs in Personnel. Nobody is locked out.");
  assert.ok(say(...["B1", "B2", "LG10", "LG11", "LG12", "LG14"].map((g) => x(g))).includes("each for B1, B2, LG10, LG11 and 2 more in 15 minutes"));
  say(x("LG12"), x("LG14")); ok();
  assert.equal(say(x("LG12"), x("LG14")), "");
  assert.ok(say(x("LG12"), x("LG14"), x("LG20")).startsWith("Someone typed 10 wrong PINs for LG20 "), "a new number is shown again");
  assert.ok(say(x("LG12", 2)).startsWith("Someone typed 10 wrong PINs for LG12 "), "and so is the same number another time");
});

// ---------- A restart, and Sign out ----------
const NAMES = { b: "bps_session" };
const store = (base, cookie, path = "/store/changes?since=999999") => fetch(base + path, { headers: { cookie, "x-requested-with": "bps" } }).then((r) => r.status);
const signIn = async (base) => { const r = await fetch(`${base}/auth/login`, { method: "POST", headers: { "content-type": "application/json", "x-requested-with": "bps" }, body: JSON.stringify(ADMIN) }); assert.equal(r.status, 200); return String(r.headers.get("set-cookie")).split(";")[0]; };
const signOut = (base, cookie) => fetch(`${base}/auth/logout`, { method: "POST", headers: { "x-requested-with": "bps", ...(cookie ? { cookie } : {}) } });

test("Sign out ends that sign-in on the hub, only that one, and also after a restart; a known phone stays known", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hub-door-")), dbPath = join(dir, "hub.db");
  let h1 = null, h2 = null;
  try {
    h1 = await startHub({ ...QUICK, DB_PATH: dbPath });
    const phone = cookieOf(await h1.guard(WEEK, "LG10", PIN));
    // The same admin on two devices, signed in within the same second.
    const [here, there] = await Promise.all([signIn(h1.base), signIn(h1.base)]);
    assert.notEqual(here, there, "every sign-in is its own");
    // A sign-in from before the update: the same kind of cookie, without a name of its own.
    const payload = JSON.parse(Buffer.from(decodeURIComponent(here.split("=")[1]).split(".")[1], "base64url").toString());
    assert.ok(payload.exp - Date.now() / 1e3 > 13.9 * 86400, "still two weeks");
    const { id, ...older } = payload; assert.ok(id);
    const make = (p) => { const part = [{ alg: "HS256", typ: "JWT" }, p].map((x) => Buffer.from(JSON.stringify(x)).toString("base64url")).join("."); return `${part}.${createHmac("sha256", "test-secret-not-used-anywhere-else").update(part).digest("base64url")}`; };
    const old = `${NAMES.b}=${make(older)}`;
    for (const c of [here, there, old]) assert.equal(await store(h1.base, c), 200);
    // Signed out here: refused from now on, whatever way its signature is written. The other device stays signed in.
    const out = await signOut(h1.base, here);
    assert.equal(out.status, 200);
    assert.match(out.headers.get("set-cookie"), /^bps_session=; .*Max-Age=0/);
    assert.equal(await store(h1.base, here), 401);
    assert.equal((await signOut(h1.base, old)).status, 200);
    const spelled = (c) => { const v = decodeURIComponent(c.split("=").slice(1).join("=")), last = v.slice(-1), abc = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_", n = abc.indexOf(last); return [v, `${v}=`, `${v.slice(0, -1)}${abc[n ^ 1]}`, `${v}%20`, v.replace(/-/g, "+").replace(/_/g, "/")].map((x) => `${NAMES.b}=${encodeURIComponent(x)}`); };
    for (const c of [...spelled(here), ...spelled(old)]) assert.equal(await store(h1.base, c), 401);
    assert.equal(await store(h1.base, there), 200, "the other device is still signed in");
    // Signing out twice, or without being signed in, is fine.
    for (const c of [here, "", `${NAMES.b}=nonsense`]) assert.equal((await signOut(h1.base, c)).status, 200);
    await guess(h1, "LG10", 11);
    await h1.stop(); h1 = { stop() {} };
    // One entry for each, without the cookie itself, and what has run out is dropped with the next sign-out.
    const db = new DatabaseSync(dbPath), rows = db.prepare("SELECT id, until FROM signed_out").all();
    assert.equal(rows.length, 2);
    for (const r of rows) { assert.match(r.id, /^[\w-]{43}$/); assert.equal(r.until, payload.exp, "kept until it would have run out"); }
    db.prepare("INSERT INTO signed_out (id, until) VALUES ('long-gone', 1700000000)").run();
    db.close();

    h2 = await startAgain(dbPath, QUICK);
    assert.equal(await store(h2.base, here), 401, "still signed out after a restart");
    assert.equal(await store(h2.base, old), 401);
    assert.equal(await store(h2.base, there), 200);
    const ask = (pin, headers = {}) => timed(fetch(h2.base + WEEK, { headers: { "x-guard-id": "LG10", "x-access-pin": pin, "x-requested-with": "bps", ...headers } }).then((r) => ({ status: r.status })));
    // The count is only kept in memory, so it starts again, and the mark on the phone is still good.
    for (let i = 0; i < 10; i++) { const r = await ask(String(1000 + i), { "x-forwarded-for": `10.8.0.${i}` }); assert.equal(r.status, 401); assert.ok(r.ms < 450); }
    const eleventh = ask("1010", { "x-forwarded-for": "10.8.1.1" }); await wait(60);
    const own = await ask(PIN, { cookie: phone, "x-forwarded-for": "10.8.1.2" });
    assert.equal(own.status, 200); assert.ok(own.ms < 400, `the known phone waited ${own.ms} ms`);
    assert.ok((await eleventh).ms >= 480);
    assert.equal((await signOut(h2.base, there)).status, 200);
    assert.equal(await store(h2.base, there), 401);
    await h2.stop();
    const db2 = new DatabaseSync(dbPath); assert.deepEqual(db2.prepare("SELECT COUNT(*) AS n FROM signed_out WHERE id = 'long-gone'").get().n, 0); db2.close();
  } finally { await h1?.stop(); await h2?.stop(); rmSync(dir, { recursive: true, force: true }); }
});
