// The server itself: connections a proxy keeps open, stopping for an update, and a slip in one of the On Call training files.
import { test } from "node:test";
import assert from "node:assert/strict";
import net from "node:net";
import { spawn } from "node:child_process";
import { cpSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { patrol, startHub } from "./helpers.mjs";

const here = dirname(fileURLToPath(import.meta.url)), root = join(here, "..");
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const port = () => new Promise((ok) => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); }); });
const line = (p) => new Promise((ok, no) => { const s = net.connect(p, "127.0.0.1", () => ok(s)); s.on("error", no); s.got = ""; s.on("data", (d) => { s.got += d; }); s.on("close", () => { s.gone = true; }); });
const ASK = "GET /healthz HTTP/1.1\r\nHost: x\r\nConnection: keep-alive\r\n\r\n";

test("a connection the host's proxy keeps open still works after a quiet spell", async () => {
  const h = await startHub();
  try {
    const s = await line(Number(new URL(h.base).port));
    s.write(ASK); await wait(300);
    assert.match(s.got, /200 OK/);
    assert.ok(Number(/keep-alive: timeout=(\d+)/i.exec(s.got)?.[1]) >= 100, "the hub offers to keep it open for about 2 minutes");
    await wait(7000);
    assert.ok(!s.gone, "still open after 7 quiet seconds");
    s.got = ""; s.write(ASK); await wait(300);
    assert.match(s.got, /200 OK/);
    s.destroy();
  } finally { await h.stop(); }
});

// A hub of its own from a copy of the code, so a file of it can be spoiled.
async function copyHub(spoil = {}) {
  const dir = mkdtempSync(join(tmpdir(), "hub-copy-")), p = await port(), log = [];
  mkdirSync(join(dir, "oncall"));
  for (const f of ["server.mjs", "index.html", "package.json"]) cpSync(join(root, f), join(dir, f));
  symlinkSync(join(root, "node_modules"), join(dir, "node_modules"));
  for (const f of readdirSync(join(root, "oncall"))) if (!(f in spoil)) symlinkSync(join(root, "oncall", f), join(dir, "oncall", f));
  for (const [f, text] of Object.entries(spoil)) if (text !== null) writeFileSync(join(dir, "oncall", f), text);
  const child = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", "--import", pathToFileURL(join(here, "no-network.mjs")).href, join(dir, "server.mjs")], { cwd: dir, env: { PATH: process.env.PATH, NODE_ENV: "test", PORT: String(p), DB_PATH: join(dir, "hub.db"), AUTH_SECRET: "test-secret-not-used-anywhere-else", SETUP_CODE: "test-setup" }, stdio: ["ignore", "pipe", "pipe"] });
  child.stdout.on("data", (d) => log.push(String(d))); child.stderr.on("data", (d) => log.push(String(d)));
  const base = `http://127.0.0.1:${p}`, ended = new Promise((ok) => child.once("exit", ok));
  let up = false;
  for (let i = 0; i < 100 && !up && child.exitCode === null; i++) { up = await fetch(`${base}/healthz`).then((r) => r.ok, () => false); if (!up) await wait(100); }
  return { up, base, port: p, child, ended, log, stop: async () => { child.exitCode === null && child.kill("SIGKILL"); await ended; rmSync(dir, { recursive: true, force: true }); } };
}

test("stopping for an update: quiet connections do not hold the hub up, a request on its way is still answered", async () => {
  const c = await copyHub();
  try {
    const quiet = await line(c.port), busy = await line(c.port);
    quiet.write(ASK);
    busy.write("POST /auth/login HTTP/1.1\r\nHost: x\r\nConnection: keep-alive\r\nx-requested-with: bps\r\ncontent-type: application/json\r\ncontent-length: 40\r\n\r\n{\"identifier\":\"X\",");
    await wait(400);
    const t0 = Date.now();
    c.child.kill("SIGTERM");
    await wait(700);
    busy.write("\"password\":\"yyyyyyyy\"}");
    await c.ended;
    assert.match(busy.got, /^HTTP\/1\.1 [2-5]\d\d/, "the request that was under way got its answer");
    assert.ok(Date.now() - t0 < 5000, `stopped after ${Date.now() - t0} ms`);
  } finally { await c.stop(); }
});

test("a slip in a training file switches off that training, not the hub", async () => {
  const drills = readFileSync(join(root, "oncall/drills.js"), "utf8"), book = readFileSync(join(root, "oncall/acls-book.js"), "utf8");
  const cases = [
    ["a stray bracket in both", { "drills.js": `${drills}\n}`, "acls-book.js": `${book}\n}` }, false],
    ["both files missing", { "drills.js": null, "acls-book.js": null }, false],
    ["a line that only works in a browser", { "drills.js": `${drills}\nwindow.addEventListener('pageshow', () => {});`, "acls-book.js": `${book}\nwindow.addEventListener('pageshow', () => {});` }, true]
  ];
  for (const [what, spoil, works] of cases) {
    const c = await copyHub(spoil);
    try {
      assert.ok(c.up, `${what}: the hub starts\n${c.log.join("").slice(0, 600)}`);
      assert.match(c.log.join(""), /oncall\/drills\.js could not be loaded/);
      assert.equal((await fetch(`${c.base}/`)).status, 200);
      const post = (path, body, cookie = "") => fetch(c.base + path, { method: "POST", headers: { "content-type": "application/json", "x-requested-with": "bps", cookie }, body: JSON.stringify(body) });
      const made = await post("/auth/setup", { setupCode: "test-setup", admin: { id: "9001", identifier: "BEACH1", displayName: "Lt. Test", createdAt: new Date().toISOString() }, password: "Test-Pass-2026", docs: patrol().docs });
      assert.equal(made.status, 200);
      const cookie = String(made.headers.get("set-cookie")).split(";")[0], get = async (path) => { const r = await fetch(c.base + path, { headers: { cookie, "x-requested-with": "bps" } }); return { status: r.status, body: await r.json() }; };
      assert.equal((await get("/store/snapshot")).status, 200, "the schedule works");
      assert.equal((await post("/store/medtrain/oncall", { on: true }, cookie)).status, 200, "On Call can be switched on");
      const lib = await get("/store/medtrain");
      assert.equal(lib.status, 200, "the training library opens");
      const items = lib.body.items, radio = items.find((x) => x.game === "radio"), acls = items.filter((x) => String(x.game).startsWith("acls-"));
      assert.ok(radio && items.some((x) => String(x.game).startsWith("skill-")), "the other trainings are there");
      assert.equal(acls.length > 0, works, `${what}: the ACLS calls`);
      const save = await post("/store/medtrain/drills", { id: radio.id, rev: radio.rev, drills: [] }, cookie), said = (await save.json()).error;
      assert.equal(said, works ? "Keep at least one finished drill in the training." : "The radio training has a fault and is off for now. Everything else works.");
    } finally { await c.stop(); }
  }
});
