// The voices on the radio (Joey, Dec 28: a female dispatcher, a male partner and guards, and lifelike).
// The built-in lines are recordings (voice-<pack>.bin, listed in voice-lines.js, made by tools/oncall-voices). They sound the same on every
// device and need no speech support. A line nobody recorded, such as one from the scenario maker, is read by the device's own voice.
// Browsers do not say whether a voice is a man or a woman, so the known ones are listed here by name, best first.
// Names from the Readium speech project (github.com/readium/speech, json/en.json). The dispatcher picked is kept on the device in bp-oncall-voice.
const VOICE = (() => {
  const PACK = document.currentScript?.dataset.pack, LINES = PACK && typeof VOICE_LINES === 'object' ? VOICE_LINES[PACK] : null;
  const rx = l => l.map(n => new RegExp(`(?:^|[^a-z0-9])${n}(?![a-z0-9]| [0-9])`, 'i'));
  const WOMEN = rx(['Ava', 'Zoe', 'Allison', 'Samantha', 'Joelle', 'Nicky', 'AvaMultilingual', 'EmmaMultilingual', 'Emma', 'Jenny', 'Aria', 'Michelle', 'Google US English', 'Zira', 'en-us-x-(?:tpc|iob|iog|tpf|sfg)', '(?:Google|Chrome OS) US English [12578]',
    'Serena', 'Kate', 'Stephanie', 'Martha', 'Sonia', 'Libby', 'Google UK English Female', 'Hazel', 'Susan', 'Karen', 'Matilda', 'Catherine', 'Natasha', 'Clara', 'Heather', 'Linda', 'Moira', 'Emily', 'Fiona', 'Tessa', 'Molly', 'en-gb-x-gb[acg]', 'en-au-x-au[ac]', '(?:Google|Chrome OS) UK English [2467]', '(?:Google|Chrome OS) Australian English [13]']);
  const MEN = rx(['Evan', 'Nathan', 'Tom', 'Aaron', 'Alex', 'AndrewMultilingual', 'Andrew', 'BrianMultilingual', 'Brian', 'Guy', 'Christopher', 'Eric', 'Roger', 'Steffan', 'en-us-x-(?:iom|iol|tpd)', '(?:Google|Chrome OS) US English [346]', 'David', 'Mark', 'Google UK English Male',
    'Jamie', 'Oliver', 'Daniel', 'Arthur', 'Ryan', 'Thomas', 'George', 'Lee', 'Gordon', 'William', 'Liam', 'Richard', 'James', 'Connor', 'Sean', 'Rishi', 'en-gb-x-(?:rjs|gb[bd])', 'en-au-x-au[bd]', '(?:Google|Chrome OS) UK English [135]']);
  const KEY = 'bp-oncall-voice', synth = () => window.speechSynthesis, lang = v => String(v.lang).replace('_', '-');
  let pick = 'auto'; try { pick = localStorage.getItem(KEY) || 'auto'; } catch {}

  /* the device's voices */
  const english = () => { try { return synth().getVoices().filter(v => /^en\b/i.test(lang(v))); } catch { return []; } };
  const good = v => /premium/i.test(v.name) ? 0 : /enhanced|natural/i.test(v.name) ? 1 : 2;
  // known voices of one kind, best first; one that needs the internet is left out while there is none
  const known = list => english().map((v, i) => [list.findIndex(r => r.test(v.name)), good(v), i, v]).filter(x => x[0] >= 0 && !(x[3].localService === false && navigator.onLine === false)).sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]).map(x => x[3]);
  const NAMES = { US: 'US', GB: 'British', AU: 'Australian', CA: 'Canadian', IE: 'Irish', ZA: 'South African', NZ: 'New Zealand' };
  const label = v => { const land = NAMES[lang(v).split('-')[1]?.toUpperCase()], n = v.name.replace(/^Microsoft /, '').replace(/^Android.*Google /, '').replace(/Multilingual/, '').replace(/ Online\b/, '').replace(/ - English.*$/, '').replace(/ \(English.*?\)+$/, ''); return land && !/English/.test(n) ? `${n}, ${land}` : n; };
  // Which device voice someone gets: { voice, pitch }. With no known voice of that kind it is the device's own, pitched up for a woman or down for a man.
  const device = who => { const role = roleOf(who); if (role === 'x') return { voice: null, pitch: 1.12 }; if (role !== 'e') { const m = known(MEN), v = m[+role[1] % Math.min(3, m.length)] || m[0]; return v ? { voice: v, pitch: 1 } : { voice: null, pitch: .75 }; }
    if (pick === 'device') return { voice: null, pitch: .9 }; const w = known(WOMEN), v = w.find(v => v.voiceURI === pick) || w[0]; if (v) return { voice: v, pitch: 1 };
    const e = english(), us = e.filter(v => /^en-us/i.test(lang(v))), own = us.find(v => v.default) || us[0] || e[0], o = [own, ...us, ...e].find(v => v && !MEN.some(r => r.test(v.name))); return { voice: o || own || null, pitch: o ? 1.15 : 1.4 }; };
  const read = (who, text) => { if (!synth()) return; try { const u = new SpeechSynthesisUtterance(text.replace(/\b(\d\d):(\d\d)\b/g, '$1 $2')), d = device(who); if (d.voice) { u.voice = d.voice; u.lang = lang(d.voice); } u.pitch = d.pitch; u.rate = 1.08; synth().speak(u); } catch {} };

  /* the recordings */
  const roleOf = who => who === 'ECC' ? 'e' : who === 'Partner' ? 'p' : /^(Medic|EMS|PD)$/.test(who) ? 'm' : /^(Stand|Squad|UTV|Ski) \d/.test(who) ? 'g' + parseInt(who.match(/\d+/)[0]) % 3 : who === 'Rescue Boat' ? 'g0' : 'x';
  // The recordings that make up a line, the longest pieces first ("9 from 6," + "do you copy?"), or null when some of it was never recorded.
  const pieces = (who, text) => { const said = LINES?.[roleOf(who)], w = text.trim().replace(/\b(\d\d):(\d\d)\b/g, '$1: :$2').split(/\s+/) /* a time is an hour and a minute: "14:12." is "14:" and ":12." */, out = []; if (!said) return null; for (let i = 0; i < w.length;) { let j = w.length; while (j > i && !Object.hasOwn(said, w.slice(i, j).join(' '))) j--; if (j === i) return null; const t = w.slice(i, j).join(' '); out.push([t, ...said[t]]); i = j; } return out; };
  // A guard or unit answering says only "Squad 4 copies"; the rest of the line is there to read (Joey, Dec 28). ECC and Stand 9 give orders, so they are heard in full.
  const aloud = (who, text) => who !== 'ECC' && who !== 'Stand 9' && text.match(/^((?:[A-Z]\w* ){0,2}\d+ copies|Rescue Boat copies)[.,]/)?.[1].concat('.') || text;
  let bin = null, ctx = null, plain = false, job = 0, busy = false, playing = []; const ready = new Map();
  const load = () => bin ??= fetch(`voice-${PACK}.bin`).then(r => r.ok ? r.arrayBuffer() : Promise.reject()).catch(() => { bin = null; throw 0; });
  if (LINES) load().catch(() => {});
  // A browser lets a page make sound only after a tap, so the first one opens the speaker.
  const wake = () => { try { ctx ??= new (window.AudioContext || webkitAudioContext)(); if (ctx.state !== 'running') ctx.resume(); } catch {} }; for (const e of ['click', 'touchend', 'keydown']) addEventListener(e, wake, true);
  const clip = async ([t, at, n]) => { if (ready.has(at)) return ready.get(at); const b = await ctx.decodeAudioData((await load()).slice(at, at + n)), d = b.getChannelData(0); let a = 0, z = d.length - 1; while (a < z && Math.abs(d[a]) < .012) a++; while (z > a && Math.abs(d[z]) < .012) z--; // mp3 adds silence at both ends
    const c = { b, from: Math.max(0, a / b.sampleRate - .02), to: Math.min(b.duration, z / b.sampleRate + .05), gap: /[.?!]$/.test(t) ? .16 : /[,:]$/.test(t) ? .07 : 0 }; ready.set(at, c); return c; };
  const stop = () => { job++; busy = false; for (const s of playing) try { s.stop(); } catch {} playing = []; try { synth()?.cancel(); } catch {} };
  const speak = async (who, text) => { text = aloud(who, text); stop(); const me = job, p = who === 'ECC' && pick !== 'auto' || plain ? null : pieces(who, text); if (!p) return read(who, text); wake(); if (!ctx) return read(who, text); busy = true;
    try { const c = await Promise.race([Promise.all(p.map(clip)), new Promise((_, no) => setTimeout(no, 4000))]); if (me !== job) return; let t = ctx.currentTime + .03; playing = c.map(c => { const s = ctx.createBufferSource(); s.buffer = c.b; s.connect(ctx.destination); s.start(t, c.from, c.to - c.from); t += c.to - c.from + c.gap; return s; }); playing.at(-1).onended = () => { if (me === job) busy = false; }; }
    catch { if (me === job) { busy = false; read(who, text); } } };
  // One call, one set of voices: if any of its radio lines was never recorded, the whole call is read by the device.
  const cast = said => plain = said.some(([who, t]) => t && !pieces(who, aloud(who, t)));

  /* the row on the start screen: a list and a button to hear it. Phones load their voices late, so the list fills in when they come. */
  const options = () => { const seen = new Set(); return [['auto', LINES ? 'Lifelike, female' : 'Female, best on this device'], ...known(WOMEN).map(v => [v.voiceURI, label(v)]).filter(([, l]) => !seen.has(l) && seen.add(l)), ...synth() ? [['device', 'This device\u2019s own voice']] : []]; };
  const set = id => { pick = id; try { localStorage.setItem(KEY, id); } catch {} };
  const row = () => '<div id="voice"><label for="vpick">Dispatcher\u2019s voice</label><select id="vpick"></select><button id="vhear">Hear it</button></div>';
  const fill = () => { const s = document.getElementById('vpick'); if (!s) return; const o = options(); s.replaceChildren(...o.map(([v, t]) => new Option(t, v))); s.value = o.some(x => x[0] === pick) ? pick : 'auto'; };
  const hear = () => { plain = false; speak('ECC', 'Beach Patrol from ECC, stand by for a call.'); };
  const wire = () => { const s = document.getElementById('vpick'); if (!s) return; fill(); s.onchange = () => { set(s.value); hear(); }; document.getElementById('vhear').onclick = hear; };
  synth()?.addEventListener?.('voiceschanged', fill);
  return { speak, stop, cast, aloud, pieces, device, options, set, row, wire, get busy() { return busy || !!synth()?.speaking; }, get playing() { return busy; } };
})();
