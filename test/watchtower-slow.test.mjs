// While Watchtower does not answer, a guard with a log due does not wait for it on every load of the schedule.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fresh, sleep, todayOf, check } from "./watchtower-kit.mjs";

test("Watchtower is down: only the first moments of an outage cost a guard a wait, and the logs come back by themselves", () => fresh(async (h, w) => {
  const load = async () => { const t0 = Date.now(), t = await todayOf(h, "LG10"); return { ms: Date.now() - t0, due: t.stand.due }; };
  assert.equal((await load()).due, true, "LG10 owes the log of his stand");
  w.set({ get: "hang" });
  const look = check(h, "LG10", "f-stand");   // makes the hub ask Watchtower, which does not answer
  await sleep(15500);                          // the hub gave up on the first form and is waiting for the next one
  const down = [await load(), await load(), await load()];
  assert.ok(Math.max(...down.map((x) => x.ms)) < 1000, `loads during the outage: ${down.map((x) => x.ms).join(", ")} ms`);
  assert.ok(down.every((x) => x.due), "and they still say what is due");
  w.set({ get: "ok" });
  await look;
}));
