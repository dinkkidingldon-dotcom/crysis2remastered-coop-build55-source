// Computer opponent. Works for any faction through building roles. Omniscient (no fog), handicapped by think rate and income.
import { TILE, UNITS, BUILDINGS, FACTIONS, DIFFICULTY, MAX_SUPPLY, batchCost, batchSupply } from './config.js';
import { BLOCK_BUILDING } from './map.js';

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
    const army = units.filter((u) => u.def.role !== 'worker' && u.def.role !== 'harvester');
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
    const { workers, hqs, blds, units } = this.ctx;
    const w = this.w;
    const humans = this.p.faction === 'humans';
    const builtHq = hqs.filter((b) => b.built);
    if (!humans) {
      for (const u of workers) {
        if (u.order) continue;
        let c = null;
        for (const b of blds) {
          c = w.nearestCorpse(b.x, b.y, TILE * 14);
          if (c) break;
        }
        if (c) u.order = { type: 'collect', corpse: c, t: 0, lastX: c.x, lastY: c.y };
      }
    }
    // engineers only build; harvesters do the mining
    const target = humans ? (this.level === 'easy' ? 3 : 4) : Math.min(4 + builtHq.length * 2, 10);
    const queued = builtHq.reduce((s, h) => s + h.queue.length, 0);
    if (workers.length + queued < target) {
      const h = builtHq.find((b) => b.queue.length === 0);
      if (h && this.p.res >= UNITS[this.F.worker].cost) w.train(h, this.F.worker);
    }
    if (humans) {
      // harvesters: a few per plant, ordered at the plant itself
      const plants = blds.filter((b) => b.def.refinery && b.built);
      const per = this.level === 'easy' ? 1 : this.level === 'normal' ? 2 : 3;
      let have = units.filter((u) => u.def.role === 'harvester').length;
      for (const b of blds) for (const q of b.queue) if (q.kind === 'harvester') have++;
      if (have < plants.length * per) {
        const b = plants.find((x) => x.queue.length === 0);
        if (b && this.p.res >= UNITS.harvester.cost) w.train(b, 'harvester');
      }
    }
  }

  planBuild() {
    const w = this.w, p = this.p, t = w.time;
    const K = this.kinds;
    const humans = p.faction === 'humans';
    const { workers, hqs } = this.ctx;
    const prod = this.ctx.blds.filter((b) => b.def.trains && b.def.role !== 'hq').length;
    if (humans && !this.count('refinery')) return this.refinerySpot() ? 'refinery' : null;
    if (p.supplyCap < MAX_SUPPLY && p.supplyCap - p.supplyUsed < 3 + prod * 2 && !this.pending(K.supply)) return K.supply;
    if (humans && !this.pending('refinery') && t > 200 && p.res > 350 && this.count('refinery') < 1 + Math.min(3, Math.floor(t / 280)) && this.refinerySpot()) return 'refinery';
    if (!humans) {
      // roots grow straight on green zones and spread the web: first around the nests, then out to
      // the nearest zones nobody else holds
      const rootsBuilding = this.pending('root');
      if (!rootsBuilding && this.count('root') < Math.min(12, 3 + hqs.length * 2 + Math.floor(t / 180))) {
        for (const h of hqs) {
          if (!h.built) continue;
          const spot = w.findRootSpot(this.pid, h.x, h.y, 8);
          if (spot) { this.rootSpot = spot; return 'root'; }
        }
        const main = this.ctx.main;
        const near = w.fields
          .filter((f) => f.total > 1200 && dist((f.cx + 0.5) * TILE, (f.cy + 0.5) * TILE, main.x, main.y) < TILE * 30)
          .filter((f) => !w.buildings.some((b) => !b.dead && b.owner !== this.pid && dist(b.x, b.y, (f.cx + 0.5) * TILE, (f.cy + 0.5) * TILE) < TILE * 9))
          .sort((a, b) => dist(a.cx, a.cy, main.x / TILE, main.y / TILE) - dist(b.cx, b.cy, main.x / TILE, main.y / TILE));
        for (const f of near.slice(0, 3)) {
          const spot = w.findRootSpot(this.pid, (f.cx + 0.5) * TILE, (f.cy + 0.5) * TILE, 5);
          if (spot) { this.rootSpot = spot; return 'root'; }
        }
      }
    }
    if (!this.count(K.barracks) && ((humans ? this.count('refinery', true) > 0 : t > 55) || t > 70)) return K.barracks;
    const early = this.level === 'hard' ? 110 : this.level === 'normal' ? 150 : 220;
    if (this.count(K.barracks, true) && !this.count(K.factory) && t > early) return K.factory;
    const enemyInfected = w.players.some((q) => q.alive && q.id !== this.pid && q.faction === 'infected');
    if (humans && enemyInfected && this.count(K.factory, true) && !this.count('purifier') && t > 300) return 'purifier';
    if (this.count(K.defense) < this.cfg.turrets && this.count(K.barracks, true) && t > 200 && !this.pending(K.defense)) return K.defense;
    if (this.count(K.barracks) < 2 && t > 330 && p.res > 300) return K.barracks;
    if (this.level !== 'easy' && this.count(K.factory) < 2 && t > 520 && p.res > 450) return K.factory;
    if (K.air && this.count(K.factory, true) && !this.count(K.air) && t > (this.level === 'hard' ? 300 : this.level === 'normal' ? 380 : 520) && p.res > BUILDINGS[K.air].cost) return K.air;
    // turrets that shoot up when the enemy flies
    const enemyAir = w.units.some((u) => !u.dead && u.owner !== this.pid && u.def.air && w.isEnemy(this.pid, u.owner));
    if (enemyAir && this.count(K.defense) < this.cfg.turrets + 2 && this.count(K.barracks, true) && !this.pending(K.defense) && p.res > BUILDINGS[K.defense].cost + 100) return K.defense;
    // the Weave spreads to new green zones with more nests (their web carries the roots)
    if (!humans && hqs.length < 3 && t > 240 && !this.pending(K.hq) && p.res > BUILDINGS[K.hq].cost + 50) {
      const main = this.ctx.main;
      const left = w.fieldNear(main.x, main.y, TILE * 12).total;
      if (left < 2500 || t > 600 + hqs.length * 300) return K.hq;
    }
    return null;
  }

  build(kind) {
    const w = this.w;
    const { main, workers } = this.ctx;
    let spot = null;
    if (kind === 'root') spot = this.rootSpot || w.findRootSpot(this.pid, main.x, main.y, 8);
    else if (kind === 'refinery') spot = this.refinerySpot();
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
      const d = dist(u.x, u.y, cx, cy) + (u.carryCorpse ? 200 : 0);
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
        if (map.block[y * map.w + x] & BLOCK_BUILDING) return false;
      }
    }
    return true;
  }

  // keep ordinary buildings a little off the green zones so harvesters can get in
  nearResource(tx, ty, s, m) {
    const map = this.w.map;
    for (let y = ty - m; y < ty + s + m; y++) for (let x = tx - m; x < tx + s + m; x++) {
      if (map.inside(x, y) && map.fieldId[y * map.w + x] >= 0) return true;
    }
    return false;
  }

  // a plant beside a rich green zone: our own zones first, nearest to the base; the plant stands
  // on the edge (or just off the zone) so the harvesters keep the virit
  refinerySpot() {
    const w = this.w, map = w.map, main = this.ctx.main;
    const s = BUILDINGS.refinery.size;
    const plants = this.ctx.blds.filter((b) => b.def.refinery);
    const fields = w.fields
      .filter((f) => f.total > 2000)
      .map((f) => {
        const cx = (f.cx + 0.5) * TILE, cy = (f.cy + 0.5) * TILE;
        const mine = plants.filter((b) => dist(b.x, b.y, cx, cy) < TILE * 9).length;
        const enemy = w.buildings.some((b) => !b.dead && b.owner !== this.pid && dist(b.x, b.y, cx, cy) < TILE * 9);
        return { f, cx, cy, score: dist(cx, cy, main.x, main.y) + mine * TILE * 60 + (enemy ? TILE * 40 : 0) };
      })
      .sort((a, b) => a.score - b.score);
    for (const o of fields.slice(0, 3)) {
      let best = null, bs = Infinity;
      const seen = new Set();
      for (const i of o.f.tiles) {
        const fx = i % map.w, fy = Math.floor(i / map.w);
        for (let dy = -s - 1; dy <= 1; dy++) for (let dx = -s - 1; dx <= 1; dx++) {
          const tx = fx + dx, ty = fy + dy, k = ty * map.w + tx;
          if (seen.has(k)) continue;
          seen.add(k);
          if (!w.canPlace(this.pid, 'refinery', tx, ty)) continue;
          let on = 0;
          for (let y = ty; y < ty + s; y++) for (let x = tx; x < tx + s; x++) if (map.fieldId[y * map.w + x] >= 0) on++;
          const sc = dist((tx + s / 2) * TILE, (ty + s / 2) * TILE, main.x, main.y) / TILE * 0.4 + on * 1.5;
          if (sc < bs) { bs = sc; best = { tx, ty }; }
        }
      }
      if (best) return best;
    }
    return null;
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
        const taken = w.buildings.some((b) => !b.dead && dist(b.x, b.y, cx, cy) < TILE * 9);
        return { f, cx, cy, amount: f.total, taken, d: dist(cx, cy, main.x, main.y) };
      })
      .filter((o) => !o.taken && o.amount > 1500)
      .sort((a, b) => a.d - b.d);
    for (const o of fields) {
      const fx = Math.round(o.f.cx), fy = Math.round(o.f.cy);
      for (let r = 3; r <= 9; r++) {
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
    let enemyTotal = 0, enemyArmored = 0, enemyInfected = 0, enemyAir = 0;
    for (const u of w.units) {
      if (u.dead || u.owner === this.pid) continue;
      enemyTotal++;
      if (u.def.armor === 'armored') enemyArmored++;
      if (u.def.faction === 'infected') enemyInfected++;
      if (u.def.air) enemyAir++;
    }
    const arm = enemyTotal ? enemyArmored / enemyTotal : 0.2;
    // enemy aircraft: lean on the troops that can shoot up
    const air = enemyTotal ? enemyAir / enemyTotal : 0;
    const inf = enemyTotal ? enemyInfected / enemyTotal : w.players.some((q) => q.id !== this.pid && q.faction === 'infected') ? 0.8 : 0;
    const weights = {};
    for (const k of b.def.trains) {
      if (!w.reqMet(this.pid, k)) continue;
      const ud = UNITS[k];
      if (ud.limit && w.countKind(this.pid, k) >= (this.level === 'hard' ? ud.limit : 1)) continue;
      weights[k] = {
        rifleman: 1 + air, flamer: (0.25 + inf * 1.1) * (1 - air), rocketeer: 0.3 + arm * 2 + air * 3,
        apc: 0.45 + air * 1.5, tank: 1 * (1 - air * 0.6), artillery: w.countKind(this.pid, 'artillery') < 3 ? 0.4 * (1 - air) : 0, harvester: 0,
        walker: 0.5 * (1 - air), leaper: 0.8 * (1 - air), spitter: 0.6 + arm * 1.5 + air * 3, bloater: 0.35 * (1 - air),
        brute: 1 * (1 - air * 0.6), queen: 3, gunship: 1, stinger: 1,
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
      if (!b.built || !b.def.trains || b.def.role === 'hq' || b.def.role === 'eco' || b.queue.length >= 2) continue;
      const k = this.pickUnit(b);
      if (!k) continue;
      if (p.res - batchCost(k) < reserve) continue;
      if (p.supplyUsed + batchSupply(k) > p.supplyCap) continue;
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
