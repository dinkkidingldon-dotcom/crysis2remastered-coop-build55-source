// Map data and procedural city generation (no DOM here).
// Maps are ruined cities: a street grid, blocks of gutted buildings, empty lots, cleared squares
// for the bases and parks. The parks are the green zones where virit grows. Every map is
// symmetric under quarter turns, so all start corners are equal.
import { TILE } from './config.js';
import { mulberry32, makeNoise, clamp } from './rng.js';

export const T = { GROUND: 0, SAND: 1, WATER: 2, ROCK: 3, ROAD: 4, PAVE: 5, BUILDING: 6, LOT: 7 };
export const BLOCK_TERRAIN = 1, BLOCK_BUILDING = 2, BLOCK_RESOURCE = 4;
export const BLOCK = 8; // street grid period in tiles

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
    this.fieldId = new Int16Array(n * n).fill(-1);
    this.structures = [];
    this.city = false;
    this.waterLevel = -1;
    this.sandLevel = -1;
    this.rockLevel = 2;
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
const rotRect = (r, k, n) => {
  const a = rotTile(r.x0, r.y0, k, n), b = rotTile(r.x1, r.y1, k, n);
  return { x0: Math.min(a.x, b.x), y0: Math.min(a.y, b.y), x1: Math.max(a.x, b.x), y1: Math.max(a.y, b.y) };
};

// Streets run along both axes every BLOCK tiles: two lanes, four on the avenues. The pattern
// mirrors onto itself (x -> n-1-x), so it survives the map rotations. Works outside the map too.
export function streetPlan(n) {
  const L = n / BLOCK;
  // avenues: the central cross on big maps, the second line in from the edge on small ones
  const wide = (k) => k >= 0 && k < L && (L >= 8 ? k === L / 2 - 1 || k === L / 2 : k === 1 || k === L - 2);
  const at = (x) => {
    const k = Math.floor(x / BLOCK), r = ((x % BLOCK) + BLOCK) % BLOCK;
    return wide(k) ? r >= 2 && r <= 5 : r === 3 || r === 4;
  };
  // centre lines of the streets (in tiles, world units) between a and b, with their lane count
  const lines = (a, b) => {
    const out = [];
    for (let k = Math.floor(a / BLOCK) - 1; k <= Math.ceil(b / BLOCK); k++) out.push({ at: k * BLOCK + 4, wide: wide(k) });
    return out;
  };
  return { L, wide, at, lines };
}

// maximal runs of non-street tiles in [a, b]
function blockRuns(at, a, b) {
  const runs = [];
  for (let x = a; x <= b;) {
    if (at(x)) { x++; continue; }
    let e = x;
    while (e + 1 <= b && !at(e + 1)) e++;
    runs.push([x, e]);
    x = e + 1;
  }
  return runs;
}

// Split a block's buildable core into one to four buildings that touch each other (no alleys:
// gaps narrower than a tank would only trap units).
function splitLots(r, rnd) {
  const w = r.x1 - r.x0 + 1, h = r.y1 - r.y0 + 1;
  const cut = (len) => {
    if (len <= 3) return [len];
    const opts = len === 4 ? [[4], [2, 2]] : len === 5 ? [[5], [2, 3], [3, 2]] : len === 6 ? [[3, 3], [2, 4], [4, 2], [6]] : [[len]];
    return opts[Math.floor(rnd() * opts.length)];
  };
  const xs = cut(w), ys = h >= 4 && rnd() < 0.45 ? cut(h) : [h];
  const out = [];
  let y = r.y0;
  for (const dy of ys) {
    let x = r.x0;
    for (const dx of xs) { out.push({ x0: x, y0: y, x1: x + dx - 1, y1: y + dy - 1 }); x += dx; }
    y += dy;
  }
  return out;
}

// Shrink a lot until it stays clear of base squares and parks (and one tile away from them);
// null when less than 2x2 is left.
function trimLot(lot, hits) {
  const grow = (r) => ({ x0: r.x0 - 1, y0: r.y0 - 1, x1: r.x1 + 1, y1: r.y1 + 1 });
  let best = null, area = 0;
  for (let a = 0; a <= 3; a++) for (let b = 0; b <= 3; b++) for (let c = 0; c <= 3; c++) for (let e = 0; e <= 3; e++) {
    const r = { x0: lot.x0 + a, y0: lot.y0 + b, x1: lot.x1 - c, y1: lot.y1 - e };
    const w = r.x1 - r.x0 + 1, h = r.y1 - r.y0 + 1;
    if (w < 2 || h < 2 || w * h <= area) continue;
    if ((a || b || c || e) ? hits(grow(r)) : hits(r)) continue;
    best = r; area = w * h;
  }
  return best;
}

// A ruined building on a lot. floors: storeys; style: facade material; ruin: 0 damaged, 1 broken
// top, 2 gutted, 3 rubble heap. The renderer turns these into geometry.
function makeStructure(lot, rnd, tall) {
  const roll = rnd();
  const ruin = roll < 0.05 ? 3 : roll < 0.32 ? 2 : roll < 0.68 ? 1 : 0;
  const floors = ruin === 3 ? 1 : 3 + Math.floor(rnd() * (2 + tall * 3));
  return { ...lot, floors, style: Math.floor(rnd() * 3), ruin, seed: Math.floor(rnd() * 1e6) };
}

export function generateMap({ seed = 1, size = 64, players = 2, land = 'hills' } = {}) {
  const n = Math.round(size / BLOCK) * BLOCK;
  const rand = mulberry32(seed);
  const { fbm } = makeNoise(rand);
  const map = new GameMap(n);
  map.city = true;
  map.seed = seed;
  map.land = land;
  const c = (n - 1) / 2;
  const plan = streetPlan(n);
  const idx = (x, y) => y * n + x;

  // 1. Nearly flat ground: a city sits on levelled land.
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) map.height[idx(x, y)] = 0.5 + (fbm(x * 0.05, y * 0.05, 3) - 0.5) * 0.06;

  // 2. Streets everywhere, lots in between (blocks fill them later).
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) map.terrain[idx(x, y)] = plan.at(x) || plan.at(y) ? T.ROAD : T.LOT;

  // 3. Start corners with cleared squares for the bases.
  const m = Math.round(4 + n * 0.06);
  const corners = [0, 1, 2, 3].map((k) => rotTile(m, m, k, n));
  const startOrder = players === 2 ? [0, 2] : players === 3 ? [0, 1, 2] : [0, 1, 2, 3];
  const starts = startOrder.map((k) => ({ x: corners[k].x, y: corners[k].y, corner: k }));
  const zone = new Uint8Array(n * n); // 1 base square, 2 park
  const disk = (cx, cy, r, fn) => {
    for (let y = Math.floor(cy - r); y <= Math.ceil(cy + r); y++) for (let x = Math.floor(cx - r); x <= Math.ceil(cx + r); x++) {
      if (map.inside(x, y) && Math.hypot(x - cx, y - cy) <= r) fn(x, y);
    }
  };
  const Rb = Math.round(n * 0.14);
  map.corners = corners;
  map.baseR = Rb;
  for (const cc of corners) disk(cc.x, cc.y, Rb, (x, y) => { zone[idx(x, y)] = 1; });

  // 4. Parks: the green zones. A home park beside each base, one on the middle of each edge,
  //    one on each diagonal and a large rich one in the centre.
  const fields = [];
  const addField = (kind, rich, canon, turns = 4) => {
    for (let k = 0; k < turns; k++) {
      const f = { id: fields.length, kind, rich, main: kind === 'home', tiles: [], cx: 0, cy: 0 };
      for (const [x, y] of canon) {
        const p = rotTile(x, y, k, n);
        if (!map.inside(p.x, p.y)) continue;
        const i = idx(p.x, p.y);
        if (map.fieldId[i] >= 0) continue;
        map.fieldId[i] = f.id;
        zone[i] = 2;
        f.tiles.push(i);
      }
      if (f.tiles.length) fields.push(f);
    }
  };
  const rect = (x0, y0, x1, y1) => { const out = []; for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) out.push([x, y]); return out; };
  const round = (x0, y0, x1, y1) => rect(x0, y0, x1, y1).filter(([x, y]) => !((x === x0 || x === x1) && (y === y0 || y === y1)));
  addField('home', 1, round(1, Math.round(n * 0.2), Math.round(n * 0.11), Math.round(n * 0.31)));
  addField('edge', 1.2, round(n / 2 - 4, 1, n / 2 + 3, Math.round(n * 0.1)));
  const dg = Math.round(n * 0.31);
  addField('mid', 1, round(dg - 2, dg - 2, dg + 2, dg + 2));
  const central = [];
  disk(c, c, Math.max(3.6, n * 0.085), (x, y) => central.push([x, y]));
  addField('centre', 1.5, central, 1);
  for (const f of fields) {
    let sx = 0, sy = 0;
    for (const i of f.tiles) { sx += i % n; sy += Math.floor(i / n); }
    f.cx = sx / f.tiles.length; f.cy = sy / f.tiles.length;
  }

  // 5. City blocks. Each block is generated once for its set of rotated twins, then copied.
  const runs = blockRuns(plan.at, 0, n - 1);
  const structures = [];
  const set = (x, y, t) => { if (map.inside(x, y) && !zone[idx(x, y)]) map.terrain[idx(x, y)] = t; };
  for (const [y0, y1] of runs) for (const [x0, x1] of runs) {
    const R = { x0, y0, x1, y1 };
    const key = (r) => r.y0 * n + r.x0;
    const twins = [0, 1, 2, 3].map((k) => rotRect(R, k, n));
    if (twins.some((r) => key(r) < key(R))) continue; // generated from its canonical twin
    const selfTwin = twins.slice(1).some((r) => key(r) === key(R));
    let open = 0;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (!zone[idx(x, y)]) open++;
    const inZone = (r) => { for (let y = r.y0; y <= r.y1; y++) for (let x = r.x0; x <= r.x1; x++) if (map.inside(x, y) && zone[idx(x, y)]) return true; return false; };
    const rnd = mulberry32((seed * 7919) ^ Math.imul(key(R) + 1, 2654435761));
    const d = Math.hypot((x0 + x1) / 2 - c, (y0 + y1) / 2 - c) / (n / 2);
    const tiles = []; const structs = [];
    if (selfTwin || open < 6) {
      // inside a base square or a park: open ground
    } else if (rnd() < 0.82 + 0.15 * (1 - d)) {
      // sidewalks on the sides that face a street, buildings on the rest
      const core = { ...R };
      if (x0 > 0 && R.x1 - R.x0 >= 3) core.x0++;
      if (x1 < n - 1 && R.x1 - R.x0 >= 3) core.x1--;
      if (y0 > 0 && R.y1 - R.y0 >= 3) core.y0++;
      if (y1 < n - 1 && R.y1 - R.y0 >= 3) core.y1--;
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) tiles.push([x, y, T.PAVE]);
      for (const whole of splitLots(core, rnd)) {
        // lots reaching into a base square or a park give way to it; now and then one is just empty
        const lot = trimLot(whole, inZone);
        const empty = !lot || rnd() < 0.05;
        for (let y = whole.y0; y <= whole.y1; y++) for (let x = whole.x0; x <= whole.x1; x++) {
          if (!empty && x >= lot.x0 && x <= lot.x1 && y >= lot.y0 && y <= lot.y1) continue;
          tiles.push([x, y, T.LOT]);
        }
        if (empty) continue;
        const s = makeStructure(lot, rnd, 1 - d);
        structs.push(s);
        for (let y = lot.y0; y <= lot.y1; y++) for (let x = lot.x0; x <= lot.x1; x++) tiles.push([x, y, T.BUILDING]);
      }
    } else if (rnd() < 0.45) {
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) tiles.push([x, y, T.PAVE]); // car park
    }
    for (let k = 0; k < 4; k++) {
      for (const [x, y, t] of tiles) { const p = rotTile(x, y, k, n); set(p.x, p.y, t); }
      for (const s of structs) structures.push({ ...s, ...rotRect(s, k, n) });
    }
  }

  // 6. Base squares and parks are open ground; blocked tiles are the building footprints.
  for (let i = 0; i < n * n; i++) {
    if (zone[i]) map.terrain[i] = T.GROUND;
    map.block[i] = map.terrain[i] === T.BUILDING ? BLOCK_TERRAIN : 0;
  }

  // 7. Anything units cannot reach becomes rubble.
  const seen = new Uint8Array(n * n);
  const q = [idx(starts[0].x, starts[0].y)];
  seen[q[0]] = 1;
  while (q.length) {
    const i = q.pop();
    const x = i % n, y = (i / n) | 0;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, ny = y + dy;
      if (!map.inside(nx, ny)) continue;
      const j = idx(nx, ny);
      if (seen[j] || map.block[j]) continue;
      seen[j] = 1;
      q.push(j);
    }
  }
  for (let i = 0; i < n * n; i++) {
    if (seen[i] || map.block[i]) continue;
    map.terrain[i] = T.BUILDING;
    map.block[i] = BLOCK_TERRAIN;
    const fid = map.fieldId[i];
    if (fid >= 0) { map.fieldId[i] = -1; fields[fid].tiles = fields[fid].tiles.filter((t) => t !== i); }
    structures.push({ x0: i % n, y0: (i / n) | 0, x1: i % n, y1: (i / n) | 0, floors: 1, style: 0, ruin: 3, seed: i });
  }
  map.structures = structures;
  return { map, starts, fields };
}

// Buildings outside the playable map, so the city runs on past its edge. Same street grid,
// taller and denser; purely scenery.
export function borderStructures(map, border) {
  const n = map.w, plan = streetPlan(n);
  const runs = blockRuns(plan.at, -border, n - 1 + border);
  const rnd = mulberry32((map.seed || 1) ^ 0x5eed);
  const out = [];
  for (const [y0, y1] of runs) for (const [x0, x1] of runs) {
    // the part of the block that lies outside the map
    const parts = [];
    if (x1 < 0 || y1 < 0 || x0 >= n || y0 >= n) parts.push({ x0, y0, x1, y1 });
    else {
      if (x0 < 0) parts.push({ x0, y0, x1: -1, y1 });
      if (x1 >= n) parts.push({ x0: n, y0, x1, y1 });
      const ix0 = Math.max(0, x0), ix1 = Math.min(n - 1, x1);
      if (y0 < 0) parts.push({ x0: ix0, y0, x1: ix1, y1: -1 });
      if (y1 >= n) parts.push({ x0: ix0, y0: n, x1: ix1, y1 });
    }
    for (const p of parts) {
      const core = { x0: p.x0 + (p.x1 - p.x0 >= 3 ? 1 : 0), y0: p.y0 + (p.y1 - p.y0 >= 3 ? 1 : 0), x1: p.x1 - (p.x1 - p.x0 >= 3 ? 1 : 0), y1: p.y1 - (p.y1 - p.y0 >= 3 ? 1 : 0) };
      for (const lot of splitLots(core, rnd)) out.push(makeStructure(lot, rnd, 1.4));
    }
  }
  return out;
}
