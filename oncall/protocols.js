{
// The protocol archive (Joey 2026-12-25): "upload all protocols PDF and use it as the main overall reference for the sim. I should be
// able to upload updates to this archive which should update protocol decision trees within the game automatically."
// This page lists every PDF in the archive, the decision tree read from each protocol page, and what the game uses right now.
// The hub opens it in a frame. It talks to /store/protocols with the admin's own sign-in; nothing medical is written here.
const $ = i => document.getElementById(i), esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const MARK = { E: ['e', 'EMT'], P: ['p', 'Paramedic'], CP: ['cp', 'Charge paramedic'], CM: ['cm', 'Community paramedic'], CR: ['cr', 'Credentialed only'] };
const KIND = { protocol: 'Protocol', procedure: 'Procedure', policy: 'Policy', reference: 'Reference' };
const day = iso => iso ? new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '';
const size = n => n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB';
const pgs = (a, b) => a === b ? `page ${a}` : `pages ${a} to ${b}`, n = (k, one, many = one + 's') => `${k} ${k === 1 ? one : many}`;
const badge = lv => MARK[lv] ? `<b class="lv ${MARK[lv][0]}">${lv}<span class="sr"> ${MARK[lv][1]}</span></b>` : '';
let S = null, D = null, q = '', f = 'all', old = false, busy = false, up = null, poll = 0, top = 0, dz = false, want = 0; const ad = new Set();

/* talking with the hub */
async function api(path, body) {
  const r = await fetch('/store/protocols' + path, { method: body === undefined ? 'GET' : 'POST', credentials: 'same-origin', headers: { 'x-requested-with': 'bps', ...body === undefined ? {} : { 'content-type': 'application/json' } }, body: body === undefined ? undefined : JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(r.status === 401 ? 'You are signed out. Sign in to the hub again, then reopen Protocols.' : j.error || 'That did not work. Try again.'), { status: r.status });
  return j;
}
// A file goes up as it is, with a progress number for a big PDF.
const send = (path, data, type, onp) => new Promise((ok, no) => {
  const x = new XMLHttpRequest();
  x.open('POST', '/store/protocols' + path); x.setRequestHeader('x-requested-with', 'bps'); x.setRequestHeader('content-type', type);
  x.upload.onprogress = e => { if (e.lengthComputable) onp?.(e.loaded / e.total); };
  x.onload = () => { let j = {}; try { j = JSON.parse(x.responseText); } catch {} x.status < 300 ? ok(j) : no(Object.assign(new Error(j.error || 'The upload did not go through. Try again.'), { status: x.status })); };
  x.onerror = () => no(new Error('The upload was cut off. Check the connection and try again.'));
  x.send(data);
});
let timer; const say = (t, bad) => { clearTimeout(timer); $('msg').textContent = t; $('msg').hidden = false; $('msg').style.background = bad ? '#a3211a' : ''; timer = setTimeout(() => $('msg').hidden = true, bad ? 9000 : 3200); };
const dlg = h => { $('dlg').innerHTML = h; $('dlg').showModal(); }, shut = () => $('dlg').close();
// One change at a time: the server answers with the new state (and the open protocol when it changed).
async function act(path, body, done) {
  if (busy) return; busy = true;
  try { const o = await api(path, body); take(o); if (D && !o.detail) await openItem(D.item.id, true); done?.(o); } catch (e) { say(e.message, true); if (e.status === 409 || e.status === 404) { await load().catch(() => {}); if (D) await openItem(D.item.id, true); } }
  busy = false; draw();
}
function take(o) { const { detail, ...rest } = o; S = { ...S, ...rest }; if (detail) D = detail; clearTimeout(poll); if (S.reading) poll = setTimeout(tick, 3000); }
const load = async () => take(await api(''));
// While Claude reads, the list refreshes by itself. An open protocol is left alone, so its PDF does not reload.
const tick = () => load().then(() => { if (!D && !busy && !$('dlg').open) draw(); }, () => { poll = setTimeout(tick, 6000); });
async function openItem(id, keep) { try { D = await api('/item?id=' + id); if (!keep) { old = false; top = scrollY; } } catch (e) { D = null; say(e.message, true); } }

/* adding files: PDFs, and reading files made for a PDF in the Claude project */
const sha = async buf => crypto.subtle ? [...new Uint8Array(await crypto.subtle.digest('SHA-256', buf))].map(b => b.toString(16).padStart(2, '0')).join('') : '';
async function add(files) {
  if (busy || !files.length) return; busy = true; D = null;
  const pdfs = [], reads = [], bad = [];
  for (const file of files) {
    if (/\.pdf$/i.test(file.name) || file.type === 'application/pdf') { if (file.size > S.max) bad.push(`${file.name} is over ${Math.round(S.max / 1048576)} MB. Split it in two and add both parts.`); else pdfs.push(file); }
    else { let o = null; try { o = JSON.parse(await file.text()); } catch {} o && typeof o.sha === 'string' && Array.isArray(o.items) ? reads.push({ file, o }) : bad.push(`${file.name} is not a PDF or a reading file.`); }
  }
  let added = 0, read = null;
  try {
    for (const file of pdfs) {
      const buf = await file.arrayBuffer(), mine = await sha(buf), has = mine ? reads.some(r => r.o.sha === mine) : reads.length > 0;
      up = { name: file.name, part: 0 }; draw();
      try { take(await send(`/upload?name=${encodeURIComponent(file.name)}${has ? '&hold=1' : ''}`, buf, 'application/pdf', p => { up.part = p; bar(); })); added++; }
      catch (e) { if (!(e.status === 409 && has)) bad.push(e.message); }   // already in the archive is fine when its reading file comes along
    }
    for (const r of reads) { up = { name: r.file.name, part: 1 }; draw(); try { const o = await send('/import', await r.file.arrayBuffer(), 'application/json'); take(o); read = o.count; } catch (e) { bad.push(e.message); } }
  } finally { up = null; busy = false; $('pick').value = ''; }
  if (!pdfs.length && !reads.length && !bad.length) return draw();
  await load().catch(() => {}); draw();
  if (bad.length) return dlg(`<h2>${added || read ? 'Some of it was added' : 'Not added'}</h2><ul>${bad.map(b => `<li>${esc(b)}</li>`).join('')}</ul><button data-x>Close</button>`);
  say(read ? `Read: ${n(read.new, 'new protocol')}, ${read.changed} changed, ${read.same + read.live} with nothing to review.` : added === 1 ? 'Saved in the archive.' : `${added} PDFs saved in the archive.`);
}
const bar = () => { const b = document.querySelector('#upbar i'); if (b && up) b.style.width = Math.round(up.part * 100) + '%'; };

/* the first screen: what is waiting, the files, the settings, every protocol */
const where = v => v ? `${S.docs.find(d => d.id === v.doc)?.name ?? 'a PDF that was removed'}, ${pgs(v.p1, v.p2)}` : '';
const pill = i => i.off ? '<span class="pl off">Retired</span>' : `${i.draft ? `<span class="pl wait">${i.draft.fresh ? 'New, waiting' : 'Change waiting'}</span>${i.draft.flags ? `<span class="pl chk">${i.draft.flags} to check</span>` : ''}` : ''}${i.from !== 'none' && !i.draft ? '<span class="pl live">In use</span>' : ''}`;
const FILT = { all: () => true, wait: i => i.draft && !i.off, check: i => i.draft?.flags && !i.off, live: i => i.from !== 'none' && !i.off, off: i => i.off };
function docRow(d) {
  const p = d.prog || {}, c = p.count, fail = p.failed ?? [], long = d.pages > S.autoPages;
  let st = '', btn = '';
  if (d.state === 'reading') {
    const items = p.items ?? [], done = items.filter(x => x.out || x.why).length, part = p.step === 'map' ? p.done / Math.max(1, p.of) * .15 : items.length ? .15 + .85 * done / items.length : 0;
    st = `<p class="st">${p.step === 'read' ? `Claude is reading: ${done} of ${n(items.length, 'protocol')} done.` : 'Claude is finding the protocols in it.'} You can leave this page; it carries on.</p><div class="prog"><i style="width:${Math.round(part * 100)}%"></i></div>`;
    btn = `<button data-stop="${d.id}">Stop</button>`;
  } else if (d.state === 'read') {
    st = `<p class="st ok">Read by ${esc(d.reader || 'Claude')}${c ? `: ${n(c.new, 'new protocol')}, ${c.changed} changed, ${c.same + c.live} with nothing to review` : ''}.${p.skipped ? ` ${n(p.skipped, 'page')} had no protocol on ${p.skipped === 1 ? 'it' : 'them'} (covers, contents, blank pages).` : ''}</p>${fail.length ? `<p class="st bad">${n(fail.length, 'protocol')} could not be read: ${fail.map(x => `${esc(x.title)} (${pgs(x.p1, x.p2)}): ${esc(x.why)}`).join(' ')}</p>` : ''}`;
    btn = S.claude ? fail.length ? `<button data-read="${d.id}">Read those again</button>` : `<button data-read="${d.id}" data-again="1" ${long ? `data-long="${d.pages}"` : ''}>Read again with Claude</button>` : '';
  } else if (d.state === 'failed') {
    st = `<p class="st bad">${esc(d.note || 'Reading stopped.')}</p>`; btn = S.claude ? `<button data-read="${d.id}" class="go">Read again</button>` : '';
  } else if (p.items) {
    // Stop was pressed: what was read is kept, and Read carries on from there.
    const done = p.items.filter(x => x.out || x.why).length;
    st = `<p class="st">Reading was stopped. ${done} of ${n(p.items.length, 'protocol')} ${done === 1 ? 'was' : 'were'} read.</p>`; btn = S.claude ? `<button data-read="${d.id}">Carry on reading</button>` : '';
  } else {
    st = `<p class="st">Not read yet. ${S.claude ? long ? 'It is a long file, so Claude waits for you to press Read. If a reading file was made for this PDF, add that instead.' : '' : 'Claude is not connected to the hub, so add the reading file that was made for this PDF.'}</p>`;
    btn = `${S.claude ? `<button data-read="${d.id}" ${long ? `data-long="${d.pages}"` : ''}>Read with Claude</button>` : ''}<button data-pick>Add its reading file</button>`;
  }
  return `<div class="doc"><div><h3>${esc(d.name)}</h3><small>${n(d.pages, 'page')}, ${size(d.size)}. Added ${day(d.at)}${d.by ? ` by ${esc(d.by)}` : ''}.</small>${st}</div><div class="row">${btn}<a class="bt" href="/store/protocols/pdf?doc=${d.id}" target="_blank" rel="noopener">Open</a><button data-gone="${d.id}">Remove</button></div></div>`;
}
/* scenarios tied to the protocols: a step that came from a protocol line, when the line in use says something else now */
const lvFor = lv => lv === 'P' || MARK[lv] && lv !== 'E' && S.cp === 'als' ? 'P' : '';   // who a step from this line is for: paramedics only, or everyone
const part = (tag, text, cls = '') => `<p class="cgl ${cls}"><i>${tag}</i><span>${text}</span></p>`;
const under = l => l.under ? `<small>Under "${esc(l.under.t)}"${l.under.label ? `, ${esc(l.under.label)}` : ''}</small>` : '';
const lineOf = l => `${badge(l.lv)}${esc(l.t)}${l.sev ? ` <i class="tg">${esc(l.sev.join(', '))} only</i>` : ''}${under(l)}`;
function stepCard(c, s) {
  const btn = (act, text, cls = '') => `<button ${cls ? `class="${cls}"` : ''} data-fix="${act}" data-call="${c.id}" data-steps="${esc(s.id)}">${text}</button>`;
  const mine = part('Your step', `${s.lv === 'P' ? badge('P') : ''}${esc(s.mine || 'No words yet')}${s.arm ? `<small>In the scenario under "${esc(s.arm)}"</small>` : ''}`);
  if (s.k === 'gone') return `<div class="cg gone">${mine}${s.was ? part('The line was', lineOf(s.was)) : ''}${part('Now', s.retired ? 'This protocol was retired, so none of its lines are in use.' : 'This line is no longer on the page.', 'now')}
    <div class="row">${btn('keep', 'Keep my step')}</div><small>The step stays in the scenario as you wrote it, no longer tied to a line. To take it out, open the scenario.</small></div>`;
  if (s.k === 'moved') return `<div class="cg">${mine}${part('The line was', lineOf(s.was))}${part('It moved', lineOf(s.now), 'now')}
    <div class="row">${btn('keep', 'Keep my step where it is')}</div><small>The words are the same. If the step should move too, open the scenario and move it.</small></div>`;
  const lv = lvFor(s.now.lv), turn = lvFor(s.was.lv) !== lv;
  return `<div class="cg">${mine}${part('The line was', lineOf(s.was))}${part('The line is now', lineOf(s.now), 'now')}
    ${s.take && turn ? `<small>With the new line the step is for ${lv === 'P' ? 'paramedics only' : 'everyone, EMTs too'}.</small>` : ''}${s.moved ? '<small>The line also moved. If the step should move too, open the scenario and move it.</small>' : ''}
    <div class="row">${s.take ? btn('take', 'Use the new line', 'go') : ''}${btn('keep', 'Keep my step')}</div>${s.take ? '' : '<small>The new line cannot go in as it stands. Open the scenario to write the step again, or keep it.</small>'}</div>`;
}
function callCard(c) {
  if (c.err) return `<div class="cs" id="cs-${c.id}"><div class="row sp"><h3>${esc(c.name)}</h3>${parent === self ? '' : `<div class="row"><button data-opencall="${c.id}">Open the scenario</button></div>`}</div><p class="st bad">This scenario could not be compared with the protocols, so a change to one of its lines is not shown here.</p></div>`;
  const can = c.protos.flatMap(p => p.steps).filter(s => s.take).map(s => s.id);
  return `<div class="cs" id="cs-${c.id}"><div class="row sp"><h3>${esc(c.name)} <small>${c.n} to look at</small></h3><div class="row">${can.length > 1 ? `<button data-fix="take" data-call="${c.id}" data-steps="${esc(can.join(','))}">Use all ${can.length} new lines</button>` : ''}${parent === self ? '' : `<button data-opencall="${c.id}">Open the scenario</button>`}</div></div>
    ${c.protos.map(p => { const k = `${c.id}|${p.item}`; return `<h4>From <button class="ln" data-item="${p.item}">${esc(p.name)}</button>${p.off ? ' (retired)' : ''}</h4>${p.steps.map(s => stepCard(c, s)).join('')}
      ${p.added.length ? `<details class="cga" data-ad="${k}" ${ad.has(k) ? 'open' : ''}><summary>${n(p.added.length, 'line')} on this protocol ${p.added.length === 1 ? 'is' : 'are'} new since this scenario was written</summary><ul>${p.added.map(l => `<li>${lineOf(l)}</li>`).join('')}</ul>
        <div class="row"><button data-fix="seen" data-call="${c.id}" data-of="${p.item}" ${p.steps.length ? 'disabled' : ''}>I have seen them</button></div>${p.steps.length ? '<small>Choose for the changed lines above first.</small>' : '<small>To put one in the scenario, open the scenario and add it from Protocols.</small>'}</details>` : ''}`; }).join('')}</div>`;
}
function home() {
  const live = S.items.filter(FILT.live), wait = S.items.filter(FILT.wait), check = wait.filter(i => i.draft.flags), ready = wait.length - check.length, chg = wait.filter(i => !i.draft.flags && !i.draft.fresh).length;
  const calls = S.calls ?? [];
  $('who').textContent = `${n(live.length, 'protocol')} in use${wait.length ? `, ${wait.length} waiting for you` : ''}${calls.length ? `, ${n(calls.length, 'scenario')} to look at` : ''}`;
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean), list = S.items.filter(i => FILT[f](i) && words.every(w => `${i.name} ${i.sec} ${KIND[i.kind]}`.toLowerCase().includes(w)));
  // Sections in the order of the book, protocols in page order inside a section.
  const at = i => { const v = i.live ?? i.draft; return v ? v.doc * 1e5 + v.p1 : 0; }, secs = new Map();
  for (const i of list) { const k = i.sec || (i.from === 'picture' && !i.draft ? 'Typed in from pictures' : 'No section'); secs.set(k, [...secs.get(k) ?? [], i]); }
  const groups = [...secs].map(([k, l]) => [k, l.sort((a, b) => at(a) - at(b) || a.name.localeCompare(b.name))]).sort((a, b) => Math.min(...a[1].map(at)) - Math.min(...b[1].map(at)));
  const count = k => S.items.filter(FILT[k]).length, cl = S.clashes, open = cl.filter(c => !c.answer).length;
  return `${up ? `<section class="card"><h2>Adding ${esc(up.name)}</h2><div class="prog" id="upbar"><i style="width:${Math.round(up.part * 100)}%"></i></div></section>` : ''}
  ${wait.length ? `<section class="card hot"><h2>${wait.length} waiting for you</h2><p>${ready ? `${ready} ${ready === 1 ? 'has' : 'have'} nothing to check${chg && chg < ready ? ` (${ready - chg} new, ${chg} that change a protocol the game uses now)` : chg ? ` (${chg === 1 ? 'it changes' : 'they change'} what the game uses now)` : ''}.` : ''} ${check.length ? `${check.length} ${check.length === 1 ? 'has a line' : 'have lines'} to check against the page before ${check.length === 1 ? 'it' : 'they'} can go live.` : ''} The game keeps using what it has until you make a protocol live.</p><div class="row">${ready ? `<button class="go" data-all="${ready}">Make ${ready === wait.length && ready > 1 ? 'all ' : ''}${ready} live</button>` : ''}${check.length ? `<button data-f="check">Show the ${check.length} to check</button>` : ''}<button data-f="wait">Show what is waiting</button></div></section>` : ''}
  ${calls.length ? `<section class="card hot" id="calls"><h2>${n(calls.length, 'scenario')} to look at</h2><p>${calls.length === 1 ? 'This scenario has' : 'These scenarios have'} steps that came from a protocol line, and the line has changed since the step was written. Take the new line or keep your step. Guards get the scenario as it is until you choose.</p>${calls.map(callCard).join('')}</section>` : ''}
  <section class="card"><div class="row sp"><h2>Files</h2><button data-pick>Add files</button></div>${S.docs.length ? S.docs.map(docRow).join('') : `<p>No PDFs yet. Add your protocol PDF. If a reading file was made for it in the Claude project, choose both files together and the protocols are filed in a second.</p>`}</section>
  <section class="card"><h2>Settings</h2><div class="sets">
    <fieldset><legend>After a PDF is read</legend><div class="seg"><button data-set="auto" data-v="" aria-pressed="${!S.auto}">Wait for my OK</button><button data-set="auto" data-v="1" aria-pressed="${S.auto}">Go live right away</button></div><small>A protocol with a line to check always waits for you.</small></fieldset>
    <fieldset><legend>Charge paramedic (CP) steps in the scenario maker</legend><div class="seg">${[['show', 'Show only'], ['als', 'Count as paramedic'], ['hide', 'Hide']].map(([k, t]) => `<button data-set="cp" data-v="${k}" aria-pressed="${S.cp === k}">${t}</button>`).join('')}</div><small>${{ show: 'They are listed with a blue CP mark and cannot be added as a required step.', als: 'They are added like green P steps: required on paramedic runs only.', hide: 'They are left out of the scenario maker. This page still shows them.' }[S.cp]}</small></fieldset></div></section>
  ${cl.length ? `<section class="card"><details id="dz" ${dz ? 'open' : ''}><summary>Same drug, different doses (${cl.length})${open < cl.length ? `, ${cl.length - open} answered` : ''}</summary><p>Most of the time this is right: a different dose for a different problem. They are listed so a misprint is easy to spot. An answer is added to the notes of those protocols in the scenario maker. It changes no step.</p>${cl.map(clash).join('')}</details></section>` : ''}
  <section class="card"><h2>Protocols</h2><div class="find"><input type="search" id="q" placeholder="Find a protocol" aria-label="Find a protocol" value="${esc(q)}"><div class="seg">${[['all', 'All'], ['wait', 'Waiting'], ['check', 'To check'], ['live', 'In use'], ['off', 'Retired']].filter(([k]) => k === 'all' || count(k) || f === k).map(([k, t]) => `<button data-f="${k}" aria-pressed="${f === k}">${t} ${count(k)}</button>`).join('')}</div></div>
  <div id="list">${groups.length ? groups.map(([k, l]) => `<h3 class="sec">${esc(k)} <small>${l.length}</small></h3>${l.map(i => { const v = i.draft ?? i.live; return `<button class="it" data-item="${i.id}"><span><b>${esc(i.name)}</b><small>${KIND[i.kind]}${v ? `, ${pgs(v.p1, v.p2)}` : ''}${i.from === 'picture' ? i.draft ? '. Now in use: the chart typed in from a picture' : ', typed in from a picture' : ''}</small></span><span class="pls">${pill(i)}</span></button>`; }).join('')}`).join('') : `<p>${S.items.length ? 'Nothing matches.' : 'No protocols yet.'}</p>`}</div></section>`;
}
function clash(c) {
  return `<div class="cl"><h3>${esc(c.drug)}${c.route ? `, ${esc(c.route)}` : ''} <small>${c.pedi ? 'children' : 'adults'}</small></h3><ul>${c.at.map(e => `<li><button class="ln" data-item="${e.item}">${esc(e.name)}</button>: <b>${e.doses.map(esc).join(' or ')}</b> <small>${pgs(Math.min(...e.pages), Math.max(...e.pages))}</small></li>`).join('')}</ul>
  ${c.answer ? `<p class="st ok">${c.answer === 'both' ? 'Each is right for its own protocol' : `One of them is wrong: ${esc(c.note)}`}${c.by ? ` (${esc(c.by)}, ${day(c.when)})` : ''}. <button class="ln" data-clash="${c.key}" data-v="">Change</button></p>` : `<div class="row"><button data-clash="${c.key}" data-v="both">These are right</button><button data-wrong="${c.key}">One of them is wrong</button></div>`}</div>`;
}

/* one protocol: the tree as it was read, beside the page it came from */
function tree(list, o) {
  return `<ol class="tr">${list.map(s => {
    const was = o.changed?.get(s.id), fresh = o.added?.has(s.id), told = was && (was.was.t !== s.t || (was.was.lv || '') !== (s.lv || ''));
    return `<li class="${s.q ? 'q' : ''}${fresh ? ' new' : was ? ' chg' : ''}"><div class="step">${badge(s.lv)}<span>${esc(s.t)}${s.sev ? ` <i class="tg">${esc(s.sev.join(', '))} only</i>` : ''}${o.multi && s.pg ? ` <i class="tg">p. ${s.pg}</i>` : ''}${fresh ? ' <i class="tg n">New</i>' : was ? ` <i class="tg c">${told ? 'Changed' : 'Moved'}</i>` : ''}${s.by ? ` <i class="tg">typed in by ${esc(s.by)}</i>` : ''}${o.uses?.has(s.id) ? ` <i class="tg u">in ${n(o.uses.get(s.id).length, 'scenario')}</i>` : ''}${told ? `<small class="was">Was: ${badge(was.was.lv)}${esc(was.was.t)}</small>` : ''}</span>${o.edit ? `<button class="ed" data-edit="${s.id}">Fix</button>` : ''}</div>${(s.kids ?? []).map(k => `<div class="br">${k.label && k.label !== 'Then' ? `<em>${esc(k.label)}</em>` : ''}${tree(k.steps, o)}</div>`).join('')}</li>`;
  }).join('')}</ol>`;
}
const flat = (l, out = []) => { for (const s of l) { out.push(s); for (const k of s.kids ?? []) flat(k.steps, out); } return out; };
function flag(fl, i, ver) {
  const body = fl.k === 'unclear' ? `<b>The reader was not sure about this. Look at the page.</b><ul>${fl.t.map(t => `<li>${esc(t)}</li>`).join('')}</ul>`
    : fl.k === 'num' ? `<b>Numbers to check against the page.</b> Two reads of the page did not agree on these.<ul>${fl.only?.length ? `<li>In the steps, but not found by the second read: ${fl.only.map(esc).join(', ')}</li>` : ''}${(fl.missed ?? []).map(m => `<li>On the page, but not in the steps: <b>${esc(m.value)}</b> ${esc(m.about)} (page ${m.pg})</li>`).join('')}</ul>`
    : fl.k === 'empty' ? '<b>No steps were found on this page.</b> Look at the page: if it has a flowchart, read the PDF again or fix the lines by hand.'
    : `<b>Only the pages up to page ${fl.read} were read.</b> This protocol runs to page ${fl.to}. Check the rest against the PDF.`;
  return `<div class="fl ${fl.ok ? 'done' : ''}">${body}${fl.ok ? `<p class="st ok">Checked by ${esc(fl.ok.by)}, ${day(fl.ok.at)}. <button class="ln" data-flag="${i}" data-ver="${ver}" data-ok="">Not checked after all</button></p>` : `<div class="row"><button class="go" data-flag="${i}" data-ver="${ver}" data-ok="1">I checked the page</button></div>`}</div>`;
}
function item() {
  const it = D.item, dr = D.draft, see = dr && !old ? dr : D.now, body = see?.body, src = see?.src, df = dr && !old ? dr.diff : null;
  $('who').textContent = `${KIND[it.kind]}${it.sec ? `, ${it.sec}` : ''}`;
  const uses = new Map(); for (const u of D.used) for (const id of u.steps) uses.set(id, [...uses.get(id) ?? [], u.name]);
  const o = { multi: src && src.p2 > src.p1, edit: !!dr && !old, uses, ...df && !df.fresh ? { added: new Set(df.added), changed: new Map(df.changed.map(c => [c.id, c])) } : {} };
  const open = dr ? dr.flags.filter(x => !x.ok).length : 0, lost = df ? df.removed.filter(r => uses.has(r.id)) : [];
  // Lines of the boxes around the steps (history, indications, who may do it) that differ from the version in use.
  const bx = df && !df.fresh && df.boxes ? df.boxes : { added: [], removed: [] }, bxNew = new Set(bx.added), bxN = bx.added.length + bx.removed.length;
  const page = src ? `<div class="pdf"><div class="row sp"><b>${esc(src.name)}, ${pgs(src.p1, src.p2)}</b><a class="bt" href="/store/protocols/pdf?doc=${src.doc}&from=${src.p1}&to=${src.p2}" target="_blank" rel="noopener">Open the page</a></div><iframe title="The PDF page" src="/store/protocols/pdf?doc=${src.doc}&from=${src.p1}&to=${src.p2}#navpanes=0&view=FitH" loading="lazy"></iframe></div>`
    : D.now?.img ? `<div class="pdf"><b>The picture this chart was typed in from</b><img src="/store/medtrain/charts/${esc(D.now.img)}" alt="${esc(it.name)} chart"></div>` : '';
  return [src ? `${src.doc}.${src.p1}.${src.p2}` : D.now?.img || '', page, `<div class="row sp back"><button data-back>Back to all protocols</button><div class="row">${it.off ? '<span class="pl off">Retired</span><button data-retire="">Bring it back</button>' : D.now ? '<button data-retire="1">Retire</button>' : ''}</div></div>
  <h2>${esc(body?.name || it.name)}</h2>
  ${dr && D.now ? `<div class="seg"><button data-old="" aria-pressed="${!old}">Waiting version</button><button data-old="1" aria-pressed="${old}">In use now</button></div>` : ''}
  <p class="from">${src ? `${old || !dr ? 'In use' : 'Read'} from ${esc(src.name)}, ${pgs(src.p1, src.p2)}. Read by ${esc(src.reader || 'Claude')}${src.liveAt ? `, live since ${day(src.liveAt)}${src.liveBy ? ` (${esc(src.liveBy)})` : ''}` : `, ${day(src.at)}`}.` : 'Typed in from the picture of the page. No PDF version yet.'}${body?.revised ? ` Revision on the page: ${esc(body.revised)}.` : ''}${src ? ` <a class="opn" href="/store/protocols/pdf?doc=${src.doc}&from=${src.p1}&to=${src.p2}" target="_blank" rel="noopener">Open the page</a>` : ''}</p>
  ${dr && !old ? `<div class="card hot"><h3>${df.fresh ? 'New protocol, waiting for you' : df.n ? `${n(df.n, 'change')} from what the game uses now` : 'Same as what the game uses now'}</h3>
    ${df.fresh ? '' : `<p>${[df.added.length && `${n(df.added.length, 'new line')}`, df.changed.length && `${df.changed.length} changed or moved`, df.removed.length && `${df.removed.length} no longer on the page`, df.notes.added.length + df.notes.removed.length && `${df.notes.added.length + df.notes.removed.length} notes differ`, bxN && `${n(bxN, 'line')} in the boxes differ${bxN === 1 ? 's' : ''}`, df.meds.length && `${n(df.meds.length, 'dose')} changed`].filter(Boolean).join(', ') || 'Nothing to review'}.${D.now && !D.now.src ? ' The version in use was typed in from a picture, so wording differences are expected.' : ''}</p>`}
    ${df.meds.length ? `<ul>${df.meds.map(m => `<li><b>${esc(m.name)}</b>${m.route ? ` ${esc(m.route)}` : ''}${m.who ? `, ${esc(m.who)}` : ''}: was ${m.was.length ? m.was.map(esc).join(' or ') : 'not listed'}, now <b>${m.now.length ? m.now.map(esc).join(' or ') : 'not listed'}</b></li>`).join('')}</ul>` : ''}
    ${lost.length ? `<p class="st bad">A scenario uses ${lost.length === 1 ? 'a line that is' : 'lines that are'} no longer on the page: ${lost.map(r => `"${esc(r.t)}" (${uses.get(r.id).map(esc).join(', ')})`).join('; ')}. Once this version is live, the scenario is listed on the first screen for you to decide.</p>` : ''}
    ${dr.flags.map((x, i) => flag(x, i, dr.src.ver)).join('')}
    <div class="row"><button class="go" data-live="${dr.src.ver}" ${open ? 'disabled' : ''}>Make it live</button>${df.fresh ? '<button data-same>It replaces another protocol</button>' : ''}<button data-drop="${dr.src.ver}">Drop this version</button></div>${open ? '<small>Check the marked lines against the page first.</small>' : ''}</div>` : ''}
  ${body ? `${(body.boxes ?? []).length ? `<div class="boxes">${body.boxes.map(b => `<div><h3>${esc(b.t)}</h3><ul>${b.items.map(x => `<li${bxNew.has(`${b.t}: ${x}`) ? ' class="new"' : ''}>${esc(x)}</li>`).join('')}</ul></div>`).join('')}</div>` : ''}
  ${body.steps.length ? `<h3>Steps</h3><p class="key">${[...new Set(['E', 'P', ...flat(body.steps).map(s => s.lv).filter(k => MARK[k])])].map(k => `<span>${badge(k)}${MARK[k][1]}</span>`).join('')}</p><p class="from">A line with no mark has none on the page.${o.edit ? ' Fix corrects a line by hand against the page.' : ''}</p>${tree(body.steps, o)}` : '<p>This page has no steps. It is kept as a reference.</p>'}
  ${df?.removed.length ? `<h3>No longer on the page</h3><ul class="gone">${df.removed.map(r => `<li>${badge(r.lv)}${esc(r.t)}</li>`).join('')}</ul>` : ''}
  ${df && !df.fresh && bx.removed.length + df.notes.removed.length ? `<h3>Box lines and notes no longer on the page</h3><ul class="gone">${[...bx.removed, ...df.notes.removed].map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
  ${body.notes.length || D.pins.length ? `<h3>Pearls and notes</h3><ul class="notes">${body.notes.map(x => `<li class="${df && !df.fresh && df.notes.added.includes(x) ? 'new' : ''}">${esc(x)}</li>`).join('')}${D.pins.map(x => `<li class="pin">${esc(x)}</li>`).join('')}</ul>` : ''}
  ${(body.meds ?? []).length ? `<h3>Doses on this page</h3><div class="scroll"><table><thead><tr><th>Drug</th><th>Dose</th><th>Route</th><th>For</th><th>Who gives it</th></tr></thead><tbody>${body.meds.map(m => `<tr><td>${esc(m.drug)}${m.gen && m.gen !== m.drug.toLowerCase() ? `<small> ${esc(m.gen)}</small>` : ''}</td><td><b>${esc(m.dose)}</b></td><td>${esc(m.route)}</td><td>${esc([m.who, m.when].filter(Boolean).join(': '))}</td><td>${badge(m.lv)}</td></tr>`).join('')}</tbody></table></div>` : ''}` : '<p>Nothing is in use for this protocol.</p>'}
  ${D.used.length ? `<h3>Used in scenarios</h3><p>${D.used.map(u => `${esc(u.name)} (${n(u.steps.length, 'line')})`).join(', ')}</p>` : ''}
  ${D.history.length > 1 ? `<h3>Earlier versions</h3><ul class="notes">${D.history.map(h => `<li>${h.state === 'live' ? 'In use now' : 'Replaced'}: ${esc(h.name)}, ${pgs(h.p1, h.p2)}, live ${day(h.liveAt)}${h.liveBy ? ` (${esc(h.liveBy)})` : ''}</li>`).join('')}</ul>` : ''}
  `];
}
function draw() {
  if (!S) return;
  if (D) {
    const [key, page, read] = item(), two = $('main').querySelector('.two');
    if (two?.dataset.k === key) two.querySelector('.read').innerHTML = read;
    else $('main').innerHTML = `<div class="two" data-k="${esc(key)}"><div class="read">${read}</div>${page}</div>`;
    return;
  }
  const id = document.activeElement?.id, at = id === 'q' ? [$('q').selectionStart, $('q').selectionEnd] : null;
  $('main').innerHTML = home();
  if (id === 'q' && $('q')) { $('q').focus(); $('q').setSelectionRange(...at); }
}

/* taps */
document.addEventListener('click', async e => {
  const t = e.target.closest('button'); if (!t) return; const s = t.dataset;
  if (t.id === 'shut') return parent === self ? history.back() : parent.postMessage({ protocols: 1, do: 'close' }, location.origin);
  if (t.id === 'addb' || 'pick' in s) return $('pick').click();
  if ('x' in s) return shut();
  if (s.item) { await openItem(+s.item); draw(); return scrollTo(0, 0); }
  if ('back' in s) { D = null; draw(); return scrollTo(0, top); }
  if (s.f) { f = s.f; if (D) D = null; draw(); return document.querySelector('.find')?.scrollIntoView({ block: 'start' }); }
  if ('old' in s) { old = !!s.old; return draw(); }
  if (s.set) return act('/set', { [s.set]: s.set === 'auto' ? !!s.v : s.v });
  if (s.all) return dlg(`<h2>Make ${s.all} ${+s.all === 1 ? 'protocol' : 'protocols'} live?</h2><p>The scenario maker lists ${+s.all === 1 ? 'it' : 'them'} right away. A scenario step that came from a line that changes is listed on this page, for you to take the new line or keep your step. The ones with a line to check stay waiting.</p><div class="row"><button class="go" data-go-all>Make live</button><button data-x>Cancel</button></div>`);
  const look = () => S.calls?.length ? ` ${n(S.calls.length, 'scenario')} to look at, on the first screen.` : '';
  if ('goAll' in s) { shut(); return act('/live', { all: true }, o => say(`${n(o.went.length, 'protocol')} live.${look()}`)); }
  if (s.live) return act('/live', { ver: +s.live }, () => say(`Live. The scenario maker lists it now.${look()}`));
  if (s.fix) { const c = S.calls?.find(x => x.id === +s.call), ids = (s.steps || '').split(',').filter(Boolean); if (!c) return; return act('/call', { id: c.id, rev: c.rev, act: s.fix, steps: ids, item: +s.of || undefined }, () => say(s.fix === 'take' ? ids.length > 1 ? `${ids.length} steps have the new line now.` : 'The step has the new line now.' : s.fix === 'keep' ? 'Kept as you wrote it.' : 'Marked as seen.')); }
  if (s.opencall) return parent.postMessage({ protocols: 1, do: 'call', id: +s.opencall }, location.origin);
  if (s.flag) return act('/flag', { ver: +s.ver, i: +s.flag, ok: !!s.ok });
  if (s.drop) return dlg(`<h2>Drop this version?</h2><p>The game keeps using what it has. Reading the PDF again brings the version back.</p><div class="row"><button data-go-drop="${s.drop}" class="crt">Drop it</button><button data-x>Cancel</button></div>`);
  if (s.goDrop) { shut(); return act('/drop', { ver: +s.goDrop }, () => { if (!D?.now && !D?.draft) D = null; }); }
  if ('retire' in s) return act('/retire', { item: D.item.id, off: !!s.retire }, () => say(s.retire ? 'Retired. The scenario maker no longer lists it.' : 'Back in use.'));
  if ('same' in s) return dlg(`<h2>Which protocol does it replace?</h2><p>Use this when the PDF gave a protocol a new title. It becomes the next version of the one you pick, and scenario steps stay tied to their lines.</p><label class="f">Protocol<select id="same">${S.items.filter(i => i.id !== D.item.id && i.from !== 'none').sort((a, b) => a.name.localeCompare(b.name)).map(i => `<option value="${i.id}">${esc(i.name)}</option>`).join('')}</select></label><div class="row" style="margin-top:14px"><button class="go" data-go-same>Use it as the next version</button><button data-x>Cancel</button></div>`);
  if ('goSame' in s) { const to = +$('same').value, ver = D.draft.src.ver; shut(); busy = true; try { take(await api('/same', { ver, item: to })); await openItem(to); } catch (er) { say(er.message, true); } busy = false; return draw(); }
  if (s.edit) { const st = flat(D.draft.body.steps).find(x => x.id === s.edit); return dlg(`<h2>Fix this line</h2><p>Type what the page says. It is marked as typed in by you.</p><label class="f">The line<textarea id="et" rows="4" maxlength="480">${esc(st.t)}</textarea></label><label class="f" style="margin-top:10px">Mark on the page<select id="el">${[['', 'No mark'], ...Object.entries(MARK).map(([k, v]) => [k, `${k}, ${v[1]}`])].map(([k, v]) => `<option value="${k}" ${k === (st.lv || '') ? 'selected' : ''}>${v}</option>`).join('')}</select></label><div class="row" style="margin-top:14px"><button class="go" data-go-edit="${st.id}">Save the line</button><button data-x>Cancel</button></div>`); }
  if (s.goEdit) { const b = { ver: D.draft.src.ver, id: s.goEdit, t: $('et').value, lv: $('el').value }; shut(); return act('/step', b); }
  if (s.read) { if (s.long && !s.sure) return dlg(`<h2>Read all ${s.long} pages with Claude?</h2><p>Claude reads every protocol twice through the hub's Claude account: once for the steps and once to check the numbers. For a whole book that is several hundred requests and can take half an hour or more.</p><p style="margin-top:8px">If a reading file was made for this PDF in the Claude project, add that instead. It is filed in a second.</p><div class="row" style="margin-top:14px"><button class="go" data-read="${s.read}" data-sure="1" ${s.again ? 'data-again="1"' : ''}>Read it with Claude</button><button data-x>Cancel</button></div>`); if (s.sure) shut(); return act('/read', { doc: +s.read, again: !!s.again }); }
  if (s.stop) return act('/stop', { doc: +s.stop });
  if (s.gone) { const d = S.docs.find(x => x.id === +s.gone); return dlg(`<h2>Remove this PDF?</h2><p>${esc(d.name)} leaves the archive, with the versions from it that are still waiting. A PDF that protocols in use came from cannot be removed until another PDF replaces them.</p><div class="row" style="margin-top:14px"><button class="crt" data-go-gone="${d.id}">Remove it</button><button data-x>Cancel</button></div>`); }
  if (s.goGone) { shut(); return act('/doc/off', { doc: +s.goGone }); }
  if (s.clash) return act('/clash', { key: s.clash, answer: s.v });
  if (s.wrong) return dlg(`<h2>Which dose should the sim use?</h2><p>Your note is added to the notes of those protocols in the scenario maker, with your name and the date. It changes no step.</p><label class="f">Your note<textarea id="cn" rows="3" maxlength="200" placeholder="Use the dose on the drug page"></textarea></label><div class="row"><button class="go" data-go-wrong="${s.wrong}">Save the note</button><button data-x>Cancel</button></div>`);
  if (s.goWrong) { const note = $('cn').value.trim(); if (!note) return $('cn').focus(); shut(); return act('/clash', { key: s.goWrong, answer: 'wrong', note }); }
});
$('pick').onchange = e => add([...e.target.files]);
document.addEventListener('input', e => { if (e.target.id === 'q') { q = e.target.value; draw(); } });
document.addEventListener('toggle', e => { if (e.target.id === 'dz') dz = e.target.open; const k = e.target.dataset?.ad; if (k) e.target.open ? ad.add(k) : ad.delete(k); }, true);
// Files can also be dropped anywhere on the page.
addEventListener('dragover', e => { if (e.dataTransfer?.types?.includes('Files')) e.preventDefault(); });
addEventListener('drop', e => { if (e.dataTransfer?.files?.length) { e.preventDefault(); add([...e.dataTransfer.files]); } });
{ const u = new URLSearchParams(location.search), t = u.get('theme'); if (t === 'dark' || t === 'light') document.documentElement.dataset.theme = t; want = +u.get('call') || 0; }
load().then(() => { $('wait').hidden = true; $('bar').hidden = $('main').hidden = false; draw(); if (want) document.getElementById('cs-' + want)?.scrollIntoView({ block: 'start' }); }, e => { $('wait').textContent = e.status === 401 ? 'Sign in to the hub as an admin first, then open Protocols from Training, Medical Training, Scenarios.' : e.message; });
}
