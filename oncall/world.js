// The island: Gulf Drive from Manatee Beach (north) to Coquina Beach (south), shortened and turned so the beach runs straight.
// x: Gulf is negative, bay is positive. z: north is negative, south is positive. One unit is about a metre.
const W = (() => {
  const V = THREE, scene = new V.Scene(), boxes = [], people = [], sig = [];
  const rnd = (s => () => (s = Math.imul(s ^ s >>> 15, 2246822519) + 0x9e3779b9 | 0, ((s ^ s >>> 13) >>> 0) / 4294967296))(41);
  const R = (a, b) => a + rnd() * (b - a), pick = a => a[rnd() * a.length | 0];
  const shore = z => -42 + 3 * Math.sin(z * .021) + 1.4 * Math.sin(z * .073);
  const GX = 10, MAN = -560, COR = 0, END = 640;
  const stands = [[1, MAN - 8], [2, 60], [3, 130], [4, 200], ...[5, 6, 7, 8, 9, 10, 11].map(n => [n, 290 + 50 * (n - 5)])].map(([n, z]) => ({ n, z, x: -24 }));
  const ramps = [-520, 95, 415, 560];
  scene.background = new V.Color('#1c8f9c'); scene.fog = new V.Fog('#8fd0cf', 120, 330);
  scene.add(new V.HemisphereLight('#dff3ff', '#d8b98a', 1.5));
  const sun = new V.DirectionalLight('#fff0d2', 2.7); sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048); Object.assign(sun.shadow.camera, { left: -62, right: 62, top: 62, bottom: -62, near: 10, far: 220 }); sun.shadow.bias = -.0006; sun.shadow.normalBias = .06;
  scene.add(sun, sun.target);
  const mat = (color, o) => new V.MeshLambertMaterial({ color, ...o });
  const tex = (w, h, draw, rx, ry) => { const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h); const t = new V.CanvasTexture(c); t.colorSpace = V.SRGBColorSpace; t.wrapS = t.wrapT = V.RepeatWrapping; t.anisotropy = 4; if (rx) t.repeat.set(rx, ry); return t; };
  const speck = (base, cols, n, s) => (g, w, h) => { g.fillStyle = base; g.fillRect(0, 0, w, h); for (let i = 0; i < n; i++) { g.fillStyle = pick(cols); g.fillRect(rnd() * w, rnd() * h, s * rnd() + 1, s * rnd() + 1); } };
  const flat = (x0, x1, z0, z1, y, m) => { const p = new V.Mesh(new V.PlaneGeometry(x1 - x0, z1 - z0), m); p.rotation.x = -Math.PI / 2; p.position.set((x0 + x1) / 2, y, (z0 + z1) / 2); p.receiveShadow = true; scene.add(p); return p; };

  // ground
  const sandT = tex(256, 256, speck('#f3e6c8', ['#eedcb6', '#f9f0da', '#e6d2a8', '#fffaf0'], 900, 3), 14, 160);
  flat(-90, -4, -760, 700, 0, mat('#fff', { map: sandT }));
  flat(-5, 128, -760, 640, -.02, mat('#fff', { map: tex(256, 256, speck('#8fae5c', ['#86a552', '#9bb968', '#7d9c4c', '#a8c274'], 1100, 5), 16, 160) }));
  const asphalt = (g, w, h) => speck('#4b5058', ['#454a52', '#535861', '#4f545c'], 500, 3)(g, w, h);
  const road = tex(256, 256, (g, w, h) => { asphalt(g, w, h); g.fillStyle = '#e9e6dc'; g.fillRect(w * .13, 0, 4, h); g.fillRect(w * .87 - 4, 0, 4, h); g.fillStyle = '#f2bd3a'; g.fillRect(w / 2 - 6, 0, 4, h * .55); g.fillRect(w / 2 + 2, 0, 4, h); }, 1, 90);
  flat(GX - 9, GX + 9, -760, 650, .03, mat('#fff', { map: road }));
  const lane = tex(256, 256, (g, w, h) => { asphalt(g, w, h); g.fillStyle = '#e9e6dc'; g.fillRect(0, h * .1, w, 4); g.fillRect(0, h * .9, w, 4); g.fillStyle = '#f2bd3a'; g.fillRect(0, h / 2 - 6, w, 4); g.fillRect(0, h / 2 + 2, w, 4); }, 16, 1);
  for (const z of [MAN, COR]) { flat(GX + 9, 330, z - 7, z + 7, .04, mat('#fff', { map: lane })); flat(GX - 6.6, GX + 9, z - 7, z + 7, .045, mat('#4b5058')); }
  const plain = mat('#5a6068');
  const sideZ = []; for (let z = -470; z < 240; z += 78) if (Math.abs(z - COR) > 30) { sideZ.push(z); flat(GX + 9, 118, z - 3.5, z + 3.5, .02, plain); }
  flat(56, 62, -640, 235, .015, plain);
  const stripe = mat('#f4f1e8'), xwalk = [];
  const cross = z => { xwalk.push(z); for (let x = GX - 7; x < GX + 7.4; x += 1.7) flat(x - .45, x + .45, z - 1.7, z + 1.7, .055, stripe); };
  [MAN + 13, -392, -245, COR - 13, COR + 13, 165, 345, 475].forEach(cross);
  for (const z of [MAN, COR]) for (const s of [-1, 1]) flat(s < 0 ? GX - 6.6 : GX + .3, s < 0 ? GX - .3 : GX + 6.6, z + s * 9.6 - .3, z + s * 9.6 + .3, .056, stripe);
  // car parks beside the beach
  const lot = (x0, x1, z0, z1, side) => { flat(x0, x1, z0, z1, .035, plain); for (let z = z0 + 2; z < z1; z += 3.4) flat(side < 0 ? x0 : x1 - 5, side < 0 ? x0 + 5 : x1, z - .07, z + .07, .05, stripe); };
  lot(-4, 1.2, 40, 230, -1); lot(-4, 1.2, 300, 610, -1); lot(20, 44, 270, 620, 1); lot(-4, 1.2, MAN - 48, MAN + 44, -1); lot(20, 26, MAN + 8, MAN + 50, 1);
  for (const z of ramps) { flat(-14, 2, z - 5, z + 5, .06, mat('#dcc79a')); }

  // water
  const water = new V.ShaderMaterial({ transparent: true, uniforms: { t: { value: 0 } },
    vertexShader: 'varying vec3 p;varying float d;void main(){vec4 w=modelMatrix*vec4(position,1.);p=w.xyz;vec4 m=viewMatrix*w;d=-m.z;gl_Position=projectionMatrix*m;}',
    fragmentShader: `uniform float t;varying vec3 p;varying float d;
      float n(vec2 q){return sin(q.x*.9+t*.7)*sin(q.y*.7-t*.5)+.5*sin(q.x*2.1-t+q.y*1.3)*sin(q.y*1.9+t*.8);}
      void main(){float s=-42.+3.*sin(p.z*.021)+1.4*sin(p.z*.073)+.9*sin(t*.55+p.z*.03);float o=s-p.x;if(o<0.)discard;
      vec3 c=mix(vec3(.50,.89,.83),vec3(.09,.66,.70),smoothstep(0.,16.,o));c=mix(c,vec3(.03,.42,.55),smoothstep(12.,60.,o));
      float r=n(p.xz*.5);c+=.045*r;c+=.22*smoothstep(1.12,1.3,r+n(p.zx*.31+2.));
      float f=smoothstep(1.3,.2,o+.5*n(p.zz*.6));f=max(f,.75*smoothstep(.8,.0,abs(o-6.-2.*sin(t*.4+p.z*.05)-.6*n(p.zz*.4))));f=max(f,.5*smoothstep(.6,.0,abs(o-13.-2.*sin(t*.33+p.z*.04+2.)-n(p.zz*.3)))*smoothstep(.0,.6,sin(p.z*.09+t*.2)));
      gl_FragColor=vec4(mix(c,vec3(1.),f),mix(.55,.97,smoothstep(0.,9.,o)));
      }` });
  const w1 = flat(-420, -30, -760, 760, .09, water); w1.receiveShadow = false;
  flat(118, 520, -760, 760, -.3, mat('#2b9aa0')); flat(-120, 118, 640, 760, .1, mat('#22a3ad'));
  for (const z of [MAN, COR]) { for (const s of [-7.4, 7.4]) box(230, .9, .5, '#d9d4c6', 235, .5, z + s); }

  function box(w, h, d, c, x, y, z, parent = scene) { const m = new V.Mesh(new V.BoxGeometry(w, h, d), typeof c === 'string' ? mat(c) : c); m.position.set(x, y, z); m.castShadow = m.receiveShadow = true; parent.add(m); return m; }
  const inst = (geo, material, list, shadow = true) => { const m = new V.InstancedMesh(geo, material, list.length), o = new V.Object3D(), c = new V.Color(); list.forEach((q, i) => { o.position.set(q.x, q.y || 0, q.z); o.rotation.set(q.rx || 0, q.r || 0, 0); o.scale.set(q.sx || q.s || 1, q.sy || q.s || 1, q.sz || q.s || 1); o.updateMatrix(); m.setMatrixAt(i, o.matrix); if (q.c) m.setColorAt(i, c.set(q.c)); }); m.castShadow = shadow; m.receiveShadow = true; m.frustumCulled = false; scene.add(m); return m; };

  // houses
  const walls = [], roofs = [], pools = [], decks = [];
  const pastel = ['#f7d9c4', '#fdf3e0', '#cfe8e6', '#f6c9bd', '#fbe7a9', '#dfeaf5', '#ffffff', '#bfe0d2'], roofc = ['#c9624a', '#b9c0c6', '#8b5a48', '#e7e3da', '#5f7f8c', '#d98757'];
  const house = (x, z, w, d, h) => { walls.push({ x, z, y: h / 2, sx: w, sy: h, sz: d, c: pick(pastel) }); roofs.push({ x, z, y: h, sx: w * 1.12, sy: R(1.6, 2.6), sz: d * 1.12, c: pick(roofc) }); boxes.push([x - w / 2, x + w / 2, z - d / 2, z + d / 2]); };
  const blocked = z => [MAN, COR].some(q => Math.abs(z - q) < 16) || sideZ.some(q => Math.abs(z - q) < 10);
  for (let z = -700; z < 236; z += 17) {
    if (blocked(z)) continue;
    for (const x of [30, 46, 72, 88, 105]) { if (x < 40 && z > MAN && z < MAN + 58) continue; if (rnd() < .1) { pools.push({ x, z, y: .06, sx: 6, sz: 9, sy: 1 }); continue; } house(x + R(-1, 1), z + R(-1.5, 1.5), R(8, 11), R(9, 12), pick([3.4, 3.6, 6.4])); }
    if ((z > -500 && z < -24) && rnd() < .8 && !ramps.some(r => Math.abs(r - z) < 14)) house(-2.6, z, 6, R(9, 12), pick([3.4, 6]));
  }
  // cafe at Manatee Beach
  house(-10, MAN + 22, 9, 17, 3.6);
  inst(new V.BoxGeometry(1, 1, 1), mat('#fff'), walls);
  const rg = new V.ConeGeometry(.7071, 1, 4); rg.rotateY(Math.PI / 4); rg.translate(0, .5, 0); inst(rg, mat('#fff', { flatShading: true }), roofs);
  inst(new V.BoxGeometry(1, .04, 1), mat('#5fd3e0'), pools, false);

  // palms and pines
  const palms = [], pines = [];
  for (let z = -700; z < 630; z += 11) { if (!ramps.some(r => Math.abs(r - z) < 8) && rnd() < .7) palms.push({ x: R(-8.5, -6), z: z + R(-2, 2), s: R(.8, 1.15), r: R(0, 6) }); if (rnd() < .5 && !blocked(z) && z < 240) palms.push({ x: 20.5, z, s: R(.8, 1.1), r: R(0, 6) }); }
  for (let z = 262; z < 630; z += 7) for (let k = 0; k < 3; k++) pines.push({ x: R(48, 112), z: z + R(-3, 3), s: R(.8, 1.5), c: pick(['#4f7a45', '#5b8a4c', '#456f43']) });
  inst(new V.CylinderGeometry(.16, .26, 6, 6).translate(0, 3, 0), mat('#a88860'), palms);
  { const g = new V.BufferGeometry(), v = [], n = 9; for (let i = 0; i < n; i++) { const a = i / n * 6.283, r = 2.9, w = .32, dx = Math.cos(a), dz = Math.sin(a), p = [[0, 6.1, 0], [dx * r * .5 - dz * w * 1.6, 6.5, dz * r * .5 + dx * w * 1.6], [dx * r, 5.1, dz * r], [dx * r * .5 + dz * w * 1.6, 6.5, dz * r * .5 - dx * w * 1.6]]; v.push(...p[0], ...p[1], ...p[2], ...p[0], ...p[2], ...p[3]); } g.setAttribute('position', new V.Float32BufferAttribute(v, 3)); g.computeVertexNormals(); inst(g, mat('#5f9c46', { side: V.DoubleSide, flatShading: true }), palms); }
  inst(new V.ConeGeometry(1.9, 6.5, 7).translate(0, 4.6, 0), mat('#fff', { flatShading: true }), pines); inst(new V.CylinderGeometry(.2, .3, 2, 5).translate(0, 1, 0), mat('#7a5c42'), pines);
  // dunes with sea oats
  const oats = []; for (let z = -720; z < 635; z += 1.5) if (!ramps.some(r => Math.abs(r - z) < 5.5) && !(z > MAN - 40 && z < MAN + 40)) for (let k = 0; k < 2; k++) oats.push({ x: R(-11.5, -5.5), z: z + R(-.7, .7), s: R(.6, 1.2), r: R(0, 6), c: pick(['#a7b65c', '#c3bd6b', '#8fa653']) });
  inst(new V.ConeGeometry(.6, 1.2, 5).translate(0, .5, 0), mat('#fff', { flatShading: true }), oats);
  const dune = z => !ramps.some(r => Math.abs(r - z) < 4.6) && !(z > MAN - 40 && z < MAN + 40);

  // lifeguard stands
  const label = (s, bg, fg, w = 128, h = 128, f = 92) => tex(w, h, (g) => { g.fillStyle = bg; g.fillRect(0, 0, w, h); g.fillStyle = fg; g.font = `800 ${f}px Archivo,Arial,sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(s, w / 2, h / 2 + 5); });
  for (const s of stands) {
    const g = new V.Group(); g.position.set(s.x, 0, s.z); scene.add(g);
    for (const [a, b] of [[-1.3, -1.3], [1.3, -1.3], [-1.3, 1.3], [1.3, 1.3]]) box(.25, 2.4, .25, '#f4efe2', a, 1.2, b, g);
    box(3.6, .25, 3.6, '#f4efe2', 0, 2.4, 0, g); box(2.5, 1.9, 2.5, '#f7c93d', .3, 3.4, 0, g); box(.1, .9, 2, '#28454d', -.98, 3.6, 0, g);
    const roof = box(3.9, .22, 3.9, '#d8322a', 0, 4.5, 0, g), top = new V.Mesh(new V.PlaneGeometry(2.5, 2.5), new V.MeshBasicMaterial({ map: label(s.n, '#d8322a', '#fff') })); top.rotation.x = -Math.PI / 2; top.position.y = 4.63; g.add(top);
    box(1, .12, 3.4, '#e6dcc4', 2.4, 1.2, 0, g).rotation.z = -.9; box(.06, 2.4, .06, '#fff', -1.6, 5.6, -1.6, g); box(.05, .8, 1.2, '#ffd23c', -1.6, 6.3, -1, g);
    boxes.push([s.x - 1.8, s.x + 1.8, s.z - 1.8, s.z + 1.8]);
  }

  // people on the sand
  const tw = [], um = [], body = [], head = [], skin = ['#f2c9a5', '#c98d63', '#8a5a3c', '#e3b088', '#5f3f2c'], suit = ['#e8433a', '#1f7fbf', '#f7c93d', '#17324d', '#f07fa0', '#2fae8f', '#fff', '#ff8a3c'];
  const clear = [[-30, 446, 12], [-14, 431, 9], [-21, MAN - 2, 9]], keep = (x, z, r = 0) => clear.some(([a, b, c]) => Math.hypot(a - x, b - z) < c + r) || ramps.some(q => Math.abs(q - z) < 6 && x > -20) || stands.some(s => Math.abs(s.z - z) < 4 && x < -20);
  const dense = z => (z > MAN - 60 && z < MAN + 70) || (z > 35 && z < 230) || (z > 270 && z < 615) ? .85 : .16;
  for (let z = -700; z < 620; z += 5.2) { if (rnd() > dense(z)) continue; for (let k = 0; k < 2; k++) {
    const x = R(shore(z) + 5, -17.5), zz = z + R(-2, 2), r = R(-.5, .5); if (keep(x, zz)) continue; const lying = rnd() < .5; tw.push({ x, z: zz, y: .05, r, c: pick(suit) });
    if (rnd() < .45) um.push({ x: x + 1, z: zz + .8, c: pick(suit) }); const c = pick(suit), sk = pick(skin); people.push({ x, z: zz });
    if (lying) { body.push({ x, z: zz, y: .28, rx: 1.57, c }); head.push({ x, z: zz - .95, y: .3, c: sk }); } else { body.push({ x, z: zz, y: .75, c }); head.push({ x, z: zz, y: 1.62, c: sk }); } } }
  for (let z = -640; z < 610; z += 9) if (rnd() < dense(z)) { const x = shore(z) - R(1, 7); body.push({ x, z, y: .3, c: pick(suit) }); head.push({ x, z, y: 1.1, c: pick(skin) }); }
  inst(new V.BoxGeometry(1.1, .05, 2.2), mat('#fff'), tw, false); inst(new V.ConeGeometry(1.7, .8, 8).translate(0, 2.4, 0), mat('#fff', { flatShading: true }), um); inst(new V.CylinderGeometry(.04, .04, 2.4, 4).translate(0, 1.2, 0), mat('#eee'), um);
  inst(new V.CapsuleGeometry(.32, .8, 3, 8), mat('#fff'), body); inst(new V.SphereGeometry(.25, 8, 6), mat('#fff'), head);

  // vehicles
  const carGeo = (g, c, L, w) => { box(w, .75, L, c, 0, .75, 0, g); box(w * .86, .7, L * .5, '#26343d', 0, 1.42, -.15, g); box(w * .82, .1, L * .4, c, 0, 1.8, -.15, g); for (const a of [-1, 1]) for (const b of [-1, 1]) box(.3, .66, .75, '#1c1f23', a * w * .47, .36, b * L * .31, g); for (const a of [-1, 1]) { box(.4, .2, .08, '#fff6d0', a * w * .33, .85, L / 2 + .02, g); box(.4, .2, .08, '#c22', a * w * .33, .85, -L / 2 - .02, g); } };
  const car = c => { const g = new V.Group(); carGeo(g, c, 4.4, 1.9); scene.add(g); return g; };
  const glowT = tex(64, 64, g => { const q = g.createRadialGradient(32, 32, 0, 32, 32, 32); q.addColorStop(0, 'rgba(255,255,255,1)'); q.addColorStop(1, 'rgba(255,255,255,0)'); g.clearRect(0, 0, 64, 64); g.fillStyle = q; g.fillRect(0, 0, 64, 64); });
  const flash = (g, y, z, w, cols) => { const L = cols.map((c, i) => { const s = i ? 1 : -1, b = new V.Mesh(new V.BoxGeometry(w * .45, .22, .5), new V.MeshBasicMaterial({ color: c })); b.position.set(s * w * .25, y, z); g.add(b); const p = new V.Mesh(new V.PlaneGeometry(17, 17), new V.MeshBasicMaterial({ color: c, map: glowT, transparent: true, blending: V.AdditiveBlending, depthWrite: false, opacity: .5 })); p.rotation.x = -Math.PI / 2; p.position.set(s * 2.6, .16, z); g.add(p); return { b, p, c: new V.Color(c) }; }); return (on, t) => L.forEach((l, i) => { const k = on && (Math.sin(t * 17 + i * Math.PI) > 0); l.p.visible = k; l.b.material.color.copy(l.c).multiplyScalar(k ? 1.6 : .3); }); };
  const squad = n => { const g = new V.Group(); // white pickup, red stripe, number on the roof
    box(2.1, .8, 5.6, '#fbfbf8', 0, .95, 0, g); box(2.14, .26, 5.62, '#d8322a', 0, .92, 0, g); box(1.9, .85, 2.3, '#24323b', 0, 1.7, .35, g); box(1.86, .12, 2, '#fbfbf8', 0, 2.16, .35, g); box(1.8, .1, 1.9, '#33383d', 0, 1.37, -1.75, g); for (const a of [-1, 1]) box(.14, .4, 2.1, '#fbfbf8', a * .98, 1.5, -1.72, g);
    box(.34, .3, 1.5, '#d8322a', -.5, 1.62, -1.75, g); box(.6, .4, .7, '#f7821e', .45, 1.62, -1.3, g); box(.6, .4, .7, '#1f7fbf', .45, 1.62, -2.1, g);
    for (const a of [-1, 1]) { for (const b of [-1.75, 1.75]) box(.36, .86, .9, '#1c1f23', a * .98, .44, b, g); box(.42, .24, .08, '#fff6d0', a * .72, 1.05, 2.82, g); box(.42, .24, .08, '#b11', a * .72, 1.05, -2.82, g); }
    const t = new V.Mesh(new V.PlaneGeometry(1.5, 1.1), new V.MeshBasicMaterial({ map: label('SQ ' + n, '#fbfbf8', '#17324d', 192, 128, 74) })); t.rotation.x = -Math.PI / 2; t.position.set(0, 2.23, -.05); g.add(t); g.flash = flash(g, 2.36, .95, 1.8, ['#ff2a1f', '#ffffff']); g.flash(false, 0); scene.add(g); return g; };
  const big = (kind) => { const g = new V.Group(), c = kind === 'fire' ? '#c8201c' : kind === 'law' ? '#f3f3ee' : '#f6f6f2'; if (kind === 'law') { carGeo(g, c, 4.7, 2); box(2.04, .2, 4.72, '#1d5c3c', 0, .8, 0, g); } else { box(2.3, 2, kind === 'fire' ? 6.5 : 4.2, c, 0, 1.6, -.9, g); box(2.2, 1.4, 1.8, c, 0, 1.3, kind === 'fire' ? 3.2 : 2.1, g); box(2.24, .6, 1, '#24323b', 0, 1.75, kind === 'fire' ? 3.7 : 2.6, g); box(2.34, .3, kind === 'fire' ? 6.52 : 4.22, kind === 'fire' ? '#fff' : '#f07a1e', 0, 1.3, -.9, g); if (kind === 'fire') box(.9, .2, 6, '#dcdcd6', 0, 2.75, -.6, g); for (const a of [-1, 1]) for (const b of [-2, 2.1]) box(.36, .9, .9, '#1c1f23', a * 1.05, .45, b, g); }
    g.flash = flash(g, kind === 'law' ? 1.95 : 2.75, kind === 'law' ? 0 : 1, 1.8, kind === 'law' ? ['#2a62ff', '#ff2a1f'] : ['#ff2a1f', '#ffffff']); g.visible = false; scene.add(g); return g; };
  // parked cars
  const pk = []; const cc = ['#e8e8e4', '#30566f', '#a93a34', '#c9ccd0', '#2f3338', '#7fa9b8', '#d9b46a']; const park = (x, z0, z1, p) => { for (let z = z0 + 3.7; z < z1 - 2; z += 3.4) if (rnd() < p && !ramps.some(r => Math.abs(r - z) < 9) && !(z > 428 && z < 450 && x < 10) && !(Math.abs(z - (MAN - 6)) < 13 && x < 10)) { pk.push({ x, z, c: pick(cc) }); boxes.push([x - 2.2, x + 2.2, z - 1, z + 1]); } };
  park(-1.6, 40, 230, .7); park(-1.6, 300, 610, .7); park(41, 270, 620, .75); park(-1.6, MAN - 48, MAN + 44, .7);
  inst(new V.BoxGeometry(4.3, .8, 1.85).translate(0, .75, 0), mat('#fff'), pk); inst(new V.BoxGeometry(2.2, .7, 1.6).translate(-.1, 1.45, 0), mat('#26343d'), pk); inst(new V.BoxGeometry(1.8, .1, 1.5).translate(-.1, 1.84, 0), mat('#fff'), pk);
  // signals
  for (const z of [MAN, COR]) { const lamp = []; for (const s of [-1, 1]) { const px = s < 0 ? GX + 8.2 : GX - 8.2; box(.3, 5.4, .3, '#3a4046', px, 2.7, z + s * 9, scene); box(6, .2, .2, '#3a4046', px + (s < 0 ? -3 : 3), 5.3, z + s * 9, scene); const hx = GX + (s < 0 ? 3 : -3); box(.8, .5, 2.3, '#22272b', hx, 5.3, z + s * 9, scene);
    ['#ff3a2c', '#ffc233', '#35e06b'].forEach((c, i) => { const m = new V.Mesh(new V.CircleGeometry(.3, 12), new V.MeshBasicMaterial({ color: c })); m.rotation.x = -Math.PI / 2; m.position.set(hx, 5.58, z + s * 9 + (i - 1) * .7); scene.add(m); lamp.push([m, i, new V.Color(c)]); });
    const gl = new V.Mesh(new V.PlaneGeometry(9, 5), new V.MeshBasicMaterial({ map: glowT, transparent: true, blending: V.AdditiveBlending, depthWrite: false, opacity: .55 })); gl.rotation.x = -Math.PI / 2; gl.position.set(hx, .1, z + s * 11); scene.add(gl); lamp.push([gl, -1]); }
    sig.push({ z, t: 0, state: 2, forced: 0, lamp }); }
  const sigDraw = s => s.lamp.forEach(([m, i, c]) => i < 0 ? m.material.color.set(['#ff2a1f', '#ffb020', '#1fd45c'][s.state]) : m.material.color.copy(c).multiplyScalar(i === s.state ? 1.3 : .18));

  const person = (shirt, sk = '#e3b088', pants = '#17324d') => { const g = new V.Group(), b = new V.Group(); g.add(b); g.b = b; box(.56, .7, .32, shirt, 0, 1.15, 0, b); g.legs = [-1, 1].map(a => box(.22, .8, .26, pants, a * .15, .4, 0, b)); g.arms = [-1, 1].map(a => { const p = new V.Group(); p.position.set(a * .37, 1.45, 0); box(.16, .7, .2, sk, 0, -.32, 0, p); b.add(p); return p; }); const h = new V.Mesh(new V.SphereGeometry(.24, 10, 8), mat(sk)); h.position.y = 1.75; h.castShadow = true; b.add(h); g.head = h; scene.add(g); return g; };
  const guard = sk => { const g = person('#d8322a', sk, '#d8322a'); box(.5, .16, .5, '#f7f3e6', 0, 1.95, 0, g.b); const c = new V.Mesh(new V.PlaneGeometry(.4, .4), new V.MeshBasicMaterial({ map: tex(64, 64, k => { k.fillStyle = '#d8322a'; k.fillRect(0, 0, 64, 64); k.fillStyle = '#fff'; k.fillRect(26, 10, 12, 44); k.fillRect(10, 26, 44, 12); }) })); c.position.set(0, 1.2, -.165); c.rotation.y = Math.PI; g.b.add(c); return g; };
  return { scene, sun, water, shore, GX, MAN, COR, END, stands, ramps, boxes, people, sig, sigDraw, xwalk, dune, car, squad, big, person, guard, box, mat, flat, glowT, R, pick, V };
})();
