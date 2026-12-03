// Terrain: the city on its relief (see relief.js). The ground under the playable map is painted
// from the game map (asphalt streets, paved sidewalks, dirt lots, cleared base squares, green
// parks where virit grows); the street grid runs on past the edge of the map so the city has no
// border. Building lots are cut into level terraces, the green zones swell into lumpy mounds.
import * as THREE from 'three';
import { T, streetPlan, borderStructures } from '../map.js';
import { makeRelief } from '../relief.js';
import { mulberry32, makeNoise, smoothstep, clamp } from '../rng.js';

export const BORDER = 9;      // tiles of scenery around the playable map
const PX = 8;                 // ground texture pixels per tile
const MPX = 16;               // road-marking texture pixels per tile

const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const PAL = {
  grass: hex('#4f6e2e'), lush: hex('#3f6a28'), dirt: hex('#6f604a'), asphalt: hex('#3b3b3e'), pave: hex('#77746d'),
  base: hex('#7a6c55'), scorched: hex('#3c3530'),
};
const mix3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

function blur(src, w, h, passes) {
  let a = src, b = new Float32Array(src.length);
  for (let p = 0; p < passes; p++) {
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x;
      b[i] = (a[i - (x > 0)] + a[i] + a[i + (x < w - 1)]) / 3;
    }
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x;
      a[i] = (b[i - (y > 0) * w] + b[i] + b[i + (y < h - 1) * w]) / 3;
    }
  }
  return a;
}

// ground classes over the extended area
const G = { ROAD: 1, PAVE: 2, LOT: 3, BASE: 4, PARK: 5, BUILDING: 6 };

export class Terrain {
  // res: height samples per tile (more on better graphics)
  constructor(world, res = 2) {
    const map = world.map;
    this.map = map;
    const RES = res;
    this.RES = RES;
    const rand = mulberry32((map.seed || world.seed) ^ 0x51ed27);
    const { fbm } = makeNoise(rand);
    this.fbm = fbm;
    const relief = makeRelief(map);
    this.relief = relief;
    this.land = relief.land;
    const W = map.w + BORDER * 2, H = map.h + BORDER * 2;
    this.W = W; this.H = H;
    const plan = streetPlan(map.w);
    this.plan = plan;
    // scenery buildings past the edge, and a footprint mask of every building
    this.outer = borderStructures(map, BORDER);
    const kind = new Uint8Array(W * H);
    const green = new Float32Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = y * W + x, mx = x - BORDER, my = y - BORDER;
      const street = plan.at(mx) || plan.at(my);
      if (map.inside(mx, my)) {
        const j = my * map.w + mx;
        const t = map.terrain[j];
        if (map.fieldId[j] >= 0) { kind[i] = G.PARK; green[i] = 1; }
        else if (t === T.ROAD) kind[i] = G.ROAD;
        else if (t === T.PAVE) kind[i] = G.PAVE;
        else if (t === T.BUILDING) kind[i] = G.BUILDING;
        else if (t === T.LOT) kind[i] = G.LOT;
        else kind[i] = street ? G.ROAD : G.BASE;
        if (t === T.GROUND && map.fieldId[j] < 0) kind[i] = G.BASE;
      } else kind[i] = street ? G.ROAD : G.PAVE;
    }
    const structs = [...map.structures, ...this.outer];
    for (const s of structs) {
      for (let y = s.y0; y <= s.y1; y++) for (let x = s.x0; x <= s.x1; x++) {
        const gx = x + BORDER, gy = y + BORDER;
        if (gx >= 0 && gy >= 0 && gx < W && gy < H) kind[gy * W + gx] = G.BUILDING;
      }
    }
    this.kind = kind;
    blur(green, W, H, 1);
    this.fields = { green };

    // height samples (corners of a RES-per-tile grid)
    const GW = W * RES + 1, GH = H * RES + 1;
    this.GW = GW; this.GH = GH;
    const hgt = new Float32Array(GW * GH);
    const sample = (f, fx, fy) => {
      fx = clamp(fx - 0.5, 0, W - 1.001); fy = clamp(fy - 0.5, 0, H - 1.001);
      const x0 = Math.floor(fx), y0 = Math.floor(fy), ax = fx - x0, ay = fy - y0;
      const i = y0 * W + x0;
      return f[i] * (1 - ax) * (1 - ay) + f[i + 1] * ax * (1 - ay) + f[i + W] * (1 - ax) * ay + f[i + W + 1] * ax * ay;
    };
    this.sample = sample;
    const water = relief.water;
    for (let gy = 0; gy < GH; gy++) for (let gx = 0; gx < GW; gx++) {
      const fx = gx / RES, fy = gy / RES, X = fx - BORDER, Z = fy - BORDER;
      let h = relief.height(X, Z);
      // green zones: virit swells the ground into lumpy mounds, always above the water
      const g = sample(green, fx, fy);
      if (g > 0.01) {
        const m = smoothstep(0.1, 0.85, g);
        h += m * (0.12 + 0.3 * smoothstep(0.35, 0.75, fbm(X * 0.55 + 3, Z * 0.55 - 8, 3)));
        if (water != null) h = Math.max(h, h + (water + 0.12 - h) * m);
      }
      hgt[gy * GW + gx] = h;
    }
    // every building stands on a level terrace cut into the slope
    const wBest = new Float32Array(GW * GH), lBest = new Float32Array(GW * GH);
    for (const s of structs) {
      const ax = (s.x0 + BORDER) * RES, bx = (s.x1 + 1 + BORDER) * RES, az = (s.y0 + BORDER) * RES, bz = (s.y1 + 1 + BORDER) * RES;
      if (bx < 0 || bz < 0 || ax >= GW || az >= GH) continue;
      let sum = 0, cnt = 0, lo = Infinity;
      for (let gy = Math.max(0, az); gy <= Math.min(GH - 1, bz); gy++) for (let gx = Math.max(0, ax); gx <= Math.min(GW - 1, bx); gx++) {
        const v = hgt[gy * GW + gx]; sum += v; cnt++; lo = Math.min(lo, v);
      }
      if (!cnt) continue;
      const level = (sum / cnt) * 0.6 + lo * 0.4;
      const m = RES; // one tile of embankment around the lot
      for (let gy = Math.max(0, az - m); gy <= Math.min(GH - 1, bz + m); gy++) for (let gx = Math.max(0, ax - m); gx <= Math.min(GW - 1, bx + m); gx++) {
        const dx = Math.max(ax - gx, 0, gx - bx) / RES, dz = Math.max(az - gy, 0, gy - bz) / RES;
        const w = 1 - smoothstep(0, 1, Math.hypot(dx, dz));
        const i = gy * GW + gx;
        if (w > wBest[i]) { wBest[i] = w; lBest[i] = level; }
      }
    }
    let minH = Infinity, maxH = -Infinity;
    for (let i = 0; i < hgt.length; i++) {
      if (wBest[i] > 0) hgt[i] += (lBest[i] - hgt[i]) * wBest[i];
      minH = Math.min(minH, hgt[i]); maxH = Math.max(maxH, hgt[i]);
    }
    this.minH = minH; this.maxH = maxH;
    this.hgt = hgt;
    // water only where the ground dips under the water line
    this.waterLevel = water;
    this.hasWater = water != null && minH < water - 0.02;
    this.buildMesh();
    this.buildTexture();
  }

  kindAt(X, Z) {
    const x = Math.floor(X) + BORDER, y = Math.floor(Z) + BORDER;
    return x < 0 || y < 0 || x >= this.W || y >= this.H ? G.PAVE : this.kind[y * this.W + x];
  }

  // height at world coordinates in tiles (playable area origin at 0,0)
  heightAt(X, Z) {
    const RES = this.RES;
    const gx = clamp((X + BORDER) * RES, 0, this.GW - 1.001), gy = clamp((Z + BORDER) * RES, 0, this.GH - 1.001);
    const x0 = Math.floor(gx), y0 = Math.floor(gy), ax = gx - x0, ay = gy - y0;
    const i = y0 * this.GW + x0, h = this.hgt;
    return h[i] * (1 - ax) * (1 - ay) + h[i + 1] * ax * (1 - ay) + h[i + this.GW] * (1 - ax) * ay + h[i + this.GW + 1] * ax * ay;
  }

  buildMesh() {
    const { GW, GH, W, H } = this;
    const geo = new THREE.PlaneGeometry(W, H, GW - 1, GH - 1);
    geo.rotateX(-Math.PI / 2);
    geo.translate(W / 2 - BORDER, 0, H / 2 - BORDER);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) pos.setY(i, this.hgt[i]);
    geo.computeVertexNormals();
    this.geo = geo;
  }

  // steepness (rise per tile) at world coordinates in tiles
  slopeAt(X, Z) {
    const e = 0.35;
    const dx = this.heightAt(X + e, Z) - this.heightAt(X - e, Z), dz = this.heightAt(X, Z + e) - this.heightAt(X, Z - e);
    return Math.hypot(dx, dz) / (2 * e);
  }

  // ground normal at world coordinates in tiles
  normalAt(X, Z, out) {
    const e = 0.4;
    const dx = this.heightAt(X + e, Z) - this.heightAt(X - e, Z), dz = this.heightAt(X, Z + e) - this.heightAt(X, Z - e);
    return out.set(-dx / (2 * e), 1, -dz / (2 * e)).normalize();
  }

  // ground mix at a point: [dirt, asphalt, pavement, burnt]; grass fills the rest
  mixAt(fx, fy) {
    const X = fx - BORDER, Z = fy - BORDER;
    const k = this.kindAt(X, Z), fbm = this.fbm, land = this.land;
    const n1 = fbm(fx * 0.12, fy * 0.12, 4), n2 = fbm(fx * 0.5 + 9, fy * 0.5, 3), n3 = fbm(fx * 1.7 + 3, fy * 1.7 + 5, 2);
    const green = land.green || 0, ash = land.ash || 0;
    let d = 0, a = 0, p = 0, b = 0;
    if (k === G.ROAD) { a = 1; d = smoothstep(0.66, 0.8, n3) * 0.5; }
    else if (k === G.PAVE || k === G.BUILDING) { p = 1; d = smoothstep(0.68, 0.82, n3) * 0.6; }
    else if (k === G.LOT) {
      // overgrown regions let the grass take the empty lots back
      d = (0.55 + 0.4 * smoothstep(0.35, 0.6, n2)) * (1 - green * 0.55 * smoothstep(0.3, 0.6, n1));
      p = smoothstep(0.62, 0.75, n3) * 0.4;
    } else if (k === G.BASE) {
      // cleared ground: old paving and asphalt broken up by dirt
      const street = this.plan.at(Math.floor(X)) || this.plan.at(Math.floor(Z));
      d = 0.25 + 0.55 * smoothstep(0.45, 0.7, n2);
      if (street) a = 1 - d; else p = 1 - d;
    } else {
      // park: grass with worn dirt paths near its edge
      d = smoothstep(0.9, 0.35, this.sample(this.fields.green, fx, fy)) * 0.55 + smoothstep(0.62, 0.78, n2) * 0.25;
    }
    // slopes and embankments: bare earth shows through
    const slope = this.slopeAt(X, Z);
    const steep = smoothstep(0.32, 0.75, slope) * (k === G.ROAD ? 0.35 : k === G.PAVE ? 0.6 : 0.9);
    if (steep > 0) { a *= 1 - steep; p *= 1 - steep; d = d + (1 - d) * steep * (0.55 + 0.45 * n3); }
    // shores: mud around and under the water
    const wl = this.relief.water;
    if (wl != null && k !== G.ROAD) {
      const wet = 1 - smoothstep(wl - 0.02, wl + 0.18, this.heightAt(X, Z));
      a *= 1 - wet; p *= 1 - wet; d = d + (1 - d) * wet * 0.85;
    }
    // shell craters and burnt patches all over the city; ash plains are scorched end to end
    const war = smoothstep(0.7 - ash * 0.16, 0.82 - ash * 0.12, fbm(fx * 0.31 + 17, fy * 0.31 + 4, 3));
    b = war * (k === G.PARK ? 0.4 : 0.75);
    const cr = this.relief.craterAt(X, Z)[1];
    if (cr > 0) { b = Math.max(b, cr * (0.55 + 0.3 * n3)); d = Math.max(d, cr * 0.6); a *= 1 - cr; p *= 1 - cr; }
    const s = d + a + p;
    if (s > 1) { d /= s; a /= s; p /= s; }
    const keep = 1 - b;
    return [d * keep, a * keep, p * keep, b];
  }

  // flat colours for the low-quality ground and the minimap
  buildTexture() {
    const { W, H } = this;
    const tw = W * PX, th = H * PX;
    const canvas = document.createElement('canvas');
    canvas.width = tw; canvas.height = th;
    const ctx = canvas.getContext('2d');
    const img = ctx.createImageData(tw, th);
    const d = img.data;
    const CR = 4, CW = W * CR + 1, CH = H * CR + 1;
    const grid = new Float32Array(CW * CH * 3);
    for (let cy = 0; cy < CH; cy++) for (let cx = 0; cx < CW; cx++) {
      const fx = cx / CR, fy = cy / CR;
      const [dd, aa, pp, bb] = this.mixAt(fx, fy);
      const gg = Math.max(0, 1 - dd - aa - pp - bb);
      const n = this.fbm(fx * 0.4, fy * 0.4, 2);
      const g = mix3(PAL.grass, PAL.lush, n);
      // hillshade: light from the north-west so the relief reads on the minimap
      const X = fx - BORDER, Z = fy - BORDER;
      const hx = this.heightAt(X + 0.5, Z) - this.heightAt(X - 0.5, Z), hz = this.heightAt(X, Z + 0.5) - this.heightAt(X, Z - 0.5);
      const shade = clamp(1 - (hx + hz) * 0.45, 0.72, 1.25);
      const c = [0, 1, 2].map((k) => (g[k] * gg + PAL.dirt[k] * dd + PAL.asphalt[k] * aa + PAL.pave[k] * pp + PAL.scorched[k] * bb) * shade);
      const i = (cy * CW + cx) * 3;
      grid[i] = c[0]; grid[i + 1] = c[1]; grid[i + 2] = c[2];
    }
    const rand = mulberry32(1234);
    for (let py = 0; py < th; py++) {
      const gy = (py + 0.5) / PX * CR, y0 = Math.min(CH - 2, Math.floor(gy)), ay = gy - y0;
      for (let px = 0; px < tw; px++) {
        const gx = (px + 0.5) / PX * CR, x0 = Math.min(CW - 2, Math.floor(gx)), ax = gx - x0;
        const i00 = (y0 * CW + x0) * 3, i10 = i00 + 3, i01 = i00 + CW * 3, i11 = i01 + 3;
        const g = 0.92 + rand() * 0.16;
        const o = (py * tw + px) * 4;
        for (let k = 0; k < 3; k++) {
          const v = grid[i00 + k] * (1 - ax) * (1 - ay) + grid[i10 + k] * ax * (1 - ay) + grid[i01 + k] * (1 - ax) * ay + grid[i11 + k] * ax * ay;
          d[o + k] = v * g;
        }
        d[o + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    // building footprints read as dark roofs on the minimap
    ctx.fillStyle = 'rgba(40,38,36,0.55)';
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (this.kind[y * W + x] === G.BUILDING) ctx.fillRect(x * PX, y * PX, PX, PX);
    this.canvas = canvas;
    this.texture = new THREE.CanvasTexture(canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.anisotropy = 4;
  }

  // Weights of the photographic ground layers, CR samples per tile over the extended area:
  // R dirt, G asphalt, B pavement, A burnt. Grass fills the rest.
  buildSplat() {
    const { W, H } = this;
    const CR = 4, w = W * CR, h = H * CR;
    const data = new Uint8Array(w * h * 4);
    for (let cy = 0; cy < h; cy++) for (let cx = 0; cx < w; cx++) {
      const m = this.mixAt((cx + 0.5) / CR, (cy + 0.5) / CR);
      const o = (cy * w + cx) * 4;
      data[o] = m[0] * 255; data[o + 1] = m[1] * 255; data[o + 2] = m[2] * 255; data[o + 3] = m[3] * 255;
    }
    const t = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, THREE.UnsignedByteType);
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearFilter;
    t.needsUpdate = true;
    this.splat = t;
    return t;
  }

  // Road paint over the extended area: lane lines, the centre line, kerb lines and zebra
  // crossings in front of every junction, worn away in patches. RGB paint colour, A coverage.
  buildMarkings() {
    const { W, H, plan } = this;
    const c = document.createElement('canvas');
    c.width = W * MPX; c.height = H * MPX;
    const ctx = c.getContext('2d');
    const P = (t) => (t + BORDER) * MPX;
    const lo = -BORDER, hi = this.map.w + BORDER;
    const white = 'rgba(232,232,226,1)', yellow = 'rgba(226,186,70,1)';
    // a street along X at centre line z (or along Z when vertical)
    const lineAlong = (vert, at, offs, color, width, dash) => {
      ctx.strokeStyle = color; ctx.lineWidth = width * MPX;
      ctx.setLineDash(dash ? dash.map((v) => v * MPX) : []);
      ctx.beginPath();
      if (vert) { ctx.moveTo(P(at + offs), P(lo)); ctx.lineTo(P(at + offs), P(hi)); }
      else { ctx.moveTo(P(lo), P(at + offs)); ctx.lineTo(P(hi), P(at + offs)); }
      ctx.stroke();
    };
    const lines = plan.lines(lo, hi);
    for (const vert of [false, true]) for (const L of lines) {
      if (L.wide) {
        lineAlong(vert, L.at, -0.06, yellow, 0.06, null);
        lineAlong(vert, L.at, 0.06, yellow, 0.06, null);
        lineAlong(vert, L.at, -1, white, 0.06, [0.6, 0.6]);
        lineAlong(vert, L.at, 1, white, 0.06, [0.6, 0.6]);
        lineAlong(vert, L.at, -1.85, white, 0.08, null);
        lineAlong(vert, L.at, 1.85, white, 0.08, null);
      } else {
        lineAlong(vert, L.at, 0, white, 0.06, [0.7, 0.5]);
        lineAlong(vert, L.at, -0.88, white, 0.06, null);
        lineAlong(vert, L.at, 0.88, white, 0.06, null);
      }
    }
    ctx.setLineDash([]);
    // junctions: no lane paint inside, zebra crossings on every approach
    for (const A of lines) for (const B of lines) {
      const ha = A.wide ? 2 : 1, hb = B.wide ? 2 : 1;
      ctx.clearRect(P(A.at - ha), P(B.at - hb - 0.8), ha * 2 * MPX, (hb * 2 + 1.6) * MPX);
      ctx.clearRect(P(A.at - ha - 0.8), P(B.at - hb), (ha * 2 + 1.6) * MPX, hb * 2 * MPX);
    }
    ctx.fillStyle = white;
    const stripe = (x0, z0, x1, z1, alongX) => {
      const len = alongX ? x1 - x0 : z1 - z0;
      for (let s = 0.1; s < len - 0.08; s += 0.24) {
        if (alongX) ctx.fillRect(P(x0 + s), P(z0), 0.13 * MPX, (z1 - z0) * MPX);
        else ctx.fillRect(P(x0), P(z0 + s), (x1 - x0) * MPX, 0.13 * MPX);
      }
    };
    for (const A of lines) for (const B of lines) {
      // A runs along Z at x = A.at, B along X at z = B.at; crossings only where an avenue meets
      if (!A.wide && !B.wide) continue;
      const ha = A.wide ? 2 : 1, hb = B.wide ? 2 : 1;
      stripe(A.at - ha, B.at - hb - 0.7, A.at + ha, B.at - hb - 0.15, true);
      stripe(A.at - ha, B.at + hb + 0.15, A.at + ha, B.at + hb + 0.7, true);
      stripe(A.at - ha - 0.7, B.at - hb, A.at - ha - 0.15, B.at + hb, false);
      stripe(A.at + ha + 0.15, B.at - hb, A.at + ha + 0.7, B.at + hb, false);
    }
    // paint only on asphalt
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (this.kind[y * W + x] !== G.ROAD) ctx.clearRect(x * MPX, y * MPX, MPX, MPX);
    // wear
    const img = ctx.getImageData(0, 0, c.width, c.height), d = img.data;
    for (let py = 0; py < c.height; py++) for (let px = 0; px < c.width; px++) {
      const o = (py * c.width + px) * 4;
      if (!d[o + 3]) continue;
      const fx = px / MPX, fy = py / MPX;
      const wear = smoothstep(0.42, 0.68, this.fbm(fx * 0.9 + 11, fy * 0.9 + 7, 3)) * smoothstep(0.3, 0.6, this.fbm(fx * 4.1, fy * 4.1, 2));
      d[o + 3] = d[o + 3] * clamp(0.85 - wear, 0, 1);
    }
    ctx.putImageData(img, 0, 0);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    this.markings = t;
    return t;
  }

  // props: wrecked cars on the streets, barriers and junk on sidewalks and lots, dead street
  // trees, shrubs in the parks
  scatter(world, starts) {
    const map = this.map, rand = mulberry32((map.seed || 7) ^ 0xbeef);
    const items = { boulder: [], crag: [], pine: [], deadtree: [], bush: [], ruin: [], carwreck: [] };
    const nearStart = (x, y, r) => starts.some((s) => Math.hypot(s.x - x, s.y - y) < r);
    const { W, H, kind, plan } = this;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const mx = x - BORDER, my = y - BORDER;
      const inside = map.inside(mx, my);
      const k = kind[y * W + x];
      if (k === G.BUILDING) continue;
      if (inside && nearStart(mx, my, 7)) continue;
      const X = mx + 0.5 + (rand() - 0.5) * 0.5, Z = my + 0.5 + (rand() - 0.5) * 0.5;
      const h = this.heightAt(X, Z);
      const r = rand();
      // embankments and crater rims collect rocks; wet ground grows scrub and dead trees
      if (k !== G.ROAD && k !== G.PARK) {
        const sl = this.slopeAt(X, Z), cr = this.relief.craterAt(X, Z)[1], wl = this.relief.water;
        if (sl > 0.42 && r < 0.14) { items.boulder.push([X, h - 0.06, Z, rand() * 6.28, 0.22 + rand() * 0.3]); continue; }
        if (cr > 0.15 && cr < 0.75 && r < 0.12) { items.boulder.push([X, h - 0.05, Z, rand() * 6.28, 0.18 + rand() * 0.22]); continue; }
        if (wl != null && h < wl + 0.2 && h > wl - 0.05 && r < 0.1) { (r < 0.03 ? items.deadtree : items.bush).push([X, h - 0.04, Z, rand() * 6.28, 0.45 + rand() * 0.4]); continue; }
      }
      if (k === G.ROAD) {
        // cars stand in a lane, along the street
        const vx = plan.at(mx), vz = plan.at(my);
        if (vx && vz) continue; // junction
        if (r < (inside ? 0.022 : 0.06) && !(inside && nearStart(mx, my, 12))) {
          const ang = (vx ? Math.PI / 2 : 0) + (rand() < 0.5 ? Math.PI : 0) + (rand() - 0.5) * 0.5;
          items.carwreck.push([vx ? mx + 0.5 : X, h, vx ? Z : my + 0.5, ang, 0.85 + rand() * 0.2]);
        } else if (r < 0.03) items.ruin.push([X, h, Z, rand() * 6.28, 0.7 + rand() * 0.4]);
      } else if (k === G.PAVE) {
        // street trees stand on the kerb side of the sidewalk
        const kerb = [[1, 0], [-1, 0], [0, 1], [0, -1]].find(([dx, dy]) => this.kindAt(mx + dx, my + dy) === G.ROAD);
        if (kerb && r < 0.06) items.ruin.push([mx + 0.5 + kerb[0] * 0.3, h, my + 0.5 + kerb[1] * 0.3, rand() * 6.28, 0.7 + rand() * 0.4]);
        else if (r < 0.075) items.boulder.push([X, h - 0.05, Z, rand() * 6.28, 0.18 + rand() * 0.15]);
      } else if (k === G.LOT || k === G.BASE) {
        if (r < 0.04) items.ruin.push([X, h, Z, rand() * 6.28, 0.7 + rand() * 0.4]);
        else if (r < 0.065) items.boulder.push([X, h - 0.05, Z, rand() * 6.28, 0.2 + rand() * 0.2]);
        else if (r < 0.08 + (this.land.green || 0) * 0.07 && k === G.LOT) items.bush.push([X, h, Z, rand() * 6.28, 0.4 + rand() * 0.4]);
      } else if (k === G.PARK) {
        if (r < 0.03) items.bush.push([X, h, Z, rand() * 6.28, 0.45 + rand() * 0.45]);
        else if (r < 0.04) items.deadtree.push([X, h - 0.05, Z, rand() * 6.28, 0.6 + rand() * 0.4]);
      }
    }
    return items;
  }
}

// tileable value-noise texture for close-up detail on the ground
export function detailTexture(size = 256) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  const rand = mulberry32(99);
  const grid = (n) => { const g = new Float32Array(n * n); for (let i = 0; i < g.length; i++) g[i] = rand(); return g; };
  const octs = [[8, 0.45], [16, 0.3], [64, 0.25]].map(([n, w]) => ({ n, w, g: grid(n) }));
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    let v = 0;
    for (const o of octs) {
      const fx = (x / size) * o.n, fy = (y / size) * o.n;
      const x0 = Math.floor(fx), y0 = Math.floor(fy), ax = fx - x0, ay = fy - y0;
      const sx = ax * ax * (3 - 2 * ax), sy = ay * ay * (3 - 2 * ay);
      const g = o.g, n = o.n, x1 = (x0 + 1) % n, y1 = (y0 + 1) % n;
      v += o.w * (g[y0 * n + x0] * (1 - sx) * (1 - sy) + g[y0 * n + x1] * sx * (1 - sy) + g[y1 * n + x0] * (1 - sx) * sy + g[y1 * n + x1] * sx * sy);
    }
    const o = (y * size + x) * 4;
    const b = Math.round(v * 255);
    img.data[o] = img.data[o + 1] = img.data[o + 2] = b;
    img.data[o + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.NoColorSpace;
  return t;
}

// tileable vein pattern for the Weave
export function veinTexture(size = 256) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, size, size);
  const rand = mulberry32(5);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  // grow the vein network first, then stroke every halo before any core so joints stay smooth
  const paths = [];
  const grow = (x, y, a, w, len, depth) => {
    const pts = [[x, y]];
    for (let i = 0; i < len; i++) {
      x += Math.cos(a) * 5; y += Math.sin(a) * 5;
      pts.push([x, y]);
      a += (rand() - 0.5) * 0.6;
      if (depth < 2 && rand() < 0.08) grow(x, y, a + (rand() < 0.5 ? 0.8 : -0.8), w * 0.6, len * 0.5, depth + 1);
    }
    paths.push({ pts, w });
  };
  for (let i = 0; i < 4; i++) grow(rand() * size, rand() * size, rand() * 6.28, 2.2, 46, 0);
  const stroke = (extra, v) => {
    ctx.strokeStyle = `rgb(${v},0,0)`;
    for (const { pts, w } of paths) {
      ctx.lineWidth = w + extra;
      for (const ox of [-size, 0, size]) for (const oy of [-size, 0, size]) {
        ctx.beginPath();
        pts.forEach(([x, y], i) => (i ? ctx.lineTo(x + ox, y + oy) : ctx.moveTo(x + ox, y + oy)));
        ctx.stroke();
      }
    }
  };
  stroke(2.5, 70);
  stroke(0, 255);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.NoColorSpace;
  return t;
}

// animated-looking water normals from noise
export function waterNormals(size = 128) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  const rand = mulberry32(17);
  const n = 16, g = new Float32Array(n * n);
  for (let i = 0; i < g.length; i++) g[i] = rand();
  const hAt = (x, y) => {
    const fx = (x / size) * n, fy = (y / size) * n;
    const x0 = Math.floor(fx) % n, y0 = Math.floor(fy) % n, ax = fx - Math.floor(fx), ay = fy - Math.floor(fy);
    const x1 = (x0 + 1) % n, y1 = (y0 + 1) % n;
    const sx = ax * ax * (3 - 2 * ax), sy = ay * ay * (3 - 2 * ay);
    return g[y0 * n + x0] * (1 - sx) * (1 - sy) + g[y0 * n + x1] * sx * (1 - sy) + g[y1 * n + x0] * (1 - sx) * sy + g[y1 * n + x1] * sx * sy;
  };
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const dx = hAt((x + 1) % size, y) - hAt((x - 1 + size) % size, y);
    const dy = hAt(x, (y + 1) % size) - hAt(x, (y - 1 + size) % size);
    const o = (y * size + x) * 4;
    img.data[o] = 128 - dx * 300; img.data[o + 1] = 128 - dy * 300; img.data[o + 2] = 255; img.data[o + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.NoColorSpace;
  return t;
}
