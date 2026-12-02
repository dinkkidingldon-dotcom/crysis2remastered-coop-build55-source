// Ruined city blocks. Every building on the map (and the scenery past its edge) is extruded from a
// coarse grid of column heights: intact blocks are flat-topped, damaged ones lose a corner, gutted
// ones have a jagged skyline, rubble heaps are low mounds. The pieces are merged per map chunk and
// shaded with photographic wall textures plus procedural windows, floor slabs, grime and soot.
import * as THREE from 'three';
import { withFow } from './shared.js';
import { mulberry32 } from '../rng.js';

export const FLOOR_H = 0.6; // storey height in tiles
const CELL = 0.5;           // column size of the height grid
const CHUNK = 12;           // tiles per merged mesh (frustum culling)
const INSET = 0.05;         // gap between neighbouring buildings

// column heights above the base for one building
function columns(s, rnd) {
  const nx = Math.round((s.x1 - s.x0 + 1) / CELL), nz = Math.round((s.y1 - s.y0 + 1) / CELL);
  const H = s.floors * FLOOR_H;
  const h = new Float32Array(nx * nz);
  const at = (i, j) => j * nx + i;
  if (s.ruin === 0) h.fill(H);
  else if (s.ruin === 1) {
    // one corner caved in
    const ci = rnd() < 0.5 ? 0 : nx - 1, cj = rnd() < 0.5 ? 0 : nz - 1;
    const r = Math.max(nx, nz) * (0.55 + rnd() * 0.5);
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
      const d = Math.hypot(i - ci, j - cj) / r;
      const drop = d < 1 ? (1 - d) * H * (0.5 + rnd() * 0.25) : 0;
      h[at(i, j)] = Math.max(FLOOR_H * 0.6, Math.round((H - drop) / (FLOOR_H * 0.5)) * FLOOR_H * 0.5);
    }
  } else if (s.ruin === 2) {
    // gutted shell: smoothed random skyline
    const raw = new Float32Array(nx * nz).map(() => rnd());
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
      let sum = 0, n = 0;
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        const a = i + di, b = j + dj;
        if (a < 0 || b < 0 || a >= nx || b >= nz) continue;
        sum += raw[at(a, b)] * (di || dj ? 1 : 2); n += di || dj ? 1 : 2;
      }
      const v = sum / n;
      h[at(i, j)] = Math.max(FLOOR_H * 0.5, Math.round((H * (0.25 + 0.85 * v)) / (FLOOR_H * 0.5)) * FLOOR_H * 0.5);
    }
  } else {
    // rubble heap
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
      const d = Math.hypot((i + 0.5) / nx - 0.5, (j + 0.5) / nz - 0.5) * 2;
      h[at(i, j)] = 0.12 + (0.55 - 0.35 * d) * (0.5 + rnd() * 0.6);
    }
  }
  return { nx, nz, h, H };
}

class Builder {
  constructor() { this.pos = []; this.nrm = []; this.info = []; }
  quad(a, b, c, d, n, info) {
    for (const v of [a, b, c, a, c, d]) { this.pos.push(v[0], v[1], v[2]); this.nrm.push(n[0], n[1], n[2]); this.info.push(info[0], info[1], info[2], info[3]); }
  }
  // axis-aligned box with optional yaw about its centre; walls carry info.z = top height
  box(cx, y0, cz, sx, sy, sz, yaw, info) {
    const c = Math.cos(yaw), s = Math.sin(yaw);
    const P = (x, y, z) => [cx + x * c - z * s, y, cz + x * s + z * c];
    const N = (x, z) => [x * c - z * s, 0, x * s + z * c];
    const hx = sx / 2, hz = sz / 2, y1 = y0 + sy;
    const top = [info[0], info[1], y1, info[3]];
    this.quad(P(-hx, y1, -hz), P(-hx, y1, hz), P(hx, y1, hz), P(hx, y1, -hz), [0, 1, 0], top);
    this.quad(P(-hx, y0, -hz), P(-hx, y0, hz), P(-hx, y1, hz), P(-hx, y1, -hz), N(-1, 0), top);
    this.quad(P(hx, y0, hz), P(hx, y0, -hz), P(hx, y1, -hz), P(hx, y1, hz), N(1, 0), top);
    this.quad(P(hx, y0, -hz), P(-hx, y0, -hz), P(-hx, y1, -hz), P(hx, y1, -hz), N(0, -1), top);
    this.quad(P(-hx, y0, hz), P(hx, y0, hz), P(hx, y1, hz), P(-hx, y1, hz), N(0, 1), top);
  }
  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nrm, 3));
    g.setAttribute('aInfo', new THREE.Float32BufferAttribute(this.info, 4));
    g.computeBoundingSphere();
    return g;
  }
}

// info: [wall layer, seed 0..1, face top (world y), kind] where kind 0 facade, 1 burnt top, 2 plain
function addStructure(B, s, heightAt) {
  const rnd = mulberry32(s.seed + 11);
  const { nx, nz, h, H } = columns(s, rnd);
  const X0 = s.x0, Z0 = s.y0;
  let base = Infinity;
  for (const [x, z] of [[s.x0, s.y0], [s.x1 + 1, s.y0], [s.x0, s.y1 + 1], [s.x1 + 1, s.y1 + 1]]) base = Math.min(base, heightAt(x, z));
  const Y0 = base - 0.1;
  const seed = (s.seed % 997) / 997;
  const layer = s.ruin === 3 ? 0 : s.style;
  const hAt = (i, j) => (i < 0 || j < 0 || i >= nx || j >= nz ? -1 : h[j * nx + i]);
  if (s.ruin === 0) {
    // intact: one block
    const xa = X0 + INSET, xb = s.x1 + 1 - INSET, za = Z0 + INSET, zb = s.y1 + 1 - INSET, yt = Y0 + H;
    const inf = [layer, seed, yt, 0];
    B.quad([xa, yt, za], [xa, yt, zb], [xb, yt, zb], [xb, yt, za], [0, 1, 0], inf);
    B.quad([xa, Y0, za], [xa, Y0, zb], [xa, yt, zb], [xa, yt, za], [-1, 0, 0], inf);
    B.quad([xb, Y0, zb], [xb, Y0, za], [xb, yt, za], [xb, yt, zb], [1, 0, 0], inf);
    B.quad([xb, Y0, za], [xa, Y0, za], [xa, yt, za], [xb, yt, za], [0, 0, -1], inf);
    B.quad([xa, Y0, zb], [xb, Y0, zb], [xb, yt, zb], [xa, yt, zb], [0, 0, 1], inf);
  } else for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const hc = h[j * nx + i];
    const xa = X0 + i * CELL + (i === 0 ? INSET : 0), xb = X0 + (i + 1) * CELL - (i === nx - 1 ? INSET : 0);
    const za = Z0 + j * CELL + (j === 0 ? INSET : 0), zb = Z0 + (j + 1) * CELL - (j === nz - 1 ? INSET : 0);
    const yt = Y0 + hc;
    const broken = s.ruin >= 2 || hc < H - 0.01 ? 1 : 0;
    const kind = s.ruin === 3 ? 2 : broken;
    B.quad([xa, yt, za], [xa, yt, zb], [xb, yt, zb], [xb, yt, za], [0, 1, 0], [layer, seed, yt, kind]);
    // outer walls keep their windows; walls exposed inside a collapse are bare and sooty
    const side = (nh, a, b, c, d, n) => {
      const lo = nh < 0 ? Y0 : Y0 + nh;
      if (lo >= yt) return;
      const f = (p) => [p[0], p[1] === 0 ? lo : yt, p[2]];
      B.quad(f(a), f(b), f(c), f(d), n, [layer, seed, yt, nh < 0 || kind === 2 ? kind : 3]);
    };
    side(hAt(i - 1, j), [xa, 0, za], [xa, 0, zb], [xa, 1, zb], [xa, 1, za], [-1, 0, 0]);
    side(hAt(i + 1, j), [xb, 0, zb], [xb, 0, za], [xb, 1, za], [xb, 1, zb], [1, 0, 0]);
    side(hAt(i, j - 1), [xb, 0, za], [xa, 0, za], [xa, 1, za], [xb, 1, za], [0, 0, -1]);
    side(hAt(i, j + 1), [xa, 0, zb], [xb, 0, zb], [xb, 1, zb], [xa, 1, zb], [0, 0, 1]);
  }
  // rooftop clutter on intact roofs: stair housings, vents, water tanks
  if (s.ruin <= 1) {
    const n = 1 + Math.floor(rnd() * 3);
    for (let k = 0; k < n; k++) {
      const i = Math.floor(rnd() * nx), j = Math.floor(rnd() * nz);
      if (h[j * nx + i] < H - 0.01) continue;
      const sx = 0.18 + rnd() * 0.3, sz = 0.18 + rnd() * 0.3;
      B.box(X0 + (i + 0.5) * CELL, Y0 + H, Z0 + (j + 0.5) * CELL, sx, 0.12 + rnd() * 0.3, sz, 0, [0, seed, 0, 2]);
    }
  }
  // fallen chunks around damaged buildings
  if (s.ruin >= 1) {
    const n = s.ruin === 3 ? 6 : 2 + Math.floor(rnd() * 4);
    const w = s.x1 - s.x0 + 1, d = s.y1 - s.y0 + 1;
    for (let k = 0; k < n; k++) {
      const edge = Math.floor(rnd() * 4), t = rnd();
      const out = 0.12 + rnd() * 0.4;
      const x = edge === 0 ? X0 - out : edge === 1 ? X0 + w + out : X0 + t * w;
      const z = edge === 2 ? Z0 - out : edge === 3 ? Z0 + d + out : Z0 + t * d;
      const sz = 0.12 + rnd() * 0.3;
      B.box(x, heightAt(x, z) - 0.05, z, sz * (0.8 + rnd()), sz * (0.4 + rnd() * 0.5), sz, rnd() * 6.28, [layer, seed, 0, 2]);
    }
  }
}

const cityFrag = (fs) => fs
  .replace('#include <common>', `#include <common>
    uniform sampler2DArray uWCol; uniform sampler2DArray uWNrm;
    varying vec3 vCP; varying vec3 vCN; varying vec4 vInfo;
    float cRough = 0.9; vec3 cNt = vec3(0.0, 0.0, 1.0); vec3 cT = vec3(1.0, 0.0, 0.0);
    float h21(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }`)
  .replace('#include <map_fragment>', `#include <map_fragment>
    {
      vec3 N = normalize(vCN);
      float y = vCP.y;
      float kind = vInfo.w;
      vec3 col;
      if (N.y > 0.5) {
        // roof slab, or a broken floor full of rubble
        vec2 ruv = vCP.xz * 0.45;
        col = texture(uWCol, vec3(ruv, 3.0)).rgb * vec3(0.78, 0.77, 0.75);
        cNt = texture(uWNrm, vec3(ruv, 3.0)).xyz * 2.0 - 1.0;
        cT = vec3(1.0, 0.0, 0.0);
        if (kind > 0.5) {
          float n = texture2D(uDetail, vCP.xz * 0.8).r;
          col = mix(col * 0.6, vec3(0.16, 0.14, 0.12), 0.45) * (0.65 + 0.7 * n);
        }
        cRough = 0.93;
      } else {
        vec3 T = normalize(cross(vec3(0.0, 1.0, 0.0), N));
        cT = T;
        float u = dot(vCP, T);
        float ws = vInfo.x < 0.5 ? 0.8 : vInfo.x < 1.5 ? 1.6 : 0.55;
        vec2 uv = vec2(u, y) * ws;
        col = texture(uWCol, vec3(uv, vInfo.x)).rgb;
        cNt = texture(uWNrm, vec3(uv, vInfo.x)).xyz * 2.0 - 1.0;
        // every building gets its own shade of the material
        col *= mix(vec3(1.0, 0.97, 0.92), vec3(0.86, 0.9, 0.96), vInfo.y) * (0.8 + 0.35 * fract(vInfo.y * 7.3));
        cRough = 0.9;
        if (kind < 1.5) {
          float fy = y / ${FLOOR_H.toFixed(2)};
          float fl = floor(fy), fv = fract(fy);
          float cu = u / ${CELL.toFixed(2)};
          float ci = floor(cu), fu = fract(cu);
          float shop = 1.0 - step(0.5, fl);
          vec2 lo = mix(vec2(0.24, 0.3), vec2(0.1, 0.08), shop), hi = mix(vec2(0.76, 0.84), vec2(0.9, 0.8), shop);
          float win = step(lo.x, fu) * step(fu, hi.x) * step(lo.y, fv) * step(fv, hi.y);
          vec2 m = vec2(0.035, 0.05);
          float frame = step(lo.x - m.x, fu) * step(fu, hi.x + m.x) * step(lo.y - m.y, fv) * step(fv, hi.y + m.y) - win;
          float inside = step(0.08, y) * step(y + 0.06, vInfo.z);
          win *= inside; frame *= inside;
          float r = h21(vec2(ci + vInfo.y * 61.0 + dot(N.xz, vec2(17.0, 29.0)), fl * 7.0 + vInfo.y * 13.0));
          vec3 glass = vec3(0.05, 0.055, 0.06) + vec3(0.03, 0.035, 0.04) * fv;
          float gr = 0.15;
          if (r > 0.5) { glass = vec3(0.012, 0.011, 0.01); gr = 1.0; }
          if (r > 0.88) { glass = vec3(0.24, 0.17, 0.1) * (0.65 + 0.5 * texture2D(uDetail, vec2(u * 3.0, y * 9.0)).r); gr = 0.85; }
          col = mix(col, col * 0.55, frame);
          col = mix(col, glass, win);
          cRough = mix(cRough, gr, win);
          cNt = mix(cNt, vec3(0.0, 0.0, 1.0), win);
          // slab edge between storeys
          col *= 1.0 - (1.0 - smoothstep(0.0, 0.06, fv)) * (1.0 - win) * 0.3;
          // soot above blown-out windows
          float sootUp = (1.0 - step(r, 0.5)) * step(lo.x, fu) * step(fu, hi.x) * smoothstep(hi.y + 0.35, hi.y, fv) * step(hi.y, fv);
          col *= 1.0 - sootUp * 0.45;
        }
        if (kind > 2.5) col *= 0.5;
        // grime at the foot, burnt tops on ruins, rain streaks
        col *= 0.7 + 0.3 * smoothstep(0.0, 0.7, y);
        col = mix(col, col * 0.3, smoothstep(vInfo.z - 0.55, vInfo.z, y) * step(0.5, kind) * step(kind, 1.5) * 0.85);
        col *= 0.8 + 0.32 * texture2D(uDetail, vec2(u * 1.3, y * 0.12)).r;
      }
      diffuseColor.rgb = col;
    }`)
  .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
    roughnessFactor = cRough;`)
  .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
    {
      vec3 Ng = normalize(vCN);
      vec3 B = normalize(cross(Ng, cT));
      vec3 Nw = normalize(cT * cNt.x + B * cNt.y + Ng * max(cNt.z, 0.05));
      normal = normalize((viewMatrix * vec4(Nw, 0.0)).xyz);
    }`);

const cityVert = (vs) => vs
  .replace('#include <common>', '#include <common>\nattribute vec4 aInfo;\nvarying vec3 vCP; varying vec3 vCN; varying vec4 vInfo;')
  .replace('#include <project_vertex>', `#include <project_vertex>
    vCP = (modelMatrix * vec4(transformed, 1.0)).xyz;
    vCN = normal;
    vInfo = aInfo;`);

export function cityMaterial(walls) {
  const m = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.9, metalness: 0 });
  withFow(m, 'city', cityFrag, cityVert);
  const base = m.onBeforeCompile;
  m.onBeforeCompile = (sh, r) => {
    base(sh, r);
    sh.uniforms.uWCol = { value: walls.col };
    sh.uniforms.uWNrm = { value: walls.nrm };
  };
  return m;
}

// a 1-texel stand-in when the wall photos could not load
export function flatWalls() {
  const mk = (rgb) => {
    const data = new Uint8Array(4 * 4);
    [[150, 146, 138], [128, 82, 64], [170, 160, 140], [120, 118, 112]].forEach((c, i) => data.set(rgb ? [...c, 255] : [128, 128, 255, 255], i * 4));
    const t = new THREE.DataArrayTexture(data, 1, 1, 4);
    t.needsUpdate = true;
    if (rgb) t.colorSpace = THREE.SRGBColorSpace;
    return t;
  };
  return { col: mk(true), nrm: mk(false) };
}

// build the merged, chunked meshes for a list of structures
export function buildCity(scene, structures, heightAt, material) {
  const chunks = new Map();
  for (const s of structures) {
    const key = Math.floor((s.x0 + s.x1) / 2 / CHUNK) + ',' + Math.floor((s.y0 + s.y1) / 2 / CHUNK);
    if (!chunks.has(key)) chunks.set(key, new Builder());
    addStructure(chunks.get(key), s, heightAt);
  }
  const meshes = [];
  for (const B of chunks.values()) {
    const mesh = new THREE.Mesh(B.geometry(), material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    scene.add(mesh);
    meshes.push(mesh);
  }
  return meshes;
}
