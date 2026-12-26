// ACLS training (Joey 2026-12-26): the start page, a rhythm lesson, the monitor, results and the mega code maker. The hub opens it in a
// frame: ?hub=try is an admin having a look (and making mega codes), ?hub=play is a guard's own run, whose score is saved.
// Doses, joules, the order of steps and every line marked "Book p." come from the protocol archive when the page opens (acls-book.js).
{
const $ = i => document.getElementById(i), esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`), { RHYTHMS, CAUSES, PROBS } = ACLS;
const LEVELS = [{ id: 'intro', n: 'Intro and demo', tell: 'Learn how to spot it and see every step, then watch it run.' }, { id: 'hint', n: 'With hints', tell: 'You run it. The next step is on the screen and wrong moves are explained.' }, { id: 'test', n: 'No hints', tell: 'You run it from memory. You see what went wrong at the end. 80 passes.' }];
const src = p => p ? `<span class="src">Book p. ${esc(p)}</span>` : '<span class="src add">Added</span>', lvl = l => l === '-' ? '' : `<span class="lv ${l}" title="${{ E: 'EMT', P: 'Paramedic', CP: 'Charge paramedic' }[l] ?? ''}">${l}</span>`;
let tab = 'rhy', mode = 'hint', lv = 'P', G = null, S = null, sound = false, AC, edit = null, dirty = false, mine = [], RUN = null;
let D = null, Engine = null, MEDS = [], VENTS = [], PACES = [], JO = [100];
const beep = (f, d = .07, g = .08) => { if (!sound || !AC) return; const o = AC.createOscillator(), k = AC.createGain(), t = AC.currentTime; o.frequency.value = f; k.gain.setValueAtTime(g, t); k.gain.exponentialRampToValueAtTime(.001, t + d); o.connect(k).connect(AC.destination); o.start(t); o.stop(t + d); };

const clock = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/* in the hub */
const Q = new URLSearchParams(location.search), HUB = parent !== self && Q.get('hub') || '', PLAY = HUB === 'play', CALL = Q.get('call') || '', post = o => parent.postMessage(o, location.origin); let sent = null;
const save = () => { if (!sent) return; $('save').textContent = 'Saving your score…'; $('resave').hidden = true; post({ oc: 'done', ...sent }); };
addEventListener('message', e => {
  if (e.source !== parent || e.origin !== location.origin || !e.data) return; const m = e.data;
  if (m.oc === 'saved' && $('save')) { sent = null; $('save').textContent = 'Your score is saved.'; } if (m.oc === 'failed' && $('save')) { $('save').textContent = 'Not saved. ' + (m.why || ''); $('resave').hidden = false; }
  if (!m.acls) return;
  if (m.do === 'open') { load(m.pages); mine = m.megas ?? []; RUN = m.run ?? null; if (m.run) lv = m.run.level === 'als' ? 'P' : 'E'; const one = mine.find(x => x.id === m.edit); one ? builder(m.copy ? { ...one, id: 0, name: `${one.name} (copy)` } : one) : m.edit === 0 ? builder() : home(); }
  else if (m.do === 'nobook') notice('The protocol book could not be loaded', m.why || 'Check your connection.', 1);
  else if (m.do === 'megas') { mine = m.megas; if (m.saved) { edit = null; dirty = false; } tab = 'mega'; home(); }
  else if (m.do === 'failed') { const n = $('need'); if (edit && n) { n.innerHTML = `<ul class="ls" style="margin-top:10px"><li class="no"><span role="alert">Not saved. ${esc(m.why)}</span></li></ul>`; n.scrollIntoView({ block: 'center' }); } else pop(`<h2>That did not work</h2><p>${esc(m.why)}</p><button class="btn r">Close</button>`), $('pop').onclick = e => { if (e.target.closest('button')) $('pop').hidden = true; }; }
});
function load(pages) { D = ACLS.read(pages); Engine = AclsEngine(D); ({ MEDS, VENTS, PACES } = D); JO = D.joules; }
const off = r => D.bad[r], stuck = m => ACLS.blocked(m, D.bad);
function notice(title, why, again) { $('play').hidden = $('home').hidden = $('pop').hidden = true; $('page').hidden = false; $('page').innerHTML = `<div class="in" style="max-width:640px"><h1>ACLS training</h1><div class="sheet" style="margin-top:16px"><h2>${title}</h2><p style="margin-top:8px">${esc(why)}</p><div class="btns">${again ? '<button class="btn r" data-n="again">Try again</button>' : ''}${HUB ? '<button class="btn l" data-n="close">Back to training</button>' : ''}</div></div></div>`; $('page').onclick = e => { const n = e.target.closest('[data-n]')?.dataset.n; if (n === 'close') post({ oc: 'close' }); if (n === 'again') { wait(); post({ acls: 1, do: 'ready' }); } }; }
const wait = () => notice('Opening the protocol book…', 'The steps, doses and joules are read from the pages in use in the hub.');

// What the lesson shows. A pair of [page, words to look for] is a line of the book, shown as printed; [text, 0] was added for this training.
const RHY = {
  vf: { sub: 'No pulse. Shock it.', wave: 'vf', def: 4, pt: { who: 'Man, 61', kg: 80, story: 'Found down near the dunes. Nobody saw him fall. Not breathing.', wit: 0 }, spot: [['vf', /^ventricular fib/i], ['vf', /not witnessed/i]], watch: [['vf', /after each defib/i], ['defib', /^charge the defib/i], ['arrest', /not be interrupted/i]] },
  pvt: { sub: 'Same page as V-Fib. Feel for the pulse.', wave: 'vt', def: 5, pt: { who: 'Man, 55', kg: 90, story: 'Collapsed at the volleyball nets in front of you. He had chest pain all morning.', wit: 1 }, spot: [['No pulse. With a pulse it is a different page', 0], ['ccr', /^witnessed arrest/i]], watch: [['Defibrillate, do not sync', 0], ['ccr', /priorities are/i], ['ccr', /^after second/i]] },
  tors: { sub: 'The twisting one. Magnesium.', wave: 'tors', def: 3, pt: { who: 'Woman, 48', kg: 70, story: 'Slumped over at a picnic table, no one was watching. Her purse has heart rhythm pills in it.', wit: 0 }, spot: [['No pulse: V-Fib page. With a pulse: Wide Complex page', 0]], watch: [['vf', /^torsades/i], ['wide', /^torsades/i], ['vf', /diluted/i]] },
  pea: { sub: 'Looks alive. No pulse.', wave: 'pea', def: 3, cause: 'vol', pt: { who: 'Man, 72', kg: 75, story: 'Three days of vomiting and diarrhea. Collapsed at the restrooms. Skin is dry and tented.', wit: 0 }, spot: [['pea', /^no shockable/i], ['pea', /treatment of causes/i]], watch: [['Do not shock it', 0], ['pea', /^epinephrine/i], ['pea', /check pulses/i]] },
  asys: { sub: 'Flat line. CPR, epi, find the cause.', wave: 'asys', def: 3, cause: 'tox', pt: { who: 'Man, 29', kg: 70, story: 'Found in a parked car at the beach access. Pinpoint pupils, foil on the seat.', wit: 0 }, spot: [['Check the leads and a second lead first', 0], ['pea', /^no shockable/i]], watch: [['Do not shock it', 0], ['Atropine is not on this page', 0], ['pea', /suspected overdose may/i]] },
  brady: { sub: 'Too slow, with a pulse. Atropine or pacing.', wave: 'brady', def: 1, bad: 1, pt: { who: 'Man, 76', kg: 82, story: 'Nearly passed out on the boardwalk. Pale, sweaty and confused.' }, spot: [['brady', /symptomatic/i], ['brady', /^unstable bradycardia/i]], watch: [['brady', /^tcp/i], ['brady', /without access/i], ['pacing', /femoral pulse/i]] },
  svt: { sub: 'Narrow, regular, very fast.', wave: 'svt', def: 2, pt: { who: 'Woman, 34', kg: 64, story: 'Heart racing since her swim. Light-headed, talking in full sentences.' }, spot: [['narrow', /supraventricular/i], ['narrow', /all three/i]], watch: [['vals', /oxygen tubing maintaining/i], ['vals', /raise legs/i], ['Adenosine is pushed fast and flushed right away', 0]] },
  afib: { sub: 'Narrow and irregular. No adenosine.', wave: 'afib', def: 1, pt: { who: 'Man, 68', kg: 88, story: 'Fluttering in his chest since breakfast. Short of breath on the stairs, fine at rest.' }, spot: [['narrow', /^atrial hr/i], ['No clear P waves', 0]], watch: [['The irregular side of the page has no Valsalva and no adenosine', 'narrow'], ['narrow', /^cardizem/i], ['narrow', /hypotension after/i]] },
  vt: { sub: 'Wide and fast. Stable or not?', wave: 'vt', def: 1, bad: 1, pt: { who: 'Man, 59', kg: 85, story: 'Crushing chest pain and a racing heart. Gray and sweating.' }, spot: [['wide', /^qrs/i], ['wide', /^rate usually/i], ['wide', /one of the following/i]], watch: [['sync', /synchronized cardioversion mode/i], ['sync', /deteriorated/i], ['wide', /conversion go to/i]] },
  rosc: { sub: 'Post cardiac care.', wave: 'rosc', def: 0, prob: 'low', pt: { who: 'Man, 61', kg: 80, story: 'V-Fib, two shocks and one epi. Now he has a strong carotid pulse.' }, spot: [['A pulse you can feel, and a pressure', 0], ['post', /^return of spont/i], ['post', /^successful cardio/i]], watch: [['post', /rapid ecg/i], ['post', /do not hypervent/i], ['post', /no prior antiarr/i]] },
  term: { sub: 'Can you stop?', wave: 'asys', def: 0, pt: { who: 'Man, 70', kg: 80, story: '' }, spot: [], watch: [] }
};
for (const [k, r] of Object.entries(RHY)) [r.n, r.kind] = RHYTHMS[k];
const said = l => l.map(([a, b]) => { if (!b) return [a, 0]; if (typeof b === 'string') return [a, D.pg(b)]; const x = D.line(a, b); return x && [x.t, x.pg]; }).filter(Boolean);
const CLUE = { vol: 'Family says he could not keep water down for days.', oxy: 'They found him face down in thick seaweed.', ptx: 'He hit the pier piling with his chest. He is hard to bag.', glu: 'He is a diabetic, on insulin, and skipped lunch.', acid: 'He missed two dialysis treatments.', tox: 'A friend says he took pain pills. A lot of them.', cold: 'He was in the winter water for an hour.' };
const SAMPLES = [
  { id: 's1', name: 'Volleyball collapse', lv: 'P', pt: { who: 'Man, 58', kg: 85, wit: 1, story: 'Dropped while serving. His partner started CPR right away.' }, st: [{ r: 'vf', after: 5 }, { r: 'pea', after: 1, cause: 'vol' }, { r: 'vf', after: 1 }, { r: 'rosc', prob: 'low' }] },
  { id: 's2', name: 'Fast, then gone', lv: 'P', pt: { who: 'Man, 59', kg: 85, wit: 1, story: 'Crushing chest pain and a racing heart. Gray and sweating.' }, st: [{ r: 'vt', after: 2, bad: 1 }, { r: 'pvt', after: 2 }, { r: 'rosc', prob: 'slow' }] },
  { id: 's3', name: 'Slow to nothing', lv: 'P', pt: { who: 'Woman, 77', kg: 60, wit: 1, story: 'Nearly passed out on the boardwalk. Pale and confused.' }, st: [{ r: 'brady', after: 1, bad: 1 }, { r: 'asys', after: 3, cause: 'oxy' }, { r: 'vf', after: 2 }, { r: 'rosc', prob: 'vt' }] },
  { id: 's4', name: 'First on scene, EMT', lv: 'E', pt: { who: 'Man, 63', kg: 80, wit: 1, story: 'Collapsed at the lifeguard stand in front of you.' }, st: [{ r: 'vf', after: 2 }, { r: 'pea', after: 1, cause: 'oxy' }, { r: 'rosc', prob: 'none' }] }];

/* start page */
const seg = (list, on, attr) => list.map(([id, a, b]) => `<button data-${attr}="${id}" aria-pressed="${id === on}">${b ? `<small>${b}</small>` : ''}${a}</button>`).join('');
const units = r => ({ shock: ['shock', 'shocks'], still: ['round of CPR', 'rounds of CPR'], live: ['treatment', 'treatments'] }[RHY[r].kind]);
const pathOf = m => m.st.map(s => `<span class="${s.r === 'rosc' ? 'post' : ''}">${Waves.strip(RHY[s.r].wave, 130, 36, 3)}<i>${RHY[s.r].n}</i></span>`).join('');
const whys = l => `<ul class="ls" style="margin-top:10px">${l.map(t => `<li class="no"><span>${esc(t)}</span></li>`).join('')}</ul>`;
function home() {
  G = null; edit = null; if (RUN) return own(); const bad = Object.keys(D.bad), all = [...new Set(Object.values(D.bad).flat())];
  if (RHYTHMS && Object.keys(RHYTHMS).every(off)) { notice('The protocol book is needed first', 'This training reads its steps, doses and joules from the pages in use in the hub, so nothing is made up. Open Medical Training, press Protocols, add the book and put its pages in use. Then open this again.'); return; }
  $('play').hidden = $('page').hidden = $('pop').hidden = true; $('home').hidden = false; $('out').hidden = !HUB; for (const b of $('tab').children) b.setAttribute('aria-pressed', b.dataset.tab === tab);
  const who = `<div class="seg" role="group" aria-label="Who is playing">${seg([['E', 'EMT', 'AED, BLS steps'], ['P', 'Paramedic', 'Every step']], lv, 'lv')}</div>`, warn = all.length ? `<details class="warn"><summary>${bad.length} of ${Object.keys(RHYTHMS).length} rhythms are off until the protocol book is checked</summary>${whys(all)}</details>` : '';
  if (tab === 'rhy') $('view').innerHTML = warn + `<div class="row2"><div class="seg" role="group" aria-label="Level">${seg(LEVELS.map((l, i) => [l.id, l.n, 'Level ' + (i + 1)]), mode, 'mode')}</div>${who}</div><p class="tell">${LEVELS.find(l => l.id === mode).tell}</p>`
    + '<div class="grps">' + [['No pulse, shock it', 'shock'], ['No pulse, do not shock', 'still'], ['Has a pulse, wrong speed', 'live'], ['Post cardiac', 'post']].map(([t, k]) => `<section class="g-${k}"><h2 class="grp">${t}</h2><div class="cards">${Object.entries(RHY).filter(([, r]) => r.kind === k).map(([id, r]) => `<button data-r="${id}" ${off(id) ? 'disabled' : ''}>${Waves.strip(r.wave)}<b>${r.n}</b><span>${off(id) ? 'Off until the book is checked' : r.sub}</span></button>`).join('')}</div></section>`).join('') + '</div>';
  else $('view').innerHTML = warn + `<p class="tell">One patient, several rhythms in a row. The rhythm changes on you, and the pulse comes back or it does not.${HUB ? ' Saved ones are in the Medical Training library, where you assign them.' : ''}</p><button class="btn r" id="new" style="width:auto;margin-bottom:12px">Make a mega code</button><ul class="mega">${[...mine, ...SAMPLES].map(m => { const own = mine.includes(m), no = stuck(m).length; return `<li><div><b>${esc(m.name)}</b><br>${m.lv === 'E' ? 'EMT' : 'Paramedic'}. ${esc(m.pt.who)}. ${own ? `${m.by ? `By ${esc(m.by)}. ` : ''}${m.n ? `Assigned to ${m.n}` : 'Not assigned'}` : 'Sample'}${no ? '. Off until the book is checked' : ''}</div><div class="do"><button class="btn r" data-run="${m.id}" ${no ? 'disabled' : ''}>Play</button><button class="btn l" data-edit="${m.id}">${own ? 'Edit' : 'Copy and edit'}</button>${own ? `<button class="btn l" data-copy="${m.id}">Copy</button><button class="btn l" data-del="${m.id}">Remove</button>` : ''}</div><div class="path">${pathOf(m)}</div></li>`; }).join('')}</ul>`;
}
const find = id => [...mine, ...SAMPLES].find(m => String(m.id) === id);
$('home').onclick = e => { const b = e.target.closest('button'); if (!b) return; const d = b.dataset; if (b.id === 'out') return post({ oc: 'close' }); if (d.own) return go(d.own); if (d.tab) { tab = d.tab; home(); } else if (d.mode) { mode = d.mode; home(); } else if (d.lv) { lv = d.lv; home(); } else if (d.r) mode === 'intro' ? lesson(d.r) : single(d.r); else if (d.run) mega(find(d.run)); else if (d.edit) { const m = find(d.edit); builder(mine.includes(m) ? m : { ...m, id: 0, name: `${m.name} (copy)` }); } else if (d.copy) { const m = find(d.copy); builder({ ...m, id: 0, name: `${m.name} (copy)` }); } else if (d.del) drop(find(d.del)); else if (b.id === 'new') builder(); };
function drop(m) { pop(`<h2>Remove ${esc(m.name)}?</h2><p>${m.n ? `It comes off the Training Log of ${m.n} guard${m.n === 1 ? '' : 's'}. ` : ''}You can restore it in the Medical Training library, under Removed.</p><button class="btn r" data-y="1">Remove</button><button class="btn l" data-y="">Keep it</button>`); $('pop').onclick = e => { const b = e.target.closest('[data-y]'); if (!b) return; $('pop').hidden = true; $('pop').onclick = null; if (b.dataset.y) post({ acls: 1, do: 'remove', id: m.id }); }; }
// a guard's own run: this rhythm or mega code alone, at the level it was assigned
function own() {
  const no = RUN.mega ? stuck(RUN.mega) : D.bad[RUN.r] ?? []; if (no.length) return notice('This training is not ready', 'It reads its steps and doses from the protocol book, and a page it needs is not in use in the hub right now. Tell a supervisor. Nothing was scored.');
  const m = RUN.mega, x = m ? null : RHY[RUN.r]; $('play').hidden = $('page').hidden = $('pop').hidden = true; $('home').hidden = false; $('out').hidden = false; $('tab').hidden = true;
  $('view').innerHTML = `<h2 class="grp" style="font-size:28px">${esc(m ? RUN.name : x.n)}</h2><p class="tell">${m ? `${esc(m.pt.who)}. ${esc(m.pt.story)} Several rhythms in a row, and you are not told which.` : x.sub} You play it as ${lv === 'E' ? 'an EMT' : 'a paramedic'}.</p><div class="own">${LEVELS.filter(l => !m || l.id !== 'intro').map(l => `<button data-own="${l.id}"><small>Level ${LEVELS.indexOf(l) + 1}</small><b>${l.n}</b><span>${l.tell}</span>${l.id === 'test' ? '<em>Your score is saved</em>' : '<em>Practice, nothing is saved</em>'}</button>`).join('')}</div>`;
}
const go = l => { mode = l; if (RUN.mega) start({ ...RUN.mega, name: RUN.name }, l); else l === 'intro' ? lesson(RUN.r) : single(RUN.r); };
const stageOf = r => { const x = RHY[r]; return { r, after: lv === 'E' && x.kind === 'shock' ? 3 : x.def, cause: lv === 'E' && x.cause === 'vol' ? 'oxy' : x.cause, bad: x.bad || 0, prob: x.prob }; };
const single = (r, how = mode) => start({ name: RHY[r].n, lv, pt: RHY[r].pt, st: [stageOf(r)], one: r }, how);
const mega = m => start(m, mode === 'intro' ? 'hint' : mode);

/* level 1: how to spot it, and the whole page of steps */
function allSteps(r) { const x = RHY[r], o = { r, after: 0, cause: x.cause, bad: x.bad || 0, prob: x.prob }, s = { lv, pt: x.pt, vf: 0, lastAct: 'check', last: r === 'rosc' ? 'elec' : '', iv: r === 'rosc' }; if (lv === 'E' && (x.kind === 'shock' || x.kind === 'still')) o.after = 3; if (x.kind === 'still' && lv === 'P') o.after = 1; if (lv === 'E' && x.cause === 'vol') o.cause = 'oxy'; return Engine.build(o, s).map(g => g.filter(q => q.k !== 'ask' && !(s.iv && q.k === 'iv'))).filter(g => g.length); }
function lesson(r) {
  const x = RHY[r], li = s => `<li><span>${esc(s.t)}</span>${lvl(s.lv)}${src(s.pg)}</li>`, ul = l => `<ul class="ls" style="margin-top:9px">${l.map(([t, p]) => `<li><span>${esc(t)}</span>${src(p)}</li>`).join('')}</ul>`, rows = []; let box = null;
  for (const g of allSteps(r)) { if (/^defib|^aed/.test(g[0].k)) rows.push(box = []); (box || (rows.push([]), rows.at(-1))).push(...g); }
  $('home').hidden = true; $('page').hidden = false; $('page').scrollTop = 0;
  $('page').innerHTML = `<div class="in"><button class="out" data-go="home">${RUN ? 'Back' : 'All rhythms'}</button><h1>${x.n}</h1><p class="lead">${x.sub}</p><div style="border-radius:16px;overflow:hidden;margin-bottom:12px">${Waves.strip(x.wave, 780, 120, 9)}</div><div class="sheet"><div class="cols"><div><h2>How to know it</h2>${ul([...Engine.LOOK[r] ? [[Engine.LOOK[r], 0]] : [], ...said(x.spot)])}</div><div><h2>Watch out</h2>${ul(said(x.watch))}</div></div>
  <h3>The steps, in order, for ${lv === 'E' ? 'an EMT' : 'a paramedic'}</h3><ol class="steps ls">${rows.map(b => b.length > 1 ? `<li class="round" style="display:grid"><ul class="steps">${b.map(li).join('')}</ul></li>` : li(b[0])).join('')}</ol><p class="samp">Lines with a page number are the words of the protocol book in use. Added means it was written for this training as general ACLS teaching and is not in the book. The tracings are drawn, not recorded.</p><div class="btns"><button class="btn l" data-go="hint">Try it with hints</button><button class="btn r" data-go="demo">Watch the demo</button></div></div></div>`;
  $('page').onclick = e => { const d = e.target.closest('[data-go]')?.dataset.go; if (d === 'home') home(); else if (d === 'demo') single(r, 'demo'); else if (d) { mode = 'hint'; single(r); } };
}

/* a run */
function start(m, how) {
  AC ??= window.AudioContext ? new AudioContext() : null; AC?.resume(); const pt = m.pt, one = m.one === 'rosc';
  S = { lv: m.lv, pt, vf: 0, t: 0, epi: null, nEpi: 0, shocks: 0, first: null, has: {}, marks: [], log: [], bands: [], cpr: null, show: '', dead: false, pads: 0, last: one ? 'elec' : '', anti: '', iv: one, j: JO.includes(100) ? 100 : JO[0], sync: false, charged: false, tube: false, vfOn: 0 };
  G = { m, how, i: -1, over: false, gi: 0 }; $('home').hidden = $('page').hidden = true; $('play').hidden = false; $('cap').textContent = m.name + (how === 'demo' ? ', demo' : ''); TAB = 'check'; say(pt.story || 'Check the pulse.', ''); nextStage();
}
const left = () => G.groups[G.gi]?.filter(s => !s.done) || [];
function nextStage() {
  const st = G.m.st[++G.i]; if (!st) return finish(); G.st = st; const x = RHY[st.r]; S.has = {}; S.show = st.r; S.dead = x.kind === 'shock' || x.kind === 'still' || st.r === 'term'; if (!S.dead) S.cpr = null; if (S.dead && st.r !== 'term') S.drip = false; S.charged = false;
  if (S.bands.length) S.bands.at(-1).to = S.t; if (st.r === 'term') S.t = Math.max(S.t, 1200); S.bands.push({ r: st.r, from: S.t }); G.groups = Engine.build(st, S); G.gi = 0; enter();
}
// get the next group ready: drop what is already done, skip empty groups, open a question
function enter() {
  for (;;) { const g = G.groups[G.gi]; if (!g) return endStage(); G.groups[G.gi] = g.filter(s => !(s.k === 'iv' && S.iv) && !(s.k === 'tube' && S.tube) && !(s.k === 'igel' && S.igel) && !(s.k === 'epi' && S.epi != null && S.t - S.epi < D.every[0] * 60 - 10)); if (left().length) break; if (g.some(s => s.turn)) S.show = g.find(s => s.turn).turn; G.gi++; }
  paint(); const s = left()[0]; if (s.k === 'ask' || s.k === 'many') question(s);
}
function endStage() { const r = G.st.r, k = RHY[r].kind; if (k === 'shock') S.last = 'elec', S.vf = S.vfOn; else if (k === 'live') S.last = S.lastWay || ''; else if (k === 'still') S.last = ''; nextStage(); }
const SEC = { check: 8, iv: 25, tube: 30, ecg: 60, pads: 15, minf: 600, card: 120, ainf: 30, vals: 60, pace: 60, bolus: 60, epd: 90, mc: 30 };
const inMeds = k => MEDS.some(m => m[2].some(o => o[0] === k));
function finishStep(s, how) {
  s.done = 1; S.has[s.k] = 1; S.lastAct = s.k; const k = s.k;
  if (/^(defib|sync|aed)/.test(k)) { S.shocks++; S.first ??= S.t; S.lastWay = 'elec'; if (!k.startsWith('sync')) S.vfOn = S.vf = Math.min(S.vf + 1, 99); S.cpr = null; }
  else if (k !== 'check' && k !== 'ask' && inMeds(k) || k === 'vals' || k === 'pace') S.lastWay = 'drug';
  if (k === 'check') { if (S.cpr != null) S.t = Math.max(S.t, S.cpr + 120); S.cpr = null; } if (k === 'cpr') { S.cpr = S.t; S.cprEver = 1; }
  if (k === 'epi') { S.epi = S.t; S.nEpi++; } if (k === 'iv') S.iv = 1; if (k === 'tube') S.tube = 1; if (k === 'igel') S.igel = 1; if (k === 'pads') S.pads = 1; if (/^(mpush|minf)$/.test(k)) S.mag = 1;
  const a = { am1: 'adrip', am2: 'adrip', ainf: 'adrip', lido: 'ldrip', mpush: 'mdrip', minf: 'mdrip' }[k]; if (a) S.anti = a; if (/drip$/.test(k) || k === 'ainf' && G.st.r === 'rosc') S.drip = 1;
  S.log.push([S.t, T(how || s.t)]); S.t += SEC[k] ?? 10; if (s.turn) S.show = s.turn;
  const g = G.groups[G.gi]; let out = s.say || 'Done.';
  if ((k === 'lido' || k === 'bic') && D.A[k]?.kg) out = `${D.A[k].s} at ${S.pt.kg} kg is ${+(D.A[k].n * S.pt.kg).toFixed(1)} ${D.A[k].u}. ${out}`;
  if (k === 'lungs') out = FREE.lungs(); if (k === 'sugar') out = FREE.sugar();
  const moved = g.every(x => x.done); let was = G.i; if (moved) G.gi++; if (moved) enter(); if (!G || G.over) return;
  if (k === 'check') { const dead = S.dead; out = dead ? `No pulse. ${S.lv === 'E' && S.pads ? RHY[G.st.r].kind === 'shock' ? 'AED: shock advised.' : 'AED: no shock advised.' : 'Look at the monitor.'}` : `He has a pulse. BP ${Engine.vitals(S, G.st).BP}.`; }
  else if (was !== G.i) out += S.dead ? ' He stops responding.' : ' The rhythm on the monitor changes.';
  say(out, 'good'); beep(880); paint();
}
const FREE = { lungs: () => G.st.cause === 'ptx' && !S.has.dec ? 'Nothing on the left. Clear on the right.' : G.st.cause === 'oxy' && !S.has.vent ? 'Wet and shallow on both sides.' : 'Clear and equal on both sides.', sugar: () => G.st.cause === 'glu' && !S.has.dex ? 'Blood sugar is 31.' : 'Blood sugar is 112.', hx: () => G.st.r === 'rosc' || !G.st.cause ? S.pt.story || 'Nothing more to add.' : G.m.one ? S.pt.story : CLUE[G.st.cause] };
const DOES = k => k.startsWith('defib') ? `Defibrillate at ${k.slice(6)} J` : k.startsWith('sync') ? `Sync cardiovert at ${k.slice(5)} J` : k === 'aed' ? 'AED shock' : (MEDS.flatMap(m => m[2].map(o => [o[0], `${m[0]} ${o[1]}`])).concat(VENTS, PACES.map(([k, t]) => [k, `Pacer: ${t.toLowerCase().replace(/\bma\b/, 'mA')}`]), Object.values(TRAY).flatMap(t => t[1])).find(o => o[0] === k) || [])[1] || k;

// the player does something
function act(k) {
  if (!G || G.over || !$('pop').hidden) return; const g = left(), as = MEDS.flatMap(m => m[2].map(o => [o[0], m[0] + o[1]])), lb = as.find(o => o[0] === k)?.[1]; let s = g.find(x => x.k === k) ?? (lb && g.find(x => as.some(o => o[0] === x.k && o[1] === lb))); /* two steps with the very same dose are the same choice */ if (s) k = s.k;
  if (s?.need && !S.has[s.need[0]]) return wrong(k, s.need[1], 3);
  if (!s && g.length && g.every(x => x.opt)) { const nx = G.groups[G.gi + 1]?.find(x => x.k === k); if (nx) { g.forEach(x => x.done = 1); G.gi++; enter(); return act(k); } }
  if (s) return finishStep(s);
  if (FREE[k]) { S.t += 5; S.log.push([S.t, k === 'hx' ? 'Asked what happened' : DOES(k)]); say(FREE[k](), ''); return paint(); }
  const [why, pts, crit] = reason(k); wrong(k, why, pts, crit);
}
function wrong(k, why, pts = 5, crit = 0) { S.t += 5; S.marks.push({ t: S.t, k: DOES(k), why, pts, crit }); S.log.push([S.t, DOES(k) + ' (not right)']); beep(190, .2, .12); say(G.how === 'test' ? 'That is not right. It goes on your results.' : why, 'bad'); paint(); }
function reason(k) {
  const r = G.st.r, x = RHY[r], now = left(), g = now.every(s => s.opt) ? [...now, ...G.groups[G.gi + 1] ?? []] : now, want = g.find(s => /^(defib|sync)/.test(s.k)), med = MEDS.find(m => m[2].some(o => o[0] === k)), first = g.find(s => !s.opt) || g[0], nx = first ? `Next is: ${first.t.replace(/\.$/, '')}.` : '', pg = (...p) => `(p. ${p.map(D.pg).join(', ')})`, A = D.A;
  if (/^(defib|aed)/.test(k)) { if (!S.dead) return ['He has a pulse. A shock without SYNC can stop his heart. Never defibrillate a patient with a pulse.', 25, 1]; if (x.kind === 'still') return [`${x.n} is not a shockable rhythm. CPR, epi and the cause ${pg('pea')}.`, 25, 1]; if (want) return [`This shock is ${want.k.split(':')[1]} joules (p. ${want.pg}).`, 5]; return [S.cpr != null ? 'Finish the 2 minutes of CPR and check the rhythm before the next shock.' : nx, 5]; }
  if (k.startsWith('sync')) { if (S.dead) return ['No pulse. The monitor can not sync to this. Turn SYNC off and defibrillate.', 15]; if (want) return [`This one is ${want.k.split(':')[1]} joules (p. ${want.pg}).`, 5]; return [r === 'rosc' && S.show !== 'vt' ? 'He does not need cardioversion now.' : `Not yet, or not for this patient. ${nx}`, 8]; }
  if (k === 'cpr') return S.dead ? [S.cpr != null ? 'CPR is already going.' : nx, S.cpr != null ? 0 : 5] : ['He has a pulse. No compressions.', 15, 0];
  if (k === 'epi' && !S.dead) return [`${A.epi.s} of epi is for a patient with no pulse. With a pulse it is ${A.epd.s} at a time.`, 25, 1];
  if (k === 'epi' && S.epi != null && S.t - S.epi < D.every[0] * 60 - 10) return [`The last epi was ${clock(S.t - S.epi)} ago. Repeat it every ${D.every.join(' to ')} minutes ${pg('pea')}.`, 5];
  if (med && k[0] === 'x') return [`${med[0]} is not given that way here. Look at the dose again.`, 10];
  if (k === 'epd' && S.dead) return [`${A.epd.s} is for low pressure with a pulse. In arrest it is ${A.epi.s}.`, 10];
  if (k === 'atr' && S.dead) return ['Atropine is not on the arrest pages.', 8]; if (/^(am1|am2|lido)$/.test(k) && x.kind === 'still') return [`${med[0]} is for V-Fib and V-Tach, not ${x.n}.`, 8];
  if (med && !S.iv && k !== 'narcan') return ['There is no line yet. IV or IO access first.', 5];
  if (/^ad\d/.test(k) && r === 'afib') return [`Irregular rhythm: that side of the page has no adenosine and goes to Cardizem ${pg('narrow')}.`, 10]; if (/^ad\d/.test(k) && r === 'vt') return [`The Wide Complex page uses amiodarone and lidocaine ${pg('wide')}.`, 8];
  if (k === 'mpush' && r === 'tors' && !S.dead) return [`With a pulse, magnesium goes in slowly ${pg('wide')}.`, 8]; if (k === 'minf' && r === 'tors' && S.dead) return [`No pulse: magnesium is a rapid push ${pg('vf')}.`, 5]; if (k === 'am1' && r === 'tors') return ['The page sends torsades to magnesium here. It does not say if amiodarone goes in too, so no points off.', 0];
  if (med) { const same = g.find(s => med[2].some(o => o[0] === s.k)); if (same) return [`Right medication, wrong dose for this point: ${same.t} (p. ${same.pg}).`, 8]; if (/^(ainf|adrip|am2)$/.test(k) && r === 'rosc') return [S.anti ? `He already had an antiarrhythmic, so the next one is its maintenance drip ${pg('post')}.` : `It was not a shock that brought this pulse back, so no amiodarone ${pg('post')}.`, 8]; return [`${med[0]} is not next here. ${nx}`, 6]; }
  if (/v302|v6s|v1012|xvent/.test(k)) return [k === 'xvent' ? `Too fast. Do not hyperventilate ${pg('post')}.` : S.dead ? `Not the next step. ${nx}` : `Wrong rate for a patient with a pulse ${pg('post')}.`, k === 'xvent' ? 10 : 4];
  if (/pace/.test(k)) return [g.some(s => s.k === 'pace') ? `Set ${D.rate} a minute and start at ${D.ma} mA ${pg('brady')}.` : S.dead ? 'Pacing is not on the arrest pages.' : `Pacing is not next here. ${nx}`, 6];
  if (k === 'check') return [S.cpr != null ? nx : `You just checked. ${nx}`, S.cpr != null ? 4 : 0];
  if (k === 'tube' && !S.dead) return ['He is breathing and has a pulse.', 8]; if (k === 'dec') return ['Nothing points to a tension pneumothorax.', 10]; if (k === 'als') return ['ALS is already here or already coming.', 0];
  return [`Not the next step. ${nx}`, 3];
}

/* questions */
const pop = h => { $('pop').hidden = false; $('pop').innerHTML = `<div class="card" role="dialog" aria-modal="true">${h}</div>`; $('pop').querySelector('button')?.focus({ preventScroll: true }); };
function question(s) {
  const strip = /rhythm|regular/.test(s.q || '') ? Waves.strip(RHY[G.st.r].wave, 500, 96, 5) : '', demo = G.how === 'demo';
  if (s.k === 'many') { pop(`<h2>${s.t}</h2><div class="opts">${s.opts.map(([t, ok], i) => `<button data-o="${i}" ${ok ? 'data-ok' : ''} aria-pressed="${demo && !!ok}">${esc(t)}</button>`).join('')}</div><button class="btn r" id="ok">That is my list</button>`); $('pop').onclick = e => { const b = e.target.closest('button'); if (!b) return; if (b.dataset.o) return b.setAttribute('aria-pressed', b.getAttribute('aria-pressed') !== 'true'); const good = s.opts.every(([, ok], i) => !!ok === ($('pop').querySelector(`[data-o="${i}"]`).getAttribute('aria-pressed') === 'true')); answer(s, good, 'The full list'); }; return; }
  const V = Engine.vitals(S, G.st), facts = /unstable\?/.test(s.q) ? `<p>BP ${V.BP}, rate ${V.HR}. ${esc(FACT(G.st))}</p>` : ''; s.mix ??= s.opts.map(o => [Math.random(), o]).sort((a, b) => a[0] - b[0]).map(o => o[1]);
  pop(`${strip}<h2>${s.q.replace(/\bhe\b/g, HE()).replace(/\bHe\b/g, HE(1))}</h2>${facts}<div class="opts">${s.mix.map(([t, ok], i) => `<button data-o="${i}" ${ok ? 'data-ok' : ''} class="${demo && ok ? 'ans' : ''}">${esc(T(t))}</button>`).join('')}</div>`);
  $('pop').onclick = e => { const b = e.target.closest('[data-o]'); if (b) answer(s, !!s.mix[b.dataset.o][1], s.mix.find(o => o[1])[0]); };
}
const she = () => /^(woman|girl|female)/i.test(S.pt.who), HE = c => she() ? c ? 'She' : 'she' : c ? 'He' : 'he', T = t => she() ? t.replace(/\bHe\b/g, 'She').replace(/\bhe\b/g, 'she').replace(/\b(H|h)im\b/g, (_, h) => h === 'H' ? 'Her' : 'her').replace(/\b(H|h)is\b/g, (_, h) => h === 'H' ? 'Her' : 'her') : t;
const FACT = st => st.r === 'brady' || st.r === 'rosc' ? st.bad === 0 ? 'Alert, warm and dry. No chest pain, breathing easily.' : 'Confused, cool, pale and sweaty.' : st.r === 'vt' ? st.bad ? 'Chest pain, gray and sweating.' : 'Alert, no chest pain, lungs are clear.' : st.bad ? 'Chest pain, and wet lungs from CHF.' : 'No chest pain, alert, lungs are clear.';
function answer(s, good, right) {
  $('pop').onclick = null; const el = document.activeElement; el?.blur(); if (!good) { S.marks.push({ t: S.t, k: s.t, why: `${right}. ${s.why}`, pts: 8, crit: 0 }); beep(190, .2, .12); } else beep(880);
  const on = () => { $('pop').hidden = true; finishStep({ ...s, say: s.why, done: 0, orig: s }, `${s.t} ${right}`); };
  s.done = 1; if (G.how === 'test' || G.how === 'demo' && good) return on(); pop(`<h2>${good ? 'Right' : 'Not this one'}</h2><p>${good ? '' : `<b>${esc(right)}.</b> `}${esc(T(s.why))} ${src(s.pg)}</p><button class="btn r">Go on</button>`); $('pop').onclick = e => { if (e.target.closest('button')) { $('pop').onclick = null; on(); } };
}

/* drawing the run */
let TAB = 'check'; const say = (t, k) => { $('msg').textContent = T(t); $('msg').className = k; };
const TRAY = { check: ['Check', [['check', 'Pulse and rhythm'], ['hx', 'What happened?'], ['lungs', 'Lung sounds'], ['sugar', 'Blood sugar'], ['ecg', '12 or 15 lead'], ['prim', 'Repeat primary assessment']]], cpr: ['CPR and airway', [['cpr', 'CPR, then recheck'], ['pick:VENTS', 'Breaths...'], ['nrb', 'Oxygen by NRB'], ['o2', 'Apply oxygen'], ['vent', 'Check ventilation'], ['igel', 'i-gel'], ['tube', 'Intubate'], ['dec', 'Decompress the chest']]], med: ['Medications', []], more: ['Other', [['iv', 'IV or IO'], ['pads', 'AED pads'], ['pick:PACES', 'Pace...'], ['vals', 'Modified Valsalva'], ['warm', 'Warm the patient'], ['als', 'Request ALS'], ['mc', 'Medical Control']]] };
const HIDE = { E: ['tube', 'dec', 'iv', 'pick:PACES', 'vals'], P: ['pads'] };
function paint() {
  if (!G || G.over) return; const st = G.st, V = Engine.vitals(S, st), E = S.lv === 'E', x = RHY[st.r], unk = !S.log.length;
  $('bar').innerHTML = `<span><b>${clock(S.t)}</b> on scene</span><span>${E ? 'AED mode' : 'Lead II'}</span><span>Shocks <b>${S.shocks}</b></span>${E ? '' : `<span>Epi <b>${S.nEpi}</b>${S.epi != null ? `, last ${clock(S.t - S.epi)} ago` : ''}</span>`}`;
  const col = { HR: '#5dff9b', BP: '#fff', SpO2: '#6fd3ff', CO2: '#ffe066' }; $('nums').innerHTML = [['HR', V.HR], ['BP', V.BP], ['SpO2', V.SpO2], ['CO2', V.CO2]].map(([k, v]) => `<div style="color:${col[k]}">${k === 'CO2' ? 'EtCO2' : k}<b>${unk && k !== 'HR' ? '--' : v}</b></div>`).join('');
  const adv = E && S.pads && S.lastAct === 'check' && x.kind === 'shock';
  $('keys').innerHTML = E ? `<button class="aed" data-k="check" ${S.pads ? '' : 'disabled'}>Analyze</button><button class="aed ${adv ? 'shk' : ''}" data-k="aed" ${S.pads ? '' : 'disabled'}>Shock</button>` : `<div class="j"><button data-j="-1" aria-label="Less energy">−</button><span>${S.j} J</span><button data-j="1" aria-label="More energy">+</button></div><button data-sync class="${S.sync ? 'on' : ''}" aria-pressed="${S.sync}">Sync ${S.sync ? 'on' : 'off'}</button><button data-chg class="${S.charged ? '' : 'chg'}">${S.charged ? 'Charged' : 'Charge'}</button><button data-shk class="${S.charged ? 'shk' : ''}" ${S.charged ? '' : 'disabled'}>Clear, shock</button>`;
  $('tray').innerHTML = `<div class="tabs" role="group" aria-label="Actions">${Object.entries(TRAY).map(([k, [n]]) => `<button data-t="${k}" aria-pressed="${TAB === k}">${n === 'CPR and airway' && innerWidth < 760 ? 'Airway' : n === 'Medications' && innerWidth < 760 ? 'Meds' : n}</button>`).join('')}</div><div id="acts">${TAB === 'med' ? MEDS.filter(m => !E || m[0] === 'Narcan').map((m, i) => `<button data-m="${m[0]}"><i style="background:${m[1]}"></i>${m[0]}</button>`).join('') : TRAY[TAB][1].filter(([k]) => !HIDE[S.lv].includes(k)).map(([k, n]) => `<button data-k="${k}">${n}</button>`).join('')}</div>`;
  side(); body();
}
const showWhere = k => { const t = Object.entries(TRAY).find(([, [, l]]) => l.some(([a]) => a === k)); return t ? [t[0], `[data-k="${k}"]`] : VENTS.some(v => v[0] === k) ? ['cpr', '[data-k="pick:VENTS"]'] : PACES.some(v => v[0] === k) ? ['more', '[data-k="pick:PACES"]'] : MEDS.some(m => m[2].some(o => o[0] === k)) ? ['med', `[data-m="${MEDS.find(m => m[2].some(o => o[0] === k))[0]}"]`] : null; };
function side() {
  const g = left(), hint = G.how !== 'test', demo = G.how === 'demo';
  $('side').innerHTML = `${G.m.st.length > 1 ? `<ol class="way">${G.how === 'test' ? G.m.st.slice(0, G.i + 1).map((_, i) => `<li class="${i === G.i ? 'on' : 'ok'}">Part ${i + 1}</li>`).join('') : G.m.st.map((s, i) => `<li class="${i < G.i ? 'ok' : i === G.i ? 'on' : ''}">${i <= G.i ? RHY[s.r].n : '?'}</li>`).join('')}</ol>` : ''}${hint && g.length && !/ask|many/.test(g[0].k) ? `<div class="next"><h3>${g.length > 1 ? 'Next, in any order' : 'Next'}</h3><ul style="display:grid;gap:6px">${g.map(s => `<li>${lvl(s.lv)}<span class="what">${esc(T(s.t))}${s.opt ? ' (you can skip it)' : ''}</span>${src(s.pg)}</li>`).join('')}</ul><button id="${demo ? 'go' : 'where'}">${demo ? 'Do it' : 'Show me where'}</button></div>` : ''}<div><h2>${esc(S.pt.who)}, ${S.pt.kg} kg</h2><p>${esc(S.pt.story || '')}</p></div>${S.log.length ? `<h3>So far</h3><ol class="log">${S.log.slice(-7).reverse().map(([t, w]) => `<li><time>${clock(t)}</time>${esc(w)}</li>`).join('')}</ol>` : ''}`;
}
let zap = 0; function body() {
  const pads = S.lv === 'P' || S.pads, cpr = S.cpr != null, tone = S.dead;
  $('body').innerHTML = `<g class="${zap ? 'zap' : ''}"><image href="skills/chest.webp" x="-52" y="8" width="624" height="457"/>${pads ? `<g stroke="#0f2c3d" stroke-width="3"><path fill="none" stroke="#33434d" stroke-width="7" d="M190 165Q150 90 110 60M372 330q40 30 60 20"/><rect x="134" y="128" width="96" height="112" rx="20" fill="#fff" transform="rotate(-14 190 184)"/><rect x="306" y="272" width="84" height="104" rx="20" fill="#fff" transform="rotate(12 348 324)"/><path fill="#d8322a" stroke="none" d="M194 160l-20 28h14l-6 24 22-30h-14z M354 298l-20 28h14l-6 24 22-30h-14z"/></g>` : ''}</g>${cpr ? '<g class="hands"><image href="skills/hand-glove.webp" x="176" y="170" width="150" height="219" transform="rotate(62 258 262)"/><image href="skills/hand-glove.webp" x="196" y="158" width="150" height="219" transform="rotate(48 262 250)"/></g>' : ''}<g font-weight="800" font-size="23"><rect x="${260 - (cpr ? 94 : 69)}" y="372" width="${cpr ? 188 : 138}" height="40" rx="11" fill="${tone ? '#d8322a' : '#13795f'}"/><text x="260" y="400" text-anchor="middle" fill="#fff">${!S.log.length ? 'Pulse?' : cpr ? 'CPR, no pulse' : tone ? 'No pulse' : 'Has a pulse'}</text></g>`; zap = 0;
}
// the moving trace
const cv = $('ecg'), cx = cv.getContext('2d'), still = matchMedia('(prefers-reduced-motion: reduce)').matches; let lastR = 0;
function draw(now) {
  requestAnimationFrame(draw); if (!G || G.over || $('play').hidden) return; const w = cv.clientWidth, h = cv.clientHeight, d = devicePixelRatio || 1; if (!w || !h) return; if (cv.width !== Math.round(w * d) || cv.height !== Math.round(h * d)) { cv.width = Math.round(w * d); cv.height = Math.round(h * d); }
  const wave = S.cpr != null ? 'cpr' : RHY[S.show]?.wave || S.show, secs = w < 420 ? 4 : 6, t = still ? secs : now / 1000, head = (t % secs) / secs, base = t - (t % secs); cx.setTransform(d, 0, 0, d, 0, 0); cx.clearRect(0, 0, w, h);
  cx.strokeStyle = '#10262f'; cx.lineWidth = 1; cx.beginPath(); const u = w / secs / 5; for (let x = u; x < w; x += u) { cx.moveTo(x, 0); cx.lineTo(x, h); } for (let y = u; y < h; y += u) { cx.moveTo(0, y); cx.lineTo(w, y); } cx.stroke();
  const line = (f, mid, amp, c) => { cx.strokeStyle = c; cx.lineWidth = 2.2; cx.lineJoin = 'round'; cx.beginPath(); let on = 0; for (let x = 0; x <= w; x += .75) { const p = x / w; if (!still && p > head && p < head + .045) { on = 0; continue; } const at = (p <= head ? base : base - secs) + p * secs, y = mid - f(at) * amp; on ? cx.lineTo(x, y) : cx.moveTo(x, y); on = 1; } cx.stroke(); };
  line(Waves.Y[wave], h * .4, h * .27, '#5dff9b'); const live = !S.dead, hr = +Engine.vitals(S, G.st).HR || 0, rr = +Engine.vitals(S, G.st).RR || 10;
  line(live ? s => { const p = (s * hr / 60) % 1; return Math.exp(-(((p - .25) / .13) ** 2)) + .4 * Math.exp(-(((p - .55) / .12) ** 2)); } : S.cpr != null ? s => .25 * Math.sin(s * 11.5) : () => 0, h * .79, h * .1, '#6fd3ff');
  line(s => { const p = (s * rr / 60) % 1; return S.dead && S.cpr == null ? 0 : (p > .3 && p < .75 ? 1 : 0) * (S.dead ? .5 : 1); }, h * .96, h * .1, '#ffe066');
  if (sound && live && hr && now - lastR > 60000 / hr) { lastR = now; beep(620, .05, .05); }
}
requestAnimationFrame(draw);
const pick = (title, list) => { pop(`<h2>${title}</h2><div class="opts">${list.map(([k, t]) => `<button data-d="${k}">${t}</button>`).join('')}</div><button class="btn l" data-d="">Never mind</button>`); $('pop').onclick = e => { const b = e.target.closest('[data-d]'); if (!b) return; $('pop').hidden = true; $('pop').onclick = null; if (b.dataset.d) act(b.dataset.d); }; };
$('play').onclick = e => {
  const b = e.target.closest('button'); if (!b || !G) return; const d = b.dataset;
  if (b.id === 'quit') return G.m.back ? builder(G.m.back, 1) : home(); if (b.id === 'mute') { sound = !sound; b.textContent = sound ? 'Sound on' : 'Sound off'; return; } if (b.id === 'go') return auto();
  if (b.id === 'where') { const s = left()[0], w = showWhere(s.k); if (w) { TAB = w[0]; paint(); ping(w[1]); } else ping('#keys'); return; }
  if (d.t) { TAB = d.t; return paint(); } if (d.j) { S.j = JO[Math.min(JO.length - 1, Math.max(0, JO.indexOf(S.j) + +d.j))]; S.charged = false; return paint(); } if ('sync' in d) { S.sync = !S.sync; S.charged = false; return paint(); } if ('chg' in d) { S.charged = true; beep(1200, .3); say('Charged. Everyone clear.', ''); return paint(); }
  if ('shk' in d) { S.charged = false; zap = 1; return act((S.sync ? 'sync:' : 'defib:') + S.j); } if (d.k === 'aed') zap = 1; if (d.k === 'pick:VENTS') return pick('How do you breathe for this patient?', VENTS.map(([k, t]) => [k, t.replace(/\. Do not.*$/i, '')])); if (d.k === 'pick:PACES') return pick('Set the pacer', PACES); if (d.k) return act(d.k);
  if (d.m) { const m = MEDS.find(q => q[0] === d.m); pick(m[0] + ': which one?', m[2]); }
};
const ping = q => { const el = document.querySelector(q); el?.animate([{ boxShadow: '0 0 0 5px #d8322a' }, { boxShadow: '0 0 0 1px #d8322a' }], { duration: 450, iterations: 4 }); el?.scrollIntoView({ block: 'nearest' }); };
// the demo does the next step by itself
function auto() { if (!$('pop').hidden) return; const s = left().find(x => !x.need || S.has[x.need[0]]); if (!s) return; const [a, j] = s.k.split(':'); if (j) { S.j = +j; S.sync = a === 'sync'; zap = 1; } if (a === 'aed') zap = 1; const w = showWhere(s.k); if (w) TAB = w[0]; act(s.k); }

/* results */
function finish() {
  G.over = true; if (S.bands.length) S.bands.at(-1).to = S.t; const bad = S.marks.filter(m => m.pts), crit = bad.some(m => m.crit); let s = Math.max(0, 100 - bad.reduce((a, m) => a + m.pts, 0)); if (crit) s = Math.min(s, 69); const pass = s >= 80, demo = G.how === 'demo', m = G.m; G.result = { s, bad };
  $('play').hidden = true; $('page').hidden = false; $('page').scrollTop = 0; const tot = Math.max(1, S.t);
  $('page').innerHTML = `<div class="in" style="max-width:760px"><div class="sheet"><h2>${esc(m.name)}: ${demo ? 'end of the demo' : crit ? 'critical failure' : pass ? 'passed' : 'not yet'}</h2>${demo ? '' : `<div class="score ${pass ? '' : 'no'}"><b>${s}</b><span>out of 100. ${bad.length ? `${bad.length} ${bad.length > 1 ? 'things' : 'thing'} to fix.` : 'Every step in order.'}</span></div>`}<div class="facts" style="margin-top:12px"><div><b>${clock(S.t)}</b>on scene</div><div><b>${S.first == null ? 'None' : clock(S.first)}</b>first shock</div><div><b>${S.shocks}</b>shocks</div><div><b>${S.nEpi}</b>epi in arrest</div></div>${S.bands.length > 1 ? `<h3>What he went through</h3><div class="band">${S.bands.map(b => `<div style="flex:${Math.max(.12, (b.to - b.from) / tot)};${b.r === 'rosc' ? 'background:#13795f' : ''}">${RHY[b.r].n}<small>${clock(b.from)}</small></div>`).join('')}</div>` : ''}${bad.length ? `<h3>To fix</h3><ul class="ls">${bad.map(b => `<li class="no"><span><b>${clock(b.t)} ${esc(b.k)}</b>${b.crit ? ' (critical)' : ''}<br>${esc(T(b.why))}</span></li>`).join('')}</ul>` : ''}<h3>What you did</h3><ol class="log">${S.log.map(([t, w]) => `<li><time>${clock(t)}</time>${esc(w)}</li>`).join('')}</ol>${PLAY && G.how === 'test' ? '<p class="samp" role="status"><span id="save"></span> <button class="btn l" id="resave" style="margin-top:8px" hidden>Try saving again</button></p>' : ''}<div class="btns">${demo ? '<button class="btn r" data-go="hint">Now you run it</button>' : '<button class="btn r" data-go="again">Again</button>'}<button class="btn l" data-go="home">${RUN ? 'Back' : m.one ? 'Pick a rhythm' : 'Mega codes'}</button></div></div></div>`.replace('What he went', `What ${HE()} went`);
  $('page').onclick = e => { const d = e.target.closest('[data-go]')?.dataset.go; if (d === 'home') m.back ? builder(m.back, 1) : home(); else if (d === 'again') start(m, G.how); else if (d === 'hint') { mode = 'hint'; start(m, 'hint'); } };
  if (m.back) $('page').querySelector('[data-go=home]').textContent = 'Back to the maker';
  if (PLAY && G.how === 'test') { sent = { score: s, marks: [...bad.map(b => ({ s: `${clock(b.t)} ${T(b.k)}: ${T(b.why)}`.slice(0, 160), ok: false })), ...S.bands.map(b => ({ s: `${RHY[b.r].n}, ${clock(b.from)}`, ok: true }))].slice(0, 80), key: Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10) }; $('resave').onclick = save; save(); }
}

/* the mega code maker. The rules for a finished one are in acls-book.js, so the hub checks the same ones when it saves. */
function builder(m, same) { edit = same ? m : m ? structuredClone(m) : { id: 0, name: '', lv: 'P', pt: { who: '', kg: 80, wit: 1, story: '' }, st: [{ r: 'vf', after: 3 }, { r: 'rosc', prob: 'low' }] }; if (!same) dirty = !!m && !m.id; $('home').hidden = $('play').hidden = $('pop').hidden = true; $('page').hidden = false; build(); $('page').scrollTop = 0; }
const most = s => off(s.r) ? 9 : Engine.most(s), causes = E => Object.fromEntries(Object.entries(CAUSES).filter(([k]) => E.lv === 'P' || ['oxy', 'tox', 'cold'].includes(k)).map(([k, v]) => [k, v[0]]));
const opt = (list, v) => Object.entries(list).map(([k, t]) => `<option value="${k}" ${k === String(v) ? 'selected' : ''}>${t}</option>`).join('');
const issues = () => ACLS.gaps(ACLS.tidy(edit), edit.name);
const guess = m => { let n = 0; for (const s of m.st) { const k = RHY[s.r].kind; n += k === 'shock' || k === 'still' ? s.after * 2 : 4; } return n; };
function build() {
  const E = edit, y = $('page').scrollTop, bad = issues(), un = s => units(s.r);
  $('page').innerHTML = `<div class="in"><button class="out" data-b="out">All mega codes</button><h1>Make a mega code</h1><p class="lead">Put the rhythms in the order they happen, and say when each one changes.</p><div class="bld"><div class="sheet"><h2 style="margin-bottom:12px">What happens</h2><ol class="stg">${E.st.map((s, i) => { const x = RHY[s.r]; return `<li >${Waves.strip(x.wave, 170, 92, 3, 1)}<div class="set"><b>${x.n}</b>${x.kind === 'post' ? `<label>Then <select id="prob${i}" data-f="prob" data-i="${i}">${opt(PROBS, s.prob)}</select></label>` : x.kind === 'talk' ? '<span>Asks if they can stop, then calls Medical Control</span>' : `<label>Changes after <span class="num"><button data-n="-1" data-i="${i}" aria-label="Fewer">−</button><span>${s.after} ${un(s)[s.after === 1 ? 0 : 1]}</span><button data-n="1" data-i="${i}" aria-label="More">+</button></span></label>`}${x.kind === 'still' ? `<label>Cause <select id="cause${i}" data-f="cause" data-i="${i}">${opt(causes(E), s.cause)}</select></label>` : x.kind === 'live' && s.r !== 'tors' ? `<label>Patient is <select id="bad${i}" data-f="bad" data-i="${i}">${opt({ 1: 'unstable', 0: 'stable' }, s.bad ? 1 : 0)}</select></label>` : ''}</div><div class="mv"><button data-mv="-1" data-i="${i}" aria-label="Move up" ${i ? '' : 'disabled'}>↑</button><button data-mv="1" data-i="${i}" aria-label="Move down" ${i < E.st.length - 1 ? '' : 'disabled'}>↓</button><button data-rm="${i}" aria-label="Remove ${x.n}">✕</button></div></li>`; }).join('')}</ol><h3>Add the next part</h3><div class="add">${Object.entries(RHY).map(([k, x]) => `<button data-add="${k}">${x.n}</button>`).join('')}</div></div>
  <div class="sheet"><h2 style="margin-bottom:12px">The patient</h2><label class="fld">Name of this mega code<input id="f-name" data-p="name" value="${esc(E.name)}" placeholder="Volleyball collapse"></label><div class="pair"><label class="fld">Who<input id="f-who" data-p="who" value="${esc(E.pt.who)}" placeholder="Man, 58"></label><label class="fld">Weight, kg<input id="f-kg" data-p="kg" type="number" inputmode="numeric" min="30" max="200" value="${E.pt.kg}"></label></div><label class="fld">What the guard is told<textarea id="f-story" data-p="story" rows="3" placeholder="Dropped while serving. His partner started CPR.">${esc(E.pt.story)}</textarea></label><div class="fld">Did someone see it, and does it look cardiac?<div class="seg">${seg([['1', 'Yes'], ['0', 'No']], String(E.pt.wit ? 1 : 0), 'wit')}</div></div><p style="font-size:15px;margin:-4px 0 12px">${E.pt.wit ? `Uses cardiocerebral resuscitation${D.pg('ccr') ? `, p. ${D.pg('ccr')}` : ''}.` : `Uses the V-Fib page with CPR first${D.pg('vf') ? `, p. ${D.pg('vf')}` : ''}.`}</p><div class="fld">Who is it for?<div class="seg">${seg([['E', 'EMT'], ['P', 'Paramedic']], E.lv, 'who')}</div></div><p class="samp">About ${guess(E)} minutes on the code clock. Waiting is skipped, so it plays much faster.</p><div id="need">${needs(bad)}</div><div class="btns"><button class="btn l" data-b="try" ${E.st.length && !stuck(E).length ? '' : 'disabled'}>Try it</button><button class="btn r" data-b="save">Save</button></div></div></div></div>`; $('page').scrollTop = y;
}
const needs = bad => bad.length ? `<ul class="ls" style="margin-top:10px">${bad.map(b => `<li class="no"><span>${esc(b)}</span></li>`).join('')}</ul>` : '<p class="samp" style="background:#cfe8de">Ready to save. Then assign it from the Medical Training library.</p>';
$('page').addEventListener('input', e => { const p = e.target.dataset.p; if (!p || !edit) return; p === 'name' ? edit.name = e.target.value : p === 'kg' ? edit.pt.kg = Math.min(200, Math.max(30, +e.target.value || 80)) : edit.pt[p] = e.target.value; dirty = true; $('need').innerHTML = needs(issues()); });
$('page').addEventListener('change', e => { const d = e.target.dataset; if (!d.f || !edit) return; dirty = true; const s = edit.st[d.i]; s[d.f] = d.f === 'bad' ? +e.target.value : e.target.value; if (s.after) s.after = Math.min(s.after, most(s)); build(); });
$('page').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b || !edit || !$('page').querySelector('.bld')) return; const d = b.dataset, s = edit.st;
  const leave = () => { edit = null; dirty = false; tab = 'mega'; home(); };
  if (d.b === 'out') { if (!dirty) return leave(); pop('<h2>Leave without saving?</h2><p>What you changed on this mega code is lost.</p><button class="btn r" data-y="1">Leave</button><button class="btn l" data-y="">Keep working on it</button>'); $('pop').onclick = e => { const b = e.target.closest('[data-y]'); if (!b) return; $('pop').hidden = true; $('pop').onclick = null; if (b.dataset.y) leave(); }; return; }
  if (d.b === 'try') { const E = edit, was = dirty; start({ ...E, name: E.name || 'Mega code', pt: { ...E.pt, who: E.pt.who || 'Patient' }, back: E }, mode === 'intro' ? 'hint' : mode); dirty = was; return; }
  if (d.b === 'save') { const bad = issues(); if (bad.length) { $('need').innerHTML = needs(bad); $('need').scrollIntoView({ block: 'center' }); return; } b.disabled = true; b.textContent = 'Saving…'; setTimeout(() => { if (b.isConnected) { b.disabled = false; b.textContent = 'Save'; } }, 4000); return post({ acls: 1, do: 'save', id: edit.id || undefined, rev: edit.rev, name: edit.name.trim(), mega: ACLS.tidy(edit) }); }
  if (!d.b) dirty = true;
  if (d.add) { const x = RHY[d.add]; s.push({ r: d.add, ...(x.def ? { after: Math.min(x.def, 3) } : {}), ...(x.cause ? { cause: edit.lv === 'E' && x.cause === 'vol' ? 'oxy' : x.cause } : {}), ...(x.kind === 'live' ? { bad: 1 } : {}), ...(x.kind === 'post' ? { prob: 'none' } : {}) }); return build(); }
  if (d.n) { const x = s[d.i]; x.after = Math.min(most(x), Math.max(1, x.after + +d.n)); return build(); } if (d.mv) { const i = +d.i, j = i + +d.mv;[s[i], s[j]] = [s[j], s[i]]; return build(); } if (d.rm) { s.splice(+d.rm, 1); return build(); } if (d.wit) { edit.pt.wit = +d.wit; return build(); } if (d.who) { edit.lv = d.who; return build(); }
});
window.acls = { act, auto, start, single, builder, home, left, SAMPLES, load, set mode(v) { mode = v; }, set lv(v) { lv = v; }, get G() { return G; }, get S() { return S; }, get D() { return D; }, get mine() { return mine; } };
if (HUB) { wait(); post({ acls: 1, do: 'ready' }); } else notice('Open this from the hub', 'ACLS training reads the protocol book from the hub. Open Medical Training there, then Play On Call.');
}
