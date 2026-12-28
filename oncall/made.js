// Calls made in the scenario maker (maker.html). The hub hands one over in the frame's name as {sc: the call, skip: 1 to skip the drive, level: 'als' for a paramedic,
// sev: 'mild', 'moderate' or 'severe' for one version of the patient, else a different one each run};
// this turns that plain data into CALLS.made, which the game runs like any other call.
// The patient has one true state. Treatments and changes move it; the guard only sees what they last checked.
const MADE = new URLSearchParams(location.search).get('call') === 'made' ? (() => { try { return JSON.parse(self.name); } catch { return null; } })() : null;
const rollMade = () => {
  const d = JSON.parse(JSON.stringify(MADE.sc)), he = d.sex === 'Woman' ? 'she' : 'he', him = he === 'she' ? 'her' : 'him', He = he === 'she' ? 'She' : 'He';
  // Red and green rule (Joey, Dec 25): a step marked lv 'P' is for paramedics. A BLS (EMT) run leaves it out, with anything under it and any rule about it.
  const cut = (gone, left = []) => { const ids = new Set(), drop = l => l.forEach(b => { ids.add(b.id); left.push(b); if (b.k === 'ask') { drop(b.yes); drop(b.no); } }), keep = l => l.filter(b => gone(b) ? (drop([b]), false) : (b.k === 'ask' && (b.yes = keep(b.yes), b.no = keep(b.no)), true)); d.flow = keep(d.flow); d.fails = d.fails.filter(f => !gone(f) && !ids.has(f.a) && !ids.has(f.b)); return left; };
  if (MADE.level !== 'als') cut(b => b.lv === 'P');
  // Mild, moderate, severe (Joey, Dec 25: "require the right treatment"): one version per run. d.vary holds what differs for it. A treatment that is
  // only right for another version stays on the list, and giving it costs points or fails the call (off).
  const SEV = d.sevs?.length ? d.sevs.includes(MADE.sev) ? MADE.sev : d.sevs[Math.floor(Math.random() * d.sevs.length)] : '', V = d.vary?.[SEV];
  if (V) { for (const k of ['impression', 'arrive', 'resp']) if (V[k]) d[k] = V[k]; for (const k of ['vit', 'abc', 'sample']) for (const [n, v] of Object.entries(V[k] || {})) if (v) d[k][n] = v; if (V.als) d.als = V.als; d.facts = d.facts.map((f, i) => V.facts?.[i] || f); }
  const notNow = SEV ? cut(b => b.sev?.length && !b.sev.includes(SEV)).filter(b => b.k === 'treat') : [];
  const all = [], walkAll = l => l.forEach(b => { all.push(b); if (b.k === 'ask') { walkAll(b.yes); walkAll(b.no); } }); walkAll(d.flow);
  const now = { ...d.vit, ...d.abc, Resp: d.resp }, last = {}, ans = {}, fired = {}, late = {}; let tMove = 0, tTreat = 0, busyFlow = false;
  const noun = +d.age < 18 ? he === 'she' ? 'Girl' : 'Boy' : d.sex, kid = +d.age < 12, baby = +d.age < 1;
  const down = () => now.Resp === 'Unresponsive', none = v => /^none$/i.test(v || '');
  const reset = () => { for (const o of [last, ans, fired, late]) for (const k in o) delete o[k]; Object.assign(now, d.vit, d.abc, { Resp: d.resp }); tMove = tTreat = 0; busyFlow = false; c.who.lying = d.pose === 'Lying down'; };
  const move = set => { for (const [k, v] of Object.entries(set || {})) if (v) { now[k] = v; if (k === 'Breathing' && !set.brea) now.brea = none(v) ? 'Not breathing.' : '';
    if (k === 'Breathing' && !set.lungs && none(v)) now.lungs = 'No breath sounds.'; if (k === 'Pulse' && !set.circ) now.circ = none(v) ? 'No pulse.' : ''; } };
  /* what the guard can tap */
  const chk = (id, tab, t, s, r, set, bag) => ({ id, tab, t, s, bag, get r() { return r(); }, get set() { return set ? set() : undefined; } });
  const talk = (id, t, v) => chk(id, 2, t, 1.5, () => down() ? d.other && v ? `${d.other}: ${v}` : `${He} does not answer.` : v ? `"${v}"` : '"No, nothing."');
  const SQ = [['S', 'Signs and symptoms: what is bothering you?'], ['A', 'Allergies?'], ['M', 'Medicines?'], ['P', 'Past medical history?'], ['L', 'Last thing to eat or drink?'], ['E', 'Events: what were you doing?']];
  const OQ = [['O', 'Onset: when did it start?'], ['P', 'Provokes: better or worse with anything?'], ['Q', 'Quality: what does it feel like?'], ['R', 'Radiates: does it go anywhere?'], ['S', 'Severity: 0 to 10?'], ['T', 'Time: has it changed since it began?']];
  const HT = [['head', 'Head and face'], ['neck', 'Neck'], ['chest', 'Chest'], ['belly', 'Belly'], ['pelvis', 'Pelvis'], ['arms', 'Arms'], ['legs', 'Legs'], ['back', 'Back']];
  const body = k => { const b = d.body[k] || {}, f = (b.f || []).join(', '); return f || b.t ? [f && f + '.', b.t].filter(Boolean).join(' ') : 'No DCAP-BTLS found.'; };
  const base = [
    { id: 'safe', tab: 0, t: 'Look for hazards', s: 1.5, r: d.hazards || 'The scene is safe.', ...d.at === 'home' && d.home ? { look: [['Front yard', ''], ['Family', '']] } : {} }, ...SIZE,
    chk('imp', 0, 'General impression', 1.5, () => down() ? `${He} is limp and does not look at you.` : d.impression || 'Nothing stands out.'),
    { head: 'Primary survey', tab: 1 },
    chk('resp', 1, `Is ${he} responding? (AVPU)`, 1.5, () => ({ Alert: 'Alert. Answers you clearly.', Verbal: 'Opens eyes only when you speak.', Pain: 'Responds only to pain.', Unresponsive: 'No response at all.' })[now.Resp]),
    chk('air', 1, 'Airway', 1.5, () => now.air || 'Open and clear.'),
    chk('brea', 1, 'Breathing', 2, () => [none(now.Breathing) ? '' : `Rate ${now.Breathing}.`, now.brea].filter(Boolean).join(' '), () => ({ Breathing: now.Breathing })),
    chk('lungs', 1, 'Listen to lung sounds', 2, () => now.lungs || 'Clear on both sides.', null, 'aed'),
    chk('circ', 1, 'Circulation: pulse, skin, bleeding', 2, () => [none(now.Pulse) ? '' : `Pulse ${now.Pulse}.`, now.Skin && `Skin ${now.Skin.toLowerCase()}.`, now.circ].filter(Boolean).join(' '), () => ({ Pulse: now.Pulse })),
    { head: 'Vitals', tab: 1 },
    chk('bp', 1, 'Blood pressure', 3, () => none(now.BP) ? 'No reading.' : `BP ${now.BP.replace('/', ' over ')}.`, () => ({ BP: now.BP }), 'aed'),
    chk('ox', 1, 'Oxygen level', 1.5, () => none(now.Oxygen) ? 'No reading.' : `Oxygen ${now.Oxygen.replace('%', ' percent')}.`, () => ({ Oxygen: now.Oxygen }), 'aed'),
    chk('gluc', 1, 'Blood sugar', 2, () => `Blood sugar ${now.Sugar || '100'}.`, null, 'aed'),
    chk('pup', 1, 'Pupils', 1.5, () => (now.Pupils || 'Equal and reactive') + '.'),
    { head: 'Head to toe, DCAP-BTLS', tab: 1 }, ...HT.map(([k, t]) => chk('ht_' + k, 1, t, 1.5, () => body(k))),
    { head: 'SAMPLE', tab: 2 }, ...SQ.map(([k, t]) => talk('sa_' + k, t, d.sample[k])),
    { head: 'OPQRST', tab: 2 }, ...OQ.map(([k, t]) => talk('op_' + k, t, d.opqrst[k]))];
  const treat = all.filter(b => b.k === 'treat'), cprB = treat.find(b => b.game), actId = b => b === cprB ? 'cpr' : b.id;
  const trap = d.fails.filter(f => f.k === 'do'), listed = new Set(treat.map(b => b.t.trim().toLowerCase())), wrongs = notNow.filter(b => { const t = b.t.trim().toLowerCase(); return t && !listed.has(t) && listed.add(t); });
  const deed = treat.map(b => ({ id: actId(b), tab: 3, t: b.t, s: b.secs || 2, bag: b.bag || undefined, game: b === cprB ? 'cpr' : b.item === 'pads' || b.item === 'pedi' ? 'pads' : undefined, get r() { return b.r || 'Done.'; }, if: () => reach.has(b.id), get no() { return off.has(b.id) ? 'That does not fit this patient.' : `Not right now. Look at what ${he} needs first.`; } }))
    .concat(trap.map(f => ({ id: f.id, tab: 3, t: f.t, s: 2, r: f.r || 'That did not help.', bad: [f.done || 'Did this: ' + f.t.toLowerCase(), f.why, f.pts, f.crit ? 1 : 0] })))
    .concat(wrongs.map(b => ({ id: b.id, tab: 3, t: b.t, s: 2, bag: b.bag || undefined, r: `Done, but it is not the right treatment for ${him} right now.`, bad: b.off === 'none' ? undefined : ['Wrong treatment for this patient: ' + b.t, `This was the ${SEV} version.${b.sev?.length ? ` That one is for ${b.sev.join(' or ')}.` : ''}`, +b.pts || 10, b.off === 'pts' ? 0 : 1] })));
  deed.sort((a, b) => a.t.localeCompare(b.t)); // alphabetical, so the order gives nothing away
  /* the right order: where the guard is, what is waiting */
  const GROUP = { abc: ['resp', 'air', 'brea', 'circ'], vitals: ['bp', 'ox'], sample: SQ.map(q => 'sa_' + q[0]), opqrst: OQ.map(q => 'op_' + q[0]), head: HT.map(q => 'ht_' + q[0]) };
  const NAMES = { abc: 'Primary survey', vitals: 'Vitals', sample: 'SAMPLE', opqrst: 'OPQRST', head: 'Head to toe' };
  const reach = new Set(), off = new Set(); let path = [], since = 0;
  const doneB = b => b.k === 'treat' ? last[actId(b)] !== undefined : GROUP[b.g].every(i => (last[i] ?? -1) >= (b.g === 'abc' || b.g === 'vitals' ? b.from || 0 : 0));
  const skipArm = l => l.forEach(b => { off.add(b.id); if (b.k === 'ask') { skipArm(b.yes); skipArm(b.no); } });
  const walk = l => { for (const b of l) {
    if (b.k === 'treat' || b.k === 'do') { reach.add(b.id); b.from = since; path.push(b); if (!doneB(b) && b.skip === 'wait') return b; }
    else if (b.k === 'ask') { if (!(b.id in ans)) return b; path.push(b); skipArm(ans[b.id] ? b.no : b.yes); const r = walk(ans[b.id] ? b.yes : b.no); if (r) return r; }
    else if (b.k === 'change') { if (fired[b.id]) since = fired[b.id]; else if (b.when === 'late') late[b.id] ??= { b }; else return b; }
    else if (b.k === 'end') return 'end'; } return null; };
  const look = () => { path = []; since = 0; reach.clear(); off.clear(); const at = walk(d.flow); if (at?.id && (at.k === 'treat' || at.k === 'do')) { let on = false; const rest = l => { for (const b of l) { if (b === at) { on = true; continue; } if (on) { if (b.k === 'change' || b.k === 'ask') return true; if (b.k === 'treat') reach.add(b.id); } else if (b.k === 'ask' && b.id in ans && rest(ans[b.id] ? b.yes : b.no)) return true; } return false; }; rest(d.flow); } return at; };
  const change = b => { const O = self.OC, wasDown = down(); fired[b.id] = tMove = O.T; move(b.set); const S = O.S; delete S.done.abc; if (cprB && last.cpr && !none(now.Pulse)) S.back = S.recheck = true; for (const k of ['Breathing', 'Pulse', 'BP', 'Oxygen']) S.vit[k] = ''; if (down() && !wasDown && !c.who.lying) { c.who.lying = true; O.lie(); } if (b.say) O.say(...(b.say.includes(': ') ? b.say.split(/: (.*)/s) : ['Partner', b.say])); O.note(b.note || (down() && !wasDown ? `${He} goes unresponsive.` : `Something changed. Check ${him} again.`)); };
  const advance = async () => { if (busyFlow) return; busyFlow = true; const O = self.OC, S = O.S; try { for (let i = 0; i < 60; i++) { const at = look();
    for (const l of Object.values(late)) if (!l.on && at?.id) { l.on = true; const wait4 = at.id; O.wait(l.b.after || 30).then(() => { if (O.S === S && look()?.id === wait4) { change(l.b); advance(); } }); }
    if (at?.k === 'ask') { const truth = at.ans === 'random' ? Math.random() < .5 : at.ans === 'yes', clue = truth ? at.clueY : at.clueN; await O.wait(.8); const g = await O.pickOne([clue, at.q].filter(Boolean).join(' '), ['Yes', 'No']) === 0; ans[at.id] = truth; O.mark('care', g === truth, (g === truth ? 'Right call: ' : 'Wrong call: ') + at.q, at.why, +at.pts || 0, at.crit ? 1 : 0); O.toast(g === truth ? 'Right' : 'The answer is ' + (truth ? 'yes' : 'no'), g !== truth); continue; }
    if (at?.k === 'change') { await O.wait(+at.after || 3); change(at); continue; } break; } } finally { busyFlow = false; O.care(); } };
  /* the call itself */
  const n = d.stand, home = d.at === 'home' && d.home ? HOMES.site(d.home) : null, place = home ? home.place : beachOf(n) + ', Stand ' + n, utv = d.unit === 'utv' && !home, U = utv ? 'UTV 4' : 'Squad 4', who = `${noun.toLowerCase()}, ${d.age}`, st = W.stands;
  const spotAt = home ? home.spot : utv ? W.beach(n, 18, n > 1 && n < 5 ? 14 : 6) : n === 1 ? lot(1, 24, -34) : lot(n, 7, 10), ptAt = home ? home.pt : utv ? { x: spotAt.x - 9, z: spotAt.z + 3 } : n === 1 ? lot(1, 12, -22) : lot(n, -9, 12);
  const m = n > 1 && beachOf(n - 1) === beachOf(n) ? n - 1 : n < 11 && beachOf(n + 1) === beachOf(n) ? n + 1 : n, fars = [900, -900, 600, -600, 300, ...home ? [1400, -1400, 2200, -2200] : []].map(z => { const q = W.road(spotAt.x, spotAt.z + z, 14, e => e.big); return q && curb(q.x, q.z, z < 0, home ? q.e.name : 'the street near Stand ' + n); }).filter(Boolean), far = home && fars.find(q => Math.hypot(q.x - spotAt.x, q.z - spotAt.z) > 220) || (home ? fars.sort((a, b) => Math.hypot(b.x - spotAt.x, b.z - spotAt.z) - Math.hypot(a.x - spotAt.x, a.z - spotAt.z)) : fars)[0];
  const c = CALLS.made = { made: 1, sev: SEV, swimmers: d.swimmers, crowd: d.crowd, time: d.time, surf: d.surf, traffic: d.traffic, home: !!home, skip: !!MADE.skip, fit: { npa: [+d.fit.npa[0], +d.fit.npa[1]], opa: [+d.fit.opa[0], +d.fit.opa[1]] }, name: d.name, place, blurb: d.complaint, level: d.level, atv: utv, unit: U, who: { shirt: d.sex === 'Woman' ? '#f07fa0' : '#1f7fbf', lying: d.pose === 'Lying down' },
    start: MADE.skip ? { ...spotAt, h: home ? spotAt.h : 0, at: home ? home.place : 'Stand ' + n } : utv ? { ...W.beach(m, 9, 4), h: Math.atan2(st[m - 1].out[1], -st[m - 1].out[0]) + (m === 11 ? Math.PI : 0), at: 'Stand ' + m } : far, spot: { ...spotAt, r: utv ? 6 : 8 }, pt: ptAt,
    tone: d.tone || `${U}... ${d.complaint}, respond to ${place}${home ? '' : n === 1 ? ', Holmes Beach' : ', Bradenton Beach'}. Respond on tac 7.`, // Joey's order (Dec 28): unit, type of call, location, tac channel
    reply: [[`${U} copies, responding to ${place} for ${d.complaint}${d.tone ? '' : ', switching to tac 7'}.`, 2], [`${U} en route.`, 1], [`${U} copies. ${beachOf(n === 1 ? 9 : 1)}, Stand ${n === 1 ? 9 : 1}, ${d.complaint}, responding.`, 0]],
    ack: `Copy ${U}, {T}.`, fix: `${U}, negative. ${place}.`, update: `${U}, update. ${d.tone ? '' : `${noun}, ${d.age}. `}${d.update} What do you need?`, need: d.need, fine: Object.keys(UNITS).filter(u => d.fine.includes(u)), bags: d.bags, arrive: d.arrive.includes(': ') ? d.arrive : 'Patient: ' + d.arrive, title: `${noun}, ${d.age}, about ${d.weight} lb`,
    acts: [...base, ...deed], order: [],
    must: [['lungs', 'Listened to lung sounds', 'Vital signs, lung sounds and where it hurts are the least you check on every patient.', 8], ['als', 'Checked if the patient needs ALS', 'Ask for ALS as early as you can. The upgrade check under Radio tells you when.', 5]],
    // The numbers come from what the guard measured last, or the true ones where nothing was measured. The rest is what the maker picked.
    als(s) { const v = k => s.vit[k] || now[k], n = k => parseFloat(v(k)), [top, low] = String(v('BP')).split('/').map(parseFloat), need = new Set(d.als), fine = new Set(['pain']);
      if (none(v('Pulse'))) return [['pulse'], Object.keys(ALS)];
      if (n('Pulse') < 50 || n('Pulse') > 130) need.add('hr'); if (none(v('Breathing'))) need.add('resp'); else if (n('Breathing') <= 8 || n('Breathing') >= 30) { need.add('rr'); fine.add('resp'); }
      if (n('Oxygen') < 94) fine.add('o2').add('resp'); if (top < 90 || top > 220 || low > 115) need.add('bp'); if (now.Resp !== 'Alert') { need.add('gcs'); fine.add('air'); } return [[...need], [...fine]]; }, report: [...d.facts.filter(Boolean).slice(0, 5).map(f => [f, 1]), ...d.noise.filter(Boolean).map(f => [f, 0])],
    awake: () => !down(),
    begin() { reset(); for (const o of [reach, off]) o.clear(); look(); },
    stale(id) { return [...GROUP.abc, ...GROUP.vitals].includes(id) && last[id] < tMove; },
    starting(a) { firsts[a.id] ??= self.OC.T; },
    after(a) { const O = self.OC; last[a.id] = O.T; if (GROUP.abc.every(i => (last[i] ?? -1) >= tMove)) O.S.done.abc ??= O.T; const b = treat.find(x => actId(x) === a.id); if (b) { tTreat = O.T; if (b.set && !b.moved) { b.moved = 1; move(b.set); } } advance(); },
    next(s) { const at = look(); if (!s.done.ppe) return 'Gloves first.'; if (!s.done.safe) return 'Look around. Is it safe here?'; const nag = path.find(b => (b.k === 'do' || b.k === 'treat') && !doneB(b)); const b = at?.k === 'do' || at?.k === 'treat' ? at : nag; if (b && b.k !== 'ask') return b.hint || (b.k === 'treat' ? b.t + '.' : 'Next: ' + NAMES[b.g] + '.'); if (last.lungs === undefined) return `Listen to ${him === 'her' ? 'her' : 'his'} lungs.`; if (s.req.ems && !s.done.als) return 'Do the ALS upgrade check under Radio.'; return s.req.ems ? `Nice work. Watch ${him} until EMS gets here.` : 'We still need EMS. Use the radio.'; },
    ready() { const at = look(); return (at === null || at === 'end') && !busyFlow; },
    grade(s) { const O = self.OC, M = (ok, t, why, p, cr) => O.mark('care', ok, t, why || '', ok ? 0 : +p || 0, cr ? 1 : 0); look();
      M(last.imp !== undefined, last.imp !== undefined ? 'Formed a general impression' : 'Missed: general impression', 'A look from the doorway tells you sick or not sick.', 4);
      const seen = new Set(); path.forEach((b, i) => { if (b.k === 'ask') return; const ok = doneB(b);
        if (b.k === 'do') { const miss = GROUP[b.g].filter(k => last[k] === undefined).map(k => base.find(x => x.id === k).t.split(':')[0].replace('?', '')); const again = seen.has(b.g); seen.add(b.g); if (b.skip !== 'none') M(ok, ok ? NAMES[b.g] + (again ? ' checked again after the change' : ' complete') : miss.length ? `${NAMES[b.g]}: missed ${miss.join(', ').toLowerCase()}` : NAMES[b.g] + ' was not checked again', b.why, b.pts); }
        else if (b.skip !== 'none' || ok) M(ok, (ok ? '' : 'Missed: ') + b.t, b.why, b.pts);
        if (b.first && ok) { const t0 = b.k === 'treat' ? firsts[actId(b)] : Math.max(...GROUP[b.g].map(k => firsts[k])), early = path.slice(i + 1).find(x => x.k === 'treat' && firsts[actId(x)] < t0); if (early) M(false, `Did "${early.t}" before "${b.k === 'treat' ? b.t : NAMES[b.g]}"`, b.why, b.pts); } });
      if (treat.some(b => b.set && last[actId(b)] !== undefined && path.includes(b))) { const lastMove = Math.max(tTreat, tMove), re = ['brea', 'circ', 'bp', 'ox'].some(k => last[k] >= Math.min(...treat.filter(b => b.set && last[actId(b)] !== undefined).map(b => firsts[actId(b)]))); M(re, re ? 'Rechecked vitals after treatment' : 'Did not recheck vitals after treatment', 'Treatment changes the patient. Check again to know if it worked.', 8); }
      const when = k => k === 'ems' ? s.req.ems?.at : GROUP[k] ? GROUP[k].every(i => firsts[i] !== undefined) ? Math.max(...GROUP[k].map(i => firsts[i])) : undefined : firsts[actId(treat.find(b => b.id === k) || { id: k })] ?? s.done[k], live = k => !treat.some(b => b.id === k) || path.some(b => b.id === k), from = b => path.find(x => x.id === b)?.from || 0;
      for (const f of d.fails) { if (f.k === 'do') continue; const a = when(f.a), nm = f.done || f.t; let bad = false; if (!live(f.a)) continue;
        if (f.k === 'miss') bad = a === undefined; if (f.k === 'late') bad = a === undefined || a - Math.max(s.care, from(f.a)) > f.secs; if (f.k === 'order') { const z = when(f.b); bad = z !== undefined && (a === undefined || a > z); } if (bad) M(false, nm, f.why, f.pts, f.crit); } } };
  const firsts = {}, begin0 = c.begin; c.begin = () => { for (const k in firsts) delete firsts[k]; treat.forEach(b => delete b.moved); begin0(); };
  /* the kits: checks and treatments first, then what an item does on this patient */
  const back = 'Not needed right now. Back in the kit.', wrong = kid ? 'That is an adult size.' : 'That size is for a child.', kit = c.kit = { cuff: 'bp', cuffA: 'bp', ox: 'ox', gluc: 'gluc', steth: 'lungs', nrbA: [back], sugar: [back], blank: [`A blanket is over ${him}.`], wrap: [`A blanket is over ${him}.`] };
  const size = { bvmA: !kid, nrbA: !kid, canA: !kid, pads: +d.age >= 8, bvmP: kid && !baby, nrbP: kid && !baby, canP: kid && !baby, pedi: +d.age < 8, /* the AED page: pediatric pads under 8 */ bvmI: baby, nrbI: baby, canI: baby };
  for (const id in size) kit[id] = () => [!size[id] ? wrong : down() ? back : id.startsWith('bvm') ? 'Awake and breathing alone. The BVM stays close.' : id === 'pads' || id === 'pedi' ? 'Awake with a pulse. The pads stay sealed.' : back];
  kit.opa = (s, id) => down() ? sizeUp(s, id, `corner of the mouth to the jaw`, [`It fits and it is in. It keeps the tongue out of the way.`, 0, 0, 1]) : ['An awake patient will gag on an OPA.'];
  kit.npa = (s, id) => down() ? sizeUp(s, id, `nostril to the earlobe`, s.used.lube ? ['It fits and it is in. The airway stays open.', 0, 0, 1] : ['Good size. Put lubricant on it first.']) : ['Awake and talking. The airway is open, so no NPA.'];
  kit.lube = () => down() ? ['Lubricant is ready for the NPA.', 0, 0, 1] : [back];
  for (const b of treat) if (b.item) { const was = kit[b.item], sized = b.item === 'opa' || b.item === 'npa', other = (s, id) => typeof was === 'function' ? was(s, id) : was ?? [back];
    kit[b.item] = (s, id) => !reach.has(b.id) || last[actId(b)] !== undefined && b.item !== 'bvmA' ? other(s, id) : sized ? sizeUp(s, id, b.item === 'opa' ? 'corner of the mouth to the jaw' : 'nostril to the earlobe', actId(b)) : actId(b); }
};
if (MADE?.sc) rollMade();
