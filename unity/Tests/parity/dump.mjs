// Reference data from the JavaScript version of the game, for the C# parity tests.
//   node unity/Tests/parity/dump.mjs
// Writes unity/Tests/Virit.Core.Tests/Fixtures/*.json. The C# core must reproduce all of it
// exactly (relief heights to 1e-9: they go through exp/pow, which are not bit-exact everywhere).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateMap } from '../../../virit/src/map.js';
import { makeRelief, LAND_IDS } from '../../../virit/src/relief.js';
import { World } from '../../../virit/src/world.js';
import { AI } from '../../../virit/src/ai.js';
import { TICK, TILE } from '../../../virit/src/config.js';
import { mulberry32 } from '../../../virit/src/rng.js';

const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../Virit.Core.Tests/Fixtures');
fs.mkdirSync(OUT, { recursive: true });
const write = (name, data) => {
  fs.writeFileSync(path.join(OUT, name), JSON.stringify(data));
  console.log(name, (fs.statSync(path.join(OUT, name)).size / 1024).toFixed(0), 'KB');
};

// ---- maps ----
const maps = [];
for (const seed of [1, 7, 12345, 4000000000, 271828]) for (const size of [48, 64, 80]) for (const players of size === 64 ? [2, 4] : [2]) {
  const { map, starts, fields } = generateMap({ seed, size, players });
  let hsum = 0;
  for (const h of map.height) hsum += h;
  maps.push({
    seed, size, players, n: map.w, baseR: map.baseR,
    terrain: Array.from(map.terrain).join(''),
    block: Array.from(map.block).join(''),
    fieldId: Array.from(map.fieldId),
    heightSum: hsum,
    heights: [0, 17, 333, 1000, 2047].map((i) => map.height[i]),
    corners: map.corners.map((c) => [c.x, c.y]),
    starts: starts.map((s) => [s.x, s.y, s.corner]),
    structures: map.structures.map((s) => [s.x0, s.y0, s.x1, s.y1, s.floors, s.style, s.ruin, s.seed]),
    fields: fields.map((f) => ({ id: f.id, kind: f.kind, rich: f.rich, cx: f.cx, cy: f.cy, tiles: f.tiles })),
  });
}
write('maps.json', maps);

// ---- relief ----
const reliefs = [];
for (const [seed, size] of [[3, 64], [77, 48], [4000000000, 80]]) for (const land of LAND_IDS) {
  const { map } = generateMap({ seed, size, players: 2, land });
  const r = makeRelief(map);
  const pts = [];
  const rnd = mulberry32(seed + 5);
  for (let i = 0; i < 600; i++) {
    const X = rnd() * map.w, Z = rnd() * map.w;
    const [dh, k] = r.craterAt(X, Z);
    pts.push([X, Z, r.height(X, Z), dh, k]);
  }
  reliefs.push({ seed, size, land, baseLevel: r.baseLevel, water: r.water, craters: r.craters.map((c) => [c.x, c.z, c.R]), pts });
}
write('relief.json', reliefs);

// ---- paths ----
const paths = [];
for (const [seed, size] of [[5, 64], [31, 48], [2024, 80]]) {
  const world = new World({ seed, size, viewer: -1, players: [{ faction: 'humans' }, { faction: 'infected' }] });
  const rnd = mulberry32(seed * 3 + 1);
  const qs = [];
  for (let i = 0; i < 150; i++) {
    const x = rnd() * world.map.pxW, y = rnd() * world.map.pxH, tx = rnd() * world.map.pxW, ty = rnd() * world.map.pxH;
    const radius = [6, 9.6, 13.4, 17.6][i % 4];
    const p = world.pf.find(x, y, tx, ty, radius);
    qs.push({ x, y, tx, ty, radius, path: p.map((q) => [q.x, q.y]) });
  }
  paths.push({ seed, size, queries: qs });
}
write('paths.json', paths);

// ---- whole matches, computer against computer ----
function play(spec) {
  const world = new World({ seed: spec.seed, size: spec.size, viewer: spec.viewer ?? -1, land: spec.land, rich: spec.rich, players: spec.factions.map((f) => ({ faction: f, ai: spec.level })) });
  const rand0 = world.rand;
  let calls = 0;
  world.rand = () => { calls++; return rand0(); };
  world.ais = world.players.map((p) => new AI(world, p.id, spec.level));
  const frames = [];
  let events = 0;
  const kinds = {};
  while (!world.result && world.time < spec.minutes * 60) {
    world.tick(TICK);
    events += world.events.length;
    for (const e of world.events) kinds[e.type] = (kinds[e.type] || 0) + 1;
    world.events.length = 0;
    if (world.tickN % 60 === 0) {
      let sx = 0, sy = 0, hp = 0, ang = 0;
      for (const u of world.units) { sx += u.x; sy += u.y; hp += u.hp; ang += u.angle; }
      let bhp = 0;
      for (const b of world.buildings) bhp += b.hp;
      let field = 0, web = 0;
      for (const f of world.fieldAmt) field += f;
      for (const v of world.web) web += v;
      frames.push({
        tick: world.tickN, time: world.time, nextId: world.nextId, calls, events,
        units: world.units.length, buildings: world.buildings.length, corpses: world.corpses.length, projectiles: world.projectiles.length,
        sx, sy, hp, ang, bhp, field, web,
        players: world.players.map((p) => [p.res, p.supplyUsed, p.supplyCap, p.alive ? 1 : 0, p.stats.built, p.stats.lost, p.stats.kills, p.stats.mined, p.stats.raised, p.stats.buildingsLost]),
      });
    }
  }
  return { ...spec, result: world.result, endTick: world.tickN, kinds, frames, units: world.units.map((u) => [u.id, u.kind, u.owner, u.x, u.y, u.hp]) };
}
const matches = [
  { seed: 1000, size: 64, factions: ['humans', 'infected'], level: 'normal', minutes: 30 },
  { seed: 8919, size: 48, factions: ['infected', 'humans'], level: 'hard', minutes: 30 },
  { seed: 3, size: 64, factions: ['humans', 'humans'], level: 'easy', minutes: 30 },
  { seed: 424242, size: 80, factions: ['infected', 'infected'], level: 'normal', minutes: 30 },
  { seed: 55, size: 64, factions: ['humans', 'infected', 'humans', 'infected'], level: 'hard', minutes: 30, land: 'swamp' },
  { seed: 9001, size: 48, factions: ['humans', 'infected'], level: 'normal', minutes: 12, viewer: 0, rich: 1.5 },
];
const t0 = performance.now();
write('matches.json', matches.map(play));
console.log('matches', ((performance.now() - t0) / 1000).toFixed(1), 's');
