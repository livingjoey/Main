// Every radio line the game can say has a recording. When this fails after a wording change, run tools/oncall-voices/build.py again.
// Run with: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { lines } from "../tools/oncall-voices/lines.mjs";

const at = (f) => new URL(`../oncall/${f}`, import.meta.url);
const said = new Function(`${readFileSync(at("voice-lines.js"), "utf8")}\nreturn VOICE_LINES;`)();
for (const [pack, list] of Object.entries(lines())) test(`the ${pack} lines are all recorded`, () => {
  const size = statSync(at(`voice-${pack}.bin`)).size;
  assert.ok(list.length > 20);
  for (const [role, text] of list) {
    const clip = said[pack][role]?.[text];
    assert.ok(clip, `not recorded: ${role} "${text}"`);
    assert.ok(clip[1] > 500 && clip[0] + clip[1] <= size, `outside the file: ${text}`);
  }
});
