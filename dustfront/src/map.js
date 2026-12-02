// Map data and procedural, rotationally symmetric map generation (no DOM here).
import { TILE } from './config.js';
import { mulberry32, makeNoise, clamp } from './rng.js';

export const T = { GROUND: 0, SAND: 1, WATER: 2, ROCK: 3 };
export const BLOCK_TERRAIN = 1, BLOCK_BUILDING = 2, BLOCK_RESOURCE = 4;

export class GameMap {
  constructor(n) {
    this.w = n;
    this.h = n;
    this.pxW = n * TILE;
    this.pxH = n * TILE;
    this.height = new Float32Array(n * n);
    this.terrain = new Uint8Array(n * n);
    this.block = new Uint8Array(n * n);
    this.occupant = new Array(n * n).fill(null);
    this.waterLevel = 0.2;
    this.sandLevel = 0.23;
    this.rockLevel = 0.8;
    this.version = 0;
  }
  inside(x, y) { return x >= 0 && y >= 0 && x < this.w && y < this.h; }
  free(x, y) { return x >= 0 && y >= 0 && x < this.w && y < this.h && this.block[y * this.w + x] === 0; }
  terrainOk(x, y) { return this.inside(x, y) && (this.block[y * this.w + x] & BLOCK_TERRAIN) === 0; }
  setBlock(x, y, flag, on, occupant = null) {
    const i = y * this.w + x;
    if (on) { this.block[i] |= flag; if (occupant) this.occupant[i] = occupant; }
    else { this.block[i] &= ~flag; if (this.occupant[i] === occupant) this.occupant[i] = null; }
    this.version++;
  }
  // Nearest free tile to (tx,ty), preferring tiles closer to (fx,fy) on ties. Returns {x,y} or null.
  nearestFree(tx, ty, fx = tx, fy = ty, maxR = 12) {
    tx = clamp(Math.round(tx), 0, this.w - 1);
    ty = clamp(Math.round(ty), 0, this.h - 1);
    if (this.free(tx, ty)) return { x: tx, y: ty };
    for (let r = 1; r <= maxR; r++) {
      let best = null, bd = Infinity;
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          const x = tx + dx, y = ty + dy;
          if (!this.free(x, y)) continue;
          const d = dx * dx + dy * dy + 0.01 * ((x - fx) ** 2 + (y - fy) ** 2);
          if (d < bd) { bd = d; best = { x, y }; }
        }
      }
      if (best) return best;
    }
    return null;
  }
}

// Rotate integer tile coordinates k quarter-turns around the map centre.
export function rotTile(x, y, k, n) {
  let rx = x, ry = y;
  for (let i = 0; i < (k & 3); i++) { const nx = n - 1 - ry; ry = rx; rx = nx; }
  return { x: rx, y: ry };
}

export function generateMap({ seed = 1, size = 64, players = 2 } = {}) {
  const n = size;
  const rand = mulberry32(seed);
  const { fbm } = makeNoise(rand);
  const map = new GameMap(n);
  const c = (n - 1) / 2;
  const sym = players === 2 ? 2 : 4;
  const scale = 0.085;
  const ox = rand() * 100, oy = rand() * 100;

  // 1. Symmetric height field: average noise over the rotated positions.
  let mn = Infinity, mx = -Infinity;
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      let s = 0;
      let dx = x - c, dy = y - c;
      for (let k = 0; k < sym; k++) {
        // warp a little for organic shapes
        const px = dx + c, py = dy + c;
        const wx = fbm(px * 0.05 + 40, py * 0.05) * 6;
        const wy = fbm(px * 0.05, py * 0.05 + 40) * 6;
        s += fbm((px + wx) * scale + ox, (py + wy) * scale + oy, 5);
        if (sym === 2) { dx = -dx; dy = -dy; } else { const t = dx; dx = -dy; dy = t; }
      }
      const h = s / sym;
      map.height[y * n + x] = h;
      if (h < mn) mn = h;
      if (h > mx) mx = h;
    }
  }
  for (let i = 0; i < n * n; i++) map.height[i] = (map.height[i] - mn) / (mx - mn);

  // 2. Levels from percentiles so every seed has similar amounts of water and rock.
  const sorted = Float32Array.from(map.height).sort();
  map.waterLevel = sorted[Math.floor(sorted.length * 0.08)];
  map.sandLevel = map.waterLevel + 0.035;
  map.rockLevel = sorted[Math.floor(sorted.length * 0.885)];
  const mid = (map.sandLevel + map.rockLevel) * 0.5;

  const flatten = (cx, cy, r, fall = 3, target = mid) => {
    for (let y = Math.floor(cy - r - fall); y <= cy + r + fall; y++) {
      for (let x = Math.floor(cx - r - fall); x <= cx + r + fall; x++) {
        if (!map.inside(x, y)) continue;
        const d = Math.hypot(x - cx, y - cy);
        const w = d <= r ? 1 : d >= r + fall ? 0 : 1 - (d - r) / fall;
        const i = y * n + x;
        map.height[i] += (target - map.height[i]) * w;
      }
    }
  };

  // 3. Start positions (corners), resource fields, flattening.
  const m = Math.round(4 + n * 0.06);
  const corners = [0, 1, 2, 3].map((k) => rotTile(m, m, k, n));
  const startOrder = players === 2 ? [0, 2] : players === 3 ? [0, 1, 2] : [0, 1, 2, 3];
  const starts = startOrder.map((k) => ({ x: corners[k].x, y: corners[k].y, corner: k }));

  const fields = []; // {cx, cy, nodes:[{x,y,amount}]}
  const arcNodes = (cx, cy, r, a0, a1, count) => {
    const out = [];
    for (let i = 0; i < count; i++) {
      const a = a0 + ((a1 - a0) * i) / (count - 1);
      out.push({ x: Math.round(cx + Math.cos(a) * r), y: Math.round(cy + Math.sin(a) * r) });
    }
    return out;
  };
  // canonical (top-left corner) main field: arc behind the base toward the corner
  const mainCanon = arcNodes(m, m, 5.2, Math.PI * 0.93, Math.PI * 1.57, 7);
  // canonical edge expansion (top middle)
  const expSite = { x: Math.round(n * 0.5) - 1, y: Math.round(n * 0.17) };
  const expCanon = arcNodes(expSite.x, expSite.y, 4.4, Math.PI * 1.2, Math.PI * 1.8, 6);
  for (let k = 0; k < 4; k++) {
    const cc = rotTile(m, m, k, n);
    fields.push({ cx: cc.x, cy: cc.y, main: true, nodes: mainCanon.map((p) => ({ ...rotTile(p.x, p.y, k, n), amount: 900 })) });
    const ec = rotTile(expSite.x, expSite.y, k, n);
    fields.push({ cx: ec.x, cy: ec.y, main: false, nodes: expCanon.map((p) => ({ ...rotTile(p.x, p.y, k, n), amount: 1100 })) });
  }
  // centre ring
  const centreNodes = [];
  for (let k = 0; k < 4; k++) {
    for (const p of [{ x: Math.floor(c) - 2, y: Math.floor(c) - 3 }, { x: Math.floor(c) + 1, y: Math.floor(c) - 3 }]) {
      centreNodes.push({ ...rotTile(p.x, p.y, k, n), amount: 700 });
    }
  }
  fields.push({ cx: c, cy: c, main: false, nodes: centreNodes });

  for (const cc of corners) flatten(cc.x, cc.y, 7, 3);
  for (const f of fields) if (!f.main) flatten(f.cx, f.cy, 5, 3);

  // 4. Corridors from every field to the centre so the map is always connected.
  const carve = (x0, y0, x1, y1, r) => {
    const steps = Math.ceil(Math.hypot(x1 - x0, y1 - y0) * 2);
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const px = x0 + (x1 - x0) * t, py = y0 + (y1 - y0) * t;
      for (let y = Math.floor(py - r); y <= py + r; y++) {
        for (let x = Math.floor(px - r); x <= px + r; x++) {
          if (!map.inside(x, y) || Math.hypot(x - px, y - py) > r) continue;
          const i = y * n + x;
          if (map.height[i] < map.sandLevel + 0.01) map.height[i] = map.sandLevel + 0.012;
          if (map.height[i] > map.rockLevel - 0.01) map.height[i] = map.rockLevel - 0.012;
        }
      }
    }
  };
  for (const f of fields) carve(f.cx, f.cy, c, c, 1.6);
  for (let k = 0; k < 4; k++) {
    const a = corners[k], b = corners[(k + 1) % 4];
    carve(a.x, a.y, (a.x + b.x) / 2, (a.y + b.y) / 2, 1.2);
  }

  // 5. Classify tiles.
  for (let i = 0; i < n * n; i++) {
    const h = map.height[i];
    map.terrain[i] = h < map.waterLevel ? T.WATER : h < map.sandLevel ? T.SAND : h > map.rockLevel ? T.ROCK : T.GROUND;
    map.block[i] = map.terrain[i] === T.WATER || map.terrain[i] === T.ROCK ? BLOCK_TERRAIN : 0;
  }

  // 6. Fill unreachable pockets with rock so nothing spawns where units cannot go.
  const seen = new Uint8Array(n * n);
  const q = [starts[0].y * n + starts[0].x];
  seen[q[0]] = 1;
  while (q.length) {
    const i = q.pop();
    const x = i % n, y = (i / n) | 0;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, ny = y + dy;
      if (!map.inside(nx, ny)) continue;
      const j = ny * n + nx;
      if (seen[j] || map.block[j]) continue;
      seen[j] = 1;
      q.push(j);
    }
  }
  for (let i = 0; i < n * n; i++) {
    if (!seen[i] && !map.block[i]) {
      map.terrain[i] = T.ROCK;
      map.block[i] = BLOCK_TERRAIN;
      map.height[i] = Math.max(map.height[i], map.rockLevel + 0.02);
    }
  }

  // 7. Resource nodes that ended on blocked terrain are dropped (rare).
  for (const f of fields) {
    const uniq = new Set();
    f.nodes = f.nodes.filter((p) => {
      const key = p.y * n + p.x;
      if (uniq.has(key) || !map.free(p.x, p.y) || !seen[key]) return false;
      uniq.add(key);
      return true;
    });
  }

  map.seed = seed;
  return { map, starts, fields };
}
