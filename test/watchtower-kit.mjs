// Shared by the Watchtower test files (test/watchtower*.test.mjs): short waits, made-up forms, and a hub of its own with its own
// stand-in Watchtower for every file, so the files can run side by side.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import net from "node:net";
import { startHub, PIN } from "./helpers.mjs";
import { startStandIn } from "./watchtower-standin.mjs";

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Short waits so the tests are quick: the hub gives a send 1.2 s, and trusts "Watchtower does not have it" only from a
// look that began 3 s or more after the try (2.5 minutes on the live hub).
export const FAST = { WT_SEND_TIMEOUT_MS: "1200", WT_SETTLE_WAIT_MS: "3000", WT_CHECK_MIN_MS: "50", WT_HISTORY_PAUSE_MS: "1", WTT_TICK_MS: "3600000" };
export const GUARD_FORMS = [{ id: "f-stand", name: "Daily Check Out Log" }, { id: "f-clean", name: "Vehicle / Vessel Cleaning" }];
export const UID = { B1: "u-b1", B2: "u-b2", LG10: "u-10", LG20: "u-20", LG30: "u-30" };
// The page sends the form's own time to the minute.
export const minute = (daysAgo = 0) => { const d = new Date(Date.now() - daysAgo * 864e5); d.setSeconds(0, 0); return d.toISOString(); };

// Waits until the hub has finished reading Watchtower (the first read after a start also walks back through the history).
export async function quiet(h) {
  for (let i = 0; i < 300; i++) {
    const r = await h.admin("/store/watchtower/overview");
    if (r.status === 200 && r.body.pull && !r.body.pull.reading) return;
    if (r.status === 200 && !r.body.pull) return;   // the code as it was has no such answer
    await sleep(100);
  }
  throw new Error("the hub kept reading Watchtower");
}
export const standLog = (lg, { key = randomUUID(), when = minute() } = {}) => ({
  id: lg, form: "f-stand", key, summary: "test", creationDateTime: when, attest: { agree: true, pin: PIN },
  answers: [
    { fieldId: "d0", items: [{ itemId: "st-name", value: [{ id: UID[lg] }] }, { itemId: "st-date", value: when }] },
    { fieldId: "d1", items: [{ itemId: "st-tower", value: [{ id: "p-5" }] }, { itemId: "st-tinv", value: true }] },
    { fieldId: "d3", items: [{ itemId: "st-fak", value: true }, { itemId: "st-oxy", value: true }, { itemId: "st-aed", value: true }] }
  ]
});
export const cleanLog = (lg, { key = randomUUID(), when = minute() } = {}) => ({
  id: lg, form: "f-clean", key, summary: "test", creationDateTime: when, attest: { agree: true, pin: PIN },
  answers: [{ fieldId: "c0", items: [{ itemId: "cl-date", value: when }] }, { fieldId: "c1", items: [{ itemId: "cl-t0", value: true }] }, { fieldId: "c2", items: [{ itemId: "cl-assets", value: ["70612"] }] }]
});
export const send = (h, lg, body) => h.guard("/public/watchtower/send", lg, PIN, { method: "POST", body });
export const rowOf = async (h, key) => (await h.admin("/store/watchtower/sends")).body.sends.find((s) => s.key === key);
export const todayOf = async (h, lg) => (await h.guard(`/public/schedule?id=${lg}`, lg, PIN)).body.wtToday;
// "Check now": the guard asks the hub to look in Watchtower before the form opens.
// "Check now" names the try it asks about (its send key); any other word there just makes the hub look.
export const check = (h, lg, form, key = "look") => h.guard(`/public/watchtower/form?form=${form}&id=${lg}&check=${key}`, lg, PIN);
export const open = (h, lg, form) => h.guard(`/public/watchtower/form?form=${form}&id=${lg}`, lg, PIN);
export const NOT_REACHED = "Watchtower could not be reached. Nothing was sent. Try again in a minute.";

export const overviewDay = async (h, lg) => (await h.admin("/store/watchtower/overview")).body.guards.find((g) => g.lg === lg).days.find((d) => d.date === h.today);
export const reportDay = async (h, lg) => {
  const pid = h.people.find((p) => p.lgNumber === lg).id;
  return (await h.admin(`/store/watchtower/log-report?pid=${pid}`)).body.days.find((d) => d.d === h.today);
};
export const streakOf = async (h, lg) => (await h.guard("/public/streak", lg, PIN, { method: "POST", body: {} })).body;
export const agencyOf = async (h) => (await h.guard("/public/agency?id=B1", "B1", PIN)).body;

export const NO_PROOF = "The hub does not find this form in Watchtower, but it cannot be sure that it did not arrive: its other recent forms do not show that Watchtower keeps the time the hub puts on a form. Look in Watchtower.";
export const ASK = "The hub cannot tell by itself if your last try arrived. Ask a supervisor to look in Watchtower before you send it again.";
export const hourAgo = () => minute(1 / 24);
// A hub of its own with its own stand-in Watchtower, so nothing another test sent counts as proof here.
export async function fresh(run, env = {}) {
  const w = await startStandIn();
  let h = null;
  try {
    h = await startHub({ ...w.env, ...FAST, ...env });
    assert.equal((await h.admin("/store/config/watchtower", "PUT", { data: { guardForms: GUARD_FORMS } })).status, 200);
    await quiet(h);
    await run(h, w);
  } finally { await h?.stop(); await w.stop(); }
}

// Starts the hub again on a database that an earlier hub (started with startHub) left behind.
export async function startAgain(dbPath, env) {
  const port = await new Promise((ok, no) => { const srv = net.createServer(); srv.on("error", no); srv.listen(0, "127.0.0.1", () => { const n = srv.address().port; srv.close(() => ok(n)); }); });
  const base = `http://127.0.0.1:${port}`, log = [];
  const child = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", "--import", new URL("./no-network.mjs", import.meta.url).href, fileURLToPath(new URL("../server.mjs", import.meta.url))], {
    cwd: tmpdir(),
    env: { PATH: process.env.PATH, NODE_ENV: "test", PORT: String(port), DB_PATH: dbPath, AUTH_SECRET: "test-secret-not-used-anywhere-else", SETUP_CODE: "test-setup", ...env },
    stdio: ["ignore", "pipe", "pipe"]
  });
  child.stdout.on("data", (d) => log.push(String(d)));
  child.stderr.on("data", (d) => log.push(String(d)));
  const stop = async () => { if (child.exitCode === null) { child.kill("SIGTERM"); await new Promise((r) => { child.once("exit", r); setTimeout(() => { child.kill("SIGKILL"); r(); }, 3000).unref(); }); } };
  for (let i = 0; ; i++) {
    if (child.exitCode !== null) throw new Error(`the hub stopped while starting again:\n${log.join("")}`);
    if (await fetch(`${base}/healthz`).then((r) => r.ok, () => false)) break;
    if (i > 100) { await stop(); throw new Error(`the hub did not start again:\n${log.join("")}`); }
    await sleep(100);
  }
  return { base, stop, log };
}
