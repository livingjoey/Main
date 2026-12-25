{
const $ = i => document.getElementById(i), V = THREE, { GX, MAN, COR } = W, MPH = 2.237;
const LIMIT = 35, OVER = 10, SAND = 10, SLOW = 15; // sample limits, mph: Gulf Drive, how far over on a call, sand, rolling through a red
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
const cam = new V.PerspectiveCamera(38, 1, 1, 700), look = new V.Vector3(4, 0, 90), eye = new V.Vector3(4, 60, 120);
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
const sq = W.squad(4), P = { x: 7, z: -200, h: 0, v: 0, lights: false, siren: false }, me = W.guard('#c98d63'), pal = W.guard('#f2c9a5'); me.visible = pal.visible = false;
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

const onSand = (x) => x < -4.6;
function hitBox(x, z, r) { for (const b of W.boxes) if (x > b[0] - r && x < b[1] + r && z > b[2] - r && z < b[3] + r) { const dx = Math.min(x - b[0] + r, b[1] + r - x), dz = Math.min(z - b[2] + r, b[3] + r - z); return dx < dz ? [x - b[0] < b[1] - x ? -dx : dx, 0] : [0, z - b[2] < b[3] - z ? -dz : dz]; } return null; }
function drive(dt) {
  const kx = (key.arrowright || key.d ? 1 : 0) - (key.arrowleft || key.a ? 1 : 0), ky = (key.arrowup || key.w ? 1 : 0) - (key.arrowdown || key.s ? 1 : 0), top = onSand(P.x) ? 12 : 27;
  if (stick.on && Math.hypot(stick.x, stick.y) > .18) {
    const m = Math.hypot(stick.x, stick.y), d = wrap(Math.atan2(stick.x, stick.y) - P.h), back = Math.abs(d) > 2.2 && P.v < 2.5;
    if (back) { P.v = Math.max(P.v - 9 * dt, -4.5); P.h -= clamp(wrap(d - Math.PI * Math.sign(d)), -1, 1) * -1.1 * dt * clamp(-P.v / 3, 0, 1); }
    else { const want = Math.pow(m, 1.4) * top * (Math.abs(d) > .7 ? .4 : 1); P.v += clamp(want - P.v, -17 * dt, 9.5 * dt); P.h += clamp(d * 4, -2.1, 2.1) * dt * clamp(Math.abs(P.v) / 5, 0, 1); }
  } else if (ky > 0) P.v = Math.min(P.v + 9.5 * dt, Math.max(top, P.v - 12 * dt)); else if (ky < 0) P.v = Math.max(P.v - (P.v > 0 ? 19 : 7) * dt, -5); else P.v -= Math.sign(P.v) * Math.min(Math.abs(P.v), (stick.on ? 3 : 5) * dt);
  if (P.v > top) P.v -= 16 * dt; if (braking || key[' ']) P.v -= Math.sign(P.v) * Math.min(Math.abs(P.v), 21 * dt);
  if (kx && !stick.on) P.h -= kx * 1.75 * dt * clamp(P.v / 6, -1, 1) * (P.v > 18 ? .7 : 1);
  P.x += Math.sin(P.h) * P.v * dt; P.z += Math.cos(P.h) * P.v * dt;
  for (const s of [1.8, -1.8]) { const x = P.x + Math.sin(P.h) * s, z = P.z + Math.cos(P.h) * s; const q = hitBox(x, z, 1); let px = 0, pz = 0; if (q) [px, pz] = q; if (x < W.shore(z) + 3) px = W.shore(z) + 3 - x; if (x > -11.6 && x < -5.4 && W.dune(z)) px = x > -8.5 ? -5.4 - x : -11.6 - x; if (x > 116 && !(Math.abs(z - MAN) < 6 || Math.abs(z - COR) < 6)) px = 116 - x; if (z > 628) pz = 628 - z; if (z < -690) pz = -690 - z;
    if (px || pz) { P.x += px; P.z += pz; if (Math.abs(P.v) > 5) { shake = .5; beep(90, .25, .4, 'square'); once('bump' + (P.z / 30 | 0), 'drive', false, 'Hit something with the truck', 'You cannot help anyone if the truck does not get there.', 12) && toast('You hit something', true); P.v *= -.15; } else P.v *= .6; } }
}
let shake = 0;

/* traffic */
const cars = []; { const cols = ['#f2f2ee', '#2f6f8f', '#c8453a', '#d9dcdf', '#3a3f45', '#8db7c4', '#e2b84f', '#77806f']; for (let i = 0; i < 26; i++) { const o = { m: W.car(cols[i % 8]), ax: i < 20 ? 'z' : 'x', dir: i % 2 ? 1 : -1, v: 11, off: 0, seed: i * .37 % 1, r: 0 }; if (o.ax === 'z') o.s = -650 + i * 64 + (i % 3) * 9; else { o.zc = i % 4 < 2 ? MAN : COR; o.s = 60 + (i - 20) * 26; } cars.push(o); } }
const cpos = c => c.ax === 'z' ? [GX - c.dir * (3.1 + c.off), c.s] : [c.s, c.zc + c.dir * (3 + c.off)];
function traffic(dt) {
  for (const g of W.sig) { g.t += dt; const near = mode === 'drive' && S?.phase === 'drive' && Math.abs(P.z - g.z) < 95 && !g.forced && (g.z - P.z) * Math.cos(P.h) > 40; if (near) { g.forced = 1; g.t = 9; } if (mode === 'menu' || !S) g.forced = 0; const c = g.t % 22; g.state = c < 8.5 ? 2 : c < 10.3 ? 1 : 0; W.sigDraw(g); }
  for (const c of cars) {
    let [x, z] = cpos(c), want = c.ax === 'z' ? 12.5 + c.seed * 3 : 10, yieldTo = false, off = 0; const d = c.dir;
    if (P.siren && mode === 'drive') { const dx = P.x - x, dz = P.z - z, ds = Math.hypot(dx, dz); if (ds < 52) { yieldTo = true; off = c.ax === 'z' ? 3.6 : 2.2; want = 0; } }
    for (const g of W.sig) { if (c.ax === 'z') { const gap = (g.z - d * 11 - c.s) * d; if (gap > -1.5 && gap < 26 && g.state < 2) want = Math.min(want, gap < 2 ? 0 : gap * .55); } else if (g.z === c.zc && d < 0) { const gap = c.s - (GX + 13); if (gap > -1 && gap < 24 && g.state > 0) want = Math.min(want, gap < 2 ? 0 : gap * .55); } }
    for (const o of cars) { if (o === c || o.ax !== c.ax || o.dir !== d || (c.ax === 'x' && o.zc !== c.zc)) continue; const gap = (o.s - c.s) * d; if (gap > 0 && gap < 16) want = Math.min(want, Math.max(0, (gap - 7) * 1.1)); }
    if (mode !== 'menu') { const f = c.ax === 'z' ? (P.z - z) * d : (P.x - x) * d, l = c.ax === 'z' ? Math.abs(P.x - x) : Math.abs(P.z - z); if (f > 0 && f < 17 && l < 2.6) want = Math.min(want, Math.max(0, (f - 8) * 1.1)); }
    for (const p of peds) if (c.ax === 'z' && Math.abs(p.x - x) < 4.5) { const f = (p.z - z) * d; if (f > 0 && f < 15) want = 0; }
    c.v += clamp(want - c.v, -20 * dt, 5 * dt); if (c.v < .05) c.v = 0; c.s += c.v * d * dt; c.off = ease(c.off, off, yieldTo && c.v < 1 ? .4 : 2.2, dt);
    if (c.ax === 'z') { if (c.s > 660) c.s = -660; if (c.s < -660) c.s = 660; if (d < 0) for (const g of W.sig) if (Math.abs(c.s - (g.z + 3)) < .4 && c.seed > .55 && !c.turned) { c.ax = 'x'; c.dir = 1; c.zc = g.z; c.s = GX + 4; c.turned = 1; } }
    else if (d > 0) { if (c.s > 250) { c.dir = -1; c.s = 250; } } else if (c.s < GX + 3.1) { c.ax = 'z'; c.dir = -1; c.s = c.zc - 3; c.turned = 0; }
    [x, z] = cpos(c); const h = c.ax === 'z' ? (c.dir > 0 ? 0 : Math.PI) : c.dir > 0 ? Math.PI / 2 : -Math.PI / 2; c.r += wrap(h - c.r) * Math.min(1, dt * 5); c.m.rotation.y = c.r; c.m.position.set(ease(c.m.position.x, x, 12, dt), 0, ease(c.m.position.z, z, 40, dt)); if (Math.abs(c.m.position.z - z) > 6) c.m.position.set(x, 0, z);
    if (mode === 'drive') for (const s of [1.7, -1.7]) for (const q of [1.2, -1.2]) { const ax = P.x + Math.sin(P.h) * s, az = P.z + Math.cos(P.h) * s, bx = x + Math.sin(c.r) * q, bz = z + Math.cos(c.r) * q, D = Math.hypot(ax - bx, az - bz); if (D < 2) { const k = (2 - D) / (D || 1); P.x += (ax - bx) * k; P.z += (az - bz) * k; c.v = 0; if (Math.abs(P.v) > 4 && T > (c.hit || 0)) { c.hit = T + 4; shake = .7; beep(80, .3, .5, 'square'); if (S) { mark('drive', false, 'Hit another car', 'Drivers do not always see or hear you. Leave room to stop.', 25, 1); toast('You hit a car', true); } } P.v *= .3; } }
  }
}

/* people in the crosswalks: most wait for a siren, one does not look up */
const peds = W.xwalk.map((z, i) => { const m = W.person(['#f7c93d', '#e8433a', '#2fae8f', '#fff', '#f07fa0'][i % 5]); return { m, z0: z, z: z + (i % 2 ? .6 : -.6), x: i % 2 ? GX + 11 : GX - 9.4, dir: i % 2 ? -1 : 1, wait: 2 + i * 1.7 % 6, go: false, blind: z === -245 || z === 345 }; });
function walkers(dt) { for (const p of peds) { const d = Math.abs(P.z - p.z), side = p.dir > 0 ? GX - 9.4 : GX + 11, far = p.dir > 0 ? GX + 11 : GX - 9.4; if (!p.go) { p.x = side; const busy = mode === 'drive' && d < 60 && !p.blind; if (p.blind && mode === 'drive' && S?.phase === 'drive') { if (!p.did && d < 40 && P.v > 3 && (p.z - P.z) * Math.cos(P.h) > 0) { p.go = p.did = true; } } else if ((p.wait -= dt) < 0 && !busy) p.go = true; } else { const v = p.blind ? 3 : 2.1; p.x += p.dir * v * dt; if ((far - p.x) * p.dir < 0) { p.go = false; p.dir *= -1; p.wait = 5 + Math.random() * 7; } }
    p.m.position.set(p.x, 0, p.z); p.m.rotation.y = p.dir * Math.PI / 2; const s = p.go ? Math.sin(T * 9) * .6 : 0; p.m.legs[0].rotation.x = s; p.m.legs[1].rotation.x = -s; p.m.arms[0].rotation.x = -s; p.m.arms[1].rotation.x = s;
    if (mode === 'drive') touch(p.x, p.z, p); }
  if (mode === 'drive' && onSand(P.x)) for (const q of W.people) if (Math.abs(q.z - P.z) < 6) touch(q.x, q.z, q); }
function touch(x, z, who) { const dx = x - P.x, dz = z - P.z, f = dx * Math.sin(P.h) + dz * Math.cos(P.h), l = dx * Math.cos(P.h) - dz * Math.sin(P.h); if (Math.abs(f) < 3.5 && Math.abs(l) < 1.7) { const fast = Math.abs(P.v) > 2.2; P.v = 0; P.x -= Math.sin(P.h) * .5 * Math.sign(f); P.z -= Math.cos(P.h) * .5 * Math.sign(f); if (fast && T > (who.hit || 0) && S) { who.hit = T + 6; shake = .5; mark('drive', false, 'Drove into a person', 'This ends the call and starts another one. Nothing you are driving to is worth it.', 50, 1); toast('You hit someone. On a real call, this is a second patient.', true); } } }

/* units that were asked for */
const fleet = { ems: W.big('ems'), fire: W.big('fire'), law: W.big('law'), sq: W.squad(11) }; fleet.sq.visible = false; const medics = [W.person('#17324d', '#8a5a3c'), W.person('#17324d', '#f2c9a5')]; medics.forEach(m => m.visible = false);
function request(ids) { for (const i of ids) if (!S.req[i]) S.req[i] = { at: T, eta: UNITS[i].eta }; }
function units(dt) { if (!S) return; let slot = 0; for (const i in S.req) { const u = S.req[i], m = fleet[UNITS[i].kind]; slot++; if (!m) { if (!u.here && T > u.at + u.eta) u.here = true; continue; } if (u.lead === undefined) u.lead = 0; const left = u.at + u.eta - T; if (left < 14) { m.visible = true; const k = clamp(1 - left / 14, 0, 1), e = 1 - (1 - k) ** 2.2, c = S.call, park = { x: GX + 3.4 + (slot % 2 ? 0 : -6.4), z: c.spot.z + 13 + slot * 8 }, from = park.z + (c.pt.z < -300 ? 1 : -1) * 220; m.position.set(park.x, 0, from + (park.z - from) * e); m.rotation.y = from < park.z ? 0 : Math.PI; m.flash(true, T + slot); if (left <= 0 && !u.here) { u.here = true; if (i === 'ems') { S.emsHere = true; medics.forEach((d, k) => { d.visible = true; d.position.set(park.x - 3, 0, park.z + k); }); } if (S.phase === 'care') toast(UNITS[i].short + ' is here'); } } }
  if (S.emsHere) medics.forEach((d, k) => { const tx = S.call.pt.x + 3.6, tz = S.call.pt.z + (k ? 1.8 : -1.6), dx = tx - d.position.x, dz = tz - d.position.z, D = Math.hypot(dx, dz); if (D > .3) { const v = Math.min(D, 5.5 * dt); d.position.x += dx / D * v; d.position.z += dz / D * v; d.rotation.y = Math.atan2(dx, dz); const s = Math.sin(T * 10 + k) * .6; d.legs[0].rotation.x = s; d.legs[1].rotation.x = -s; } else { d.legs[0].rotation.x = d.legs[1].rotation.x = 0; d.rotation.y = -Math.PI / 2; } }); }

/* patient, crowd, route */
let pt = null, crowd = [];
const setPatient = c => { if (pt) W.scene.remove(pt); crowd.forEach(m => W.scene.remove(m)); crowd = []; pt = W.person(c.who.shirt, '#e0b08c', '#24506b'); pt.position.set(c.pt.x, 0, c.pt.z); if (c.who.lying) { pt.b.rotation.x = -Math.PI / 2; pt.b.position.set(0, .28, .9); pt.arms[0].rotation.z = -.5; pt.arms[1].rotation.z = .5; } else { pt.b.position.y = -.32; pt.legs.forEach(l => { l.rotation.x = -1.5; l.position.set(l.position.x, .55, .4); }); pt.b.rotation.x = -.18; W.box(1.1, .45, 1, '#f7c93d', 0, .2, -.1, pt); W.box(1.1, 1.1, .2, '#f7c93d', 0, .8, -.62, pt); }
  const tw = W.box(1.5, .04, 2.6, c.who.lying ? '#f7c93d' : '#d8322a', 0, .06, 0, pt); for (let i = 0; i < 9; i++) { const a = -2.6 + i * .42 + (i % 2) * .1, m = W.person(W.pick(['#1f7fbf', '#2fae8f', '#ff8a3c', '#fff', '#f07fa0']), W.pick(['#f2c9a5', '#8a5a3c', '#c98d63'])), r = 4.6 + i % 3 * .8; m.position.set(c.pt.x + Math.sin(a) * r, 0, c.pt.z + Math.cos(a) * r * .8); m.rotation.y = a + Math.PI; crowd.push(m); }
  W.box(1, .5, .6, '#1f7fbf', 2.3, .25, -1.1, pt); W.box(.5, .08, .1, '#fff', 2.3, .55, -1.1, pt); W.box(.7, .4, .6, '#f7821e', 2.4, .2, -.1, pt); W.box(.3, .03, .1, '#fff', 2.4, .42, -.1, pt); W.box(.1, .03, .3, '#fff', 2.4, .42, -.1, pt); pal.visible = c.who.lying; pal.position.set(c.pt.x - 1.25, 0, c.pt.z - .5); pal.rotation.y = Math.PI / 2; kneel(pal, true); };
const kneel = (g, on) => { g.b.position.y = on ? -.42 : 0; g.legs.forEach((l, i) => { l.rotation.x = on ? 1.3 : 0; l.position.y = on ? .55 : .4; l.position.z = on ? -.3 : 0; }); g.arms.forEach(a => a.rotation.x = on ? -.9 : 0); g.b.rotation.x = on ? .25 : 0; };
const dots = []; for (let i = 0; i < 34; i++) { const m = new V.Mesh(new V.ConeGeometry(.75, 1.7, 3), new V.MeshBasicMaterial({ color: '#ffe14a' })); m.scale.y = 1; m.rotation.order = 'YXZ'; m.visible = false; W.scene.add(m); dots.push(m); }
const beacon = new V.Mesh(new V.RingGeometry(.82, 1, 40), new V.MeshBasicMaterial({ color: '#ffe14a', transparent: true, opacity: .9, side: V.DoubleSide })); beacon.rotation.x = -Math.PI / 2; beacon.visible = false; W.scene.add(beacon);
function route() { dots.forEach(d => d.visible = false); beacon.visible = false; if (!S || !S.to) return; const { x, z, r } = S.to; beacon.visible = true; beacon.position.set(x, .2, z); const q = r * (1 + .08 * Math.sin(T * 4)); beacon.scale.set(q, q, 1); if (S.phase !== 'drive') return;
  const via = S.call.via, me2 = [P.x, P.z]; let bi = 0, bd = 1e9, bp = via[0]; for (let i = 0; i < via.length - 1; i++) { const [a, b] = [via[i], via[i + 1]], dx = b[0] - a[0], dz = b[1] - a[1], k = clamp(((me2[0] - a[0]) * dx + (me2[1] - a[1]) * dz) / (dx * dx + dz * dz), 0, 1), p = [a[0] + dx * k, a[1] + dz * k], D = Math.hypot(p[0] - me2[0], p[1] - me2[1]); if (D < bd) { bd = D; bi = i; bp = p; } }
  const pts = [bp, ...via.slice(bi + 1)]; let n = 0, carry = 6 - (T * 5 % 4.5) , left = 0; for (let i = 0; i < pts.length - 1; i++) { const [a, b] = [pts[i], pts[i + 1]], L = Math.hypot(b[0] - a[0], b[1] - a[1]), h = Math.atan2(b[0] - a[0], b[1] - a[1]); left += L; let s = carry; while (s < L && n < dots.length) { const d = dots[n++]; d.visible = true; d.position.set(a[0] + (b[0] - a[0]) * s / L, .3, a[1] + (b[1] - a[1]) * s / L); d.rotation.set(Math.PI / 2, h, 0); d.scale.set(1, 1, .25); s += 4.5; } carry = s - L; } S.left = left + bd; }

/* strip map */
const strip = $('strip'); const sy = z => ((z + 620) / 1250 * 100).toFixed(1) + '%'; strip.innerHTML = W.stands.map(s => `<i style="top:${sy(s.z)}">${s.n}</i>`).join('') + `<u style="top:${sy(MAN)}"></u><u style="top:${sy(COR)}"></u><b id="mcall"></b><b id="mu"></b><b id="mme"></b>`;

/* rules of the road, checked as you go */
function rules(dt) {
  const mph = Math.abs(P.v) * MPH, sand = onSand(P.x), lim = sand ? SAND : S?.phase === 'drive' ? LIMIT + OVER : LIMIT; $('mph').textContent = Math.round(mph); $('lim').textContent = 'Limit ' + (sand ? SAND : LIMIT); $('speed').classList.toggle('hot', mph > lim + 2);
  if (!S || S.phase !== 'drive') return; const s = S.d;
  if (mph > 6 && !sand) { s.road += dt; if (P.siren) s.code += dt; if (mph > lim + 4) s.fast += dt; }
  if (sand && mph > SAND + 4) { s.sand += dt; if (s.sand > .7 && once('sand', 'drive', false, 'Too fast on the sand', `People lie flat where you cannot see them. Keep it near ${SAND} mph.`, 15)) toast('Slow down, people are lying on the sand', true); } if (sand) s.touchedSand = true;
  if (s.fast > 2 && once('fast', 'drive', false, `More than ${OVER} over the limit`, 'Lights and siren let you exceed the limit only when nobody is put at risk.', 15)) toast('Too fast for this road', true);
  for (const g of W.sig) { const line = g.z - Math.sign(Math.cos(P.h)) * 9, a = s.pz - line, b = P.z - line; if (a * b < 0 && Math.abs(P.x - GX) < 9 && (g.z - s.pz) * Math.cos(P.h) > 0 && g.state === 0) { if (mph > SLOW + 2) { mark('drive', false, 'Did not slow for a red light', 'You may pass a red light on a call only after slowing down enough to be sure it is clear.', 20, 1); toast('Slow down at red lights, even with the siren', true); } else once('red', 'drive', true, 'Slowed at the red light, then went'); } } s.pz = P.z;
}

/* CPR */
let cpr = null;
const tap = () => { if (!cpr || cpr.over) return; const c = cpr; c.push = 1; beep(150, .07, .4); if (c.last) { const bpm = 60 / Math.max(.15, T - c.last); if (bpm > 40) { c.gaps.push(T - c.last); c.bpm = c.bpm ? c.bpm * .7 + bpm * .3 : bpm; } } c.last = T; c.n++; $('cn').textContent = c.n; const g = $('cg'); g.style.left = clamp((c.bpm - 70) / 80 * 100, 0, 100) + '%'; $('ct').textContent = !c.bpm || c.n < 3 ? 'Find the beat' : c.bpm < 98 ? 'Faster' : c.bpm > 122 ? 'Slower' : 'Good, keep that'; if (c.n >= 30) { c.over = true; c.done(); } };
const playCpr = () => new Promise(r => { sheet(`<h3>CPR: 30 compressions</h3><p>Tap to the ring. Aim for 100 to 120 a minute.</p><div class="cprbar"><span></span><i id="cg"></i></div><button id="push"><em></em><b id="cn">0</b><span id="ct">Find the beat</span></button>`, 'cpr'); cpr = { n: 0, gaps: [], bpm: 0, last: 0, push: 0, over: false, done: () => { const c = cpr, a = c.gaps.reduce((x, y) => x + y, 0) / (c.gaps.length || 1), bpm = 60 / a; cpr = null; shut(); r(bpm); } }; $('push').addEventListener('pointerdown', e => { e.preventDefault(); tap(); }); $('push').addEventListener('click', e => { if (e.detail === 0) tap(); }); });

/* the story of a call */
function clearCall() { run++; waits = []; line = null; cpr = null; S = null; shut(); $('rad').hidden = true; for (const k in fleet) fleet[k].visible = false; medics.forEach(m => m.visible = false); me.visible = false; peds.forEach(p => p.did = false); W.sig.forEach(g => g.forced = 0); window.speechSynthesis?.cancel(); $('care').hidden = true; $('end').hidden = true; $('hint').hidden = true; }
async function play(id, roam) {
  clearCall(); const c = CALLS[id], my = run; audio(); if (!roam) { Object.assign(P, { x: c.start.x, z: c.start.z, h: c.start.h, v: 0 }); } Object.assign(P, { lights: false, siren: false }); paint();
  S = { id, call: c, t0: T, phase: 'tone', marks: [], seen: {}, req: {}, done: {}, log: [], vit: {}, d: { road: 0, code: 0, fast: 0, sand: 0, pz: P.z }, bags: new Set(), hints: 0, left: 999 };
  setPatient(c); mode = 'drive'; document.body.dataset.mode = 'drive'; me.visible = false; goal('Listen to dispatch', roam ? 'Pull over safely' : 'Parked at ' + c.start.at); snapCam = !roam;
  for (const f of [660, 880, 660]) { beep(f, .25, .3); await wait(.28); } await say('ECC', c.tone);
  const L = shuffle(c.reply); const a = L[await pickOne('Answer the radio', L.map(x => x[0]))]; say('You', a[0]);
  if (a[1] === 2) mark('radio', true, 'Read the call back: place, patient, problem'); else { mark('radio', false, a[1] ? 'Did not read the call back' : 'First radio answer was wrong', a[1] ? 'Repeat the place and the problem so ECC can catch a mistake.' : 'ECC had to correct you. Say the exact place and problem.', a[1] ? 15 : 30); }
  await wait(1.6); await say('ECC', a[1] === 0 ? c.fix : c.ack);
  S.phase = 'drive'; S.go = T; S.to = c.spot; S.d.pz = P.z; goal(c.place, 'Turn on lights and siren'); $('hint').hidden = false; $('hint').textContent = hasTouch ? 'Drag the stick the way you want to go' : 'Arrow keys or WASD to drive, space to brake, L lights, K siren';
  until(() => T > S.go + 7 && Math.abs(P.v) > 5).then(() => $('hint').hidden = true);
  const full = Math.max(...[S.left, 1].filter(n => n < 5000)); let total = 0; await wait(.1); total = S.left;
  await until(() => S.left < total * .62 || S.left < 60);
  paused = true; await say('ECC', c.update); const ids = Object.keys(UNITS), got = (await pickMany('What do you need?', 'The road is on hold while your partner works the radio.', ids.map(i => [UNITS[i].name]), 'Send request')).map(i => ids[i]); paused = false; request(got); S.asked = got;
  say('You', got.length ? `Squad 4, send ${got.map(i => UNITS[i].short).join(' and ')}.` : 'Squad 4, nothing more for now.');
  if (got.includes('ems')) mark('radio', true, 'Asked for EMS on the way'); else mark('radio', false, 'Did not ask for EMS on the way', 'EMS takes time to cross the bridge. Ask as soon as you know it is serious.', 25);
  await until(() => Math.hypot(P.x - c.spot.x, P.z - c.spot.z) < c.spot.r && Math.abs(P.v) < .8); P.v = 0; P.siren = false; paint(); S.phase = 'park'; $('hint').hidden = true; S.drove = T - S.go; mode = 'hold'; document.body.dataset.mode = 'hold'; S.to = null;
  if (S.d.road) S.d.code / S.d.road > .8 ? mark('drive', true, 'Lights and siren the whole way') : mark('drive', false, 'Drove part of the way without lights and siren', 'Without both, you have no right of way and drivers will not pull over.', 20);
  if (!S.seen.fast) mark('drive', true, 'Kept a safe speed'); if (S.d.touchedSand && !S.seen.sand) mark('drive', true, 'Took it slow on the sand');
  const tell = shuffle([['Squad 4 on scene, ' + c.place + '. I have one patient.', 1], ['We are here.', 0]]); goal('You are on scene', 'Tell ECC'); const o = tell[await pickOne('Tell ECC you are here', tell.map(x => x[0]))]; say('You', o[0]); mark('radio', !!o[1], o[1] ? 'Gave a clear on scene report' : 'On scene report was unclear', o[1] ? '' : 'Say who you are, where you are and what you see.', 10);
  const bk = Object.keys(BAGS), take = (await pickMany('What do you carry in?', 'You have two hands and a shoulder: pick up to 3.', bk.map(k => BAGS[k]), 'Carry these', 3)).map(i => bk[i]); S.bags = new Set(take);
  const miss = c.bags.filter(b => !take.includes(b)); miss.length ? mark('care', false, 'Left the ' + miss.map(b => BAGS[b][0]).join(' and ') + ' in the truck', 'You had to send someone back for it.', 10 * miss.length) : mark('care', true, 'Brought the right kits');
  S.phase = 'walk'; mode = 'walk'; document.body.dataset.mode = 'walk'; me.visible = true; kneel(me, false); me.position.set(P.x - 2.2, 0, P.z); S.to = { x: c.pt.x + 1.6, z: c.pt.z, r: 1.6 }; goal('Get to the patient', 'Kits on your shoulder'); $('hint').hidden = false; $('hint').textContent = hasTouch ? 'Drag the stick to walk to the ring' : 'Arrow keys or WASD to walk to the ring';
  await until(() => Math.hypot(me.position.x - c.pt.x, me.position.z - c.pt.z) < 2.7);
  $('hint').hidden = true; S.phase = 'care'; mode = 'care'; document.body.dataset.mode = 'care'; S.to = null; S.care = T; me.position.set(c.pt.x + 1.25, 0, c.pt.z + (c.who.lying ? -.2 : .9)); me.rotation.y = c.who.lying ? -Math.PI / 2 : -2.4; kneel(me, true); goal(c.title, 'Size up, check, ask, treat'); $('care').hidden = false; tab = 0; care(); say(...c.arrive.split(': '));
  let told = false; until(() => T > S.care + 45 && !S.req.ems).then(() => say('ECC', 'Squad 4, do you need EMS?'));
  await until(() => c.ready(S) && S.emsHere && !busy && T > (S.readyT ??= T) + 2);
  $('care').hidden = true; goal('EMS is with you', 'Give your report'); await say('Medic', 'Hey, what do you have?');
  const rep = shuffle(c.report), r = (await pickMany('Tell EMS what matters', 'Pick the five facts they need.', rep.map(x => [x[0]]), 'Give report', 5)).map(i => rep[i]); const good = r.filter(x => x[1]).length, junk = r.length - good;
  good === 5 && !junk ? mark('radio', true, 'Full, clear report to EMS') : mark('radio', false, `Report to EMS had ${good} of 5 key facts`, (junk ? 'Leave out guesses. ' : '') + 'Give age, problem, what you found, what you did, and history.', (5 - good) * 5 + junk * 4);
  await say('Medic', good > 3 ? 'Got it, great work. We will take it from here.' : 'Okay. I will need to ask a few of those again.'); finish();
}

/* patient care */
let tab = 0, busy = null;
function care() { if (!S) return; const c = S.call, ch = k => S.vit[k]; const names = ['Breathing', 'Pulse', 'BP', 'Oxygen'];
  $('vit').innerHTML = names.map(n => `<div><small>${n}</small><b>${esc(ch(n) || 'not checked')}</b></div>`).join('').replaceAll('<b>not checked', '<b class="nil">not checked');
  $('tabs').innerHTML = TABS.map((t, i) => `<button role="tab" data-t="${i}" aria-selected="${i === tab}">${t}</button>`).join('');
  const list = tab === 4 ? Object.keys(UNITS).map(i => ({ u: i, t: S.req[i] ? UNITS[i].short + (S.req[i].here ? ' is here' : ' is on the way') : 'Ask for ' + UNITS[i].name, d: !!S.req[i] })) : c.acts.filter(a => a.tab === tab);
  $('acts').innerHTML = list.map((a, i) => `<button data-a="${i}" class="${(a.u ? a.d : S.done[a.id] && !(S.back && !S.recheck && a.id === 'abc')) ? 'did' : ''}" ${a.u && a.d ? 'disabled' : ''}>${esc(a.t)}<i></i></button>`).join('');
  $('tabs').querySelectorAll('button').forEach(b => b.onclick = () => { tab = +b.dataset.t; care(); });
  $('acts').querySelectorAll('button').forEach(b => b.onclick = () => { const a = list[+b.dataset.a]; if (busy) return; audio(); if (a.u) { request([a.u]); S.late = S.late || a.u === 'ems'; say('You', 'Squad 4, send ' + UNITS[a.u].short + '.'); care(); } else act(a, b); });
  $('log').innerHTML = S.log.slice(-2).map((l, i, z) => `<p${i === z.length - 1 ? ' class="new"' : ''}>${esc(l)}</p>`).join(''); }
const note = t => { S.log.push(t); care(); };
async function act(a, b) { const s = S, c = s.call; if (busy) return;
  if (a.if && !a.if(s)) return note(a.no); busy = { a, t: T }; let miss = a.bag && !s.bags.has(a.bag);
  if (a.game) { mark('care', true, 'Started CPR'); $('care').hidden = true; const bpm = await playCpr(); $('care').hidden = false; const ok = bpm >= 98 && bpm <= 122; mark('care', ok, ok ? `CPR rate was good, ${Math.round(bpm)} a minute` : `CPR rate was ${Math.round(bpm)} a minute`, ok ? '' : 'Stay between 100 and 120. Too fast is as bad as too slow.', 10); }
  else { const secs = (a.s || 1.5) + (miss ? 8 : 0); if (miss) toast(BAGS[a.bag][0] + ' is in the truck. Someone runs back.'); b.classList.add('run'); b.style.setProperty('--s', secs + 's'); await wait(secs); if (miss) s.bags.add(a.bag); }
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
function menu() { clearCall(); mode = 'menu'; document.body.dataset.mode = 'menu'; $('menu').hidden = false; snapCam = true; Object.assign(P, { x: 7, z: 70, h: 0, v: 0, lights: true, siren: false }); $('cards').innerHTML = Object.entries(CALLS).filter(([k]) => !ONLY || k === ONLY).map(([k, c]) => `<button data-c="${k}"><b>${esc(c.name)}</b><em>${ONLY ? 'Start' : best[k] ? 'Best ' + best[k] : c.level}</em><span>${esc(c.place)}</span><small>${esc(c.blurb)}</small></button>`).join('') + (ONLY ? '<button class="roam" id="back"><b>Back to training</b></button>' : `<button data-c="" class="roam"><b>Patrol</b><span>Drive the island, a call comes in</span></button>`);
  $('cards').querySelectorAll('[data-c]').forEach(b => b.onclick = () => { $('menu').hidden = true; b.dataset.c ? play(b.dataset.c) : roam(); }); if ($('back')) $('back').onclick = () => post({ oc: 'close' }); }
async function roam() { clearCall(); audio(); mode = 'drive'; document.body.dataset.mode = 'drive'; Object.assign(P, { x: 7, z: 25, h: 0, v: 0, lights: false, siren: false }); paint(); snapCam = true; goal('On patrol', 'Follow the speed limit'); $('hint').hidden = false; $('hint').textContent = hasTouch ? 'Drag the stick the way you want to go' : 'Arrow keys or WASD to drive, space to brake'; await wait(22); $('hint').hidden = true; const id = P.z < -60 ? 'drown' : 'chest'; const c = CALLS[id], base = c.via; c.via0 ??= base; c.via = [[c.via0[0][0], -640], ...c.via0.slice(1)]; if (id === 'chest') c.via = [[13, 620], ...c.via0.slice(1)]; play(id, true); }
$('quit').onclick = menu;

/* camera and frame */
const tgt = new V.Vector3(), want = new V.Vector3();
function camera(dt) { const tall = cam.aspect < 1, k = tall ? 1.3 : hasTouch ? 1.18 : 1; let hgt, back;
  if (mode === 'menu') { const a = calm ? 0 : Math.sin(T * .06) * 40; tgt.set(tall ? -20 : -24, 0, 134 + a + (tall ? 12 : 0)); hgt = tall ? 62 : 46; back = tall ? 40 : 34; }
  else if (mode === 'care' || mode === 'end') { tgt.set(S.call.pt.x + .3, 0, S.call.pt.z + (tall ? 2.5 : -.4)); hgt = tall ? 13.2 : 10.4; back = tall ? 8.5 : 7.7; if (!tall) { const pw = $('care').offsetWidth || $('sheet').offsetWidth || 440, d = Math.hypot(hgt, back); tgt.x += (pw + 20) / innerWidth * d * Math.tan(cam.fov * Math.PI / 360) * cam.aspect - .5; } }
  else if (mode === 'walk' || mode === 'hold') { const o = mode === 'walk' ? me.position : sq.position; tgt.set(o.x - (mode === 'hold' && !tall ? 2 : 0), 0, o.z + (tall ? 3 : 1.5)); hgt = 25 * k; back = 14; }
  else { const a = clamp(P.v, 0, 27) * .62; tgt.set(P.x + Math.sin(P.h) * a * .6 + (tall ? 0 : 0), 0, P.z + Math.cos(P.h) * a * (tall ? 1.05 : .95) + (tall ? 3 : 2)); hgt = (34 + Math.abs(P.v) * .75) * k; back = hgt * .5; }
  if (freeze) { look.copy(freeze.look); eye.copy(freeze.eye); } else { want.set(tgt.x, hgt, tgt.z + back); const q = snapCam ? 99 : mode === 'drive' ? 3.2 : 2.6; look.set(ease(look.x, tgt.x, q, dt), 0, ease(look.z, tgt.z, q, dt)); eye.set(ease(eye.x, want.x, q, dt), ease(eye.y, want.y, q * .8, dt), ease(eye.z, want.z, q, dt)); snapCam = false; }
  cam.position.copy(eye); if (shake > 0) { shake -= dt; if (!calm) { cam.position.x += Math.sin(T * 70) * shake * .6; cam.position.z += Math.cos(T * 61) * shake * .6; } } cam.up.set(0, 1, 0); cam.lookAt(look); W.sun.position.set(look.x - 46, 92, look.z + 34); W.sun.target.position.copy(look); }
let freeze = null;
function step(dt) {
  T += dt; W.water.uniforms.t.value = calm ? 0 : T; radioStep(); if (toastT && T > toastT) { $('toast').className = ''; toastT = 0; } if (!line && !$('rad').hidden && T > hideAt) $('rad').hidden = true; if (line) hideAt = T + .6;
  const live = !paused; if (live) { if (mode === 'drive' && S?.phase !== 'tone') drive(dt); else if (mode === 'drive') P.v *= Math.exp(-3 * dt), P.x += Math.sin(P.h) * P.v * dt, P.z += Math.cos(P.h) * P.v * dt; else if (mode === 'menu') P.v = 0; traffic(dt); walkers(dt); units(dt); if (mode === 'drive') rules(dt); }
  if (mode === 'walk') { let x = stick.x + (key.arrowright || key.d ? 1 : 0) - (key.arrowleft || key.a ? 1 : 0), z = stick.y + (key.arrowdown || key.s ? 1 : 0) - (key.arrowup || key.w ? 1 : 0); const m = Math.hypot(x, z), s = m > .15 ? Math.sin(T * 12) * .7 : 0; if (m > .15) { const v = 7 * Math.min(1, m) / m * dt; me.position.x += x * v; me.position.z += z * v; const q = hitBox(me.position.x, me.position.z, .5); if (q) { me.position.x += q[0]; me.position.z += q[1]; } me.position.x = Math.max(me.position.x, W.shore(me.position.z) + 1); me.rotation.y += wrap(Math.atan2(x, z) - me.rotation.y) * Math.min(1, dt * 12); } me.legs[0].rotation.x = s; me.legs[1].rotation.x = -s; me.arms[0].rotation.x = -s; me.arms[1].rotation.x = s; }
  if (mode === 'care' && S) { const doing = cpr ? me : S.done.cpr && !S.back && S.call.who.lying ? pal : null; let p = 0; if (cpr) { cpr.push *= Math.exp(-9 * dt); p = cpr.push; const ph = (T * 110 / 60) % 1; $('push')?.style.setProperty('--p', ph.toFixed(3)); } else if (doing) p = Math.max(0, Math.sin(T * 11.5)); for (const g of [me, pal]) { g.b.rotation.x = .25 + (g === doing ? .28 + p * .14 : 0); g.arms.forEach(a => a.rotation.x = g === doing ? -.55 - p * .1 : -.9); } }
  sq.position.set(P.x, 0, P.z); sq.rotation.y = P.h; sq.flash(P.lights, T); route();
  $('mme').style.top = sy(P.z); $('mcall').style.display = S ? '' : 'none'; if (S) $('mcall').style.top = sy(S.call.pt.z); const e = S?.req.ems; $('mu').style.display = e ? '' : 'none'; if (e) { const k = clamp((T - e.at) / e.eta, 0, 1); $('mu').style.top = sy(COR + (S.call.pt.z - COR) * k); }
  if (S?.phase === 'drive') $('sub').textContent = P.siren ? `${Math.max(0, Math.round(S.left * 5280 / 1609 / 50) * 50)} ft to go` : P.lights ? 'Siren on too, so drivers hear you' : 'Turn on lights and siren'; if (S?.phase === 'care') { const u = S.req.ems; $('sub').textContent = !u ? 'EMS not requested' : u.here ? 'EMS is here' : `EMS about ${Math.ceil((u.at + u.eta - T))} seconds out`; }
  if (AC) { const t = AC.currentTime, on = P.siren && mode === 'drive' && !paused; wailG.gain.setTargetAtTime(on ? .085 : 0, t, .06); wail.frequency.setTargetAtTime(900 + 380 * Math.sin(T * 2.1), t, .05); const e2 = mode === 'drive' && !paused; engG.gain.setTargetAtTime(e2 ? .12 + Math.abs(P.v) * .004 : 0, t, .1); eng.frequency.setTargetAtTime(46 + Math.abs(P.v) * 4.5, t, .08); }
  camera(dt); for (const w of waits.slice()) if (w.run !== run) waits.splice(waits.indexOf(w), 1); else if (w.f()) { waits.splice(waits.indexOf(w), 1); w.r(); } }
const draw = () => ren.render(W.scene, cam);
menu(); let last = 0, auto = true; const loop = t => { if (!auto) return; const dt = Math.min(.05, (t - last) / 1000 || 0); last = t; step(dt); draw(); requestAnimationFrame(loop); }; requestAnimationFrame(loop);
document.addEventListener('visibilitychange', () => { if (AC) document.hidden ? AC.suspend() : AC.resume(); });
window.game = { stick, step, draw, stop: () => { auto = false; }, P, key, get S() { return S; }, get mode() { return mode; }, get cpr() { return cpr; }, tap, set freeze(f) { freeze = f; }, peds, cars, me, request, setMode: m => mode = m };
}
