// Starts a private copy of the hub for a test: its own port, its own empty database in its own folder,
// a small made-up patrol, and no outside network. Nothing here touches the live hub.
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import net from "node:net";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");

const freePort = () => new Promise((ok, no) => {
  const s = net.createServer();
  s.on("error", no);
  s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); });
});

// The hub's own calendar: the beach's date, and weeks that start on Saturday.
export const beachToday = (now = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
export const addDays = (iso, n) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
export const weekStartOf = (iso) => addDays(iso, -((new Date(`${iso}T12:00:00Z`).getUTCDay() + 1) % 7));

export const ADMIN = { identifier: "BEACH1", password: "Test-Pass-2026" };
export const PIN = "4827";

// A small made-up patrol. Today LG10 is on Stand 5 (Coquina Beach) and LG20 is on Stand 1 (Manatee Beach).
export function patrol() {
  const today = beachToday(), week = weekStartOf(today);
  const person = (id, lgNumber, name, more = {}) => ({ id, lgNumber, name, active: true, labelColor: "white", certs: ["BASIC"], daysOff: [], ...more });
  const people = [
    person(1001, "B1", "Test Supervisor One"),
    person(1002, "B2", "Test Captain", { captain: true }),
    person(1010, "LG10", "Test Guard Ten"),
    person(1020, "LG20", "Test Guard Twenty"),
    person(1030, "LG30", "Test Guard Thirty")
  ];
  const stand = (id, n, slotId) => ({ id, code: `STAND-${n}`, kind: "stand", displayName: `Stand ${n}`, active: true, sortOrder: n * 10, defaultPresetId: null, openByDefault: true, startTime: null, endTime: null, slots: [{ id: slotId, name: "Slot 1", mode: "default", presetId: null, rule: null }], minGuards: 1 });
  const assignments = [stand(2001, 1, 3001), stand(2005, 5, 3005)];
  const entry = (id, slotId, personnelId) => [`${today}|${slotId}`, { id, date: today, slotId, personnelId, locked: true, source: "manual", overrideReason: null, overrideBy: null, by: ADMIN.identifier }];
  const weekDoc = { status: "published", publishedAt: new Date().toISOString(), publishedBy: ADMIN.identifier, entries: Object.fromEntries([entry(4001, 3005, 1010), entry(4002, 3001, 1020)]), dayStatus: {}, slotCounts: {} };
  const docs = [
    ...people.map((p) => ({ collection: "personnel", id: String(p.id), data: p })),
    ...assignments.map((a) => ({ collection: "assignments", id: String(a.id), data: a })),
    { collection: "weeks", id: week, data: weekDoc },
    { collection: "config", id: "settings", data: { patrolName: "Test Beach Patrol", overridesEnabled: true } },
    { collection: "config", id: "training", data: { enabled: true, required: 40, types: [{ id: "run1", cat: "land", name: "Run 1 mile", desc: "", points: 2, max: 10 }] } }
  ];
  return { today, week, people, assignments, docs };
}

// Another program can take the port between the moment it is found free and the moment the hub asks for it. The hub then
// stops at once and is started again on another port, and a test never talks to somebody else's hub by mistake.
export async function startHub(env = {}, tries = 4) {
  const dir = mkdtempSync(join(tmpdir(), "hub-test-"));
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const log = [];
  const child = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", "--import", pathToFileURL(join(here, "no-network.mjs")).href, join(root, "server.mjs")], {
    cwd: dir,
    env: { PATH: process.env.PATH, NODE_ENV: "test", PORT: String(port), DB_PATH: join(dir, "hub.db"), AUTH_SECRET: "test-secret-not-used-anywhere-else", SETUP_CODE: "test-setup", ...env },
    stdio: ["ignore", "pipe", "pipe"]
  });
  child.stdout.on("data", (d) => log.push(String(d)));
  child.stderr.on("data", (d) => log.push(String(d)));
  const stop = async () => {
    if (child.exitCode === null) { child.kill("SIGTERM"); await new Promise((r) => { child.once("exit", r); setTimeout(() => { child.kill("SIGKILL"); r(); }, 3000).unref(); }); }
    rmSync(dir, { recursive: true, force: true });
  };
  try {
    for (let i = 0; ; i++) {
      if (child.exitCode !== null) {
        if (tries > 1 && log.join("").includes("EADDRINUSE")) { await stop(); return startHub(env, tries - 1); }
        throw new Error(`the hub stopped while starting:\n${log.join("")}`);
      }
      const up = log.join("").includes(" running on ") && await fetch(`${base}/healthz`).then((r) => r.ok, () => false);
      if (up) break;
      if (i > 100) throw new Error(`the hub did not start:\n${log.join("")}`);
      await new Promise((r) => setTimeout(r, 100));
    }
    const data = patrol();
    const setup = await fetch(`${base}/auth/setup`, { method: "POST", headers: { "content-type": "application/json", "x-requested-with": "bps" }, body: JSON.stringify({ setupCode: "test-setup", admin: { id: "9001", identifier: ADMIN.identifier, displayName: "Lt. Test", createdAt: new Date().toISOString() }, password: ADMIN.password, docs: data.docs }) });
    if (!setup.ok) throw new Error(`setup failed: ${setup.status} ${await setup.text()}`);
    const cookie = String(setup.headers.get("set-cookie") ?? "").split(";")[0];
    const read = async (r) => { const text = await r.text(); let body; try { body = JSON.parse(text); } catch { body = text; } return { status: r.status, body, headers: r.headers }; };
    // The hub counts requests per visitor address. Each caller here gets its own made-up address unless a test names one.
    let nextAddr = 10;
    const addr = () => `10.9.${Math.floor(nextAddr / 250)}.${nextAddr++ % 250 + 1}`;
    const admin = async (path, method = "GET", body) => read(await fetch(base + path, { method, headers: { cookie, "x-requested-with": "bps", ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined }));
    const guard = async (path, id, pin, { method = "GET", body, from, headers = {} } = {}) => read(await fetch(base + path, { method, headers: { ...(id ? { "x-guard-id": id } : {}), ...(pin ? { "x-access-pin": pin } : {}), "x-requested-with": "bps", "x-forwarded-for": from ?? addr(), ...(body ? { "content-type": "application/json" } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined }));
    const anyone = async (path, { method = "GET", body, from, headers = {} } = {}) => read(await fetch(base + path, { method, headers: { "x-forwarded-for": from ?? addr(), ...(body ? { "content-type": "application/json", "x-requested-with": "bps" } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined }));
    for (const p of data.people) {
      const r = await admin(`/store/guard-pins/${p.id}/assign`, "POST", { pin: PIN, official: true });
      if (r.status !== 200) throw new Error(`could not give ${p.lgNumber} a PIN: ${r.status} ${JSON.stringify(r.body)}`);
    }
    const memoryMb = () => { try { return Number(/VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${child.pid}/status`, "utf8"))[1]) / 1024; } catch { return null; } };
    return { base, admin, guard, anyone, addr, stop, log, memoryMb, cookie, ...data };
  } catch (e) {
    await stop();
    throw e;
  }
}
