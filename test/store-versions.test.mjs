// A save can name the version of the record it was worked out from ({ data, ifSeq }). The hub then refuses the save
// when someone else has saved a newer version since, instead of letting the later save silently win.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { startHub } from "./helpers.mjs";

let hub;
before(async () => { hub = await startHub(); });
after(async () => { await hub?.stop(); });

const seqOf = async (collection, id) => (await hub.admin("/store/snapshot")).body.docs.find((d) => d.collection === collection && d.id === id)?.seq;

test("the snapshot and the change feed tell the page each record's version", async () => {
  const snap = (await hub.admin("/store/snapshot")).body;
  assert.ok(snap.docs.length > 0);
  for (const d of snap.docs) assert.ok(Number.isInteger(d.seq) && d.seq > 0, `${d.collection}/${d.id} has a version`);
  const saved = await hub.admin("/store/config/settings", "PUT", { data: { patrolName: "Test Beach Patrol", overridesEnabled: false } });
  assert.equal(saved.status, 200);
  const feed = (await hub.admin(`/store/changes?since=${snap.seq}`)).body;
  assert.deepEqual(feed.docs.map((d) => [d.collection, d.id, d.seq]), [["config", "settings", saved.body.seq]]);
});

test("a save with no version still works the way it always did", async () => {
  const r = await hub.admin("/store/config/settings", "PUT", { data: { patrolName: "Plain Save", overridesEnabled: true } });
  assert.equal(r.status, 200);
  assert.equal((await hub.admin("/store/config/settings")).body.data.patrolName, "Plain Save");
});

test("a save worked out from an old copy is refused, and the answer carries what is stored now", async () => {
  const person = String(hub.people[2].id);
  const mine = await seqOf("personnel", person);
  // Another admin renames the guard after this admin's page last looked.
  const theirs = await hub.admin(`/store/personnel/${person}`, "PATCH", { data: { name: "Renamed By The Other Admin" } });
  assert.equal(theirs.status, 200);
  const stale = await hub.admin(`/store/personnel/${person}`, "PUT", { data: { ...hub.people[2], certs: ["BASIC", "EMR"] }, ifSeq: mine });
  assert.equal(stale.status, 409);
  assert.equal(stale.body.stale, true);
  assert.equal(stale.body.seq, theirs.body.seq);
  assert.equal(stale.body.data.name, "Renamed By The Other Admin");
  assert.match(stale.body.error, /Someone else changed this/);
  const now = (await hub.admin(`/store/personnel/${person}`)).body.data;
  assert.equal(now.name, "Renamed By The Other Admin", "the other admin's change is still there");
  assert.deepEqual(now.certs, ["BASIC"], "the refused save changed nothing");
  // The same change, worked out again from the latest copy, goes through.
  const again = await hub.admin(`/store/personnel/${person}`, "PUT", { data: { ...stale.body.data, certs: ["BASIC", "EMR"] }, ifSeq: stale.body.seq });
  assert.equal(again.status, 200);
  assert.ok(again.body.seq > stale.body.seq);
  const end = (await hub.admin(`/store/personnel/${person}`)).body.data;
  assert.equal(end.name, "Renamed By The Other Admin");
  assert.deepEqual(end.certs, ["BASIC", "EMR"]);
});

test("one-field saves and removals can ask for the same check", async () => {
  const person = String(hub.people[4].id);
  const mine = await seqOf("personnel", person);
  await hub.admin(`/store/personnel/${person}`, "PATCH", { data: { name: "Changed Meanwhile" } });
  assert.equal((await hub.admin(`/store/personnel/${person}`, "PATCH", { data: { active: false }, ifSeq: mine })).status, 409);
  assert.equal((await hub.admin(`/store/personnel/${person}?ifSeq=${mine}`, "DELETE")).status, 409);
  assert.equal((await hub.admin(`/store/personnel/${person}`)).body.data.active, true);
  const latest = await seqOf("personnel", person);
  assert.equal((await hub.admin(`/store/personnel/${person}`, "PATCH", { data: { active: false }, ifSeq: latest })).status, 200);
});

test("version 0 means: only if nobody has made this record yet", async () => {
  const first = await hub.admin("/store/presets/7001", "PUT", { data: { id: 7001, name: "First" }, ifSeq: 0 });
  assert.equal(first.status, 200);
  const second = await hub.admin("/store/presets/7001", "PUT", { data: { id: 7001, name: "Second" }, ifSeq: 0 });
  assert.equal(second.status, 409);
  assert.equal((await hub.admin("/store/presets/7001")).body.data.name, "First");
  // A removed record counts as changed too: an old page cannot bring it back by accident.
  const gone = await hub.admin("/store/presets/7001", "DELETE");
  assert.equal(gone.status, 200);
  assert.equal((await hub.admin("/store/presets/7001", "PUT", { data: { id: 7001, name: "Back Again" }, ifSeq: first.body.seq })).status, 409);
});

test("a version that is not a number is refused clearly", async () => {
  for (const bad of ["abc", true, -1, ""]) {
    const r = await hub.admin("/store/config/settings", "PUT", { data: { patrolName: "x" }, ifSeq: bad });
    assert.equal(r.status, 400, `ifSeq ${JSON.stringify(bad)}`);
  }
});

test("every save says which version it was laid on, so the page can tell that someone else saved in between", async () => {
  const person = String(hub.people[3].id);
  const mine = await seqOf("personnel", person);
  // Nobody in between: laid on exactly the version this page knows.
  const first = await hub.admin(`/store/personnel/${person}`, "PATCH", { data: { name: "One" } });
  assert.equal(first.body.was, mine);
  // Another admin saves, then this page saves one field without having seen that change.
  const theirs = await hub.admin(`/store/personnel/${person}`, "PATCH", { data: { certs: ["BASIC", "EMT"] } });
  const after = await hub.admin(`/store/personnel/${person}`, "PATCH", { data: { name: "Two" } });
  assert.equal(after.body.was, theirs.body.seq);
  assert.ok(after.body.was > first.body.seq, "newer than what this page had seen");
  // A whole-record save and a removal answer the same way, and a record nobody has made yet was version 0.
  const whole = await hub.admin(`/store/personnel/${person}`, "PUT", { data: (await hub.admin(`/store/personnel/${person}`)).body.data });
  assert.equal(whole.body.was, after.body.seq);
  const made = await hub.admin("/store/presets/7002", "PUT", { data: { id: 7002, name: "New" } });
  assert.equal(made.body.was, 0);
  const gone = await hub.admin("/store/presets/7002", "DELETE");
  assert.equal(gone.body.was, made.body.seq);
});
