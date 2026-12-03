// Relief: the shape of the ground under the city, in tiles (world units, Y up). It is generated
// from the map seed and is symmetric under quarter turns like the map itself, so no start corner
// sits higher than another. The simulation stays on a flat plane; only the renderer reads this.
//
// Every region of the Collapse Belt has its own landscape:
//   hills    rolling hills, the centre on a rise
//   plain    flat ground pitted with big shell craters
//   valley   bases on high ground, a green lowland in the middle
//   ridge    a ring of high ground between the bases and the centre
//   plateau  the city on stepped terraces with embankments between them
//   ford     a shallow river around the centre; the streets wade through it
//   lowland  low ground with flooded hollows
//   swamp    flat, wet, full of pools and hummocks
//   hive     ground swollen into bulges
import { mulberry32, makeNoise, smoothstep, clamp } from './rng.js';
import { T } from './map.js';

export const LANDS = {
  hills: { amp: 2.5, scale: 0.065, centre: 0.5, craters: 4, crater: 1.6 },
  plain: { amp: 0.5, scale: 0.05, craters: 14, crater: 2.2, ash: 1 },
  valley: { amp: 1.0, scale: 0.06, centre: -1.8, craters: 3, crater: 1.4, green: 1 },
  ridge: { amp: 0.9, scale: 0.07, ring: 2.4, craters: 5, crater: 1.6 },
  plateau: { amp: 2.5, scale: 0.055, steps: 0.9, craters: 4, crater: 1.5 },
  ford: { amp: 0.45, scale: 0.05, river: 0.85, water: -0.25, craters: 4, crater: 1.4, green: 0.5 },
  lowland: { amp: 0.55, scale: 0.08, pools: 0.5, water: -0.2, craters: 4, crater: 1.5, green: 0.6 },
  swamp: { amp: 0.4, scale: 0.11, pools: 0.7, water: -0.12, bumps: 0.25, craters: 2, crater: 1.3, green: 0.8, wet: 1 },
  hive: { amp: 1.0, scale: 0.07, bumps: 1.1, craters: 3, crater: 1.4 },
};
export const LAND_IDS = Object.keys(LANDS);

// rotate a point k quarter turns about the map centre (same turn as rotTile)
function rot(X, Z, k, n) {
  switch (k & 3) {
    case 1: return [n - Z, X];
    case 2: return [n - X, n - Z];
    case 3: return [Z, n - X];
    default: return [X, Z];
  }
}

export function makeRelief(map) {
  const n = map.w, c = n / 2;
  const land = LANDS[map.land] || LANDS.hills;
  const rand = mulberry32((map.seed || 1) ^ 0x7e11ef);
  const { fbm } = makeNoise(rand);
  // the four rotated copies of a noise, averaged: symmetric, and still noise-like
  const sym = (fn, X, Z) => {
    let s = 0;
    for (let k = 0; k < 4; k++) { const [x, z] = rot(X, Z, k, n); s += fn(x, z); }
    return s / 4;
  };
  const sc = land.scale;
  const hillN = (x, z) => fbm(x * sc + 13.1, z * sc + 7.7, 3);
  const bumpN = (x, z) => fbm(x * 0.32 + 41, z * 0.32 - 3, 2);
  const poolN = (x, z) => fbm(x * 0.12 + 91, z * 0.12 + 37, 3);
  // normalise the symmetric noise so every landscape gets its amplitude
  const stat = (fn) => {
    const r = mulberry32(99);
    let s = 0, s2 = 0;
    for (let i = 0; i < 400; i++) { const v = sym(fn, r() * n, r() * n); s += v; s2 += v * v; }
    const m = s / 400;
    return { m, sd: Math.sqrt(Math.max(1e-6, s2 / 400 - m * m)) };
  };
  const hs = stat(hillN), bs = land.bumps ? stat(bumpN) : null, ps = land.pools ? stat(poolN) : null;
  const water = land.water ?? null;

  // shape of the land before the bases are levelled
  const raw = (X, Z) => {
    const u = (X - c) / c, v = (Z - c) / c, r = Math.hypot(u, v);
    let h = ((sym(hillN, X, Z) - hs.m) / hs.sd) * land.amp * 0.45;
    if (land.centre) h += land.centre * (1 - smoothstep(0.0, 0.62, r));
    if (land.ring) h += land.ring * Math.exp(-(((r - 0.58) / 0.17) ** 2));
    if (land.steps) {
      // terraces: flat shelves joined by short embankments
      const s = h / land.steps, f = Math.floor(s), t = s - f;
      h = (f + smoothstep(0.62, 0.95, t)) * land.steps;
    }
    if (land.bumps) {
      const b = (sym(bumpN, X, Z) - bs.m) / bs.sd;
      h += Math.max(0, b) ** 1.6 * land.bumps * 0.5;
    }
    if (land.pools) {
      // hollows dip under the water line, the rest stays dry
      const p = (sym(poolN, X, Z) - ps.m) / ps.sd;
      h -= smoothstep(0.2, 1.3, p) * land.pools;
    }
    if (land.river) h -= land.river * Math.exp(-(((r - 0.47) / 0.075) ** 2));
    return h;
  };

  // base squares are levelled (and kept dry) so buildings stand flat
  const corners = map.corners || [];
  const Rb = map.baseR || Math.round(n * 0.14);
  const baseLevel = corners.length ? Math.max(raw(corners[0].x + 0.5, corners[0].y + 0.5), water != null ? water + 0.3 : -Infinity) : 0;
  const levelled = (X, Z) => {
    let h = raw(X, Z);
    let w = 0;
    for (const cc of corners) {
      const d = Math.hypot(X - cc.x - 0.5, Z - cc.y - 0.5);
      w = Math.max(w, 1 - smoothstep(Rb - 0.5, Rb + 4, d));
    }
    return h + (baseLevel - h) * w;
  };

  // shell craters: placed in one quarter, copied to the other three
  const craters = [];
  const isRoad = (x, y) => map.inside(x, y) && map.terrain[y * n + x] === T.ROAD;
  const blocked = (x, y) => !map.inside(x, y) || map.terrain[y * n + x] === T.BUILDING || map.fieldId[y * n + x] >= 0;
  const nearBase = (X, Z, R) => corners.some((cc) => Math.hypot(X - cc.x - 0.5, Z - cc.y - 0.5) < Rb + R + 1);
  for (let tries = 0; craters.length < land.craters * 4 && tries < 2000; tries++) {
    const R = land.crater * (0.5 + rand() * 0.6);
    const X = 1 + rand() * (n - 2), Z = 1 + rand() * (n - 2);
    if (nearBase(X, Z, R)) continue;
    let bad = false;
    for (let y = Math.floor(Z - R); y <= Math.floor(Z + R) && !bad; y++) for (let x = Math.floor(X - R); x <= Math.floor(X + R) && !bad; x++) {
      if (Math.hypot(x + 0.5 - X, y + 0.5 - Z) > R + 0.3) continue;
      if (blocked(x, y) || (R > 1.7 && isRoad(x, y))) bad = true;
    }
    if (bad) continue;
    const cand = [0, 1, 2, 3].map((k) => { const [x, z] = rot(X, Z, k, n); return { x, z, R, D: R * 0.3 }; });
    if (cand.some((a) => craters.some((b) => Math.hypot(a.x - b.x, a.z - b.z) < a.R + b.R + 0.5))) continue;
    if (Math.hypot(X - c, Z - c) < R + 0.5) continue;
    craters.push(...cand);
  }
  // bucket the craters for quick lookups
  const CB = 4, cbw = Math.ceil(n / CB) + 1;
  const buckets = new Map();
  for (const cr of craters) {
    for (let by = Math.floor((cr.z - cr.R * 1.6) / CB); by <= Math.floor((cr.z + cr.R * 1.6) / CB); by++)
      for (let bx = Math.floor((cr.x - cr.R * 1.6) / CB); bx <= Math.floor((cr.x + cr.R * 1.6) / CB); bx++) {
        const key = by * cbw + bx;
        if (!buckets.has(key)) buckets.set(key, []);
        buckets.get(key).push(cr);
      }
  }
  // depth change and how much of a crater the point is in (0..1, for the ground texture)
  const craterAt = (X, Z) => {
    const list = buckets.get(Math.floor(Z / CB) * cbw + Math.floor(X / CB));
    let dh = 0, k = 0;
    if (list) for (const cr of list) {
      const r = Math.hypot(X - cr.x, Z - cr.z) / cr.R;
      if (r > 1.6) continue;
      // a bowl with a raised, soft rim
      dh += r < 1 ? -cr.D * (1 - r * r) ** 1.2 : 0;
      dh += cr.D * 0.42 * Math.exp(-(((r - 1.0) / 0.28) ** 2));
      k = Math.max(k, 1 - smoothstep(0.75, 1.35, r));
    }
    return [dh, k];
  };

  // water stays shallow: units wade through it, so pool and river beds level out at a ford's depth
  const floor = water != null ? water - 0.2 : -Infinity;
  const height = (X, Z) => {
    const h = levelled(X, Z) + craterAt(X, Z)[0];
    if (h > floor + 0.25) return h;
    // smooth maximum with the floor
    const k = 0.25, t = clamp(0.5 + (h - floor) / (2 * k), 0, 1);
    return floor + (h - floor) * t + k * t * (1 - t);
  };
  return { land, water, craters, craterAt, height, baseLevel };
}
