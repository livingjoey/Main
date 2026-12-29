// Windows, drawers and messages of the page (index.html) keep out of each other's way.
// These rules live in the page's own styles and scripts, so the tests read the page file itself.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const page = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const block = (id) => {
  const m = new RegExp(`<(script|style) id="${id}">([\\s\\S]*?)</\\1>`).exec(page);
  assert.ok(m, `the page has a block with id ${id}`);
  return m[2];
};

test("Melvin's drawer is a dialog only while it is open", () => {
  const ai = block("ai-js");
  const build = ai.slice(ai.indexOf("function build()"), ai.indexOf("document.body.appendChild(d)"));
  assert.ok(!/setAttribute\("role",\s*"dialog"\)/.test(build), "the drawer is not marked as a dialog when it is built (it is built closed)");
  const open = ai.slice(ai.indexOf("async function open()"), ai.indexOf("function close()"));
  assert.match(open, /S\.el\.setAttribute\("role",\s*"dialog"\)/, "opening marks it as a dialog");
  const close = ai.slice(ai.indexOf("function close()"), ai.indexOf("function mount()"));
  assert.match(close, /S\.el\.removeAttribute\("role"\)/, "closing takes the mark away, so live refresh and the Refresh bar stop waiting");
});

// Every z-index written in the page's style blocks, as [number, the rule's selector].
function layers() {
  const out = [];
  for (const m of page.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)) {
    for (const r of m[1].matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const z = /(?:^|;|\s)z-index\s*:\s*(-?\d+)/.exec(r[2]);
      if (z) out.push([Number(z[1]), r[1].replace(/\/\*[\s\S]*?\*\//g, "").trim()]);
    }
  }
  return out;
}
const layerOf = (sel) => {
  const hit = layers().filter(([, s]) => s.split(",").some((x) => x.trim() === sel));
  assert.equal(hit.length, 1, `exactly one rule gives ${sel} its layer`);
  return hit[0][0];
};

test("messages are the top layer: the hub's messages, then the Refresh bar, above every window", () => {
  const toasts = layerOf("#toasts"), bar = layerOf(".av-bar");
  const rest = layers().filter(([, s]) => !/^(#toasts|\.av-bar)$/.test(s));
  const top = Math.max(...rest.map(([z]) => z));
  assert.ok(bar > top, `the Refresh bar (${bar}) is above every window and drawer (highest is ${top})`);
  assert.ok(toasts > bar, `a message (${toasts}) is above the Refresh bar (${bar})`);
});

test("messages are kept on the visible part of a page that is wider than the phone", () => {
  assert.match(page, /#toasts \{[^}]*right: calc\([^;]*var\(--glass-r, 0px\)\)[^}]*bottom: calc\([^;]*var\(--glass-b, 0px\)[^;]*\)/, "the message stack adds the measured offsets");
  assert.match(page, /\.av-bar\{[^}]*left:calc\(50% - var\(--glass-r,0px\)\/2\)[^}]*bottom:calc\([^;]*var\(--glass-b,0px\)\)/, "the Refresh bar adds the measured offsets");
  assert.match(page, /function X\(e,t="ok"\)\{bpsGlass\(\);/, "every message measures first");
  assert.match(page, /#toasts \{[^}]*pointer-events: none;/, "a message never swallows a tap meant for the button under it");
});

test("a window opens on top of the drawer or card it was opened from", () => {
  const modal = layerOf("#modal");
  for (const drawer of [".kit-scrim", ".kit-drawer", ".ai-drawer", ".ag"]) {
    assert.ok(modal > layerOf(drawer), `#modal (${modal}) is above ${drawer} (${layerOf(drawer)})`);
  }
  assert.ok(modal < layerOf("#toasts"), "and still below the messages");
});

test("Escape closes only the top-most box of the Stand changes window", () => {
  const i = page.indexOf("/* Escape closes only the top-most box of the Stand changes window.");
  assert.ok(i > 0, "the Stand changes window has its own Escape listener");
  const own = page.slice(i, page.indexOf("/* Joey 2026-12-18: keep Stand changes open.", i));
  assert.match(own, /if \(dcState\.pending\) dcState\.pending = null;\s*else if \(wdc\.closing\) wdc\.closing = null;\s*else return;/, "an open inner box is closed first; with none open the key is left alone");
  assert.match(own, /e\.stopImmediatePropagation\(\);[\s\S]*\}, true\);/, "it listens on the way down and keeps the key from the window itself");
});

test("Melvin closes on Escape only when no other window is open", () => {
  const ai = block("ai-js");
  assert.match(ai, /if \(e\.key !== "Escape" \|\| !d\.classList\.contains\("open"\)\) return;\s*if \(!\[\.\.\.document\.querySelectorAll\(\x27\[role="dialog"\]\x27\)\]\.some\(\(x\) => x !== d && x\.getClientRects\(\)\.length\)\) close\(\);\s*\}, true\);/);
});

test("on a dark device, Maintenance group titles and Watchtower Overview names use the hub's own dark colours", () => {
  // The helper colours exist only in the hub's two dark blocks, so a light screen keeps the old colour (the fallback).
  for (const name of ["--dk-soft: var(--surface2)", "--dk-ink: var(--ink)", "--dk-muted: var(--muted)", "--dk-onaccent: #08111b"]) {
    assert.equal(page.split(name).length - 1, 2, `${name} is set in the two dark blocks and nowhere else`);
  }
  const light = page.slice(page.indexOf(":root {"), page.indexOf("@media (prefers-color-scheme: dark) {"));
  assert.ok(!light.includes("--dk-"), "the light colours do not define them");
  assert.match(page, /\.fl-gh \{[^}]*background: var\(--dk-soft, #f8fafc\);/, "Maintenance group bar: dark surface on a dark device, the old colour otherwise");
  assert.match(page, /\.wo-g b\{[^}]*color:var\(--dk-ink,#0f1d3a\)\}/, "Watchtower Overview name");
  assert.match(page, /\.wo-g small\{[^}]*color:var\(--dk-muted,#64748b\)\}/, "Watchtower Overview unit line");
  // every use carries the old light colour as its fallback
  for (const m of page.matchAll(/var\(--dk-[a-z]+(.)/g)) assert.equal(m[1], ",", "a --dk- colour is never used without a fallback");
});

test("the Google Fonts stylesheet cannot hold up the page", () => {
  const links = [...page.matchAll(/<link\b[^>]*rel="stylesheet"[^>]*>/g)].map((m) => m[0]);
  const outside = links.filter((l) => /href="https?:\/\//.test(l));
  assert.equal(outside.length, 1, "one stylesheet comes from another site (the fonts)");
  assert.match(outside[0], /href="https:\/\/fonts\.googleapis\.com\/css2\?[^"]*display=swap"/, "it is the fonts stylesheet, and text shows in the fallback font meanwhile");
  assert.match(outside[0], /\smedia="print"\s/, "it is fetched without the page waiting for it");
  assert.match(outside[0], /\sonload="this\.onload=null;this\.media='all'"/, "and switched on once it has arrived");
});

test("the Close without saving? box of the quiz window is hidden until it is needed", () => {
  assert.match(page, /<div id="mdt-disc" class="cr-ask" role="alert" hidden>/, "the box starts with the hidden attribute");
  assert.match(page, /\.cr-ask\{[^}]*display:flex[^}]*\}\.cr-ask\[hidden\]\{display:none\}/, "and the hidden attribute wins over the box's own display rule");
});

test("Today's View takes today from the beach's day, not from the device's clock", () => {
  assert.match(page, /function tvLocalToday\(\)\{return ll\(\)\}/);
  assert.match(page, /function ll\(e=new Date,t="America\/New_York"\)/, "ll() is the beach's day");
});

test("on a phone the Refresh bar sits above the Projects buttons, not on them", () => {
  const fab = /@media \(max-width:760px\)\{\.pj-fabg\{position:fixed;right:84px;bottom:calc\((\d+)px \+ env\(safe-area-inset-bottom\) \+ var\(--mnu-h, 0px\)\);height:(\d+)px/.exec(page);
  assert.ok(fab, "the Assign to Guard button is pinned to the bottom on phones, above the menu bar");
  const bar = /@media \(max-width:760px\)\{body:has\(\.pj-fabg\) \.av-bar\{bottom:calc\((\d+)px \+ env\(safe-area-inset-bottom\) \+ var\(--mnu-h, 0px\) \+ var\(--glass-b,0px\)\)\}\}/.exec(block("av-css"));
  assert.ok(bar, "the bar has its own place while that button is on the page");
  assert.ok(Number(bar[1]) >= Number(fab[1]) + Number(fab[2]), `the bar starts above the button (${bar[1]} >= ${fab[1]} + ${fab[2]})`);
});

test("the Missed log notice waits while a window is open", () => {
  const i = page.indexOf("function dlMissed(){");
  assert.ok(i > 0);
  const body = page.slice(i, page.indexOf("Ke(", i));
  assert.match(body, /^function dlMissed\(\)\{if\(dlMissOpen\)return;(\/\*[^*]*\*\/)?if\(!D\("#modal"\)\.hidden\)return;/, "it leaves an open window (a log form) alone and tries again later");
});
