// A lifeguard's working day on a phone: Back in a window with typed text.
// Run with: node --test test/guard-day.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const page = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const cut = (from, to) => { const a = page.indexOf(from), b = page.indexOf(to, a); assert.ok(a > 0 && b > a, from); return page.slice(a, b); };

// ---------- the phone's Back button with something typed or picked ----------
test("Back in a training sheet with typed text asks before it closes", () => {
  const sheet = cut("function tlSkill(root,kid){", "\nfunction tlSkRefresh(");
  let asked = null, closer = null;
  const box = { firstElementChild: { sheet: true }, querySelectorAll: () => [], querySelector: () => null };
  const line = sheet.match(/bpsBack\(box,[^;]*;/)[0];
  new Function("box", "bpsBack", "bpsBackAsk", "close", line)(box, (el, f) => { assert.equal(el, box); closer = f; }, (el, close) => { asked = el; return () => "asks"; }, () => "closes");
  assert.equal(asked, box.firstElementChild);
  assert.equal(closer(), "asks");
});

test("a note that is not sent yet is still there when the task is opened again", () => {
  const task = { id: "t1", note: "" }, other = { id: "t2", note: "" }, S = { lg: "LG10", sel: null, note: "" };
  let typed;
  const ov = { addEventListener: (type, fn) => { if (type === "input") typed = fn; } };
  new Function("ov", "S", cut('  ov.addEventListener("input",e=>{if(e.target.id==="gt-note")', "\n"))(ov, S);
  const pick = new Function("S", "get", "draw", "api", `${cut("function pick(id){S.sel=id;", "\n")}; return pick`)(S, (id) => [task, other].find((t) => t.id === id), () => {}, async () => {});
  pick("t1");
  typed({ target: { id: "gt-note", value: "Ramp was full of shells" } });
  pick("t2");
  assert.equal(S.note, "");
  pick("t1");
  assert.equal(S.note, "Ramp was full of shells");
  S.lg = "LG11"; // somebody else on the same phone
  pick("t1");
  assert.equal(S.note, "");
});
