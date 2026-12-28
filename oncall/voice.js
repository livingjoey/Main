// The dispatcher's voice (Joey, Dec 28: a female dispatch voice). Used wherever ECC talks: On Call, Command and Radio training.
// Browsers do not say whether a voice is a man or a woman, so the ones known to be women are listed here by name, best first.
// Names from the Readium speech project (github.com/readium/speech, json/en.json). Kept on the device in bp-oncall-voice.
const VOICE = (() => {
  const US = ['Ava', 'Zoe', 'Allison', 'Samantha', 'Joelle', 'Nicky', 'AvaMultilingual', 'EmmaMultilingual', 'Emma', 'Jenny', 'Aria', 'Michelle', 'Google US English', 'Zira', 'en-us-x-(?:tpc|iob|iog|tpf|sfg)', '(?:Google|Chrome OS) US English [12578]'];
  const ELSE = ['Serena', 'Kate', 'Stephanie', 'Martha', 'Sonia', 'Libby', 'Google UK English Female', 'Hazel', 'Susan', 'Karen', 'Matilda', 'Catherine', 'Natasha', 'Clara', 'Heather', 'Linda', 'Moira', 'Emily', 'Fiona', 'Tessa', 'Molly', 'en-gb-x-gb[acg]', 'en-au-x-au[ac]', '(?:Google|Chrome OS) UK English [2467]', '(?:Google|Chrome OS) Australian English [13]'];
  const rx = l => l.map(n => new RegExp(`(?:^|[^a-z0-9])${n}(?![a-z0-9]| [0-9])`, 'i')), WOMEN = [...rx(US), ...rx(ELSE)];
  const MEN = /\b(?:male|Alex|Aaron|Evan|Nathan|Tom|Fred|Daniel|Arthur|Oliver|Jamie|Gordon|Lee|Rishi|Aman|Reed|Rocko|Eddy|Ralph|Albert|Junior|Grandpa|David|Mark|George|James|Richard|Ravi|Sean|Guy|Eric|Roger|Steffan|Christopher|Andrew|Brian|AndrewMultilingual|BrianMultilingual|Ryan|Thomas|William|Liam|Connor|en-us-x-(?:iom|iol|tpd)|(?:Google|Chrome OS) US English [346])\b/i;
  const KEY = 'bp-oncall-voice', synth = () => window.speechSynthesis, lang = v => String(v.lang).replace('_', '-');
  let pick = 'auto'; try { pick = localStorage.getItem(KEY) || 'auto'; } catch {}
  const english = () => { try { return synth().getVoices().filter(v => /^en\b/i.test(lang(v))); } catch { return []; } };
  const rank = v => WOMEN.findIndex(r => r.test(v.name)), good = v => /premium/i.test(v.name) ? 0 : /enhanced|natural/i.test(v.name) ? 1 : 2;
  // the women's voices on this device, best first; one that needs the internet is left out while there is none
  const women = () => english().filter(v => rank(v) >= 0 && !(v.localService === false && navigator.onLine === false)).map((v, i) => [rank(v), good(v), i, v]).sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]).map(x => x[3]);
  const NAMES = { US: 'US', GB: 'British', AU: 'Australian', CA: 'Canadian', IE: 'Irish', ZA: 'South African', NZ: 'New Zealand' };
  const label = v => { const land = NAMES[lang(v).split('-')[1]?.toUpperCase()], n = v.name.replace(/^Microsoft /, '').replace(/^Android.*Google /, '').replace(/Multilingual/, '').replace(/ Online\b/, '').replace(/ - English.*$/, '').replace(/ \(English.*?\)+$/, ''); return land && !/English/.test(n) ? `${n}, ${land}` : n; };
  // what ECC speaks with now: { voice, pitch, sure }. No known woman's voice: any voice not known to be a man's, or the device's own, pitched up.
  const now = () => { if (pick === 'device') return { voice: null, pitch: .9, sure: true }; const w = women(), v = w.find(v => v.voiceURI === pick) || w[0]; if (v) return { voice: v, pitch: 1, sure: true };
    const e = english(), us = e.filter(v => /^en-us/i.test(lang(v))), own = us.find(v => v.default) || us[0] || e[0], o = [own, ...us, ...e].find(v => v && !MEN.test(v.name)); return { voice: o || own || null, pitch: o ? 1.15 : 1.4, sure: false }; };
  const dress = u => { const n = now(); if (n.voice) { u.voice = n.voice; u.lang = lang(n.voice); } else if (pick !== 'device') u.lang = 'en-US'; u.pitch = n.pitch; return u; };
  const options = () => { const seen = new Set(); return [['auto', 'Female, best on this device'], ...women().map(v => [v.voiceURI, label(v)]).filter(([, l]) => !seen.has(l) && seen.add(l)), ['device', 'This device\u2019s own voice']]; };
  const set = id => { pick = id; try { localStorage.setItem(KEY, id); } catch {} };
  // the row on the start screen: a list and a button to hear it. Phones load their voices late, so the list fills in when they come.
  const row = () => synth() ? '<div id="voice"><label for="vpick">Dispatcher\u2019s voice</label><select id="vpick"></select><button id="vhear">Hear it</button><p id="vnote" hidden>This device does not list a female voice by name, so its own voice is used, pitched higher.</p></div>' : '';
  const fill = () => { const s = document.getElementById('vpick'); if (!s) return; const o = options(); s.replaceChildren(...o.map(([v, t]) => new Option(t, v))); s.value = o.some(x => x[0] === pick) ? pick : 'auto'; document.getElementById('vnote').hidden = now().sure || !english().length; };
  const hear = () => { try { synth().cancel(); const u = new SpeechSynthesisUtterance('Beach Patrol from ECC, stand by for a call.'); u.rate = 1.08; synth().speak(dress(u)); } catch {} };
  const wire = () => { const s = document.getElementById('vpick'); if (!s) return; fill(); s.onchange = () => { set(s.value); fill(); hear(); }; document.getElementById('vhear').onclick = hear; };
  synth()?.addEventListener?.('voiceschanged', fill);
  return { dress, now, women, options, set, row, wire, get pick() { return pick; } };
})();
