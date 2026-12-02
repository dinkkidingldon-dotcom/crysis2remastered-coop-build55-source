// Generates the effect textures (all original, made from noise):
//   public/fx/fire.ktx2   8x8 flipbook of a fireball, 256 px frames: RGB = heat, A = density
//   public/fx/smoke.ktx2  2x2 smoke puffs, 1024 px each: RGB = baked light, A = density
//   public/fx/flash.ktx2  2x2 muzzle flashes, 512 px each: RGB = heat, A = coverage
// Heat is turned into colour by the particle shader, so one fireball serves fire, acid and spores.
//   node scripts/gen-fx.mjs [--png]   (--png also writes previews next to the KTX2 files)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { imageToKtx2, DATA } from './ktx.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'public', 'fx');
fs.mkdirSync(OUT, { recursive: true });
const png = process.argv.includes('--png');

// ---- 3D gradient noise ----
const perm = new Uint8Array(512);
{
  let s = 1337;
  const rnd = () => ((s = (s * 1103515245 + 12345) >>> 0) / 4294967296);
  const p = [...Array(256).keys()];
  for (let i = 255; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [p[i], p[j]] = [p[j], p[i]]; }
  for (let i = 0; i < 512; i++) perm[i] = p[i & 255];
}
const G = [[1, 1, 0], [-1, 1, 0], [1, -1, 0], [-1, -1, 0], [1, 0, 1], [-1, 0, 1], [1, 0, -1], [-1, 0, -1], [0, 1, 1], [0, -1, 1], [0, 1, -1], [0, -1, -1]];
const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);
const lerp = (a, b, t) => a + (b - a) * t;
function grad(h, x, y, z) { const g = G[h % 12]; return g[0] * x + g[1] * y + g[2] * z; }
function noise(x, y, z) {
  const X = Math.floor(x), Y = Math.floor(y), Z = Math.floor(z);
  x -= X; y -= Y; z -= Z;
  const xi = X & 255, yi = Y & 255, zi = Z & 255;
  const u = fade(x), v = fade(y), w = fade(z);
  const A = perm[xi] + yi, AA = perm[A] + zi, AB = perm[A + 1] + zi, B = perm[xi + 1] + yi, BA = perm[B] + zi, BB = perm[B + 1] + zi;
  return lerp(
    lerp(lerp(grad(perm[AA], x, y, z), grad(perm[BA], x - 1, y, z), u), lerp(grad(perm[AB], x, y - 1, z), grad(perm[BB], x - 1, y - 1, z), u), v),
    lerp(lerp(grad(perm[AA + 1], x, y, z - 1), grad(perm[BA + 1], x - 1, y, z - 1), u), lerp(grad(perm[AB + 1], x, y - 1, z - 1), grad(perm[BB + 1], x - 1, y - 1, z - 1), u), v),
    w);
}
// fractal noise in 0..1
function fbm(x, y, z, oct = 5) {
  let s = 0, a = 0.5, f = 1, n = 0;
  for (let i = 0; i < oct; i++) { s += a * noise(x * f, y * f, z * f); n += a; a *= 0.5; f *= 2.03; }
  return 0.5 + 0.5 * (s / n) * 1.4;
}
const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };

async function save(name, buf, size) {
  const img = sharp(Buffer.from(buf.buffer), { raw: { width: size, height: size, channels: 4 } });
  const pngBuf = await img.png().toBuffer();
  if (png) fs.writeFileSync(path.join(OUT, name + '.png'), pngBuf);
  const k = await imageToKtx2(pngBuf, DATA);
  fs.writeFileSync(path.join(OUT, name + '.ktx2'), k);
  console.log(`  fx ${name}: ${size}px, ${(k.length / 1e6).toFixed(2)} MB`);
}

// ---- fireball flipbook ----
async function fire() {
  const cell = 256, n = 8, size = cell * n;
  const buf = new Uint8ClampedArray(size * size * 4);
  for (let f = 0; f < n * n; f++) {
    const t = f / (n * n - 1);
    const ox = (f % n) * cell, oy = Math.floor(f / n) * cell;
    const R = 0.4 + 0.52 * (1 - Math.pow(1 - t, 2.4));
    const erode = Math.pow(t, 1.25) * 1.05;
    for (let y = 0; y < cell; y++) for (let x = 0; x < cell; x++) {
      const px = ((x + 0.5) / cell - 0.5) * 2, py = ((y + 0.5) / cell - 0.5) * 2;
      // billows roll outwards and rise (image y grows downwards)
      const r0 = Math.hypot(px, py);
      const nb = fbm(px * 1.9, py * 1.9 + t * 1.4, t * 1.1 + 3.7, 5);
      const nd = fbm(px * 5.2 + 11, py * 5.2 + t * 2.4, t * 2.0, 4);
      const r = r0 / R;
      const shape = 1 - smooth(0.5, 1.05, r + (nb - 0.5) * 0.95);
      const body = shape * (0.55 + 0.8 * nd);
      const dens = smooth(erode, erode + 0.22, body) * (1 - smooth(0.8, 1.0, t));
      const core = clamp(1.3 - r * 1.1) * (0.65 + 0.7 * nb);
      const heat = clamp(dens * core * Math.pow(1 - t, 1.35) * 1.25 + dens * 0.08);
      const o = ((oy + y) * size + ox + x) * 4;
      const h = Math.round(heat * 255);
      buf[o] = buf[o + 1] = buf[o + 2] = h;
      buf[o + 3] = Math.round(clamp(dens * 1.15) * 255);
    }
  }
  await save('fire', buf, size);
}

// ---- smoke puffs ----
async function smoke() {
  const cell = 1024, n = 2, size = cell * n;
  const buf = new Uint8ClampedArray(size * size * 4);
  const L = [-0.45, -0.7, 0.55], ll = Math.hypot(...L);
  for (let v = 0; v < 4; v++) {
    const ox = (v % n) * cell, oy = Math.floor(v / n) * cell, seed = v * 17.3;
    // the outline: a few large billows; lighting follows only these, detail just thins the edges
    // the outline radius depends on the direction only, so a puff is one piece without islands
    const body = (px, py) => {
      const r = Math.hypot(px, py), th = Math.atan2(py, px);
      const b = fbm(Math.cos(th) * 0.8 + seed, Math.sin(th) * 0.8, seed * 0.3, 2);
      const R = 0.6 + 0.36 * b;
      return clamp(smooth(R, R * 0.35, r));
    };
    const e = 0.06;
    for (let y = 0; y < cell; y++) for (let x = 0; x < cell; x++) {
      const px = ((x + 0.5) / cell - 0.5) * 2, py = ((y + 0.5) / cell - 0.5) * 2;
      const bd = body(px, py);
      let shade = 0.5, a = 0;
      if (bd > 0.002) {
        const det = fbm(px * 2.3 + seed, py * 2.3 - 5, seed, 5);
        a = clamp(bd * (0.45 + 0.9 * det) * 1.25);
        // light the puff as a soft lump: outline gradient plus a round bulge, wrapped light
        const gx = (body(px + e, py) - body(px - e, py)) / (2 * e), gy = (body(px, py + e) - body(px, py - e)) / (2 * e);
        const r = Math.min(1, Math.hypot(px, py));
        const nx = -gx * 0.25 + px * 0.55, ny = -gy * 0.25 + py * 0.55, nz = Math.sqrt(Math.max(0.3, 1 - r * r));
        const nl = Math.hypot(nx, ny, nz);
        const lit = clamp(((nx * L[0] + ny * L[1] + nz * L[2]) / (nl * ll) + 0.35) / 1.35);
        shade = (0.42 + 0.58 * lit) * (0.88 + 0.24 * det);
      }
      const o = ((oy + y) * size + ox + x) * 4;
      buf[o] = buf[o + 1] = buf[o + 2] = Math.round(shade * 255);
      buf[o + 3] = Math.round(a * 255);
    }
  }
  await save('smoke', buf, size);
}

// ---- muzzle flashes ----
async function flash() {
  const cell = 512, n = 2, size = cell * n;
  const buf = new Uint8ClampedArray(size * size * 4);
  for (let v = 0; v < 4; v++) {
    const ox = (v % n) * cell, oy = Math.floor(v / n) * cell;
    const k = 4 + v, spikes = [];
    for (let i = 0; i < k; i++) spikes.push({ a: (i / k) * Math.PI * 2 + Math.sin(v * 7 + i * 3) * 0.35, len: 0.55 + 0.4 * Math.abs(Math.sin(v * 3.1 + i * 1.7)) });
    for (let y = 0; y < cell; y++) for (let x = 0; x < cell; x++) {
      const px = ((x + 0.5) / cell - 0.5) * 2, py = ((y + 0.5) / cell - 0.5) * 2;
      const r = Math.hypot(px, py), th = Math.atan2(py, px);
      let s = Math.exp(-r * r * 22) * 1.2 + Math.exp(-r * 5) * 0.35;
      for (const sp of spikes) {
        const c = Math.max(0, Math.cos(th - sp.a));
        s += Math.pow(c, 70) * Math.exp(-r * 3.2 / sp.len) * (1 - smooth(sp.len * 0.8, sp.len, r));
      }
      s *= 0.75 + 0.5 * fbm(px * 6 + v, py * 6, v, 3);
      const heat = clamp(s);
      const o = ((oy + y) * size + ox + x) * 4;
      buf[o] = buf[o + 1] = buf[o + 2] = Math.round(heat * 255);
      buf[o + 3] = Math.round(clamp(s * 1.4) * 255);
    }
  }
  await save('flash', buf, size);
}

const only = process.argv.find((a) => a.startsWith('--only='))?.slice(7).split(',');
for (const [k, fn] of Object.entries({ fire, smoke, flash })) if (!only || only.includes(k)) await fn();
