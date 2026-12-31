// Skipping the welcome animation.
// Run with: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";

const page = readFileSync(new URL("../index.html", import.meta.url), "utf8");

// ---------- One tap skips the welcome animation ----------

// The page's own player, with a clock and a stand-in for the few things of the browser it uses.
function welcome({ look = "Original", replay = false, slow = false } = {}) {
  const a = page.indexOf("function gpWelcome(id,replay){"), b = page.indexOf("window.gpWelcome=gpWelcome;");
  assert.ok(a > 0 && b > a, "the page has the welcome player");
  let now = 1000, timers = [];
  const on = {}, keys = new Set(), cls = new Set(), started = [];
  const ov = { style: {}, classList: { add: (c) => cls.add(c) }, setAttribute() {}, querySelectorAll: () => [{ decode: () => slow ? new Promise(() => {}) : Promise.resolve() }], addEventListener: (t, f) => { on[t] = f; }, remove() { ov.gone = true; } };
  const box = {
    document: { createElement: () => ov, body: { append() {} } }, window: {}, gpEmblem: () => "", esc: String, matchMedia: () => ({ matches: false }),
    Date: { now: () => now }, setTimeout: (f, ms) => timers.push({ f, at: now + ms }), Promise,
    addEventListener: (t, f) => keys.add(f), removeEventListener: (t, f) => keys.delete(f)
  };
  if (look === "Christmas") box.window.xmasWelcome = { on: () => true, dress() {}, start: () => started.push(now) };
  vm.runInNewContext(`${page.slice(a, b)}; this.play = gpWelcome;`, box);
  box.play("LG10", replay);
  const go = async (ms) => { for (const end = now + ms; ;) { await new Promise((r) => setImmediate(r)); const t = timers.filter((x) => x.at <= end).sort((x, y) => x.at - y.at)[0]; if (!t) { now = end; return; } timers.splice(timers.indexOf(t), 1); now = t.at; t.f(); } };
  const key = (k, repeat = false) => { let stopped = false; const e = { key: k, repeat, preventDefault() {}, stopImmediatePropagation() { stopped = true; } }; for (const f of [...keys]) f(e); return stopped ? "kept" : "to the page"; };
  return { ov, cls, on, go, key, started, ended: () => cls.has("out") };
}

test("one tap skips the welcome, in both looks, also while its pictures are still loading", async () => {
  assert.match(page, /\.gp-wb\.out\{[^}]*pointer-events:none/, "while it fades, taps go to the page");
  for (const look of ["Original", "Christmas"]) for (const slow of [false, true]) for (const replay of [false, true]) {
    const w = welcome({ look, slow, replay });
    await w.go(300);
    assert.equal(w.cls.has("go"), !slow, "playing, unless its pictures are still loading");
    assert.equal(w.ended(), false);
    w.on.pointerdown?.();
    assert.equal(w.ended(), false, "not on the first touch: the rest of the tap would press the page underneath");
    w.on.click();
    assert.equal(w.ended(), true, "one tap ends it");
    await w.go(300); w.on.click();
    assert.equal(w.ov.style.pointerEvents, "auto", "the second tap of a double tap presses nothing underneath either");
    await w.go(100);
    assert.equal(w.ov.style.pointerEvents, "", "after that taps go to the page, though it is still fading"); assert.ok(!w.ov.gone);
    await w.go(300);
    assert.equal(w.ov.gone, true);
    const n = w.started.length; await w.go(9000);
    assert.deepEqual([w.started.length, w.cls.has("go")], [n, !slow], "it does not start after it was skipped");
  }
});

test("Escape and Enter skip the welcome too, and press nothing underneath", async () => {
  for (const k of ["Escape", "Enter"]) {
    const w = welcome();
    await w.go(300);
    assert.equal(w.key("a"), "to the page"); assert.equal(w.ended(), false, "no other key");
    assert.equal(w.key(k, true), "kept"); assert.equal(w.ended(), false, "a key that was already down when it began does not skip it");
    assert.equal(w.key(k), "kept"); assert.equal(w.ended(), true);
    assert.equal(w.key(k, true), "kept", "held down, it does not press the page");
    assert.equal(w.key(k), "to the page", "the next press does");
  }
});

test("untouched, the welcome ends by itself; a finger that is down at that moment is waited for", async () => {
  const w = welcome();
  await w.go(5200); assert.equal(w.ended(), false);
  await w.go(200); assert.equal(w.ended(), true);
  assert.equal(w.key("Enter"), "to the page");
  const f = welcome();
  await f.go(5200); f.on.pointerdown(); await f.go(400);
  assert.equal(f.ended(), false, "the tap still belongs to the welcome");
  await f.go(1000); assert.equal(f.ended(), true, "and it never stays");
});
