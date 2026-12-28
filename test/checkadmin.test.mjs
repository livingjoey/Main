// Stand changes: a guard can be logged Sick, Out or Extra time once a day, also when two admins press the button at the
// same moment (the Timecard counted two sick days before). Runs the page's own code against a real private hub.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { startHub } from "./helpers.mjs";

const page = readFileSync(fileURLToPath(new URL("../index.html", import.meta.url)), "utf8");
const cut = (a, b) => { const i = page.indexOf(a), j = page.indexOf(b, i); assert.ok(i > 0 && j > i, `${a} ... ${b} is in the page`); return page.slice(i, j); };
const src = [
  cut("function dcLg(c)", "\n"), cut("async function dcSave(ws,id,val)", "/* keep = put the guard back but keep the log"),
  cut("async function dcSaveRaw(", "\nfunction dcOpen("), cut("function wdcRaw(ws)", "\n"), cut("async function wdcCommit(", "\n")
].join("\n");
const plain = (v) => JSON.parse(JSON.stringify(v));
class xe extends Error {}
let hub, ids = 0;
before(async () => { hub = await startHub(); });
after(async () => { await hub?.stop(); });

const read = async () => { const d = (await hub.admin("/store/snapshot")).body.docs.find((x) => x.collection === "weeks" && x.id === hub.week); return { seq: d.seq, data: d.data }; };
// One admin's page. It hears what is new only when it asks (fresh) or when the hub refuses its save, as the real one does.
async function admin(name, { pause = async () => {} } = {}) {
  const P = { rawWeeks: new Map(), weeks: new Map(), personnel: new Map(hub.people.map((p) => [p.id, p])) };
  let seq = 0;
  const hear = (r) => { seq = r.seq; P.rawWeeks.set(hub.week, r.data); P.weeks.set(hub.week, r.data); };
  hear(await read());
  const box = {
    P, xe, console, wdc: {}, Q: () => name, Et: () => hub.today, De: () => `n${++ids}`, Yr: plain, Lv: () => ({ by: name, at: new Date().toISOString() }),
    Mt: async (f) => { await f(); }, bpsSeqOf: () => seq, bpwFresh: async () => { hear(await read()); await pause(); },
    dcDayLabel: (d) => d, dcOffNames: () => ["Stand 1"], dcJoin: (l) => l.join(" and "), wdcOffClear() {}, dcGiveBack() {}, wdcIssues: () => [], ne() {}, X() {}, wdcUI() {},
    at: { doc: (key) => ({ update: async (data, opt) => {
      const r = await hub.admin(`/store/${key}`, "PATCH", { data, ...(opt ?? {}) });
      if (r.status === 409) { hear({ seq: r.body.seq, data: r.body.data }); throw Object.assign(new Error("refused"), { stale: true, body: r.body }); }
      assert.equal(r.status, 200, JSON.stringify(r.body)); hear(await read());
    } }) }
  };
  vm.runInNewContext(src, box);
  const log = (kind, personnelId, more = {}) => { const c = { id: box.De(), kind, date: hub.today, personnelId, whole: true, hours: 8, by: name, ...more }; return box.dcSave(hub.week, c.id, c).then(() => "saved", (e) => e.message); };
  return { log };
}
const logged = async (pid) => Object.values((await read()).data.dailyChanges ?? {}).filter((c) => c?.personnelId === pid);
const posted = async (pid) => Object.values((await read()).data.entries).filter((e) => e?.personnelId === pid).length;

test("two admins log the same sick call at the same moment: one entry, and the second admin is told who has it", async () => {
  // Both pages have asked the hub what is new before either of them saves: the closest two presses can be.
  let here = 0, open; const both = new Promise((r) => (open = r)), pause = async () => { if (++here === 2) open(); await both; };
  const [a, b] = [await admin("BEACH1", { pause }), await admin("BEACH2", { pause })];
  const said = await Promise.all([a.log("sick", 1020), b.log("sick", 1020)]);
  assert.equal((await logged(1020)).length, 1, "one sick entry");
  assert.equal(said.filter((s) => s === "saved").length, 1, JSON.stringify(said));
  assert.match(said.find((s) => s !== "saved"), new RegExp(`^BEACH[12] already logged LG20 for ${hub.today}\\. Nothing was added\\.$`));
  assert.equal(await posted(1020), 0, "off the stand");
});

test("a page that has not heard yet: a sick call on top of an Out entry adds nothing", async () => {
  const [a, b] = [await admin("BEACH1"), await admin("BEACH2")];
  assert.equal(await a.log("out", 1010, { reason: "No call / No show" }), "saved");
  assert.match(await b.log("sick", 1010), /^BEACH1 already logged LG10 for /);
  assert.deepEqual((await logged(1010)).map((c) => c.kind), ["out"]);
});

test("someone else changes the week in that moment: the entry is still saved, and their change stays", async () => {
  let did = false;
  const a = await admin("BEACH1", { pause: async () => { if (did) return; did = true; assert.equal((await hub.admin(`/store/weeks/${hub.week}`, "PATCH", { data: { notes: { [hub.today]: "Red flag" } } })).status, 200); } });
  assert.equal(await a.log("extra", 1030, { whole: false, hours: 2 }), "saved");
  assert.equal((await logged(1030)).length, 1);
  assert.equal((await read()).data.notes[hub.today], "Red flag");
});
