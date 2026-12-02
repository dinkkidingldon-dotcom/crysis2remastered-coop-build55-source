// Headless AI-vs-AI matches: checks the simulation runs without errors and reports balance.
// Usage: node scripts/sim.mjs [games=6] [size=64] [level=normal] [maxMinutes=25]
import { World } from '../src/world.js';
import { AI } from '../src/ai.js';
import { TICK } from '../src/config.js';

const games = Number(process.argv[2] || 6);
const size = Number(process.argv[3] || 64);
const level = process.argv[4] || 'normal';
const maxMin = Number(process.argv[5] || 25);

const pairs = process.env.PAIR ? [process.env.PAIR.split(',')] : process.env.MIXED ? [['humans', 'infected'], ['infected', 'humans']] : [['humans', 'infected'], ['infected', 'humans'], ['humans', 'humans'], ['infected', 'infected']];
const tally = {};
let totalTicks = 0, totalMs = 0;

for (let g = 0; g < games; g++) {
  const pair = pairs[g % pairs.length];
  const seed = 1000 + g * 7919;
  const world = new World({ seed, size, viewer: -1, players: pair.map((f) => ({ faction: f, ai: level })) });
  world.ais = world.players.map((p) => new AI(world, p.id, level));
  const t0 = performance.now();
  let ticks = 0;
  let peakUnits = 0;
  while (!world.result && world.time < maxMin * 60) {
    world.tick(TICK);
    world.events.length = 0;
    ticks++;
    if (world.units.length > peakUnits) peakUnits = world.units.length;
  }
  const ms = performance.now() - t0;
  totalTicks += ticks; totalMs += ms;
  const alive = world.players.filter((p) => p.alive);
  const winner = alive.length === 1 ? alive[0] : null;
  const key = pair.join(' vs ');
  tally[key] = tally[key] || { p0: 0, p1: 0, draw: 0 };
  if (!winner) tally[key].draw++; else tally[key][winner.id === 0 ? 'p0' : 'p1']++;
  const stats = world.players.map((p) => `${p.faction}[res ${Math.round(p.res)} mined ${Math.round(p.stats.mined)} built ${p.stats.built} lost ${p.stats.lost} kills ${p.stats.kills} raised ${p.stats.raised} bld ${world.buildings.filter((b) => b.owner === p.id).length}]`);
  console.log(`#${g} ${key} seed ${seed}: ${winner ? 'winner P' + winner.id + ' ' + winner.faction : 'no winner'} at ${(world.time / 60).toFixed(1)} min, peak units ${peakUnits}, ${(ms / ticks).toFixed(2)} ms/tick`);
  console.log('    ' + stats.join('\n    '));
}
console.log('\nTally:', JSON.stringify(tally));
console.log(`Average ${(totalMs / totalTicks).toFixed(3)} ms per tick`);
