// Static game data. Distances are in tiles, speeds in tiles per second, times in seconds.

export const TILE = 32;
export const TICK = 1 / 60;
export const MAX_SUPPLY = 100;

// Player colours. Humans wear bright red (then orange, yellow, white for extra human players);
// the Weave takes cold colours. Purple is reserved for virit and the Weave itself.
export const SLOT_COLORS = [
  { main: '#ff1e1e', dark: '#8a0c0c', light: '#ffaaa0' },
  { main: '#ff8a14', dark: '#8a4306', light: '#ffd09a' },
  { main: '#ffd51c', dark: '#8a6f06', light: '#fff0a0' },
  { main: '#e8e8e8', dark: '#6a6a6a', light: '#ffffff' },
  { main: '#3d8bff', dark: '#173f86', light: '#a9cbff' },
  { main: '#2fe0c8', dark: '#0f6e62', light: '#a6f5ea' },
  { main: '#8cff3a', dark: '#3f7a10', light: '#d4ffaa' },
  { main: '#ff5ac8', dark: '#85195e', light: '#ffb3e6' },
];
export const FACTION_COLORS = { humans: [0, 1, 2, 3], infected: [4, 5, 6, 7] };

export const VIRIT = { main: '#b56cff', dark: '#45197a', light: '#f0dcff' };
export const WEB = { base: '#3a1d44', vein: '#a347c8', glow: '#d27cff' };

// aa: damage factor against aircraft, used instead of the armour factor. A weapon without it cannot
// shoot at aircraft (melee, flame, tank and artillery shells).
export const WEAPONS = {
  // humans
  pistol: { dmg: 4, cd: 1.0, range: 2.5, kind: 'hitscan', aa: 0.5, mult: { light: 1, armored: 0.4, building: 0.4 }, sfx: 'pistol', tracer: '#fff2b0' },
  rifle: { dmg: 8, cd: 0.8, range: 4.5, kind: 'hitscan', aa: 0.8, mult: { light: 1, armored: 0.45, building: 0.5 }, sfx: 'rifle', tracer: '#fff2b0' },
  flame: { dmg: 4.2, cd: 0.2, range: 2.6, kind: 'flame', cone: 0.5, mult: { light: 1.35, armored: 0.55, building: 0.6 }, sfx: 'flame', burns: true },
  rocket: { dmg: 24, cd: 2.0, range: 5.5, kind: 'missile', speed: 9, aa: 1.5, mult: { light: 0.5, armored: 1.6, building: 1.1 }, sfx: 'rocket' },
  mg: { dmg: 5, cd: 0.35, range: 4.5, kind: 'hitscan', aa: 1.2, mult: { light: 1.25, armored: 0.35, building: 0.35 }, sfx: 'mg', tracer: '#ffe680' },
  cannon: { dmg: 30, cd: 1.8, range: 5.5, kind: 'shell', speed: 16, splash: 0.6, mult: { light: 0.65, armored: 1.25, building: 1.2 }, sfx: 'cannon' },
  howitzer: { dmg: 42, cd: 4.2, range: 10, minRange: 2.5, kind: 'arc', speed: 7, splash: 1.3, mult: { light: 1.1, armored: 0.8, building: 1.6 }, sfx: 'artillery' },
  heliRockets: { dmg: 16, cd: 1.0, range: 5.5, kind: 'missile', speed: 12, aa: 1.0, mult: { light: 0.9, armored: 1.3, building: 1.0 }, sfx: 'rocket' },
  bunker: { dmg: 16, cd: 1.0, range: 7, kind: 'shell', speed: 18, splash: 0.35, aa: 0.7, mult: { light: 1, armored: 1, building: 0.8 }, sfx: 'cannon' },
  // infected
  claw: { dmg: 4, cd: 1.0, range: 0.3, kind: 'melee', mult: { light: 1, armored: 0.5, building: 0.5 }, sfx: 'bite' },
  bite: { dmg: 7, cd: 1.1, range: 0.35, kind: 'melee', mult: { light: 1, armored: 0.6, building: 0.8 }, sfx: 'bite' },
  slash: { dmg: 9, cd: 0.6, range: 0.35, kind: 'melee', mult: { light: 1.1, armored: 0.5, building: 0.5 }, sfx: 'bite' },
  acid: { dmg: 14, cd: 1.6, range: 5, kind: 'glob', speed: 8, splash: 0.4, aa: 1.1, mult: { light: 0.8, armored: 1.4, building: 1.0 }, sfx: 'spit', color: '#9cff5a' },
  burst: { dmg: 70, cd: 1, range: 0.4, kind: 'suicide', splash: 1.6, mult: { light: 1, armored: 0.8, building: 2.0 }, sfx: 'burst' },
  smash: { dmg: 34, cd: 1.5, range: 0.45, kind: 'melee', splash: 0.7, mult: { light: 1, armored: 1, building: 1.2 }, sfx: 'smash' },
  spore: { dmg: 20, cd: 2.0, range: 6, kind: 'glob', speed: 7, splash: 1.0, aa: 0.9, mult: { light: 1, armored: 0.9, building: 1 }, sfx: 'spit', color: '#d27cff' },
  sting: { dmg: 10, cd: 0.9, range: 1.8, kind: 'glob', speed: 11, splash: 0.25, aa: 1.0, mult: { light: 1.1, armored: 0.8, building: 0.9 }, sfx: 'spit', color: '#9cff5a' },
  sporeTower: { dmg: 14, cd: 1.3, range: 6.5, kind: 'glob', speed: 9, splash: 0.3, slow: 0.35, aa: 1.3, mult: { light: 1, armored: 1, building: 0.8 }, sfx: 'spit', color: '#d27cff' },
};

// role: worker units construct (and, for the Weave, gather corpses); harvesters mine the green zones.
// organic: leaves a corpse. human: corpse can rise as a walker.
// squad: infantry is recruited as a squad of this many; cost and supply are per soldier, time is for
// the whole squad. Workers, brutes, queens and vehicles come one at a time.
export const UNITS = {
  engineer: { faction: 'humans', role: 'worker', cost: 50, supply: 1, time: 12, hp: 60, speed: 2.6, radius: 0.3, sight: 6, armor: 'light', weapon: 'pistol', from: 'hq', organic: true, human: true },
  rifleman: { faction: 'humans', cost: 60, supply: 1, squad: 4, time: 30, hp: 90, speed: 2.4, radius: 0.28, sight: 7, armor: 'light', weapon: 'rifle', from: 'barracks', organic: true, human: true },
  flamer: { faction: 'humans', cost: 80, supply: 1, squad: 3, time: 26, hp: 110, speed: 2.3, radius: 0.3, sight: 6, armor: 'light', weapon: 'flame', from: 'barracks', organic: true, human: true },
  rocketeer: { faction: 'humans', cost: 90, supply: 1, squad: 3, time: 28, hp: 70, speed: 2.2, radius: 0.28, sight: 7, armor: 'light', weapon: 'rocket', from: 'barracks', organic: true, human: true },
  harvester: { faction: 'humans', role: 'harvester', cost: 150, supply: 2, time: 20, hp: 420, speed: 1.9, radius: 0.5, sight: 5, armor: 'armored', from: 'refinery', vehicle: true, turn: 2.6, cap: 100 },
  apc: { faction: 'humans', cost: 100, supply: 2, time: 18, hp: 150, speed: 4.2, radius: 0.42, sight: 8, armor: 'light', weapon: 'mg', from: 'factory', vehicle: true, turret: true, turn: 6 },
  tank: { faction: 'humans', cost: 200, supply: 3, time: 28, hp: 380, speed: 2.0, radius: 0.52, sight: 7, armor: 'armored', weapon: 'cannon', from: 'factory', vehicle: true, turret: true, turn: 3 },
  artillery: { faction: 'humans', cost: 225, supply: 3, time: 32, hp: 150, speed: 1.7, radius: 0.52, sight: 8, armor: 'armored', weapon: 'howitzer', from: 'factory', vehicle: true, turn: 2.5 },
  // aircraft: air = flight height in tiles. They fly straight over everything and only anti-air weapons reach them
  gunship: { faction: 'humans', cost: 300, supply: 3, time: 30, hp: 320, speed: 4.0, radius: 0.55, sight: 9, armor: 'armored', weapon: 'heliRockets', from: 'helipad', vehicle: true, air: 1.6, turn: 3.2 },

  scavenger: { faction: 'infected', role: 'worker', cost: 40, supply: 1, time: 10, hp: 55, speed: 2.8, radius: 0.3, sight: 6, armor: 'light', weapon: 'claw', from: 'nest', organic: true },
  walker: { faction: 'infected', cost: 40, supply: 1, squad: 5, time: 24, hp: 70, speed: 1.7, radius: 0.28, sight: 5, armor: 'light', weapon: 'bite', from: 'incubator', organic: true },
  leaper: { faction: 'infected', cost: 60, supply: 1, squad: 3, time: 20, hp: 65, speed: 4.0, radius: 0.28, sight: 7, armor: 'light', weapon: 'slash', from: 'incubator', organic: true, leap: true },
  spitter: { faction: 'infected', cost: 75, supply: 1, squad: 3, time: 24, hp: 75, speed: 2.2, radius: 0.3, sight: 7, armor: 'light', weapon: 'acid', from: 'incubator', organic: true },
  bloater: { faction: 'infected', cost: 60, supply: 1, squad: 2, time: 16, hp: 95, speed: 1.9, radius: 0.36, sight: 5, armor: 'light', weapon: 'burst', from: 'incubator', organic: true },
  brute: { faction: 'infected', cost: 175, supply: 3, time: 25, hp: 520, speed: 2.0, radius: 0.5, sight: 6, armor: 'armored', weapon: 'smash', from: 'womb', organic: true },
  queen: { faction: 'infected', cost: 300, supply: 4, time: 40, hp: 750, speed: 1.4, radius: 0.62, sight: 9, armor: 'armored', weapon: 'spore', from: 'womb', organic: true, queen: true, limit: 2 },
  stinger: { faction: 'infected', cost: 80, supply: 1, squad: 3, time: 26, hp: 110, speed: 5.0, radius: 0.36, sight: 8, armor: 'light', weapon: 'sting', from: 'hive', organic: true, air: 1.15 },
};

export const squadOf = (kind) => UNITS[kind].squad || 1;
export const batchCost = (kind) => UNITS[kind].cost * squadOf(kind);
export const batchSupply = (kind) => UNITS[kind].supply * squadOf(kind);

// role: hq | supply | barracks | factory | air | special | defense | eco
export const BUILDINGS = {
  hq: { faction: 'humans', role: 'hq', cost: 400, time: 60, hp: 1500, size: 3, sight: 7, supply: 10, trains: ['engineer'] },
  // extraction plant: stands anywhere (on a green zone or beside one), comes with a harvester
  // and takes its loads; harvesters drive to the nearest zone with virit left
  refinery: { faction: 'humans', role: 'eco', cost: 300, time: 30, hp: 900, size: 3, sight: 6, field: 'any', refinery: true, trains: ['harvester'], freeUnit: 'harvester' },
  generator: { faction: 'humans', role: 'supply', cost: 100, time: 20, hp: 450, size: 2, sight: 5, supply: 8 },
  barracks: { faction: 'humans', role: 'barracks', cost: 150, time: 35, hp: 850, size: 3, sight: 6, trains: ['rifleman', 'flamer', 'rocketeer'] },
  factory: { faction: 'humans', role: 'factory', cost: 200, time: 45, hp: 1100, size: 3, sight: 6, trains: ['apc', 'tank', 'artillery', 'harvester'], req: 'barracks' },
  helipad: { faction: 'humans', role: 'air', cost: 250, time: 40, hp: 900, size: 3, sight: 7, trains: ['gunship'], req: 'factory' },
  purifier: { faction: 'humans', role: 'special', cost: 150, time: 30, hp: 500, size: 2, sight: 7, purify: 6, req: 'barracks' },
  bunker: { faction: 'humans', role: 'defense', cost: 125, time: 25, hp: 600, size: 2, sight: 8, weapon: 'bunker', req: 'barracks' },

  nest: { faction: 'infected', role: 'hq', cost: 350, time: 55, hp: 1400, size: 3, sight: 7, supply: 10, trains: ['scavenger'], dropoff: true, web: 7, anywhere: true },
  node: { faction: 'infected', role: 'supply', cost: 75, time: 18, hp: 320, size: 2, sight: 6, supply: 8, web: 6 },
  // root: the Weave's plant. Grows straight on a green zone (no web needed), drinks the virit around
  // it without harvesters, builds fast, keeps its distance from other roots and spreads the web
  root: { faction: 'infected', role: 'eco', cost: 100, time: 14, hp: 300, size: 2, sight: 5, field: true, anywhere: true, spacing: 4.5, drain: 5.2, drainR: 2.6, web: 4.5 },
  incubator: { faction: 'infected', role: 'barracks', cost: 150, time: 32, hp: 800, size: 3, sight: 6, trains: ['walker', 'leaper', 'spitter', 'bloater'] },
  womb: { faction: 'infected', role: 'factory', cost: 200, time: 42, hp: 1000, size: 3, sight: 6, trains: ['brute', 'queen'], req: 'incubator' },
  hive: { faction: 'infected', role: 'air', cost: 225, time: 36, hp: 850, size: 3, sight: 7, trains: ['stinger'], req: 'womb' },
  sporetower: { faction: 'infected', role: 'defense', cost: 120, time: 24, hp: 520, size: 2, sight: 8, weapon: 'sporeTower', req: 'incubator' },
};

export const FACTIONS = {
  humans: {
    hq: 'hq', worker: 'engineer', startWorkers: 3, startRes: 500,
    builds: ['refinery', 'generator', 'barracks', 'factory', 'helipad', 'bunker', 'purifier', 'hq'],
    resource: 'virit',
  },
  infected: {
    hq: 'nest', worker: 'scavenger', startWorkers: 3, startExtra: 'root', startRes: 200,
    builds: ['node', 'root', 'incubator', 'womb', 'hive', 'sporetower', 'nest'],
    resource: 'biomass',
  },
};

export const ECON = {
  startRes: 150,
  fieldMax: 150,     // virit per green-zone tile (rich zones hold more)
  fieldRegrow: 0.12, // per tile per second, up to its maximum
  harvestRate: 22,   // virit per second a harvester scoops up
  unloadRate: 60,    // virit per second at the plant
  minTile: 12,       // tiles poorer than this are not worth a trip
  corpseHuman: 25, // biomass for a human corpse delivered to a nest
  corpseOther: 15,
  corpseLife: 45,
  riseTime: 4,
};

export const DIFFICULTY = {
  easy: { think: 2.2, income: 0.8, maxWorkers: 12, wave: 8, waveGrow: 3, turrets: 0 },
  normal: { think: 1.1, income: 1.0, maxWorkers: 16, wave: 10, waveGrow: 4, turrets: 1 },
  hard: { think: 0.6, income: 1.3, maxWorkers: 20, wave: 12, waveGrow: 5, turrets: 2 },
};

export const MAP_SIZES = { small: 48, medium: 64, large: 80 };
