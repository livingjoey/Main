// A small stand-in for the Watchtower API, for tests and local trials only. It listens on this computer and nowhere else.
// It answers the calls the hub makes (list forms, one form, a question's choices, send a response, list responses) in the
// shapes the hub's own code reads, and it can be told to misbehave: refuse connections, never answer, drop the connection
// after reading a send, answer "OK" with a web page or with nothing, or store a send and then lose the answer.
//
//   import { startStandIn } from "./watchtower-standin.mjs";
//   const wt = await startStandIn();            // wt.base goes into WATCHTOWER_API_BASE (client id "x", secret "y")
//   wt.set({ post: "lost" });                    // how sends behave from now on (see POST_MODES)
//   await wt.refuse(); await wt.accept();        // stop listening (connection refused) / listen again on the same port
//
// Run by hand:  node test/watchtower-standin.mjs 3425   (then POST {"post":"hang"} to /__ctl to change its behaviour)
import { createServer } from "node:http";
import { pathToFileURL } from "node:url";

export const WT_KEYS = { WATCHTOWER_CLIENT_ID: "x", WATCHTOWER_CLIENT_SECRET: "y" };
// post: ok | reset (connection dropped after the send was read, nothing stored) | garbage (200 + a web page, nothing stored)
//       | gateway (stored, but a gateway answers 504 with a web page) | empty (200 + nothing, nothing stored) | lost (stored, then the connection is dropped) | hang (never answers, nothing
//       stored) | hangStored (stored, never answers) | noid (stored, answers 201 with no id) | 500
// get:  ok | garbage | empty | 500 | hang
// made: kept (a stored form keeps the created time it was sent with) | own (Watchtower puts the time it got the form on it)
//       | local (kept, but lists show it as beach time without an offset, like "2026-12-28T10:05:00")
export const POST_MODES = ["ok", "reset", "garbage", "empty", "lost", "hang", "hangStored", "noid", "gateway", "workflow", "500"];

const people = [
  ["u-b1", "Test Supervisor One"], ["u-b2", "Test Captain"], ["u-10", "Test Guard Ten"], ["u-20", "Test Guard Twenty"], ["u-30", "Test Guard Thirty"],
  ...Array.from({ length: 6 }, (_, i) => [`d-b${i + 1}`, `Demo Supervisor ${i + 1}`]),
  ...Array.from({ length: 76 }, (_, i) => [`d-${i + 10}`, `Demo Lifeguard ${i + 10}`])
].map(([id, name]) => ({ id, name }));
const assets = [{ id: "a-1", name: "ATV-1 (70612)" }, { id: "a-2", name: "ATV-2 (70617)" }];
const positions = Array.from({ length: 11 }, (_, i) => ({ id: `p-${i + 1}`, name: `Stand ${i + 1}` }));
const item = (id, label, type, more = {}) => ({ id, label, type, required: false, submittable: true, ...more });
const form = (id, name, fields) => ({ id, name, requiresIncident: false, submittable: true, fields });
export const FORMS = {
  "f-squad": form("f-squad", "Squad Check Out", [
    { id: "s1", title: "Who and when", repeatable: false, items: [item("sq-name", "Name", "users", { required: true, multiple: true }), item("sq-date", "Date", "dateTime", { required: true }), item("sq-unit", "Unit", "select", { required: true, options: ["Squad 4", "Squad 11", "Rescue Truck 4"] })] },
    { id: "s2", title: "Equipment", repeatable: false, items: [item("sq-aed", "AED present", "boolean", { required: true }), item("sq-notes", "Notes", "text")] }
  ]),
  "f-stand": form("f-stand", "Daily Check Out Log", [
    { id: "d0", title: "Who", repeatable: false, items: [item("st-name", "Name", "users", { required: true, multiple: true }), item("st-date", "Date", "dateTime", { required: true })] },
    { id: "d1", title: "Tower Check", repeatable: false, items: [item("st-tower", "Tower #", "positions", { required: true, multiple: true }), item("st-tinv", "Tower Fully Inventoried", "boolean", { required: true }), item("st-tnotes", "Notes", "text")] },
    { id: "d2", title: "Vehicle Check", repeatable: false, items: [item("st-veh", "Vehicle #", "assets", { multiple: true }), item("st-vinv", "Vehicle Fully Inventoried", "boolean"), item("st-vnotes", "Notes", "text")] },
    { id: "d3", title: "Medical Equipment Check", repeatable: false, items: [item("st-fak", "First Aid Kit", "boolean", { required: true }), item("st-oxy", "Oxygen Kit", "boolean", { required: true }), item("st-aed", "AED", "boolean", { required: true }), item("st-mnotes", "Notes", "text")] }
  ]),
  "f-clean": form("f-clean", "Vehicle / Vessel Cleaning", [
    { id: "c0", title: "When", repeatable: false, items: [item("cl-date", "Date", "dateTime", { required: true })] },
    { id: "c1", title: "Type of Cleaning", repeatable: true, items: ["Rinsed top to bottom", "Scrubbed", "Washed with Soap", "Salt Away", "Flushed"].map((l, i) => item(`cl-t${i}`, l, "boolean")) },
    { id: "c2", title: "Vehicles Cleaned", repeatable: false, items: [item("cl-all", "All Vessels", "boolean"), item("cl-assets", "Asset Number(s)", "select", { multiple: true, options: ["70612", "70617", "68992"] }), item("cl-other", "Other", "text")] }
  ]),
  "f-train": form("f-train", "Master Training Log", [
    { id: "t1", title: "Training", repeatable: false, items: [item("tr-who", "Trainee Name", "users", { required: true, multiple: true }), item("tr-start", "Start Time", "dateTime", { required: true }), item("tr-end", "End Time", "dateTime"), item("tr-topic", "Training Topic", "select", { required: true, allowOther: true, options: ["Physical Training", "Swift Water", "Rescue", "EMS", "Vehicle", "Dive", "Misc"] }), item("tr-notes", "Notes", "text")] }
  ])
};

export async function startStandIn({ port = 0, quiet = true } = {}) {
  const ctl = { post: "ok", get: "ok", delay: 0, made: "kept", closed: [] };   // closed: ids of forms that say they cannot be sent through the API
  const beach = (iso) => new Intl.DateTimeFormat("sv-SE", { timeZone: "America/New_York", dateStyle: "short", timeStyle: "medium" }).format(new Date(iso)).replace(" ", "T");
  const responses = Object.fromEntries(Object.keys(FORMS).map((k) => [k, []]));
  const seen = [];
  const sockets = new Set();
  let nextId = 1000;
  const send = (res, status, body, raw, type = "application/json") => { res.writeHead(status, { "content-type": type }); res.end(raw ?? JSON.stringify(body)); };
  const readBody = (req) => new Promise((ok) => { let b = ""; req.on("data", (c) => (b += c)); req.on("end", () => ok(b)); });
  // A response the way a later "list responses" call hands it back: every answer with its question's type and label.
  const store = (formId, body, by = { id: "u-api", name: "Hub Key User" }) => {
    const f = FORMS[formId], defs = f.fields.flatMap((x) => x.items), id = `r-${nextId++}`;
    const named = (list, value) => (Array.isArray(value) ? value : [value]).map((v) => list.find((u) => u.id === (v?.id ?? v)) ?? v);
    const answers = (body?.answers ?? []).map((a) => ({ fieldId: a.fieldId, items: (a.items ?? []).map((i) => {
      const def = defs.find((d) => d.id === i.itemId) ?? {};
      const value = def.type === "users" ? named(people, i.value) : def.type === "assets" ? named(assets, i.value) : def.type === "positions" ? named(positions, i.value) : i.value;
      return { itemId: i.itemId, type: def.type, label: def.label, value };
    }) }));
    responses[formId].unshift({ id, formName: f.name, submittedBy: by, creationDateTime: (ctl.made !== "own" && body?.creationDateTime) || new Date().toISOString(), draft: false, answers });
    return id;
  };
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, "http://x"), path = url.pathname;
    const raw = req.method === "POST" ? await readBody(req) : "";
    let body = null;
    try { body = raw ? JSON.parse(raw) : null; } catch {}
    if (path === "/__ctl") { if (body) Object.assign(ctl, body); return send(res, 200, ctl); }
    if (path === "/__responses") return send(res, 200, responses);
    if (path === "/__seen") return send(res, 200, seen);
    if (path === "/__seed") { const id = store(body.form, body.body, body.by); return send(res, 200, { id }); }
    const entry = { method: req.method, path, query: url.search, at: Date.now(), stored: null };
    seen.push(entry);
    if (!quiet) console.log(req.method, path + url.search);
    const mode = req.method === "POST" ? ctl.post : ctl.get;
    if (ctl.delay) await new Promise((r) => setTimeout(r, ctl.delay));
    let m;
    if (req.method === "POST" && (m = path.match(/^\/v2\/forms\/([^/]+)\/responses$/))) {
      if (!FORMS[m[1]]) return send(res, 404, { message: "Form not found" });
      if (mode === "reset") return req.socket.destroy();
      if (mode === "hang") return;
      if (mode === "garbage") return send(res, 200, null, "<html><body>Service temporarily unavailable</body></html>", "text/html");
      if (mode === "empty") return send(res, 200, null, "");
      if (mode === "workflow") return send(res, 400, { message: "Workflow forms can't be submitted through the API yet" });
      if (mode === "500") return send(res, 500, { message: "Internal error" });
      const id = entry.stored = store(m[1], body);
      if (mode === "lost") return req.socket.destroy();
      if (mode === "hangStored") return;
      if (mode === "gateway") return send(res, 504, null, "<html><body>504 Gateway Time-out</body></html>", "text/html");
      if (mode === "noid") return send(res, 201, { data: {} });
      return send(res, 201, { data: { id } });
    }
    if (mode === "hang") return;
    if (mode === "garbage") return send(res, 200, null, "<html><body>Service temporarily unavailable</body></html>", "text/html");
    if (mode === "empty") return send(res, 200, null, "");
    if (mode === "500") return send(res, 500, { message: "Internal error" });
    if (req.headers["x-client-id"] !== WT_KEYS.WATCHTOWER_CLIENT_ID || req.headers["x-client-secret"] !== WT_KEYS.WATCHTOWER_CLIENT_SECRET) return send(res, 401, { message: "Invalid credentials" });
    if (req.method === "GET" && path === "/v2/forms") return send(res, 200, { data: Object.values(FORMS).map((f) => ({ id: f.id, name: f.name, requiresIncident: false, submittable: true, modifiedDateTime: "2026-12-20T12:00:00Z" })), pagination: { page: 1, hasNextPage: false } });
    if (req.method === "GET" && (m = path.match(/^\/v2\/forms\/([^/]+)$/))) return FORMS[m[1]] ? send(res, 200, { ...FORMS[m[1]], submittable: !ctl.closed.includes(m[1]) }) : send(res, 404, { message: "Form not found" });
    if (req.method === "GET" && (m = path.match(/^\/v2\/forms\/([^/]+)\/items\/([^/]+)\/options$/))) {
      const it = FORMS[m[1]]?.fields.flatMap((x) => x.items).find((i) => i.id === m[2]);
      if (!it) return send(res, 404, { message: "Item not found" });
      return send(res, 200, { data: it.type === "users" ? people : it.type === "assets" ? assets : it.type === "positions" ? positions : [], pagination: { hasNextPage: false } });
    }
    if (req.method === "GET" && (m = path.match(/^\/v2\/forms\/([^/]+)\/responses$/))) {
      let list = responses[m[1]];
      if (!list) return send(res, 404, { message: "Form not found" });
      const q = url.searchParams, t = (r) => Date.parse(r.creationDateTime);
      if (q.get("startDate")) list = list.filter((r) => t(r) >= Date.parse(q.get("startDate")));
      if (q.get("endDate")) list = list.filter((r) => t(r) <= Date.parse(q.get("endDate")));
      if (q.get("modifiedDateTime")) list = list.filter((r) => Date.parse(r.modifiedDateTime ?? r.creationDateTime) >= Date.parse(q.get("modifiedDateTime")));
      const page = Number(q.get("page") || 1), limit = Number(q.get("limit") || 100);
      if (ctl.made === "local") list = list.map((r) => ({ ...r, creationDateTime: beach(r.creationDateTime) }));
      return send(res, 200, { data: list.slice((page - 1) * limit, page * limit), pagination: { page, limit, hasNextPage: page * limit < list.length } });
    }
    return send(res, 404, { message: "No such route" });
  });
  server.on("connection", (s) => { sockets.add(s); s.on("close", () => sockets.delete(s)); });
  const listen = (p) => new Promise((ok, no) => { server.once("error", no); server.listen(p, "127.0.0.1", () => { server.off("error", no); ok(); }); });
  await listen(port);
  const at = server.address().port;
  const close = () => new Promise((ok) => { server.close(() => ok()); for (const s of sockets) s.destroy(); });
  return {
    port: at,
    base: `http://127.0.0.1:${at}`,
    env: { WATCHTOWER_API_BASE: `http://127.0.0.1:${at}`, ...WT_KEYS },
    set: (o) => Object.assign(ctl, o),
    responses: (formId) => responses[formId],
    stored: (formId) => responses[formId].length,
    seen,
    sends: () => seen.filter((e) => e.method === "POST"),
    seed: (formId, body, by) => store(formId, body, by),
    refuse: close,              // nothing listens: the next call is refused before a single byte is sent
    accept: async () => { if (!server.listening) await listen(at); },   // listen again on the same port
    stop: close
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const wt = await startStandIn({ port: Number(process.argv[2]) || 3425, quiet: false });
  console.log(`stand-in Watchtower on ${wt.base} pid ${process.pid}`);
}
