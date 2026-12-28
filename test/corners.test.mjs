// Checks for the less used pages: messages to picked guards.
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { createECDH, randomBytes } from "node:crypto";
import { startHub, PIN } from "./helpers.mjs";

test("a message to picked guards says who did not get it", async () => {
  const got = [];
  const push = http.createServer((req, res) => { got.push(req.url); req.resume(); res.writeHead(201); res.end(); });
  await new Promise((ok) => push.listen(0, "127.0.0.1", ok));
  const h = await startHub({ PUSH_TEST_HOSTS: "127.0.0.1" });
  try {
    const phone = createECDH("prime256v1"), sub = { endpoint: `http://127.0.0.1:${push.address().port}/lg30`, keys: { p256dh: phone.generateKeys().toString("base64url"), auth: randomBytes(16).toString("base64url") } };
    assert.equal((await h.guard("/public/push/subscribe", "LG30", PIN, { method: "POST", body: { sub, device: "Test phone", prefs: {} } })).status, 200);
    const send = (to) => h.admin("/store/push/message", "POST", { to, text: "Meet at Stand 9" });
    // LG30 has alerts on, LG20 has not, and there is no LG77. "30" is how the schedule can show LG30.
    const some = await send(["30", "lg20", "LG77", "LG30"]);
    assert.equal(some.status, 200);
    assert.deepEqual([some.body.guards, some.body.noAlerts, some.body.unknown], [1, ["LG20"], ["LG77"]]);
    assert.equal(got.length, 1);
    const typo = await send(["LG77"]);
    assert.deepEqual([typo.status, typo.body.error], [400, "Nobody has the number LG77."]);
    assert.equal((await send(["LG20"])).body.error, "None of those guards have alerts on.");
    const all = await send("all");
    assert.deepEqual([all.status, all.body.guards, all.body.unknown], [200, 1, []]);
  } finally { await h.stop(); await new Promise((ok) => { push.close(ok); push.closeAllConnections(); }); }
});
