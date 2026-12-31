// No names (Joey 2026-12-31): the hub knows people by their number only. A hub that still has names from before is started again,
// and then everything an admin, a guard, a supervisor, the TV and the read key can read is looked through for them.
// Run with: node --test test/names-out.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { inflateRawSync } from "node:zlib";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startHub, PIN } from "./helpers.mjs";
import { startAgain } from "./watchtower-kit.mjs";

const KEY = "names-out-read-key-for-the-test-0123456789", NAME = /Zebulon|Quillfeather|Admin Marmaduke/i;
const src = readFileSync(new URL("../server.mjs", import.meta.url), "utf8");
const ok = (r, what) => { assert.equal(r.status, 200, `${what}: ${JSON.stringify(r.body)}`); return r; };
// Every file of a .zip as text.
function zipText(buf) {
  let end = buf.length - 22, out = "";
  while (buf.readUInt32LE(end) !== 0x06054b50) end--;
  for (let i = 0, at = buf.readUInt32LE(end + 16); i < buf.readUInt16LE(end + 10); i++) {
    const len = buf.readUInt16LE(at + 28), local = buf.readUInt32LE(at + 42), start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28), body = buf.subarray(start, start + buf.readUInt32LE(at + 20));
    out += buf.subarray(at + 46, at + 46 + len) + "\n" + (buf.readUInt16LE(at + 10) === 8 ? inflateRawSync(body) : body).toString("utf8");
    at += 46 + len + buf.readUInt16LE(at + 30) + buf.readUInt16LE(at + 32);
  }
  return out;
}

test("names from before are gone from everything that can be read, and nobody can put one back", async () => {
  const dir = mkdtempSync(join(tmpdir(), "names-out-")), DB_PATH = join(dir, "hub.db"), env = { DB_PATH, HUB_READ_KEY: KEY };
  let h = await startHub(env);
  const { today, week } = h;
  try {
    ok(await h.admin("/store/gear/issue", "POST", { guards: ["1010"], items: [] }).then((r) => ({ ...r, status: 200 })), "gear");
    await h.stop();
    // As the hub stored it before.
    const db = new DatabaseSync(DB_PATH), doc = (c, id) => JSON.parse(db.prepare("SELECT data FROM app_docs WHERE collection = ? AND id = ?").get(c, id).data);
    const put = (c, id, d) => db.prepare("INSERT INTO app_docs (collection, id, data, seq, updated_at) VALUES (?, ?, ?, 900, datetime('now')) ON CONFLICT(collection, id) DO UPDATE SET data = excluded.data").run(c, id, JSON.stringify(d));
    for (const id of ["1001", "1002", "1010", "1020", "1030"]) put("personnel", id, { ...doc("personnel", id), name: `Zebulon Quillfeather${id}` });
    put("admins", "9001", { ...doc("admins", "9001"), displayName: "Admin Marmaduke" });
    const ev = (id, action, detail) => [id, { id, at: `${today}T15:00:00.000Z`, admin: "BEACH1", action, detail }];
    put("audit", today, { events: Object.fromEntries([ev(1, "Changed name", "LG10: Zebulon → Quillfeather"), ev(2, "New person took over a number", "LG10 · Zebulon, before Quillfeather (now LG10-OLD)"), ev(3, "Added lifeguard", "LG10 · Quillfeather now LG10-OLD"), ev(4, "Changed admin name", "BEACH1: no name → Admin Marmaduke"), ev(5, "Moved", "LG10 → Stand 5")]) });
    put("config", `fleetnotes-${today.slice(0, 7)}`, { entries: { a: { id: "a", at: `${today}T15:00:00.000Z`, by: "BEACH1", byName: "Admin Marmaduke", text: "Tyre is flat" } } });
    db.exec("CREATE TABLE IF NOT EXISTS gear_issues (id INTEGER PRIMARY KEY AUTOINCREMENT, batch TEXT NOT NULL, pid TEXT NOT NULL, guard TEXT NOT NULL, name TEXT, items TEXT NOT NULL)");
    db.prepare("INSERT INTO gear_issues (batch, pid, guard, name, items) VALUES ('b', '1010', 'LG10', 'Zebulon', '[]')").run();
    db.close();

    const again = await startAgain(DB_PATH, env), cookie = h.cookie;
    let n = 0;
    const call = async (path, headers, method = "GET", body) => { const r = await fetch(again.base + path, { method, headers: { "x-requested-with": "bps", "x-forwarded-for": `10.8.0.${1 + n++ % 250}`, "content-type": "application/json", ...headers }, body: body && JSON.stringify(body) }), t = await r.text(); let b = t; try { b = JSON.parse(t); } catch {} return { status: r.status, body: b }; };
    h = { ...again, cookie, admin: (p, m, b) => call(p, { cookie }, m, b), guard: (p, id, pin) => call(p, { "x-guard-id": id, "x-access-pin": pin }), anyone: (p, { headers }) => call(p, headers) };
    const seen = [];
    const look = async (what, r) => { const t = typeof r.body === "string" ? r.body : JSON.stringify(r.body); seen.push([r.status, what]); const at = t.search(NAME); assert.ok(at < 0, `${what}: ${t.slice(Math.max(0, at - 80), at + 40)}`); };
    const all = (from) => [...new Set(src.match(new RegExp(`"/${from}/[a-z/-]+[a-z]"`, "g")).map((x) => x.slice(1, -1)))].filter((p) => !/backup\/full|connection|version/.test(p));
    const q = `?id=LG10&lg=LG10&week=${week}&from=${week}&to=${today}&date=${today}&since=0`;
    for (const p of all("store")) await look(`admin ${p}`, await h.admin(p + q));
    for (const who of ["LG10", "B2"]) for (const p of all("public")) await look(`${who} ${p}`, await h.guard(p + q.replace("id=LG10", `id=${who}`), who, PIN));
    for (const p of all("ro")) await look(p, await h.anyone(p + q, { headers: { "x-hub-read-key": KEY } }));
    assert.ok(seen.filter(([s]) => s === 200).length > 45, `answers looked through: ${seen.filter(([s]) => s === 200).length}`);
    const zip = await fetch(`${h.base}/store/archive/zip?range=week&key=${week}`, { headers: { cookie: h.cookie, "x-requested-with": "bps" } });
    assert.equal(zip.status, 200);
    const files = zipText(Buffer.from(await zip.arrayBuffer()));
    assert.match(files, /Tyre is flat/);
    const at = files.search(NAME); assert.ok(at < 0, `the archive download: ${files.slice(Math.max(0, at - 80), at + 40)}`);

    const log = (await h.admin("/store/snapshot")).body.docs.find((d) => d.collection === "audit" && d.id === today).data.events;
    assert.deepEqual([1, 2, 3, 4, 5].map((i) => log[i].detail), ["LG10", "LG10 (before: LG10-OLD)", "LG10 · old records now LG10-OLD", "BEACH1", "LG10 → Stand 5"]);
    // A page from before the update still sends names.
    ok(await h.admin("/store/personnel/1010", "PATCH", { data: { name: "Zebulon Again", radio: "R7" } }), "old page, person");
    ok(await h.admin("/store/admins/9001", "PATCH", { data: { displayName: "Admin Marmaduke" } }), "old page, admin");
    const p = (await h.admin("/store/personnel/1010")).body.data, a = (await h.admin("/store/admins/9001")).body.data;
    assert.deepEqual([Object.hasOwn(p, "name"), p.radio, a.displayName], [false, "R7", "BEACH1"]);
  } finally { await h.stop(); rmSync(dir, { recursive: true, force: true }); }
});
