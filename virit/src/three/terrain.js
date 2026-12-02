// Terrain: height field from the game map (mountains on rock, basins under water, a ring of
// mountains around the playable area), a painted ground texture, water and scattered props.
import * as THREE from 'three';
import { T } from '../map.js';
import { mulberry32, makeNoise, smoothstep, clamp } from '../rng.js';

export const BORDER = 9;      // tiles of scenery around the playable map
const RES = 2;                // height samples per tile
const PX = 8;                 // ground texture pixels per tile

const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const PAL = {
  grass: hex('#5a7238'), lush: hex('#41692c'), dirt: hex('#7d6b4d'), dry: hex('#958562'), sand: hex('#b4a37a'),
  rock: hex('#7a756b'), rockDark: hex('#56514a'), seabed: hex('#4f5640'), corrupt: hex('#3b2442'), scorched: hex('#4a4038'),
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

export class Terrain {
  constructor(world) {
    const map = world.map;
    this.map = map;
    const rand = mulberry32((map.seed || world.seed) ^ 0x51ed27);
    const { fbm } = makeNoise(rand);
    this.fbm = fbm;
    const W = map.w + BORDER * 2, H = map.h + BORDER * 2;
    this.W = W; this.H = H;
    // tile fields over the extended area
    const rock = new Float32Array(W * H), water = new Float32Array(W * H), base = new Float32Array(W * H), corrupt = new Float32Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = y * W + x, mx = x - BORDER, my = y - BORDER;
      if (map.inside(mx, my)) {
        const j = my * map.w + mx;
        const t = map.terrain[j];
        rock[i] = t === T.ROCK ? 1 : 0;
        water[i] = t === T.WATER ? 1 : 0;
        base[i] = map.height[j];
      } else {
        const out = Math.max(-mx, -my, mx - map.w + 1, my - map.h + 1);
        rock[i] = out > 1 ? 1 : 0.6;
        base[i] = 0.6;
      }
    }
    for (const r of world.resources) corrupt[(r.ty + BORDER) * W + r.tx + BORDER] = 1;
    blur(rock, W, H, 2);
    blur(water, W, H, 2);
    blur(base, W, H, 1);
    blur(corrupt, W, H, 3);
    this.fields = { rock, water, base, corrupt };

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
    for (let gy = 0; gy < GH; gy++) for (let gx = 0; gx < GW; gx++) {
      const fx = gx / RES, fy = gy / RES;
      const r = smoothstep(0.25, 0.75, sample(rock, fx, fy));
      const wtr = smoothstep(0.2, 0.7, sample(water, fx, fy));
      const n = fbm(fx * 0.18, fy * 0.18, 4);
      let h = (sample(base, fx, fy) - 0.5) * 0.5;
      h += r * (1.3 + n * 2.6);
      h -= wtr * 0.95;
      h += (fbm(fx * 0.9 + 40, fy * 0.9, 2) - 0.5) * 0.08;
      hgt[gy * GW + gx] = h;
    }
    this.hgt = hgt;
    this.buildMesh();
    this.buildTexture(world);
  }

  // height at world coordinates in tiles (playable area origin at 0,0)
  heightAt(X, Z) {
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

  buildTexture(world) {
    const { W, H, fields, fbm } = this;
    const tw = W * PX, th = H * PX;
    const canvas = document.createElement('canvas');
    canvas.width = tw; canvas.height = th;
    const ctx = canvas.getContext('2d');
    const img = ctx.createImageData(tw, th);
    const d = img.data;
    // colours on a coarse grid (4 per tile), then interpolated per pixel with grain
    const CR = 4, CW = W * CR + 1, CH = H * CR + 1;
    const grid = new Float32Array(CW * CH * 3);
    for (let cy = 0; cy < CH; cy++) for (let cx = 0; cx < CW; cx++) {
      const fx = cx / CR, fy = cy / CR;
      const X = fx - BORDER, Z = fy - BORDER;
      const h = this.heightAt(X, Z);
      const hx = this.heightAt(X + 0.25, Z) - this.heightAt(X - 0.25, Z);
      const hz = this.heightAt(X, Z + 0.25) - this.heightAt(X, Z - 0.25);
      const slope = Math.hypot(hx, hz) * 2;
      const n1 = fbm(fx * 0.12, fy * 0.12, 4), n2 = fbm(fx * 0.5 + 9, fy * 0.5, 3);
      let c = mix3(PAL.dirt, PAL.grass, smoothstep(0.38, 0.62, n1));
      c = mix3(c, PAL.lush, smoothstep(0.62, 0.8, n1) * 0.8);
      c = mix3(c, PAL.dry, smoothstep(0.55, 0.75, n2) * 0.35);
      const wtr = this.sample(fields.water, fx, fy);
      c = mix3(c, PAL.sand, smoothstep(0.05, 0.35, wtr));
      c = mix3(c, PAL.seabed, smoothstep(0.55, 0.9, wtr));
      const rk = smoothstep(0.35, 1.2, slope) + smoothstep(0.9, 1.6, h) * 0.6;
      c = mix3(c, mix3(PAL.rock, PAL.rockDark, n2), clamp(rk, 0, 1));
      c = mix3(c, PAL.corrupt, smoothstep(0.08, 0.4, this.sample(fields.corrupt, fx, fy)) * 0.75);
      const i = (cy * CW + cx) * 3;
      grid[i] = c[0]; grid[i + 1] = c[1]; grid[i + 2] = c[2];
    }
    const rand = mulberry32(1234);
    for (let py = 0; py < th; py++) {
      const gy = (py + 0.5) / PX * CR, y0 = Math.min(CH - 2, Math.floor(gy)), ay = gy - y0;
      for (let px = 0; px < tw; px++) {
        const gx = (px + 0.5) / PX * CR, x0 = Math.min(CW - 2, Math.floor(gx)), ax = gx - x0;
        const i00 = (y0 * CW + x0) * 3, i10 = i00 + 3, i01 = i00 + CW * 3, i11 = i01 + 3;
        const g = 0.9 + rand() * 0.2;
        const o = (py * tw + px) * 4;
        for (let k = 0; k < 3; k++) {
          const v = grid[i00 + k] * (1 - ax) * (1 - ay) + grid[i10 + k] * ax * (1 - ay) + grid[i01 + k] * (1 - ax) * ay + grid[i11 + k] * ax * ay;
          d[o + k] = v * g;
        }
        d[o + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    // small dark speckles: stones and dry patches
    for (let i = 0; i < W * H * 1.5; i++) {
      const x = rand() * tw, y = rand() * th;
      ctx.fillStyle = `rgba(30,26,20,${0.1 + rand() * 0.15})`;
      ctx.beginPath(); ctx.arc(x, y, 0.6 + rand() * 1.4, 0, Math.PI * 2); ctx.fill();
    }
    this.canvas = canvas;
    this.texture = new THREE.CanvasTexture(canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.anisotropy = 4;
    // texture coordinates: the plane UVs already span the extended area (v flipped by PlaneGeometry)
  }

  // Weights of the photographic ground layers, CR samples per tile over the extended area:
  // R dirt, G rock, B mud (shores), A burnt (virit-poisoned ground). Grass fills the rest.
  buildSplat() {
    const { W, H, fields, fbm } = this;
    const CR = 4, w = W * CR, h = H * CR;
    const data = new Uint8Array(w * h * 4);
    for (let cy = 0; cy < h; cy++) for (let cx = 0; cx < w; cx++) {
      const fx = (cx + 0.5) / CR, fy = (cy + 0.5) / CR;
      const X = fx - BORDER, Z = fy - BORDER;
      const hh = this.heightAt(X, Z);
      const hx = this.heightAt(X + 0.25, Z) - this.heightAt(X - 0.25, Z);
      const hz = this.heightAt(X, Z + 0.25) - this.heightAt(X, Z - 0.25);
      const slope = Math.hypot(hx, hz) * 2;
      const n1 = fbm(fx * 0.12, fy * 0.12, 4), n2 = fbm(fx * 0.5 + 9, fy * 0.5, 3);
      const wtr = this.sample(fields.water, fx, fy);
      const rock = clamp(smoothstep(0.3, 1.0, slope) + smoothstep(0.8, 1.5, hh) * 0.7, 0, 1);
      const mud = smoothstep(0.04, 0.3, wtr) * (1 - rock);
      const burnt = smoothstep(0.08, 0.4, this.sample(fields.corrupt, fx, fy)) * 0.9 * (1 - rock);
      let dirt = clamp(smoothstep(0.56, 0.34, n1) * 0.85 + smoothstep(0.6, 0.8, n2) * 0.45, 0, 1);
      dirt *= (1 - rock) * (1 - mud) * (1 - burnt);
      const o = (cy * w + cx) * 4;
      data[o] = dirt * 255; data[o + 1] = rock * 255; data[o + 2] = mud * 255; data[o + 3] = burnt * 255;
    }
    const t = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, THREE.UnsignedByteType);
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearFilter;
    t.needsUpdate = true;
    this.splat = t;
    return t;
  }

  // props: boulders and crags on rock, trees on the slopes, ruins and wrecks out of the way
  scatter(world, starts) {
    const map = this.map, rand = mulberry32((map.seed || 7) ^ 0xbeef);
    const items = { boulder: [], crag: [], pine: [], deadtree: [], bush: [], ruin: [], carwreck: [] };
    const nearStart = (x, y, r) => starts.some((s) => Math.hypot(s.x - x, s.y - y) < r);
    const { W, H, fields } = this;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const mx = x - BORDER, my = y - BORDER;
      const inside = map.inside(mx, my);
      const blocked = !inside || (map.block[my * map.w + mx] & 1);
      const X = mx + 0.5 + (rand() - 0.5) * 0.6, Z = my + 0.5 + (rand() - 0.5) * 0.6;
      const h = this.heightAt(X, Z);
      const rk = fields.rock[y * W + x], cor = fields.corrupt[y * W + x];
      const wet = fields.water[y * W + x];
      if (blocked && wet < 0.3) {
        const r = rand();
        if (r < 0.22) items.crag.push([X, h - 0.1, Z, rand() * 6.28, 0.8 + rand() * 1.1]);
        else if (r < 0.42) items.boulder.push([X, h - 0.05, Z, rand() * 6.28, 0.6 + rand() * 0.9]);
        else if (r < 0.6 && h < 2.6) items[cor > 0.05 ? 'deadtree' : 'pine'].push([X, h - 0.05, Z, rand() * 6.28, 0.8 + rand() * 0.6]);
        if (!inside && rand() < 0.04) items.ruin.push([X, h - 0.1, Z, rand() * 6.28, 0.9 + rand() * 0.5]);
      } else if (inside && !blocked && wet < 0.2) {
        if (nearStart(mx, my, 7)) continue;
        const r = rand();
        if (rk > 0.12 && r < 0.18) items[cor > 0.05 ? 'deadtree' : 'pine'].push([X, h - 0.05, Z, rand() * 6.28, 0.6 + rand() * 0.4]);
        else if (r < 0.035) items.bush.push([X, h, Z, rand() * 6.28, 0.7 + rand() * 0.8]);
        else if (r < 0.042 && cor < 0.05) items.boulder.push([X, h - 0.05, Z, rand() * 6.28, 0.25 + rand() * 0.2]);
        else if (r < 0.045 && !nearStart(mx, my, 12)) items.carwreck.push([X, h, Z, rand() * 6.28, 0.9 + rand() * 0.2]);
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
  const seg = (x, y, nx, ny, w, v) => {
    for (const ox of [-size, 0, size]) for (const oy of [-size, 0, size]) {
      ctx.strokeStyle = `rgb(${v},0,0)`;
      ctx.lineWidth = w;
      ctx.beginPath(); ctx.moveTo(x + ox, y + oy); ctx.lineTo(nx + ox, ny + oy); ctx.stroke();
    }
  };
  const draw = (x, y, a, w, len, depth) => {
    for (let i = 0; i < len; i++) {
      const nx = x + Math.cos(a) * 5, ny = y + Math.sin(a) * 5;
      seg(x, y, nx, ny, w + 2.5, 70);
      seg(x, y, nx, ny, w, 255);
      x = nx; y = ny; a += (rand() - 0.5) * 0.6;
      if (depth < 2 && rand() < 0.08) draw(x, y, a + (rand() < 0.5 ? 0.8 : -0.8), w * 0.6, len * 0.5, depth + 1);
      w *= 0.99;
    }
  };
  for (let i = 0; i < 4; i++) draw(rand() * size, rand() * size, rand() * 6.28, 2.2, 46, 0);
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
