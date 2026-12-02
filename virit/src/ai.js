// Computer opponent. Works for any faction through building roles. Omniscient (no fog), handicapped by think rate and income.
import { TILE, UNITS, BUILDINGS, FACTIONS, DIFFICULTY, MAX_SUPPLY } from './config.js';
import { BLOCK_BUILDING, BLOCK_RESOURCE } from './map.js';

const dist = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);

export class AI {
  constructor(world, pid, level) {
    this.w = world;
    this.pid = pid;
    this.p = world.players[pid];
    this.level = level;
    this.cfg = DIFFICULTY[level];
    this.F = FACTIONS[this.p.faction];
    this.t = 0.5 + world.rand() * this.cfg.think;
    this.wave = this.cfg.wave;
    this.attacking = false;
    this.kinds = {};
    for (const k of this.F.builds) {
      const role = BUILDINGS[k].role;
      if (!this.kinds[role]) this.kinds[role] = k;
    }
  }

  update(dt) {
    if (!this.p.alive) return;
    this.t -= dt;
    if (this.t > 0) return;
    this.t = this.cfg.think;
    this.think();
  }

  think() {
    const w = this.w, pid = this.pid;
    const units = [], blds = [];
    for (const u of w.units) if (!u.dead && u.owner === pid) units.push(u);
    for (const b of w.buildings) if (!b.dead && b.owner === pid) blds.push(b);
    const workers = units.filter((u) => u.def.role === 'worker');
    const army = units.filter((u) => u.def.role !== 'worker');
    const hqs = blds.filter((b) => b.def.role === 'hq');
    const main = hqs.find((b) => b.built) || hqs[0] || blds[0];
    if (!main) return;
    this.ctx = { units, blds, workers, army, hqs, main };
    this.economy();
    const plan = this.planBuild();
    if (plan && this.p.res >= BUILDINGS[plan].cost) this.build(plan);
    this.produce(plan);
    this.military();
  }

  count(kind, builtOnly = false) {
    return this.ctx.blds.filter((b) => b.kind === kind && (!builtOnly || b.built)).length;
  }
  pending(kind) {
    return this.ctx.blds.some((b) => b.kind === kind && !b.built);
  }

  economy() {
    const { workers, hqs, blds } = this.ctx;
    const w = this.w;
    const humans = this.p.faction === 'humans';
    const builtHq = hqs.filter((b) => b.built);
    let busyBuilders = 0;
    for (const u of workers) if (u.order && u.order.type === 'build') busyBuilders++;
    for (const u of workers) {
      if (u.order) continue;
      if (humans) {
        let best = null, bd = Infinity;
        for (const h of builtHq) {
          const n = w.nearestResource(h.x, h.y, TILE * 12);
          if (n) { const d = dist(u.x, u.y, n.x, n.y); if (d < bd) { bd = d; best = n; } }
        }
        if (!best) best = w.nearestResource(u.x, u.y);
        if (best) u.order = { type: 'harvest', node: best, phase: 'go', t: 0 };
      } else {
        let c = null;
        for (const b of blds) {
          c = w.nearestCorpse(b.x, b.y, TILE * 14);
          if (c) break;
        }
        if (c) u.order = { type: 'collect', corpse: c, t: 0, lastX: c.x, lastY: c.y };
      }
    }
    // worker production
    let target;
    if (humans) {
      let nodes = 0;
      for (const h of builtHq) for (const n of w.resources) if (!n.dead && dist(n.x, n.y, h.x, h.y) < TILE * 10) nodes++;
      target = Math.min(this.cfg.maxWorkers, Math.max(6, nodes * 2 + 1));
    } else {
      target = Math.min(4 + builtHq.length * 2, 10);
    }
    const queued = builtHq.reduce((s, h) => s + h.queue.length, 0);
    if (workers.length + queued < target) {
      const h = builtHq.find((b) => b.queue.length === 0);
      if (h && this.p.res >= UNITS[this.F.worker].cost) w.train(h, this.F.worker);
    }
    void busyBuilders;
  }

  planBuild() {
    const w = this.w, p = this.p, t = w.time;
    const K = this.kinds;
    const humans = p.faction === 'humans';
    const { workers, hqs } = this.ctx;
    const prod = this.ctx.blds.filter((b) => b.def.trains && b.def.role !== 'hq').length;
    if (p.supplyCap < MAX_SUPPLY && p.supplyCap - p.supplyUsed < 3 + prod * 2 && !this.pending(K.supply)) return K.supply;
    if (!humans) {
      const rootsBuilding = this.pending('root');
      if (!rootsBuilding && this.count('root') < 3 * hqs.length + 1) {
        for (const h of hqs) {
          if (!h.built) continue;
          const spot = w.findRootSpot(this.pid, h.x, h.y, 8);
          if (spot) { this.rootSpot = spot; return 'root'; }
        }
      }
    }
    if (!this.count(K.barracks) && ((humans ? workers.length >= 6 : t > 55) || t > 70)) return K.barracks;
    const early = this.level === 'hard' ? 110 : this.level === 'normal' ? 150 : 220;
    if (this.count(K.barracks, true) && !this.count(K.factory) && t > early) return K.factory;
    const enemyInfected = w.players.some((q) => q.alive && q.id !== this.pid && q.faction === 'infected');
    if (humans && enemyInfected && this.count(K.factory, true) && !this.count('purifier') && t > 300) return 'purifier';
    if (this.count(K.defense) < this.cfg.turrets && this.count(K.barracks, true) && t > 200 && !this.pending(K.defense)) return K.defense;
    if (this.count(K.barracks) < 2 && t > 330 && p.res > 300) return K.barracks;
    if (this.level !== 'easy' && this.count(K.factory) < 2 && t > 520 && p.res > 450) return K.factory;
    if (hqs.length < 3 && t > 240 && !this.pending(K.hq) && p.res > BUILDINGS[K.hq].cost + 50) {
      const main = this.ctx.main;
      let left = 0;
      for (const n of w.resources) if (!n.dead && dist(n.x, n.y, main.x, main.y) < TILE * 10) left += n.amount;
      if (left < 2200 || t > 600 + hqs.length * 300) return K.hq;
    }
    return null;
  }

  build(kind) {
    const w = this.w;
    const { main, workers } = this.ctx;
    let spot = null;
    if (kind === 'root') spot = this.rootSpot || w.findRootSpot(this.pid, main.x, main.y, 8);
    else if (BUILDINGS[kind].role === 'hq') spot = this.expansionSpot(kind);
    else if (BUILDINGS[kind].role === 'defense' || BUILDINGS[kind].role === 'special') {
      const front = this.frontPoint(main, 5);
      spot = this.findSpot(kind, front.x, front.y);
    } else spot = this.findSpot(kind, main.x, main.y);
    this.rootSpot = null;
    if (!spot) return false;
    const cx = (spot.tx + BUILDINGS[kind].size / 2) * TILE, cy = (spot.ty + BUILDINGS[kind].size / 2) * TILE;
    let builder = null, bd = Infinity;
    for (const u of workers) {
      if (u.order && u.order.type === 'build') continue;
      const d = dist(u.x, u.y, cx, cy) + (u.carry ? 200 : 0) + (u.carryCorpse ? 200 : 0);
      if (d < bd) { bd = d; builder = u; }
    }
    const r = w.place(this.pid, kind, spot.tx, spot.ty, builder ? [builder] : []);
    return typeof r !== 'string';
  }

  frontPoint(from, tiles) {
    const map = this.w.map;
    const cx = map.pxW / 2, cy = map.pxH / 2;
    const d = dist(from.x, from.y, cx, cy) || 1;
    return { x: from.x + ((cx - from.x) / d) * tiles * TILE, y: from.y + ((cy - from.y) / d) * tiles * TILE };
  }

  marginOk(tx, ty, s) {
    const map = this.w.map;
    for (let y = ty - 1; y <= ty + s; y++) {
      for (let x = tx - 1; x <= tx + s; x++) {
        if (x >= tx && x < tx + s && y >= ty && y < ty + s) continue;
        if (!map.inside(x, y)) continue;
        if (map.block[y * map.w + x] & (BLOCK_BUILDING | BLOCK_RESOURCE)) return false;
      }
    }
    return true;
  }

  nearResource(tx, ty, s, m) {
    for (const n of this.w.resources) {
      if (n.dead) continue;
      if (n.tx >= tx - m && n.tx < tx + s + m && n.ty >= ty - m && n.ty < ty + s + m) return true;
    }
    return false;
  }

  findSpot(kind, x, y) {
    const w = this.w;
    const s = BUILDINGS[kind].size;
    const ax = Math.floor(x / TILE) - Math.floor(s / 2), ay = Math.floor(y / TILE) - Math.floor(s / 2);
    const main = this.ctx.main;
    let field = null, fd = Infinity;
    for (const f of w.fields) {
      const d = dist(f.cx * TILE, f.cy * TILE, main.x, main.y);
      if (d < fd) { fd = d; field = f; }
    }
    for (let r = 2; r <= 14; r++) {
      let best = null, bestScore = -Infinity;
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          const tx = ax + dx, ty = ay + dy;
          if (!w.canPlace(this.pid, kind, tx, ty)) continue;
          if (!this.marginOk(tx, ty, s)) continue;
          if (this.nearResource(tx, ty, s, 2)) continue;
          const px = (tx + s / 2) * TILE, py = (ty + s / 2) * TILE;
          let score = w.rand() * 20;
          if (field) score += dist(px, py, (field.cx + 0.5) * TILE, (field.cy + 0.5) * TILE) / TILE * 3;
          if (score > bestScore) { bestScore = score; best = { tx, ty }; }
        }
      }
      if (best) return best;
    }
    return null;
  }

  expansionSpot(kind) {
    const w = this.w;
    const main = this.ctx.main;
    const fields = w.fields
      .map((f) => {
        const cx = (f.cx + 0.5) * TILE, cy = (f.cy + 0.5) * TILE;
        let amount = 0;
        for (const n of w.resources) if (!n.dead && dist(n.x, n.y, cx, cy) < TILE * 6) amount += n.amount;
        const taken = w.buildings.some((b) => !b.dead && dist(b.x, b.y, cx, cy) < TILE * 9);
        return { f, cx, cy, amount, taken, d: dist(cx, cy, main.x, main.y) };
      })
      .filter((o) => !o.taken && o.amount > 1500)
      .sort((a, b) => a.d - b.d);
    for (const o of fields) {
      const fx = Math.round(o.f.cx), fy = Math.round(o.f.cy);
      for (let r = 0; r <= 4; r++) {
        for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          const tx = fx - 1 + dx, ty = fy - 1 + dy;
          if (w.canPlace(this.pid, kind, tx, ty) && this.marginOk(tx, ty, 3) && !this.nearResource(tx, ty, 3, 1)) return { tx, ty };
        }
      }
    }
    return null;
  }

  pickUnit(b) {
    const w = this.w;
    let enemyTotal = 0, enemyArmored = 0, enemyInfected = 0;
    for (const u of w.units) {
      if (u.dead || u.owner === this.pid) continue;
      enemyTotal++;
      if (u.def.armor === 'armored') enemyArmored++;
      if (u.def.faction === 'infected') enemyInfected++;
    }
    const arm = enemyTotal ? enemyArmored / enemyTotal : 0.2;
    const inf = enemyTotal ? enemyInfected / enemyTotal : w.players.some((q) => q.id !== this.pid && q.faction === 'infected') ? 0.8 : 0;
    const weights = {};
    for (const k of b.def.trains) {
      if (!w.reqMet(this.pid, k)) continue;
      const ud = UNITS[k];
      if (ud.limit && w.countKind(this.pid, k) >= (this.level === 'hard' ? ud.limit : 1)) continue;
      weights[k] = {
        rifleman: 1, flamer: 0.25 + inf * 1.1, rocketeer: 0.3 + arm * 2,
        apc: 0.45, tank: 1, artillery: w.countKind(this.pid, 'artillery') < 3 ? 0.4 : 0,
        walker: 0.5, leaper: 0.8, spitter: 0.6 + arm * 1.5, bloater: 0.35,
        brute: 1, queen: 3,
      }[k] ?? 0.5;
    }
    const keys = Object.keys(weights);
    const sum = keys.reduce((s, k) => s + weights[k], 0);
    if (!sum) return null;
    let r = w.rand() * sum;
    for (const k of keys) { r -= weights[k]; if (r <= 0) return k; }
    return keys[keys.length - 1];
  }

  produce(plan) {
    const w = this.w, p = this.p;
    const reserve = plan ? BUILDINGS[plan].cost * 0.7 : 0;
    for (const b of this.ctx.blds) {
      if (!b.built || !b.def.trains || b.def.role === 'hq' || b.queue.length >= 2) continue;
      const k = this.pickUnit(b);
      if (!k) continue;
      const ud = UNITS[k];
      if (p.res - ud.cost < reserve) continue;
      if (p.supplyUsed + ud.supply > p.supplyCap) continue;
      w.train(b, k);
    }
  }

  pickTarget(x, y) {
    let best = null, bd = Infinity;
    for (const b of this.w.buildings) {
      if (b.dead || b.owner === this.pid || b.owner < 0) continue;
      const d = dist(x, y, b.x, b.y);
      if (d < bd) { bd = d; best = b; }
    }
    return best;
  }

  military() {
    const w = this.w;
    const { army, blds, main } = this.ctx;
    if (!army.length) return;
    // threat: enemies near any of our buildings
    let threat = null, td = Infinity;
    for (const u of w.units) {
      if (u.dead || u.owner === this.pid) continue;
      for (const b of blds) {
        const d = dist(u.x, u.y, b.x, b.y);
        if (d < TILE * 11 && d < td) { td = d; threat = u; }
      }
    }
    if (threat) {
      const defenders = this.attacking ? army.filter((u) => dist(u.x, u.y, main.x, main.y) < TILE * 22) : army;
      const idle = defenders.filter((u) => !u.order || u.order.type !== 'amove' || dist(u.order.x, u.order.y, threat.x, threat.y) > TILE * 4);
      if (idle.length) w.cmdMove(idle, threat.x, threat.y, true);
      return;
    }
    const value = army.reduce((s, u) => s + u.def.supply, 0);
    const cx = army.reduce((s, u) => s + u.x, 0) / army.length;
    const cy = army.reduce((s, u) => s + u.y, 0) / army.length;
    if (!this.attacking && value >= this.wave) {
      const t = this.pickTarget(cx, cy);
      if (t) {
        this.attacking = true;
        this.wave += this.cfg.waveGrow;
        w.cmdMove(army, t.x, t.y, true);
      }
      return;
    }
    if (this.attacking) {
      if (value < Math.max(4, this.wave * 0.3)) {
        this.attacking = false;
        const rally = this.frontPoint(main, 5);
        w.cmdMove(army, rally.x, rally.y);
        return;
      }
      const idle = army.filter((u) => !u.order && !u.target);
      if (idle.length) {
        const t = this.pickTarget(idle[0].x, idle[0].y);
        if (t) w.cmdMove(idle, t.x, t.y, true);
      }
      return;
    }
    const rally = this.frontPoint(main, 5);
    const far = army.filter((u) => !u.order && !u.target && dist(u.x, u.y, rally.x, rally.y) > TILE * 6);
    if (far.length) w.cmdMove(far, rally.x, rally.y);
  }
}
