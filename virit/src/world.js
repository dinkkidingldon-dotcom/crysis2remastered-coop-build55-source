// Game simulation. No DOM access here, so it also runs headless in Node for AI-vs-AI tests.
import { TILE, UNITS, BUILDINGS, WEAPONS, FACTIONS, ECON, MAX_SUPPLY, SLOT_COLORS, FACTION_COLORS, DIFFICULTY, squadOf, batchCost, batchSupply } from './config.js';
import { generateMap, BLOCK_BUILDING } from './map.js';
import { PathFinder } from './path.js';
import { mulberry32 } from './rng.js';

const TAU = Math.PI * 2;
const dist = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);
export function angleDiff(a, b) {
  let d = (b - a) % TAU;
  if (d > Math.PI) d -= TAU;
  if (d < -Math.PI) d += TAU;
  return d;
}
function turnToward(a, b, max) {
  const d = angleDiff(a, b);
  return Math.abs(d) <= max ? b : a + Math.sign(d) * max;
}

export class Unit {
  constructor(world, kind, owner, x, y) {
    this.id = world.nextId++;
    this.type = 'unit';
    this.kind = kind;
    this.def = UNITS[kind];
    this.owner = owner;
    this.x = x; this.y = y; this.vx = 0; this.vy = 0;
    this.angle = Math.PI / 2;
    this.turret = this.angle;
    this.maxHp = this.def.hp;
    this.hp = this.maxHp;
    this.radius = this.def.radius * TILE;
    this.speed = this.def.speed * TILE;
    this.weapon = WEAPONS[this.def.weapon] || null;
    this.order = null;
    this.resume = null;
    this.path = null; this.pi = 0; this.dest = null; this.near = 0;
    this.pathPending = false; this.arrived = false; this.retryT = 0; this.repathT = 0;
    this.target = null; this.chased = false;
    this.cd = world.rand() * 0.4;
    this.scanT = world.rand() * 0.3;
    this.carry = 0; this.carryCorpse = 0; this.idleT = 0;
    this.progT = 0; this.lastX = x; this.lastY = y; this.stuckN = 0;
    this.slowT = 0; this.panicT = 0; this.leapCd = 0; this.leapT = 0; this.cloudCd = 8;
    this.home = { x, y };
    this.anim = world.rand() * 10;
    this.working = 0;
    this.firing = 0;
    this.lastHit = -99;
    this.dead = false;
  }
}

export class Building {
  constructor(world, kind, owner, tx, ty, built) {
    this.id = world.nextId++;
    this.type = 'building';
    this.kind = kind;
    this.def = BUILDINGS[kind];
    this.owner = owner;
    this.tx = tx; this.ty = ty;
    this.size = this.def.size;
    this.x = (tx + this.size / 2) * TILE;
    this.y = (ty + this.size / 2) * TILE;
    this.radius = this.size * TILE * 0.42;
    this.maxHp = this.def.hp;
    this.hp = built ? this.maxHp : this.maxHp * 0.1;
    this.built = !!built;
    this.progress = built ? 1 : 0;
    this.queue = [];
    this.rally = null;
    this.weapon = WEAPONS[this.def.weapon] || null;
    this.turret = Math.PI / 2;
    this.cd = 0; this.scanT = 0; this.target = null;
    this.webR = 0;
    this.drainT = 1;
    this.seen = false;
    this.blocked = false;
    this.lastHit = -99;
    this.anim = world.rand() * 10;
    this.dead = false;
  }
}

export class Corpse {
  constructor(world, u) {
    this.id = world.nextId++;
    this.type = 'corpse';
    this.x = u.x; this.y = u.y;
    this.kind = u.kind;
    this.owner = u.owner;
    this.human = !!u.def.human;
    this.angle = u.angle + (world.rand() - 0.5);
    this.life = ECON.corpseLife;
    this.rise = 0;
    this.radius = u.radius;
    this.dead = false;
  }
}

export class World {
  constructor(opts) {
    this.seed = (opts.seed >>> 0) || 1;
    this.rand = mulberry32(this.seed ^ 0x9e3779b9);
    const { map, starts, fields } = generateMap({ seed: this.seed, size: opts.size || 64, players: opts.players.length, land: opts.land });
    this.map = map;
    this.pf = new PathFinder(map);
    this.fields = fields;
    this.time = 0;
    this.tickN = 0;
    this.squadN = 0;
    this.nextId = 1;
    this.units = [];
    this.buildings = [];
    this.corpses = [];
    this.projectiles = [];
    this.clouds = [];
    this.events = [];
    this.pathQueue = [];
    this.ais = [];
    this.result = null;
    this.cellSize = 64;
    this.cw = Math.ceil(map.pxW / this.cellSize);
    this.ch = Math.ceil(map.pxH / this.cellSize);
    this.cells = Array.from({ length: this.cw * this.ch }, () => []);
    const n = map.w * map.h;
    // green zones: virit left in each tile, its cap, and a version the renderer watches
    this.fieldAmt = new Float32Array(n);
    this.fieldMax = new Float32Array(n);
    for (const f of fields) {
      f.total = 0; f.max = 0;
      for (const i of f.tiles) { this.fieldMax[i] = this.fieldAmt[i] = ECON.fieldMax * f.rich * (opts.rich || 1); f.total += this.fieldMax[i]; }
      f.max = f.total;
    }
    this.fieldVersion = 0;
    this.fieldT = 1;
    this.fieldDirty = false;
    this.web = new Float32Array(n);
    this.webOwner = new Int8Array(n).fill(-1);
    this.purified = new Uint8Array(n);
    this.webCover = new Int8Array(n);
    this.webVersion = 0;
    this.webT = 0;
    this.viewer = opts.viewer ?? 0;
    this.visible = new Uint8Array(n);
    this.explored = new Uint8Array(n);
    this.fogVersion = 0;
    this.circles = [];
    for (let r = 0; r <= 14; r++) {
      const list = [];
      for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) if (dx * dx + dy * dy <= r * r + r) list.push(dx, dy);
      this.circles.push(list);
    }

    const colorUse = { humans: 0, infected: 0 };
    this.players = opts.players.map((p, i) => {
      const colorIdx = p.color ?? FACTION_COLORS[p.faction][colorUse[p.faction]++ % 4];
      return {
        id: i,
        faction: p.faction,
        colorIdx,
        color: SLOT_COLORS[colorIdx],
        res: FACTIONS[p.faction].startRes ?? ECON.startRes,
        supplyUsed: 0,
        supplyCap: 0,
        alive: true,
        ai: p.ai || null,
        income: p.ai ? DIFFICULTY[p.ai].income : 1,
        start: starts[i],
        stats: { built: 0, lost: 0, kills: 0, mined: 0, raised: 0, buildingsLost: 0 },
        alertT: -99,
        noteT: -99,
      };
    });

    const hqs = this.players.map((p) => {
      const F = FACTIONS[p.faction];
      const b = this.addBuilding(F.hq, p.id, p.start.x - 1, p.start.y - 1, true, true);
      if (b.def.web) b.webR = b.def.web;
      return b;
    });
    this.updateWeb(true);
    this.players.forEach((p, i) => this.setupStart(p, hqs[i]));
    this.recountSupply();
    this.updateFog();
  }

  emit(type, data) {
    if (this.events.length < 600) this.events.push({ type, ...data });
  }

  // ---------- creation ----------
  addUnit(kind, owner, x, y) {
    const u = new Unit(this, kind, owner, x, y);
    this.units.push(u);
    return u;
  }

  addBuilding(kind, owner, tx, ty, built, silent = false) {
    const b = new Building(this, kind, owner, tx, ty, built);
    for (let y = ty; y < ty + b.size; y++) for (let x = tx; x < tx + b.size; x++) this.map.setBlock(x, y, BLOCK_BUILDING, true, b);
    this.buildings.push(b);
    if (built) this.onBuilt(b, silent);
    return b;
  }

  addCorpse(u) {
    if (this.corpses.length > 160) this.corpses.shift();
    this.corpses.push(new Corpse(this, u));
  }

  setupStart(p, hq) {
    const F = FACTIONS[p.faction];
    const map = this.map;
    const cx = map.w / 2, cy = map.h / 2;
    const dx = Math.sign(cx - p.start.x), dy = Math.sign(cy - p.start.y);
    for (let k = 0; k < F.startWorkers; k++) {
      const f = map.nearestFree(p.start.x + dx * 3 + (k % 2) * dx, p.start.y + dy * 3 + (k >> 1) * dy, p.start.x, p.start.y, 6);
      if (!f) continue;
      this.addUnit(F.worker, p.id, (f.x + 0.5) * TILE + (k - 1.5) * 4, (f.y + 0.5) * TILE);
    }
    if (F.startExtra === 'root') {
      const spot = this.findRootSpot(p.id, hq.x, hq.y, 12);
      if (spot) this.addBuilding('root', p.id, spot.tx, spot.ty, true, true);
    }
  }

  onBuilt(b, silent) {
    b.built = true;
    b.progress = 1;
    if (!silent) {
      this.emit('built', { owner: b.owner, kind: b.kind, x: b.x, y: b.y });
    }
    // an extraction plant rolls out its first harvester
    if (b.def.freeUnit) this.spawnFrom(b, b.def.freeUnit);
  }

  // ---------- green zones ----------
  fieldAt(x, y) {
    const i = this.tileIdx(x, y);
    return this.map.fieldId[i];
  }
  // what a tap on a green zone selects or targets
  fieldTarget(fid, i) {
    const f = this.fields[fid], w = this.map.w;
    return { type: 'field', id: fid, tile: i, x: (i % w + 0.5) * TILE, y: (Math.floor(i / w) + 0.5) * TILE, amount: f.total, max: f.max, owner: -1, radius: TILE * 0.5, dead: false };
  }
  // virit within r of (x, y): the sum, and the tiles that hold it
  fieldNear(x, y, r) {
    const w = this.map.w, out = { total: 0, tiles: [] };
    const x0 = Math.max(0, Math.floor((x - r) / TILE)), x1 = Math.min(w - 1, Math.floor((x + r) / TILE));
    const y0 = Math.max(0, Math.floor((y - r) / TILE)), y1 = Math.min(this.map.h - 1, Math.floor((y + r) / TILE));
    for (let ty = y0; ty <= y1; ty++) for (let tx = x0; tx <= x1; tx++) {
      const i = ty * w + tx;
      if (this.fieldAmt[i] <= 0 || dist((tx + 0.5) * TILE, (ty + 0.5) * TILE, x, y) > r) continue;
      out.total += this.fieldAmt[i];
      out.tiles.push(i);
    }
    return out;
  }
  takeField(i, amount) {
    const take = Math.min(amount, this.fieldAmt[i]);
    if (take <= 0) return 0;
    this.fieldAmt[i] -= take;
    const f = this.fields[this.map.fieldId[i]];
    if (f) f.total -= take;
    this.fieldDirty = true;
    return take;
  }
  // roots drink evenly from the ground around them
  drainField(x, y, r, amount) {
    const near = this.fieldNear(x, y, r);
    if (near.total <= 0) return 0;
    const k = Math.min(1, amount / near.total);
    let got = 0;
    for (const i of near.tiles) got += this.takeField(i, this.fieldAmt[i] * k);
    return got;
  }
  regrowFields() {
    for (const f of this.fields) {
      for (const i of f.tiles) {
        const a = this.fieldAmt[i], mx = this.fieldMax[i];
        if (a >= mx) continue;
        const g = Math.min(mx - a, ECON.fieldRegrow);
        this.fieldAmt[i] = a + g;
        f.total += g;
      }
    }
    this.fieldVersion++;
  }

  findRootSpot(pid, x, y, maxTiles) {
    const cx = Math.floor(x / TILE), cy = Math.floor(y / TILE);
    let best = null, bestScore = -Infinity;
    const r = BUILDINGS.root.drainR * TILE;
    const roots = this.buildings.filter((b) => !b.dead && b.def.drain);
    for (let ty = cy - maxTiles; ty <= cy + maxTiles; ty++) {
      for (let tx = cx - maxTiles; tx <= cx + maxTiles; tx++) {
        if (!this.canPlace(pid, 'root', tx, ty)) continue;
        const px = (tx + 1) * TILE, py = (ty + 1) * TILE;
        const amount = this.fieldNear(px, py, r).total;
        if (amount < 300) continue;
        // keep roots apart so they do not drink from the same ground
        let crowd = 0;
        for (const b of roots) if (dist(b.x, b.y, px, py) < r * 1.6) crowd++;
        const score = Math.min(amount, 2500) / 25 - crowd * 120 - dist(px, py, x, y) / TILE;
        if (score > bestScore) { bestScore = score; best = { tx, ty, amount }; }
      }
    }
    return best;
  }
  nearestRefinery(owner, x, y) {
    let best = null, bd = Infinity;
    for (const b of this.buildings) {
      if (b.dead || !b.built || b.owner !== owner || !b.def.refinery) continue;
      const d = dist(x, y, b.x, b.y);
      if (d < bd) { bd = d; best = b; }
    }
    return best;
  }

  // ---------- queries ----------
  isEnemy(a, b) { return a >= 0 && b >= 0 && a !== b; }
  validTarget(owner, t) {
    return t && !t.dead && (t.type === 'unit' || t.type === 'building') && this.isEnemy(owner, t.owner);
  }
  // aircraft are reached only by anti-air weapons
  canHit(src, t) {
    return !(t && t.type === 'unit' && t.def.air) || !!(src.weapon && src.weapon.aa);
  }
  rectDist(b, x, y) {
    const x0 = b.tx * TILE, y0 = b.ty * TILE, x1 = x0 + b.size * TILE, y1 = y0 + b.size * TILE;
    const dx = x < x0 ? x0 - x : x > x1 ? x - x1 : 0;
    const dy = y < y0 ? y0 - y : y > y1 ? y - y1 : 0;
    return Math.hypot(dx, dy);
  }
  edgeDist(src, t) {
    const sr = src.type === 'unit' ? src.radius : 0;
    if (t.type === 'building') return Math.max(0, this.rectDist(t, src.x, src.y) - sr);
    return Math.max(0, dist(src.x, src.y, t.x, t.y) - sr - t.radius);
  }
  forUnitsNear(x, y, r, fn) {
    const cs = this.cellSize;
    const x0 = Math.max(0, Math.floor((x - r) / cs)), x1 = Math.min(this.cw - 1, Math.floor((x + r) / cs));
    const y0 = Math.max(0, Math.floor((y - r) / cs)), y1 = Math.min(this.ch - 1, Math.floor((y + r) / cs));
    for (let cy = y0; cy <= y1; cy++) for (let cx = x0; cx <= x1; cx++) {
      const cell = this.cells[cy * this.cw + cx];
      for (let i = 0; i < cell.length; i++) fn(cell[i]);
    }
  }
  tileIdx(x, y) {
    const tx = Math.max(0, Math.min(this.map.w - 1, Math.floor(x / TILE)));
    const ty = Math.max(0, Math.min(this.map.h - 1, Math.floor(y / TILE)));
    return ty * this.map.w + tx;
  }
  isVisible(e) {
    if (this.viewer < 0 || e.owner === this.viewer) return true;
    if (e.type === 'building') {
      for (let y = e.ty; y < e.ty + e.size; y++) for (let x = e.tx; x < e.tx + e.size; x++) if (this.visible[y * this.map.w + x]) return true;
      return false;
    }
    return this.visible[this.tileIdx(e.x, e.y)] === 1;
  }

  findTarget(src, range) {
    const owner = src.owner;
    const minR = src.weapon && src.weapon.minRange ? src.weapon.minRange * TILE : 0;
    const aa = !!(src.weapon && src.weapon.aa);
    let best = null, bestScore = Infinity;
    this.forUnitsNear(src.x, src.y, range + 24, (v) => {
      if (v.dead || !this.isEnemy(owner, v.owner) || (v.def.air && !aa)) return;
      const d = this.edgeDist(src, v);
      if (d > range || d < minR) return;
      const score = d - (v.weapon && v.def.role !== 'worker' ? 96 : 0);
      if (score < bestScore) { bestScore = score; best = v; }
    });
    if (best) return best;
    for (const b of this.buildings) {
      if (b.dead || !this.isEnemy(owner, b.owner)) continue;
      const d = this.edgeDist(src, b);
      if (d > range || d < minR) continue;
      const score = d - (b.weapon ? 64 : 0);
      if (score < bestScore) { bestScore = score; best = b; }
    }
    return best;
  }

  nearestCorpse(x, y, maxD) {
    let best = null, bd = maxD;
    for (const c of this.corpses) {
      if (c.dead) continue;
      const d = dist(x, y, c.x, c.y);
      if (d < bd) { bd = d; best = c; }
    }
    return best;
  }
  nearestDropoff(u) {
    let best = null, bd = Infinity;
    for (const b of this.buildings) {
      if (b.dead || !b.built || b.owner !== u.owner || !b.def.dropoff) continue;
      const d = dist(u.x, u.y, b.x, b.y);
      if (d < bd) { bd = d; best = b; }
    }
    return best;
  }
  pick(x, y, slop = 0) {
    let best = null, bd = Infinity;
    for (const u of this.units) {
      if (u.dead || !this.isVisible(u)) continue;
      const d = dist(x, y, u.x, u.y) - u.radius - slop;
      if (d < 0 && d < bd) { bd = d; best = u; }
    }
    if (best) return best;
    for (const b of this.buildings) {
      if (b.dead) continue;
      if (b.owner !== this.viewer && this.viewer >= 0 && !b.seen) continue;
      if (this.rectDist(b, x, y) <= slop * 0.5) return b;
    }
    for (const c of this.corpses) {
      if (c.dead || !this.isVisible(c)) continue;
      if (dist(x, y, c.x, c.y) <= 10 + slop) return c;
    }
    return this.pickField(x, y);
  }
  pickField(x, y) {
    const tx = Math.floor(x / TILE), ty = Math.floor(y / TILE);
    if (!this.map.inside(tx, ty)) return null;
    const i = ty * this.map.w + tx, fid = this.map.fieldId[i];
    if (fid < 0 || (this.viewer >= 0 && !this.explored[i])) return null;
    return this.fieldTarget(fid, i);
  }

  // ---------- placement ----------
  reqMet(pid, kind) {
    const req = (BUILDINGS[kind] || UNITS[kind]).req;
    if (!req) return true;
    return this.buildings.some((b) => !b.dead && b.built && b.owner === pid && b.kind === req);
  }
  canPlace(pid, kind, tx, ty) {
    const d = BUILDINGS[kind];
    const p = this.players[pid];
    if (!d || d.faction !== p.faction) return false;
    return this.placeProblem(pid, kind, tx, ty) === null;
  }
  // why a building cannot go here: null if it can
  placeProblem(pid, kind, tx, ty) {
    const d = BUILDINGS[kind];
    const map = this.map;
    for (let y = ty; y < ty + d.size; y++) {
      for (let x = tx; x < tx + d.size; x++) {
        if (!map.free(x, y)) return 'cantBuild';
        const i = y * map.w + x;
        // green zones are kept for extraction: only plants and roots stand on them,
        // and only where the player has seen the ground
        const onField = map.fieldId[i] >= 0;
        if (d.field === true && (!onField || (pid === this.viewer && !this.explored[i]))) return 'needField';
        if (!d.field && onField) return 'notOnField';
        if (this.players[pid].faction === 'infected' && !d.anywhere && (this.webOwner[i] !== pid || this.web[i] < 0.5)) return 'needWeb';
      }
    }
    // roots keep apart, so a green zone holds only a few of them
    if (d.spacing) {
      const cx = (tx + d.size / 2) * TILE, cy = (ty + d.size / 2) * TILE, r = d.spacing * TILE;
      for (const b of this.buildings) if (!b.dead && b.kind === kind && dist(b.x, b.y, cx, cy) < r) return 'tooClose';
    }
    return null;
  }

  place(pid, kind, tx, ty, workers = []) {
    const d = BUILDINGS[kind];
    const p = this.players[pid];
    if (!this.reqMet(pid, kind)) return 'needs';
    if (BUILDINGS[kind]?.faction !== p.faction) return 'cantBuild';
    const why = this.placeProblem(pid, kind, tx, ty);
    if (why) return why;
    if (p.res < d.cost) return 'noMoney';
    p.res -= d.cost;
    const b = this.addBuilding(kind, pid, tx, ty, false);
    this.cmdBuild(workers, b);
    return b;
  }

  cancelBuilding(b) {
    if (b.dead || b.built) return;
    this.players[b.owner].res += Math.floor(b.def.cost * 0.75);
    this.removeBuilding(b);
    this.emit('cancel', { x: b.x, y: b.y, owner: b.owner });
  }

  removeBuilding(b) {
    b.dead = true;
    for (let y = b.ty; y < b.ty + b.size; y++) for (let x = b.tx; x < b.tx + b.size; x++) this.map.setBlock(x, y, BLOCK_BUILDING, false, b);
  }

  // ---------- production ----------
  countKind(pid, kind) {
    let c = 0;
    for (const u of this.units) if (!u.dead && u.owner === pid && u.kind === kind) c++;
    for (const b of this.buildings) if (!b.dead && b.owner === pid) for (const q of b.queue) if (q.kind === kind) c++;
    return c;
  }
  train(b, kind) {
    const ud = UNITS[kind];
    const p = this.players[b.owner];
    if (!b.built || b.dead || !b.def.trains || !b.def.trains.includes(kind)) return 'invalid';
    if (b.queue.length >= 5) return 'queueFull';
    if (ud.limit && this.countKind(b.owner, kind) >= ud.limit) return 'limit';
    if (!this.reqMet(b.owner, kind)) return 'needs';
    const cost = batchCost(kind);
    if (p.res < cost) return 'noMoney';
    p.res -= cost;
    b.queue.push({ kind, t: 0, started: false });
    return null;
  }
  cancelTrain(b, idx) {
    const q = b.queue[idx];
    if (!q) return;
    this.players[b.owner].res += batchCost(q.kind);
    if (q.started) this.players[b.owner].supplyUsed -= batchSupply(q.kind);
    b.queue.splice(idx, 1);
  }
  setRally(b, x, y, target = null) {
    b.rally = { x, y, target };
  }

  // a finished order: one unit, or a whole squad that steps out together and keeps its squad id
  spawnSquad(b, kind) {
    const n = squadOf(kind);
    if (n === 1) return [this.spawnFrom(b, kind)];
    const squad = ++this.squadN;
    const out = [];
    for (let i = 0; i < n; i++) {
      const u = this.spawnFrom(b, kind, i > 0, true);
      u.squad = squad;
      out.push(u);
    }
    const r = b.rally;
    if (r && r.target && !r.target.dead) this.cmdSmart(out, r.target.x, r.target.y, r.target);
    else if (r) this.cmdMove(out, r.x, r.y);
    return out;
  }

  spawnFrom(b, kind, quiet = false, noOrder = false) {
    const map = this.map;
    const ex = b.tx + Math.floor(b.size / 2), ey = b.ty + b.size;
    // aircraft lift off the pad itself; the rest walk or drive out of the door
    const f = UNITS[kind].air ? { x: b.x / TILE - 0.5, y: b.y / TILE - 0.5 } : map.nearestFree(ex, ey, ex, ey + 2, 8) || { x: ex, y: ey };
    const u = this.addUnit(kind, b.owner, (f.x + 0.5) * TILE + (this.rand() - 0.5) * 16, (f.y + 0.5) * TILE + (this.rand() - 0.5) * 16);
    const p = this.players[b.owner];
    p.stats.built++;
    if (!quiet) this.emit('trained', { owner: b.owner, kind, x: u.x, y: u.y });
    if (noOrder) return u;
    const r = b.rally;
    const harv = u.def.role === 'harvester';
    if (r && r.target && !r.target.dead) {
      this.cmdSmart([u], r.target.x, r.target.y, r.target);
    } else if (harv) {
      this.autoHarvest(u);
    } else if (r) {
      this.cmdMove([u], r.x + (this.rand() - 0.5) * 40, r.y + (this.rand() - 0.5) * 40);
    }
    return u;
  }

  // a harvester with nothing to do drives to the nearest zone with virit
  autoHarvest(u, fid = -1) {
    if (u.def.role !== 'harvester') return false;
    u.order = { type: 'harvest', field: fid, tile: -1, phase: u.carry >= u.def.cap ? 'return' : 'go', t: 0, dock: null };
    u.idleT = 0;
    return true;
  }

  // ---------- commands ----------
  formation(units, x, y) {
    const map = this.map;
    if (units.length === 1) return [{ x, y }];
    const start = map.nearestFree(Math.floor(x / TILE), Math.floor(y / TILE), Math.floor(x / TILE), Math.floor(y / TILE), 10);
    if (!start) return units.map(() => ({ x, y }));
    const slots = [];
    const seen = new Set([start.y * map.w + start.x]);
    const q = [start];
    const need = units.reduce((s, u) => s + (u.def.vehicle || u.radius > 14 ? 1 : 0.5), 0);
    while (q.length && slots.length < Math.ceil(need) + 2) {
      const c = q.shift();
      slots.push(c);
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]]) {
        const nx = c.x + dx, ny = c.y + dy, k = ny * map.w + nx;
        if (seen.has(k) || !map.free(nx, ny)) continue;
        seen.add(k);
        q.push({ x: nx, y: ny });
      }
    }
    // Sub-slots: small units share a tile in pairs.
    const pts = [];
    for (const s of slots) {
      const cx = (s.x + 0.5) * TILE, cy = (s.y + 0.5) * TILE;
      pts.push({ x: cx - 7, y: cy - 5 }, { x: cx + 7, y: cy + 5 });
    }
    pts[0] = { x, y };
    const free = pts.map((p) => ({ ...p, used: false }));
    const order = [...units].sort((a, b) => dist(a.x, a.y, x, y) - dist(b.x, b.y, x, y));
    const out = new Map();
    for (const u of order) {
      let best = null, bd = Infinity;
      for (const p of free) {
        if (p.used) continue;
        const d = dist(p.x, p.y, x, y) * 1.5 + dist(p.x, p.y, u.x, u.y) * 0.2;
        if (d < bd) { bd = d; best = p; }
      }
      if (!best) best = { x, y };
      best.used = true;
      if (u.def.vehicle || u.radius > 14) {
        // a vehicle takes the whole tile: mark the paired sub-slot used
        const idx = free.indexOf(best);
        const pair = idx % 2 === 0 ? free[idx + 1] : free[idx - 1];
        if (pair) pair.used = true;
      }
      out.set(u, { x: best.x, y: best.y });
    }
    return units.map((u) => out.get(u));
  }

  cmdMove(units, x, y, attack = false) {
    units = units.filter((u) => !u.dead);
    if (!units.length) return;
    const slots = this.formation(units, x, y);
    units.forEach((u, i) => {
      u.order = { type: attack ? 'amove' : 'move', x: slots[i].x, y: slots[i].y };
      u.target = null;
      u.resume = null;
      this.moveTo(u, slots[i].x, slots[i].y, 0, true);
    });
  }
  cmdAttack(units, target) {
    for (const u of units) {
      if (u.dead) continue;
      u.resume = null;
      if (!u.weapon) { this.cmdMove([u], target.x, target.y); continue; }
      u.order = { type: 'attack', target };
      u.target = target;
      u.repathT = 0;
    }
  }
  cmdStop(units) {
    for (const u of units) {
      u.order = null; u.target = null; u.resume = null;
      this.stopMove(u);
      u.home = { x: u.x, y: u.y };
    }
  }
  cmdBuild(units, b) {
    for (const u of units) {
      if (u.dead || u.def.role !== 'worker') continue;
      if (u.order && (u.order.type === 'harvest' || u.order.type === 'collect')) u.resume = { ...u.order, phase: 'go' };
      u.order = { type: 'build', b };
      u.target = null;
    }
  }
  cmdSmart(units, x, y, target) {
    units = units.filter((u) => !u.dead);
    if (!units.length) return 'move';
    const owner = units[0].owner;
    if (target && (target.type === 'unit' || target.type === 'building') && this.isEnemy(owner, target.owner)) {
      this.cmdAttack(units, target);
      return 'attack';
    }
    const workers = units.filter((u) => u.def.role === 'worker');
    const others = units.filter((u) => u.def.role !== 'worker');
    const harvs = units.filter((u) => u.def.role === 'harvester');
    const faction = this.players[owner].faction;
    if (target && target.type === 'field' && harvs.length) {
      for (const u of harvs) {
        u.order = { type: 'harvest', field: target.id, tile: this.fieldAmt[target.tile] >= ECON.minTile ? target.tile : -1, phase: u.carry >= u.def.cap ? 'return' : 'go', t: 0, dock: null };
        u.resume = null;
      }
      const rest = units.filter((u) => u.def.role !== 'harvester');
      if (rest.length) this.cmdMove(rest, x, y);
      return 'harvest';
    }
    if (target && target.type === 'building' && target.owner === owner && target.built && target.def.refinery && harvs.length) {
      for (const u of harvs) u.order = { type: 'harvest', field: -1, tile: -1, phase: u.carry > 0 ? 'return' : 'go', t: 0, dock: target };
      const rest = units.filter((u) => u.def.role !== 'harvester');
      if (rest.length) this.cmdMove(rest, x, y);
      return 'harvest';
    }
    if (target && target.type === 'corpse' && faction === 'infected' && workers.length) {
      for (const u of workers) { u.order = { type: 'collect', corpse: target, t: 0, lastX: target.x, lastY: target.y }; u.resume = null; }
      if (others.length) this.cmdMove(others, x, y);
      return 'harvest';
    }
    if (target && target.type === 'building' && target.owner === owner && workers.length) {
      const needsWork = !target.built || (faction === 'humans' && target.hp < target.maxHp);
      if (needsWork) {
        this.cmdBuild(workers, target);
        if (others.length) this.cmdMove(others, x, y);
        return 'build';
      }
      if (target.def.dropoff) {
        for (const u of workers) if (u.carryCorpse > 0) u.order = { type: 'collect', corpse: null, t: 0, lastX: u.x, lastY: u.y };
      }
    }
    this.cmdMove(units, x, y);
    return 'move';
  }

  moveTo(u, x, y, near, force = false) {
    if (force || !u.dest || Math.abs(u.dest.x - x) > 12 || Math.abs(u.dest.y - y) > 12) {
      u.dest = { x, y };
      u.near = near;
      u.arrived = false;
      u.stuckN = 0;
      u.path = null;
      this.requestPath(u);
    } else if (u.arrived && !u.path && !u.pathPending && u.retryT <= 0 && dist(u.x, u.y, x, y) > Math.max(near, 8) + TILE * 0.75) {
      u.arrived = false;
      u.retryT = 1;
      this.requestPath(u);
    }
  }
  stopMove(u) {
    u.dest = null;
    u.path = null;
    u.arrived = false;
  }
  requestPath(u) {
    if (u.def.air) {
      // aircraft fly straight over buildings and ruins
      u.path = u.dest ? [{ x: u.dest.x, y: u.dest.y }] : null;
      u.pi = 0;
      u.arrived = !u.path;
      u.progT = 0; u.lastX = u.x; u.lastY = u.y;
      return;
    }
    if (!u.pathPending) {
      u.pathPending = true;
      this.pathQueue.push(u);
    }
  }
  processPaths(budget) {
    while (budget-- > 0 && this.pathQueue.length) {
      const u = this.pathQueue.shift();
      u.pathPending = false;
      if (u.dead || !u.dest) continue;
      const p = this.pf.find(u.x, u.y, u.dest.x, u.dest.y, u.radius * 0.8);
      u.pi = 0;
      if (!p.length) { u.path = null; u.arrived = true; } else u.path = p;
      u.progT = 0; u.lastX = u.x; u.lastY = u.y;
    }
  }

  // ---------- simulation ----------
  tick(dt) {
    this.time += dt;
    this.tickN++;
    this.recountSupply();
    this.processPaths(16);
    for (const ai of this.ais) ai.update(dt);
    // alternate the update order every tick so no player always shoots first
    const units = this.units, bs = this.buildings, rev = this.tickN & 1;
    for (let k = 0; k < units.length; k++) { const u = units[rev ? units.length - 1 - k : k]; if (!u.dead) this.updateUnit(u, dt); }
    this.moveUnits(dt);
    for (let k = 0; k < bs.length; k++) { const b = bs[rev ? bs.length - 1 - k : k]; if (!b.dead) this.updateBuilding(b, dt); }
    this.updateProjectiles(dt);
    this.updateClouds(dt);
    this.webT -= dt;
    if (this.webT <= 0) { this.webT = 0.25; this.updateWeb(false); }
    this.updateCorpses(dt);
    this.fieldT -= dt;
    if (this.fieldT <= 0) { this.fieldT = 1; this.regrowFields(); }
    else if (this.fieldDirty && this.tickN % 15 === 0) { this.fieldDirty = false; this.fieldVersion++; }
    if (this.tickN % 6 === 0) this.updateFog();
    if (this.tickN % 30 === 0) this.checkVictory();
    if (this.tickN % 30 === 0 || this.anyDead) this.cleanup();
  }

  cleanup() {
    this.anyDead = false;
    this.units = this.units.filter((u) => !u.dead);
    this.buildings = this.buildings.filter((b) => !b.dead);
    this.corpses = this.corpses.filter((c) => !c.dead);
  }

  recountSupply() {
    for (const p of this.players) { p.supplyUsed = 0; p.supplyCap = 0; }
    for (const u of this.units) if (!u.dead) this.players[u.owner].supplyUsed += u.def.supply;
    for (const b of this.buildings) {
      if (b.dead) continue;
      const p = this.players[b.owner];
      if (b.built && b.def.supply) p.supplyCap += b.def.supply;
      for (const q of b.queue) if (q.started) p.supplyUsed += batchSupply(q.kind);
    }
    for (const p of this.players) p.supplyCap = Math.min(MAX_SUPPLY, p.supplyCap);
  }

  addRes(p, amount) {
    p.res += amount * p.income;
    p.stats.mined += amount;
  }

  updateUnit(u, dt) {
    if (u.cd > 0) u.cd -= dt;
    if (u.slowT > 0) u.slowT -= dt;
    if (u.leapCd > 0) u.leapCd -= dt;
    if (u.leapT > 0) u.leapT -= dt;
    if (u.retryT > 0) u.retryT -= dt;
    if (u.firing > 0) u.firing -= dt;
    if (u.working > 0) u.working -= dt;
    const def = u.def;
    if (def.faction === 'infected' && u.hp < u.maxHp) {
      const i = this.tileIdx(u.x, u.y);
      if (this.webOwner[i] === u.owner && this.web[i] > 0.5) u.hp = Math.min(u.maxHp, u.hp + u.maxHp * 0.015 * dt);
    }
    if (def.queen) this.queenThink(u, dt);
    if (u.panicT > 0) {
      u.panicT -= dt;
      u.target = null;
      this.stopMove(u);
      return;
    }
    const o = u.order;
    if (!o) { this.idle(u, dt); return; }
    switch (o.type) {
      case 'move':
        this.moveTo(u, o.x, o.y, 0);
        if (u.arrived) { u.order = null; u.home = { x: u.x, y: u.y }; }
        break;
      case 'amove': {
        if (u.target && (!this.validTarget(u.owner, u.target) || !this.canHit(u, u.target))) u.target = null;
        if (!u.target && u.weapon) {
          u.scanT -= dt;
          if (u.scanT <= 0) { u.scanT = 0.25; u.target = this.findTarget(u, def.sight * TILE); }
        }
        if (u.target) { this.engage(u, u.target, dt); break; }
        this.moveTo(u, o.x, o.y, 0);
        if (u.arrived && dist(u.x, u.y, o.x, o.y) < TILE * 3) { u.order = null; u.home = { x: u.x, y: u.y }; }
        break;
      }
      case 'attack': {
        const t = o.target;
        if (!this.validTarget(u.owner, t) || !this.canHit(u, t)) { u.order = null; u.target = null; u.home = { x: u.x, y: u.y }; this.stopMove(u); break; }
        u.target = t;
        this.engage(u, t, dt);
        break;
      }
      case 'harvest': this.doHarvest(u, o, dt); break;
      case 'collect': this.doCollect(u, o, dt); break;
      case 'build': this.doBuild(u, o, dt); break;
      default: u.order = null;
    }
  }

  idle(u, dt) {
    if (u.def.role === 'harvester') {
      // a harvester left idle goes back to work after a short pause
      if (u.dest) this.moveTo(u, u.dest.x, u.dest.y, 0);
      u.idleT += dt;
      if (u.idleT > 4 && (u.carry > 0 || this.nearestRefinery(u.owner, u.x, u.y))) this.autoHarvest(u);
      return;
    }
    if (!u.weapon || u.def.role === 'worker') {
      if (u.dest) this.moveTo(u, u.dest.x, u.dest.y, 0);
      return;
    }
    if (u.target && (!this.validTarget(u.owner, u.target) || !this.canHit(u, u.target))) {
      u.target = null;
    }
    if (u.target) {
      if (dist(u.x, u.y, u.home.x, u.home.y) > TILE * 9) {
        u.target = null;
        this.moveTo(u, u.home.x, u.home.y, 0);
        return;
      }
      u.chased = true;
      this.engage(u, u.target, dt);
      return;
    }
    u.scanT -= dt;
    if (u.scanT <= 0) {
      u.scanT = 0.3 + this.rand() * 0.1;
      const t = this.findTarget(u, u.def.sight * TILE);
      if (t) { u.target = t; return; }
    }
    if (u.chased) {
      u.chased = false;
      if (dist(u.x, u.y, u.home.x, u.home.y) > TILE * 1.5) this.moveTo(u, u.home.x, u.home.y, 0, true);
    }
    if (u.dest && u.arrived) this.stopMove(u);
  }

  engage(u, t, dt) {
    const w = u.weapon;
    if (!w) return;
    if (!this.canHit(u, t)) { u.target = null; return; }
    const d = this.edgeDist(u, t);
    const range = w.range * TILE;
    if (d <= range + (w.kind === 'melee' || w.kind === 'suicide' ? 5 : 0)) {
      if (u.dest) this.stopMove(u);
      if (w.minRange && d < w.minRange * TILE) {
        u.target = null;
        if (u.order && u.order.type === 'attack') { u.order = null; }
        return;
      }
      const want = Math.atan2(t.y - u.y, t.x - u.x);
      let aimed;
      if (u.def.turret) {
        u.turret = turnToward(u.turret, want, 5 * dt);
        aimed = Math.abs(angleDiff(u.turret, want)) < 0.15;
      } else if (u.def.vehicle) {
        u.angle = turnToward(u.angle, want, u.def.turn * dt);
        u.turret = u.angle;
        aimed = Math.abs(angleDiff(u.angle, want)) < 0.12;
      } else {
        u.angle = turnToward(u.angle, want, 14 * dt);
        aimed = Math.abs(angleDiff(u.angle, want)) < 0.5;
      }
      if (aimed && u.cd <= 0) this.fire(u, t);
    } else {
      if (u.def.leap && u.leapCd <= 0 && d < 4.5 * TILE && d > TILE) {
        u.leapT = 0.45;
        u.leapCd = 6;
        this.emit('leap', { x: u.x, y: u.y, owner: u.owner });
      }
      u.repathT -= dt;
      if (u.repathT <= 0 || !u.dest) {
        u.repathT = 0.45;
        const near = Math.max(0, range * 0.8 - (t.type === 'building' ? 0 : t.radius));
        this.moveTo(u, t.x, t.y, near);
      }
    }
  }

  // harvester cycle: drive to a rich tile of the zone, scoop, haul to the plant, unload
  doHarvest(u, o, dt) {
    const cap = u.def.cap || 100;
    if ((o.phase === 'go' || o.phase === 'mine') && u.carry >= cap - 0.01) o.phase = 'return';
    if (o.phase === 'return' || o.phase === 'unload') {
      let drop = o.dock && !o.dock.dead && o.dock.built && o.dock.owner === u.owner ? o.dock : null;
      if (!drop) drop = o.dock = this.nearestRefinery(u.owner, u.x, u.y);
      if (!drop) { if (u.carry <= 0) { u.order = null; u.idleT = 0; } else if (u.dest) this.stopMove(u); return; }
      if (o.phase === 'unload' || this.rectDist(drop, u.x, u.y) <= u.radius + 10) {
        if (o.phase !== 'unload') { o.phase = 'unload'; this.stopMove(u); }
        u.working = 0.2;
        const amt = Math.min(u.carry, ECON.unloadRate * dt);
        u.carry -= amt;
        this.addRes(this.players[u.owner], amt);
        if (u.carry <= 0.01) {
          u.carry = 0;
          this.emit('deliver', { x: u.x, y: u.y, owner: u.owner, amount: cap });
          o.phase = 'go'; o.tile = -1;
        }
      } else this.moveTo(u, drop.x, drop.y, 0);
      return;
    }
    let i = o.tile;
    if (i < 0 || this.fieldAmt[i] < 1 || this.map.block[i]) {
      i = o.tile = this.pickFieldTile(u, o);
      if (i < 0) {
        if (u.carry > 0) o.phase = 'return';
        else { u.order = null; u.idleT = -6; this.stopMove(u); }
        return;
      }
    }
    const w = this.map.w;
    const px = (i % w + 0.5) * TILE, py = (Math.floor(i / w) + 0.5) * TILE;
    const d = dist(u.x, u.y, px, py);
    if (o.phase === 'mine') {
      if (d > TILE * 1.3) { o.phase = 'go'; return; }
      u.working = 0.2;
      u.carry += this.takeField(i, Math.min(ECON.harvestRate * dt, cap - u.carry));
      o.t += dt;
      if (o.t > 0.45) { o.t = 0; this.emit('mine', { x: px, y: py, owner: u.owner, id: u.id }); }
      if (u.carry >= cap - 0.01) { o.phase = 'return'; o.tile = -1; }
      else if (this.fieldAmt[i] < 1) { o.tile = -1; o.phase = 'go'; }
      return;
    }
    if (d <= TILE * 0.8 || (u.arrived && d < TILE * 1.6)) { o.phase = 'mine'; o.t = 0; this.stopMove(u); }
    else this.moveTo(u, px, py, 0);
  }

  // distance from a point to the nearest tile of a zone that still holds virit
  fieldDist(f, x, y) {
    const w = this.map.w;
    let d = Infinity;
    for (const i of f.tiles) {
      if (this.fieldAmt[i] < ECON.minTile) continue;
      const e = (i % w + 0.5) * TILE - x, g = (Math.floor(i / w) + 0.5) * TILE - y, q = e * e + g * g;
      if (q < d) d = q;
    }
    return Math.sqrt(d);
  }

  // richest nearby tile of the ordered zone that no other harvester is working; else the nearest
  // zone with virit left
  pickFieldTile(u, o) {
    const w = this.map.w;
    const claimed = new Set();
    for (const v of this.units) if (v !== u && !v.dead && v.order && v.order.type === 'harvest' && v.order.tile >= 0) claimed.add(v.order.tile);
    let best = -1, bs = Infinity;
    const scan = (f) => {
      for (const i of f.tiles) {
        const a = this.fieldAmt[i];
        if (a < ECON.minTile || this.map.block[i]) continue;
        const s = dist(u.x, u.y, (i % w + 0.5) * TILE, (Math.floor(i / w) + 0.5) * TILE) + (claimed.has(i) ? TILE * 8 : 0) - a * 0.02 * TILE;
        if (s < bs) { bs = s; best = i; }
      }
    };
    if (o.field >= 0 && this.fields[o.field]) scan(this.fields[o.field]);
    if (best < 0) {
      // the nearest deposit to the harvester that still holds virit, wherever it is
      let pick = null, pd = Infinity;
      for (const f of this.fields) {
        if (f.id === o.field || f.total < ECON.minTile * 4) continue;
        const d = this.fieldDist(f, u.x, u.y);
        if (d < pd) { pd = d; pick = f; }
      }
      if (pick) { o.field = pick.id; scan(pick); }
    }
    return best;
  }

  doCollect(u, o, dt) {
    if (u.carryCorpse > 0) {
      const drop = this.nearestDropoff(u);
      if (!drop) { u.order = null; return; }
      if (this.rectDist(drop, u.x, u.y) <= u.radius + 8) {
        this.addRes(this.players[u.owner], u.carryCorpse);
        this.emit('deliver', { x: u.x, y: u.y, owner: u.owner, amount: u.carryCorpse });
        u.carryCorpse = 0;
        o.corpse = null;
        this.stopMove(u);
      } else this.moveTo(u, drop.x, drop.y, 0);
      return;
    }
    let c = o.corpse;
    if (!c || c.dead) {
      c = o.corpse = this.nearestCorpse(o.lastX ?? u.x, o.lastY ?? u.y, TILE * 12);
      if (!c) { u.order = null; u.home = { x: u.x, y: u.y }; return; }
    }
    if (dist(u.x, u.y, c.x, c.y) <= u.radius + 12) {
      this.stopMove(u);
      u.working = 0.2;
      o.t = (o.t || 0) + dt;
      if (o.t >= 0.8) {
        u.carryCorpse = c.human ? ECON.corpseHuman : ECON.corpseOther;
        c.dead = true;
        this.anyDead = true;
        o.lastX = c.x; o.lastY = c.y; o.t = 0;
      }
    } else {
      o.t = 0;
      this.moveTo(u, c.x, c.y, 0);
    }
  }

  doBuild(u, o, dt) {
    const b = o.b;
    const humans = u.def.faction === 'humans';
    if (!b || b.dead || (b.built && (!humans || b.hp >= b.maxHp))) {
      u.order = u.resume || null;
      u.resume = null;
      if (!u.order) u.home = { x: u.x, y: u.y };
      return;
    }
    if (this.rectDist(b, u.x, u.y) - u.radius <= 10) {
      if (u.dest) this.stopMove(u);
      u.angle = turnToward(u.angle, Math.atan2(b.y - u.y, b.x - u.x), 10 * dt);
      u.working = 0.2;
      if (!b.built) {
        const step = dt / b.def.time;
        b.progress += step;
        b.hp = Math.min(b.maxHp, b.hp + b.maxHp * 0.9 * step);
        if (b.progress >= 1) this.onBuilt(b);
      } else {
        b.hp = Math.min(b.maxHp, b.hp + b.maxHp * 0.025 * dt);
      }
    } else this.moveTo(u, b.x, b.y, 0);
  }

  queenThink(u, dt) {
    u.cloudCd -= dt;
    if (u.cloudCd > 0) return;
    let n = 0, sx = 0, sy = 0;
    this.forUnitsNear(u.x, u.y, TILE * 6, (v) => {
      if (v.dead || !this.isEnemy(u.owner, v.owner) || dist(u.x, u.y, v.x, v.y) > TILE * 6) return;
      n++; sx += v.x; sy += v.y;
    });
    if (n >= 3) {
      this.clouds.push({ x: sx / n, y: sy / n, r: TILE * 2, t: 6, owner: u.owner, tick: 0 });
      this.emit('cloud', { x: sx / n, y: sy / n, owner: u.owner });
      u.cloudCd = 22;
    } else u.cloudCd = 1;
  }

  fire(src, t) {
    const w = src.weapon;
    src.cd = w.cd * (0.92 + this.rand() * 0.16);
    const ang = src.type === 'building' || src.def.turret ? src.turret : src.angle;
    const reach = src.type === 'building' ? src.size * TILE * 0.35 : src.radius * 1.2;
    const mx = src.x + Math.cos(ang) * reach, my = src.y + Math.sin(ang) * reach;
    if (src.type === 'unit') src.firing = 0.12;
    const wname = src.def.weapon;
    this.emit('shot', { w: wname, x: mx, y: my, tx: t.x, ty: t.y, owner: src.owner, a: ang, id: src.id, h: src.def?.air || 0, th: t.def?.air || 0 });
    switch (w.kind) {
      case 'melee':
        this.damage(t, w.dmg, src.owner, w, src);
        if (w.splash) this.splash(t.x, t.y, w.splash * TILE, w.dmg * 0.5, src.owner, w, t);
        break;
      case 'hitscan':
        this.damage(t, w.dmg, src.owner, w, src);
        break;
      case 'flame': {
        const range = w.range * TILE + 8;
        const dir = Math.atan2(t.y - src.y, t.x - src.x);
        let hitTarget = false;
        this.forUnitsNear(src.x, src.y, range + 24, (v) => {
          if (v.dead || !this.isEnemy(src.owner, v.owner) || v.def.air) return;
          if (this.edgeDist(src, v) > range) return;
          if (Math.abs(angleDiff(dir, Math.atan2(v.y - src.y, v.x - src.x))) > w.cone) return;
          if (v === t) hitTarget = true;
          this.damage(v, w.dmg, src.owner, w, src);
        });
        if (!hitTarget && !t.dead) this.damage(t, w.dmg, src.owner, w, src);
        for (const c of this.corpses) {
          if (c.dead || dist(src.x, src.y, c.x, c.y) > range) continue;
          if (Math.abs(angleDiff(dir, Math.atan2(c.y - src.y, c.x - src.x))) > w.cone) continue;
          c.dead = true;
          this.anyDead = true;
          this.emit('burn', { x: c.x, y: c.y });
        }
        break;
      }
      case 'suicide':
        this.explodeBloater(src, 1);
        break;
      default: {
        const jitter = w.kind === 'arc' ? TILE * 0.5 : w.kind === 'glob' ? TILE * 0.2 : 0;
        const tx = t.x + (this.rand() - 0.5) * jitter * 2, ty = t.y + (this.rand() - 0.5) * jitter * 2;
        const d = dist(mx, my, tx, ty);
        this.projectiles.push({
          kind: w.kind, w, wname, owner: src.owner, target: t,
          x: mx, y: my, sx: mx, sy: my, tx, ty,
          t: 0, dur: Math.max(0.05, d / (w.speed * TILE)), h: 0, a: ang,
          sa: src.def?.air || 0, ta: t.def?.air || 0,
        });
      }
    }
  }

  explodeBloater(u, mult) {
    if (u.exploded) return;
    u.exploded = true;
    const w = WEAPONS.burst;
    this.splash(u.x, u.y, w.splash * TILE, w.dmg * mult, u.owner, w, null);
    this.emit('burst', { x: u.x, y: u.y, owner: u.owner });
    if (!u.dead) {
      u.dead = true;
      this.anyDead = true;
      this.players[u.owner].stats.lost++;
    }
  }

  splash(x, y, r, dmg, owner, w, direct) {
    this.forUnitsNear(x, y, r + 24, (v) => {
      if (v.dead || !this.isEnemy(owner, v.owner) || (v.def.air && !w.aa && v !== direct)) return;
      const d = Math.max(0, dist(x, y, v.x, v.y) - v.radius);
      if (d > r) return;
      const f = v === direct ? 1 : 1 - 0.5 * (d / r);
      this.damage(v, dmg * f, owner, w, null);
      if (w.slow) v.slowT = 2;
    });
    for (const b of this.buildings) {
      if (b.dead || !this.isEnemy(owner, b.owner)) continue;
      const d = this.rectDist(b, x, y);
      if (d > r) continue;
      this.damage(b, dmg * (1 - 0.5 * (d / r)), owner, w, null);
    }
  }

  damage(t, base, owner, w, attacker) {
    if (t.dead) return;
    const armor = t.type === 'building' ? 'building' : t.def.armor;
    const m = t.type === 'unit' && t.def.air ? (w ? w.aa || 0 : 1) : (w && w.mult && w.mult[armor]) ?? 1;
    if (m <= 0) return;
    t.hp -= base * m;
    t.lastHit = this.time;
    const p = this.players[t.owner];
    if (t.owner === this.viewer && this.time - p.alertT > 14) {
      p.alertT = this.time;
      this.emit('alert', { x: t.x, y: t.y, owner: t.owner });
    }
    if (attacker && t.type === 'unit' && !t.order && !t.target && t.weapon && t.def.role !== 'worker' && this.validTarget(t.owner, attacker) && this.canHit(t, attacker)) {
      t.target = attacker;
    }
    if (t.hp <= 0) this.kill(t, owner, w && w.burns);
  }

  kill(e, killer, burned) {
    if (e.dead) return;
    e.dead = true;
    e.hp = 0;
    this.anyDead = true;
    const p = this.players[e.owner];
    if (killer >= 0 && killer !== e.owner) this.players[killer].stats.kills++;
    if (e.type === 'unit') {
      p.stats.lost++;
      if (e.kind === 'bloater') this.explodeBloater(e, 0.5);
      else if (e.def.organic && !burned) this.addCorpse(e);
      if (burned && e.def.organic) this.emit('burn', { x: e.x, y: e.y });
      if (e.def.queen) {
        this.forUnitsNear(e.x, e.y, TILE * 8, (v) => {
          if (!v.dead && v.owner === e.owner && dist(v.x, v.y, e.x, e.y) < TILE * 8) v.panicT = 3;
        });
      }
      this.emit('death', { x: e.x, y: e.y, kind: e.kind, owner: e.owner, vehicle: !!e.def.vehicle, r: e.radius, a: e.angle, air: e.def.air || 0 });
    } else if (e.type === 'building') {
      p.stats.buildingsLost++;
      this.removeBuilding(e);
      this.emit('destroyed', { x: e.x, y: e.y, kind: e.kind, owner: e.owner, size: e.size, tx: e.tx, ty: e.ty });
    }
  }

  moveUnits(dt) {
    const units = this.units;
    for (let i = 0; i < units.length; i++) {
      const u = units[i];
      if (u.dead) continue;
      let dx = 0, dy = 0, spd = 0;
      if (u.path && u.pi < u.path.length) {
        const wp = u.path[u.pi];
        const last = u.pi === u.path.length - 1;
        const ddx = wp.x - u.x, ddy = wp.y - u.y;
        const d = Math.hypot(ddx, ddy);
        const reach = last ? Math.max(u.near, 3) : TILE * 0.5;
        if (d <= reach) {
          u.pi++;
          if (u.pi >= u.path.length) { u.path = null; u.arrived = true; }
        } else {
          dx = ddx / d; dy = ddy / d;
          spd = u.speed;
          if (last && u.near <= 0 && d < 20) spd *= Math.max(0.35, d / 20);
        }
      }
      if (spd > 0) {
        if (u.slowT > 0) spd *= 0.65;
        if (u.carryCorpse) spd *= 0.75;
        if (u.leapT > 0) spd *= 2.6;
        const want = Math.atan2(dy, dx);
        if (u.def.vehicle) {
          const diff = angleDiff(u.angle, want);
          u.angle = turnToward(u.angle, want, u.def.turn * dt);
          spd *= Math.abs(diff) < Math.PI / 2 ? Math.max(0.2, Math.cos(diff)) : 0.1;
          u.vx = Math.cos(u.angle) * spd;
          u.vy = Math.sin(u.angle) * spd;
          if (u.def.turret && !u.target) u.turret = turnToward(u.turret, u.angle, 3 * dt);
        } else {
          u.angle = turnToward(u.angle, want, 14 * dt);
          u.vx = dx * spd;
          u.vy = dy * spd;
        }
        u.anim += dt * spd / 20;
      } else {
        u.vx = 0; u.vy = 0;
        if (u.def.turret && !u.target) u.turret = turnToward(u.turret, u.angle, 2 * dt);
      }
      u.x += u.vx * dt;
      u.y += u.vy * dt;
      // stuck detection
      if (u.path && !u.def.air) {
        u.progT += dt;
        if (u.progT >= 0.6) {
          const moved = dist(u.x, u.y, u.lastX, u.lastY);
          if (moved < u.speed * 0.6 * 0.2) {
            u.stuckN++;
            const toDest = u.dest ? dist(u.x, u.y, u.dest.x, u.dest.y) : 0;
            if ((u.stuckN >= 2 && toDest < TILE * 2.5) || u.stuckN >= 6) { u.path = null; u.arrived = true; }
            else if (u.stuckN % 2 === 0 && u.dest) this.requestPath(u);
          } else if (u.stuckN > 0) u.stuckN--;
          u.progT = 0; u.lastX = u.x; u.lastY = u.y;
        }
      }
    }
    // spatial hash
    for (const c of this.cells) c.length = 0;
    const cs = this.cellSize;
    for (const u of units) {
      if (u.dead) continue;
      const cx = Math.max(0, Math.min(this.cw - 1, Math.floor(u.x / cs)));
      const cy = Math.max(0, Math.min(this.ch - 1, Math.floor(u.y / cs)));
      this.cells[cy * this.cw + cx].push(u);
    }
    // separation
    for (const u of units) {
      if (u.dead) continue;
      const cx = Math.floor(u.x / cs), cy = Math.floor(u.y / cs);
      for (let yy = cy - 1; yy <= cy + 1; yy++) {
        if (yy < 0 || yy >= this.ch) continue;
        for (let xx = cx - 1; xx <= cx + 1; xx++) {
          if (xx < 0 || xx >= this.cw) continue;
          const cell = this.cells[yy * this.cw + xx];
          for (let k = 0; k < cell.length; k++) {
            const v = cell[k];
            if (v.id <= u.id || v.dead || !v.def.air !== !u.def.air) continue;
            let ddx = v.x - u.x, ddy = v.y - u.y;
            const rr = u.radius + v.radius;
            let d2 = ddx * ddx + ddy * ddy;
            if (d2 >= rr * rr) continue;
            if (d2 < 0.0001) { ddx = this.rand() - 0.5; ddy = this.rand() - 0.5; d2 = ddx * ddx + ddy * ddy; }
            const d = Math.sqrt(d2);
            const push = (rr - d) * 0.5;
            const nx = ddx / d, ny = ddy / d;
            const um = !!u.path, vm = !!v.path;
            let wu = 0.5, wv = 0.5;
            if (um && !vm) { wu = 0.2; wv = 0.8; } else if (!um && vm) { wu = 0.8; wv = 0.2; }
            const mu = u.radius * u.radius, mv = v.radius * v.radius;
            wu *= (2 * mv) / (mu + mv); wv *= (2 * mu) / (mu + mv);
            u.x -= nx * push * wu; u.y -= ny * push * wu;
            v.x += nx * push * wv; v.y += ny * push * wv;
          }
        }
      }
    }
    for (const u of units) {
      if (u.dead) continue;
      if (u.def.air) { u.x = Math.max(u.radius, Math.min(this.map.pxW - u.radius, u.x)); u.y = Math.max(u.radius, Math.min(this.map.pxH - u.radius, u.y)); } else this.resolveTerrain(u);
    }
  }

  resolveTerrain(u) {
    const map = this.map;
    const r = u.radius;
    let tx = Math.floor(u.x / TILE), ty = Math.floor(u.y / TILE);
    if (!map.free(tx, ty)) {
      const f = map.nearestFree(tx, ty, tx, ty, 8);
      if (f) {
        const x0 = f.x * TILE + 2, x1 = (f.x + 1) * TILE - 2, y0 = f.y * TILE + 2, y1 = (f.y + 1) * TILE - 2;
        u.x = Math.max(x0, Math.min(x1, u.x));
        u.y = Math.max(y0, Math.min(y1, u.y));
      }
      return;
    }
    for (let yy = ty - 1; yy <= ty + 1; yy++) {
      for (let xx = tx - 1; xx <= tx + 1; xx++) {
        if (map.free(xx, yy)) continue;
        const x0 = xx * TILE, y0 = yy * TILE;
        const cx = Math.max(x0, Math.min(x0 + TILE, u.x));
        const cy = Math.max(y0, Math.min(y0 + TILE, u.y));
        const ddx = u.x - cx, ddy = u.y - cy;
        const d2 = ddx * ddx + ddy * ddy;
        if (d2 < r * r && d2 > 0.0001) {
          const d = Math.sqrt(d2);
          u.x += (ddx / d) * (r - d);
          u.y += (ddy / d) * (r - d);
        }
      }
    }
    u.x = Math.max(r, Math.min(map.pxW - r, u.x));
    u.y = Math.max(r, Math.min(map.pxH - r, u.y));
  }

  updateBuilding(b, dt) {
    const p = this.players[b.owner];
    if (!b.built) return;
    if (b.def.faction === 'infected') {
      if (b.kind !== 'nest' && this.webUnder(b) < 0.25) {
        b.hp -= 5 * dt;
        b.lastHit = this.time;
        if (b.hp <= 0) { this.kill(b, -1, false); return; }
      } else if (b.hp < b.maxHp) b.hp = Math.min(b.maxHp, b.hp + 2.5 * dt);
    }
    if (b.queue.length) {
      const item = b.queue[0];
      const ud = UNITS[item.kind];
      if (!item.started) {
        if (p.supplyUsed + batchSupply(item.kind) > p.supplyCap) {
          b.blocked = true;
          if (b.owner === this.viewer && this.time - p.noteT > 10) {
            p.noteT = this.time;
            this.emit('error', { owner: b.owner, msg: 'noSupply' });
          }
        } else {
          item.started = true;
          b.blocked = false;
          p.supplyUsed += batchSupply(item.kind);
        }
      }
      if (item.started) {
        item.t += dt;
        if (item.t >= ud.time) {
          b.queue.shift();
          this.spawnSquad(b, item.kind);
        }
      }
    } else b.blocked = false;
    if (b.weapon) {
      if (b.cd > 0) b.cd -= dt;
      const range = b.weapon.range * TILE;
      if (b.target && (!this.validTarget(b.owner, b.target) || !this.canHit(b, b.target) || this.edgeDist(b, b.target) > range)) b.target = null;
      b.scanT -= dt;
      if (!b.target && b.scanT <= 0) {
        b.scanT = 0.3;
        b.target = this.findTarget(b, range);
      }
      if (b.target) {
        const want = Math.atan2(b.target.y - b.y, b.target.x - b.x);
        b.turret = turnToward(b.turret, want, 4 * dt);
        if (Math.abs(angleDiff(b.turret, want)) < 0.12 && b.cd <= 0) this.fire(b, b.target);
      }
    }
    if (b.def.drain) {
      b.drainT -= dt;
      if (b.drainT <= 0) {
        b.drainT = 1;
        const got = this.drainField(b.x, b.y, b.def.drainR * TILE, b.def.drain);
        if (got > 0) this.addRes(p, got);
      }
    }
    if (b.def.web && b.webR < b.def.web) b.webR = Math.min(b.def.web, b.webR + 0.6 * dt);
  }

  webUnder(b) {
    let s = 0;
    for (let y = b.ty; y < b.ty + b.size; y++) for (let x = b.tx; x < b.tx + b.size; x++) {
      const i = y * this.map.w + x;
      if (this.webOwner[i] === b.owner) s += this.web[i];
    }
    return s / (b.size * b.size);
  }

  updateProjectiles(dt) {
    const out = [];
    for (const p of this.projectiles) {
      p.t += dt;
      let hit = false;
      if (p.kind === 'missile') {
        if (p.target && !p.target.dead) { p.tx = p.target.x; p.ty = p.target.y; }
        const dx = p.tx - p.x, dy = p.ty - p.y;
        const d = Math.hypot(dx, dy);
        const step = p.w.speed * TILE * dt;
        p.a = Math.atan2(dy, dx);
        if (d <= step + 4 || p.t > 4) { p.x = p.tx; p.y = p.ty; hit = true; }
        else { p.x += (dx / d) * step; p.y += (dy / d) * step; }
      } else {
        const k = Math.min(1, p.t / p.dur);
        p.x = p.sx + (p.tx - p.sx) * k;
        p.y = p.sy + (p.ty - p.sy) * k;
        const arcH = p.kind === 'arc' ? Math.min(160, p.dur * 90) : p.kind === 'glob' ? Math.min(60, p.dur * 50) : 0;
        p.h = Math.sin(k * Math.PI) * arcH;
        if (k >= 1) hit = true;
      }
      if (hit) this.impact(p); else out.push(p);
    }
    this.projectiles = out;
  }

  impact(p) {
    const w = p.w;
    if (w.splash) {
      const direct = p.target && !p.target.dead && (p.target.type === 'building' ? this.rectDist(p.target, p.tx, p.ty) < 8 : dist(p.target.x, p.target.y, p.tx, p.ty) < p.target.radius + 8) ? p.target : null;
      this.splash(p.tx, p.ty, w.splash * TILE, w.dmg, p.owner, w, direct);
    } else if (p.target && !p.target.dead) {
      this.damage(p.target, w.dmg, p.owner, w, null);
    }
    this.emit('impact', { x: p.tx, y: p.ty, w: p.wname, kind: p.kind, r: (w.splash || 0.3) * TILE, h: p.ta || 0 });
  }

  updateClouds(dt) {
    if (!this.clouds.length) return;
    for (const c of this.clouds) {
      c.t -= dt;
      c.tick -= dt;
      if (c.tick > 0) continue;
      c.tick = 0.5;
      const w = { mult: { light: 1, armored: 0.7, building: 0.4 } };
      this.forUnitsNear(c.x, c.y, c.r + 24, (v) => {
        if (v.dead || !this.isEnemy(c.owner, v.owner) || dist(v.x, v.y, c.x, c.y) > c.r + v.radius) return;
        this.damage(v, 6, c.owner, w, null);
      });
    }
    this.clouds = this.clouds.filter((c) => c.t > 0);
  }

  updateWeb(instant) {
    const map = this.map, w = map.w, n = w * map.h;
    const cover = this.webCover;
    cover.fill(-1);
    this.purified.fill(0);
    for (const b of this.buildings) {
      if (b.dead) continue;
      if (b.def.web && (b.built || instant)) {
        const r = Math.floor(b.webR);
        const cx = Math.floor(b.x / TILE), cy = Math.floor(b.y / TILE);
        const list = this.circles[Math.min(14, r)];
        for (let k = 0; k < list.length; k += 2) {
          const x = cx + list[k], y = cy + list[k + 1];
          if (x < 0 || y < 0 || x >= w || y >= map.h) continue;
          const i = y * w + x;
          if (cover[i] === -1 || this.webOwner[i] === b.owner) cover[i] = b.owner;
        }
      }
      if (b.def.purify && b.built) {
        const cx = Math.floor(b.x / TILE), cy = Math.floor(b.y / TILE);
        const list = this.circles[b.def.purify];
        for (let k = 0; k < list.length; k += 2) {
          const x = cx + list[k], y = cy + list[k + 1];
          if (x < 0 || y < 0 || x >= w || y >= map.h) continue;
          this.purified[y * w + x] = 1;
        }
      }
    }
    let changed = false;
    for (let i = 0; i < n; i++) {
      const old = this.web[i];
      let s = old;
      const terrainOk = (map.block[i] & 1) === 0;
      if (this.purified[i] || !terrainOk) s -= instant ? 1 : 0.15;
      else if (cover[i] >= 0) {
        if (this.webOwner[i] === cover[i] || s <= 0) {
          this.webOwner[i] = cover[i];
          s += instant ? 1 : 0.12;
        } else s -= 0.12;
      } else s -= instant ? 1 : 0.02;
      if (s <= 0) { s = 0; this.webOwner[i] = -1; }
      if (s > 1) s = 1;
      if (s !== old) { this.web[i] = s; changed = true; }
    }
    if (changed) this.webVersion++;
  }

  updateCorpses(dt) {
    const map = this.map;
    let queens = null;
    for (const c of this.corpses) {
      if (c.dead) continue;
      c.life -= dt;
      if (c.life <= 0) { c.dead = true; this.anyDead = true; continue; }
      if (!c.human) continue;
      const i = this.tileIdx(c.x, c.y);
      if (this.purified[i]) {
        c.dead = true;
        this.anyDead = true;
        this.emit('burn', { x: c.x, y: c.y });
        continue;
      }
      let riser = -1;
      if (this.web[i] > 0.5 && this.webOwner[i] >= 0) riser = this.webOwner[i];
      else {
        if (!queens) queens = this.units.filter((u) => !u.dead && u.def.queen);
        for (const q of queens) if (dist(q.x, q.y, c.x, c.y) < TILE * 4) { riser = q.owner; break; }
      }
      if (riser >= 0 && this.players[riser].alive && this.players[riser].faction === 'infected') {
        c.rise += dt;
        if (c.rise >= ECON.riseTime) {
          c.dead = true;
          this.anyDead = true;
          const z = this.addUnit('walker', riser, c.x, c.y);
          z.angle = c.angle;
          this.players[riser].stats.raised++;
          this.emit('rise', { x: c.x, y: c.y, owner: riser });
        }
      } else c.rise = Math.max(0, c.rise - dt);
    }
    void map;
  }

  updateFog() {
    const v = this.viewer;
    if (v < 0) return;
    const map = this.map, w = map.w, h = map.h;
    const vis = this.visible;
    vis.fill(0);
    const stamp = (x, y, r) => {
      const cx = Math.floor(x / TILE), cy = Math.floor(y / TILE);
      const list = this.circles[Math.min(14, r)];
      for (let k = 0; k < list.length; k += 2) {
        const tx = cx + list[k], ty = cy + list[k + 1];
        if (tx < 0 || ty < 0 || tx >= w || ty >= h) continue;
        vis[ty * w + tx] = 1;
      }
    };
    for (const u of this.units) if (!u.dead && u.owner === v) stamp(u.x, u.y, u.def.sight);
    for (const b of this.buildings) if (!b.dead && b.owner === v) stamp(b.x, b.y, b.built ? b.def.sight : 3);
    const ex = this.explored;
    for (let i = 0; i < vis.length; i++) if (vis[i]) ex[i] = 1;
    for (const b of this.buildings) if (!b.seen && !b.dead && b.owner !== v && this.isVisible(b)) b.seen = true;
    this.fogVersion++;
  }

  checkVictory() {
    for (const p of this.players) {
      if (!p.alive) continue;
      const has = this.buildings.some((b) => !b.dead && b.owner === p.id);
      if (!has) {
        p.alive = false;
        for (const u of this.units) if (!u.dead && u.owner === p.id) this.kill(u, -1, false);
        this.emit('eliminated', { owner: p.id });
      }
    }
    if (this.result) return;
    const alive = this.players.filter((p) => p.alive);
    if (this.viewer >= 0) {
      if (!this.players[this.viewer].alive) this.result = 'defeat';
      else if (alive.length === 1) this.result = 'victory';
    } else if (alive.length <= 1) this.result = 'over';
  }
}
