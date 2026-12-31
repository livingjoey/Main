// Shared by the test files that start the hub a second time on the same database.
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import net from "node:net";

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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
