// ECG drawing. y(type, t) gives the height of the tracing at t seconds. Drawn by formula: training pictures, not recordings.
globalThis.Waves = (() => {
  const TAU = Math.PI * 2, bump = (t, at, w, h) => h * Math.exp(-(((t - at) / w) ** 2));
  // one narrow beat, t measured from the top of the R wave
  const beat = (t, p = 1) => p * bump(t, -.17, .028, .13) + bump(t, -.032, .011, -.1) + bump(t, 0, .014, 1) + bump(t, .034, .013, -.2) + bump(t, .27, .055, .24);
  const wide = (t, s = 1) => s * (bump(t, 0, .05, .95) + bump(t, .06, .035, .25) + bump(t, .3, .08, -.42));
  const sinus = (t, hr) => { const rr = 60 / hr, x = ((t + .3) % rr + rr) % rr; return beat(x > rr - .25 ? x - rr : x); };
  // irregular gaps for A-fib, repeated every 12 beats
  const gaps = [.38, .47, .35, .52, .41, .33, .49, .37, .55, .36, .43, .4], total = gaps.reduce((a, b) => a + b);
  const afib = t => { let x = (t % total + total) % total, y = .035 * Math.sin(t * 41) + .03 * Math.sin(t * 33 + 1) + .02 * Math.sin(t * 57); for (const off of [-total, 0, total]) { let at = off; for (const g of gaps) { if (Math.abs(x - at) < .4) y += beat(x - at, 0) - bump(x - at, .27, .055, .1); at += g; } } return y; };
  const Y = {
    flat: () => 0,
    rosc: t => sinus(t, 96), pea: t => .75 * sinus(t, 58), sbrady: t => sinus(t, 42),
    brady: t => { const p = 60 / 78, x = (t % p), r = 60 / 36, q = ((t + .5) % r); return bump(x, .2, .032, .16) + .8 * wide(q > r - .3 ? q - r : q); },
    svt: t => { const rr = 60 / 188, x = t % rr, z = x > rr / 2 ? x - rr : x; return bump(z, 0, .014, .95) + bump(z, .034, .013, -.2) + bump(x, .17, .04, .2); },
    afib,
    vt: t => { const f = 172 / 60; return .78 * Math.sin(TAU * f * t) + .22 * Math.sin(TAU * 2 * f * t + .7); },
    tors: t => { const a = Math.sin(Math.PI * t / 1.9), b = .12 + .95 * Math.abs(a); return b * Math.sin(TAU * 3.8 * t + (a < 0 ? Math.PI : 0)) + .12 * a; },
    vf: t => (.55 + .25 * Math.sin(t * 1.3)) * (.5 * Math.sin(t * 27 + Math.sin(t * 2.1) * 2) + .36 * Math.sin(t * 35.3 + 1 + Math.sin(t * 1.7)) + .25 * Math.sin(t * 19.1 + 2)),
    asys: t => .025 * Math.sin(t * 2.2) + .012 * Math.sin(t * 7.1),
    paced: t => { const rr = .75, x = t % rr, z = x > rr - .3 ? x - rr : x; return (Math.abs(z + .07) < .006 ? .75 : 0) + .85 * wide(z); },
    cpr: t => .55 * Math.sin(TAU * 110 / 60 * t) + .14 * Math.sin(TAU * 220 / 60 * t + 1)
  };
  const MID = type => /^(vf|vt|tors)$/.test(type) ? .5 : .64;
  const path = (type, w, h, secs = 4, from = 0) => { let d = ''; const n = Math.round(w * 1.6); for (let i = 0; i <= n; i++) d += (i ? 'L' : 'M') + (w * i / n).toFixed(1) + ' ' + (h * MID(type) - Y[type](from + secs * i / n) * h * .4).toFixed(1); return d; };
  const strip = (type, w = 260, h = 64, secs = 4, fit = '') => `<svg viewBox="0 0 ${w} ${h}" ${fit && 'preserveAspectRatio="none"'} class="strip" aria-hidden="true"><path class="grid" d="${Array.from({ length: Math.floor(w / 13) }, (_, i) => `M${13 * (i + 1)} 0V${h}`).join('')}${Array.from({ length: Math.floor(h / 13) }, (_, i) => `M0 ${13 * (i + 1)}H${w}`).join('')}"/><path class="ecg" d="${path(type, w, h, secs)}"/></svg>`;
  return { Y, strip };
})();

// The rules of a run. D is what ACLS.read() found in the protocol book. A run is a list of stages; each stage is a list of
// groups; each group is a set of steps that may be done in any order. m marks a point where the rhythm can change.
globalThis.AclsEngine = D => {
  const { RHYTHMS, CAUSES } = globalThis.ACLS, clock = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`, MARK = { m: 1 };
  // What the monitor or the partner says when a step is done. No numbers: those are on the line of the book.
  const SAY = {
    als: 'ALS is on the way.', cpr: 'Compressions are going.', pads: 'Patches off, chest wiped, pads on. Compressions kept going.', aed: 'Clear. The AED shocks.', nrb: 'The oxygen mask is on.', v302: 'Airway in. Compressions and breaths are going.', v6s: 'Steady breaths, no faster.', v1012: 'Steady breaths. No faster.', igel: 'i-gel is in and strapped.',
    iv: 'Line is in and flushing.', epi: 'Epi is in.', am1: 'Amiodarone is in.', am2: 'Amiodarone is in.', lido: 'Lidocaine is in.', bic: 'Bicarb is in.', mpush: 'Magnesium is in, diluted first.', minf: 'Magnesium is running in slowly.', tube: 'Tube is in and confirmed.', vent: 'Good chest rise on both sides.', dec: 'A rush of air. He is easier to bag.', bolus: 'The fluid is running in.', dex: 'Dextrose is in.', narcan: 'Narcan is in.', warm: 'Wet clothes off, dry blankets on.',
    prim: 'Airway, breathing, circulation, all checked again.', ecg: 'The 12 lead is done and sent.', o2: 'Oxygen is on.', ainf: 'The amiodarone infusion is running.', adrip: 'The amiodarone drip is running.', ldrip: 'The lidocaine drip is running.', mdrip: 'The magnesium drip is on the pump.', epd: 'Push-dose epi is in. Check the pressure again.', ver: 'Versed is in. Watch his breathing and pressure.', atr: 'Atropine is in.', pace: 'Up a little at a time. Capture, and the femoral pulse matches.', vals: 'He blows, then flat with his legs up, then sitting again.', ad1: 'Pushed fast, then the flush.', ad2: 'Pushed fast, then the flush.', card: 'Cardizem went in slowly.', mc: 'Medical Control has your report.' };
  const OPT = { igel: 1, bic: 1, ver: 1 };
  // A step on one page of the book: its own line there, who may do it, and the page.
  const step = (k, page, o = {}) => { const x = D.on[page]?.[k]?.[0]; return { k, t: x?.t ?? k, lv: x?.lv ?? '-', pg: x?.pg ?? 0, say: SAY[k], ...OPT[k] ? { opt: 1 } : {}, ...o }; };
  const own = (x, o = {}) => ({ k: x.k, t: x.t, lv: x.lv, pg: x.pg, say: SAY[x.k], ...OPT[x.k] ? { opt: 1 } : {}, ...o }); // a line that was already found in its order
  const jolt = (j, sync, pg) => ({ k: `${sync ? 'sync' : 'defib'}:${j}`, t: `${sync ? 'Sync cardiovert' : 'Defibrillate'} at ${j} J`, lv: 'P', pg, say: `Clear. ${j} joules ${sync ? 'delivered on the beat' : 'delivered'}.` });
  const ask = (q, opts, why, pg, lv = '-') => ({ k: 'ask', t: q, q, opts, why, pg, lv });
  const LOOK = { vf: 'Chaotic, no two waves alike, no QRS to count', pvt: 'Wide, fast and regular', tors: 'The waves grow, shrink and flip over, like a twisting ribbon', pea: 'An organized rhythm on the screen, and no pulse', asys: 'Flat or nearly flat', brady: 'Slow, with P waves that march on their own', svt: 'Narrow, regular and very fast, with the P waves hidden', afib: 'Narrow, and the gaps between beats never match', vt: 'Wide, fast and regular, with a pulse' };
  const name = r => { const wide = r === 'vt' || r === 'pvt', others = Object.keys(LOOK).filter(x => x !== r && !(wide && ['vt', 'pvt'].includes(x))).sort(() => Math.random() - .5).slice(0, 3); return ask('What is this rhythm?', [[RHYTHMS[r][0], 1], ...others.map(x => [RHYTHMS[x][0], 0])], LOOK[r] + '.', 0); };
  const path = S => S.pt.wit ? 'ccr' : 'vf'; // seen and it looks cardiac: cardiocerebral resuscitation, else the V-Fib page

  // no pulse, shockable
  function shocks(st, S) {
    const out = [], E = S.lv === 'E', P = path(S), ladder = D.LADDER[P], n = st.after || 9; let mag = S.mag;
    for (let i = 0; i < n; i++) {
      if (E) { const r = S.vf + i; out.push([step('aed', 'aed')], [step('cpr', 'aed')], r === 0 ? [P === 'ccr' ? step('nrb', 'ccr') : step('v302', 'arrest')] : r === 2 ? [step('igel', 'arrest'), step('v6s', 'arrest')] : [], [step('check', 'aed', MARK)]); continue; }
      const at = Math.min(S.vf + i, ladder.length - 1), [j, meds] = ladder[at]; let mid = meds.map(x => own(x));
      // Magnesium takes the place of the first amiodarone. That is how the arrow on the V-Fib page reads; the page does not say it in words.
      if (st.r === 'tors' && !S.mag) { if (meds.some(x => x.k === 'am1')) { mid = mid.map(x => x.k === 'am1' ? step('mpush', P) : x); mag = 1; } else if (!mag && i === n - 1 && at > 1) mid.push(step('mpush', P)); }
      out.push([jolt(j, 0, D.pg(P === 'ccr' && at === 0 ? 'arrest' : P))], [step('cpr', P)], mid, [step('check', P === 'ccr' ? 'ccr' : 'defib', MARK)]);
    }
    return out;
  }
  // no pulse, not shockable
  function still(st, S) {
    const out = [], E = S.lv === 'E', n = st.after || 8, need = CAUSES[st.cause]?.[1] || [];
    for (let i = 0; i < n; i++) {
      const fix = i === 0 ? need.map(k => step(k, k === 'sugar' ? 'sugar' : 'pea', { opt: 0, ...k === 'dec' ? { need: ['lungs', 'Listen to his lungs first.'] } : k === 'dex' ? { need: ['sugar', 'Check his sugar first.'] } : {} })).filter(x => !E || x.lv === 'E') : [];
      out.push([E ? step('cprNo', 'aed', { k: 'cpr', say: SAY.cpr }) : step('cpr', 'arrest')], E ? [...(i === 0 ? [step('v302', 'arrest')] : i === 2 ? [step('igel', 'arrest'), step('v6s', 'arrest')] : []), ...fix] : [step('iv', 'pea'), ...fix, step('epi', 'pea')], [step('check', 'pea', MARK)]);
    }
    return out;
  }
  const stable = (bad, why, page) => ask('Is he unstable?', [['Yes, unstable', bad], ['No, stable for now', !bad]], why, D.pg(page)), W = k => D.why[k]?.t?.replace(/[.?]?$/, '.') ?? '';
  // has a pulse
  function live(st, S) {
    const r = st.r, bad = !!st.bad, F = D.flow, page = r === 'brady' ? 'brady' : r === 'vt' || r === 'tors' ? 'wide' : 'narrow', ecg = st.inside ? [] : [step('ecg', page)], once = l => l.filter((x, i) => x.k !== 'ver' || l.findIndex(y => y.k === 'ver') === i), each = (l, marked) => once(l).map(x => x.k === 'sync' ? [{ ...jolt(+/\d+/.exec(x.t)[0], 1, x.pg), ...MARK }] : [own(x, marked(x.k) ? MARK : {})]);
    if (S.lv === 'E') return [ecg, [step('als', 'upgrade')]];
    if (r === 'brady') { const j = stable(bad, `${bad ? 'Slow with a low pressure, and he is altered, pale and sweaty.' : 'Slow with a low pressure, but none of these signs.'} ${W('brady')}`, 'brady');
      return bad ? [ecg, [j], ...each(F.bradyBad, k => k === 'pace' || k === 'epd')]
        : [ecg, [j], ...each(F.bradyOk, k => k === 'atr'), [ask('His rate went from 42 to 58 and the systolic is 96. Did the atropine work?', [['Yes. Repeat it if he needs it', 1], ['No. Go to pacing', 0]], `It worked, so you stay on this side of the page. ${F.atr2?.t ?? ''}.`, D.pg('brady'))], [own(F.atr2, MARK)]]; }
    if (r === 'svt' || r === 'afib') { const reg = r === 'svt', j = stable(bad, `${bad ? 'He has all three.' : 'He does not have all three.'} ${W('narrow')}`, 'narrow'), q = ask('Is the rhythm regular?', [['Yes, regular', reg], ['No, irregular', !reg]], reg ? 'The gaps between beats all match.' : 'The gaps never match. That side of the page has no Valsalva and no adenosine.', D.pg('narrow'));
      if (bad) return [ecg, [j], [q], ...each(reg ? F.svtBad : F.afibBad, k => k === 'mc')];
      // The irregular side of the page has no IV box, but its medication goes in a line.
      return [ecg, [j], [q], ...reg || F.afibOk.some(x => x.k === 'iv') ? [] : [[step('iv', 'narrow', { pg: 0 })]], ...each(reg ? F.svtOk : F.afibOk, k => k !== 'iv')]; }
    if (r === 'tors') return [ecg, [step('iv', 'wide')], [step('minf', 'wide', MARK)], [step('mdrip', 'wide')]];
    const j = stable(bad, `${bad ? 'One is enough on this page.' : 'He has none of them.'} ${W('wide')}`, 'wide');
    return [ecg, [step('iv', 'wide')], [j], ...bad ? each(F.vtBad, () => false) : each(F.vtOk, () => true)];
  }
  // the pulse is back
  const DRIP = { adrip: 'Amiodarone maintenance drip', ldrip: 'Lidocaine maintenance drip', mdrip: 'Magnesium maintenance drip' };
  function post(st, S) {
    const E = S.lv === 'E', out = [[step('prim', 'post'), step('v1012', 'post'), step('ecg', 'post')]];
    if (!E) {
      out.push([step('iv', 'vf', { pg: 0 })]);
      if (S.last === 'elec' && !S.anti) out.push([step('ainf', 'post')]);
      else if (S.last && S.anti && !S.drip) out.push([{ ...step(S.anti, 'wide'), t: DRIP[S.anti], pg: D.pg('post'), lv: 'P' }]);
      if (st.prob === 'low') out.push([step('bolus', 'post')], [step('epd', 'post')]);
    }
    if (st.prob === 'vt') out.push([step('o2', 'post', { turn: 'vt' })], ...E ? [] : live({ r: 'vt', bad: 1, inside: 1 }, S).filter(g => g.length).slice(0, 4).map(g => g.map(x => x.m ? { ...x, turn: 'rosc' } : x)));
    if (st.prob === 'slow') out.push(...E ? [[step('als', 'upgrade')]] : live({ r: 'brady', bad: 1, inside: 1 }, S).filter(g => g.length).map(g => g.map(x => x.k === 'pace' ? { ...x, turn: 'paced' } : x)));
    out.push([step('mc', 'post')]); return out;
  }
  const NOT = [['The family has left the beach', 0], ['You used all your epi', 0]];
  const stop = () => [[{ k: 'many', t: 'Which of these must all be true before you stop?', opts: [...D.STOP.map(t => [t, 1]), ...NOT], why: 'All of them must be true. Then you call Medical Control for the termination.', pg: D.pg('term'), lv: '-' }], [ask('Say it was an overdose. Can you stop without a consultation?', [['No. Consult first', 1], ['Yes, the time is up', 0]], `Consult first when any of these is true: ${D.CONSULT.join('; ')}.`, D.pg('term'))], [step('mc', 'term')]];

  // cut the list at the point where this rhythm changes
  const cut = (groups, n) => { if (!n) return groups; let c = 0; for (let i = 0; i < groups.length; i++) if (groups[i].some(s => s.m) && ++c === n) return groups.slice(0, i + 1); return groups; };
  const most = st => { const k = RHYTHMS[st.r][1]; return k === 'shock' ? 9 : k === 'still' ? 8 : k === 'live' ? live({ r: st.r, bad: st.bad }, { lv: 'P' }).filter(g => g.some(s => s.m)).length : 0; };
  function build(st, S) {
    const k = RHYTHMS[st.r][1], E = S.lv === 'E', dead = k === 'shock' || k === 'still', start = [];
    if (st.r !== 'term' && S.lastAct !== 'check') start.push([step('check', dead ? 'arrest' : 'none', { t: 'Check the pulse and the rhythm' })]);
    if (!E && (dead || k === 'live')) start.push([name(st.r)]);
    if (E && dead && !S.pads) start.push([step('als', 'upgrade'), step('cpr', 'arrest')], [step('pads', 'aed')], [step('check', 'aed')]);
    else if (!E && k === 'shock' && !S.cprEver && !S.pt.wit) start.push([step('cpr0', 'vf', { k: 'cpr', say: SAY.cpr })], [step('check', 'defib')]);
    const body = k === 'shock' ? shocks(st, S) : k === 'still' ? still(st, S) : k === 'live' ? cut(live(st, S), st.after) : st.r === 'term' ? stop() : post(st, S);
    return [...start, ...body];
  }

  // Vital signs by situation. All samples.
  const VIT = { dead: { HR: '--', BP: '--', SpO2: '--', CO2: 14, RR: 0 }, brady: { HR: 36, BP: '74/40', SpO2: 93, CO2: 33, RR: 20 }, svt: { HR: 188, BP: '112/70', SpO2: 97, CO2: 34, RR: 22 }, afib: { HR: 146, BP: '124/78', SpO2: 95, CO2: 34, RR: 22 }, vt: { HR: 172, BP: '82/50', SpO2: 92, CO2: 31, RR: 24 }, tors: { HR: 228, BP: '92/54', SpO2: 93, CO2: 32, RR: 22 }, rosc: { HR: 96, BP: '118/74', SpO2: 95, CO2: 41, RR: 8 }, paced: { HR: 80, BP: '92/56', SpO2: 95, CO2: 37, RR: 14 } };
  const vitals = (S, st) => { const r = S.show; if (S.dead) return { ...VIT.dead, CO2: S.cpr != null ? 18 : 9 }; const v = { ...(VIT[r] || VIT.rosc) };
    if (r === 'brady' && st.r === 'brady' && !st.bad) { v.BP = S.has.atr ? '96/58' : '84/52'; v.HR = S.has.atr ? 58 : 42; } if (r === 'svt' && st.bad) v.BP = '78/44'; if (r === 'afib' && st.bad) v.BP = '82/50'; if (r === 'vt' && st.r === 'vt' && !st.bad) v.BP = '126/80';
    if (st.r === 'rosc' && r === 'rosc' && st.prob === 'low') v.BP = S.has.epd ? '98/60' : S.has.bolus ? '84/50' : '76/42'; if (r === 'paced') { v.HR = D.rate; if (S.has.epd) v.BP = '102/62'; } return v; };
  return { build, vitals, most, clock, LOOK };
};
