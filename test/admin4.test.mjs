// Admin pages, small things: deleted lost and found reports, copying last week, publishing, new admins, shift times.
// Run with: npm test
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { startHub, PIN } from "./helpers.mjs";

let hub;
before(async () => { hub = await startHub(); });
after(async () => { await hub?.stop(); });

const ok = (r, what) => assert.equal(r.status, 200, `${what}: ${JSON.stringify(r.body)}`);

test("a deleted lost and found report no longer opens on a phone, with or without its picture", async () => {
  const pic = `data:image/jpeg;base64,${Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(200, 7), Buffer.from([0xff, 0xd9])]).toString("base64")}`;
  const sent = await hub.guard("/public/missing/lost", "LG10", PIN, { method: "POST", body: { key: "admin4-lost-0001", kind: "lost", at: new Date(Date.now() - 6e5).toISOString(), stand: 5, note: "Black wallet", owner: "Test Owner", phone: "555-010-0199", img: pic } });
  ok(sent, "report");
  const see = (id, what = "lost") => hub.guard(`/public/missing/${what}?ev=${sent.body.id}`, id, PIN);
  for (const id of ["LG10", "B1"]) {
    const r = await see(id);
    ok(r, `${id} opens it`);
    assert.equal(r.body.item.phone, "555-010-0199");
    assert.equal((await see(id, "lostpic")).status, 200, `${id} sees the picture`);
  }
  ok(await hub.admin("/store/watchtower/lost/delete", "POST", { id: sent.body.id, reason: "Sent by mistake" }), "delete");
  for (const id of ["LG10", "B1"]) for (const what of ["lost", "lostpic"]) {
    const r = await see(id, what);
    assert.equal(r.status, 404, `${id} ${what}`);
    assert.deepEqual(r.body, { error: "This report was deleted." });
  }
  const other = await see("LG20");
  assert.equal(other.status, 404);
  assert.deepEqual(other.body, { error: "We couldn't find that item." }, "somebody else learns nothing about it");
  // The admins' log keeps the row, with who deleted it and why.
  const log = await hub.admin("/store/watchtower/lost");
  const row = log.body.items.find((i) => i.id === sent.body.id);
  assert.equal(row.status, "deleted");
  assert.equal(row.updates.at(-1).note, "Sent by mistake");
});

// ---------- Copy last week takes the plan, not the week as Stand changes left it ----------
const page = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const planCode = page.split("/*cpw-plan-start*/")[1]?.split("/*cpw-plan-end*/")[0] ?? "";
const cpwPlan = (wk) => new Function(`${planCode}; return cpwPlan`)()(wk);
const e = (id, day, slotId, personnelId) => ({ id, date: day, slotId, personnelId, locked: true, source: "manual" });
const who = (plan) => Object.fromEntries(Object.entries(plan).filter(([, v]) => v).map(([k, v]) => [k, v.personnelId]));
const mon = "2027-01-04", wed = "2027-01-06";
const planned = { [`${mon}|1`]: e(1, mon, 1, 11), [`${mon}|2`]: e(2, mon, 2, 12), [`${mon}|3`]: e(3, mon, 3, 13), [`${wed}|1`]: e(4, wed, 1, 11), [`${wed}|2`]: e(5, wed, 2, 12) };
const wasPlanned = who(planned);

test("copy last week: a week without changes is copied as it is", () => {
  assert.deepEqual(who(cpwPlan({ entries: planned })), wasPlanned);
  assert.deepEqual(cpwPlan(undefined), {});
});

test("copy last week: a guard logged sick that day, and the one who covered, go back to their own posts", () => {
  const sick = { id: "s1", kind: "out", whole: true, date: mon, personnelId: 11, at: "2027-01-04T12:00:00.000Z", off: { [`${mon}|1`]: planned[`${mon}|1`] } };
  const moves = {
    a: { id: "a", at: "2027-01-04T12:00:01.000Z", k: "off", keys: { [`${mon}|1`]: { b: planned[`${mon}|1`], a: null } }, dc: { s1: { b: null, a: sick } } },
    b: { id: "b", at: "2027-01-04T13:00:00.000Z", keys: { [`${mon}|3`]: { b: planned[`${mon}|3`], a: null }, [`${mon}|1`]: { b: null, a: e(9, mon, 1, 13) } }, dc: {} }
  };
  const entries = { ...planned, [`${mon}|1`]: e(9, mon, 1, 13), [`${mon}|3`]: null };
  assert.deepEqual(who(cpwPlan({ entries, dailyChanges: { s1: sick }, dayMoves: { [mon]: { original: { entries: {} }, moves } } })), wasPlanned);
});

test("copy last week: sick logged ahead, and a no-show logged the day after, are put back too", () => {
  const off = (key) => ({ [key]: planned[key] });
  const ahead = { id: "s2", kind: "out", whole: true, date: wed, personnelId: 11, at: "2027-01-04T12:00:00.000Z", off: off(`${wed}|1`) };
  const noShow = { id: "o1", kind: "out", reason: "No call / No show", date: mon, personnelId: 12, at: "2027-01-05T12:00:00.000Z", off: off(`${mon}|2`) };
  const entries = { ...planned, [`${wed}|1`]: null, [`${mon}|2`]: null };
  assert.deepEqual(who(cpwPlan({ entries, dailyChanges: { s2: ahead, o1: noShow, gone: null } })), wasPlanned);
  // He came in after all: back on his post that day, by a move that is taken back first.
  const back = { b: { id: "b", at: "2027-01-06T12:00:00.000Z", k: "back", keys: { [`${wed}|1`]: { b: null, a: planned[`${wed}|1`] } }, dc: { s2: { b: ahead, a: { ...ahead, off: null } } } } };
  assert.deepEqual(who(cpwPlan({ entries: { ...entries, [`${wed}|1`]: planned[`${wed}|1`] }, dailyChanges: { s2: { ...ahead, off: null }, o1: noShow }, dayMoves: { [wed]: { moves: back } } })), wasPlanned);
});

test("copy last week: nobody is pushed off a post and nobody gets two", () => {
  // Edit mode gave Stand 1 to somebody else after the sick call: that one stays.
  const ahead = { id: "s3", kind: "out", whole: true, date: wed, personnelId: 11, at: "2027-01-04T12:00:00.000Z", off: { [`${wed}|1`]: planned[`${wed}|1`] } };
  assert.deepEqual(who(cpwPlan({ entries: { ...planned, [`${wed}|1`]: e(8, wed, 1, 13) }, dailyChanges: { s3: ahead } })), { ...wasPlanned, [`${wed}|1`]: 13 });
  // Moved from 1 to 4 that day, logged as a no-show the day after: back on 1, not on 4 as well.
  const moved = e(1, mon, 4, 11);
  const moves = { a: { id: "a", at: "2027-01-04T12:00:00.000Z", keys: { [`${mon}|1`]: { b: planned[`${mon}|1`], a: null }, [`${mon}|4`]: { b: null, a: moved } } } };
  const noShow = { id: "o2", kind: "out", date: mon, personnelId: 11, at: "2027-01-05T12:00:00.000Z", off: { [`${mon}|4`]: moved } };
  assert.deepEqual(who(cpwPlan({ entries: { ...planned, [`${mon}|1`]: null, [`${mon}|4`]: null }, dailyChanges: { o2: noShow }, dayMoves: { [mon]: { moves } } })), wasPlanned);
});

// ---------- Add admin says whether this admin can approve Unpublish and Replace; the hub must agree ----------
test("the Admins page knows which admin has a PIN to approve with, as the hub does", async () => {
  const code = page.match(/^function admPerson\(id\)\{.*\}$/m)?.[0] ?? "";
  const admPerson = new Function("P", `${code}; return admPerson`)({ personnel: new Map(hub.people.map((p) => [p.id, p])) });
  for (const [identifier, person] of [["BEACH2", "B2"], ["BEACH01", "B1"], ["LG10", "LG10"], ["ADM02", undefined], ["BEACH77", undefined]]) {
    assert.equal(admPerson(identifier)?.lgNumber, person, identifier);
    const id = `9${identifier.replace(/\D/g, "")}${identifier.length}`;
    ok(await hub.admin(`/store/admins/${id}`, "PUT", { data: { id, identifier, displayName: identifier, salt: "s", hash: "h", canOverride: false, active: true, createdAt: new Date().toISOString() } }), `add ${identifier}`);
    const r = await hub.admin("/auth/verify", "POST", { identifier, pin: PIN });
    assert.equal(r.status, person ? 200 : 403, `${identifier}: ${JSON.stringify(r.body)}`);
  }
  assert.equal(admPerson(""), undefined);
  assert.ok(!page.includes("ADM${String("), "no made-up name is suggested any more");
});

test("Settings > Assign: a stand's shift ends after it starts; an event may run past midnight", () => {
  const bad = new Function(`${page.match(/^var bpsShiftBad = .*;$/m)?.[0] ?? ""} return bpsShiftBad`)();
  for (const [kind, a, b, want] of [["stand", "09:00", "17:00", false], ["stand", "18:00", "08:00", true], ["stand", "18:00", "18:00", true], ["stand", "18:00", null, false], ["boat", "18:00", "01:00", true], ["extra", "18:00", "01:00", false], ["extra", "18:00", "18:00", true], ["extra", "", "18:00", false]]) assert.equal(bad(kind, a, b), want, `${kind} ${a}-${b}`);
});
