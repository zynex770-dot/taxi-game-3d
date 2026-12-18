(() => {
'use strict';
const $ = id => document.getElementById(id);
if (typeof THREE === 'undefined') {
  $('loading').innerHTML = '<p>Could not load Three.js. Check your internet connection and reload.</p>';
  return;
}

/* ---------- constants & helpers ---------- */
const TOUCH = matchMedia('(pointer:coarse)').matches || 'ontouchstart' in window;
const SMALL = TOUCH || innerWidth < 800;
if (TOUCH) document.body.classList.add('is-touch');
const PI = Math.PI, CELL = 80, ROAD = 16, H = 3, EXT = H * CELL + ROAD / 2, HALF = (CELL - ROAD) / 2, MAXV = 32;
const rnd = (a, b) => a + Math.random() * (b - a);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const angDiff = (a, b) => { let d = (b - a) % (2 * PI); if (d > PI) d -= 2 * PI; if (d < -PI) d += 2 * PI; return d; };
const V3 = THREE.Vector3;

/* ---------- renderer / scene ---------- */
const renderer = new THREE.WebGLRenderer({ canvas: $('c'), antialias: !SMALL, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio || 1, SMALL ? 1.5 : 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
const SKY = 0x9bd0f2;
const scene = new THREE.Scene();
scene.background = new THREE.Color(SKY);
scene.fog = new THREE.Fog(SKY, 90, 430);
const camera = new THREE.PerspectiveCamera(65, 1, 0.1, 1500);
function resize() { renderer.setSize(innerWidth, innerHeight); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); }
addEventListener('resize', resize); resize();

scene.add(new THREE.HemisphereLight(0xdcefff, 0x6a7a58, 0.85));
const sun = new THREE.DirectionalLight(0xfff0d0, 1.0);
sun.castShadow = true;
sun.shadow.mapSize.set(SMALL ? 1024 : 2048, SMALL ? 1024 : 2048);
Object.assign(sun.shadow.camera, { left: -70, right: 70, top: 70, bottom: -70, near: 1, far: 320 });
sun.shadow.camera.updateProjectionMatrix();
sun.shadow.bias = -0.0005; sun.shadow.normalBias = 0.05;
scene.add(sun, sun.target);

/* ---------- instancing helpers ---------- */
const D = new THREE.Object3D();
const std = (c, o) => new THREE.MeshStandardMaterial(Object.assign({ color: c, roughness: 0.85, metalness: 0 }, o || {}));
function inst(geo, mat, n, shadow) {
  const m = new THREE.InstancedMesh(geo, mat, n);
  m.frustumCulled = false; m.castShadow = !!shadow; m.receiveShadow = true; scene.add(m); return m;
}
function setI(m, i, x, y, z, ry, sx, sy, sz) {
  D.position.set(x, y, z); D.rotation.set(0, ry || 0, 0); D.scale.set(sx || 1, sy || 1, sz || 1);
  D.updateMatrix(); m.setMatrixAt(i, D.matrix);
}

/* ---------- city ---------- */
const boxes = []; // collision AABBs
const grass = new THREE.Mesh(new THREE.PlaneGeometry(3000, 3000), new THREE.MeshLambertMaterial({ color: 0x6fa356 }));
grass.rotation.x = -PI / 2; grass.position.y = -0.12; scene.add(grass);
const asphalt = new THREE.Mesh(new THREE.PlaneGeometry(EXT * 2, EXT * 2), std(0x3b3e44, { roughness: 0.95 }));
asphalt.rotation.x = -PI / 2; asphalt.receiveShadow = true; scene.add(asphalt);

function winTex() {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, 64, 64);
  g.fillStyle = '#2f4358'; g.fillRect(10, 12, 44, 40);
  g.fillStyle = 'rgba(255,255,255,.28)'; g.fillRect(10, 12, 44, 10);
  g.fillStyle = '#e8e8e8'; g.fillRect(8, 52, 48, 4);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4; return t;
}
const WT = winTex();
const winMats = ['#d9ccb8', '#b9c6d2', '#cfaea8', '#a9bba5', '#e6e1d4', '#9ea9bb', '#d1b07f', '#c4c4c4'].map(c => std(c, { map: WT, roughness: 0.7 }));

function addBuilding(cx, cz, w, d, h, mi) {
  const g = new THREE.BoxGeometry(w, h, d), uv = g.attributes.uv;
  for (let f = 0; f < 6; f++) for (let i = 0; i < 4; i++) {
    const k = f * 4 + i; let su, sv;
    if (f < 2) { su = d / 4; sv = h / 4; } else if (f < 4) { su = 0; sv = 0; } else { su = w / 4; sv = h / 4; }
    uv.setXY(k, uv.getX(k) * su, uv.getY(k) * sv);
  }
  const m = new THREE.Mesh(g, winMats[mi]);
  m.position.set(cx, 0.25 + h / 2, cz); m.castShadow = m.receiveShadow = true; scene.add(m);
  // rooftop box
  const r = new THREE.Mesh(new THREE.BoxGeometry(w * 0.3, 1.6, d * 0.3), std(0x777b80));
  r.position.set(cx + w * 0.15, 0.25 + h + 0.8, cz - d * 0.15); r.castShadow = true; scene.add(r);
  boxes.push({ x0: cx - w / 2, x1: cx + w / 2, z0: cz - d / 2, z1: cz + d / 2 });
}

const treeP = [];
for (let a = -H; a < H; a++) for (let b = -H; b < H; b++) {
  const cx = (a + 0.5) * CELL, cz = (b + 0.5) * CELL, park = Math.random() < 0.1;
  const slab = new THREE.Mesh(new THREE.BoxGeometry(HALF * 2, 0.25, HALF * 2), std(park ? 0x6a9f55 : 0xb9bab6));
  slab.position.set(cx, 0.125, cz); slab.receiveShadow = true; scene.add(slab);
  const o = HALF - 2.5;
  for (let s = -24; s <= 24; s += 12) for (let e = 0; e < 4; e++) {
    if (Math.random() < 0.2) continue;
    const x = e < 2 ? cx + s : cx + (e === 2 ? o : -o);
    const z = e < 2 ? cz + (e === 0 ? o : -o) : cz + s;
    treeP.push([x, z, rnd(0.85, 1.25)]);
  }
  if (park) { for (let k = 0; k < 9; k++) treeP.push([cx + rnd(-22, 22), cz + rnd(-22, 22), rnd(1, 1.5)]); continue; }
  const nx = Math.random() < 0.5 ? 1 : 2, nz = Math.random() < 0.5 ? 1 : 2, R = 25, cw = 2 * R / nx, cd = 2 * R / nz;
  const dist = Math.hypot(cx, cz) / EXT;
  for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) {
    addBuilding(cx - R + cw * (i + 0.5), cz - R + cd * (j + 0.5), cw - rnd(2, 5), cd - rnd(2, 5),
      rnd(10, 26) + (1 - dist) * rnd(0, 50), Math.floor(Math.random() * winMats.length));
  }
}
{ // trees (instanced)
  const trunk = inst(new THREE.CylinderGeometry(0.22, 0.3, 2.2, 6).translate(0, 1.1, 0), std(0x6b4a2f), treeP.length, true);
  const crown = inst(new THREE.IcosahedronGeometry(1.7, 0).translate(0, 3.6, 0), std(0xffffff, { flatShading: true }), treeP.length, true);
  treeP.forEach((p, i) => {
    const s = p[2];
    setI(trunk, i, p[0], 0.25, p[1], 0, s, s, s);
    setI(crown, i, p[0], 0.25, p[1], rnd(0, PI), s, s * rnd(0.9, 1.2), s);
    crown.setColorAt(i, new THREE.Color().setHSL(rnd(0.22, 0.35), 0.5, rnd(0.28, 0.4)));
    boxes.push({ x0: p[0] - 0.6, x1: p[0] + 0.6, z0: p[1] - 0.6, z1: p[1] + 0.6 });
  });
}
{ // road markings
  const dashes = [], cross = [];
  for (let r = -H; r <= H; r++) for (let t = -EXT + 6; t < EXT; t += 10) {
    const m = ((t % CELL) + CELL) % CELL; if (m < 13 || m > CELL - 13) continue;
    dashes.push([r * CELL, t, 0.25, 4.5]); dashes.push([t, r * CELL, 4.5, 0.25]);
  }
  for (let i = -H; i <= H; i++) for (let j = -H; j <= H; j++) for (let s = -1; s <= 1; s += 2) for (let u = -6.5; u <= 6.5; u += 2) {
    cross.push([i * CELL + u, j * CELL + s * 10.5, 1, 3.2]); cross.push([i * CELL + s * 10.5, j * CELL + u, 3.2, 1]);
  }
  const marks = (arr, col) => {
    const m = inst(new THREE.BoxGeometry(1, 0.03, 1), std(col, { roughness: 0.9 }), arr.length, false);
    arr.forEach((a, i) => setI(m, i, a[0], 0.03, a[1], 0, a[2], 1, a[3]));
  };
  marks(dashes, 0xf2c230); marks(cross, 0xeeeeee);
}

/* traffic lights */
const nI = (2 * H + 1) ** 2;
const lampM = [{}, {}], lampI = [{}, {}];
{
  const poleI = inst(new THREE.CylinderGeometry(0.12, 0.16, 6.4, 6).translate(0, 3.45, 0), std(0x2b2f36), nI * 2, true);
  const headI = inst(new THREE.BoxGeometry(0.62, 1.9, 0.5), std(0x14161a), nI * 4, true);
  const lampG = new THREE.SphereGeometry(0.2, 8, 6), LC = { r: 0xff2a1a, y: 0xffb300, g: 0x22e06a };
  [0, 1].forEach(a => ['r', 'y', 'g'].forEach(k => {
    lampM[a][k] = new THREE.MeshStandardMaterial({ color: 0x111111, emissive: LC[k], emissiveIntensity: 0.05 });
    lampI[a][k] = inst(lampG, lampM[a][k], nI * 2, false);
  }));
  let pi = 0, hi = 0, li = [0, 0];
  for (let i = -H; i <= H; i++) for (let j = -H; j <= H; j++) for (const s of [1, -1]) {
    const px = i * CELL + s * 9.5, pz = j * CELL + s * 9.5, face = -s;
    setI(poleI, pi++, px, 0.25, pz);
    setI(headI, hi++, px, 5.7, pz, 0);
    setI(headI, hi++, px, 3.6, pz, PI / 2);
    ['r', 'y', 'g'].forEach((k, n) => {
      setI(lampI[0][k], li[0], px, 6.3 - n * 0.6, pz + face * 0.27, 0, 1, 1, 0.5);
      setI(lampI[1][k], li[1], px + face * 0.27, 4.2 - n * 0.6, pz, PI / 2, 1, 1, 0.5);
    });
    li[0]++; li[1]++;
  }
}
function lightState(a, t) {
  const p = t % 20;
  if (a === 0) return p < 7 ? 'g' : p < 9 ? 'y' : 'r';
  return p >= 10 && p < 17 ? 'g' : p >= 17 && p < 19 ? 'y' : 'r';
}
const lastLS = ['', ''];
function updateLights(t) {
  [0, 1].forEach(a => {
    const s = lightState(a, t); if (s === lastLS[a]) return; lastLS[a] = s;
    ['r', 'y', 'g'].forEach(k => { lampM[a][k].emissiveIntensity = k === s ? 2.4 : 0.05; });
  });
}

/* clouds */
const clouds = [], cm = new THREE.MeshBasicMaterial({ color: 0xffffff, fog: false, transparent: true, opacity: 0.9 });
for (let i = 0; i < 10; i++) {
  const c = new THREE.Group();
  for (let k = 0; k < 4; k++) {
    const s = new THREE.Mesh(new THREE.IcosahedronGeometry(rnd(10, 18), 0), cm);
    s.position.set(k * 14 - 20, rnd(-2, 3), rnd(-6, 6)); s.scale.y = 0.55; c.add(s);
  }
  c.position.set(rnd(-450, 450), rnd(120, 170), rnd(-450, 450)); scene.add(c); clouds.push(c);
}

/* ---------- car model ---------- */
function makeCar(color, isTaxi) {
  const g = new THREE.Group(), body = new THREE.Group(); g.add(body);
  const M = (c, o) => new THREE.MeshStandardMaterial(Object.assign({ color: c, roughness: 0.5, metalness: 0.2 }, o || {}));
  const paint = M(color, { roughness: 0.35, metalness: 0.5 }), dark = M(0x16181c, { roughness: 0.8 });
  const glass = M(0x7fa6c9, { roughness: 0.1, metalness: 0.6, transparent: true, opacity: 0.6 });
  const box = (w, h, l, m, x, y, z, p) => {
    const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, l), m); o.position.set(x, y, z); o.castShadow = true; (p || body).add(o); return o;
  };
  box(1.9, 0.62, 4.4, paint, 0, 0.68, 0);
  box(1.7, 0.55, 2.3, glass, 0, 1.27, -0.25);
  box(1.74, 0.1, 2.4, paint, 0, 1.6, -0.25);
  box(1.95, 0.22, 0.3, dark, 0, 0.5, 2.25); box(1.95, 0.22, 0.3, dark, 0, 0.5, -2.25);
  box(0.8, 0.2, 0.05, dark, 0, 0.7, 2.21);
  const hl = M(0xffffe0, { emissive: 0xffffcc, emissiveIntensity: 1 });
  const tail = M(0xaa0000, { emissive: 0xff1100, emissiveIntensity: 0.6 });
  [-0.68, 0.68].forEach(x => { box(0.4, 0.2, 0.05, hl, x, 0.78, 2.21); box(0.4, 0.2, 0.05, tail, x, 0.78, -2.21); });
  [-1.02, 1.02].forEach(x => box(0.15, 0.12, 0.22, dark, x, 1.05, 0.75));
  const wheels = [], fronts = [];
  const tire = new THREE.CylinderGeometry(0.38, 0.38, 0.26, 14).rotateZ(PI / 2);
  const hub = new THREE.CylinderGeometry(0.2, 0.2, 0.28, 10).rotateZ(PI / 2);
  const tm = M(0x111111, { roughness: 0.9 }), hm = M(0xbfc3c8, { metalness: 0.8, roughness: 0.3 });
  [[-0.95, 1.4], [0.95, 1.4], [-0.95, -1.4], [0.95, -1.4]].forEach(([x, z], i) => {
    const pv = new THREE.Group(); pv.position.set(x, 0.38, z);
    const w = new THREE.Group(), t = new THREE.Mesh(tire, tm), h = new THREE.Mesh(hub, hm);
    t.castShadow = true; w.add(t, h); pv.add(w); body.add(pv); wheels.push(w); if (i < 2) fronts.push(pv);
  });
  let sw = null;
  if (isTaxi) {
    const c = document.createElement('canvas'); c.width = 128; c.height = 48;
    const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, 128, 48);
    x.fillStyle = '#111'; x.font = 'bold 34px Arial'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText('TAXI', 64, 26);
    const st = M(0xffffff, { map: new THREE.CanvasTexture(c), emissive: 0xffffff, emissiveIntensity: 0.35 });
    st.emissiveMap = st.map;
    box(0.9, 0.26, 0.38, st, 0, 1.78, -0.25);
    const c2 = document.createElement('canvas'); c2.width = c2.height = 16;
    const y = c2.getContext('2d'); y.fillStyle = '#fff'; y.fillRect(0, 0, 16, 16); y.fillStyle = '#000'; y.fillRect(0, 0, 8, 8); y.fillRect(8, 8, 8, 8);
    const ct = new THREE.CanvasTexture(c2); ct.wrapS = ct.wrapT = THREE.RepeatWrapping; ct.repeat.set(30, 1);
    const cm2 = M(0xffffff, { map: ct });
    [-0.96, 0.96].forEach(xx => box(0.02, 0.14, 4.2, cm2, xx, 0.72, 0));
    box(1.6, 0.25, 0.4, dark, 0, 1.08, 0.72);                     // dashboard
    box(0.5, 0.12, 0.5, dark, 0.42, 0.88, -0.2); box(0.5, 0.5, 0.12, dark, 0.42, 1.15, -0.5);
    box(0.5, 0.12, 0.5, dark, -0.42, 0.88, -0.2); box(0.5, 0.5, 0.12, dark, -0.42, 1.15, -0.5);
    box(1.5, 0.12, 0.45, dark, 0, 0.9, -1.0); box(1.5, 0.5, 0.12, dark, 0, 1.15, -1.3);
    sw = new THREE.Group(); sw.position.set(0.42, 1.2, 0.5); sw.rotation.x = -0.5;
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.17, 0.025, 8, 20), dark);
    const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.03, 0.03), dark);
    ring.add(spoke); sw.add(ring); body.add(sw); sw.userData.ring = ring;
  }
  return { g, body, wheels, fronts, tail, sw };
}

const car = makeCar(0xffc107, true);
scene.add(car.g);

/* ---------- traffic ---------- */
const traffic = [];
const CCOL = [0xd9534f, 0x3b82f6, 0xeeeeee, 0x2e2e33, 0x4caf50, 0x9b59b6, 0xff7f50, 0x90a4ae];
for (let i = 0; i < (SMALL ? 12 : 18); i++) {
  const m = makeCar(CCOL[i % CCOL.length], false); scene.add(m.g);
  traffic.push({ m, axis: i % 2, r: 0, dir: 1, t: 0, v: 0, max: 8, stun: 0, x: 0, z: 0, hd: 0 });
}
function placeTraffic(c, i) {
  c.axis = i % 2; c.r = Math.floor(rnd(-H, H + 1)); c.dir = Math.random() < 0.5 ? -1 : 1;
  c.t = rnd(-EXT + 20, EXT - 20); c.max = rnd(7, 11); c.v = 0; c.stun = 0;
}
function updateTraffic(dt) {
  for (const c of traffic) {
    const lane = c.r * CELL + (c.axis === 0 ? -4 * c.dir : 4 * c.dir);
    const hd = c.axis === 0 ? (c.dir > 0 ? 0 : PI) : (c.dir > 0 ? PI / 2 : -PI / 2);
    let want = c.max;
    const s = c.t * c.dir, gap = (Math.floor(s / CELL) + 1) * CELL - s - 16, st = lightState(c.axis, time);
    if ((st === 'r' && gap > -2 && gap < 24) || (st === 'y' && gap > 8 && gap < 24)) want = Math.min(want, Math.sqrt(Math.max(0, gap) * 10));
    for (const o of traffic) {
      if (o === c || o.axis !== c.axis || o.r !== c.r || o.dir !== c.dir) continue;
      const ah = (o.t - c.t) * c.dir; if (ah > 0 && ah < 14) want = Math.min(want, Math.max(0, (ah - 6.5) * 2));
    }
    { const dx = S.x - c.x, dz = S.z - c.z, al = dx * Math.sin(hd) + dz * Math.cos(hd), la = dx * Math.cos(hd) - dz * Math.sin(hd);
      if (al > 0 && al < 13 && Math.abs(la) < 2.6) want = Math.min(want, Math.max(0, (al - 6) * 2)); }
    if (c.stun > 0) { c.stun -= dt; want = 0; }
    c.v += clamp(want - c.v, -10 * dt, 4.5 * dt);
    c.t += c.v * c.dir * dt;
    if (c.dir > 0 && c.t > EXT) c.t = -EXT; else if (c.dir < 0 && c.t < -EXT) c.t = EXT;
    c.x = c.axis === 0 ? lane : c.t; c.z = c.axis === 0 ? c.t : lane; c.hd = hd;
    c.m.g.position.set(c.x, 0, c.z); c.m.g.rotation.y = hd;
    c.m.wheels.forEach(w => w.rotation.x += c.v * dt / 0.38);
    c.m.tail.emissiveIntensity = want < c.v - 0.5 ? 2.5 : 0.6;
  }
}

/* ---------- mission marker ---------- */
const marker = new THREE.Group(); scene.add(marker);
const beamMat = new THREE.MeshBasicMaterial({ color: 0x2bff88, transparent: true, opacity: 0.28, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false });
const beam = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 2.2, 60, 20, 1, true), beamMat); beam.position.y = 30; marker.add(beam);
const ringMat = new THREE.MeshBasicMaterial({ color: 0x2bff88 });
const ring = new THREE.Mesh(new THREE.TorusGeometry(6, 0.25, 8, 40), ringMat); ring.rotation.x = PI / 2; ring.position.y = 0.5; marker.add(ring);
const person = new THREE.Group(); marker.add(person);
{
  const b = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.4, 1.1, 8), std(0xe4572e)); b.position.y = 0.55;
  const h = new THREE.Mesh(new THREE.SphereGeometry(0.28, 10, 8), std(0xf1c9a5)); h.position.y = 1.35;
  const l = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 0.7, 8), std(0x2b3a67)); l.position.y = 0.0;
  person.add(b, h, l); person.position.y = 0.4; person.traverse(o => o.castShadow = true);
}

/* ---------- game state ---------- */
const S = { x: -4, z: -30, y: 0, h: 0, v: 0, pv: 0, steer: 0, camH: 0, health: 100, money: 0, trips: 0, mission: null };
let state = 'menu', time = 0, camMode = 0, shake = 0, hitCd = 0, orbit = 0, pitch = 0, roll = 0, snapCam = true, muted = false, best = 0;
try { best = +localStorage.getItem('taxi3d_best') || 0; } catch (e) {}
$('best').textContent = best;

function roadPoint() {
  const axis = Math.random() < 0.5 ? 0 : 1, r = Math.floor(rnd(-H, H + 1)), b = Math.floor(rnd(-H, H));
  const t = (b + 0.5) * CELL + rnd(-18, 18), side = Math.random() < 0.5 ? -4.5 : 4.5;
  return axis === 0 ? { x: r * CELL + side, z: t } : { x: t, z: r * CELL + side };
}
function newMission() {
  let p, n = 0;
  do { p = roadPoint(); n++; } while (Math.hypot(p.x - S.x, p.z - S.z) < 70 && n < 30);
  S.mission = { phase: 'pickup', x: p.x, z: p.z, reward: 0, time: 0, limit: 0 };
  setMarker();
}
function setMarker() {
  const m = S.mission, pick = m.phase === 'pickup';
  marker.position.set(m.x, 0.3, m.z);
  const col = pick ? 0x2bff88 : 0xff5a4a;
  beamMat.color.setHex(col); ringMat.color.setHex(col); person.visible = pick;
  $('mTitle').textContent = pick ? 'PICK UP PASSENGER' : 'DROP OFF PASSENGER';
  $('mTitle').className = 'mt' + (pick ? '' : ' drop');
}
function updateMission(dt) {
  const m = S.mission, dx = m.x - S.x, dz = m.z - S.z, d = Math.hypot(dx, dz), inside = d < 7;
  if (m.phase === 'drop') m.time -= dt;
  if (inside && Math.abs(S.v) < 6) {
    if (m.phase === 'pickup') {
      let p, n = 0;
      do { p = roadPoint(); n++; } while ((Math.hypot(p.x - S.x, p.z - S.z) < 130 || Math.hypot(p.x - S.x, p.z - S.z) > 400) && n < 40);
      const dist = Math.hypot(p.x - S.x, p.z - S.z);
      Object.assign(m, { phase: 'drop', x: p.x, z: p.z, reward: Math.round(15 + dist * 0.18), limit: dist / 7 + 25 }); m.time = m.limit;
      setMarker(); toast('Passenger on board!', 'info');
    } else {
      const bonus = m.time > 0 ? Math.round(m.reward * 0.5 * m.time / m.limit) : 0, tot = m.reward + bonus;
      S.money += tot; S.trips++; S.health = Math.min(100, S.health + 10);
      toast('+$' + tot + (bonus ? '  (bonus $' + bonus + ')' : ''), 'good'); newMission();
    }
  }
  const mm = S.mission;
  const rel = angDiff(S.h, Math.atan2(mm.x - S.x, mm.z - S.z));
  $('arr').style.transform = 'rotate(' + (-rel * 180 / PI) + 'deg)';
  $('mDist').textContent = Math.round(Math.hypot(mm.x - S.x, mm.z - S.z)) + ' m';
  if (mm.phase === 'drop') {
    const t = Math.max(0, Math.ceil(mm.time));
    $('mTime').textContent = '$' + mm.reward + ' · ' + Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0');
    $('mTime').style.color = mm.time <= 0 ? '#ff6b5c' : '';
    $('mText').textContent = mm.time <= 0 ? 'Late! No time bonus' : 'Stop inside the red circle';
  } else { $('mTime').textContent = ''; $('mText').textContent = 'Stop inside the green circle'; }
  if (inside && Math.abs(S.v) >= 6) $('mText').textContent = 'Slow down to stop!';
}

/* ---------- input ---------- */
const keys = {}, touch = {};
addEventListener('keydown', e => {
  keys[e.code] = true;
  if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
  if (e.repeat) return;
  if (e.code === 'KeyC' && state === 'play') toggleCam();
  if (e.code === 'KeyH') horn();
  if (e.code === 'Escape' || e.code === 'KeyP') { if (state === 'play') pause(); else if (state === 'pause') resume(); }
  if (e.code === 'KeyR' && state === 'over') startGame();
  if (e.code === 'Enter' && state === 'menu') startGame();
});
addEventListener('keyup', e => { keys[e.code] = false; });
addEventListener('blur', () => { for (const k in keys) keys[k] = false; if (state === 'play') pause(); });
document.addEventListener('visibilitychange', () => { if (document.hidden && state === 'play') pause(); });
document.querySelectorAll('[data-k]').forEach(b => {
  const k = b.dataset.k;
  b.addEventListener('pointerdown', e => { e.preventDefault(); touch[k] = 1; b.classList.add('on'); if (k === 'horn') horn(); });
  ['pointerup', 'pointercancel', 'pointerleave'].forEach(t => b.addEventListener(t, e => { e.preventDefault(); touch[k] = 0; b.classList.remove('on'); }));
  b.addEventListener('contextmenu', e => e.preventDefault());
});
const readInput = () => ({
  up: keys.KeyW || keys.ArrowUp || touch.gas, down: keys.KeyS || keys.ArrowDown || touch.brake,
  left: keys.KeyA || keys.ArrowLeft || touch.left, right: keys.KeyD || keys.ArrowRight || touch.right, hand: keys.Space
});

/* ---------- audio ---------- */
let AC = null, eng = null, engG = null;
function initAudio() {
  if (AC) { if (AC.state === 'suspended') AC.resume(); return; }
  try {
    AC = new (window.AudioContext || window.webkitAudioContext)();
    eng = AC.createOscillator(); eng.type = 'sawtooth';
    const f = AC.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 380;
    engG = AC.createGain(); engG.gain.value = 0;
    eng.connect(f); f.connect(engG); engG.connect(AC.destination); eng.start();
  } catch (e) { AC = null; }
}
function audioUpdate() {
  if (!AC) return;
  engG.gain.setTargetAtTime(state === 'play' && !muted ? 0.03 + Math.abs(S.v) / MAXV * 0.03 : 0, AC.currentTime, 0.1);
  eng.frequency.setTargetAtTime(45 + Math.abs(S.v) * 3.2, AC.currentTime, 0.1);
}
function horn() {
  if (!AC || muted || state !== 'play') return;
  [420, 530].forEach(fq => {
    const o = AC.createOscillator(), g = AC.createGain(); o.type = 'square'; o.frequency.value = fq;
    g.gain.setValueAtTime(0.05, AC.currentTime); g.gain.exponentialRampToValueAtTime(0.001, AC.currentTime + 0.45);
    o.connect(g); g.connect(AC.destination); o.start(); o.stop(AC.currentTime + 0.5);
  });
}

/* ---------- physics ---------- */
function onRoadAt(x, z) {
  const u = ((x % CELL) + CELL) % CELL, w = ((z % CELL) + CELL) % CELL;
  return u < 8 || u > CELL - 8 || w < 8 || w > CELL - 8;
}
function collide() {
  let imp = 0; const R = 1.15;
  for (const o of [1.3, -1.3]) {
    let cx = S.x + Math.sin(S.h) * o, cz = S.z + Math.cos(S.h) * o;
    for (const b of boxes) {
      if (cx < b.x0 - R || cx > b.x1 + R || cz < b.z0 - R || cz > b.z1 + R) continue;
      const qx = clamp(cx, b.x0, b.x1), qz = clamp(cz, b.z0, b.z1);
      let dx = cx - qx, dz = cz - qz, d = Math.hypot(dx, dz);
      if (d < R) {
        if (d < 1e-4) { dx = cx - (b.x0 + b.x1) / 2; dz = cz - (b.z0 + b.z1) / 2; d = Math.hypot(dx, dz) || 1; }
        const p = R - d; S.x += dx / d * p; S.z += dz / d * p; imp = Math.max(imp, Math.abs(S.v));
        cx = S.x + Math.sin(S.h) * o; cz = S.z + Math.cos(S.h) * o;
      }
    }
    for (const c of traffic) {
      if (Math.abs(c.x - cx) > 7 || Math.abs(c.z - cz) > 7) continue;
      for (const q of [1.3, -1.3]) {
        const ox = c.x + Math.sin(c.hd) * q, oz = c.z + Math.cos(c.hd) * q, dx = cx - ox, dz = cz - oz, d = Math.hypot(dx, dz);
        if (d < 2.3) {
          const p = (2.3 - d) / (d || 1); S.x += dx * p; S.z += dz * p;
          imp = Math.max(imp, Math.abs(S.v) + c.v * 0.5); c.stun = 1.2;
          cx = S.x + Math.sin(S.h) * o; cz = S.z + Math.cos(S.h) * o;
        }
      }
    }
  }
  return imp;
}
function updatePlayer(dt) {
  const i = readInput(); let v = S.v;
  if (i.up && !i.down) v += (v < -0.5 ? 30 : 15 * (1 - Math.max(0, v) / MAXV)) * dt;
  else if (i.down && !i.up) { if (v > 0.5) v -= 34 * dt; else v -= 9 * clamp(1 + v / 10, 0, 1) * dt; }
  else v -= Math.sign(v) * Math.min(Math.abs(v), (3.5 + 0.003 * v * v) * dt);
  if (i.hand) v -= Math.sign(v) * Math.min(Math.abs(v), 26 * dt);
  v = clamp(v, -10, MAXV);
  const tgt = (i.left ? 1 : 0) - (i.right ? 1 : 0);
  S.steer += (tgt - S.steer) * Math.min(1, (tgt ? 7 : 10) * dt);
  const maxS = lerp(0.6, 0.1, clamp(Math.abs(v) / 28, 0, 1));
  S.h += v / 2.7 * Math.tan(S.steer * maxS) * dt;
  S.x += Math.sin(S.h) * v * dt; S.z += Math.cos(S.h) * v * dt;
  const onRoad = onRoadAt(S.x, S.z);
  if (!onRoad) v -= Math.sign(v) * Math.min(Math.abs(v), 4 * dt);
  S.y += ((onRoad ? 0 : 0.25) - S.y) * Math.min(1, dt * 12);
  S.v = v;
  const B = EXT - 3;
  if (Math.abs(S.x) > B) { S.x = clamp(S.x, -B, B); S.v *= 0.85; }
  if (Math.abs(S.z) > B) { S.z = clamp(S.z, -B, B); S.v *= 0.85; }
  hitCd -= dt;
  const imp = collide();
  if (imp > 0) {
    S.v *= 0.3;
    if (imp > 4 && hitCd <= 0) {
      hitCd = 0.6; const dmg = Math.round(imp * 3.2);
      S.health -= dmg; shake = clamp(imp / 14, 0.25, 1);
      const f = $('flash'); f.classList.remove('on'); void f.offsetWidth; f.classList.add('on');
      toast('-' + dmg + ' damage', 'bad');
      if (S.health <= 0) { S.health = 0; gameOver(); }
    }
  }
}

/* ---------- camera & visuals ---------- */
const tmp = new V3(), tmp2 = new V3();
function updateCar(dt) {
  car.g.position.set(S.x, S.y, S.z); car.g.rotation.y = S.h;
  const acc = (S.v - S.pv) / Math.max(dt, 1e-3); S.pv = S.v;
  pitch += (-clamp(acc * 0.004, -0.05, 0.05) - pitch) * Math.min(1, dt * 8);
  roll += (clamp(S.steer * S.v * 0.0025, -0.06, 0.06) - roll) * Math.min(1, dt * 6);
  car.body.rotation.x = pitch; car.body.rotation.z = roll;
  const bump = !onRoadAt(S.x, S.z) ? Math.sin(time * 40) * 0.01 * Math.abs(S.v) / 10 : 0; car.body.position.y = bump;
  car.wheels.forEach(w => w.rotation.x += S.v * dt / 0.38);
  const maxS = lerp(0.6, 0.1, clamp(Math.abs(S.v) / 28, 0, 1));
  car.fronts.forEach(f => f.rotation.y = S.steer * Math.max(maxS, 0.3));
  if (car.sw) car.sw.userData.ring.rotation.z = S.steer * 1.4;
  const i = readInput(); car.tail.emissiveIntensity = (i.down && S.v > 0.5) || i.hand ? 2.5 : 0.6;
}
function updateCamera(dt) {
  shake = Math.max(0, shake - dt * 2.2);
  if (state === 'menu' || state === 'over') {
    orbit += dt * 0.25;
    camera.position.set(S.x + Math.cos(orbit) * 9, S.y + 3.2, S.z + Math.sin(orbit) * 9);
    camera.lookAt(S.x, 1, S.z); camera.fov = 55; camera.updateProjectionMatrix(); snapCam = true; return;
  }
  const sx = (Math.random() - 0.5) * shake * 0.5, sy = (Math.random() - 0.5) * shake * 0.5;
  if (camMode === 0) {
    if (snapCam) S.camH = S.h; else S.camH += angDiff(S.camH, S.h) * Math.min(1, dt * 3.5);
    const d = 8.2 + Math.max(0, S.v) * 0.07;
    tmp.set(S.x - Math.sin(S.camH) * d, S.y + 3.6 + Math.abs(S.v) * 0.03, S.z - Math.cos(S.camH) * d);
    if (snapCam) camera.position.copy(tmp); else camera.position.lerp(tmp, Math.min(1, dt * 9));
    camera.position.x += sx; camera.position.y += sy;
    camera.lookAt(S.x + Math.sin(S.camH) * 6, S.y + 1.3, S.z + Math.cos(S.camH) * 6);
    camera.fov = lerp(camera.fov, 62 + Math.abs(S.v) * 0.7, Math.min(1, dt * 4));
  } else {
    car.g.updateMatrixWorld(true);
    car.body.localToWorld(tmp.set(0.42, 1.33, 0.15)); camera.position.copy(tmp); camera.position.x += sx * 0.3; camera.position.y += sy * 0.3;
    car.body.localToWorld(tmp2.set(0.42 + S.steer * 1.2, 1.3, 15)); camera.lookAt(tmp2);
    camera.fov = lerp(camera.fov, 74 + Math.abs(S.v) * 0.5, Math.min(1, dt * 4));
  }
  camera.updateProjectionMatrix(); snapCam = false;
}
function toggleCam() { camMode = 1 - camMode; snapCam = true; $('bCam').textContent = camMode ? '🚕' : '📷'; toast(camMode ? 'Driver view' : 'Chase view', 'info'); }

/* ---------- UI ---------- */
function toast(msg, cls) {
  const t = $('toast'); t.textContent = msg; t.className = cls || 'info'; void t.offsetWidth; t.classList.add('show');
}
function updateHUD() {
  const kmh = Math.round(Math.abs(S.v) * 3.6);
  $('spd').textContent = kmh; $('gauge').style.setProperty('--p', clamp(Math.abs(S.v) / MAXV, 0, 1).toFixed(3));
  $('money').textContent = S.money; $('trips').textContent = S.trips;
  const hp = $('hp'); hp.style.width = S.health + '%';
  hp.style.background = S.health > 55 ? 'linear-gradient(90deg,#3ddc84,#c6f04a)' : S.health > 25 ? 'linear-gradient(90deg,#ffb300,#ffd54a)' : 'linear-gradient(90deg,#ff3b30,#ff7a5c)';
}
const show = (id, on) => $(id).classList.toggle('hidden', !on);
function showOnly(menu, hud, pause, over) { show('menu', menu); show('hud', hud); show('pause', pause); show('over', over); }
function startGame() {
  initAudio();
  Object.assign(S, { x: -4, z: -30, y: 0, h: 0, v: 0, pv: 0, steer: 0, camH: 0, health: 100, money: 0, trips: 0 });
  pitch = roll = 0; hitCd = 0; shake = 0; snapCam = true;
  traffic.forEach(placeTraffic);
  traffic.forEach((c, i) => { if (Math.hypot(c.x - S.x, c.z - S.z) < 40) c.t += 120 * (c.dir > 0 ? -1 : 1); });
  newMission(); state = 'play'; showOnly(false, true, false, false); updateHUD();
  toast('Find your first passenger!', 'info');
}
function pause() { if (state !== 'play') return; state = 'pause'; showOnly(false, true, true, false); }
function resume() { if (state !== 'pause') return; state = 'play'; initAudio(); showOnly(false, true, false, false); }
function toMenu() { state = 'menu'; showOnly(true, false, false, false); $('best').textContent = best; }
function gameOver() {
  state = 'over'; S.v = 0;
  if (S.money > best) { best = S.money; try { localStorage.setItem('taxi3d_best', best); } catch (e) {} }
  $('oMoney').textContent = S.money; $('oTrips').textContent = S.trips; $('oBest').textContent = best;
  showOnly(false, false, false, true);
}
$('bPlay').onclick = startGame;
$('bResume').onclick = resume;
$('bRestart1').onclick = startGame; $('bRestart2').onclick = startGame;
$('bMenu1').onclick = toMenu; $('bMenu2').onclick = toMenu;
$('bPause').onclick = () => (state === 'play' ? pause() : resume());
$('bCam').onclick = toggleCam;
$('bMute').onclick = () => { muted = !muted; $('bMute').textContent = muted ? '🔇' : '🔊'; };

/* ---------- main loop ---------- */
let last = performance.now();
function loop(now) {
  requestAnimationFrame(loop);
  const dt = Math.min(0.05, (now - last) / 1000); last = now;
  if (state !== 'pause') {
    time += dt;
    if (state === 'play') { updatePlayer(dt); if (state === 'play') { updateMission(dt); updateHUD(); } }
    if (state === 'play' || state === 'menu') updateTraffic(dt);
    updateLights(time);
    updateCar(dt); updateCamera(dt); audioUpdate();
    ring.scale.setScalar(1 + Math.sin(time * 4) * 0.04); beam.rotation.y += dt * 0.6;
    person.position.y = 0.4 + Math.abs(Math.sin(time * 3)) * 0.25; person.rotation.y += dt;
    marker.visible = state === 'play';
    clouds.forEach(c => { c.position.x += dt * 2; if (c.position.x > 520) c.position.x = -520; });
    sun.position.set(S.x + 60, 100, S.z + 40); sun.target.position.set(S.x, 0, S.z); sun.target.updateMatrixWorld();
  }
  renderer.render(scene, camera);
}

/* boot */
traffic.forEach(placeTraffic);
newMission();
updateTraffic(0.016);
$('loading').classList.add('hidden');
toMenu();
requestAnimationFrame(loop);
})();
