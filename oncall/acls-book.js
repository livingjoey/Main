// ACLS training (Joey 2026-12-26: "Build it, EMT and paramedic"), shared by the page (acls.html) and the server (server.mjs).
// This repository is public, so no dose, joule or protocol line is written here. The hub sends the live pages of the protocol
// archive, and read() finds what each step of the training needs on them. When a page isn't in use, or a line the training
// depends on can't be found anymore, the rhythms that need it are switched off with the reason (bad), never filled in by a guess.
globalThis.ACLS = (() => {
  const RHYTHMS = { vf: ['V-Fib', 'shock'], pvt: ['Pulseless V-Tach', 'shock'], tors: ['Torsades', 'shock'], pea: ['PEA', 'still'], asys: ['Asystole', 'still'], brady: ['Bradycardia', 'live'], svt: ['SVT', 'live'], afib: ['A-Fib, fast', 'live'], vt: ['V-Tach with a pulse', 'live'], rosc: ['Pulse is back', 'post'], term: ['20 minutes, no pulse', 'talk'] };
  const CAUSES = { vol: ['Low volume', ['bolus']], oxy: ['Low oxygen', ['lungs', 'vent']], ptx: ['Tension pneumothorax', ['lungs', 'dec']], glu: ['Low blood sugar', ['sugar', 'dex']], acid: ['Acidosis', ['bic']], tox: ['Overdose', ['narcan']], cold: ['Hypothermia', ['warm']] };
  const PROBS = { none: 'Nothing else goes wrong', low: 'Low blood pressure', vt: 'V-Tach comes back, with a pulse', slow: 'Slow heart rate' };

  // The pages of the book, by their titles. A pediatric page is never one of these.
  const PAGES = {
    upgrade: [/^bls upgrade/, 'BLS Upgrade Decision Tree'], brady: [/^bradycardia/, 'Bradycardia'], arrest: [/^cardiac arrest/, 'Cardiac Arrest'], ccr: [/^cardio.?cerebral/, 'Cardiocerebral Resuscitation'], narrow: [/^narrow complex/, 'Narrow Complex Tachycardia'],
    pea: [/^pea\b/, 'PEA / Asystole'], post: [/^post cardiac/, 'Post Cardiac Event'], term: [/^termination of resus/, 'Termination of Resuscitation'], vf: [/^v.?fib/, 'V-Fib or V-Tach Without a Pulse'], wide: [/^wide complex/, 'Wide Complex Tachycardia'],
    aed: [/^aed\b/, 'AED Use'], sync: [/^cardioversion/, 'Cardioversion'], defib: [/^manual defib/, 'Manual Defibrillation'], vals: [/^modified valsalva/, 'Modified Valsalva Maneuver'], pacing: [/^transcutaneous pacing/, 'Transcutaneous Pacing'], sugar: [/^blood glucose/, 'Blood Glucose']
  };
  const wants = name => { const n = String(name ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(); return Object.keys(PAGES).find(k => PAGES[k][0].test(n)) || ''; };

  const J = /(\d+)\s*j(?:oules?)?\b/i, has = (...r) => t => r.every(x => x.test(t));
  // What a line of the book tells you to do. The first that fits wins. '' = a line that is known and not played.
  const KIND = [
    ['', /^consult order|^if arrest reoccurs|^after second|^universal patient care|^withhold|^interrupt comp|^go to appropriate|protocol$|^automated defib|^treat |^initiate cardio/i],
    ['sync', has(/cardiover/i, J)], ['defib', has(/defib/i, J)], ['iv', /\biv procedure|iv\/io access|venous access|establish iv/i],
    ['epd', has(/\bepi/i, /1:100,000/, /mcg/i)], ['epi', has(/\bepi/i, /\d\s*mg/i)],
    ['mdrip', has(/\bmag/i, /maintenance drip:?\s*\d/i)], ['mpush', has(/\bmag/i, /rapid push|ivp/i)], ['minf', has(/\bmag/i, /infusion/i, /over \d+/i, /\bio\b/i)],
    ['adrip', /amiodarone drip/i], ['ainf', has(/amiodarone/i, /infusion/i)], ['amio', has(/amiodarone/i, /\d\s*mg/i)], ['ldrip', /lidocaine drip/i], ['lido', has(/lidocaine/i, /mg\/kg/i)],
    ['bic', has(/bicarb/i, /meq/i)], ['atr', has(/atropine/i, /\d\s*mg/i)], ['ver', has(/versed/i, /\d\s*mg/i)], ['aden', has(/adenosine/i, /\d\s*mg/i)], ['card', has(/cardizem/i, /\d\s*mg/i)],
    ['bolus', has(/fluid bolus/i, /\d\s*(ml|cc)/i)], ['dex', has(/\bd10|\bd50|dextrose/i, /\d\s*gm?\b/i)], ['narcan', has(/narcan|naloxone/i, /\d\s*mg/i)], ['drip', /^maintenance drip/i],
    ['tube', /intubat/i], ['dec', /chest decompression/i], ['lungs', /lung sounds/i], ['vent', /adequate ventilation/i], ['v302', /\b30:2\b/], ['v6s', /breath every \d+ sec/i], ['v1012', /ventilate at \d+\s*-\s*\d+/i], ['igel', /\bi-?gel\b/i], ['nrb', /\bnrb\b|non-?rebreather/i], ['o2', /apply oxygen/i],
    ['ecg', /12\/15|12.?lead/i], ['prim', /primary assessment/i], ['pace', /transcutaneous pacing/i], ['vals', /valsalva/i], ['warm', /^warm /i], ['als', /request.*\bals\b/i], ['mc', /medical control/i], ['check', /analyze rhythm|assess ecg|pulse check/i], ['cpr', /\bcpr\b|compressions/i]
  ];
  const kindOf = t => { for (const [k, r] of KIND) if (typeof r === 'function' ? r(t) : r.test(t)) return k; return null; };
  // One line, or a sentence each when a line holds two things to do.
  const split = s => { const parts = s.t.split(/\.\s+(?=[A-Z])/), got = parts.map(t => [kindOf(t), t]).filter(([k]) => k); return (got.length > 1 && new Set(got.map(g => g[0])).size > 1 ? got : [[kindOf(s.t), s.t]]).map(([k, t]) => ({ k, t: t.replace(/\.$/, ''), lv: s.lv || '-', pg: s.pg })); };
  const seq = list => (list ?? []).filter(s => !s.q).flatMap(split), firstJ = t => +J.exec(t)[1];
  const UNIT = { mg: 'mg', mcg: 'mcg', g: 'g', gm: 'g', gms: 'g', ml: 'mL', cc: 'mL', meq: 'mEq' };
  const num = (t, re) => { const m = new RegExp(`(\\d[\\d.]*)\\s*(${re || 'mcg|mg|gms?|g|ml|cc|meq'})(\\/kg)?\\b`, 'i').exec(t); return m ? { n: +m[1], u: UNIT[m[2].toLowerCase()] || m[2], kg: !!m[3], s: `${+m[1]} ${UNIT[m[2].toLowerCase()] || m[2]}${m[3] ? '/kg' : ''}` } : null; };
  const route = t => (/\b(?:IV\/IO(?:\/IM\/IN)?|IM\/IN)/i.exec(t)?.[0] ?? '').toUpperCase(), times = (a, x) => `${+(a.n * x).toFixed(2)} ${a.u}${a.kg ? '/kg' : ''}`;
  // "1. This. 2. That." as a list
  const numbered = t => t.split(/\s*\b\d\.\s+(?=\S)/).slice(1).map(x => x.trim().replace(/\.$/, '')).filter(Boolean);

  // pages: [{ key, name, p1, steps, notes, boxes }], the live version of each page (see aclsPages in server.mjs)
  function read(pages) {
    const P = Object.fromEntries((pages ?? []).map(p => [p.key, p])), bad = {}, on = {}, miss = (rs, why) => { for (const r of rs) (bad[r] ??= []).includes(why) || bad[r].push(why); };
    const walk = (list, fn) => { for (const s of list ?? []) { fn(s); for (const k of s.kids ?? []) walk(k.steps, fn); } };
    for (const [key, p] of Object.entries(P)) { const o = on[key] = {}; walk(p.steps, s => { if (!s.q) for (const x of split(s)) if (x.k) (o[x.k] ??= []).push(x); }); for (const t of p.notes) for (const x of split({ t, pg: p.p1 })) if (x.k && !o[x.k]) o[x.k] = [x]; }
    // the first line on a page that fits, in its own words: a step, then a note, then a box with its title
    const line = (key, re) => { const p = P[key]; if (!p) return null; let hit = null; walk(p.steps, s => { if (!hit && re.test(s.t)) hit = { t: s.t, pg: s.pg, q: s.q, s }; }); hit ??= p.notes.filter(t => re.test(t)).map(t => ({ t, pg: p.p1 }))[0]; hit ??= p.boxes.filter(b => re.test(b.t)).map(b => ({ t: `${b.t}: ${b.items.join(', ')}`, pg: p.p1 }))[0]; hit ??= p.boxes.flatMap(b => b.items).filter(t => re.test(t)).map(t => ({ t, pg: p.p1 }))[0]; return hit ?? null; };
    const sentence = (key, re) => { const l = line(key, re); return l && { ...l, t: l.t.split(/\.\s+(?=[A-Z])/).find(t => re.test(t))?.replace(/\.$/, '') ?? l.t }; };
    const kid = (q, re) => q?.kids?.find(k => re.test(k.label))?.steps ?? [], ask = (key, re) => { const l = line(key, re); return l?.q ? l.s : null; };
    const need = (rs, key, k) => { const x = on[key]?.[k]?.[0]; if (!P[key]) miss(rs, `The page "${PAGES[key][1]}" is not in use in the hub.`); else if (!x) miss(rs, `A step the training needs (${WORD[k] ?? k}) was not found on "${P[key].name}", page ${P[key].p1}.`); return x; };
    const sure = (rs, key, ok, what) => { if (!P[key]) miss(rs, `The page "${PAGES[key][1]}" is not in use in the hub.`); else if (!ok) miss(rs, `${what} on "${P[key].name}", page ${P[key].p1}, is not written the way the training expects.`); return ok; };
    const all = Object.keys(RHYTHMS), dead = ['vf', 'pvt', 'tors', 'pea', 'asys'], shk = ['vf', 'pvt', 'tors'];

    /* no pulse */
    for (const k of ['cpr', 'check', 'v302', 'v6s', 'igel']) need(dead, 'arrest', k);
    for (const [k, re] of [['pads', /apply defibrillator pads/i], ['aed', /shock.{0,3} button/i], ['cpr', /begin cpr/i], ['cprNo', /no shock advised/i], ['check', /check a pulse, analyze/i]]) { const l = sentence('aed', re); if (sure(dead, 'aed', l, 'A step of the AED')) (on.aed ??= {})[k] = [{ k, t: l.t, lv: l.s?.lv || 'E', pg: l.pg }]; }
    need(dead, 'upgrade', 'als');
    { const l = sentence('defib', /two minutes of cpr/i); if (sure(shk, 'defib', l, 'The check after two minutes of CPR')) on.defib.check = [{ k: 'check', t: l.t, lv: l.s?.lv || 'P', pg: l.pg }]; }
    // The order of shocks and medications is the order of the page.
    const rungs = key => { const out = [[0, []]]; let n = 0; for (const x of seq(P[key]?.steps)) { if (x.k === 'defib') out.push([firstJ(x.t), []]); else if (/^(iv|epi|amio|lido|bic|tube|nrb)$/.test(x.k ?? '')) out.at(-1)[1].push({ ...x, k: x.k === 'amio' ? `am${Math.min(2, ++n)}` : x.k }); } return out; };
    const vf = rungs('vf').slice(1), ccr = rungs('ccr'), first = on.arrest?.defib?.[0];
    const at2 = l => l.findIndex(([, m]) => m.some(x => x.k === 'am2'));
    if (sure(shk, 'vf', vf.length >= 4 && at2(vf) > 0 && vf.some(([, m]) => m.some(x => x.k === 'epi')) && vf.some(([, m]) => m.some(x => x.k === 'iv')), 'The order of shocks and medications')) on.vf.defib = vf.map(([j]) => ({ j }));
    sure(shk, 'ccr', ccr.length >= 4 && at2(ccr) > 0, 'The order of shocks and medications'); sure(shk, 'arrest', first, 'The first shock');
    for (const k of ['nrb', 'cpr', 'check']) need(shk, 'ccr', k);
    const LADDER = { vf, ccr: first && ccr.length ? [[firstJ(first.t), ccr[0][1]], ...ccr.slice(1), ...vf.slice(at2(vf) + 1)] : [] };
    { const l = line('vf', /cpr.*(each|every) defib/i), w = line('vf', /not witnessed/i); if (sure(shk, 'vf', l && w, 'The 2 minutes of CPR')) { on.vf.cpr = [{ k: 'cpr', t: l.t.replace(/\.$/, ''), lv: 'E', pg: l.pg }]; on.vf.cpr0 = [{ k: 'cpr', t: w.t.replace(/\.$/, ''), lv: 'E', pg: w.pg }]; } }
    const mag = (key, k, rs) => { const x = need(rs, key, k); if (x) x.t = x.t.replace(/^torsades( de pointes)?:\s*/i, '').replace(/^./, c => c.toUpperCase()); return x; };
    const mpush = mag('vf', 'mpush', ['tors']), minf = mag('wide', 'minf', ['tors']), mdrip = need(['tors'], 'wide', 'mdrip');
    if (P.ccr && !on.ccr.mpush) miss(['tors'], `A step the training needs (magnesium) was not found on "${P.ccr.name}", page ${P.ccr.p1}.`); else mag('ccr', 'mpush', ['tors']);
    for (const k of ['iv', 'epi', 'lungs', 'vent', 'dec', 'bolus', 'dex', 'bic', 'narcan', 'warm']) need(['pea', 'asys'], 'pea', k);
    { const l = line('pea', /check pulses/i); if (sure(['pea', 'asys'], 'pea', l, 'The pulse check')) on.pea.check = [{ k: 'check', t: l.t.replace(/\.$/, ''), lv: '-', pg: l.pg }]; }
    { const l = line('sugar', /glucometer reading/i); if (sure(['pea', 'asys'], 'sugar', l, 'The reading')) on.sugar.sugar = [{ k: 'sugar', t: l.t.replace(/\.$/, ''), lv: l.s?.lv || 'E', pg: l.pg }]; }
    const every = /every\s*(\d+)\s*-\s*(\d+)\s*min/i.exec(on.pea?.epi?.[0]?.t ?? ''); sure(['pea', 'asys'], 'pea', every, 'How often epi repeats');

    /* a pulse */
    for (const k of ['iv', 'ver', 'pace', 'epd', 'atr', 'ecg']) need(['brady', 'rosc'], 'brady', k);
    const bq = ask('brady', /unstable/i), bUn = line('brady', /^unstable bradycardia/i), tcp = line('brady', /^tcp|set the rate/i), rate = +/(\d+)\s*bpm/i.exec(tcp?.t ?? '')?.[1], ma = +/(\d+)\s*ma\b/i.exec(tcp?.t ?? '')?.[1], eff = ask('brady', /atropine effective/i);
    sure(['brady', 'rosc'], 'brady', bq && bUn && /1 or more/i.test(bUn.t) && kid(bq, /^yes/i).length && kid(bq, /^no/i).length && eff && kid(eff, /^yes/i).length, 'The stable or unstable split'); sure(['brady', 'rosc'], 'brady', rate && ma, 'The pacer setting');
    need(['brady', 'svt', 'afib', 'vt', 'tors', 'rosc'], 'upgrade', 'als');
    const nq = ask('narrow', /all three/i), nNo = kid(nq, /^no/i).find(s => s.q), nYes = kid(nq, /^yes/i).find(s => s.q);
    const play = (list, ok) => seq(list).filter(x => ok.includes(x.k));
    const flow = { bradyBad: play(kid(bq, /^yes/i), ['iv', 'ver', 'pace', 'epd']), bradyOk: play(kid(bq, /^no/i), ['iv', 'atr']), atr2: play(kid(eff, /^yes/i), ['atr'])[0], svtOk: play(kid(nNo, /^yes/i), ['iv', 'vals', 'aden', 'card']), afibOk: play(kid(nNo, /^no/i), ['iv', 'card']), svtBad: play(kid(nYes, /^yes/i), ['iv', 'ver', 'sync']), afibBad: play(kid(nYes, /^no/i), ['mc']) };
    if (sure(['svt', 'afib'], 'narrow', nNo && nYes, 'The stable or unstable split')) { sure(['svt'], 'narrow', flow.svtOk.filter(x => x.k === 'aden').length === 2 && flow.svtOk.some(x => x.k === 'vals') && flow.svtOk.some(x => x.k === 'card') && flow.svtBad.some(x => x.k === 'sync'), 'The regular rhythm side'); sure(['afib'], 'narrow', flow.afibOk.some(x => x.k === 'card') && flow.afibBad.length, 'The irregular rhythm side'); }
    sure(['brady'], 'brady', flow.atr2 && flow.bradyOk.some(x => x.k === 'atr'), 'The atropine side'); need(['svt', 'afib'], 'narrow', 'ecg'); need(['svt', 'afib'], 'narrow', 'iv');
    const wq = ask('wide', /one of the following/i); Object.assign(flow, { vtBad: play(kid(wq, /^yes/i), ['ver', 'sync', 'ainf', 'lido']), vtOk: play(kid(wq, /^no/i), ['ainf', 'lido']) });
    if (sure(['vt', 'rosc'], 'wide', wq, 'The stable or unstable split')) sure(['vt', 'rosc'], 'wide', flow.vtBad.some(x => x.k === 'sync') && flow.vtOk.length > 1, 'The order of treatments');
    for (const k of ['iv', 'ecg', 'ainf', 'adrip', 'ldrip']) need(['vt', 'tors', 'rosc'], 'wide', k);
    for (const list of [flow.svtOk]) { let n = 0; for (const x of list) if (x.k === 'aden') x.k = `ad${++n}`; }

    /* after the pulse is back */
    for (const k of ['prim', 'v1012', 'ecg', 'ainf', 'drip', 'bolus', 'epd', 'o2', 'mc']) need(['rosc'], 'post', k); need(['rosc'], 'vf', 'iv');
    const tq = P.term && line('term', /all of the following are true/i), cq = P.term && line('term', /do not terminate/i), STOP = numbered(tq?.t ?? ''), CONSULT = numbered(cq?.t ?? '');
    sure(['term'], 'term', STOP.length > 2 && CONSULT.some(t => /overdose/i.test(t)), 'The list of what must be true'); { const x = need(['term'], 'term', 'mc'); if (x) x.t = x.t.replace(/\s*with following.*$/i, ''); }

    /* the shelf: what the book gives, and wrong choices worked out from it (twice the dose and so on), so they are never right */
    const am1 = LADDER.vf.flatMap(r => r[1]).find(x => x.k === 'am1'), am2 = LADDER.vf.flatMap(r => r[1]).find(x => x.k === 'am2'), g = (key, k) => on[key]?.[k]?.[0]?.t ?? '', ad = flow.svtOk.filter(x => /^ad\d/.test(x.k));
    const A = { epi: num(g('vf', 'epi')), epd: num(g('post', 'epd'), 'mcg'), am1: num(am1?.t ?? ''), am2: num(am2?.t ?? ''), ainf: num(line('wide', /amiodarone infusion: /i)?.t ?? ''), lido: num(LADDER.vf.flatMap(r => r[1]).find(x => x.k === 'lido')?.t ?? '') ?? num(g('wide', 'lido')), bic: num(g('pea', 'bic')), atr: num(g('brady', 'atr')), ad1: num(ad[0]?.t ?? ''), ad2: num(ad[1]?.t ?? ''), card: num(g('narrow', 'card')), bolus: num(g('pea', 'bolus')), dex: num(g('pea', 'dex'), 'gms?|g'), narcan: num(g('pea', 'narcan')), mpush: num(mpush?.t ?? ''), minf: num(minf?.t ?? '') };
    const over = t => /over\s+(\d+)\s*min/i.exec(t)?.[1], inD5 = t => { const m = /(\d+)\s*(?:ml|cc)(?:\s+bag)?\s+(d5w)/i.exec(t); return m ? `, in ${m[1]} mL ${m[2].toUpperCase()}` : ''; }, speed = t => /\bat (\d+\s*(?:mg|gm|g)\/(?:min|hr))/i.exec(t)?.[1]?.replace(/gm/i, 'g').replace(/\s*(mg|g)\/(min|hr)/i, (_, a, b) => ` ${a.toLowerCase()}/${b.toLowerCase()}`) ?? '';
    const vm = /versed\s*(\d+)\s*mg\s*(iv\/io)[^\d]*(\d+)\s*mg\s*(im\/in)/i.exec(g('brady', 'ver')), maxAtr = /cumulative dose of (\d+)\s*mg/i.exec(flow.atr2?.t ?? '')?.[1], ainfNote = line('wide', /amiodarone infusion: /i)?.t ?? '';
    const rows = [
      ['Epinephrine', '#d8322a', [['epi', A.epi && `${A.epi.s} ${route(g('vf', 'epi'))}`], ['epd', A.epd && `${A.epd.s} of 1:100,000 ${route(g('post', 'epd'))}`], ['xepi', A.epi && `${times(A.epi, .5)} of 1:1,000 IM`]]],
      ['Amiodarone', '#7c5cc4', [['am1', A.am1 && `${A.am1.s} IV/IO`], ['am2', A.am2 && `${A.am2.s} IV/IO`], ['ainf', A.ainf && `${A.ainf.s} infusion${inD5(ainfNote)}`], ['adrip', `Maintenance drip${inD5(g('wide', 'adrip'))}`]]],
      ['Lidocaine', '#1b86c4', [['lido', A.lido && `${A.lido.s} IV/IO`], ['xlido', A.lido && `${times(A.lido, 2)} IV/IO`], ['ldrip', `Maintenance drip, ${speed(g('wide', 'ldrip'))}`]]],
      ['Magnesium', '#13795f', [['mpush', A.mpush && `${A.mpush.s} rapid push`], ['minf', A.minf && `${A.minf.s} over ${over(minf.t)} minutes`], ['mdrip', `Maintenance drip, ${speed(mdrip?.t ?? '')}`]]],
      ['Sodium bicarb', '#5d6b75', [['bic', A.bic && `${A.bic.s} IV/IO`], ['xbic', A.bic && `${times(A.bic, 3)} IV/IO`]]],
      ['Atropine', '#b35c00', [['atr', A.atr && `${A.atr.s} IV/IO`], ['xatr', A.atr && `${maxAtr ? `${maxAtr} mg` : times(A.atr, 4)} IV/IO in one dose`]]],
      ['Adenosine', '#0b7f8c', [['ad1', A.ad1 && `${A.ad1.s} fast push and flush`], ['ad2', A.ad2 && `${A.ad2.s} fast push and flush`], ['xad', A.ad1 && `${A.ad1.s} over 2 minutes`]]],
      ['Cardizem', '#a83279', [['card', A.card && `${A.card.s} over ${over(g('narrow', 'card')) ?? '?'} minutes`], ['xcard', A.card && `${A.card.s} fast push`]]],
      ['Versed', '#c98a00', [['ver', vm && `${vm[1]} mg ${vm[2].toUpperCase()} or ${vm[3]} mg ${vm[4].toUpperCase()}`], ['xver', vm && `${vm[1] * 2} mg ${vm[2].toUpperCase()}`]]],
      ['Fluid', '#2f7fd0', [['bolus', A.bolus && `${A.bolus.s} bolus`], ['xbol', A.bolus && `${times(A.bolus, 4)} wide open`]]],
      ['Dextrose', '#4c7a1f', [['dex', A.dex && `${A.dex.s} of D10 or D50 IV/IO`], ['xdex', 'Oral glucose']]],
      ['Narcan', '#0f2c3d', [['narcan', A.narcan && `${A.narcan.s} ${route(g('pea', 'narcan'))}`], ['xnar', A.narcan && `${times(A.narcan, 3)} in one dose`]]]];
    const MEDS = rows.map(([n, c, l]) => [n, c, l.filter(o => o[1])]).filter(m => m[2].some(o => o[0][0] !== 'x'));
    // A dose that can't be read out of its line is as good as a missing line.
    const USE = { epi: [dead, 'vf'], epd: [['brady', 'rosc'], 'post'], am1: [shk, 'vf'], am2: [shk, 'vf'], ainf: [['vt', 'rosc'], 'wide'], lido: [[...shk, 'vt'], 'vf'], bic: [dead, 'pea'], atr: [['brady'], 'brady'], ad1: [['svt'], 'narrow'], ad2: [['svt'], 'narrow'], card: [['svt', 'afib'], 'narrow'], bolus: [['pea', 'asys', 'rosc'], 'pea'], dex: [['pea', 'asys'], 'pea'], narcan: [['pea', 'asys'], 'pea'], mpush: [['tors'], 'vf'], minf: [['tors'], 'wide'] };
    for (const [k, [rs, key]] of Object.entries(USE)) if (!A[k]) sure(rs, key, false, `The dose of ${WORD[k] ?? k}`); if (!vm) sure(['brady', 'svt', 'vt', 'rosc'], 'brady', false, 'The dose of Versed');
    const top = +/(\d+)\s*-\s*(\d+)/.exec(g('post', 'v1012'))?.[2] || 12;
    const VENTS = [['v302', g('arrest', 'v302')], ['v6s', g('arrest', 'v6s')], ['v1012', g('post', 'v1012')], ['xvent', `${top * 2} breaths a minute`]].filter(v => v[1]);
    const PACES = !rate || !ma ? [['xpace', 'The setting is not in the protocol book in use']] : [['pace', `Rate ${rate}, start at ${ma} mA and go up`], ['xpace', `Rate ${rate - 20}, start at ${ma + 60} mA`], ['xpace2', `Rate ${rate + 20}, stay at ${ma} mA`]];
    const joules = [...new Set([50, 70, 85, 100, 120, 150, 200, ...Object.values(LADDER).flatMap(l => l.map(r => r[0])), ...Object.values(flow).flat().filter(x => x?.k === 'sync').map(x => firstJ(x.t))])].filter(Boolean).sort((a, b) => a - b);

    // Lines of the book that no step uses, for whoever checks the training after a new book.
    const spare = []; for (const p of Object.values(P)) if (['brady', 'ccr', 'narrow', 'pea', 'post', 'vf', 'wide'].includes(p.key)) walk(p.steps, s => { if (!s.q && split(s).every(x => x.k === null)) spare.push({ page: p.p1, name: p.name, t: s.t }); });
    for (const k of Object.keys(bad)) if (!all.includes(k)) delete bad[k];
    return { on, LADDER, flow, MEDS, VENTS, PACES, STOP, CONSULT, A, joules, line, bad, spare, every: every ? [+every[1], +every[2]] : [3, 5], rate, ma, why: { brady: bUn, narrow: nq && { t: nq.t, pg: nq.pg }, wide: wq && { t: wq.t, pg: wq.pg }, regular: nNo && { t: nNo.t, pg: nNo.pg }, stop: tq, consult: cq }, pg: k => P[k]?.p1 ?? 0 };
  }
  const WORD = { cpr: 'CPR', check: 'the pulse and rhythm check', v302: 'breaths with compressions', v6s: 'breaths with an airway in', igel: 'the i-gel', als: 'asking for ALS', nrb: 'oxygen', iv: 'IV access', epi: 'epinephrine', epd: 'push-dose epinephrine', am1: 'the first amiodarone', am2: 'the second amiodarone', ainf: 'the amiodarone infusion', adrip: 'the amiodarone drip', lido: 'lidocaine', ldrip: 'the lidocaine drip', mpush: 'magnesium', minf: 'magnesium', mdrip: 'the magnesium drip', bic: 'sodium bicarb', atr: 'atropine', ad1: 'the first adenosine', ad2: 'the second adenosine', card: 'Cardizem', ver: 'Versed', bolus: 'the fluid bolus', dex: 'dextrose', narcan: 'Narcan', lungs: 'lung sounds', vent: 'ventilation', dec: 'chest decompression', warm: 'warming', pace: 'pacing', ecg: 'the 12 lead', prim: 'the primary assessment', v1012: 'the breathing rate', drip: 'the maintenance drip', o2: 'oxygen', mc: 'Medical Control' };

  /* mega codes: made by admins, saved in the library as a scenario */
  const txt = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n), pick = (v, o, z) => Object.hasOwn(o, String(v)) ? String(v) : z, MOST = { shock: 9, still: 8, live: 9 };
  function tidy(m) {
    const kg = Math.round(Number(m?.pt?.kg)), st = (Array.isArray(m?.st) ? m.st : []).slice(0, 12).filter(s => Object.hasOwn(RHYTHMS, String(s?.r))).map(s => { const k = RHYTHMS[s.r][1], n = Math.round(Number(s.after)); return { r: s.r, ...MOST[k] ? { after: n >= 1 ? Math.min(n, MOST[k]) : 1 } : {}, ...k === 'still' ? { cause: pick(s.cause, CAUSES, 'vol') } : {}, ...k === 'live' ? { bad: Number(s.bad) ? 1 : 0 } : {}, ...k === 'post' ? { prob: pick(s.prob, PROBS, 'none') } : {} }; });
    return { lv: m?.lv === 'E' ? 'E' : 'P', pt: { who: txt(m?.pt?.who, 60), kg: kg >= 30 && kg <= 200 ? kg : 80, wit: Number(m?.pt?.wit) ? 1 : 0, story: txt(m?.pt?.story, 300) }, st };
  }
  function gaps(m, name) {
    const p = [], s = m.st, K = s.map(x => RHYTHMS[x.r][1]);
    if (!txt(name, 80)) p.push('Give it a name.'); if (!m.pt.who.trim()) p.push('Say who the patient is.'); if (!s.length) p.push('Add at least one rhythm.');
    s.forEach((x, i) => {
      if (i && s[i - 1].r === x.r) p.push(`${RHYTHMS[x.r][0]} is in there twice in a row. Join them.`);
      if (K[i] === 'talk' && i < s.length - 1) p.push('"20 minutes, no pulse" has to be the last part.'); if (K[i] === 'talk' && K[i - 1] !== 'still') p.push('"20 minutes, no pulse" comes after PEA or asystole.');
      if (m.lv === 'E' && K[i] === 'talk') p.push('Stopping is a paramedic decision. End an EMT code with "Pulse is back".');
      if (m.lv === 'E' && K[i] === 'still' && !['oxy', 'tox', 'cold'].includes(x.cause)) p.push(`An EMT can't treat "${CAUSES[x.cause][0]}". Pick low oxygen, overdose or hypothermia.`);
    });
    if (s.length && !['post', 'talk'].includes(K.at(-1))) p.push('End with "Pulse is back" or "20 minutes, no pulse".'); return [...new Set(p)];
  }
  // Why a mega code can't be played with the book as it is now: the reasons of every rhythm in it.
  const blocked = (m, bad) => [...new Set(m.st.flatMap(s => bad[s.r] ?? []))];
  return { RHYTHMS, CAUSES, PROBS, PAGES, wants, read, tidy, gaps, blocked };
})();
