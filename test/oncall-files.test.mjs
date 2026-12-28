// The On Call game is plain files the hub serves by name: a script a page asks for must be on that list, or the page breaks.
// Run with: npm test
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { startHub } from "./helpers.mjs";

let hub;
before(async () => { hub = await startHub(); });
after(async () => { await hub?.stop(); });

for (const [page, pack] of [["index.html", "game"], ["command.html", "command"], ["comms.html", "comms"]]) test(`every script and recording ${page} asks for is served`, async () => {
  const html = await (await fetch(`${hub.base}/oncall/${page}`)).text(), names = [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(names.includes("voice.js"));
  assert.ok(html.includes(`src="voice.js" data-pack="${pack}"`));
  assert.equal((await fetch(`${hub.base}/oncall/voice-${pack}.bin`)).status, 200);
  for (const n of names) {
    const r = await fetch(`${hub.base}/oncall/${n}`);
    assert.equal(r.status, 200, n);
    assert.match(r.headers.get("content-type"), /javascript/, n);
    await r.arrayBuffer();
  }
});
