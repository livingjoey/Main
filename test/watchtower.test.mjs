// Sending logs to Watchtower: a log only counts as done when Watchtower really has it.
// Everything here runs against a stand-in Watchtower on this computer (test/watchtower-standin.mjs). Run with: npm test
import { test, before, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { startHub, addDays } from "./helpers.mjs";
import { startStandIn } from "./watchtower-standin.mjs";
import { sleep, FAST, GUARD_FORMS, minute, quiet, standLog, cleanLog, send, rowOf, todayOf, check, open, NOT_REACHED, overviewDay, reportDay, streakOf, agencyOf } from "./watchtower-kit.mjs";

let hub, wt;
before(async () => {
  wt = await startStandIn();
  hub = await startHub({ ...wt.env, ...FAST });
  assert.equal((await hub.admin("/store/config/watchtower", "PUT", { data: { guardForms: GUARD_FORMS } })).status, 200);
  // The Cleaning Log is open all day here (on the live hub it opens at 4 PM).
  // The Training Log is switched off in the Log schedule, so a guard's shift is complete with the Daily Check Out alone.
  assert.equal((await hub.admin("/store/watchtower/logsched", "POST", { sched: { clean: { on: true, opens: "00:00", due: "00:00", overdue: "23:59" }, training: { on: false } } })).status, 200);
  await quiet(hub);
  // Two forms that arrive the normal way and carry their own time (six days ago). They show the hub that Watchtower keeps the
  // created time it sends; without that it never says that a form did not arrive (see "the hub first proves").
  for (const [lg, form] of [["LG30", standLog], ["LG30", cleanLog]]) assert.equal((await send(hub, lg, form(lg, { when: minute(6) }))).status, 200);
});
// A test that fails half-way does not leave Watchtower misbehaving for the next one.
afterEach(async () => { wt.set({ post: "ok", delay: 0 }); await wt.accept(); });
after(async () => { await hub?.stop(); await wt?.stop(); });

// ---------- 1. "Nothing left the hub" is not the same as "no clear answer" ----------

test("a refused connection is a plain failure: nothing was sent, and the same window can simply send again", async () => {
  await wt.refuse();
  await sleep(300);
  const log = standLog("LG30");
  const posts = wt.sends().length;
  const r = await send(hub, "LG30", log);
  assert.equal(r.status, 502);
  assert.equal(r.body.error, NOT_REACHED);
  assert.equal((await rowOf(hub, log.key)).status, "failed", "stored as failed, not as unclear");
  await wt.accept();
  const again = await send(hub, "LG30", log);
  assert.equal(again.status, 200, JSON.stringify(again.body));
  assert.equal((await rowOf(hub, log.key)).status, "sent");
  assert.equal(wt.sends().length, posts + 1, "Watchtower got the form once");
});

test("no answer in time is unclear: the hub does not know, and says so", async () => {
  wt.set({ post: "hang" });
  const log = standLog("LG30", { when: minute(1) });
  const r = await send(hub, "LG30", log);
  wt.set({ post: "ok" });
  assert.equal(r.status, 502);
  assert.notEqual(r.body.error, NOT_REACHED);
  assert.equal((await rowOf(hub, log.key)).status, "unknown");
});

test("a connection lost after the form was written is unclear too", async () => {
  wt.set({ post: "reset" });
  const log = standLog("LG30", { when: minute(2) });
  const r = await send(hub, "LG30", log);
  wt.set({ post: "ok" });
  assert.equal(r.status, 502);
  assert.notEqual(r.body.error, NOT_REACHED);
  assert.equal((await rowOf(hub, log.key)).status, "unknown");
});

// ---------- 2. An "OK" answer the hub cannot read is not a success ----------

for (const [mode, what] of [["garbage", "a web page"], ["empty", "nothing at all"], ["noid", "no record number"]]) {
  test(`a send answered "OK" with ${what} is not stored as sent`, async () => {
    wt.set({ post: mode });
    const log = standLog("LG30", { when: minute(mode === "garbage" ? 3 : mode === "empty" ? 4 : 5) });
    const r = await send(hub, "LG30", log);
    wt.set({ post: "ok" });
    assert.equal(r.status, 502, JSON.stringify(r.body));
    assert.equal(r.body.ok, undefined);
    const row = await rowOf(hub, log.key);
    assert.equal(row.status, "unknown", "the hub does not know, so it must not say sent");
    assert.ok(!row.responseId);
  });
}

test("an unreadable answer when opening a form or listing forms gives a clear message, not an empty form or list", async () => {
  const UNREADABLE = "Watchtower answered with something the hub could not read. Try again in a minute.";
  for (const mode of ["garbage", "empty"]) {
    wt.set({ get: mode });
    const form = await open(hub, "LG20", "f-stand");
    const list = await hub.admin("/store/watchtower/forms");
    const one = await hub.admin("/store/watchtower/forms/f-stand");
    wt.set({ get: "ok" });
    assert.equal(form.status, 502, `${mode}: ${JSON.stringify(form.body)}`);
    assert.equal(form.body.error, UNREADABLE);
    assert.equal(form.body.form, undefined);
    assert.equal(list.status, 502, `${mode}: ${JSON.stringify(list.body)}`);
    assert.equal(list.body.error, UNREADABLE);
    assert.equal(one.status, 502);
    assert.equal(one.body.error, UNREADABLE);
  }
  // A good answer still opens the form and lists the forms.
  const form = await open(hub, "LG20", "f-stand");
  assert.equal(form.status, 200);
  assert.ok(form.body.form.fields.length > 0);
  assert.ok((await hub.admin("/store/watchtower/forms")).body.forms.length >= 3);
});

// ---------- 3. A send Watchtower has not confirmed is not a finished log ----------

// LG10's try whose answer was lost. Watchtower cannot be read while it is made, so nothing can confirm it yet. Three tests
// follow this one try, and whichever of them runs first makes it.
const lostKey = randomUUID();
let lostMade = false;
async function lostTry() {
  if (lostMade) return;
  lostMade = true;
  wt.set({ post: "lost", get: "500" });
  const r = await send(hub, "LG10", standLog("LG10", { key: lostKey }));
  wt.set({ post: "ok" });
  assert.equal(r.status, 502, JSON.stringify(r.body));
}

test("an answer lost after Watchtower stored the form: the log is not counted as done anywhere", async () => {
  const had = wt.stored("f-stand");
  await lostTry();
  assert.equal((await rowOf(hub, lostKey)).status, "unknown");
  assert.equal(wt.stored("f-stand"), had + 1, "the stand-in did store it: only the answer was lost");

  // The guard's due list: still due, with the try shown apart.
  const t = await todayOf(hub, "LG10");
  assert.equal(t.stand.done, false, "not done on the guard's page");
  assert.equal(t.stand.due, true, "still on the due list, so the due and overdue alerts still count it");
  assert.ok(t.stand.pending && t.stand.pending.at, "the try is shown as not confirmed yet");

  // The admin Overview: no sent time, the try is listed as not confirmed.
  const d = await overviewDay(hub, "LG10");
  assert.equal(d.sent.stand, null, "no sent time on the Overview");
  assert.ok(d.unsure.stand, "listed as not confirmed, with the time of the try");

  // The supervisors' view counts the guard as still missing the log.
  const ag = await agencyOf(hub);
  assert.ok(ag.logs.missing.some((m) => m.kind === "stand" && m.who.includes("LG10")), JSON.stringify(ag.logs.missing));

  // The streak: the shift is not complete.
  assert.equal((await streakOf(hub, "LG10")).done, false, "no streak for a log that is not confirmed");

  // The Log Report: no log listed for today, the day reads "unconfirmed".
  const rep = await reportDay(hub, "LG10");
  assert.equal(rep.logs?.stand, undefined, "not listed as a log");
  assert.equal(rep.need.stand, "unconfirmed");
});

test("the Cleaning Log is shared: one guard's unconfirmed send does not show as \"Completed by\" for anyone", async () => {
  wt.set({ post: "hang", get: "500" });
  const log = cleanLog("LG20");
  const r = await send(hub, "LG20", log);
  wt.set({ post: "ok" });
  assert.equal(r.status, 502, JSON.stringify(r.body));
  assert.equal((await rowOf(hub, log.key)).status, "unknown");
  for (const lg of ["LG10", "LG20"]) {
    const c = (await todayOf(hub, lg)).clean;
    assert.equal(c.done, false, `${lg}: not done`);
    assert.equal(c.by, "", `${lg}: nobody is named as having completed it`);
    assert.equal(c.due, true, `${lg}: still due`);
    assert.equal(c.pending.by, "LG20");
    assert.equal(c.pending.mine, lg === "LG20");
  }
  const ov = (await hub.admin("/store/watchtower/overview")).body;
  const day = ov.clean.find((x) => x.date === hub.today);
  assert.deepEqual(day.logs, [], "no Cleaning Log listed on the Overview");
  assert.equal(day.unsure.length, 1);
  assert.equal(day.unsure[0].by, "LG20");
  assert.equal((await agencyOf(hub)).logs.clean.done, false);
  wt.set({ get: "ok" });
});

// ---------- 4. The hub settles an unconfirmed send from what it reads in Watchtower ----------

test("while Watchtower cannot be read, the send stays \"not confirmed\" and the Overview says why", async () => {
  await lostTry();
  wt.set({ get: "500" });
  await sleep(60);
  await check(hub, "LG10", "f-stand");
  assert.equal((await rowOf(hub, lostKey)).status, "unknown", "never silently turned into done");
  const ov = (await hub.admin("/store/watchtower/overview")).body;
  assert.equal(ov.pull.failing, true);
  assert.match(ov.pull.note, /could not read Watchtower/);
  const d = ov.guards.find((g) => g.lg === "LG10").days.find((x) => x.date === hub.today);
  assert.equal(d.sent.stand, null);
  assert.ok(d.unsure.stand);
  wt.set({ get: "ok" });
});

test("found in Watchtower at the next look: the send becomes \"sent\" with that record, and now counts everywhere", async () => {
  await lostTry();
  wt.set({ get: "ok" });
  const posts = wt.sends().length;
  await sleep(60);
  await check(hub, "LG10", "f-stand");
  const row = await rowOf(hub, lostKey);
  assert.equal(row.status, "sent");
  assert.equal(row.responseId, wt.responses("f-stand").find((r) => r.answers[0].items[0].value[0].id === "u-10").id, "tied to the record Watchtower holds");
  const t = await todayOf(hub, "LG10");
  assert.equal(t.stand.done, true);
  assert.equal(t.stand.due, false);
  assert.equal(t.stand.pending, null);
  const ov = (await hub.admin("/store/watchtower/overview")).body;
  assert.equal(ov.pull.failing, false);
  assert.equal(ov.pull.note, "");
  const d = ov.guards.find((g) => g.lg === "LG10").days.find((x) => x.date === hub.today);
  assert.ok(d.sent.stand, "a sent time on the Overview");
  assert.equal(d.unsure.stand, null);
  assert.equal(d.inWt.stand, false, "listed once, as the hub's own send");
  assert.equal((await streakOf(hub, "LG10")).done, true, "the shift is complete now");
  const rep = await reportDay(hub, "LG10");
  assert.equal(rep.logs.stand.length, 1, "one log, not two");
  assert.equal(rep.need, undefined);
  assert.equal(wt.sends().length, posts, "the hub did not send anything again");
});

test("not in Watchtower: after a full look that began well after the try, the send is \"failed\" and can be sent again", async () => {
  wt.set({ post: "hang" });
  const log = standLog("LG20");
  const r = await send(hub, "LG20", log);
  wt.set({ post: "ok" });
  assert.equal(r.status, 502);
  assert.equal((await rowOf(hub, log.key)).status, "unknown");

  // A look straight after the try proves nothing yet: Watchtower may still be working on it.
  await sleep(60);
  await check(hub, "LG20", "f-stand");
  assert.equal((await rowOf(hub, log.key)).status, "unknown", "too soon to say it is not there");
  assert.ok((await todayOf(hub, "LG20")).stand.pending);

  // A look that began well after the try (3 seconds in this test, 2.5 minutes on the live hub) settles it.
  await sleep(3100);
  await check(hub, "LG20", "f-stand");
  const row = await rowOf(hub, log.key);
  assert.equal(row.status, "failed");
  assert.equal(row.error, "Watchtower has no record of this form, so it did not arrive. It can be sent again.");
  const t = await todayOf(hub, "LG20");
  assert.equal(t.stand.done, false);
  assert.equal(t.stand.due, true, "due again");
  assert.equal(t.stand.pending, null, "no longer waiting");
  assert.equal(t.clean.pending, null, "the Cleaning Log try from before was not in Watchtower either");
  assert.equal(t.clean.due, true);

  // The guard sends again: one form in Watchtower, and the log is done.
  const had = wt.responses("f-stand").filter((x) => x.answers[0].items[0].value[0].id === "u-20").length;
  const again = await send(hub, "LG20", standLog("LG20"));
  assert.equal(again.status, 200, JSON.stringify(again.body));
  assert.equal(wt.responses("f-stand").filter((x) => x.answers[0].items[0].value[0].id === "u-20").length, had + 1);
  assert.equal(had, 0, "the try that hung never reached Watchtower");
  assert.equal((await todayOf(hub, "LG20")).stand.done, true);

  // Nothing from the earlier tests is left hanging either: each try was settled one way or the other.
  const left = (await hub.admin("/store/watchtower/sends")).body.sends.filter((s) => s.status === "unknown" || s.status === "sending");
  assert.deepEqual(left.map((s) => `${s.by} ${s.formName}`), []);
});

// ---------- 5. The stuck window: while a try is not confirmed, the form is not sent again ----------

const WAIT_NEW = "Watchtower did not answer, so the hub cannot tell yet if your form arrived. It checks with Watchtower every few minutes and should know within 10 minutes. Please do not send it again until then.";
const WAIT = "Your last try is still being checked with Watchtower. The hub looks every few minutes and should know within 10 minutes. Please do not send it again until then.";
const WAIT_BLIND = "Your last try is still not confirmed. The hub cannot read Watchtower right now, and it tries again every few minutes. Please do not send it again until the hub knows.";

test("a try that is not confirmed holds the form: the same window and a fresh one are both refused, and nothing more is sent", async () => {
  wt.set({ post: "hangStored" });   // Watchtower stores the form but never answers
  const first = standLog("B2");
  const r = await send(hub, "B2", first);
  wt.set({ post: "ok" });
  assert.equal(r.status, 502);
  assert.equal(r.body.error, WAIT_NEW, "the guard is told what happens next");
  assert.equal(r.body.pending.key, first.key);
  const posts = wt.sends().length;

  const same = await send(hub, "B2", first);
  assert.equal(same.status, 409, "a second slide in the same window");
  assert.equal(same.body.error, WAIT);
  const fresh = await send(hub, "B2", standLog("B2"));
  assert.equal(fresh.status, 409, "a fresh window (a new send key) does not slip past");
  assert.equal(fresh.body.error, WAIT);
  assert.equal(fresh.body.pending.key, first.key);
  assert.equal(wt.sends().length, posts, "nothing more reached Watchtower");

  // Opening the form says so before anything is filled in.
  const o = await open(hub, "B2", "f-stand");
  assert.equal(o.status, 200);
  assert.equal(o.body.pending.text, WAIT);
  assert.equal(o.body.pending.key, first.key);
  // Other guards, and this guard's other forms, are not held up.
  assert.equal((await open(hub, "LG10", "f-stand")).body.pending, undefined);
  assert.equal((await open(hub, "B2", "f-clean")).body.pending, undefined);

  // "Check now": the hub looks, finds the form in Watchtower, and the try is settled as sent.
  await sleep(60);
  const c = await check(hub, "B2", "f-stand", first.key);
  assert.equal(c.status, 200);
  assert.equal(c.body.pending, undefined);
  assert.deepEqual(c.body.last, { key: first.key, status: "sent" });
  // The same window sliding once more is simply told it is there: still one form in Watchtower.
  const again = await send(hub, "B2", first);
  assert.equal(again.status, 200);
  assert.equal(again.body.already, true);
  assert.equal(wt.sends().length, posts);
  assert.equal(wt.responses("f-stand").filter((x) => x.answers[0].items[0].value[0].id === "u-b2").length, 1);
});

test("sending again is only possible once the hub knows the try did not arrive", async () => {
  wt.set({ post: "hang" });
  const first = standLog("B1");
  assert.equal((await send(hub, "B1", first)).status, 502);
  wt.set({ post: "ok", get: "500" });

  // Watchtower cannot be read: the guard is told so, and the form stays held.
  await sleep(60);
  const blind = await check(hub, "B1", "f-stand");
  assert.equal(blind.status, 200, JSON.stringify(blind.body));
  assert.equal(blind.body.pending.text, WAIT_BLIND);
  assert.equal(blind.body.pending.failing, true);
  assert.equal((await send(hub, "B1", standLog("B1"))).status, 409);
  wt.set({ get: "ok" });

  // Well after the try, a full look shows it is not in Watchtower: now the guard may send again.
  await sleep(3100);
  const c = await check(hub, "B1", "f-stand", first.key);
  assert.equal(c.body.pending, undefined);
  assert.deepEqual(c.body.last, { key: first.key, status: "failed" });
  assert.ok(c.body.form.fields.length > 0, "the form opens again");
  const posts = wt.sends().length;
  const again = await send(hub, "B1", standLog("B1"));
  assert.equal(again.status, 200, JSON.stringify(again.body));
  assert.equal(wt.sends().length, posts + 1);
  assert.equal(wt.responses("f-stand").filter((x) => x.answers[0].items[0].value[0].id === "u-b1").length, 1, "one form in Watchtower");
});

test("\"Check now\" answers about the very try it names: a log for another day is not called \"did not arrive\" while it is open", async () => {
  wt.set({ post: "reset" });
  const late = standLog("LG30", { when: minute(1) });   // yesterday's log, sent today
  const r = await send(hub, "LG30", late);
  wt.set({ post: "ok" });
  assert.equal(r.status, 502);
  assert.equal(r.body.pending.day, addDays(hub.today, -1), "the page is told which day the log is for");
  // Today's form is not held by it, and opens as usual.
  const o = await open(hub, "LG30", "f-stand");
  assert.equal(o.body.pending, undefined);
  assert.ok(o.body.form.fields.length > 0);
  // The window that sent it asks about it: still being checked, not "did not arrive".
  const c = await check(hub, "LG30", "f-stand", late.key);
  assert.equal(c.body.last, undefined, "not settled yet");
  assert.equal(c.body.pending.key, late.key);
  assert.equal(c.body.pending.text, WAIT);
  // A guard only gets answers about their own tries.
  const other = await check(hub, "LG20", "f-stand", late.key);
  assert.equal(other.body.pending, undefined);
  assert.equal(other.body.last, undefined);
  // Once a full look shows it is not in Watchtower, the answer is "failed".
  await sleep(3100);
  const d = await check(hub, "LG30", "f-stand", late.key);
  assert.equal(d.body.pending, undefined);
  assert.deepEqual(d.body.last, { key: late.key, status: "failed" });
});

test("a second window that waited while the first one was sending is told the form arrived, so no second form is made", async () => {
  const mine = () => wt.responses("f-stand").filter((x) => x.answers[0].items[0].value[0].id === "u-30").length;
  const had = mine();
  wt.set({ delay: 900 });   // Watchtower takes a moment to answer
  const first = standLog("LG30");
  const sending = send(hub, "LG30", first);
  await sleep(200);
  const second = await send(hub, "LG30", standLog("LG30"));
  assert.equal(second.status, 409);
  assert.equal(second.body.error, "Your form is on its way to Watchtower right now. Give it a minute.");
  assert.equal(second.body.pending.key, first.key);
  assert.equal((await sending).status, 200, "the first window's form arrives the normal way");
  wt.set({ delay: 0 });
  const c = await check(hub, "LG30", "f-stand", second.body.pending.key);
  assert.equal(c.body.pending, undefined);
  assert.deepEqual(c.body.last, { key: first.key, status: "sent" }, "so the second window closes as done");
  assert.equal(mine(), had + 1);
});

test("many guards send in the same minute: other guards' forms do not hold up a try that never arrived", async () => {
  const when = minute(0.4);
  wt.seed("f-stand", standLog("LG30", { when: minute(1.5) }));   // LG30 is on a recent log, so the hub knows their Watchtower ID
  wt.seed("f-stand", standLog("B2", { when }));                  // B2 filled theirs in in Watchtower itself, in the same minute
  wt.set({ post: "reset" });
  const mine = standLog("LG30", { when });
  assert.equal((await send(hub, "LG30", mine)).status, 502, "LG30's form never arrives");
  wt.set({ post: "lost" });
  const theirs = standLog("LG20", { when });
  assert.equal((await send(hub, "LG20", theirs)).status, 502, "LG20's arrives, only the answer is lost");
  wt.set({ post: "ok" });
  await sleep(60);
  const early = await check(hub, "LG30", "f-stand", mine.key);
  assert.equal(early.body.pending.text, WAIT, "LG30 is still being checked, not sent to a supervisor");
  assert.equal((await rowOf(hub, theirs.key)).status, "sent", "LG20's is found");
  await sleep(3100);
  const c = await check(hub, "LG30", "f-stand", mine.key);
  assert.equal(c.body.pending, undefined);
  assert.deepEqual(c.body.last, { key: mine.key, status: "failed" });
  assert.equal((await send(hub, "LG30", standLog("LG30", { when }))).status, 200, "and LG30 can send it again");
});

test("a form in Watchtower that could be this one but names nobody: the hub does not guess, and nothing is sent again", async () => {
  const when = minute(0.6);
  wt.seed("f-stand", standLog("LG30", { when: minute(1.5) }));
  const id = wt.seed("f-stand", standLog("LG20", { when }));
  const rec = wt.responses("f-stand").find((r) => r.id === id);
  const [name] = rec.answers.splice(0, 1);   // no name on it yet
  wt.set({ post: "reset" });
  const mine = standLog("LG30", { when });
  assert.equal((await send(hub, "LG30", mine)).status, 502);
  wt.set({ post: "ok" });
  await sleep(3100);
  const c = await check(hub, "LG30", "f-stand", mine.key);
  assert.equal(c.body.last, undefined, "neither sent nor failed");
  assert.equal(c.body.pending.text, "The hub cannot tell by itself if your last try arrived. Ask a supervisor to look in Watchtower before you send it again.");
  assert.equal((await rowOf(hub, mine.key)).error, "Watchtower has a form made at that time, but the hub cannot tell if it is this one. Look in Watchtower.");
  const posts = wt.sends().length;
  assert.equal((await send(hub, "LG30", standLog("LG30", { when }))).status, 409);
  assert.equal(wt.sends().length, posts, "nothing more was sent");
  // Somebody fills in the name in Watchtower: it was LG20's, so now the hub can tell.
  rec.answers.unshift(name);
  await sleep(60);
  const d = await check(hub, "LG30", "f-stand", mine.key);
  assert.deepEqual(d.body.last, { key: mine.key, status: "failed" });
});
