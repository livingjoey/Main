// Files that leave the hub: CSV files (page and server), the PDFs' text, the Archive's .zip and the saved training files.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { inflateRawSync } from "node:zlib";
import { startHub, addDays, weekStartOf, PIN } from "./helpers.mjs";

const page = readFileSync(fileURLToPath(new URL("../index.html", import.meta.url)), "utf8");
// A piece of the page's own code between two markers, run here outside a browser. `give` names what it hands back.
function part(name, give, before = "") {
  const a = page.indexOf(`/*${name}-start*/`), b = page.indexOf(`/*${name}-end*/`);
  assert.ok(a > 0 && b > a, `the page has the ${name} part`);
  return new Function(`${before}\n${page.slice(a, b)}\nreturn { ${give} };`)();
}
// Reads a .zip from its list of files at the end.
function unzip(buf) {
  let end = buf.length - 22;
  while (end >= 0 && buf.readUInt32LE(end) !== 0x06054b50) end--;
  assert.ok(end >= 0, "the download is a .zip");
  const files = new Map();
  let at = buf.readUInt32LE(end + 16);
  for (let i = 0; i < buf.readUInt16LE(end + 10); i++) {
    const method = buf.readUInt16LE(at + 10), size = buf.readUInt32LE(at + 20), nl = buf.readUInt16LE(at + 28), xl = buf.readUInt16LE(at + 30), cl = buf.readUInt16LE(at + 32), off = buf.readUInt32LE(at + 42);
    const name = buf.toString("utf8", at + 46, at + 46 + nl), start = off + 30 + buf.readUInt16LE(off + 26) + buf.readUInt16LE(off + 28), body = buf.subarray(start, start + size);
    files.set(name, method === 8 ? inflateRawSync(body) : Buffer.from(body));
    at += 46 + nl + xl + cl;
  }
  return files;
}
// A CSV as rows of cells, the way a spreadsheet program reads it.
function cells(text) {
  const rows = [[]];
  for (const m of text.replace(/^\uFEFF/, "").matchAll(/(?:"((?:[^"]|"")*)"|([^,\r\n]*))(,|\r\n|$)/g)) {
    if (m[0] === "" && m.index >= text.length - 1) break;
    rows.at(-1).push(m[1] == null ? m[2] : m[1].replace(/""/g, '"'));
    if (m[3] === "\r\n") rows.push([]);
  }
  return rows.filter((r) => r.length > 1 || r[0]);
}
// What a spreadsheet program would take for a formula: it begins with = + - or @ and is neither a number nor a phone number.
const risky = (c) => /^\s*[=+\-@]/.test(c) && !/^[+-]?[\d.,]+%?$/.test(c) && !/^\+1 [\d ()-]+$/.test(c);

let hub;
before(async () => { hub = await startHub(); });
after(async () => { await hub?.stop(); });
const zip = async (query) => {
  const r = await fetch(`${hub.base}/store/archive/zip?${query}`, { headers: { cookie: hub.cookie, "x-requested-with": "bps" } });
  return { status: r.status, headers: r.headers, bytes: Buffer.from(await r.arrayBuffer()) };
};

// Typed text on the left, what the file must hold on the right.
const TYPED = [
  ["=1+1 beach clean", "'=1+1 beach clean"], ["=HYPERLINK(\"http://x.test\",\"a\")", "'=HYPERLINK(\"http://x.test\",\"a\")"], ["+SUM(1,2)", "'+SUM(1,2)"], ["-2+3*cmd|' /C calc'!A0", "'-2+3*cmd|' /C calc'!A0"],
  ["@SUM(1+1)", "'@SUM(1+1)"], [" =1+1", "' =1+1"], ["\t=1+1", "'\t=1+1"], ["- broken latch", "'- broken latch"], ["+1-386-555-0100", "'+1-386-555-0100"],
  ["-5", "-5"], ["+2.5", "+2.5"], ["-0.75", "-0.75"], ["-1,250.00", "-1,250.00"], ["12", "12"], ["2026-12-28", "2026-12-28"], ["12/28/2026", "12/28/2026"], ["0900-1700", "0900-1700"],
  ["386-555-0100", "386-555-0100"], ["(386) 555-0100", "(386) 555-0100"], ["+1 386 555 0100", "+1 386 555 0100"], ["+1 (386) 555-0100", "+1 (386) 555-0100"], ["Launch, =SUM(A1)", "Launch, =SUM(A1)"], ["", ""]
];
test("page: text that begins like a formula is plain text in every CSV, numbers, dates and phone numbers stay as they are", () => {
  const { dcCsv } = part("bps-csv", "dcCsv");
  assert.deepEqual(cells(dcCsv([["Note", "Hours"], ...TYPED.map(([t]) => [t, -2.5])])), [["Note", "Hours"], ...TYPED.map(([, w]) => [w, "-2.5"])]);
  // There is one CSV writer on the page: nothing else makes a CSV by hand.
  assert.equal(page.split('.join("\\r\\n")').length - 1, 1);
});
test("server: the same rule in the Archive's CSV files", async () => {
  const month = hub.today.slice(0, 7), at = new Date().toISOString();
  const entries = Object.fromEntries(TYPED.filter(([t]) => t).map(([text], i) => [`n${i}`, { id: `n${i}`, at: at.slice(0, 20) + String(100 + i) + "Z", by: "BEACH1", byName: "Test", text }]));
  assert.equal((await hub.admin(`/store/config/schedulenotes-${month}`, "PUT", { data: { entries } })).status, 200);
  const z = await zip(`range=month&key=${month}`);
  assert.equal(z.status, 200);
  const files = unzip(z.bytes), [head, ...rows] = cells(files.get("schedules/schedule-notes.csv").toString("utf8"));
  assert.deepEqual(rows.map((r) => r[head.indexOf("text")]).sort(), TYPED.filter(([t]) => t).map(([, w]) => w).sort());
  for (const [name, data] of files) if (name.endsWith(".csv")) assert.deepEqual(cells(data.toString("utf8")).flat().filter(risky), [], name);
});

test("PDFs: signs are written out and emoji are left out, never a question mark in their place", () => {
  const { wr } = part("bps-pdftext", "wr", `var ${/c1=new Set\("[^"]*"\)/.exec(page)[0]};`);
  for (const [typed, printed] of [
    ["CPR \u2265 2 rounds \u{1F691}", "CPR >= 2 rounds "], ["it\u2019s cold, water \u2264 60\xB0", "it\u2019s cold, water <= 60\xB0"], ["it\u02BCs 5\u2032 deep", "it\u2019s 5' deep"], ["Beach \u{1F30A} clean", "Beach clean"],
    ["\u26A0\uFE0F Red tide", "! Red tide"], ["Radios \u2713, keys \u2717", "Radios OK, keys X"], ["Radios \u2192 channel 3", "Radios -> channel 3"], ["5\u22122 = 3", "5-2 = 3"], ["\u25CF gloves\r\n\u25AA bags", "\u2022 gloves \u2022 bags"],
    ["\u{1F468}\u200D\u{1F692} \u{1F1FA}\u{1F1F8} \u{1F44D}\u{1F3FD} done", " done"], ["1\uFE0F\u20E3 first", "1 first"], ["Pe\xF1a, Jose\u0301, Novakovi\u0107, \u0141uk", "Pe\xF1a, Jos\xE9, Novakovic, Luk"], ["\u2153 mile, 20\u2103", "1/3 mile, 20\xB0C"],
    ["\u201CLaunch\u201D \u2013 0900\u20141000 \u2022 done\u2026 \u20AC5", "\u201CLaunch\u201D \u2013 0900\u20141000 \u2022 done\u2026 \u20AC5"], ["What time?", "What time?"], ["\uAC00 \u6D77", "? ?"], ["a  b", "a  b"], ["one\ntwo\tthree", "one two three"], ["", ""]
  ]) { assert.equal(wr(typed), printed); assert.equal(wr(printed), printed, "cleaning it twice changes nothing"); }
  assert.deepEqual([wr(null), wr(undefined), wr(5)], ["", "", "5"]);
});
test("reports say 1 person, 1 shift and 1 scheduled day", () => {
  assert.doesNotMatch(page, /\$\{rs\.length\} people/);
  assert.doesNotMatch(page, /shifts\} shifts worked/);
});

test("Archive: day notes and training (TR) from the Schedule have their own CSV, also in a month that was saved before", async () => {
  const month = hub.today.slice(0, 7), week = (await hub.admin("/store/snapshot")).body.docs.find((d) => d.collection === "weeks" && d.id === hub.week).data;
  const other = hub.today === hub.week ? addDays(hub.week, 1) : hub.week;
  assert.equal((await hub.admin(`/store/weeks/${hub.week}`, "PUT", { data: { ...week, notes: { [hub.today]: "Beach clean 0900", [other]: "  " }, training: { [hub.today]: "=CPR, bring fins" } } })).status, 200);
  const rows = async (query) => { const f = unzip((await zip(query)).bytes); return { rows: cells(f.get("schedules/day-notes.csv").toString("utf8")), json: JSON.parse(f.get("data.json")), readme: f.get("README.txt").toString("utf8") }; };
  const want = [["date", "week", "published", "note", "training"], [hub.today, hub.week, "yes", "Beach clean 0900", "'=CPR, bring fins"]];
  const m = await rows(`range=month&key=${month}`);
  assert.deepEqual(m.rows, want);
  assert.equal(m.json.data.dayNotes[0].training, "=CPR, bring fins");
  assert.match(m.readme, /schedules\/day-notes\.csv/);
  assert.deepEqual((await rows(`range=week&key=${hub.week}`)).rows, want);
  // A month that is over and saved keeps the notes it had when it was saved.
  const past = addDays(`${month}-01`, -16), pw = weekStartOf(past), pm = past.slice(0, 7), put = (note) => hub.admin(`/store/weeks/${pw}`, "PUT", { data: { status: "draft", entries: {}, dayStatus: {}, slotCounts: {}, notes: { [past]: note } } });
  assert.equal((await put("Jr. guard camp")).status, 200);
  assert.equal((await hub.admin(`/store/archive/save?month=${pm}`, "POST")).status, 200);
  assert.equal((await put("typed later")).status, 200);
  assert.deepEqual((await rows(`range=month&key=${pm}`)).rows[1], [past, pw, "no", "Jr. guard camp", ""]);
  // Another kind of data only: the file is not there.
  assert.equal(unzip((await zip(`range=month&key=${month}&sets=daily`)).bytes).has("schedules/day-notes.csv"), false);
});

test("monthly training files: not saved by themselves before the month's last week is over, and they can be saved again", async () => {
  const send = async (month, text, auto) => {
    const r = await fetch(`${hub.base}/store/training-report?month=${month}&kind=physical&fmt=pdf${auto ? "&auto=1" : ""}`, { method: "POST", headers: { cookie: hub.cookie, "x-requested-with": "bps", "content-type": "application/octet-stream" }, body: "%PDF-" + text });
    return r.status;
  };
  const read = async (month) => { const r = await fetch(`${hub.base}/store/training-report/${month}/physical.pdf`, { headers: { cookie: hub.cookie } }); return r.status === 200 ? r.text() : r.status; };
  const now = hub.today.slice(0, 7);
  assert.equal(await send(now, "too early", true), 409);
  assert.equal(await read(now), 404);
  // The month before the last one is over for sure, whatever today is.
  const done = addDays(`${addDays(`${now}-01`, -1).slice(0, 7)}-01`, -1).slice(0, 7);
  assert.equal(await send(done, "first", true), 200);
  assert.equal(await send(done, "by itself again", true), 409);
  assert.equal(await read(done), "%PDF-first");
  assert.equal(await send(done, "saved again", false), 200);
  assert.equal(await read(done), "%PDF-saved again");
  const row = (await hub.admin("/store/training-reports")).body.reports.find((r) => r.month === done);
  assert.deepEqual([row.auto, row.by], [false, "BEACH1"]);
});

test("a very large Archive is refused before it is loaded, with a clear sentence and the next smaller range", async () => {
  const h = await startHub({ ARCHIVE_ZIP_MAX: "5000" });
  try {
    const month = h.today.slice(0, 7), year = month.slice(0, 4), pdf = "%PDF-" + "x".repeat(6000);
    const get = async (query) => { const r = await fetch(`${h.base}/store/archive/zip?${query}`, { headers: { cookie: h.cookie } }); return r.status === 200 ? unzip(Buffer.from(await r.arrayBuffer())) : { status: r.status, ...await r.json() }; };
    // Small enough: one .zip with everything.
    assert.ok((await get("range=all")).has(`${month}/schedules/weeks.csv`));
    assert.equal((await fetch(`${h.base}/store/month-report?month=${month}`, { method: "POST", headers: { cookie: h.cookie, "x-requested-with": "bps", "content-type": "application/pdf" }, body: pdf })).status, 200);
    // The status alone first: comparing a whole .zip with an answer takes all the memory.
    assert.equal((await fetch(`${h.base}/store/archive/zip?range=all`, { headers: { cookie: h.cookie } })).status, 413);
    assert.deepEqual(await get("range=all"), { status: 413, error: "Everything together is too large for one download. Download it one year at a time.", instead: "year" });
    assert.deepEqual(await get(`range=year&key=${year}`), { status: 413, error: `Year ${year} is too large for one download. Download it one month at a time.`, instead: "month" });
    // Without the kind of data that holds the PDFs it is small again, and a month always comes.
    assert.ok((await get("range=all&sets=daily")).has(`${month}/daily-changes.csv`));
    assert.ok((await get(`range=month&key=${month}`)).has("schedules/weeks.csv"));
  } finally { await h.stop(); }
});

test("page: the day of a stored time is the beach's day, also in the evening", () => {
  const { llAt } = part("bps-day", "llAt", /function ll\(e=new Date,t="America\/New_York"\)\{.*?\.format\(e\)\}/.exec(page)[0]);
  for (const [stored, day] of [["2026-12-28 04:13:47", "2026-12-27"], ["2026-12-28T04:17:00.000Z", "2026-12-27"], ["2026-12-28T05:00:00.000Z", "2026-12-28"], ["2026-07-05 03:59:59", "2026-07-04"], ["2026-07-05 04:00:00", "2026-07-05"], ["2027-01-01 02:00:00", "2026-12-31"], ["", ""], [null, ""]]) assert.equal(llAt(stored), day, String(stored));
  assert.doesNotMatch(page, /\.(at|answeredAt)\.slice\(0,10\)/);
});
test("Archive: README.txt says in beach time when it was made and what the clock times are", async () => {
  const text = unzip((await zip(`range=month&key=${hub.today.slice(0, 7)}`)).bytes).get("README.txt").toString("utf8"), made = /Made: (.+)/.exec(text)[1].trim();
  const said = new Date(`${made.replace(/\u202F/g, " ")} UTC`), beach = new Date(new Date().toLocaleString("en-US", { timeZone: "America/New_York" }) + " UTC");
  assert.ok(Math.abs(said - beach) < 2 * 6e4, `made ${made}`);
  assert.match(text, /beach days\. Clock times such as at, asked and answered are in UTC/);
});

test("week grid PDF: the names are a readable list, everybody once, on as many pages as it takes", () => {
  const { bpNameList, bpNamePages } = part("bps-names", "bpNameList, bpNamePages", "let Ge = 30, V = {}, yr = (a, b) => a.localeCompare(b, void 0, { numeric: true });");
  const people = new Map(Array.from({ length: 130 }, (_, i) => [i, { id: i, lgNumber: `LG${i + 1}`, name: i === 7 ? "" : `Guard Number ${i + 1}`, active: i !== 20 && i !== 21 }]));
  const view = { days: [{ date: "2026-12-28", assignments: [{ slots: [{ entry: { personnelId: 20 } }, { entry: null }] }] }, { date: "2026-12-29", assignments: [{ slots: [{ entry: { personnelId: 21 } }] }] }] };
  const list = bpNameList(view, { personnel: people }, ["2026-12-28"]);
  assert.equal(list.length, 129); // LG21 has left but is on this day; LG22 has left and is only on a day that is not printed
  assert.deepEqual(list.slice(0, 3).map((p) => p.lgNumber), ["LG1", "LG2", "LG3"]);
  const out = [], g = { width: 792, height: 612, fonts: {}, pages: 0, newPage() { this.pages++; this.page = this.pages; this.y = 540; }, chipWidth: () => 30, chip(page, id, color, x, y) { out.push({ page, id, x, y }); }, fit: (t) => t, text(page, t, x, y, size) { if (t !== "Names") { assert.ok(size >= 9, "type to read on paper"); out.at(-1).name = t; assert.ok(y > 40 && x < 792 - 30); } } };
  bpNamePages(g, list);
  assert.deepEqual(out.map((o) => o.id), list.map((p) => p.lgNumber));
  assert.equal(out[7].name, "\u2014");
  assert.equal(new Set(out.map((o) => `${o.page}|${o.x}|${o.y}`)).size, 129, "no two on the same spot");
  assert.equal(g.pages, 1);
  g.pages = 0; g.width = 612; out.length = 0; bpNamePages(g, list);
  assert.equal(g.pages, 2); assert.equal(out.length, 129);
});
