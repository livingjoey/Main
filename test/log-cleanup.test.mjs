// Training Log off for guards and Stand / Vehicle no longer due (Joey 2026-12-31): the one-time step at the first start of
// this version, what guards and admins see afterwards, and that both can be switched on again. Run with: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { startHub, PIN, addDays, weekStartOf } from "./helpers.mjs";
import { startStandIn } from "./watchtower-standin.mjs";
import { FAST, GUARD_FORMS, quiet, startAgain } from "./watchtower-kit.mjs";

test("the one-time step: only the check-out logs stay due, older missed logs stay on record, and it runs once", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hub-logs-")), dbPath = join(dir, "hub.db"), wt = await startStandIn();
  const from = "2026-01-01", env = { ...wt.env, ...FAST, WT_MISSED_FROM: from, DB_PATH: dbPath };
  let h1 = null, h2 = null, h3 = null;
  try {
    h1 = await startHub(env);
    const day = addDays(h1.today, -1), wk = weekStartOf(day);
    assert.equal((await h1.admin("/store/config/watchtower", "PUT", { data: { guardForms: GUARD_FORMS } })).status, 200);
    // LG10 was on Stand 5 yesterday as well, and sent nothing.
    const base = h1.docs.find((d) => d.collection === "weeks").data;
    const mine = { ...Object.values(base.entries)[0], id: 4100, date: day };
    const entries = { ...(wk === h1.week ? base.entries : {}), [`${day}|${mine.slotId}`]: mine };
    assert.equal((await h1.admin(`/store/weeks/${wk}`, "PUT", { data: { ...base, entries } })).status, 200);
    await quiet(h1);
    const cookie = h1.cookie, pid = h1.people.find((p) => p.lgNumber === "LG10").id;
    const at = (h) => ({
      admin: async (path, body) => { const r = await fetch(h.base + path, { method: body ? "POST" : "GET", headers: { cookie, "x-requested-with": "bps", "content-type": "application/json" }, body: body && JSON.stringify(body) }); return { status: r.status, body: await r.json() }; },
      guard: async (path) => { const r = await fetch(h.base + path, { headers: { "x-guard-id": "LG10", "x-access-pin": PIN, "x-requested-with": "bps", "x-forwarded-for": "10.8.0.2" } }); return { status: r.status, body: await r.json() }; }
    });
    const report = async (a) => (await a.admin(`/store/watchtower/log-report?pid=${pid}`)).body.days;
    const a1 = at(h1), before = (await a1.guard("/public/schedule?id=LG10")).body;
    assert.equal(before.trainingOn, true);
    assert.equal(before.wtToday.stand.due, true);
    assert.equal(before.wtToday.training.due, true);
    assert.deepEqual((await report(a1)).find((d) => d.d === day).need, { stand: "missed", training: "missed" });
    await h1.stop();

    // The live hub never ran this step; the new database of this test did, while it was still empty.
    const db = new DatabaseSync(dbPath);
    db.prepare("DELETE FROM app_docs WHERE collection = 'config' AND id = 'logcleanup'").run();
    db.close();

    h2 = await startAgain(dbPath, env);
    const a2 = at(h2), s = (await a2.guard("/public/schedule?id=LG10")).body;
    assert.equal(s.trainingOn, false);
    assert.equal(s.wtToday.training, undefined);
    assert.equal(s.wtToday.stand.due, false);
    assert.equal(s.wtToday.stand.off, true);
    assert.equal(s.wtToday.clean.on, true, "the Cleaning Log stays as it was");
    assert.equal((await a2.guard("/public/training?id=LG10")).status, 403);
    const form = await a2.guard("/public/watchtower/form?form=f-stand&id=LG10");
    assert.equal(form.status, 409, "Stand / Vehicle says to fill it out in Watchtower");
    assert.match(form.body.closed.text, /Fill it out in Watchtower itself/);
    assert.equal((await a2.guard("/public/watchtower/form?form=f-clean&id=LG10")).status, 200);
    const days = await report(a2);
    assert.deepEqual(days.find((d) => d.d === day).need, { stand: "missed", training: "missed" }, "yesterday still counts");
    assert.equal(days.find((d) => d.d === h1.today).need, undefined, "nothing is asked for today");
    assert.deepEqual(s.wtToday.missed, [{ date: day, kind: "stand" }]);

    // An admin switches Stand / Vehicle on again; what the page sends as "gaps" is not taken over.
    let sched = (await a2.admin("/store/watchtower/logsched")).body.sched;
    assert.equal(sched.checkout.on, true);
    sched.stand.on = true;
    sched.stand.gaps = [["2020-01-01", null]];
    sched = (await a2.admin("/store/watchtower/logsched", { sched })).body.sched;
    assert.equal(sched.stand.gaps, undefined);
    assert.equal((await a2.guard("/public/schedule?id=LG10")).body.wtToday.stand.due, true);
    assert.equal((await a2.guard("/public/watchtower/form?form=f-stand&id=LG10")).status, 200);
    await h2.stop();

    h3 = await startAgain(dbPath, env);
    assert.equal((await at(h3).guard("/public/schedule?id=LG10")).body.wtToday.stand.due, true, "a later start leaves the admin's choice alone");
  } finally {
    await h3?.stop(); await h2?.stop(); await h1?.stop(); await wt.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});
