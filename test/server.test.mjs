// What the server does for the whole patrol at once: the Protocols book, the read-only key, alerts.
// Run with: npm test
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import vm from "node:vm";
import { createECDH, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { DatabaseSync } from "node:sqlite";
import { startHub, PIN, addDays } from "./helpers.mjs";
import { sleep } from "./again.mjs";

const server = readFileSync(new URL("../server.mjs", import.meta.url), "utf8");
// The text of one top-level function or arrow function of the hub's own code (what comes before it is a bundled library).
const hubCode = server.slice(server.indexOf("\n// src/server.ts"));
const fnSrc = (name) => { const m = new RegExp(`\\n(?:async )?function ${name}\\(`).exec(hubCode); if (m) return hubCode.slice(m.index, hubCode.indexOf("\n}\n", m.index) + 3); const i = hubCode.indexOf(`\nvar ${name} = `); assert.ok(i >= 0, `${name} is in server.mjs`); return hubCode.slice(i, hubCode.indexOf("\n", i + 1)); };

const pdfLib = await import("@cantoo/pdf-lib").catch(() => null);   // comes with npm install

// ---------- 1. The Protocols book: a room full of guards shares one opening ----------

test("a room full of guards who open the Protocols book at the same moment share one opening of the PDF", { skip: !pdfLib && "the PDF library is not installed here (npm install)" }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "hub-book-")), marks = join(dir, "opened");
  const h = await startHub({ NODE_OPTIONS: `--import ${new URL("./server-count.mjs", import.meta.url).href}`, PDF_OPEN_FILE: marks });
  const opened = () => existsSync(marks) ? readFileSync(marks, "utf8").length : 0;
  try {
    const upload = async (name, pages) => {
      const pdf = await pdfLib.PDFDocument.create();
      for (let i = 0; i < pages; i++) pdf.addPage([612, 792]).drawText(`${name}, page ${i + 1}`, { x: 50, y: 700, size: 20 });
      const r = await fetch(`${h.base}/store/protocols/upload?name=${name}.pdf&hold=1`, { method: "POST", headers: { cookie: h.cookie, "x-requested-with": "bps", "content-type": "application/pdf" }, body: await pdf.save() });
      assert.equal(r.status, 200, await r.clone().text());
    };
    await upload("Book", 12);
    await upload("Update", 9);
    const room = (n) => Array.from({ length: n }, (_, i) => ["LG10", "LG20", "LG30", "B1", "B2"][i % 5]);
    for (const lg of room(5)) await h.guard(`/public/schedule?id=${lg}`, lg, PIN);   // everybody is signed in
    const map = (lg, doc = "") => h.guard(`/public/protocols/book${doc && `?doc=${doc}`}`, lg, PIN);

    // 30 at once, before anybody has it open.
    let from = opened();
    const first = await Promise.all(room(30).map((lg) => map(lg)));
    for (const r of first) assert.deepEqual([r.status, r.body.sizes?.length], [200, 9], "the newest book, with all its pages");
    assert.equal(opened() - from, 1, "opened once for all 30");
    const [update, book] = first[0].body.docs.map((d) => d.id);

    // Two PDFs asked for at the same moment, half the room each: one opening each, and everybody gets the pages they asked for.
    from = opened();
    const pages = await Promise.all(room(30).map((lg, i) => h.guard(`/public/protocols/book?doc=${i % 2 ? book : update}&from=${1 + i % 8}&to=${1 + i % 8}`, lg, PIN)));
    for (const r of pages) assert.equal(r.status, 200);
    assert.ok(opened() - from <= 2, `one opening for each PDF at most, not ${opened() - from}`);

    // An opening that fails is not kept: everybody who waited hears about it, and the next one to ask opens it again.
    const other = (await map("LG10", book)).body.doc === book ? update : book;
    await map("LG10", book);
    await h.guard(`/public/protocols/book?doc=${book}&from=1&to=1`, "LG10", PIN);
    writeFileSync(`${marks}.fail`, "");
    const bad = await Promise.all(room(4).map((lg) => h.guard(`/public/protocols/book?doc=${other}&from=1&to=1`, lg, PIN)));
    assert.deepEqual(bad.map((r) => r.status), [400, 400, 400, 400]);
    rmSync(`${marks}.fail`);
    assert.equal((await h.guard(`/public/protocols/book?doc=${other}&from=1&to=1`, "LG10", PIN)).status, 200, "and it works again afterwards");
  } finally { await h.stop(); rmSync(dir, { recursive: true, force: true }); }
});

// ---------- The read-only key: how a request reached the hub ----------

test("/ro/connection says what kind of addresses this one request carries, never a whole address, and only with the read key", async () => {
  const key = "test-read-key-0123456789-0123456789-abc";
  const h = await startHub({ HUB_READ_KEY: key });
  try {
    const ask = async (headers = {}) => { const r = await fetch(`${h.base}/ro/connection`, { headers: { "x-hub-read-key": key, ...headers } }); return { status: r.status, text: await r.text() }; };
    const json = async (headers) => { const { today, ...x } = JSON.parse((await ask(headers)).text); return x; };
    const none = { there: false };

    // Nothing in front of the hub: only the socket's own address.
    assert.deepEqual(await json(), { forwardedFor: { count: 0, entries: [] }, socket: { is: "private", starts: "127.0" }, headers: { "cf-connecting-ip": none, "true-client-ip": none, "x-real-ip": none } });

    // The visitor, a proxy, and a machine inside the host's own network.
    const via = { "x-forwarded-for": "203.0.113.77, 162.158.9.8,10.201.3.4", "cf-connecting-ip": "203.0.113.77", "true-client-ip": "198.51.100.23", "x-real-ip": "10.201.3.4" };
    assert.deepEqual(await json(via), {
      forwardedFor: { count: 3, entries: [{ n: 1, is: "public", starts: "203.0" }, { n: 2, is: "public", starts: "162.158" }, { n: 3, is: "private", starts: "10.201" }] },
      socket: { is: "private", starts: "127.0" },
      headers: { "cf-connecting-ip": { there: true, is: "public", starts: "203.0", sameAs: [1] }, "true-client-ip": { there: true, is: "public", starts: "198.51", sameAs: [] }, "x-real-ip": { there: true, is: "private", starts: "10.201", sameAs: [3] } }
    });
    const { text } = await ask(via);
    for (const part of ["113.77", "9.8", "3.4", "100.23"]) assert.ok(!text.includes(part), "no whole address in the answer");

    // IPv6 in long and short form, IPv4 written as IPv6, a port, and something that is no address at all.
    const six = await json({ "x-forwarded-for": "2001:db8:1:2::5, ::ffff:172.20.1.2, fd12:3456::1, 100.70.1.1:4431, [2001:0db8:0001:0002:0:0:0:5]:443, <b>hello</b>, 172.32.0.1", "cf-connecting-ip": "2001:DB8:1:2:0:0:0:5" });
    assert.deepEqual(six.forwardedFor.entries.map((x) => `${x.is} ${x.starts}`), ["public 2001:db8", "private 172.20", "private fd12:3456", "private 100.70", "public 2001:db8", "other ", "public 172.32"]);
    assert.deepEqual(six.headers["cf-connecting-ip"].sameAs, [1, 5]);

    // Behind the same key as every other /ro route, and listed with them.
    const wrong = await ask({ "x-hub-read-key": "wrong" });
    assert.equal(wrong.status, 401);
    assert.ok(!/starts/.test(wrong.text));
    assert.ok(JSON.parse(await (await fetch(`${h.base}/ro`, { headers: { "x-hub-read-key": key } })).text()).routes["/ro/connection"]);
    assert.equal((await fetch(`${h.base}/ro/connection`, { method: "POST", headers: { "x-hub-read-key": key } })).status, 405);
  } finally { await h.stop(); }
  const off = await startHub();
  try { assert.equal((await off.anyone("/ro/connection", { headers: { "x-hub-read-key": key } })).status, 404, "no key set: the address does not exist"); } finally { await off.stop(); }
});

// ---------- 3. Training on the TV ----------

test("training typed on a day in the Schedule is on the TV too, once, before what was typed for the TV", async () => {
  const h = await startHub();
  try {
    const start = await h.admin("/public/tv/start", "POST", {}), cookie = String(start.headers.get("set-cookie")).split(";")[0];   // a TV where an admin is signed in
    const tv = async () => { const r = await h.anyone("/public/tv/day", { headers: { cookie } }); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body.training; };
    const note = async (text) => assert.equal((await h.admin(`/store/weeks/${h.week}`, "PATCH", { data: { training: { [h.today]: text } } })).status, 200);
    const extra = async (t) => assert.equal((await h.admin("/store/tv/training", "POST", { date: h.today, time: "", where: "", lead: "", ...t })).status, 200);
    const only = (title, where = "") => ({ title, time: "", where, lead: "" });
    assert.deepEqual(await tv(), [], "nothing typed anywhere: Nothing planned");
    await note("  CPR recert\n2 PM at HQ ");
    assert.deepEqual(await tv(), [only("CPR recert 2 PM at HQ")]);
    // A long note goes on in the smaller line, so nothing is cut in the middle of a word.
    await note("Swiftwater refresher for both squads at the north ramp, bring helmets, vests and throw bags");
    assert.deepEqual(await tv(), [only("Swiftwater refresher for both squads at the", "north ramp, bring helmets, vests and throw bags")]);
    await note("CPR recert 2 PM at HQ");
    await extra({ title: "Board rescue drill", time: "09:00", where: "Stand 4", lead: "B2" });
    const drill = { title: "Board rescue drill", time: "09:00", where: "Stand 4", lead: "B2" };
    assert.deepEqual(await tv(), [only("CPR recert 2 PM at HQ"), drill]);
    // Typed in both places, as had to be done until now: shown once, with its time and place.
    await note("board rescue drill 9 AM, Stand 4");
    assert.deepEqual(await tv(), [drill]);
    await note("");
    assert.deepEqual(await tv(), [drill]);
    // Another day's note is not today's.
    assert.equal((await h.admin(`/store/weeks/${h.week}`, "PATCH", { data: { training: { [addDays(h.today, h.today === h.week ? 1 : -1)]: "Not today" } } })).status, 200);
    assert.deepEqual(await tv(), [drill]);
    // A week that is not published yet: guards do not see the note, and neither does the TV.
    await note("CPR recert 2 PM at HQ");
    assert.equal((await h.admin(`/store/weeks/${h.week}`, "PATCH", { data: { status: "draft" } })).status, 200);
    assert.deepEqual(await tv(), [drill]);
  } finally { await h.stop(); }
});

test("on the TV a training typed in both places is the same one only when whole words match", () => {
  const box = vm.createContext({ pushClip: (t, n) => t.slice(0, n) });
  vm.runInContext(["plainWords", "tvTrainings"].map(fnSrc).join("\n"), box);
  const shown = (note, title) => [...box.tvTrainings(note, [{ title }])].map((t) => t.title);
  assert.deepEqual(shown("Captain's briefing", "PT"), ["Captain's briefing", "PT"], "the letters PT are in Captain, the training is another one");
  assert.deepEqual(shown("PT", "September skills day"), ["PT", "September skills day"]);
  assert.deepEqual(shown("CPR refresh 0900", "CPR refresh"), ["CPR refresh"], "the same training is still shown once");
});

// ---------- 6 and 7. Melvin ----------

const sdk = await import("@anthropic-ai/sdk").then(() => true, () => false);
// A stand-in for the Claude service on this computer: it gives the scripted answers one after the other and keeps what it was sent.
async function startClaude() {
  const seen = [], answers = [];
  const srv = createServer((req, res) => {
    let b = "";
    req.on("data", (c) => (b += c)).on("end", () => {
      seen.push(JSON.parse(b));
      const a = answers.shift() ?? "Hello.", bad = typeof a === "number";
      res.writeHead(bad ? a : 200, { "content-type": "application/json" });
      const content = typeof a === "string" ? [{ type: "text", text: a }] : [{ type: "tool_use", id: `toolu_${seen.length}`, name: a.tool, input: a.input }];
      res.end(JSON.stringify(bad ? { type: "error", error: { type: "api_error", message: "stand-in error" } } : { id: `msg_${seen.length}`, type: "message", role: "assistant", model: "stand-in", content, stop_reason: typeof a === "string" ? "end_turn" : "tool_use", stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } }));
    });
  });
  await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
  return { seen, answers, env: { ANTHROPIC_API_KEY: "stand-in", ANTHROPIC_BASE_URL: `http://127.0.0.1:${srv.address().port}` }, stop: () => new Promise((ok) => { srv.close(ok); srv.closeAllConnections(); }) };
}
const noSdk = !sdk && "the Claude library is not installed here (npm install)";

test("a Melvin chat that goes on the next day is told the new day, once", { skip: noSdk }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "hub-melvin-")), claude = await startClaude();
  let h = null, db = null;
  try {
    h = await startHub({ ...claude.env, DB_PATH: join(dir, "hub.db") });
    let conv;
    const say = async (text) => { const r = await h.admin("/store/claude/chat", "POST", { conv, text }); if (r.status === 200) conv = r.body.conv; return r.status; };
    const newest = () => claude.seen.at(-1).messages.at(-1).content;
    const day = (iso) => `${new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" })} ${iso}`;
    const now = `It is now ${day(h.today)}.`;
    assert.equal(await say("LG10 called in sick"), 200);
    assert.ok(newest().startsWith(`Today is ${day(h.today)}. I am admin BEACH1`), newest());
    assert.match(claude.seen[0].system, /"Today" is the newest date the hub gives you/);
    assert.equal(await say("And LG20?"), 200);
    assert.equal(newest(), "And LG20?", "the same day: nothing to add");

    // The chat was started the day before (also one that was stored before this change).
    db = new DatabaseSync(join(dir, "hub.db"));
    const yesterday = () => db.prepare("UPDATE ai_chats SET messages = replace(replace(messages, ?, ?), ?, ?)").run(`Today is ${day(h.today)}.`, `Today is ${day(addDays(h.today, -1))}.`, `It is now ${day(h.today)}.`, `It is now ${day(addDays(h.today, -1))}.`);
    yesterday();
    assert.equal(await say("Sick today: 10"), 200);
    assert.equal(newest(), `${now}\n\nSick today: 10`);
    assert.ok(claude.seen.at(-1).messages[0].content.startsWith(`Today is ${day(addDays(h.today, -1))}.`), "what was said before stays as it was");
    assert.equal(await say("And 20"), 200);
    assert.equal(newest(), "And 20", "said once");

    // Claude did not answer: the message is dropped, and the next one still brings the new day.
    yesterday();
    claude.answers.push(400);
    assert.notEqual(await say("Sick today: 30"), 200);
    assert.equal(await say("Sick today: 30"), 200);
    assert.equal(newest(), `${now}\n\nSick today: 30`);
  } finally { db?.close(); await h?.stop(); await claude.stop(); rmSync(dir, { recursive: true, force: true }); }
});

test("a spoken answer is a yes only when all of it is one", () => {
  const box = vm.createContext({});
  vm.runInContext(fnSrc("aiYesNo"), box);
  for (const yes of ["yes", "Yes.", "yeah", "Yes please", "OK", "okay", "Okay, save it.", "confirm", "I confirm", "Please confirm.", "do it", "Yes, do it now", "Yes, save both", "go ahead", "Yes, thank you Melvin"]) assert.equal(box.aiYesNo(yes), true, yes);
  for (const no of ["no", "Cancel", "Okay, cancel that.", "OK cancel", "ok never mind", "Okay no", "Yes... no wait, cancel", "save nothing", "Yes, don’t save it", "don't", "Do not save it", "stop"]) assert.equal(box.aiYesNo(no), false, no);
  for (const unclear of ["", "hmm", "wait", "yes thirty four", "okay he is sick", "it", "please", "say yes to the dress", "know", undefined]) assert.equal(box.aiYesNo(unclear), null, String(unclear));
});

test("\"Okay, cancel that\" to Siri does not save the change, and an unclear answer saves nothing and loses nothing", { skip: noSdk }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "hub-siri-")), claude = await startClaude();
  let h = null, db = null;
  try {
    h = await startHub({ ...claude.env, DB_PATH: join(dir, "hub.db") });
    const made = await h.admin("/store/claude/siri-key", "POST", {});
    assert.equal(made.status, 200);
    db = new DatabaseSync(join(dir, "hub.db"), { readOnly: true });
    const saved = () => Object.values(JSON.parse(db.prepare("SELECT data FROM app_docs WHERE collection = 'weeks' AND id = ?").get(h.week).data).dailyChanges ?? {}).length;
    const siri = async (path, body) => { const r = await h.anyone(path, { method: "POST", body, headers: { authorization: `Bearer ${made.body.key}` } }); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body; };
    const draft = async (guard) => { claude.answers.push({ tool: "propose_daily_change", input: { date: h.today, guard, kind: "sick" } }, "I drafted it."); const r = await siri("/public/ask", { text: `${guard} is sick` }); assert.equal(r.needsConfirm, true, JSON.stringify(r)); return r.proposalId; };
    const answer = (id, text) => siri("/public/ask/decide", { id, answer: text });

    for (const words of ["Okay, cancel that.", "Yes... wait, no, cancel"]) {
      const r = await answer(await draft("LG10"), words);
      assert.equal(r.say, "Okay, cancelled. Nothing was saved.", words);
      assert.equal(saved(), 0);
    }
    // Not clear: asked to look in the hub, where the card still waits; it can still be answered.
    const id = await draft("LG10");
    const r = await answer(id, "okay he is sick");
    assert.equal(r.say, "I did not hear a clear yes or no, so nothing is saved yet. The change is waiting in Melvin. Open the hub and tap Confirm or Cancel.");
    assert.deepEqual([r.proposalId, r.needsConfirm, saved()], [id, true, 0]);
    const drawer = (await h.admin("/store/claude/chat")).body.view.filter((v) => v.who === "card").at(-1);
    assert.deepEqual([drawer.id, drawer.status], [id, "pending"], "the card in the Melvin drawer can still be confirmed");
    assert.match((await answer(id, "Yes please")).say, /^Done\. Saved /);
    assert.equal(saved(), 1);
    assert.equal((await answer(id, "hmm")).say, "Already saved.", "nothing is waiting any more");
    assert.match((await answer("no-such-id", "hmm")).say, /expired/);
  } finally { db?.close(); await h?.stop(); await claude.stop(); rmSync(dir, { recursive: true, force: true }); }
});

// ---------- 8. Alerts about today ----------

test("an alert about today is kept for a phone until midnight at the beach, every other alert for 24 hours", () => {
  const box = vm.createContext({ addDays }), dates = server.slice(server.indexOf("/*bps-dates-start*/"), server.indexOf("/*bps-dates-end*/"));
  vm.runInContext(dates + ["beachIso", "PUSH_TODAY", "pushTtl"].map(fnSrc).join("\n"), box);
  const left = (type, iso) => box.pushTtl(type, Date.parse(iso));
  assert.equal(left("today", "2026-12-28T15:00:00Z"), 14 * 3600, "10 AM at the beach");
  assert.equal(left("today", "2026-07-04T15:00:00Z"), 13 * 3600, "11 AM in summer");
  assert.equal(left("today", "2026-12-29T00:30:00Z"), 4.5 * 3600, "7:30 PM at the beach is still the 28th there");
  assert.equal(left("today", "2026-12-29T04:57:00Z"), 600, "3 minutes before midnight: 10 minutes at least");
  assert.equal(left("today", "2027-03-14T05:30:00Z"), 22.5 * 3600, "the day the clocks go forward has 23 hours");
  for (const type of ["sched", "message", "timeoff", "task", "gear", "sv_tor"]) assert.equal(left(type, "2026-12-28T15:00:00Z"), 86400, type);
});

test("the push service is told how long an alert about today may wait", async () => {
  const got = [], push = createServer((req, res) => { got.push({ ttl: Number(req.headers.ttl), to: req.url }); req.resume(); res.writeHead(201); res.end(); });
  await new Promise((ok) => push.listen(0, "127.0.0.1", ok));
  const h = await startHub({ PUSH_TEST_HOSTS: "127.0.0.1", PUSH_TICK_MS: "200" });
  try {
    const phone = createECDH("prime256v1"), sub = { endpoint: `http://127.0.0.1:${push.address().port}/lg30`, keys: { p256dh: phone.generateKeys().toString("base64url"), auth: randomBytes(16).toString("base64url") } };
    assert.equal((await h.admin("/store/config/push", "PUT", { data: { enabled: true, waitMin: 0, quietFrom: "00:00", quietTo: "00:00" } })).status, 200);
    assert.equal((await h.guard("/public/push/subscribe", "LG30", PIN, { method: "POST", body: { sub, device: "Test phone", prefs: {} } })).status, 200);
    await sleep(600);   // the hub has seen the schedule as it is
    got.length = 0;
    const free = h.assignments.find((a) => a.code === "STAND-1").slots[0].id, w = { [`${h.today}|${free}`]: { id: 4900, date: h.today, slotId: free, personnelId: 1030, locked: true, source: "manual", overrideReason: null, overrideBy: null, by: "BEACH1" } };
    assert.equal((await h.admin(`/store/weeks/${h.week}`, "PATCH", { data: { entries: w } })).status, 200);
    for (let i = 0; i < 100 && !got.length; i++) await sleep(100);
    const left = (Date.parse(`${addDays(h.today, 1)}T05:00:00Z`) - Date.now()) / 1e3;   // midnight at the beach, an hour either way for summer time
    assert.equal(got.length, 1);
    assert.ok(got[0].ttl >= 600 && got[0].ttl < 86400 && (got[0].ttl === 600 || Math.abs(got[0].ttl - left) <= 3700), `"Today: you're on Stand 1" waits ${got[0].ttl} s, midnight is in ${Math.round(left)} s`);
    assert.equal((await h.admin("/store/push/message", "POST", { text: "Red flags today", guards: ["LG30"], to: ["LG30"], all: true })).status, 200);
    for (let i = 0; i < 50 && got.length < 2; i++) await sleep(100);
    assert.equal(got[1]?.ttl, 86400, "a message from an admin waits a day");
  } finally { await h.stop(); await new Promise((ok) => { push.close(ok); push.closeAllConnections(); }); }
});
