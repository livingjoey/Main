// Who is asking: the hub must act for the guard whose PIN it checked, and for nobody else.
// Run with: npm test
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { startHub, PIN, ADMIN } from "./helpers.mjs";

let hub;
before(async () => { hub = await startHub({ PIN_WAIT_MS: "1" }); }); // the wait for a number that is being guessed is tested in door5.test.mjs
after(async () => { await hub?.stop(); });

test("weather is open to everyone and needs no sign-in", async () => {
  const plain = await hub.anyone("/public/conditions");
  assert.equal(plain.status, 200);
  assert.equal(plain.body.beach, "manatee");
  const named = await hub.anyone("/public/conditions?beach=coquina");
  assert.equal(named.status, 200);
  assert.equal(named.body.beach, "coquina");
  const odd = await hub.anyone("/public/conditions?beach=constructor");
  assert.equal(odd.status, 200);
  assert.equal(odd.body.beach, "manatee");
});

test("a signed-in guard gets the weather for the beach they work today", async () => {
  const onStand5 = await hub.guard("/public/conditions", "LG10", PIN);
  assert.equal(onStand5.status, 200);
  assert.equal(onStand5.body.beach, "coquina");
  const onStand1 = await hub.guard("/public/conditions", "LG20", PIN);
  assert.equal(onStand1.status, 200);
  assert.equal(onStand1.body.beach, "manatee");
});

test("the weather answer never tells a stranger whether a PIN guess was right", async () => {
  // A named beach is answered the same whatever PIN comes with it.
  for (const pin of [PIN, "1111"]) {
    const r = await hub.guard("/public/conditions?beach=manatee", "LG10", pin);
    assert.equal(r.status, 200);
    assert.equal(r.body.beach, "manatee");
  }
  // Asking for "my beach" with a wrong PIN is refused like any other guard request, with no weather in the answer.
  const wrong = await hub.guard("/public/conditions", "LG10", "1111");
  assert.equal(wrong.status, 401);
  assert.equal(wrong.body.beach, undefined);
});

test("PIN guesses through the weather address meet the same limit as every other guard request", async () => {
  const from = hub.addr();
  const seen = {};
  for (let i = 0; i < 130; i++) {
    const r = await hub.guard("/public/conditions", "LG10", String(1000 + i), { from });
    seen[r.status] = (seen[r.status] ?? 0) + 1;
  }
  assert.equal(seen[200], undefined, `no guess may be answered with weather: ${JSON.stringify(seen)}`);
  assert.ok(seen[429] > 0, `the limit must cut in before 130 guesses: ${JSON.stringify(seen)}`);
});

test("a guard sees their own week, and not another guard's by changing the number", async () => {
  const mine = await hub.guard("/public/schedule?id=LG20", "LG20", PIN);
  assert.equal(mine.status, 200);
  assert.equal(mine.body.found, true);
  // The same guard written another way is still the same guard.
  for (const id of ["lg20", "LG020", "20"]) assert.equal((await hub.guard(`/public/schedule?id=${id}`, "LG20", PIN)).status, 200, id);
  const theirs = await hub.guard("/public/schedule?id=LG10", "LG20", PIN);
  assert.equal(theirs.status, 403);
  assert.equal(theirs.body.days, undefined);
});

test("training: a guard cannot read, log or undo under another guard's number", async () => {
  assert.equal((await hub.guard("/public/training?id=LG20", "LG20", PIN)).status, 200);
  assert.equal((await hub.guard("/public/training?id=LG10", "LG20", PIN)).status, 403);
  assert.equal((await hub.guard("/public/training/history?id=LG10", "LG20", PIN)).status, 403);

  const asOther = await hub.guard("/public/training/log", "LG20", PIN, { method: "POST", body: { id: "LG10", workout: "run1" } });
  assert.equal(asOther.status, 403);
  const skillAsOther = await hub.guard("/public/training/skill", "LG20", PIN, { method: "POST", body: { id: "B1", kind: "dive", start: "09:00", end: "10:00" } });
  assert.equal(skillAsOther.status, 403);

  // LG10 logs a workout; LG20 cannot undo it, LG10 can.
  const own = await hub.guard("/public/training/log", "LG10", PIN, { method: "POST", body: { id: "LG10", workout: "run1" } });
  assert.equal(own.status, 200);
  assert.deepEqual(own.body.earned, { run1: 2 });
  assert.equal((await hub.guard("/public/training/undo", "LG20", PIN, { method: "POST", body: { id: "LG10", logId: own.body.logId } })).status, 403);
  const still = await hub.guard("/public/training?id=LG10", "LG10", PIN);
  assert.deepEqual(still.body.earned, { run1: 2 }, "nothing was written or removed under LG10's number by LG20");
  assert.equal((await hub.guard("/public/training/undo", "LG10", PIN, { method: "POST", body: { id: "LG10", logId: own.body.logId } })).status, 200);
});

test("the captain's view of the B units' training opens for the captain only", async () => {
  const captain = await hub.guard("/public/training/captain?id=B2", "B2", PIN);
  assert.equal(captain.status, 200);
  assert.ok(Array.isArray(captain.body.units));
  // A lifeguard who puts the captain's number in the address is refused, and so is asking under their own number.
  assert.equal((await hub.guard("/public/training/captain?id=B2", "LG20", PIN)).status, 403);
  assert.equal((await hub.guard("/public/training/captain?id=LG20", "LG20", PIN)).status, 403);
  assert.equal((await hub.guard("/public/training/captain?id=B1", "B1", PIN)).status, 403);
});

test("Watchtower requests act for the signed-in guard only", async () => {
  const dispute = await hub.guard("/public/watchtower/dispute", "LG20", PIN, { method: "POST", body: { id: "LG10", date: hub.today, kind: "stand", text: "not mine to send" } });
  assert.equal(dispute.status, 403);
  assert.equal((await hub.guard("/public/watchtower/me?id=LG10&form=x", "LG20", PIN)).status, 403);
  assert.equal((await hub.guard(`/public/watchtower/crew?id=LG10&date=${hub.today}`, "LG20", PIN)).status, 403);
  // Under their own number the request gets past this check (what it answers then depends on Watchtower).
  assert.notEqual((await hub.guard(`/public/watchtower/crew?id=LG20&date=${hub.today}`, "LG20", PIN)).status, 403);
});

test("PIN set-up: a guard can ask about and set only their own PIN", async () => {
  const mine = await hub.guard("/public/pin?id=LG20", "LG20", PIN);
  assert.equal(mine.status, 200);
  assert.equal(mine.body.state, "set");
  assert.equal((await hub.guard("/public/pin?id=LG10", "LG20", PIN)).status, 403);
  // LG30 is given a temporary PIN. LG20, who knows it, cannot use their own sign-in to set LG30's PIN.
  const person = hub.people.find((p) => p.lgNumber === "LG30");
  assert.equal((await hub.admin(`/store/guard-pins/${person.id}/assign`, "POST", { pin: "7391" })).status, 200);
  const hijack = await hub.guard("/public/pin/setup", "LG20", PIN, { method: "POST", body: { id: "LG30", temp: "7391", pin: "5802" } });
  assert.equal(hijack.status, 403);
  const own = await hub.guard("/public/pin/setup", "LG30", "7391", { method: "POST", body: { id: "LG30", temp: "7391", pin: "5802" } });
  assert.equal(own.status, 200);
  assert.equal((await hub.guard("/public/week", "LG30", "5802")).status, 200);
});

test("a request with no PIN, a wrong PIN or an unknown number is refused", async () => {
  assert.equal((await hub.guard("/public/week", "LG20", "")).status, 401);
  assert.equal((await hub.guard("/public/week", "LG20", "1111")).status, 401);
  assert.equal((await hub.guard("/public/week", "LG99", PIN)).status, 401);
  assert.equal((await hub.guard("/public/week", "LG20", PIN)).status, 200);
});

const signIn = (identifier, password, from) => hub.anyone("/auth/login", { method: "POST", body: { identifier, password }, from });

test("admin sign-in works, and wrong passwords from one place do not lock the admin out elsewhere", async () => {
  assert.equal((await signIn(ADMIN.identifier, ADMIN.password)).status, 200);
  const there = hub.addr(), here = hub.addr();
  for (let i = 0; i < 5; i++) assert.equal((await signIn(ADMIN.identifier, "wrong-password", there)).status, 401);
  assert.equal((await signIn(ADMIN.identifier, ADMIN.password, there)).status, 429, "the place that kept guessing has to wait");
  assert.equal((await signIn(ADMIN.identifier, ADMIN.password, here)).status, 200, "the real admin, somewhere else, still gets in");
});

test("very long sign-in names are refused and not remembered", async () => {
  const before = hub.memoryMb();
  const long = "A".repeat(1024 * 1024);
  for (let i = 0; i < 120; i++) {
    const r = await signIn(`${i}${long}`, "x");
    assert.equal(r.status, 401);
  }
  assert.equal((await signIn(ADMIN.identifier, ADMIN.password)).status, 200);
  const after = hub.memoryMb();
  if (before != null && after != null) assert.ok(after - before < 60, `the hub grew by ${Math.round(after - before)} MB while refusing long names`);
});
