// The admin pages are told how full the hub's disk is, but only once it matters.
import { test } from "node:test";
import assert from "node:assert/strict";
import { startHub } from "./helpers.mjs";

for (const [pct, warns] of [["0.001", true], ["101", false]]) test(`the hub's disk: ${warns ? "over the limit the admin pages hear how full it is" : "below the limit nothing is said"}`, async () => {
  const h = await startHub({ DISK_WARN_PCT: pct });
  try {
    const r = await h.admin("/store/changes?since=0");
    assert.equal(r.status, 200);
    assert.ok(r.body.docs.length && r.body.seq, "the changes themselves are as always");
    if (warns) assert.ok(Number.isInteger(r.body.full) && r.body.full >= 0 && r.body.full <= 100, `full: ${r.body.full}`);
    else assert.equal("full" in r.body, false);
  } finally { await h.stop(); }
});
