// Surf, levels 1 to 5 (Joey, Dec 26: 5 is 8 ft). Waves come in from the Gulf toward the beach as a train of ridges around whoever is on the water.
// Outside the break they are long, smooth swells. Inside it they stand up and break, and a breaking wave on the side can roll a boat.
// Level 1 is the calm water the game always had: no ridges and the plain flat sheet.
const SURF = (() => {
  const V = THREE, U = W.water.uniforms, N = 8, FT = .3048, RAD = Math.PI / 180, clamp = (v, a, b) => Math.min(b, Math.max(a, v)), smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  /* The angle rule. The part of a wave that lands on the side is its height x sin(angle off the bow or stern). ROLL is the side wave that rolls the boat: a breaker slides her at its own
     speed, sqrt(32.2 x height / .78), the low side digs in, and she goes over once that push is more than it takes to lift her center of gravity over the low edge. For a Contender 30 ST
     (9 ft 6 in beam) with the weight 2.5 ft up, an estimate, that comes to 5.7 ft; other guesses give 4.6 to 7. `good` keeps the side wave under half of it. */
  const ROLL = 5.7, L = [null, ['Flat', 1, 60], ['Small', 2, 100], ['Rough', 4, 220], ['Big', 6, 340], ['Huge', 8, 450]].map(l => l && { name: l[0], ft: l[1], out: l[2], // `out`: metres offshore where they start to break, a sample
    c: Math.sqrt(32.2 * l[1] / .78) * FT, good: l[1] * 2 > ROLL ? Math.floor(Math.asin(ROLL / 2 / l[1]) / RAD) : 90, fail: l[1] > ROLL ? Math.round(Math.asin(ROLL / l[1]) / RAD) : null }), EVERY = 9; // seconds between waves, a sample
  let level = 1, list = [], along = 0, has = false, px = 0, pz = 0; const out = { x: -1, z: 0, off: 0 };
  const wob = l => 1.4 * Math.sin(l * .05) + .7 * Math.sin(l * .13 + 1);
  // Where the open Gulf is from here: the direction straight out from the beach, and how far out this spot is. On land and in the bay `off` is minus.
  const G = W.gulf, shore = (x, z) => { let b = 1e18, i = 0; for (let k = 0; k < G.length; k++) { const d = (G[k][0] - x) ** 2 + (G[k][1] - z) ** 2; if (d < b) { b = d; i = k; } } const p = G[Math.max(0, i - 6)], q = G[Math.min(G.length - 1, i + 6)], tx = q[0] - p[0], tz = q[1] - p[1], n = Math.hypot(tx, tz) || 1; return { x: -tz / n, z: tx / n, off: ((x - G[i][0]) * -tz + (z - G[i][1]) * tx) / n }; };
  const env = (x, z) => smooth(2, 50, W.sea(x, z));
  // The same shape as `hill` in the water's shader (world.js): steep toward the beach, long behind, and rounder while it is still a swell.
  const hill = (x, z) => { if (level < 2 || !list.length) return 0; const a = (x - px) * out.x + (z - pz) * out.z, l = (z - pz) * out.x - (x - px) * out.z + along; let y = 0; for (const w of list) { if (w.H < .01) continue; const d = w.d - a - wob(l), k = Math.max(1.2, w.H * (d > 0 ? 7 - 5.75 * w.b : 8 - 4.4 * w.b)); y += w.H * Math.exp(-d * d / (k * k)); } return y && y * env(x, z); };
  W.lift(hill);
  // Fine across the waves, coarse along them, and densest where you are.
  const flat = W.waterP.geometry, fine = (() => { const g = new V.PlaneGeometry(2, 2, 300, 44), p = g.attributes.position, bend = (v, e) => Math.sign(v) * Math.abs(v) ** e * 750; for (let i = 0; i < p.count; i++) { p.setX(i, bend(p.getX(i), 2.3)); p.setY(i, bend(p.getY(i), 1.7)); } g.computeBoundingSphere(); return g; })();
  const send = () => { const on = level > 1 && list.some(w => w.H > .01); W.waterP.geometry = on ? fine : flat; W.waterP.rotation.z = on ? Math.atan2(-out.z, out.x) : 0; U.sn.value = on ? 1 : 0; U.sc.value.set(px, pz); U.sd.value.set(out.x, out.z); U.sl.value = along; U.sw.value.forEach((u, i) => list[i] ? u.set(list[i].d, list[i].H, list[i].b) : u.set(0, 0, 0)); };
  // Moves the waves on by dt, seen from x, z. Returns the ones that just went by, with their height in feet there.
  function step(dt, x, z) {
    if (level < 2) { if (U.sn.value) { list = []; send(); } return []; }
    const s = shore(x, z), jump = !has || Math.hypot(x - px, z - pz) > 60, l = L[level], gap = l.c * EVERY, far = Math.min(230, gap * 4.4), back = Math.min(160, gap * 2.6);
    if (jump) { Object.assign(out, s); list = []; has = true; } else { const k = 1 - Math.exp(-dt); out.x += (s.x - out.x) * k; out.z += (s.z - out.z) * k; const n = Math.hypot(out.x, out.z) || 1; out.x /= n; out.z /= n; out.off = s.off; }
    const mx = jump ? 0 : x - px, mz = jump ? 0 : z - pz, a = mx * out.x + mz * out.z; along += mz * out.x - mx * out.z; px = x; pz = z; const hit = [];
    const here = wob(along); for (const w of list) { const was = w.d - here; w.d -= a + l.c * dt; const now = w.d - wob(along); if (was > 0 !== now > 0 && !w.done) { w.done = true; hit.push(w); } else if (Math.abs(now) > gap * .45) w.done = false; }
    const step1 = () => gap * (.88 + Math.random() * .24); list = list.filter(w => w.d < far + gap * 1.2 && w.d > -back - gap * 1.2); if (!list.length) list.push({ d: gap * .8 });
    while (list[0].d < far && list.length < N) list.unshift({ d: list[0].d + step1() }); while (list[list.length - 1].d > -back && list.length < N) list.push({ d: list[list.length - 1].d - step1() }); // sorted, the farthest out first
    for (const w of list) { const o = out.off + w.d; w.b = 1 - smooth(l.out - 25, l.out + 45, o); w.H = l.ft * FT * (.55 + .45 * w.b) * smooth(0, 25, o) * (out.off > -160 ? 1 : 0) * smooth(far + gap * 1.2, far * .8, w.d); }
    send(); const e = env(x, z); return hit.map(w => ({ ft: w.H / FT * e, b: w.b })).filter(w => w.ft > .5); }
  /* How a vessel floats. The water holds it up at points along both sides, each by how deep it sits there, so the hull rises, pitches and rolls with the wave under it, and it flies when the wave drops away.
     Each hull is a list of points: how far forward, half the width there, and how high the rail is. `draft` is how deep it sits; a small draft is a quick, stiff ride. `hop` is the fastest a wave can throw it up, in m/s. In the air the bow comes down. */
  const HULLS = { boat: { draft: .42, sole: .42, hop: 3, pts: [[-4.3, 1.4, 1.1], [-2.4, 1.42, 1.1], [-.5, 1.42, 1.14], [1.4, 1.38, 1.2], [3.1, 1, 1.35], [4.7, .15, 1.55]] }, ski: { draft: .28, sole: .2, hop: 3.2, pts: [[-4.4, .85, .45], [-3, .85, .45], [-1.7, .7, .55], [0, .66, .75], [1.1, .5, .8], [2, .05, .8]] } }, GR = 9.81;
  for (const k in HULLS) { const u = HULLS[k], n = u.pts.length, zc = u.pts.reduce((s, p) => s + p[0], 0) / n; u.zc = zc; u.zz = u.pts.reduce((s, p) => s + (p[0] - zc) ** 2, 0) / n; u.xx = u.pts.reduce((s, p) => s + p[1] ** 2, 0) / n; u.pts = u.pts.flatMap(p => [1, -1].map(m => ({ z: p[0], x: p[1] * m, top: p[2], h: 0, was: 0 }))); }
  // b is the body: y, p (bow up) and r (left side up) with their speeds, `air` seconds out of the water. lean is the pitch and roll the driving adds. Returns how hard it just came down, in m/s, or 0.
  function float(b, kind, dt, x, z, h, lean) { const u = HULLS[kind], P = u.pts, n = P.length, s = Math.sin(h), c = Math.cos(h), new_ = b.kind !== kind || Math.hypot(x - b.x, z - b.z) > 6; b.kind = kind; b.x = x; b.z = z; if (!(dt > 0)) return 0;
    if (level < 2) { const k = Math.exp(-4 * dt); for (const v of ['y', 'p', 'r']) b[v] *= k; b.vy = b.vp = b.vr = b.air = 0; return 0; }
    // where the water stands at each point of the leaning hull
    const look = (q, top, wide = 1) => { const p = b.p + lean.p, r = b.r + lean.r, y1 = q.x * wide * Math.sin(r) + top * Math.cos(r), a = q.z * Math.cos(p) - y1 * Math.sin(p), l = q.x * wide * Math.cos(r) - top * Math.sin(r); return { water: hill(x + s * a + c * l, z + c * a - s * l), y: y1 * Math.cos(p) + q.z * Math.sin(p) }; };
    for (const q of P) { q.was = q.h; q.h = look(q, 0).water; if (new_) q.was = q.h; }
    if (new_) { b.y = P.reduce((t, q) => t + q.h, 0) / n; b.p = Math.atan(P.reduce((t, q) => t + q.h * (q.z - u.zc), 0) / n / u.zz); b.r = Math.atan(P.reduce((t, q) => t + q.h * q.x, 0) / n / u.xx); b.vy = b.vp = b.vr = b.air = 0; }
    const m = Math.max(1, Math.ceil(dt / .009)), e = dt / m, damp = 1.25 * Math.sqrt(GR / u.draft); let slam = 0;
    for (let i = 1; i <= m; i++) { let F = 0, Fp = 0, Fr = 0, wet = 0; for (const q of P) { const w = q.was + (q.h - q.was) * i / m, d = w - b.y - (q.z - u.zc) * b.p - q.x * b.r + u.draft; if (d <= 0) continue; wet++; const f = GR * Math.min(3.2, d / u.draft) + damp * clamp((q.h - q.was) / dt - b.vy - (q.z - u.zc) * b.vp - q.x * b.vr, -7, 7); if (f <= 0) continue; F += f; Fp += f * (q.z - u.zc); Fr += f * q.x; }
      if (wet && b.air > .22) slam = Math.max(slam, -b.vy); b.air = wet ? 0 : b.air + e;
      b.vy = clamp(b.vy + (F / n - GR) * e, -9, u.hop); b.vp += (Fp / n / u.zz - (wet ? 0 : b.vp * 2 + (b.p + .14) * 7)) * e; b.vr += (Fr / n / u.xx - (wet ? 0 : b.vr * 1.5 + b.r * 2)) * e; b.y += b.vy * e; b.p += b.vp * e; b.r += b.vr * e; }
    if (Math.abs(b.p) > .55) { b.p = clamp(b.p, -.55, .55); b.vp = 0; } if (Math.abs(b.r) > .6) { b.r = clamp(b.r, -.6, .6); b.vr = 0; }
    // The rail never goes under a wave, and the deck never goes under the flat of the sea: what would, lifts that end first and then the whole hull.
    for (let i = 0; i < 3; i++) { let deep = 0, at = null; for (const q of P) { const o = look(q, q.top, 1.2), e = look(q, u.sole), d = Math.max(o.water + .2 - o.y, .06 - e.y) - b.y; if (d > deep) { deep = d; at = q; } } if (!at) break; if (i < 2) { b.p = clamp(b.p + deep * .5 * at.z / (at.z * at.z + 6), -.55, .55); b.r = clamp(b.r + deep * .4 * at.x / (at.x * at.x + 1.5), -.6, .6); b.y += deep * .4; } else b.y += deep; b.vy = Math.max(b.vy, Math.min(3.5, deep / dt * .3)); }
    return slam; }
  // The way the water leans at a spot, along x and along z.
  const tilt = (x, z, e = .8) => [(hill(x + e, z) - hill(x - e, z)) / 2 / e, (hill(x, z + e) - hill(x, z - e)) / 2 / e];
  return { L, ROLL, hill, tilt, float, HULLS, step, shore, get level() { return level; }, set(n) { n = L[n] ? +n : 1; if (n === level) return; level = n; list = []; has = false; send(); }, reset() { has = false; list = []; send(); }, get list() { return list; }, get out() { return out; },
    // How far a boat points from the waves, in degrees: 0 is bow into them, 180 stern to them, plus when the bow is to the right.
    off: h => Math.atan2(Math.cos(h) * out.x - Math.sin(h) * out.z, Math.sin(h) * out.x + Math.cos(h) * out.z) / RAD,
    // Seconds until the next one reaches a boat moving at vx, vz.
    next: (vx, vz) => { let b = 99; const v = L[level].c + vx * out.x + vz * out.z; for (const w of list) { const t = (w.d - wob(along)) / v; if (t > 0 && t < b && w.H > .1) b = t; } return b; } };
})();
