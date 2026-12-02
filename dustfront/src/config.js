// Static game data: tiles, teams, weapons, units, buildings.
// Distances in tile units unless a name says "px".

export const TILE = 32;
export const TICK = 1 / 60;
export const MAX_SUPPLY = 100;

export const TEAMS = [
  { main: '#3d8bff', dark: '#1d4c9c', light: '#a9cbff', dot: '#5aa0ff' },
  { main: '#ff5d45', dark: '#9c2a1b', light: '#ffb3a6', dot: '#ff6b55' },
  { main: '#3fd46a', dark: '#17783a', light: '#a8f5bf', dot: '#4ee67a' },
  { main: '#b56bff', dark: '#5e2b99', light: '#dcbaff', dot: '#c37fff' },
];

export const CRYSTAL = { main: '#5ef2d0', dark: '#14806b', light: '#d4fff4' };

// mult: damage multiplier by target armor class
export const WEAPONS = {
  claw: { dmg: 5, cd: 1.0, range: 0.35, kind: 'melee', mult: { light: 1, armored: 0.5, building: 0.5 }, sfx: 'click' },
  rifle: { dmg: 7, cd: 0.8, range: 4.5, kind: 'hitscan', mult: { light: 1, armored: 0.45, building: 0.5 }, sfx: 'rifle', tracer: '#fff2b0' },
  rocket: { dmg: 24, cd: 2.0, range: 5.5, kind: 'missile', speed: 9, mult: { light: 0.5, armored: 1.6, building: 1.1 }, sfx: 'rocket' },
  mg: { dmg: 5, cd: 0.35, range: 4.5, kind: 'hitscan', mult: { light: 1.25, armored: 0.35, building: 0.35 }, sfx: 'mg', tracer: '#ffe680' },
  cannon: { dmg: 30, cd: 1.8, range: 5.5, kind: 'shell', speed: 16, splash: 0.6, mult: { light: 0.65, armored: 1.25, building: 1.2 }, sfx: 'cannon' },
  howitzer: { dmg: 42, cd: 4.2, range: 10, minRange: 2.5, kind: 'arc', speed: 7, splash: 1.3, mult: { light: 1.1, armored: 0.8, building: 1.6 }, sfx: 'artillery' },
  turret: { dmg: 16, cd: 1.0, range: 7, kind: 'shell', speed: 18, splash: 0.35, mult: { light: 1, armored: 1, building: 0.8 }, sfx: 'cannon' },
};

export const UNITS = {
  worker: { cost: 50, supply: 1, time: 12, hp: 60, speed: 2.7, radius: 0.3, sight: 6, armor: 'light', weapon: 'claw', from: 'hq', turn: 12 },
  trooper: { cost: 60, supply: 1, time: 14, hp: 85, speed: 2.4, radius: 0.28, sight: 7, armor: 'light', weapon: 'rifle', from: 'barracks', turn: 14 },
  rocketeer: { cost: 90, supply: 1, time: 17, hp: 70, speed: 2.2, radius: 0.28, sight: 7, armor: 'light', weapon: 'rocket', from: 'barracks', turn: 14 },
  buggy: { cost: 100, supply: 2, time: 18, hp: 140, speed: 4.4, radius: 0.42, sight: 8, armor: 'light', weapon: 'mg', from: 'factory', vehicle: true, turret: true, turn: 6 },
  tank: { cost: 200, supply: 3, time: 28, hp: 380, speed: 2.0, radius: 0.52, sight: 7, armor: 'armored', weapon: 'cannon', from: 'factory', vehicle: true, turret: true, turn: 3 },
  artillery: { cost: 225, supply: 3, time: 32, hp: 150, speed: 1.7, radius: 0.52, sight: 8, armor: 'armored', weapon: 'howitzer', from: 'factory', vehicle: true, turn: 2.5 },
};

export const BUILDINGS = {
  hq: { cost: 400, time: 60, hp: 1500, size: 3, sight: 7, supply: 10, trains: ['worker'], dropoff: true },
  depot: { cost: 100, time: 20, hp: 450, size: 2, sight: 5, supply: 8 },
  barracks: { cost: 150, time: 35, hp: 850, size: 3, sight: 6, trains: ['trooper', 'rocketeer'] },
  factory: { cost: 200, time: 45, hp: 1100, size: 3, sight: 6, trains: ['buggy', 'tank', 'artillery'], req: 'barracks' },
  turret: { cost: 125, time: 25, hp: 500, size: 2, sight: 8, weapon: 'turret', req: 'barracks' },
};

export const BUILD_ORDER = ['depot', 'barracks', 'factory', 'turret', 'hq'];

export const DIFFICULTY = {
  easy: { think: 2.2, income: 0.8, maxWorkers: 12, wave: 7, waveGrow: 2, turrets: 0, aggression: 0.7 },
  normal: { think: 1.1, income: 1.0, maxWorkers: 18, wave: 9, waveGrow: 3, turrets: 1, aggression: 1 },
  hard: { think: 0.55, income: 1.3, maxWorkers: 22, wave: 10, waveGrow: 4, turrets: 2, aggression: 1.3 },
};

export const MAP_SIZES = { small: 48, medium: 64, large: 80 };
