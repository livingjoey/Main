// Every line On Call, Stand 9 Command and Radio training can say with a recorded voice, read from the game's own files.
// Long lines with a changing part ("9 from 6," + "do you copy?") are kept in pieces; oncall/voice.js puts the pieces together.
// role: e = ECC, p = Partner, m = Medic, EMS and PD, g0 g1 g2 = guards and units (their number, divided by three), x = patients.
import { readFileSync } from "node:fs";
const read = (f) => readFileSync(new URL(`../../oncall/${f}`, import.meta.url), "utf8");
export const roleOf = (who) => who === "ECC" ? "e" : who === "Partner" ? "p" : /^(Medic|EMS|PD)$/.test(who) ? "m" : /^(Stand|Squad|UTV|Ski) \d/.test(who) ? "g" + parseInt(who.match(/\d+/)[0]) % 3 : who === "Rescue Boat" ? "g0" : "x";
const N = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], beach = (n) => n === 1 ? "Manatee Beach" : n < 5 ? "Cortez Beach" : "Coquina Beach";
// The same rule as VOICE.aloud in oncall/voice.js: a unit that answers says only "Squad 4 copies."
const aloud = (who, t) => who !== "ECC" && who !== "Stand 9" && t.match(/^((?:[A-Z]\w* ){0,2}\d+ copies|Rescue Boat copies)[.,]/)?.[1].concat(".") || t;
const STR = String.raw`'((?:\\.|[^'\\])*)'|"((?:\\.|[^"\\])*)"`, strings = (s) => [...s.matchAll(new RegExp(STR, "g"))].map((m) => (m[1] ?? m[2]).replace(/\\(.)/g, "$1"));

export function lines() {
  const out = { game: [], command: [], comms: [] }, add = (pack, role, ...t) => t.flat().forEach((t) => { if (!out[pack].some((l) => l[0] === role && l[1] === t)) out[pack].push([role, t]); });
  // On Call
  const calls = read("calls.js"), tips = [...calls.matchAll(/^\s*next: (.*)$/gm)].flatMap((m) => strings(m[1]));
  const places = N.flatMap((n) => [`${beach(n)}, Stand ${n}`, `${beach(n)}, north of Stand ${n}`]);
  for (const [, f, a, b] of calls.matchAll(new RegExp(String.raw`\b(tone|copy|ack|update|arrive|aboard): (?:${STR})`, "g"))) {
    const t = (a ?? b).replace(/\\(.)/g, "$1");
    if (f === "arrive" || f === "aboard") { const [who, ...rest] = t.split(": "); add("game", roleOf(who), rest.join(": ")); continue; }
    if (f === "copy") { add("game", "p", aloud("Partner", t)); continue; }
    if (!t.includes("{P}")) { add("game", "e", t.replace(" {T}.", "")); continue; }
    add("game", "e", places.map((p) => t.replace("{P}", p).replace("{C}", p.startsWith("Manatee") ? "Holmes Beach" : "Bradenton Beach")));
  }
  const units = [...calls.match(/const UNITS = \{[^]*?\};/)[0].matchAll(/short: '([^']+)'/g)].map((m) => m[1]);
  for (const u of ["Squad 4", "UTV 4", "Ski 4"]) add("game", "e", `${u}, copy.`, `${u}, do you need EMS?`);
  add("game", "e", "Beach Patrol from ECC, stand by for a call.", units.flatMap((u) => [`${u} is on the way.`, u, `and ${u}`]), "are on the way.");
  const two = (n) => String(n).padStart(2, "0"); // the time, for "Copy Squad 4, 14:12."
  add("game", "e", ["Squad 4", "Squad 11", "UTV 4", "Ski 4", "Rescue Boat"].map((u) => `Copy ${u},`), Array.from({ length: 24 }, (_, h) => `${two(h)}:`), Array.from({ length: 60 }, (_, m) => `:${two(m)}.`));
  add("game", "p", ["Squad 4", "Squad 11", "UTV 4", "Ski 4", "Rescue Boat"].map((u) => `${u} copies.`), tips);
  add("game", roleOf("Ski 4"), "Ski 4 copies.");
  add("game", "m", "Hey, what do you have?", "Got it, great work. We will take it from here.", "Okay. I will need to ask a few of those again.", "We are setting up, stay with it.", tips);
  // Stand 9 Command
  const cmd = read("command.js"), list = (name) => new Function(`return ${cmd.match(new RegExp(String.raw`const ${name} = (\[[^]*?\]);\n`))[1]}`)();
  const down = list("DOWN"), jobs = list("CALLS"), low = (s) => s.toLowerCase(), C = "command";
  const all = [...jobs.map((c) => `${low(c.t)}. ${c.d}.`), ...down.map(([t, d]) => `${low(t)}. ${d[0].toUpperCase() + d.slice(1)}.`)];
  for (const n of N) add(C, roleOf("Stand " + n), `9 from ${n},`);
  for (const u of ["Squad 4", "Squad 11", "UTV 4", "Ski 4", "Rescue Boat"]) add(C, roleOf(u), `9 from ${u},`);
  for (const g of ["g0", "g1", "g2"]) add(C, g, down.map((d) => `going down for enforcement, ${d[1]}.`), "I have a medical just north of me, investigating.", "I have a swimmer in trouble in front of me, going in.", "in front of me:", N.map((n) => `I have eyes on Stand ${n}:`), all,
    "we need EMS here before we can clear.", "we need a medic here.", "we need an EMT here.", "we could use more hands.", "do you copy?",
    jobs.filter((c) => c.k === "medical").map((c) => `it is ${{ "Heat illness": "heat illness", "Chest pain": "chest pain", "Not breathing": "someone not breathing" }[c.t] || "a " + low(c.t)}.`), "Yes on backup, and we need EMS.", "Yes on backup.", "Negative on backup, I have it.");
  add(C, "g0", "In front of Stand 9:");
  add(C, "e", "Stand 9 from ECC,", [...jobs.map((c) => c.t), ...down.map((d) => d[0]), "Medical", "Dog bite"].map((t) => `a patron called 911 for ${low(t)}`), "EMS is on the way. Can you respond?", "PD is on the way. Can you respond?",
    N.flatMap((n) => [`by Stand ${n}.`, `second caller at Stand ${n}, the patient is much worse.`, `the dog by Stand ${n} bit a patron. EMS is on the way.`, `callers report a fight by Stand ${n}.`]));
  // Radio training: the nine built-in drills
  const DRILLS = new Function(`${read("drills.js").replace(/^const DRILLS/m, "var DRILLS")}\nreturn DRILLS;`)();
  for (const d of DRILLS.FIRST) { if (d.line) add("comms", roleOf(d.who), aloud(d.who, d.line)); for (const r of d.reply) add("comms", roleOf(r.who), aloud(r.who, r.t)); }
  for (const n of N) if (n !== 9) add("comms", "g0", `${n} from 9,`); add("comms", "g0", "say again. I did not get all of that.");
  return out;
}
if (process.argv[1]?.endsWith("lines.mjs")) console.log(JSON.stringify(lines()));
