{
const $ = i => document.getElementById(i), V = THREE, MPH = 2.237;
const OVER = 10, SAND = 10, SLOW = 15, SWIM = 15, SWIMOUT = 100; // sample limits, mph: how far over on a call, sand, rolling through a red, jet ski near swimmers (metres from the beach). Street limits come from the map.
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a)), clamp = (v, a, b) => Math.min(b, Math.max(a, v)), ease = (a, b, k, dt) => a + (b - a) * (1 - Math.exp(-k * dt));
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
// Any touch screen gets the stick, also a tablet with a keyboard or trackpad attached.
const hasTouch = navigator.maxTouchPoints > 0 || matchMedia('(any-pointer: coarse)').matches, calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
let snapCam = true, T = 0, run = 0, S = null, mode = 'menu', waits = [], paused = false, best = {};
try { best = JSON.parse(localStorage.getItem('bp-oncall') || '{}'); } catch {}

// Opened from the hub: ?call=<id>&hub=play saves the score there, hub=try is an admin having a look.
const Q = new URLSearchParams(location.search), HUB = parent !== self && Q.get('hub') || '', ONLY = HUB && CALLS[Q.get('call')] ? Q.get('call') : '';
const post = o => parent.postMessage(o, location.origin); let sent = null;
const save = () => { if (HUB !== 'play' || !sent) return; $('save').textContent = 'Saving your score…'; $('resave').hidden = true; post({ oc: 'done', ...sent }); };
if (HUB) addEventListener('message', e => { if (e.origin !== location.origin || e.source !== parent || !$('save')) return; if (e.data?.oc === 'saved') { sent = null; $('save').textContent = 'Your score is saved.'; } if (e.data?.oc === 'failed') { $('save').textContent = 'Your score was not saved. ' + e.data.why; $('resave').hidden = false; } });
const canvas = $('c'), ren = new V.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
ren.shadowMap.enabled = true; ren.shadowMap.type = V.PCFSoftShadowMap; ren.toneMapping = V.NoToneMapping;
const cam = new V.PerspectiveCamera(38, 1, 2, 700), look = new V.Vector3(617, 0, 1844), eye = new V.Vector3(617, 60, 1880);
const size = () => { const w = canvas.clientWidth || innerWidth, h = canvas.clientHeight || innerHeight; ren.setPixelRatio(Math.min(devicePixelRatio || 1, hasTouch ? 1.75 : 2)); ren.setSize(w, h, false); cam.aspect = w / h; cam.updateProjectionMatrix(); snapCam = true; };
document.body.classList.toggle('touch', hasTouch);
// Turning the tablet mid-call: iPads can report the new size late, so follow the canvas itself.
new ResizeObserver(() => size()).observe(canvas); size();

/* sound */
let AC, master, wail, wailG, eng, engG, mute = false;
const audio = () => { if (AC) return void AC.resume?.(); try { AC = new (window.AudioContext || webkitAudioContext)(); master = AC.createGain(); master.gain.value = mute ? 0 : .5; master.connect(AC.destination);
  const mk = (type, g, f) => { const o = AC.createOscillator(), k = AC.createGain(), l = AC.createBiquadFilter(); o.type = type; l.type = 'lowpass'; l.frequency.value = f; k.gain.value = 0; o.connect(l); l.connect(k); k.connect(master); o.start(); return [o, k]; };
  [wail, wailG] = mk('sawtooth', 0, 1500); [eng, engG] = mk('triangle', 0, 260); } catch { AC = null; } };
const beep = (f, d = .12, g = .22, type = 'sine') => { if (!AC || mute) return; const o = AC.createOscillator(), k = AC.createGain(), t = AC.currentTime; o.type = type; o.frequency.value = f; k.gain.setValueAtTime(g, t); k.gain.exponentialRampToValueAtTime(.001, t + d); o.connect(k); k.connect(master); o.start(t); o.stop(t + d); };
const speak = s => { if (mute || !AC || !window.speechSynthesis) return; try { speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(s.replace(/^[^:]{2,20}: /, '')); u.rate = 1.08; u.pitch = .9; speechSynthesis.speak(u); } catch {} };
$('mute').onclick = () => { mute = !mute; audio(); if (master) master.gain.value = mute ? 0 : .5; if (mute) window.speechSynthesis?.cancel(); $('mute').textContent = mute ? 'Sound off' : 'Sound on'; };

/* waiting on the game clock, dropped when a call is left */
const until = f => new Promise(r => waits.push({ f, r, run })), wait = s => { const t = T + s; return until(() => T >= t); };

/* radio */
let line = null;
function say(who, text, voice = true) { return new Promise(r => { line?.r(); line = { who, text, at: T, r, run }; $('rad').hidden = false; $('rwho').textContent = who; $('rtx').textContent = ''; $('rad').className = who === 'ECC' ? 'ecc' : who === 'You' ? 'me' : ''; if (who === 'ECC') { beep(980, .09); setTimeout(() => beep(1240, .12), 90); } if (voice && who !== 'You') speak(text); }); }
$('rad').onclick = () => { if (line) line.at = -99; };
const radioStep = () => { if (!line) return; const n = (T - line.at) * 48 | 0; $('rtx').textContent = line.text.slice(0, n); if (n > line.text.length + 40) { const r = line.r; line = null; r(); } };
let hideAt = 0;

/* bottom sheet */
const sheet = (html, cls = '') => { $('sheet').className = 'on ' + cls; $('sheet').innerHTML = html; document.body.dataset.sheet = cls || '1'; };
const shut = () => { $('sheet').className = ''; $('sheet').innerHTML = ''; delete document.body.dataset.sheet; };
const pickOne = (title, list) => new Promise(r => { sheet(`<h3>${esc(title)}</h3><div class="opts">${list.map((t, i) => `<button data-i="${i}">${esc(t)}</button>`).join('')}</div>`); $('sheet').querySelectorAll('[data-i]').forEach(b => b.onclick = () => { beep(600, .05); shut(); r(+b.dataset.i); }); });
const pickMany = (title, note, list, go, max = 99) => new Promise(r => { const on = new Set(); sheet(`<h3>${esc(title)}</h3><p>${esc(note)}</p><div class="opts many">${list.map((t, i) => `<button data-i="${i}" aria-pressed="false"><b>${esc(t[0])}</b>${t[1] ? `<small>${esc(t[1])}</small>` : ''}</button>`).join('')}</div><button class="go" id="go">${esc(go)}</button>`);
  $('sheet').querySelectorAll('[data-i]').forEach(b => b.onclick = () => { const i = +b.dataset.i; on.has(i) ? on.delete(i) : on.size < max && on.add(i); b.setAttribute('aria-pressed', on.has(i)); beep(on.has(i) ? 700 : 480, .05); }); $('go').onclick = () => { shut(); r([...on]); }; });
const shuffle = a => a.map(v => [Math.random(), v]).sort((x, y) => x[0] - y[0]).map(v => v[1]);
let toastT = 0; const toast = (t, bad) => { $('toast').textContent = t; $('toast').className = 'on' + (bad ? ' bad' : ''); toastT = T + 3.2; if (bad) beep(190, .3, .3, 'square'); };
const goal = (t, sub = '') => { $('goal').textContent = t; $('sub').textContent = sub; };

/* scoring */
const mark = (cat, ok, text, why = '', pts = 0, crit = 0) => S?.marks.push({ cat, ok, text, why, pts, crit, t: T - S.t0 });
const once = (key, ...m) => { if (!S || S.seen[key]) return false; S.seen[key] = 1; mark(...m); return true; };

/* the truck */
const sq = W.squad(4), jet = W.ski(), yak = W.kayak(), P = { x: 0, z: 0, y: 0, h: 0, v: 0, vx: 0, vz: 0, boat: false, lights: false, siren: false }, me = W.guard('#c98d63'), pal = W.guard('#f2c9a5'); me.visible = pal.visible = false;
const key = {}; const stick = { on: 0, x: 0, y: 0 };
addEventListener('keydown', e => { if (e.repeat) return; key[e.key.toLowerCase()] = 1; if (/^(arrow|\s)/i.test(e.key) && mode !== 'menu') e.preventDefault(); if (mode === 'drive') { if (e.key === 'l') $('lights').click(); if (e.key === 'k') $('siren').click(); } if (e.key === ' ' && cpr) tap(); });
addEventListener('keyup', e => key[e.key.toLowerCase()] = 0); addEventListener('blur', () => { for (const k in key) key[k] = 0; stick.on = stick.x = stick.y = 0; });
const pad = $('pad'), knob = $('knob');
{ let id = null, cx, cy, d; const mv = e => { let x = (e.clientX - cx) / (d * .41), y = (e.clientY - cy) / (d * .41); const m = Math.hypot(x, y); if (m > 1) { x /= m; y /= m; } stick.x = x; stick.y = y; knob.style.transform = `translate(${x * d * .33}px,${y * d * .33}px)`; };
  const drop = () => { id = null; stick.on = stick.x = stick.y = 0; knob.style.transform = ''; };
  addEventListener('resize', drop); // the ring moves when the tablet is turned
  pad.addEventListener('pointerdown', e => { if (id !== null) return; audio(); id = e.pointerId; pad.setPointerCapture(id); const r = $('ring').getBoundingClientRect(); d = r.width; cx = r.left + d / 2; cy = r.top + r.height / 2; stick.on = 1; mv(e); e.preventDefault(); });
  pad.addEventListener('pointermove', e => e.pointerId === id && mv(e)); for (const n of ['pointerup', 'pointercancel']) pad.addEventListener(n, e => { if (e.pointerId === id) drop(); }); }
let braking = false; for (const [n, v] of [['pointerdown', true], ['pointerup', false], ['pointercancel', false], ['pointerleave', false]]) $('brake').addEventListener(n, () => braking = v);
const tog = (b, k) => $(b).onclick = () => { audio(); P[k] = !P[k]; if (k === 'siren' && P.siren) P.lights = true; if (k === 'lights' && !P.lights) P.siren = false; paint(); };
const paint = () => { $('lights').setAttribute('aria-pressed', P.lights); $('siren').setAttribute('aria-pressed', P.siren); }; tog('lights', 'lights'); tog('siren', 'siren');

const onSand = () => !P.boat && W.onSand(P.x, P.z), hitBox = W.hit;
const bump = () => { shake = .5; beep(90, .25, .4, 'square'); once('bump' + (P.z / 30 | 0) + (P.x / 30 | 0), 'drive', false, P.boat ? 'Ran the jet ski aground' : 'Hit something with the truck', 'You cannot help anyone if you do not get there.', 12) && toast(P.boat ? 'Too shallow' : 'You hit something', true); P.v *= -.15; };
let edgeT = 0; const edge = t => { if (T > edgeT) { edgeT = T + 5; toast(t); } };
function drive(dt) {
  const kx = (key.arrowright || key.d ? 1 : 0) - (key.arrowleft || key.a ? 1 : 0), ky = (key.arrowup || key.w ? 1 : 0) - (key.arrowdown || key.s ? 1 : 0), top = P.boat ? 25 : onSand() ? 12 : 27;
  if (stick.on && Math.hypot(stick.x, stick.y) > .18) {
    const m = Math.hypot(stick.x, stick.y), d = wrap(Math.atan2(stick.x, stick.y) - P.h), back = !P.boat && Math.abs(d) > 2.2 && P.v < 2.5 && (P.rev || 0) < 1.3; P.rev = back ? (P.rev || 0) + dt : Math.abs(d) < 1.2 ? 0 : P.rev; // back up a little, then swing around
    if (back) { P.v = Math.max(P.v - 9 * dt, -4.5); P.h -= clamp(wrap(d - Math.PI * Math.sign(d)), -1, 1) * -1.1 * dt * clamp(-P.v / 3, 0, 1); }
    else { const want = Math.pow(m, 1.4) * top * (Math.abs(d) > .7 ? .4 : 1); P.v += clamp(want - P.v, -17 * dt, 9.5 * dt); P.h += clamp(d * 4, -2.1, 2.1) * dt * clamp(Math.abs(P.v) / 5, 0, 1); }
  } else if (ky > 0) P.v = Math.min(P.v + 9.5 * dt, Math.max(top, P.v - 12 * dt)); else if (ky < 0) P.v = Math.max(P.v - (P.v > 0 ? 19 : 7) * dt, -5); else P.v -= Math.sign(P.v) * Math.min(Math.abs(P.v), (stick.on ? 3 : 5) * dt);
  if (P.v > top) P.v -= 16 * dt; if (braking || key[' ']) P.v -= Math.sign(P.v) * Math.min(Math.abs(P.v), 21 * dt);
  if (kx && !stick.on) P.h -= kx * 1.75 * dt * clamp(P.v / 6, -1, 1) * (P.v > 18 ? .7 : 1);
  const grip = P.boat ? 2.6 : 60, k = 1 - Math.exp(-grip * dt); P.vx += (Math.sin(P.h) * P.v - P.vx) * k; P.vz += (Math.cos(P.h) * P.v - P.vz) * k; // a jet ski slides wide in a turn
  P.x += P.vx * dt; P.z += P.vz * dt;
  if (P.boat) { P.y = 0; const o = W.sea(P.x, P.z); if (o < 2.2) { const [a, b] = W.slope(W.sea, P.x, P.z); P.x += a * (2.2 - o); P.z += b * (2.2 - o); if (Math.abs(P.v) > 7) bump(); else P.v *= .8; } const far = W.offshore(P.x, P.z); if (far > W.OUT) { P.x += (P.x < 0 || true ? 1 : -1) * (far - W.OUT); P.v *= .9; edge('Two miles out. This is as far as the map goes.'); } }
  else { P.y = ease(P.y, W.deckY(P.x, P.z), 12, dt); const deck = W.bridge(P.x, P.z, 14);
    for (const s of [1.8, -1.8]) { const x = P.x + Math.sin(P.h) * s, z = P.z + Math.cos(P.h) * s; let px = 0, pz = 0; const wet = W.sea(x, z), over = deck?.on && wet > -3 && deck.d < 13, paved = () => { const r = W.road(x, z, 1); return r && r.d < r.e.hw + .5; }; const q = hitBox(x, z, 1); if (q && !over) [px, pz] = q;
      if (over) { const b = W.bridge(x, z, 14); if (b && b.d > 4.6) { const f = (b.d - 4.6) / b.d; px = (b.x - x) * f; pz = (b.z - z) * f; } } else if (wet > -2 && !paved()) { const [a, b] = W.slope(W.sea, x, z); px = -a * (wet + 2); pz = -b * (wet + 2); }
      if (px || pz) { P.x += px; P.z += pz; if (Math.abs(P.v) > 5 && !(over && Math.abs(Math.sin(P.h - deck.h)) < .5)) bump(); else P.v *= over ? .97 : .6; } } }
  const [X0, Z0, X1, Z1] = W.box4; if (P.x > X1 - 45 || P.z > Z1 - 45 || P.z < Z0 + 5) { P.x = Math.min(P.x, X1 - 45); P.z = clamp(P.z, Z0 + 5, Z1 - 45); P.v *= .8; edge('That is the edge of the map. Turn around.'); }
}
let shake = 0;

/* traffic: every car follows the streets, keeps right and picks its own turns */
const cars = []; { const cols = ['#f2f2ee', '#2f6f8f', '#c8453a', '#d9dcdf', '#3a3f45', '#8db7c4', '#e2b84f', '#77806f']; for (let i = 0; i < 26; i++) cars.push({ m: W.car(cols[i % 8]), e: null, s: 0, dir: 1, v: 9, off: 0, seed: i * .37 % 1, r: 0 }); }
const bigs = W.edges.filter(e => e.big), endNode = c => W.nodes[c.dir > 0 ? c.e.b : c.e.a], cpos = c => { const q = W.at(c.e, c.s), h = c.dir > 0 ? q.h : q.h + Math.PI, o = (c.e.one ? 0 : c.e.big ? 2.9 : 1.8) + c.off; return [q.x - Math.cos(h) * o, q.z + Math.sin(h) * o, h]; };
let spawnList = 0; const localBigs = () => { bigs.near = bigs.filter(e => { const q = W.at(e, e.len / 2); return Math.hypot(q.x - look.x, q.z - look.z) < 420; }); };
const nextRoad = c => { const n = endNode(c), out = n.e.filter(e => e !== c.e && (e.a === e.b || (e.a === n.i ? e.one !== 2 : e.one !== 1))); if (!out.length) return c.e.one ? null : [c.e, -c.dir]; const h = W.at(c.e, c.dir > 0 ? c.e.len : 0).h + (c.dir > 0 ? 0 : Math.PI), w = out.map(e => { const f = e.a === n.i, q = W.at(e, f ? 0 : e.len).h + (f ? 0 : Math.PI), t = Math.abs(wrap(q - h)); return (e.big ? 6 : .5) * (t < .6 ? 5 : t < 2.2 ? 1.2 : .05); }); let r = Math.random() * w.reduce((a, b) => a + b, 0); for (let i = 0; i < out.length; i++) if ((r -= w[i]) <= 0) return [out[i], out[i].a === n.i ? 1 : -1]; return [out[0], out[0].a === n.i ? 1 : -1]; };
function signals(dt) { for (const g of W.sig) { g.t += dt; const d = Math.hypot(g.x - look.x, g.z - look.z); if (d > 400) continue; if (mode === 'drive' && S?.phase === 'drive' && !P.boat && !g.forced && d < 110) { let b = null; for (const a of g.arms) { const k = Math.hypot(a.x - P.x, a.z - P.z), f = (g.x - P.x) * Math.sin(P.h) + (g.z - P.z) * Math.cos(P.h); if (f > 30 && Math.abs(wrap(a.h - P.h)) < .8 && (!b || k < b[1])) b = [a, k]; } if (b && b[1] < 95) { g.forced = 1; g.t = b[0].ns ? 19.8 : 8.8; } } if (mode === 'menu' || !S) g.forced = 0; W.sigDraw(g); } }
function traffic(dt) {
  signals(dt); if (T > spawnList) { spawnList = T + 2; localBigs(); }
  for (const c of cars) {
    if (!c.e || Math.hypot(c.m.position.x - look.x, c.m.position.z - look.z) > 380) { if (bigs.near?.length && (c.next || 0) < T) { c.next = T + .3 + c.seed; const e = bigs.near[Math.random() * bigs.near.length | 0], s = Math.random() * e.len, q = W.at(e, s), d = Math.hypot(q.x - look.x, q.z - look.z); if (d < 340 && (d > 110 || snapCars > T) && Math.hypot(q.x - P.x, q.z - P.z) > 24 && !cars.some(o => o.e && o !== c && Math.hypot(o.m.position.x - q.x, o.m.position.z - q.z) < 14)) { Object.assign(c, { e, s, dir: e.one ? (e.one === 1 ? 1 : -1) : Math.random() < .5 ? 1 : -1, v: 8, off: 0 }); const [x, z, h] = cpos(c); c.r = h; c.m.position.set(x, W.deckY(x, z), z); c.m.visible = true; } else { c.e = null; c.m.visible = false; } } if (!c.e) { c.m.visible = false; continue; } }
    let [x, z, h] = cpos(c), want = c.e.limit * .447 * (.85 + c.seed * .2), yieldTo = false, off = 0; const fx = Math.sin(h), fz = Math.cos(h), ahead = (ax, az) => [(ax - x) * fx + (az - z) * fz, Math.abs((ax - x) * fz - (az - z) * fx)], left = c.dir > 0 ? c.e.len - c.s : c.s, n = endNode(c);
    if (P.siren && mode === 'drive' && Math.hypot(P.x - x, P.z - z) < 52) { yieldTo = true; off = W.deckY(x, z) > .1 ? 1.3 : c.e.big ? 3.4 : 1.8; want = 0; }
    if (left < 34) { const a = n.sig && n.sig.arms.find(a => a.e === c.e), gap = left - 11; if (a && W.phase(n.sig, a.ns) < 2 && gap > -2) want = Math.min(want, gap < 2 ? 0 : gap * .55); else if (!a && !c.e.big && n.e.length > 2) want = Math.min(want, 4 + left * .2); else if (n.e.length === 1) want = Math.min(want, 3); }
    for (const o of cars) { if (o === c || !o.e) continue; const [f, l] = ahead(o.m.position.x, o.m.position.z); if (f > 0 && f < 17 && l < 2 && Math.cos(o.r - h) > .3) want = Math.min(want, Math.max(0, (f - 7) * 1.1)); }
    if (mode !== 'menu' && !P.boat) { const [f, l] = ahead(P.x, P.z); if (f > 0 && f < 17 && l < 2.5) want = Math.min(want, Math.max(0, (f - 8) * 1.1)); }
    for (const p of peds) if (p.m.visible) { const [f, l] = ahead(p.px, p.pz); if (f > 0 && f < 15 && l < 4.5) want = 0; }
    if (c.v < .3 && Math.hypot(P.x - x, P.z - z) < 14 && mode === 'drive' && !P.boat) c.stuck = (c.stuck || 0) + dt; else if (c.v > 2) c.stuck = 0; if (c.stuck > 2 && !yieldTo) off = c.e.big ? 2.6 : 1.9; if (c.stuck > 9) { c.stuck = 0; c.e = null; c.m.visible = false; continue; } // never block a street for good
    c.v += clamp(want - c.v, -20 * dt, 5 * dt); if (c.v < .05) c.v = 0; c.s += c.v * c.dir * dt; c.off = ease(c.off, off, yieldTo && c.v < 1 ? .4 : 2.2, dt);
    if (c.s > c.e.len || c.s < 0) { const over = c.s < 0 ? -c.s : c.s - c.e.len, q = nextRoad(c); if (!q) { c.e = null; c.m.visible = false; continue; } [c.e, c.dir] = q; c.s = c.dir > 0 ? over : c.e.len - over; }
    [x, z, h] = cpos(c); c.r += wrap(h - c.r) * Math.min(1, dt * 5); c.m.rotation.y = c.r; const m = c.m.position; m.set(ease(m.x, x, 9, dt), ease(m.y, W.deckY(x, z), 9, dt), ease(m.z, z, 9, dt)); if (Math.hypot(m.x - x, m.z - z) > 12) m.set(x, W.deckY(x, z), z); x = m.x; z = m.z;
    if (mode === 'drive' && !P.boat && Math.hypot(P.x - x, P.z - z) < 8) for (const s of [1.7, -1.7]) for (const q of [1.2, -1.2]) { const ax = P.x + Math.sin(P.h) * s, az = P.z + Math.cos(P.h) * s, bx = x + Math.sin(c.r) * q, bz = z + Math.cos(c.r) * q, D = Math.hypot(ax - bx, az - bz); if (D < 2) { const k = (2 - D) / (D || 1); P.x += (ax - bx) * k; P.z += (az - bz) * k; c.v = 0; if (Math.abs(P.v) > 4 && T > (c.hit || 0)) { c.hit = T + 4; shake = .7; beep(80, .3, .5, 'square'); if (S) { mark('drive', false, 'Hit another car', 'Drivers do not always see or hear you. Leave room to stop.', 25, 1); toast('You hit a car', true); } } P.v *= .3; } }
  }
}
let snapCars = 0;

/* people in the crosswalks near you: most wait for a siren, one on the way to each call does not look up */
const peds = [0, 1, 2, 3, 4, 5].map(i => { const m = W.person(['#f7c93d', '#e8433a', '#2fae8f', '#fff', '#f07fa0'][i % 5]); m.visible = false; return { m, c: null, o: 0, dir: 1, wait: 0, go: false, px: 0, pz: 0 }; });
function walkers(dt) { for (const p of peds) { if (!p.c || Math.hypot(p.c.x - look.x, p.c.z - look.z) > 300) { p.c = W.cross.find(c => Math.hypot(c.x - look.x, c.z - look.z) < 260 && !peds.some(q => q.c === c)) || null; p.m.visible = !!p.c; if (!p.c) continue; Object.assign(p, { dir: Math.random() < .5 ? 1 : -1, wait: 2 + Math.random() * 6, go: false, did: false }); p.o = -p.dir * (p.c.hw + 1.8); }
    const c = p.c, edge = c.hw + 1.8, blind = S?.blind === c, dx = c.x - P.x, dz = c.z - P.z, d = Math.hypot(dx, dz), sx = Math.cos(c.h), sz = -Math.sin(c.h);
    if (!p.go) { p.o = -p.dir * edge; if (blind && mode === 'drive' && S.phase === 'drive') { if (!p.did && d < 40 && P.v > 3 && dx * Math.sin(P.h) + dz * Math.cos(P.h) > 0) p.go = p.did = true; } else if ((p.wait -= dt) < 0 && !(mode === 'drive' && d < 60)) p.go = true; } else { p.o += p.dir * (blind ? 3 : 2.1) * dt; if (p.o * p.dir > edge) { p.go = false; p.dir *= -1; p.wait = 5 + Math.random() * 7; } }
    p.px = c.x + sx * p.o; p.pz = c.z + sz * p.o; p.m.position.set(p.px, 0, p.pz); p.m.rotation.y = Math.atan2(sx * p.dir, sz * p.dir); const s = p.go ? Math.sin(T * 9) * .6 : 0; p.m.legs[0].rotation.x = s; p.m.legs[1].rotation.x = -s; p.m.arms[0].rotation.x = -s; p.m.arms[1].rotation.x = s;
    if (mode === 'drive' && !P.boat) touch(p.px, p.pz, p); }
  if (mode === 'drive' && onSand()) for (const q of W.people) if (Math.abs(q.z - P.z) < 6 && Math.abs(q.x - P.x) < 6) touch(q.x, q.z, q); }
function touch(x, z, who) { const dx = x - P.x, dz = z - P.z, f = dx * Math.sin(P.h) + dz * Math.cos(P.h), l = dx * Math.cos(P.h) - dz * Math.sin(P.h); if (Math.abs(f) < 3.5 && Math.abs(l) < 1.7) { const fast = Math.abs(P.v) > 2.2; P.v = 0; P.x -= Math.sin(P.h) * .5 * Math.sign(f); P.z -= Math.cos(P.h) * .5 * Math.sign(f); if (fast && T > (who.hit || 0) && S) { who.hit = T + 6; shake = .5; mark('drive', false, 'Drove into a person', 'This ends the call and starts another one. Nothing you are driving to is worth it.', 50, 1); toast('You hit someone. On a real call, this is a second patient.', true); } } }

/* units that were asked for */
const fleet = { ems: W.big('ems'), fire: W.big('fire'), law: W.big('law'), sq: W.squad(11) }; fleet.sq.visible = false; const medics = [W.person('#17324d', '#8a5a3c'), W.person('#17324d', '#f2c9a5')]; medics.forEach(m => m.visible = false);
function request(ids) { for (const i of ids) if (!S.req[i]) S.req[i] = { at: T, eta: UNITS[i].eta }; }
// Units come in over the streets: the last stretch of the drive from the nearest bridge, each one stopping a little shorter.
const lane = (pts, back) => { let i = pts.length - 1, L = 0; while (i > 0) { const [a, b] = [pts[i - 1], pts[i]], d = Math.hypot(b[0] - a[0], b[1] - a[1]); if (L + d >= back) { const k = (back - L) / d, h = Math.atan2(b[0] - a[0], b[1] - a[1]); return { x: b[0] + (a[0] - b[0]) * k - Math.cos(h) * 2.6, z: b[1] + (a[1] - b[1]) * k + Math.sin(h) * 2.6, h }; } L += d; i--; } return { x: pts[0][0], z: pts[0][1], h: 0 }; };
const wayIn = s => { const from = [{ x: 1300, z: -90 }, { x: 1500, z: -3110 }].sort((a, b) => Math.hypot(a.x - s.x, a.z - s.z) - Math.hypot(b.x - s.x, b.z - s.z))[0], p = W.plan(from, s); return p.slice(0, -1); };
function units(dt) { if (!S) return; let slot = 0; for (const i in S.req) { const u = S.req[i], m = fleet[UNITS[i].kind]; slot++; if (!m) { if (!u.here && T > u.at + u.eta) u.here = true; continue; } const left = u.at + u.eta - T; if (left < 14) { m.visible = true; const k = clamp(1 - left / 14, 0, 1), e = 1 - (1 - k) ** 2.2; S.way ||= wayIn(S.call.water ? S.call.land : S.call.spot); const q = lane(S.way, 4 + slot * 9 + 220 * (1 - e)); m.position.set(q.x, W.deckY(q.x, q.z), q.z); m.rotation.y = q.h; m.flash(true, T + slot); if (left <= 0 && !u.here) { u.here = true; if (i === 'ems') { S.emsHere = true; const c = S.call.pt, d = Math.hypot(q.x - c.x, q.z - c.z), f = Math.min(1, 15 / d); medics.forEach((d, k) => { d.visible = true; d.position.set(c.x + (q.x - c.x) * f, 0, c.z + (q.z - c.z) * f + k); }); } if (S.phase === 'care') toast(UNITS[i].short + ' is here'); } } }
  if (S.emsHere) medics.forEach((d, k) => { const tx = S.call.pt.x + 3.6, tz = S.call.pt.z + (k ? 1.8 : -1.6), dx = tx - d.position.x, dz = tz - d.position.z, D = Math.hypot(dx, dz); if (D > .3) { const v = Math.min(D, 5.5 * dt); d.position.x += dx / D * v; d.position.z += dz / D * v; d.rotation.y = Math.atan2(dx, dz); const s = Math.sin(T * 10 + k) * .6; d.legs[0].rotation.x = s; d.legs[1].rotation.x = -s; } else { d.legs[0].rotation.x = d.legs[1].rotation.x = 0; d.rotation.y = -Math.PI / 2; } }); }

/* patient, crowd, route */
let pt = null, crowd = [];
const setPatient = c => { yak.visible = false; jet.tag.visible = true; if (pt) W.scene.remove(pt); crowd.forEach(m => W.scene.remove(m)); crowd = []; pt = W.person(c.who.shirt, '#e0b08c', '#24506b'); pt.position.set(c.pt.x, 0, c.pt.z); if (c.who.lying) { pt.b.rotation.x = -Math.PI / 2; pt.b.position.set(0, .28, .9); pt.arms[0].rotation.z = -.5; pt.arms[1].rotation.z = .5; } else { pt.b.position.y = -.32; pt.legs.forEach(l => { l.rotation.x = -1.5; l.position.set(l.position.x, .55, .4); }); pt.b.rotation.x = -.18; W.box(1.1, .45, 1, '#f7c93d', 0, .2, -.1, pt); W.box(1.1, 1.1, .2, '#f7c93d', 0, .8, -.62, pt); }
  const tw = W.box(1.5, .04, 2.6, c.who.lying ? '#f7c93d' : '#d8322a', 0, .06, 0, pt); for (let i = 0; i < 9; i++) { const a = -2.6 + i * .42 + (i % 2) * .1, m = W.person(W.pick(['#1f7fbf', '#2fae8f', '#ff8a3c', '#fff', '#f07fa0']), W.pick(['#f2c9a5', '#8a5a3c', '#c98d63'])), r = 4.6 + i % 3 * .8; m.position.set(c.pt.x + Math.sin(a) * r, 0, c.pt.z + Math.cos(a) * r * .8); m.rotation.y = a + Math.PI; crowd.push(m); }
  W.box(1, .5, .6, '#1f7fbf', 2.3, .25, -1.1, pt); W.box(.5, .08, .1, '#fff', 2.3, .55, -1.1, pt); W.box(.7, .4, .6, '#f7821e', 2.4, .2, -.1, pt); W.box(.3, .03, .1, '#fff', 2.4, .42, -.1, pt); W.box(.1, .03, .3, '#fff', 2.4, .42, -.1, pt); pal.visible = c.who.lying; pal.position.set(c.pt.x - 1.25, 0, c.pt.z - .5); pal.rotation.y = Math.PI / 2; kneel(pal, true); };
const kneel = (g, on) => { g.b.position.y = on ? -.42 : 0; g.legs.forEach((l, i) => { l.rotation.x = on ? 1.3 : 0; l.position.y = on ? .55 : .4; l.position.z = on ? -.3 : 0; }); g.arms.forEach(a => a.rotation.x = on ? -.9 : 0); g.b.rotation.x = on ? .25 : 0; };
const dots = []; for (let i = 0; i < 34; i++) { const m = new V.Mesh(new V.ConeGeometry(.75, 1.7, 3), new V.MeshBasicMaterial({ color: '#ffe14a' })); m.scale.y = 1; m.rotation.order = 'YXZ'; m.visible = false; W.scene.add(m); dots.push(m); }
const beacon = new V.Mesh(new V.RingGeometry(.82, 1, 40), new V.MeshBasicMaterial({ color: '#ffe14a', transparent: true, opacity: .9, side: V.DoubleSide })); beacon.rotation.x = -Math.PI / 2; beacon.visible = false; W.scene.add(beacon);
function route() { dots.forEach(d => d.visible = false); beacon.visible = false; if (!S || !S.to) return; const { x, z, r } = S.to; beacon.visible = true; beacon.position.set(x, .2, z); const q = r * (1 + .08 * Math.sin(T * 4)); beacon.scale.set(q, q, 1); if (S.phase !== 'drive') return;
  // Follow the planned streets. Off the plan for a while: plan again from here.
  const me2 = [P.x, P.z]; if (!S.path) S.path = P.boat ? [me2, [x, z]] : W.plan(P, S.to); if (P.boat) S.path[0] = me2;
  const via = S.path; let bi = 0, bd = 1e9, bp = via[0]; for (let i = 0; i < via.length - 1; i++) { const [a, b] = [via[i], via[i + 1]], dx = b[0] - a[0], dz = b[1] - a[1], k = clamp(((me2[0] - a[0]) * dx + (me2[1] - a[1]) * dz) / (dx * dx + dz * dz || 1), 0, 1), p = [a[0] + dx * k, a[1] + dz * k], D = Math.hypot(p[0] - me2[0], p[1] - me2[1]); if (D < bd) { bd = D; bi = i; bp = p; } }
  if (bd > 28 && !P.boat && T > (S.replan || 0)) { S.replan = T + 1.5; S.path = null; return; }
  const pts = [bp, ...via.slice(bi + 1)]; let n = 0, carry = 6 - (T * 5 % 4.5), left = 0; for (let i = 0; i < pts.length - 1; i++) { const [a, b] = [pts[i], pts[i + 1]], L = Math.hypot(b[0] - a[0], b[1] - a[1]), h = Math.atan2(b[0] - a[0], b[1] - a[1]); left += L; let s = carry; while (s < L && n < dots.length) { const d = dots[n++], px = a[0] + (b[0] - a[0]) * s / L, pz = a[1] + (b[1] - a[1]) * s / L; d.visible = true; d.position.set(px, .3 + W.deckY(px, pz), pz); d.rotation.set(Math.PI / 2, h, 0); d.scale.set(1, 1, .25); s += 4.5; } carry = Math.max(0, s - L); } S.left = left + bd; }

/* small map, with two miles of Gulf on its west side */
const strip = $('strip'), MB = [-7600, W.box4[1], W.box4[2], W.box4[3]], MW = 340, MH = Math.round(MW * (MB[3] - MB[1]) / (MB[2] - MB[0])); { const pic = W.mapPic(MW, MH, ...MB); strip.append(pic); strip.style.aspectRatio = MW + '/' + MH; for (const i of ['mcall', 'mu', 'mme']) { const b = document.createElement('b'); b.id = i; strip.append(b); } }
const dot = (id, x, z) => { const s = $(id).style; s.left = clamp((x - MB[0]) / (MB[2] - MB[0]) * 100, 1, 99) + '%'; s.top = clamp((z - MB[1]) / (MB[3] - MB[1]) * 100, 1, 99) + '%'; };

/* rules of the road, checked as you go */
function rules(dt) {
  const mph = Math.abs(P.v) * MPH, sand = onSand(), at = P.boat ? null : W.road(P.x, P.z, 1), swim = P.boat && W.sea(P.x, P.z) < 62 && W.offshore(P.x, P.z) < SWIMOUT, street = P.boat ? swim ? SWIM : 0 : at?.e.limit || 25, lim = sand ? SAND : S?.phase === 'drive' && !P.boat ? street + OVER : street; $('mph').textContent = Math.round(mph); $('lim').textContent = sand ? 'Limit ' + SAND : street ? 'Limit ' + street : 'Open water'; $('speed').classList.toggle('hot', !!lim && mph > lim + 2);
  if (!S || S.phase !== 'drive') return; const s = S.d;
  if (P.boat) { if (swim && mph > SWIM + 5) { s.swim = (s.swim || 0) + dt; if (s.swim > 1.6 && once('swim', 'drive', false, 'Too fast near swimmers', `Keep it near ${SWIM} mph until you are clear of the swim area.`, 15)) toast('Slow down, swimmers are close', true); } return; }
  if (mph > 6 && !sand) { s.road += dt; if (P.siren) s.code += dt; if (mph > lim + 4) s.fast += dt; }
  if (sand && mph > SAND + 4) { s.sand += dt; if (s.sand > .7 && once('sand', 'drive', false, 'Too fast on the sand', `People lie flat where you cannot see them. Keep it near ${SAND} mph.`, 15)) toast('Slow down, people are lying on the sand', true); } if (sand) s.touchedSand = true;
  if (s.fast > 2 && once('fast', 'drive', false, `More than ${OVER} over the limit`, 'Lights and siren let you exceed the limit only when nobody is put at risk.', 15)) toast('Too fast for this road', true);
  for (const g of W.sig) for (const a of g.arms) { const f = (P.x - a.x) * Math.sin(a.h) + (P.z - a.z) * Math.cos(a.h), side = Math.abs((P.x - a.x) * Math.cos(a.h) - (P.z - a.z) * Math.sin(a.h)), was = a.f; a.f = side < 7 && Math.abs(f) < 15 ? f : null; if (was != null && a.f != null && was < 0 && f >= 0 && Math.cos(P.h - a.h) > .5 && W.phase(g, a.ns) === 0) { if (mph > SLOW + 2) { mark('drive', false, 'Did not slow for a red light', 'You may pass a red light on a call only after slowing down enough to be sure it is clear.', 20, 1); toast('Slow down at red lights, even with the siren', true); } else once('red', 'drive', true, 'Slowed at the red light, then went'); } }
}

/* CPR */
let cpr = null;
const tap = () => { if (!cpr || cpr.over) return; const c = cpr; c.push = 1; beep(150, .07, .4); if (c.last) { const bpm = 60 / Math.max(.15, T - c.last); if (bpm > 40) { c.gaps.push(T - c.last); c.bpm = c.bpm ? c.bpm * .7 + bpm * .3 : bpm; } } c.last = T; c.n++; $('cn').textContent = c.n; const g = $('cg'); g.style.left = clamp((c.bpm - 70) / 80 * 100, 0, 100) + '%'; $('ct').textContent = !c.bpm || c.n < 3 ? 'Find the beat' : c.bpm < 98 ? 'Faster' : c.bpm > 122 ? 'Slower' : 'Good, keep that'; if (c.n >= 30) { c.over = true; c.done(); } };
const playCpr = () => new Promise(r => { sheet(`<h3>CPR: 30 compressions</h3><p>Tap to the ring. Aim for 100 to 120 a minute.</p><div class="cprbar"><span></span><i id="cg"></i></div><button id="push"><em></em><b id="cn">0</b><span id="ct">Find the beat</span></button>`, 'cpr'); cpr = { n: 0, gaps: [], bpm: 0, last: 0, push: 0, over: false, done: () => { const c = cpr, a = c.gaps.reduce((x, y) => x + y, 0) / (c.gaps.length || 1), bpm = 60 / a; cpr = null; shut(); r(bpm); } }; $('push').addEventListener('pointerdown', e => { e.preventDefault(); tap(); }); $('push').addEventListener('click', e => { if (e.detail === 0) tap(); }); });

/* the story of a call */
function clearCall() { run++; waits = []; line = null; cpr = null; S = null; shut(); $('rad').hidden = true; for (const k in fleet) fleet[k].visible = false; medics.forEach(m => m.visible = false); me.visible = false; peds.forEach(p => p.did = p.go = false); P.boat = jet.visible = yak.visible = false; sq.visible = true; W.sig.forEach(g => g.forced = 0); window.speechSynthesis?.cancel(); $('care').hidden = true; $('end').hidden = true; $('hint').hidden = true; }
// Nobody parks across the last stretch between the street and the spot.
const clearWay = c => { const r = W.road(c.spot.x, c.spot.z, 8), n = Math.ceil(r.d / 5); for (let i = 0; i <= n; i++) W.keepOut.push({ x: r.x + (c.spot.x - r.x) * i / n, z: r.z + (c.spot.z - r.z) * i / n, r: 1.5 }); W.rebuild(); };
async function play(id, roam) {
  clearCall(); const c = CALLS[id], my = run; audio(); const U = c.unit || 'Squad 4'; W.keepOut.length = 0; W.keepOut.push({ ...c.spot, r: 12 }, { ...c.start, r: 9 }, { ...c.pt, r: 12 }, ...(c.land ? [{ ...c.land, r: 9 }] : [])); if (!roam) { Object.assign(P, { x: c.start.x, z: c.start.z, h: c.start.h, v: 0, vx: 0, vz: 0, y: 0 }); W.rebuild(); } Object.assign(P, { lights: false, siren: false }); paint();
  S = { id, call: c, t0: T, phase: 'tone', marks: [], seen: {}, req: {}, done: {}, log: [], vit: {}, d: { road: 0, code: 0, fast: 0, sand: 0, pz: P.z }, bags: new Set(), hints: 0, left: 999 };
  setPatient(c); if (c.water) { P.boat = true; jet.visible = true; sq.visible = false; pt.visible = pal.visible = false; crowd.forEach(m => m.visible = false); yak.visible = true; yak.position.set(c.spot.x + 3, 0, c.spot.z - 1); swimmer(true); } snapCars = T + .5; mode = 'drive'; document.body.dataset.mode = 'drive'; me.visible = false; goal('Listen to dispatch', roam ? 'Pull over safely' : 'Parked at ' + c.start.at); snapCam = !roam;
  for (const f of [660, 880, 660]) { beep(f, .25, .3); await wait(.28); } await say('ECC', c.tone);
  const L = shuffle(c.reply); const a = L[await pickOne('Answer the radio', L.map(x => x[0]))]; say('You', a[0]);
  if (a[1] === 2) mark('radio', true, 'Read the call back: place, patient, problem'); else { mark('radio', false, a[1] ? 'Did not read the call back' : 'First radio answer was wrong', a[1] ? 'Repeat the place and the problem so ECC can catch a mistake.' : 'ECC had to correct you. Say the exact place and problem.', a[1] ? 15 : 30); }
  await wait(1.6); await say('ECC', a[1] === 0 ? c.fix : c.ack);
  S.phase = 'drive'; S.go = T; S.to = c.spot; S.path = null; route(); if (!c.water) { clearWay(c); route(); const L = S.left, seen = []; for (const q of W.cross) { let on = false; for (let i = 0, run = 0; i < S.path.length - 1; i++) { const [a, b] = [S.path[i], S.path[i + 1]], d = Math.hypot(b[0] - a[0], b[1] - a[1]), k = clamp(((q.x - a[0]) * (b[0] - a[0]) + (q.z - a[1]) * (b[1] - a[1])) / (d * d || 1), 0, 1); if (Math.hypot(a[0] + (b[0] - a[0]) * k - q.x, a[1] + (b[1] - a[1]) * k - q.z) < 5) on = run + d * k; run += d; } if (on > 120 && on < L - 60) seen.push([on, q]); } S.blind = seen.sort((a, b) => a[0] - b[0])[seen.length >> 1]?.[1]; } goal(c.place, 'Turn on lights and siren'); $('hint').hidden = false; $('hint').textContent = hasTouch ? 'Drag the stick the way you want to go' : 'Arrow keys or WASD to ' + (P.boat ? 'ride' : 'drive') + ', space to brake, L lights, K siren';
  until(() => T > S.go + 7 && Math.abs(P.v) > 5).then(() => $('hint').hidden = true);
  const full = Math.max(...[S.left, 1].filter(n => n < 5000)); let total = 0; await wait(.1); total = S.left;
  await until(() => S.left < total * .62 || S.left < 60);
  paused = true; await say('ECC', c.update); const ids = Object.keys(UNITS), got = (await pickMany('What do you need?', 'The road is on hold while your partner works the radio.', ids.map(i => [UNITS[i].name]), 'Send request')).map(i => ids[i]); paused = false; request(got); S.asked = got;
  say('You', got.length ? `${U}, send ${got.map(i => UNITS[i].short).join(' and ')}.` : U + ', nothing more for now.');
  if (got.includes('ems')) mark('radio', true, 'Asked for EMS on the way'); else mark('radio', false, 'Did not ask for EMS on the way', 'EMS takes time to cross the bridge. Ask as soon as you know it is serious.', 25);
  if (c.water) await fetchHim(c, U); const end = c.water ? c.land : c.spot; await until(() => Math.hypot(P.x - end.x, P.z - end.z) < end.r && Math.abs(P.v) < .8); P.v = 0; P.siren = false; paint(); S.phase = 'park'; $('hint').hidden = true; S.drove = T - S.go; mode = 'hold'; document.body.dataset.mode = 'hold'; S.to = null;
  if (c.water && !S.seen.swim) mark('drive', true, 'Slow near the swimmers, fast in open water'); if (S.d.road) S.d.code / S.d.road > .8 ? mark('drive', true, 'Lights and siren the whole way') : mark('drive', false, 'Drove part of the way without lights and siren', 'Without both, you have no right of way and drivers will not pull over.', 20);
  if (!c.water && !S.seen.fast) mark('drive', true, 'Kept a safe speed'); if (S.d.touchedSand && !S.seen.sand) mark('drive', true, 'Took it slow on the sand');
  const tell = shuffle([[c.water ? c.landed : 'Squad 4 on scene, ' + c.place + '. I have one patient.', 1], ['We are here.', 0]]); goal(c.water ? 'Back on the beach' : 'You are on scene', 'Tell ECC'); const o = tell[await pickOne('Tell ECC you are here', tell.map(x => x[0]))]; say('You', o[0]); mark('radio', !!o[1], o[1] ? 'Gave a clear on scene report' : 'On scene report was unclear', o[1] ? '' : 'Say who you are, where you are and what you see.', 10);
  const bk = Object.keys(BAGS), take = (await pickMany('What do you carry in?', 'You have two hands and a shoulder: pick up to 3.', bk.map(k => BAGS[k]), 'Carry these', 3)).map(i => bk[i]); S.bags = new Set(take);
  const miss = c.bags.filter(b => !take.includes(b)); miss.length ? mark('care', false, 'Left the ' + miss.map(b => BAGS[b][0]).join(' and ') + (c.water ? ' at the stand' : ' in the truck'), 'You had to send someone back for it.', 10 * miss.length) : mark('care', true, 'Brought the right kits');
  S.phase = 'walk'; mode = 'walk'; document.body.dataset.mode = 'walk'; me.visible = true; kneel(me, false); if (c.water) { jet.sled.parent.tag.visible = true; swimmer(false); pt.visible = true; crowd.forEach(m => m.visible = true); pal.visible = c.who.lying; } { const a = Math.atan2(c.pt.x - P.x, c.pt.z - P.z); me.position.set(P.x + Math.sin(a) * 3.4, 0, P.z + Math.cos(a) * 3.4); } S.to = { x: c.pt.x + 1.6, z: c.pt.z, r: 1.6 }; goal('Get to the patient', c.water ? 'Kits from the stand' : 'Kits on your shoulder'); $('hint').hidden = false; $('hint').textContent = hasTouch ? 'Drag the stick to walk to the ring' : 'Arrow keys or WASD to walk to the ring';
  await until(() => Math.hypot(me.position.x - c.pt.x, me.position.z - c.pt.z) < 2.7);
  $('hint').hidden = true; S.phase = 'care'; mode = 'care'; document.body.dataset.mode = 'care'; S.to = null; S.care = T; me.position.set(c.pt.x + 1.25, 0, c.pt.z + (c.who.lying ? -.2 : .9)); me.rotation.y = c.who.lying ? -Math.PI / 2 : -2.4; kneel(me, true); goal(c.title, 'Size up, check, ask, treat'); $('care').hidden = false; tab = 0; care(); say(...c.arrive.split(': '));
  let told = false; until(() => T > S.care + 45 && !S.req.ems).then(() => say('ECC', U + ', do you need EMS?'));
  await until(() => c.ready(S) && S.emsHere && !busy && T > (S.readyT ??= T) + 2);
  $('care').hidden = true; goal('EMS is with you', 'Give your report'); await say('Medic', 'Hey, what do you have?');
  const rep = shuffle(c.report), r = (await pickMany('Tell EMS what matters', 'Pick the five facts they need.', rep.map(x => [x[0]]), 'Give report', 5)).map(i => rep[i]); const good = r.filter(x => x[1]).length, junk = r.length - good;
  good === 5 && !junk ? mark('radio', true, 'Full, clear report to EMS') : mark('radio', false, `Report to EMS had ${good} of 5 key facts`, (junk ? 'Leave out guesses. ' : '') + 'Give age, problem, what you found, what you did, and history.', (5 - good) * 5 + junk * 4);
  await say('Medic', good > 3 ? 'Got it, great work. We will take it from here.' : 'Okay. I will need to ask a few of those again.'); finish();
}

/* the water part of a water call: come alongside, get them on the sled, ride back */
const floater = W.person('#ff8a3c', '#e0b08c', '#24506b'); floater.visible = false;
const swimmer = on => { const c = S?.call; floater.visible = !!on; if (on) { S.aboard = false; floater.b.rotation.x = 0; floater.position.set(c.spot.x, -1.05, c.spot.z); } };
async function fetchHim(c, U) {
  await until(() => Math.hypot(P.x - c.spot.x, P.z - c.spot.z) < c.spot.r && Math.abs(P.v) < 1.2); P.v = 0; mode = 'hold'; document.body.dataset.mode = 'hold'; S.to = null; $('hint').hidden = true; goal('You reached him', 'Get him on the sled');
  for (const q of c.pickup) { const L = shuffle(q.a), a = L[await pickOne(q.t, L.map(x => x[0]))]; mark('care', !!a[1], a[1] ? q.ok : q.no, q.why, q.pts, q.crit); toast(a[2], !a[1]); await wait(1.6); }
  S.aboard = true; S.phase = 'drive'; S.path = null; S.to = c.land; mode = 'drive'; document.body.dataset.mode = 'drive'; goal(c.back2, 'Smooth ride, he is on the sled'); say(...c.aboard.split(': '));
}

/* patient care */
let tab = 0, busy = null;
function care() { if (!S) return; const c = S.call, ch = k => S.vit[k]; const names = ['Breathing', 'Pulse', 'BP', 'Oxygen'];
  $('vit').innerHTML = names.map(n => `<div><small>${n}</small><b>${esc(ch(n) || 'not checked')}</b></div>`).join('').replaceAll('<b>not checked', '<b class="nil">not checked');
  $('tabs').innerHTML = TABS.map((t, i) => `<button role="tab" data-t="${i}" aria-selected="${i === tab}">${t}</button>`).join('');
  const list = tab === 4 ? Object.keys(UNITS).map(i => ({ u: i, t: S.req[i] ? UNITS[i].short + (S.req[i].here ? ' is here' : ' is on the way') : 'Ask for ' + UNITS[i].name, d: !!S.req[i] })) : c.acts.filter(a => a.tab === tab);
  $('acts').innerHTML = list.map((a, i) => `<button data-a="${i}" class="${(a.u ? a.d : S.done[a.id] && !(S.back && !S.recheck && a.id === 'abc')) ? 'did' : ''}" ${a.u && a.d ? 'disabled' : ''}>${esc(a.t)}<i></i></button>`).join('');
  $('tabs').querySelectorAll('button').forEach(b => b.onclick = () => { tab = +b.dataset.t; care(); });
  $('acts').querySelectorAll('button').forEach(b => b.onclick = () => { const a = list[+b.dataset.a]; if (busy) return; audio(); if (a.u) { request([a.u]); S.late = S.late || a.u === 'ems'; say('You', (S.call.unit || 'Squad 4') + ', send ' + UNITS[a.u].short + '.'); care(); } else act(a, b); });
  $('log').innerHTML = S.log.slice(-2).map((l, i, z) => `<p${i === z.length - 1 ? ' class="new"' : ''}>${esc(l)}</p>`).join(''); }
const note = t => { S.log.push(t); care(); };
async function act(a, b) { const s = S, c = s.call; if (busy) return;
  if (a.if && !a.if(s)) return note(a.no); busy = { a, t: T }; let miss = a.bag && !s.bags.has(a.bag);
  if (a.game) { mark('care', true, 'Started CPR'); $('care').hidden = true; const bpm = await playCpr(); $('care').hidden = false; const ok = bpm >= 98 && bpm <= 122; mark('care', ok, ok ? `CPR rate was good, ${Math.round(bpm)} a minute` : `CPR rate was ${Math.round(bpm)} a minute`, ok ? '' : 'Stay between 100 and 120. Too fast is as bad as too slow.', 10); }
  else { const secs = (a.s || 1.5) + (miss ? 8 : 0); if (miss) toast(BAGS[a.bag][0] + ' is back there. Someone runs for it.'); b.classList.add('run'); b.style.setProperty('--s', secs + 's'); await wait(secs); if (miss) s.bags.add(a.bag); }
  const back = s.back && a.r2; if (a.bad && !back && !s.seen[a.id]) { s.seen[a.id] = 1; mark('care', false, a.bad[0], a.bad[1], a.bad[2], a.bad[3]); }
  if (!s.done[a.id]) s.done[a.id] = T; if (a.id === 'abc' && back) s.recheck = true; Object.assign(s.vit, back ? a.set2 : a.set); busy = null; beep(740, .08, .15); note(back ? a.r2 : a.r);
  if (c.back && !s.back && !s.soon && c.back(s)) { s.soon = true; wait(c.backAfter).then(() => { s.back = true; s.vit.Breathing = s.vit.Pulse = ''; note(c.backSay); }); } }
$('ask').onclick = () => { if (!S || busy) return; S.hints++; say('Partner', S.call.next(S)); };

function finish() {
  const s = S, c = s.call; mode = 'end'; document.body.dataset.mode = 'end'; goal('Call complete', '');
  for (const [a, b, ok, why, pts, crit] of c.order) if (s.done[b]) { const good = s.done[a] && s.done[a] < s.done[b]; mark('care', !!good, good ? ok : 'Missed: ' + ok[0].toLowerCase() + ok.slice(1), why, pts, crit); }
  const firstTouch = Math.min(...c.acts.filter(a => a.tab === 1 || a.tab === 3).map(a => s.done[a.id] || 1e9));
  for (const [k, ok, no, why] of [['ppe', 'Gloves on first', 'Touched the patient before gloves', 'Protect yourself first, every time.'], ['safe', 'Checked the scene was safe first', 'Did not check for hazards first', 'If you get hurt, there are two patients.']]) s.done[k] && s.done[k] < firstTouch ? mark('care', true, ok) : mark('care', false, no, why, 12, 1);
  if (!s.done.npt) mark('care', false, 'Did not ask how many patients', 'There may be a second person in the water or nearby.', 5); for (const [k, ok, why, pts] of c.must) mark('care', !!s.done[k], s.done[k] ? ok : 'Missed: ' + ok[0].toLowerCase() + ok.slice(1), why, pts);
  const extra = (s.asked || []).filter(i => !c.need.includes(i) && !c.fine.includes(i)); if (extra.length) mark('radio', false, 'Asked for units this call did not need: ' + extra.map(i => UNITS[i].short).join(', '), 'They are then missing from the next call.', 5 * extra.length); if (s.hints > 1) mark('care', false, `Asked your partner for help ${s.hints} times`, 'Fine while you are learning. Try it with fewer next time.', Math.min(12, s.hints * 2));
  const cats = [['drive', 'Driving'], ['radio', 'Radio'], ['care', 'Patient care']].map(([k, n]) => [n, clamp(100 - s.marks.filter(m => m.cat === k && !m.ok).reduce((a, m) => a + m.pts, 0), 0, 100)]), crit = s.marks.filter(m => m.crit && !m.ok).length; let score = Math.round(cats[0][1] * .3 + cats[1][1] * .25 + cats[2][1] * .45); if (crit) score = Math.min(score, 69); const pass = score >= 80;
  const old = HUB ? 0 : best[s.id] || 0; if (!HUB && score > old) { best[s.id] = score; try { localStorage.setItem('bp-oncall', JSON.stringify(best)); } catch {} }
  const mm = t => Math.floor(t / 60) + ':' + String(Math.floor(t % 60)).padStart(2, '0'), bad = s.marks.filter(m => !m.ok).sort((a, b) => (b.crit || 0) - (a.crit || 0) || b.pts - a.pts), ok = s.marks.filter(m => m.ok); S.result = { score, cats, crit };
  $('end').hidden = false; $('end').scrollTop = 0; $('end').innerHTML = `<div class="in"><p class="k">${esc(c.name)}, ${esc(c.place)}</p><h2>${pass ? 'Call passed' : crit ? 'Run this one again' : 'Almost there'}</h2><div class="big ${pass ? 'p' : ''}"><b>${score}</b><span>out of 100. Drive ${mm(s.drove)}, with the patient ${mm(T - s.care)}.${old && score > old ? ' New best.' : ''}</span></div>
  <div class="cats">${cats.map(([n, v]) => `<div><span>${n}</span><i><u style="width:${v}%"></u></i><b>${v}</b></div>`).join('')}</div>${bad.length ? `<h3>Fix next time</h3><ul class="bad">${bad.map(m => `<li class="${m.crit ? 'crit' : ''}"><b>${esc(m.text)}</b><span>${esc(m.why)}</span></li>`).join('')}</ul>` : ''}<h3>Done well</h3><ul class="ok">${ok.map(m => `<li>${esc(m.text)}</li>`).join('')}</ul>${HUB === 'play' ? '<div class="sv" role="status"><span id="save"></span><button id="resave" hidden>Try saving again</button></div>' : HUB ? '<p class="sv">You were trying it out, so nothing was saved.</p>' : ''}<div class="btns"><button class="go" id="again">Run it again</button><button id="tomenu">${HUB ? 'Back to training' : 'All calls'}</button></div></div>`; $('again').onclick = () => play(s.id); $('tomenu').onclick = HUB ? () => post({ oc: 'close' }) : menu;
  if (HUB === 'play') { sent = { score, marks: s.marks.map(m => ({ s: m.text, ok: m.ok })), key: Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10) }; $('resave').onclick = save; save(); }
}
function menu() { clearCall(); mode = 'menu'; document.body.dataset.mode = 'menu'; $('menu').hidden = false; snapCam = true; { const q = W.beach(8, -34); Object.assign(P, { x: q.x, z: q.z, y: 0, h: 0, v: 0, vx: 0, vz: 0, lights: true, siren: false }); W.keepOut.length = 0; W.keepOut.push({ x: q.x, z: q.z, r: 8 }); W.rebuild(); snapCars = T + 1; } $('cards').innerHTML = Object.entries(CALLS).filter(([k]) => !ONLY || k === ONLY).map(([k, c]) => `<button data-c="${k}"><b>${esc(c.name)}</b><em>${ONLY ? 'Start' : best[k] ? 'Best ' + best[k] : c.level}</em><span>${esc(c.place)}</span><small>${esc(c.blurb)}</small></button>`).join('') + (ONLY ? '<button class="roam" id="back"><b>Back to training</b></button>' : `<button data-c="" class="roam"><b>Patrol</b><span>Drive the island, a call comes in</span></button>`);
  $('cards').querySelectorAll('[data-c]').forEach(b => b.onclick = () => { $('menu').hidden = true; b.dataset.c ? play(b.dataset.c) : roam(); }); if ($('back')) $('back').onclick = () => post({ oc: 'close' }); }
async function roam() { clearCall(); audio(); mode = 'drive'; document.body.dataset.mode = 'drive'; const q = W.road(-8, 330, 2, e => e.big); Object.assign(P, { x: q.x - Math.cos(q.h) * 2.9, z: q.z + Math.sin(q.h) * 2.9, y: 0, h: q.h, v: 0, vx: 0, vz: 0, lights: false, siren: false }); W.keepOut.length = 0; W.rebuild(); snapCars = T + 1; paint(); snapCam = true; goal('On patrol', 'Follow the speed limit'); $('hint').hidden = false; $('hint').textContent = hasTouch ? 'Drag the stick the way you want to go' : 'Arrow keys or WASD to drive, space to brake'; await wait(9); $('hint').hidden = true; await wait(51); play(P.z > -900 ? 'drown' : 'chest', true); }
$('quit').onclick = menu;

/* camera and frame */
const tgt = new V.Vector3(), want = new V.Vector3();
function camera(dt) { const tall = cam.aspect < 1, k = tall ? 1.3 : hasTouch ? 1.18 : 1; let hgt, back;
  if (mode === 'menu') { const a = calm ? 0 : Math.sin(T * .06) * 40, q = W.beach(8, tall ? 2 : 4, -20 + a); tgt.set(q.x, 0, q.z + (tall ? 12 : 0)); hgt = tall ? 62 : 46; back = tall ? 40 : 34; }
  else if (mode === 'care' || mode === 'end') { tgt.set(S.call.pt.x + .3, 0, S.call.pt.z + (tall ? 2.5 : -.4)); hgt = tall ? 13.2 : 10.4; back = tall ? 8.5 : 7.7; if (!tall) { const pw = $('care').offsetWidth || $('sheet').offsetWidth || 440, d = Math.hypot(hgt, back); tgt.x += (pw + 20) / innerWidth * d * Math.tan(cam.fov * Math.PI / 360) * cam.aspect - .5; } }
  else if (mode === 'walk' || mode === 'hold') { const o = mode === 'walk' ? me.position : P; tgt.set(o.x - (mode === 'hold' && !tall ? 2 : 0), 0, o.z + (tall ? 3 : 1.5)); hgt = 25 * k; back = 14; }
  else { const a = clamp(P.v, 0, 27) * .62; tgt.set(P.x + Math.sin(P.h) * a * .6, 0, P.z + Math.cos(P.h) * a * (tall ? 1.05 : .95) + (tall ? 3 : 2)); hgt = (34 + Math.abs(P.v) * .75) * k; back = hgt * .5; }
  if (freeze) { look.copy(freeze.look); eye.copy(freeze.eye); } else { want.set(tgt.x, hgt, tgt.z + back); const q = snapCam ? 99 : mode === 'drive' ? 3.2 : 2.6; look.set(ease(look.x, tgt.x, q, dt), 0, ease(look.z, tgt.z, q, dt)); if (snapCam) W.around(tgt.x, tgt.z, true); eye.set(ease(eye.x, want.x, q, dt), ease(eye.y, want.y, q * .8, dt), ease(eye.z, want.z, q, dt)); snapCam = false; }
  W.around(look.x, look.z); cam.position.copy(eye); if (shake > 0) { shake -= dt; if (!calm) { cam.position.x += Math.sin(T * 70) * shake * .6; cam.position.z += Math.cos(T * 61) * shake * .6; } } cam.up.set(0, 1, 0); cam.lookAt(look); W.sun.position.set(look.x - 46, 92, look.z + 34); W.sun.target.position.copy(look); }
let freeze = null, placeT = 0;
const foam = [...Array(26)].map(() => { const m = new V.Mesh(new V.CircleGeometry(1, 10), new V.MeshBasicMaterial({ color: '#fff', transparent: true, opacity: 0, depthWrite: false })); m.rotation.x = -Math.PI / 2; m.visible = false; m.t = -9; W.scene.add(m); return m; }); let foamN = 0, foamAt = 0;
function wake(dt) { if (Math.abs(P.v) > 2 && T > foamAt) { foamAt = T + Math.max(.05, .9 / Math.abs(P.v)); const f = foam[foamN++ % foam.length]; f.t = T; f.visible = true; f.position.set(P.x - Math.sin(P.h) * 4.6, .13, P.z - Math.cos(P.h) * 4.6); } for (const f of foam) { const a = T - f.t; if (a > 2) f.visible = false; else { f.scale.setScalar(.5 + a * 1.5); f.material.opacity = .55 * (1 - a / 2); } } }
function step(dt) {
  T += dt; W.water.uniforms.t.value = calm ? 0 : T; radioStep(); if (toastT && T > toastT) { $('toast').className = ''; toastT = 0; } if (!line && !$('rad').hidden && T > hideAt) $('rad').hidden = true; if (line) hideAt = T + .6;
  const live = !paused; if (live) { if (mode === 'drive' && S?.phase !== 'tone') drive(dt); else if (mode === 'drive') P.v *= Math.exp(-3 * dt), P.vx = Math.sin(P.h) * P.v, P.vz = Math.cos(P.h) * P.v, P.x += P.vx * dt, P.z += P.vz * dt; else if (mode === 'menu') P.v = 0; traffic(dt); walkers(dt); units(dt); if (mode === 'drive') rules(dt); }
  if (mode === 'walk') { let x = stick.x + (key.arrowright || key.d ? 1 : 0) - (key.arrowleft || key.a ? 1 : 0), z = stick.y + (key.arrowdown || key.s ? 1 : 0) - (key.arrowup || key.w ? 1 : 0); const m = Math.hypot(x, z), s = m > .15 ? Math.sin(T * 12) * .7 : 0; if (m > .15) { const v = 7 * Math.min(1, m) / m * dt; me.position.x += x * v; me.position.z += z * v; const q = hitBox(me.position.x, me.position.z, .5); if (q) { me.position.x += q[0]; me.position.z += q[1]; } { const o = W.sea(me.position.x, me.position.z); if (o > 3) { const [a, b] = W.slope(W.sea, me.position.x, me.position.z); me.position.x -= a * (o - 3); me.position.z -= b * (o - 3); } } me.rotation.y += wrap(Math.atan2(x, z) - me.rotation.y) * Math.min(1, dt * 12); } me.legs[0].rotation.x = s; me.legs[1].rotation.x = -s; me.arms[0].rotation.x = -s; me.arms[1].rotation.x = s; }
  if (mode === 'care' && S) { const doing = cpr ? me : S.done.cpr && !S.back && S.call.who.lying ? pal : null; let p = 0; if (cpr) { cpr.push *= Math.exp(-9 * dt); p = cpr.push; const ph = (T * 110 / 60) % 1; $('push')?.style.setProperty('--p', ph.toFixed(3)); } else if (doing) p = Math.max(0, Math.sin(T * 11.5)); for (const g of [me, pal]) { g.b.rotation.x = .25 + (g === doing ? .28 + p * .14 : 0); g.arms.forEach(a => a.rotation.x = g === doing ? -.55 - p * .1 : -.9); } }
  if (P.boat) { const b = calm ? 0 : Math.sin(T * 1.7) * .1, tilt = clamp(P.v / 25, 0, 1); jet.position.set(P.x, b, P.z); jet.rotation.set(-.05 * tilt, P.h, clamp((P.vx * Math.cos(P.h) - P.vz * Math.sin(P.h)) * .03, -.3, .3), 'YXZ'); jet.flash(P.lights, T); if (S?.aboard && floater.visible) { floater.position.set(P.x - Math.sin(P.h) * 3.1, .62 + b, P.z - Math.cos(P.h) * 3.1); floater.rotation.y = P.h; floater.b.rotation.x = -1.5; jet.tag.visible = false; } wake(dt); } else { sq.position.set(P.x, P.y, P.z); sq.rotation.y = P.h; sq.flash(P.lights, T); foam.forEach(f => f.visible = false); } route();
  dot('mme', P.x, P.z); $('mcall').style.display = S ? '' : 'none'; if (S) { const q = S.to || S.call.pt; dot('mcall', q.x, q.z); } const e = S?.req.ems; $('mu').style.display = e ? '' : 'none'; if (e) { const k = clamp((T - e.at) / e.eta, 0, 1); S.way ||= wayIn(S.call.water ? S.call.land : S.call.spot); S.wayL ??= S.way.reduce((s, p, i) => i ? s + Math.hypot(p[0] - S.way[i - 1][0], p[1] - S.way[i - 1][1]) : 0, 0); const q = lane(S.way, S.wayL * (1 - k)); dot('mu', q.x, q.z); } if (T > placeT && mode === 'drive') { placeT = T + .4; const a = P.boat ? null : W.address(P.x, P.z); $('where').textContent = P.boat ? W.offshore(P.x, P.z) > 160 ? (W.offshore(P.x, P.z) / W.MILE).toFixed(1) + ' miles offshore' : 'Off the beach' : a && a.d < 14 ? (a.num ? a.num + ' ' : '') + a.street : onSand() ? 'On the beach' : a ? 'Near ' + a.street : ''; }
  if (S?.phase === 'drive') $('sub').textContent = P.siren ? `${Math.max(0, Math.round(S.left * 5280 / 1609 / 50) * 50)} ft to go` : P.boat ? 'Turn on lights and siren' : P.lights ? 'Siren on too, so drivers hear you' : 'Turn on lights and siren'; if (S?.phase === 'care') { const u = S.req.ems; $('sub').textContent = !u ? 'EMS not requested' : u.here ? 'EMS is here' : `EMS about ${Math.ceil((u.at + u.eta - T))} seconds out`; }
  if (AC) { const t = AC.currentTime, on = P.siren && mode === 'drive' && !paused; wailG.gain.setTargetAtTime(on ? .085 : 0, t, .06); wail.frequency.setTargetAtTime(900 + 380 * Math.sin(T * 2.1), t, .05); const e2 = mode === 'drive' && !paused; engG.gain.setTargetAtTime(e2 ? .12 + Math.abs(P.v) * .004 : 0, t, .1); eng.frequency.setTargetAtTime(46 + Math.abs(P.v) * 4.5, t, .08); }
  camera(dt); for (const w of waits.slice()) if (w.run !== run) waits.splice(waits.indexOf(w), 1); else if (w.f()) { waits.splice(waits.indexOf(w), 1); w.r(); } }
const draw = () => ren.render(W.scene, cam);
menu(); let last = 0, auto = true; const loop = t => { if (!auto) return; const dt = Math.min(.05, (t - last) / 1000 || 0); last = t; step(dt); draw(); requestAnimationFrame(loop); }; requestAnimationFrame(loop);
document.addEventListener('visibilitychange', () => { if (AC) document.hidden ? AC.suspend() : AC.resume(); });
window.game = { info: () => ({ calls: ren.info.render.calls, tris: ren.info.render.triangles }), stick, step, draw, stop: () => { auto = false; }, P, key, get S() { return S; }, get mode() { return mode; }, get cpr() { return cpr; }, tap, set freeze(f) { freeze = f; }, peds, cars, me, request, W, setMode: m => mode = m };
}
