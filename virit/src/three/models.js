// Procedural low-poly models built from primitives. Every model is original to VIRIT.
// Units face +X, stand on y = 0, 1 world unit = 1 map tile. Buildings are centred on their footprint.
// A model is a set of merged geometries with vertex colours, one per material slot:
//   body (lit), glow (unlit, blooms), turret / turretGlow (rotate around `pivot`), spin (rotates around Y).
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { SLOT_COLORS } from '../config.js';

const col = (h) => new THREE.Color(h);
const E = new THREE.Euler();
const Q = new THREE.Quaternion();
const M = new THREE.Matrix4();
const V = new THREE.Vector3();
const S = new THREE.Vector3();

function hash3(x, y, z, s) {
  let h = Math.sin(x * 127.1 + y * 311.7 + z * 74.7 + s * 19.3) * 43758.5453;
  return h - Math.floor(h);
}
function vnoise(x, y, z, s) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const xf = x - xi, yf = y - yi, zf = z - zi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf), w = zf * zf * (3 - 2 * zf);
  let r = 0;
  for (let dz = 0; dz < 2; dz++) for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) {
    const k = (dx ? u : 1 - u) * (dy ? v : 1 - v) * (dz ? w : 1 - w);
    r += k * hash3(xi + dx, yi + dy, zi + dz, s);
  }
  return r;
}

// Displace an indexed geometry along its normals with value noise: organic, lumpy surfaces.
export function lumpy(geo, amp, freq, seed = 1) {
  geo.computeVertexNormals();
  const p = geo.attributes.position, n = geo.attributes.normal;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const d = (vnoise(x * freq, y * freq, z * freq, seed) - 0.5) * 2 * amp;
    p.setXYZ(i, x + n.getX(i) * d, y + n.getY(i) * d, z + n.getZ(i) * d);
  }
  geo.computeVertexNormals();
  return geo;
}

class Kit {
  constructor() { this.parts = {}; }
  add(geo, color, o = {}) {
    let g = geo.index ? geo.toNonIndexed() : geo;
    if (!g.attributes.normal) g.computeVertexNormals();
    for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
    E.set(...(o.rot || [0, 0, 0]));
    Q.setFromEuler(E);
    const sc = o.scale ? (Array.isArray(o.scale) ? o.scale : [o.scale, o.scale, o.scale]) : [1, 1, 1];
    M.compose(V.set(...(o.pos || [0, 0, 0])), Q, S.set(...sc));
    g.applyMatrix4(M);
    const c = col(color);
    const n = g.attributes.position.count;
    const arr = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      // a touch of per-face shade variation keeps flat colours from looking plastic
      const f = o.flat ? 1 : 0.94 + 0.12 * hash3(Math.floor(i / 3), n, 3, 7);
      arr[i * 3] = c.r * f; arr[i * 3 + 1] = c.g * f; arr[i * 3 + 2] = c.b * f;
    }
    g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
    const part = o.part || 'body';
    (this.parts[part] || (this.parts[part] = [])).push(g);
    return this;
  }
  box(w, h, d, color, pos, o = {}) { return this.add(new THREE.BoxGeometry(w, h, d), color, { ...o, pos }); }
  cyl(rt, rb, h, color, pos, o = {}) { return this.add(new THREE.CylinderGeometry(rt, rb, h, o.seg || 12, 1, !!o.open), color, { ...o, pos }); }
  sphere(r, color, pos, o = {}) {
    const g = new THREE.SphereGeometry(r, o.ws || 12, o.hs || 9);
    if (o.lump) lumpy(g, o.lump, o.freq || 4, o.seed || 1);
    return this.add(g, color, { ...o, pos });
  }
  cone(r, h, color, pos, o = {}) { return this.add(new THREE.ConeGeometry(r, h, o.seg || 8), color, { ...o, pos }); }
  ico(r, color, pos, o = {}) {
    const g = new THREE.IcosahedronGeometry(r, o.detail || 0);
    if (o.lump) lumpy(g, o.lump, o.freq || 3, o.seed || 1);
    return this.add(g, color, { ...o, pos });
  }
  torus(r, t, color, pos, o = {}) { return this.add(new THREE.TorusGeometry(r, t, o.rs || 6, o.ts || 18, o.arc || Math.PI * 2), color, { ...o, pos }); }
  build(extra = {}) {
    const out = { ...extra };
    for (const [k, list] of Object.entries(this.parts)) {
      out[k] = mergeGeometries(list, false);
      out[k].computeBoundingBox();
      out[k].computeBoundingSphere();
    }
    return out;
  }
}

// ---------------- palette ----------------
const P = {
  concrete: '#8f8b82', concreteDark: '#6c6961', steel: '#4a4f57', steelDark: '#2e3238', panel: '#646a72',
  hazard: '#e0a526', black: '#1d1f22', glass: '#9fe8ff', amber: '#ffb347', cyan: '#5fe4ff', olive: '#5b6146',
  skin: '#c9a184', cloth: '#4d5a45', rubber: '#25272a',
  flesh: '#7d2c5f', fleshDark: '#3b0f31', membrane: '#a14a8c', bone: '#dccaa4', sinew: '#a8507e',
  virit: '#c58bff', acid: '#a6ff5a', ichor: '#ff7ad9', crystal: '#b56cff',
};

// ---------------- human infantry ----------------
function soldier(k, team, opt = {}) {
  const cloth = opt.cloth || P.cloth;
  // legs
  k.box(0.09, 0.24, 0.08, cloth, [0, 0.12, -0.06]);
  k.box(0.09, 0.24, 0.08, cloth, [0.02, 0.12, 0.06]);
  k.box(0.11, 0.05, 0.09, P.rubber, [0.02, 0.025, -0.06]);
  k.box(0.11, 0.05, 0.09, P.rubber, [0.04, 0.025, 0.06]);
  // torso + vest in team colour
  k.box(0.14, 0.22, 0.22, cloth, [0, 0.35, 0]);
  k.box(0.16, 0.14, 0.24, team.dark, [0.01, 0.38, 0]);
  k.box(0.04, 0.05, 0.25, team.main, [0.07, 0.43, 0], { flat: true });
  // arms
  k.box(0.07, 0.2, 0.07, cloth, [0.05, 0.33, -0.15], { rot: [0.3, 0, 0.6] });
  k.box(0.07, 0.2, 0.07, cloth, [0.07, 0.33, 0.15], { rot: [-0.3, 0, 0.6] });
  // head + helmet
  k.sphere(0.065, P.skin, [0.02, 0.53, 0], { ws: 8, hs: 6 });
  k.sphere(0.078, opt.helmet || team.main, [0.01, 0.56, 0], { ws: 9, hs: 5, scale: [1, 0.75, 1] });
  k.box(0.03, 0.02, 0.1, P.glass, [0.075, 0.535, 0], { part: 'glow' });
}

function engineer(team) {
  const k = new Kit();
  soldier(k, team, { helmet: P.hazard, cloth: '#5d5a4c' });
  k.box(0.12, 0.2, 0.18, P.steel, [-0.12, 0.38, 0]);
  k.box(0.02, 0.06, 0.06, P.amber, [-0.19, 0.44, 0.04], { part: 'glow' });
  k.cyl(0.015, 0.015, 0.22, P.steelDark, [0.16, 0.33, -0.16], { rot: [0, 0, 1.2], seg: 5 });
  k.box(0.05, 0.05, 0.08, P.hazard, [0.26, 0.37, -0.16]);
  return k.build({ height: 0.62, muzzle: [0.2, 0.33, -0.1] });
}
function rifleman(team) {
  const k = new Kit();
  soldier(k, team);
  k.box(0.36, 0.04, 0.04, P.black, [0.2, 0.34, -0.08]);
  k.box(0.08, 0.07, 0.04, P.steel, [0.12, 0.31, -0.08]);
  k.box(0.08, 0.14, 0.14, P.olive, [-0.1, 0.38, 0]);
  return k.build({ height: 0.62, muzzle: [0.4, 0.34, -0.08] });
}
function flamer(team) {
  const k = new Kit();
  soldier(k, team, { cloth: '#5a4a3c' });
  k.cyl(0.05, 0.05, 0.26, '#b3462f', [-0.12, 0.38, -0.06], { seg: 8 });
  k.cyl(0.05, 0.05, 0.26, '#b3462f', [-0.12, 0.38, 0.06], { seg: 8 });
  k.cyl(0.025, 0.03, 0.3, P.steelDark, [0.2, 0.32, -0.08], { rot: [0, 0, Math.PI / 2], seg: 6 });
  k.cyl(0.015, 0.015, 0.03, P.amber, [0.36, 0.32, -0.08], { rot: [0, 0, Math.PI / 2], seg: 6, part: 'glow' });
  return k.build({ height: 0.62, muzzle: [0.37, 0.32, -0.08] });
}
function rocketeer(team) {
  const k = new Kit();
  soldier(k, team);
  k.cyl(0.05, 0.05, 0.5, P.olive, [0.04, 0.5, 0.12], { rot: [0, 0, Math.PI / 2], seg: 8 });
  k.cyl(0.055, 0.055, 0.06, team.main, [0.26, 0.5, 0.12], { rot: [0, 0, Math.PI / 2], seg: 8 });
  k.box(0.08, 0.12, 0.05, P.steelDark, [0.0, 0.42, 0.12]);
  return k.build({ height: 0.64, muzzle: [0.3, 0.5, 0.12] });
}

// ---------------- human vehicles ----------------
function apc(team) {
  const k = new Kit();
  for (const x of [-0.28, 0, 0.28]) for (const z of [-0.27, 0.27]) {
    k.cyl(0.11, 0.11, 0.09, P.rubber, [x, 0.11, z], { rot: [Math.PI / 2, 0, 0], seg: 10 });
    k.cyl(0.05, 0.05, 0.1, P.steel, [x, 0.11, z], { rot: [Math.PI / 2, 0, 0], seg: 6 });
  }
  k.box(0.86, 0.22, 0.46, team.dark, [0, 0.25, 0]);
  k.box(0.3, 0.16, 0.44, team.dark, [0.4, 0.2, 0], { rot: [0, 0, 0.6] });
  k.box(0.6, 0.12, 0.42, P.panel, [-0.08, 0.41, 0]);
  k.box(0.6, 0.03, 0.47, team.main, [-0.08, 0.33, 0], { flat: true });
  k.box(0.03, 0.05, 0.3, P.glass, [0.23, 0.43, 0], { part: 'glow' });
  k.box(0.02, 0.04, 0.06, P.amber, [0.47, 0.27, -0.17], { part: 'glow' });
  k.box(0.02, 0.04, 0.06, P.amber, [0.47, 0.27, 0.17], { part: 'glow' });
  // turret
  k.cyl(0.12, 0.14, 0.1, P.steel, [0, 0.05, 0], { part: 'turret', seg: 8 });
  k.box(0.3, 0.035, 0.035, P.black, [0.18, 0.07, -0.03], { part: 'turret' });
  k.box(0.3, 0.035, 0.035, P.black, [0.18, 0.07, 0.03], { part: 'turret' });
  return k.build({ height: 0.62, pivot: [-0.05, 0.47, 0], muzzle: [0.33, 0.07, 0] });
}
function tank(team) {
  const k = new Kit();
  for (const z of [-0.33, 0.33]) {
    k.box(1.06, 0.2, 0.2, P.rubber, [0, 0.12, z]);
    for (let i = 0; i < 5; i++) k.cyl(0.075, 0.075, 0.21, P.steelDark, [-0.4 + i * 0.2, 0.09, z], { rot: [Math.PI / 2, 0, 0], seg: 8 });
    k.box(1.0, 0.04, 0.24, P.steel, [0, 0.235, z]);
  }
  k.box(0.98, 0.2, 0.5, team.dark, [0, 0.3, 0]);
  k.box(0.22, 0.14, 0.5, team.dark, [0.52, 0.27, 0], { rot: [0, 0, 0.7] });
  k.box(0.2, 0.08, 0.3, P.steel, [-0.42, 0.42, 0]);
  k.box(0.02, 0.04, 0.06, P.amber, [0.56, 0.3, -0.2], { part: 'glow' });
  k.box(0.02, 0.04, 0.06, P.amber, [0.56, 0.3, 0.2], { part: 'glow' });
  // turret
  k.box(0.5, 0.18, 0.42, team.main, [0, 0.09, 0], { part: 'turret' });
  k.box(0.18, 0.12, 0.34, team.dark, [0.28, 0.07, 0], { part: 'turret', rot: [0, 0, -0.5] });
  k.box(0.2, 0.06, 0.2, P.steel, [-0.1, 0.21, 0.08], { part: 'turret' });
  k.cyl(0.04, 0.045, 0.7, P.steelDark, [0.62, 0.1, 0], { part: 'turret', rot: [0, 0, Math.PI / 2], seg: 8 });
  k.cyl(0.06, 0.06, 0.1, P.steelDark, [0.95, 0.1, 0], { part: 'turret', rot: [0, 0, Math.PI / 2], seg: 8 });
  k.box(0.03, 0.03, 0.08, P.cyan, [-0.26, 0.16, -0.18], { part: 'turretGlow' });
  return k.build({ height: 0.66, pivot: [-0.04, 0.4, 0], muzzle: [1.0, 0.1, 0] });
}
function artillery(team) {
  const k = new Kit();
  for (const x of [-0.36, -0.1, 0.28]) for (const z of [-0.3, 0.3]) k.cyl(0.12, 0.12, 0.1, P.rubber, [x, 0.12, z], { rot: [Math.PI / 2, 0, 0], seg: 10 });
  k.box(1.0, 0.14, 0.5, P.steel, [0, 0.24, 0]);
  k.box(0.3, 0.26, 0.46, team.dark, [0.38, 0.4, 0]);
  k.box(0.04, 0.1, 0.36, P.glass, [0.54, 0.45, 0], { part: 'glow' });
  k.box(0.42, 0.14, 0.44, team.main, [-0.18, 0.38, 0]);
  k.cyl(0.1, 0.12, 0.16, P.steelDark, [-0.2, 0.5, 0], { seg: 10 });
  k.cyl(0.055, 0.065, 1.1, P.steelDark, [0.18, 0.78, 0], { rot: [0, 0, -1.05], seg: 8 });
  k.box(0.18, 0.12, 0.2, P.steel, [-0.24, 0.56, 0], { rot: [0, 0, -0.5] });
  k.box(0.08, 0.3, 0.06, P.steel, [-0.5, 0.15, -0.28], { rot: [0, 0, 0.5] });
  k.box(0.08, 0.3, 0.06, P.steel, [-0.5, 0.15, 0.28], { rot: [0, 0, 0.5] });
  return k.build({ height: 1.1, muzzle: [0.65, 1.05, 0] });
}

// ---------------- infected ----------------
function scavenger(team) {
  const k = new Kit();
  k.sphere(0.2, P.flesh, [0, 0.2, 0], { scale: [1.5, 0.7, 1], lump: 0.03, seed: 2 });
  k.sphere(0.1, P.fleshDark, [0.28, 0.18, 0], { scale: [1.2, 0.8, 1], lump: 0.015 });
  for (let i = 0; i < 3; i++) for (const s of [-1, 1]) {
    const x = -0.15 + i * 0.15;
    k.cone(0.025, 0.32, P.bone, [x, 0.12, s * 0.2], { rot: [s * 1.0, 0, -0.2 + i * 0.2], seg: 5 });
  }
  k.sphere(0.13, P.membrane, [-0.12, 0.32, 0], { lump: 0.02, seed: 5 });
  k.sphere(0.07, team.light, [-0.12, 0.38, 0], { part: 'glow', ws: 8, hs: 6 });
  k.sphere(0.025, P.virit, [0.37, 0.21, -0.04], { part: 'glow', ws: 6, hs: 4 });
  k.sphere(0.025, P.virit, [0.37, 0.21, 0.04], { part: 'glow', ws: 6, hs: 4 });
  return k.build({ height: 0.46, muzzle: [0.4, 0.2, 0] });
}
function walkerBody(k, team, sc = 1, seed = 1) {
  k.box(0.09 * sc, 0.26 * sc, 0.08 * sc, P.fleshDark, [0, 0.13 * sc, -0.07 * sc], { rot: [0, 0, 0.15] });
  k.box(0.09 * sc, 0.26 * sc, 0.08 * sc, P.fleshDark, [0.03 * sc, 0.13 * sc, 0.07 * sc], { rot: [0, 0, -0.15] });
  k.sphere(0.13 * sc, P.flesh, [0.04 * sc, 0.38 * sc, 0], { scale: [0.9, 1.25, 1.2], lump: 0.025 * sc, seed });
  k.sphere(0.07 * sc, P.membrane, [0.16 * sc, 0.48 * sc, 0], { lump: 0.012 * sc, seed: seed + 3 });
  k.box(0.07 * sc, 0.3 * sc, 0.06 * sc, P.flesh, [0.14 * sc, 0.32 * sc, -0.15 * sc], { rot: [0.25, 0, 0.9] });
  k.box(0.07 * sc, 0.3 * sc, 0.06 * sc, P.flesh, [0.14 * sc, 0.32 * sc, 0.15 * sc], { rot: [-0.25, 0, 0.9] });
  k.sphere(0.04 * sc, team.light, [-0.05 * sc, 0.44 * sc, 0.08 * sc], { part: 'glow', ws: 6, hs: 5 });
  k.sphere(0.02 * sc, P.virit, [0.22 * sc, 0.5 * sc, -0.03 * sc], { part: 'glow', ws: 5, hs: 4 });
  k.sphere(0.02 * sc, P.virit, [0.22 * sc, 0.5 * sc, 0.03 * sc], { part: 'glow', ws: 5, hs: 4 });
}
function walker(team) {
  const k = new Kit();
  walkerBody(k, team, 1, 3);
  return k.build({ height: 0.6, muzzle: [0.28, 0.35, 0] });
}
function leaper(team) {
  const k = new Kit();
  for (const s of [-1, 1]) {
    k.box(0.05, 0.22, 0.05, P.fleshDark, [-0.06, 0.18, s * 0.08], { rot: [0, 0, -0.6] });
    k.box(0.05, 0.2, 0.05, P.fleshDark, [0.0, 0.08, s * 0.08], { rot: [0, 0, 0.5] });
    k.cone(0.03, 0.34, P.bone, [0.22, 0.32, s * 0.14], { rot: [s * 0.2, 0, -1.2], seg: 4 });
  }
  k.sphere(0.12, P.flesh, [0.02, 0.32, 0], { scale: [1.6, 0.8, 0.9], lump: 0.02, seed: 7 });
  k.sphere(0.06, P.membrane, [0.2, 0.36, 0], { scale: [1.4, 0.8, 0.8], lump: 0.01, seed: 8 });
  k.cone(0.04, 0.25, P.bone, [-0.2, 0.36, 0], { rot: [0, 0, 1.9], seg: 5 });
  k.sphere(0.035, team.light, [-0.02, 0.4, 0], { part: 'glow', ws: 6, hs: 5 });
  k.sphere(0.018, P.virit, [0.26, 0.38, -0.025], { part: 'glow', ws: 5, hs: 4 });
  k.sphere(0.018, P.virit, [0.26, 0.38, 0.025], { part: 'glow', ws: 5, hs: 4 });
  return k.build({ height: 0.5, muzzle: [0.35, 0.32, 0] });
}
function spitter(team) {
  const k = new Kit();
  walkerBody(k, team, 0.95, 11);
  k.sphere(0.15, '#5f7a3a', [0.0, 0.58, 0], { lump: 0.03, seed: 12, scale: [1, 0.9, 1] });
  k.sphere(0.09, P.acid, [0.06, 0.62, 0], { part: 'glow', ws: 8, hs: 6 });
  k.sphere(0.05, P.acid, [-0.06, 0.52, 0.1], { part: 'glow', ws: 6, hs: 5 });
  return k.build({ height: 0.75, muzzle: [0.25, 0.55, 0] });
}
function bloater(team) {
  const k = new Kit();
  k.box(0.08, 0.16, 0.08, P.fleshDark, [0, 0.08, -0.1]);
  k.box(0.08, 0.16, 0.08, P.fleshDark, [0, 0.08, 0.1]);
  k.sphere(0.3, P.membrane, [0, 0.4, 0], { lump: 0.05, freq: 5, seed: 13, ws: 14, hs: 10 });
  k.sphere(0.07, P.flesh, [0.26, 0.6, 0], { lump: 0.01 });
  for (let i = 0; i < 7; i++) {
    const a = i * 2.4, y = 0.3 + (i % 3) * 0.12;
    k.sphere(0.055, i % 2 ? P.acid : team.light, [Math.cos(a) * 0.27, y, Math.sin(a) * 0.27], { part: 'glow', ws: 6, hs: 5 });
  }
  return k.build({ height: 0.75, muzzle: [0.3, 0.4, 0] });
}
function brute(team) {
  const k = new Kit();
  k.box(0.16, 0.34, 0.16, P.fleshDark, [-0.05, 0.17, -0.16]);
  k.box(0.16, 0.34, 0.16, P.fleshDark, [-0.02, 0.17, 0.16]);
  k.sphere(0.32, P.flesh, [0.02, 0.62, 0], { scale: [1, 0.95, 1.2], lump: 0.05, freq: 3.5, seed: 21, ws: 14, hs: 10 });
  k.sphere(0.12, P.membrane, [0.3, 0.72, 0], { lump: 0.02, seed: 22 });
  for (const s of [-1, 1]) {
    k.sphere(0.13, P.flesh, [0.22, 0.42, s * 0.36], { scale: [1.4, 1, 1], lump: 0.03, seed: 23 + s });
    k.sphere(0.12, P.bone, [0.42, 0.22, s * 0.38], { scale: [1.2, 1, 1], lump: 0.03, seed: 25 + s });
  }
  for (let i = 0; i < 5; i++) k.cone(0.05, 0.22, P.bone, [-0.12 + i * 0.06, 0.92, -0.16 + i * 0.08], { rot: [0, 0, 0.3 - i * 0.1], seg: 5 });
  k.sphere(0.07, team.light, [-0.22, 0.66, 0], { part: 'glow', ws: 8, hs: 6 });
  k.sphere(0.03, P.virit, [0.42, 0.74, -0.05], { part: 'glow', ws: 5, hs: 4 });
  k.sphere(0.03, P.virit, [0.42, 0.74, 0.05], { part: 'glow', ws: 5, hs: 4 });
  return k.build({ height: 1.05, muzzle: [0.5, 0.3, 0] });
}
function queen(team) {
  const k = new Kit();
  k.sphere(0.4, P.membrane, [-0.4, 0.4, 0], { scale: [1.5, 0.85, 1.05], lump: 0.06, freq: 3, seed: 31, ws: 16, hs: 12 });
  for (let i = 0; i < 4; i++) k.torus(0.3 - i * 0.03, 0.03, P.fleshDark, [-0.62 + i * 0.16, 0.42, 0], { rot: [0, Math.PI / 2, 0] });
  k.sphere(0.22, P.flesh, [0.15, 0.62, 0], { scale: [1, 1.3, 1], lump: 0.03, seed: 32 });
  k.sphere(0.12, P.flesh, [0.32, 0.88, 0], { lump: 0.02, seed: 33 });
  for (let i = 0; i < 7; i++) {
    const a = -1.2 + i * 0.4;
    k.cone(0.035, 0.32, P.bone, [0.28, 1.04, Math.sin(a) * 0.1], { rot: [a * 0.6, 0, -0.35], seg: 5 });
  }
  for (let i = 0; i < 3; i++) for (const s of [-1, 1]) {
    k.cone(0.035, 0.5, P.fleshDark, [-0.1 - i * 0.28, 0.2, s * 0.38], { rot: [s * 1.1, 0, 0.4 - i * 0.2], seg: 5 });
  }
  for (const s of [-1, 1]) k.cone(0.04, 0.5, P.bone, [0.42, 0.55, s * 0.16], { rot: [s * 0.3, 0, -1.3], seg: 5 });
  k.sphere(0.12, team.light, [-0.55, 0.62, 0], { part: 'glow', ws: 10, hs: 8 });
  for (let i = 0; i < 5; i++) k.sphere(0.045, P.virit, [-0.75 + i * 0.16, 0.25 + (i % 2) * 0.12, (i % 2 ? 1 : -1) * 0.36], { part: 'glow', ws: 6, hs: 5 });
  k.sphere(0.03, P.ichor, [0.43, 0.9, -0.05], { part: 'glow', ws: 5, hs: 4 });
  k.sphere(0.03, P.ichor, [0.43, 0.9, 0.05], { part: 'glow', ws: 5, hs: 4 });
  return k.build({ height: 1.3, muzzle: [0.45, 0.9, 0] });
}

// ---------------- human buildings ----------------
function slab(k, s, h = 0.16, color = P.concreteDark) {
  k.box(s - 0.08, h + 0.4, s - 0.08, color, [0, h / 2 - 0.2, 0]);
  k.box(s - 0.2, 0.02, 0.06, P.hazard, [0, h + 0.005, s / 2 - 0.12], { flat: true });
}
function hq(team) {
  const k = new Kit();
  slab(k, 3);
  k.box(2.0, 0.9, 1.6, P.concrete, [-0.25, 0.6, -0.15]);
  k.box(2.04, 0.1, 1.64, team.main, [-0.25, 0.78, -0.15], { flat: true });
  k.box(1.7, 0.3, 1.3, P.panel, [-0.25, 1.2, -0.15]);
  k.box(1.5, 0.08, 0.04, P.glass, [-0.25, 1.15, 0.51], { part: 'glow' });
  for (let i = 0; i < 4; i++) k.box(0.22, 0.12, 0.03, P.glass, [-0.95 + i * 0.45, 0.6, 0.66], { part: 'glow' });
  k.box(0.6, 0.5, 0.05, P.steelDark, [-0.25, 0.4, 0.66]);
  k.cyl(0.3, 0.36, 1.4, P.concrete, [0.95, 0.85, -0.6], { seg: 14 });
  k.cyl(0.33, 0.33, 0.1, team.main, [0.95, 1.2, -0.6], { seg: 14 });
  k.cyl(0.05, 0.05, 0.5, P.steel, [0.95, 1.75, -0.6], { seg: 6 });
  k.sphere(0.04, '#ff4d3d', [0.95, 2.02, -0.6], { part: 'glow', ws: 6, hs: 5 });
  // rotating radar
  k.cyl(0.02, 0.02, 0.2, P.steel, [0, 0.1, 0], { part: 'spin', seg: 5 });
  k.box(0.08, 0.32, 0.62, P.steelDark, [0.06, 0.28, 0], { part: 'spin', rot: [0, 0, 0.35] });
  k.box(0.05, 0.2, 0.5, P.panel, [0.1, 0.3, 0], { part: 'spin', rot: [0, 0, 0.35] });
  // landing pad
  k.cyl(0.42, 0.42, 0.04, P.steelDark, [0.85, 0.18, 0.8], { seg: 16 });
  k.torus(0.32, 0.025, P.amber, [0.85, 0.21, 0.8], { rot: [Math.PI / 2, 0, 0], part: 'glow' });
  return k.build({ height: 2.1, spinPivot: [-0.25, 1.35, -0.15] });
}
function generator(team) {
  const k = new Kit();
  slab(k, 2);
  for (const x of [-0.42, 0.42]) {
    k.cyl(0.34, 0.38, 0.9, P.concrete, [x, 0.6, -0.1], { seg: 14 });
    k.cyl(0.36, 0.36, 0.08, team.main, [x, 0.95, -0.1], { seg: 14 });
    for (let i = 0; i < 3; i++) k.torus(0.31, 0.03, P.cyan, [x, 0.35 + i * 0.2, -0.1], { rot: [Math.PI / 2, 0, 0], part: 'glow' });
    k.cyl(0.18, 0.2, 0.14, P.steelDark, [x, 1.1, -0.1], { seg: 10 });
    k.cyl(0.11, 0.11, 0.04, P.cyan, [x, 1.18, -0.1], { seg: 10, part: 'glow' });
  }
  k.box(1.5, 0.3, 0.36, P.steel, [0, 0.32, 0.6]);
  k.box(0.2, 0.18, 0.04, P.cyan, [0, 0.35, 0.79], { part: 'glow' });
  k.cyl(0.06, 0.06, 0.9, P.steelDark, [0, 0.55, -0.1], { rot: [0, 0, Math.PI / 2], seg: 6 });
  return k.build({ height: 1.25 });
}
function barracks(team) {
  const k = new Kit();
  slab(k, 3);
  k.box(2.3, 0.55, 1.5, P.concrete, [-0.1, 0.43, -0.3]);
  k.add(new THREE.CylinderGeometry(0.75, 0.75, 2.3, 14, 1, false, 0, Math.PI), P.olive, { pos: [-0.1, 0.7, -0.3], rot: [0, 0, Math.PI / 2] });
  k.box(2.34, 0.08, 1.54, team.main, [-0.1, 0.72, -0.3], { flat: true });
  k.box(0.55, 0.5, 0.06, P.steelDark, [-0.1, 0.4, 0.46]);
  k.box(0.5, 0.06, 0.04, P.amber, [-0.1, 0.7, 0.48], { part: 'glow' });
  for (let i = 0; i < 5; i++) k.box(0.22, 0.12, 0.16, '#8a7a5a', [-1.1 + i * 0.24, 0.25, 0.85]);
  for (let i = 0; i < 3; i++) k.box(0.22, 0.12, 0.16, '#8a7a5a', [0.75 + i * 0.24, 0.25, 0.85]);
  k.cyl(0.03, 0.03, 1.6, P.steel, [1.25, 0.95, 0.45], { seg: 6 });
  k.box(0.02, 0.32, 0.5, team.main, [1.25, 1.55, 0.7], { flat: true });
  return k.build({ height: 1.5 });
}
function factory(team) {
  const k = new Kit();
  slab(k, 3);
  k.box(2.4, 1.0, 1.9, P.panel, [-0.15, 0.66, -0.25]);
  k.box(2.44, 0.14, 1.94, team.main, [-0.15, 1.18, -0.25], { flat: true });
  for (let i = 0; i < 4; i++) k.box(0.5, 0.22, 1.8, P.steel, [-1.0 + i * 0.56, 1.32, -0.25], { rot: [0, 0, 0.35] });
  k.box(1.1, 0.75, 0.06, P.steelDark, [-0.15, 0.54, 0.72]);
  for (let i = 0; i < 6; i++) k.box(0.18, 0.08, 0.07, i % 2 ? P.black : P.hazard, [-0.6 + i * 0.18, 0.96, 0.72], { flat: true });
  k.box(1.0, 0.04, 0.04, P.amber, [-0.15, 0.93, 0.76], { part: 'glow' });
  k.cyl(0.12, 0.14, 0.9, P.steelDark, [1.15, 1.3, -0.9], { seg: 8 });
  k.cyl(0.08, 0.08, 0.04, '#ff6a3d', [1.15, 1.76, -0.9], { seg: 8, part: 'glow' });
  k.box(0.08, 1.4, 0.08, P.hazard, [1.2, 0.85, 0.6]);
  k.box(1.1, 0.08, 0.08, P.hazard, [0.7, 1.55, 0.6]);
  k.box(0.04, 0.4, 0.04, P.steelDark, [0.25, 1.33, 0.6]);
  return k.build({ height: 1.8 });
}
function purifier(team) {
  const k = new Kit();
  slab(k, 2);
  k.cyl(0.55, 0.7, 0.35, P.concrete, [0, 0.33, 0], { seg: 8 });
  k.cyl(0.18, 0.28, 1.4, P.panel, [0, 1.0, 0], { seg: 8 });
  k.cyl(0.3, 0.3, 0.08, team.main, [0, 0.55, 0], { seg: 8 });
  k.sphere(0.2, P.amber, [0, 1.8, 0], { part: 'glow', ws: 12, hs: 9 });
  k.cyl(0.25, 0.18, 0.12, P.steelDark, [0, 1.62, 0], { seg: 8 });
  k.torus(0.45, 0.04, P.amber, [0, 0, 0], { rot: [Math.PI / 2, 0, 0], part: 'spinGlow' });
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2;
    k.box(0.06, 0.06, 0.45, P.steel, [Math.cos(a) * 0.22, 0, Math.sin(a) * 0.22], { part: 'spin', rot: [0, -a + Math.PI / 2, 0] });
  }
  return k.build({ height: 2.0, spinPivot: [0, 1.3, 0] });
}
function bunker(team) {
  const k = new Kit();
  slab(k, 2, 0.1);
  k.cyl(0.78, 0.9, 0.55, P.concrete, [0, 0.38, 0], { seg: 8 });
  k.cyl(0.8, 0.8, 0.06, team.main, [0, 0.62, 0], { seg: 8 });
  k.box(0.5, 0.08, 1.4, P.concreteDark, [0.6, 0.4, 0], { rot: [0, 0, 0.3] });
  for (let i = 0; i < 6; i++) { const a = i * 1.05; k.box(0.25, 0.15, 0.18, '#8a7a5a', [Math.cos(a) * 0.95, 0.16, Math.sin(a) * 0.95], { rot: [0, -a, 0] }); }
  k.cyl(0.28, 0.32, 0.22, P.steel, [0, 0.1, 0], { part: 'turret', seg: 8 });
  k.box(0.5, 0.06, 0.06, P.black, [0.36, 0.12, -0.06], { part: 'turret' });
  k.box(0.5, 0.06, 0.06, P.black, [0.36, 0.12, 0.06], { part: 'turret' });
  k.box(0.04, 0.05, 0.12, P.amber, [0.22, 0.2, 0], { part: 'turretGlow' });
  return k.build({ height: 1.0, pivot: [0, 0.66, 0], muzzle: [0.6, 0.12, 0] });
}

// ---------------- infected buildings ----------------
function organBase(k, s, seed) {
  k.sphere(s * 0.43, P.fleshDark, [0, -0.06, 0], { scale: [1, 0.2, 1], lump: 0.09, freq: 2.2, seed, ws: 16, hs: 8 });
  // glowing veins crawling out of the organ into the ground
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + seed * 0.37;
    k.box(s * 0.32, 0.025, 0.035, P.virit, [Math.cos(a) * s * 0.3, 0.03, Math.sin(a) * s * 0.3], { rot: [0, -a + (i % 2 ? 0.25 : -0.25), 0], part: 'glow' });
  }
}
function glowArcs(k, r, y, n, seed) {
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + seed;
    k.torus(r, 0.022, P.virit, [0, y, 0], { rot: [Math.PI / 2 + Math.sin(a) * 0.5, a, 0], arc: Math.PI * 0.5, ts: 10, rs: 4, part: 'glow' });
  }
}
function tendrils(k, n, r, len, seed, color = P.sinew) {
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + seed;
    k.cone(0.06, len, color, [Math.cos(a) * r, 0.1, Math.sin(a) * r], { rot: [Math.sin(a) * 1.25, 0, -Math.cos(a) * 1.25], seg: 5 });
  }
}
function nest(team) {
  const k = new Kit();
  organBase(k, 3, 41);
  k.sphere(1.05, P.flesh, [0, 0.45, 0], { scale: [1, 0.75, 1], lump: 0.12, freq: 2.2, seed: 42, ws: 20, hs: 14 });
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    k.torus(0.9, 0.06, P.bone, [0, 0.5, 0], { rot: [Math.PI / 2 + Math.sin(a) * 0.4, a, 0], arc: Math.PI * 0.6, ts: 10 });
  }
  glowArcs(k, 1.02, 0.5, 5, 0.7);
  k.sphere(0.32, P.membrane, [0, 1.15, 0], { lump: 0.04, seed: 43 });
  k.sphere(0.22, P.virit, [0, 1.25, 0], { part: 'glow', ws: 12, hs: 9 });
  for (let i = 0; i < 8; i++) {
    const a = i * 0.785 + 0.3;
    k.sphere(0.07, i % 2 ? team.light : P.virit, [Math.cos(a) * 0.95, 0.35 + (i % 3) * 0.12, Math.sin(a) * 0.95], { part: 'glow', ws: 6, hs: 5 });
  }
  tendrils(k, 7, 1.15, 0.8, 0.4);
  return k.build({ height: 1.6 });
}
function node(team) {
  const k = new Kit();
  organBase(k, 2, 51);
  for (let i = 0; i < 4; i++) { const a = i * 1.57 + 0.4; k.cone(0.07, 0.8, P.sinew, [Math.cos(a) * 0.3, 0.35, Math.sin(a) * 0.3], { rot: [Math.sin(a) * -0.4, 0, Math.cos(a) * 0.4], seg: 5 }); }
  k.sphere(0.45, P.membrane, [0, 0.85, 0], { lump: 0.06, freq: 3, seed: 52, ws: 14, hs: 10 });
  k.sphere(0.2, team.light, [0, 0.92, 0], { part: 'glow', ws: 10, hs: 8 });
  k.torus(0.42, 0.04, P.virit, [0, 0.75, 0], { rot: [Math.PI / 2, 0, 0], part: 'glow' });
  glowArcs(k, 0.46, 0.85, 3, 1.3);
  return k.build({ height: 1.35 });
}
function root(team) {
  const k = new Kit();
  organBase(k, 2, 61);
  k.sphere(0.5, P.flesh, [0, 0.3, 0], { scale: [1, 0.8, 1], lump: 0.08, freq: 3, seed: 62, ws: 14, hs: 10 });
  tendrils(k, 9, 0.6, 0.9, 1.1, P.fleshDark);
  k.cone(0.16, 0.7, P.membrane, [0, 0.8, 0], { seg: 7 });
  k.sphere(0.12, team.light, [0, 1.1, 0], { part: 'glow', ws: 8, hs: 6 });
  for (let i = 0; i < 5; i++) { const a = i * 1.26; k.sphere(0.06, P.virit, [Math.cos(a) * 0.42, 0.35, Math.sin(a) * 0.42], { part: 'glow', ws: 6, hs: 5 }); }
  return k.build({ height: 1.2 });
}
function incubator(team) {
  const k = new Kit();
  organBase(k, 3, 71);
  k.sphere(0.95, P.fleshDark, [0, 0.15, 0], { scale: [1, 0.35, 1], lump: 0.08, seed: 72, ws: 16, hs: 8 });
  const eggs = [[-0.5, -0.4, 0.42], [0.45, -0.45, 0.38], [0.0, 0.45, 0.48], [-0.6, 0.45, 0.3], [0.6, 0.35, 0.32]];
  eggs.forEach(([x, z, r], i) => {
    k.sphere(r, P.membrane, [x, r * 0.9, z], { scale: [1, 1.25, 1], lump: 0.03, seed: 73 + i, ws: 12, hs: 10 });
    k.sphere(r * 0.45, i % 2 ? P.virit : team.light, [x, r * 1.05, z], { part: 'glow', ws: 8, hs: 6 });
  });
  tendrils(k, 6, 1.1, 0.6, 2.1);
  return k.build({ height: 1.25 });
}
function womb(team) {
  const k = new Kit();
  organBase(k, 3, 81);
  k.sphere(1.0, P.membrane, [0, 0.8, 0], { scale: [1.1, 0.85, 0.9], lump: 0.07, freq: 2.5, seed: 82, ws: 20, hs: 14 });
  for (let i = 0; i < 5; i++) k.torus(0.9 - Math.abs(i - 2) * 0.12, 0.07, P.bone, [-0.7 + i * 0.35, 0.8, 0], { rot: [0, Math.PI / 2, 0], arc: Math.PI, ts: 12 });
  k.sphere(0.36, P.ichor, [0.1, 0.85, 0.55], { part: 'glow', ws: 12, hs: 9, scale: [1, 1, 0.5] });
  glowArcs(k, 0.98, 0.8, 4, 0.2);
  k.sphere(0.12, team.light, [-0.7, 1.4, 0], { part: 'glow', ws: 8, hs: 6 });
  k.sphere(0.12, team.light, [0.7, 1.35, 0], { part: 'glow', ws: 8, hs: 6 });
  tendrils(k, 6, 1.2, 0.8, 0.7);
  return k.build({ height: 1.75 });
}
function sporetower(team) {
  const k = new Kit();
  organBase(k, 2, 91);
  k.add(lumpy(new THREE.CylinderGeometry(0.14, 0.32, 1.6, 10, 6), 0.05, 3, 92), P.flesh, { pos: [0, 0.8, 0] });
  for (let i = 0; i < 3; i++) k.torus(0.2 - i * 0.03, 0.04, P.bone, [0, 0.5 + i * 0.35, 0], { rot: [Math.PI / 2, 0, 0] });
  k.sphere(0.36, P.membrane, [0, 1.8, 0], { lump: 0.05, seed: 93, ws: 14, hs: 10 });
  for (let i = 0; i < 6; i++) { const a = i * 1.05; k.sphere(0.08, P.virit, [Math.cos(a) * 0.3, 1.82 + (i % 2) * 0.1, Math.sin(a) * 0.3], { part: 'glow', ws: 6, hs: 5 }); }
  k.sphere(0.12, team.light, [0, 2.12, 0], { part: 'glow', ws: 8, hs: 6 });
  tendrils(k, 5, 0.5, 0.6, 0.2);
  return k.build({ height: 2.3, muzzle: [0, 1.9, 0] });
}

// ---------------- props ----------------
export function crystalCluster(seed = 1) {
  const k = new Kit();
  const r = (i) => hash3(i, seed, 1, 3);
  const n = 5;
  for (let i = 0; i < n; i++) {
    const a = r(i) * Math.PI * 2, d = i ? 0.12 + r(i + 9) * 0.16 : 0;
    const h = i ? 0.35 + r(i + 4) * 0.35 : 0.8;
    const g = new THREE.OctahedronGeometry(0.5, 0);
    k.add(g, i % 2 ? '#c89aff' : '#9b5cf0', {
      pos: [Math.cos(a) * d, h * 0.42, Math.sin(a) * d],
      rot: [Math.cos(a) * 0.35 * (i ? 1 : 0.2), a, Math.sin(a) * 0.35 * (i ? 1 : 0.2)],
      scale: [0.16 + r(i + 2) * 0.06, h, 0.16 + r(i + 3) * 0.06],
    });
  }
  k.ico(0.22, '#3b2448', [0, 0.02, 0], { scale: [1.4, 0.25, 1.4], lump: 0.03, seed });
  return k.build().body;
}
export function decorModels() {
  const out = {};
  let k = new Kit();
  k.ico(0.5, '#7d776d', [0, 0.18, 0], { detail: 1, lump: 0.12, freq: 2.2, seed: 3, scale: [1, 0.7, 0.9] });
  out.boulder = k.build().body;
  k = new Kit();
  k.ico(0.5, '#6d685f', [0, 0.35, 0], { detail: 1, lump: 0.18, freq: 1.8, seed: 9, scale: [0.9, 1.4, 0.8] });
  k.ico(0.3, '#8a847a', [0.35, 0.15, 0.2], { detail: 0, lump: 0.05, seed: 10 });
  out.crag = k.build().body;
  k = new Kit();
  k.cyl(0.05, 0.07, 0.4, '#4a3627', [0, 0.2, 0], { seg: 5 });
  k.cone(0.34, 0.7, '#2f4a2a', [0, 0.65, 0], { seg: 7 });
  k.cone(0.26, 0.55, '#3a5a31', [0, 0.95, 0], { seg: 7 });
  k.cone(0.17, 0.4, '#45683a', [0, 1.2, 0], { seg: 7 });
  out.pine = k.build().body;
  k = new Kit();
  k.cyl(0.04, 0.07, 0.9, '#3a2c2a', [0, 0.45, 0], { seg: 5 });
  k.cyl(0.02, 0.03, 0.45, '#3a2c2a', [0.12, 0.7, 0], { rot: [0, 0, -0.8], seg: 4 });
  k.cyl(0.02, 0.03, 0.35, '#3a2c2a', [-0.1, 0.55, 0.05], { rot: [0.3, 0, 0.9], seg: 4 });
  out.deadtree = k.build().body;
  k = new Kit();
  k.ico(0.2, '#4c6a32', [0, 0.1, 0], { detail: 0, scale: [1.3, 0.7, 1.1], lump: 0.05 });
  k.ico(0.14, '#5b7a3a', [0.15, 0.08, 0.08], { detail: 0 });
  out.bush = k.build().body;
  k = new Kit();
  k.box(1.2, 0.9, 0.18, '#7b776f', [0, 0.45, 0]);
  k.box(0.5, 0.5, 0.18, '#7b776f', [0.35, 1.1, 0], { rot: [0, 0, 0.2] });
  k.box(0.9, 0.08, 0.6, '#5d5a54', [-0.1, 0.06, 0.35], { rot: [0.1, 0.3, 0] });
  for (let i = 0; i < 3; i++) k.box(0.18, 0.18, 0.02, '#26262a', [-0.35 + i * 0.35, 0.55, 0.1]);
  out.ruin = k.build().body;
  k = new Kit();
  k.box(0.7, 0.25, 0.36, '#5b3a2a', [0, 0.17, 0], { rot: [0.05, 0, 0.08] });
  k.box(0.35, 0.18, 0.32, '#4a3024', [-0.05, 0.36, 0]);
  for (const x of [-0.22, 0.22]) for (const z of [-0.18, 0.18]) k.cyl(0.08, 0.08, 0.06, '#1e1e1e', [x, 0.07, z], { rot: [Math.PI / 2, 0, 0], seg: 8 });
  out.carwreck = k.build().body;
  return out;
}
export function wreckModel() {
  const k = new Kit();
  k.box(0.95, 0.22, 0.6, '#2b2826', [0, 0.14, 0], { rot: [0.05, 0, 0.04] });
  k.box(0.45, 0.16, 0.4, '#1f1d1b', [-0.05, 0.32, 0.03], { rot: [0, 0.4, 0.1] });
  k.cyl(0.04, 0.04, 0.6, '#1a1918', [0.3, 0.3, 0.2], { rot: [0.3, 0.6, 1.4], seg: 6 });
  return k.build().body;
}
export function corpseModels() {
  const k1 = new Kit();
  k1.box(0.5, 0.08, 0.2, '#3d3f3a', [0, 0.05, 0]);
  k1.sphere(0.07, '#6b5446', [0.3, 0.06, 0], { ws: 6, hs: 5 });
  k1.box(0.2, 0.05, 0.06, '#3d3f3a', [0.05, 0.04, 0.17], { rot: [0, 0.5, 0] });
  const k2 = new Kit();
  k2.sphere(0.22, '#4a2440', [0, 0.06, 0], { scale: [1.4, 0.35, 1], lump: 0.04, seed: 4 });
  k2.sphere(0.06, '#2b1027', [0.25, 0.04, 0.05], { ws: 6, hs: 5 });
  return { human: k1.build().body, infected: k2.build().body };
}

// virit extraction plant: intake hopper over the field, a processing tower, storage tanks and a
// dock where harvesters unload
function refinery(team) {
  const k = new Kit();
  slab(k, 3);
  k.box(1.3, 0.7, 1.1, P.concrete, [-0.55, 0.5, -0.5]);
  k.box(1.34, 0.08, 1.14, team.main, [-0.55, 0.82, -0.5], { flat: true });
  k.cyl(0.3, 0.34, 1.5, P.steel, [-0.75, 1.3, -0.6], { seg: 14 });
  k.cyl(0.33, 0.33, 0.08, team.main, [-0.75, 1.7, -0.6], { seg: 14 });
  k.torus(0.28, 0.03, P.amber, [-0.75, 1.0, -0.6], { rot: [Math.PI / 2, 0, 0], part: 'glow' });
  for (const z of [-0.7, -0.15]) {
    k.cyl(0.22, 0.22, 0.7, P.panel, [0.75, 0.5, z], { seg: 12 });
    k.sphere(0.22, P.panel, [0.75, 0.85, z], { ws: 12, hs: 6 });
    k.box(0.03, 0.4, 0.12, '#b56cff', [0.97, 0.5, z], { part: 'glow' });
  }
  // unloading dock with a ramp toward the front
  k.box(1.1, 0.12, 0.9, P.steelDark, [0.1, 0.18, 0.75]);
  k.box(1.1, 0.06, 0.06, P.amber, [0.1, 0.26, 1.18], { part: 'glow' });
  k.box(0.5, 0.45, 0.4, P.steel, [-0.55, 0.45, 0.35], { rot: [0.4, 0, 0] });
  k.cyl(0.05, 0.05, 1.2, P.steelDark, [0.1, 0.95, -0.1], { rot: [0, 0, Math.PI / 2], seg: 6 });
  return k.build({ height: 1.75 });
}
// harvester: wheeled hauler with a cutter drum in front and a hopper behind the cab
function harvester(team) {
  const k = new Kit();
  for (const x of [-0.34, 0.0, 0.34]) for (const z of [-0.3, 0.3]) k.cyl(0.13, 0.13, 0.12, P.rubber, [x, 0.13, z], { rot: [Math.PI / 2, 0, 0], seg: 10 });
  k.box(1.0, 0.18, 0.5, P.steelDark, [0, 0.28, 0]);
  k.box(0.32, 0.26, 0.5, team.dark, [0.32, 0.5, 0]);
  k.box(0.04, 0.1, 0.4, P.glass, [0.49, 0.55, 0], { part: 'glow' });
  k.box(0.55, 0.3, 0.52, team.main, [-0.2, 0.52, 0]);
  k.box(0.5, 0.05, 0.46, '#7a3fb0', [-0.2, 0.68, 0], { part: 'glow' });
  k.cyl(0.12, 0.12, 0.6, P.steel, [0.62, 0.17, 0], { rot: [Math.PI / 2, 0, 0], seg: 10 });
  for (let i = 0; i < 4; i++) k.box(0.05, 0.27, 0.03, P.black, [0.62, 0.17, -0.24 + i * 0.16], { rot: [0, 0, i * 0.8] });
  return k.build({ height: 0.75 });
}

// helipad: concrete pad with a painted circle and a small control hut
function helipad(team) {
  const k = new Kit();
  slab(k, 3);
  k.box(2.5, 0.06, 2.5, P.concrete, [0.2, 0.1, 0.2]);
  k.torus(0.95, 0.05, P.amber, [0.2, 0.14, 0.2], { rot: [Math.PI / 2, 0, 0] });
  k.box(0.7, 0.6, 0.7, P.panel, [-1.05, 0.35, -1.05]);
  k.box(0.74, 0.06, 0.74, team.main, [-1.05, 0.68, -1.05], { flat: true });
  return k.build({ height: 0.9 });
}
// hive: a swollen sac with pods around it
function hive(team) {
  const k = new Kit();
  k.sphere(0.85, P.flesh || '#5a2c3c', [0, 0.7, 0], { ws: 14, hs: 10 });
  for (const [x, z] of [[-0.9, 0.8], [0.85, 0.8], [0.9, -0.9]]) k.sphere(0.35, P.flesh || '#5a2c3c', [x, 0.3, z], { ws: 10, hs: 6 });
  k.sphere(0.2, team.main, [0, 1.45, 0], { ws: 8, hs: 6, part: 'glow' });
  return k.build({ height: 1.6 });
}
// gunship: fuselage, stub wings and a rotor disc
function gunship(team) {
  const k = new Kit();
  k.box(1.2, 0.35, 0.32, team.main, [0, 0.35, 0]);
  k.box(0.6, 0.06, 0.06, P.steelDark, [-0.85, 0.4, 0]);
  k.box(0.1, 0.05, 0.9, P.steelDark, [0.05, 0.3, 0]);
  k.cyl(0.85, 0.85, 0.02, P.black, [0, 0.62, 0], { seg: 16 });
  return k.build({ height: 0.65 });
}
// stinger: a wasp-like body with two wings
function stinger(team) {
  const k = new Kit();
  k.sphere(0.22, P.flesh || '#5a2c3c', [0.1, 0.3, 0], { ws: 10, hs: 6 });
  k.sphere(0.18, team.dark, [-0.25, 0.25, 0], { ws: 10, hs: 6 });
  k.box(0.3, 0.02, 0.6, '#c8d0d6', [0, 0.45, 0]);
  return k.build({ height: 0.5 });
}

const BUILDERS = {
  engineer, rifleman, flamer, rocketeer, apc, tank, artillery,
  scavenger, walker, leaper, spitter, bloater, brute, queen,
  hq, generator, barracks, factory, purifier, bunker, refinery, harvester, helipad, gunship,
  nest, node, root, incubator, womb, sporetower, hive, stinger,
};

const cache = new Map();
export function getModel(kind, colorIdx) {
  const key = kind + '|' + colorIdx;
  let m = cache.get(key);
  if (!m) {
    m = BUILDERS[kind](SLOT_COLORS[colorIdx] || SLOT_COLORS[0]);
    cache.set(key, m);
  }
  return m;
}
