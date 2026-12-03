// Main menu: the commander's war table. A strategic map of the Collapse Belt split into regions
// held by the City Union, the Weave or nobody; the player picks a region for the next skirmish.
// Around it: the commander profile with rank and currencies, tabs, mode buttons and a bottom bar.
// Progress (rank, tokens, tasks) lives in the settings store; currencies buy looks only.
import { t, getLang } from './i18n.js';
import { mulberry32, makeNoise, smoothstep, clamp } from './rng.js';
import { UNITS } from './config.js';

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// x, y in map units (the map is 16:9, x in 0..16, y in 0..9)
export const REGIONS = [
  { id: 'north', own: 'humans', x: 4.6, y: 1.9, size: 'medium', threat: 1, rich: 1, land: 'plateau' },
  { id: 'steel', own: 'humans', x: 2.7, y: 3.7, size: 'small', threat: 1, rich: 0, land: 'plateau' },
  { id: 'eastdome', own: 'humans', x: 9.9, y: 1.6, size: 'medium', threat: 1, rich: 1, land: 'ridge' },
  { id: 'frontier', own: 'humans', x: 12.9, y: 2.8, size: 'small', threat: 2, rich: 1, land: 'hills' },
  { id: 'rust', own: 'contested', x: 6.9, y: 3.4, size: 'medium', threat: 2, rich: 1, land: 'hills' },
  { id: 'ash', own: 'contested', x: 9.3, y: 4.3, size: 'large', threat: 2, rich: 1, land: 'plain' },
  { id: 'green', own: 'contested', x: 4.9, y: 5.4, size: 'medium', threat: 2, rich: 2, land: 'valley' },
  { id: 'ford', own: 'contested', x: 11.9, y: 5.1, size: 'medium', threat: 2, rich: 1, land: 'ford' },
  { id: 'harbor', own: 'infected', x: 2.4, y: 6.6, size: 'medium', threat: 3, rich: 1, land: 'lowland' },
  { id: 'swamps', own: 'infected', x: 7.4, y: 6.8, size: 'large', threat: 3, rich: 2, land: 'swamp' },
  { id: 'hive', own: 'infected', x: 10.3, y: 7.4, size: 'small', threat: 3, rich: 1, land: 'hive' },
  { id: 'crater', own: 'aliens', x: 13.7, y: 6.7, size: 'large', threat: 3, rich: 2, locked: true, land: 'plain' },
];
const OWN_RGB = { humans: [227, 163, 59], infected: [160, 96, 236], contested: [214, 86, 70], aliens: [63, 208, 201] };
export const RICH_K = [0.8, 1, 1.25];

// ---------------- progression ----------------
const LEVEL_XP = (n) => 300 * (n * (n - 1)) / 2; // total XP to reach level n
export const MAX_LEVEL = 10;
export function levelOf(xp) {
  let n = 1;
  while (n < MAX_LEVEL && xp >= LEVEL_XP(n + 1)) n++;
  const lo = LEVEL_XP(n), hi = LEVEL_XP(n + 1);
  return { n, frac: n >= MAX_LEVEL ? 1 : (xp - lo) / (hi - lo), next: hi - xp };
}
export const newProfile = () => ({ xp: 0, tokens: 0, signs: 0, wins: 0, losses: 0, kills: 0, mined: 0, hardWins: 0, bigWins: 0, winsHumans: 0, winsInfected: 0, claimed: [] });

const TASKS = [
  { id: 'win1', need: (p) => [p.wins, 1], reward: 40 },
  { id: 'kills', need: (p) => [p.kills, 200], reward: 80 },
  { id: 'mined', need: (p) => [p.mined, 20000], reward: 80 },
  { id: 'win5', need: (p) => [p.wins, 5], reward: 120 },
  { id: 'both', need: (p) => [(p.winsHumans > 0) + (p.winsInfected > 0), 2], reward: 100 },
  { id: 'hard', need: (p) => [p.hardWins, 1], reward: 150 },
  { id: 'big', need: (p) => [p.bigWins, 1], reward: 150 },
];
// cosmetic rewards for reaching a rank; nothing here changes a unit's numbers
const REWARDS = [[2, 'rw_emblem'], [3, 'rw_camoWaste'], [4, 'rw_ash'], [5, 'rw_frame'], [6, 'rw_camoRust'], [8, 'rw_acid'], [10, 'rw_banner']];
const CAMOS = [['camoWaste', 'humans', 300], ['camoPolar', 'humans', 300], ['camoRust', 'humans', 450], ['ash', 'infected', 300], ['acid', 'infected', 450]];

// After a match: XP and tokens for the profile. Returns what was earned.
export function awardMatch(prof, { win, kills, mined, difficulty, opponents, faction }) {
  const k = (difficulty === 'hard' ? 1.4 : difficulty === 'easy' ? 0.7 : 1) * (opponents > 1 ? 1.5 : 1);
  const before = levelOf(prof.xp).n;
  const xp = Math.round(((win ? 150 : 50) + Math.min(120, kills)) * k);
  const tokens = Math.round((win ? 50 : 15) * k);
  prof.xp += xp; prof.tokens += tokens;
  prof.kills += kills; prof.mined += Math.round(mined);
  if (win) {
    prof.wins++;
    if (difficulty === 'hard') prof.hardWins++;
    if (opponents > 1) prof.bigWins++;
    if (faction === 'humans') prof.winsHumans++; else prof.winsInfected++;
  } else prof.losses++;
  return { xp, tokens, levelUp: levelOf(prof.xp).n > before };
}

// ---------------- emblems ----------------
const EMBLEM = {
  humans: `<svg viewBox="0 0 48 48" aria-hidden="true"><path d="M24 3 42 9v14c0 11-7.6 19-18 22C13.6 42 6 34 6 23V9z" fill="#2a2418" stroke="#e3a33b" stroke-width="2.2"/><path d="M13 27a11 11 0 0 1 22 0z" fill="none" stroke="#e3a33b" stroke-width="2.4"/><path d="M14 31h20M17 35h14" stroke="#e3a33b" stroke-width="2.4" stroke-linecap="round"/><circle cx="24" cy="16" r="2.6" fill="#ffd27a"/></svg>`,
  infected: `<svg viewBox="0 0 48 48" aria-hidden="true"><circle cx="24" cy="24" r="20" fill="#1e1426" stroke="#a060ec" stroke-width="2.2"/><path d="M24 8c-3 6 3 9 0 16s-9 7-12 13M24 24c5 2 11-1 14 5M24 24c-2-5-9-6-11-11M24 24c3-4 9-4 11-9" fill="none" stroke="#c58bff" stroke-width="2.2" stroke-linecap="round"/><circle cx="24" cy="24" r="4" fill="#e7c6ff"/></svg>`,
};
const ICON = {
  skirmish: '<svg viewBox="0 0 24 24"><path d="M4 20 15 9M15 9l2-5 3 3-5 2M20 20 9 9M9 9 7 4 4 7l5 2M4 20l2-2M20 20l-2-2" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  campaign: '<svg viewBox="0 0 24 24"><path d="M5 21V4M5 4h11l-2 4 2 4H5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  training: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="12" r="3.5" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 1v4M12 19v4M1 12h4M19 12h4" stroke="currentColor" stroke-width="2"/></svg>',
  trials: '<svg viewBox="0 0 24 24"><path d="M8 3h8v5a4 4 0 0 1-8 0zM8 5H4a3 3 0 0 0 4 4M16 5h4a3 3 0 0 1-4 4M12 12v5M8 21h8M9 17h6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  tasks: '<svg viewBox="0 0 24 24"><path d="M9 6h11M9 12h11M9 18h11M4 6l1 1 2-2M4 12l1 1 2-2M4 18l1 1 2-2" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  rewards: '<svg viewBox="0 0 24 24"><circle cx="12" cy="9" r="6" fill="none" stroke="currentColor" stroke-width="2"/><path d="m8.5 14-2 7 5.5-3 5.5 3-2-7" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>',
  camo: '<svg viewBox="0 0 24 24"><path d="M12 3 4 7v6c0 4.5 3.4 7.4 8 8 4.6-.6 8-3.5 8-8V7z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="M8 10c2 0 2 2 4 2s2-2 4-2M8 14c2 0 2 2 4 2s2-2 4-2" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>',
  settings: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3.2" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1 7 17M17 7l2.1-2.1" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  credits: '<svg viewBox="0 0 24 24"><path d="M4 5h11a4 4 0 0 1 4 4v10H8a4 4 0 0 1-4-4z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="M8 10h7M8 14h5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  lock: '<svg viewBox="0 0 24 24"><rect x="5" y="11" width="14" height="10" rx="2" fill="none" stroke="currentColor" stroke-width="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3" fill="none" stroke="currentColor" stroke-width="2"/></svg>',
};
const TOKEN = '<i class="cur-ico tok" aria-hidden="true"></i>';
const SIGN = '<i class="cur-ico sig" aria-hidden="true"></i>';

// ---------------- the strategic map ----------------
// Fields are computed once at a fixed resolution: which region each pixel belongs to, land or
// sea, and a relief shade. Repainting for a new selection only re-tints.
const FW = 960, FH = 540, U = FW / 16;
let field = null;
function buildField() {
  if (field) return field;
  const rnd = mulberry32(18061);
  const { fbm } = makeNoise(rnd);
  // the noise is sampled on a coarse grid and interpolated: cheap enough for phones
  const G = 4, GW = FW / G + 2, GH = FH / G + 2;
  const grid = (fn) => { const a = new Float32Array(GW * GH); for (let y = 0; y < GH; y++) for (let x = 0; x < GW; x++) a[y * GW + x] = fn(x * G, y * G); return a; };
  const warpX = grid((x, y) => (fbm(x * 0.008, y * 0.008, 3) - 0.5) * 70);
  const warpY = grid((x, y) => (fbm(x * 0.008 + 40, y * 0.008 + 11, 3) - 0.5) * 70);
  const coastN = grid((x, y) => (fbm(x * 0.02 + 9, y * 0.02 + 2, 4) - 0.5) * 0.55);
  const elev = grid((x, y) => fbm(x * 0.011 + 3, y * 0.011 + 7, 5));
  const at = (a, x, y) => {
    const gx = x / G, gy = y / G, x0 = gx | 0, y0 = gy | 0, ax = gx - x0, ay = gy - y0, i = y0 * GW + x0;
    return a[i] * (1 - ax) * (1 - ay) + a[i + 1] * ax * (1 - ay) + a[i + GW] * (1 - ax) * ay + a[i + GW + 1] * ax * ay;
  };
  const reg = new Int8Array(FW * FH).fill(-1);
  const shade = new Float32Array(FW * FH);
  const coastD = new Float32Array(FW * FH);
  const cs = REGIONS.map((r) => [r.x * U, r.y * U]);
  const R2 = U * 2.25;
  for (let y = 0; y < FH; y++) for (let x = 0; x < FW; x++) {
    const i = y * FW + x;
    // warped coordinates give the borders and coasts an organic line
    const wx = x + at(warpX, x, y), wy = y + at(warpY, x, y);
    let best = -1, bd = Infinity;
    for (let k = 0; k < cs.length; k++) {
      const dx = wx - cs[k][0], dy = wy - cs[k][1], d = dx * dx + dy * dy;
      if (d < bd) { bd = d; best = k; }
    }
    // the continent fades into the sea before the canvas edge, so no coast is cut straight
    const edge = Math.min(x, FW - 1 - x, y, FH - 1 - y);
    const land = 1 - Math.sqrt(bd) / R2 + at(coastN, x, y) - Math.max(0, 1 - edge / 44) * 0.7;
    coastD[i] = land;
    if (land > 0.06) reg[i] = best;
    const e = at(elev, x, y);
    shade[i] = clamp(0.5 - (at(elev, x + 3, y + 3) - e) * 9, 0, 1) * 0.5 + e * 0.5;
  }
  field = { reg, shade, coastD };
  return field;
}

function paintMap(canvas, sel) {
  const { reg, shade, coastD } = buildField();
  canvas.width = FW; canvas.height = FH;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(FW, FH), d = img.data;
  const sea = [12, 20, 27], seaHi = [24, 40, 50], landC = [66, 68, 58];
  for (let y = 0; y < FH; y++) for (let x = 0; x < FW; x++) {
    const i = y * FW + x, o = i * 4, r = reg[i];
    let c;
    if (r < 0) {
      // sea: lighter shallows along the coast, a faint grid
      const sh = smoothstep(-0.25, 0.06, coastD[i]);
      c = [sea[0] + (seaHi[0] - sea[0]) * sh, sea[1] + (seaHi[1] - sea[1]) * sh, sea[2] + (seaHi[2] - sea[2]) * sh];
      if (x % 48 === 0 || y % 48 === 0) c = [c[0] + 8, c[1] + 12, c[2] + 14];
    } else {
      const R = REGIONS[r], tint = OWN_RGB[R.own];
      const s = 0.55 + shade[i] * 0.75;
      let k = R.own === 'contested' ? (((x + y) >> 3) % 3 === 0 ? 0.42 : 0.2) : 0.34;
      if (R.id === sel) k += 0.22;
      if (R.locked) k *= 0.8;
      c = [0, 1, 2].map((j) => (landC[j] * (1 - k) + tint[j] * k) * s);
      // borders between regions and the coastline
      const n = [i - 1, i + 1, i - FW, i + FW];
      let edge = false, coast = false;
      for (const j of n) { if (j < 0 || j >= reg.length) continue; if (reg[j] < 0) coast = true; else if (reg[j] !== r) edge = true; }
      if (coast) c = [150, 176, 182];
      else if (edge) c = R.id === sel || n.some((j) => REGIONS[reg[j]]?.id === sel) ? [255, 236, 190] : [16, 16, 18];
    }
    d[o] = c[0]; d[o + 1] = c[1]; d[o + 2] = c[2]; d[o + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
}

export function regionAt(fx, fy) {
  const { reg } = buildField();
  const x = Math.floor(fx), y = Math.floor(fy);
  if (x < 0 || y < 0 || x >= FW || y >= FH) return null;
  const r = reg[y * FW + x];
  return r >= 0 ? REGIONS[r] : null;
}

// ---------------- the menu ----------------
export class Menu {
  constructor(game) {
    this.g = game;
    this.tab = 'map';
    this.arsenalFaction = game.settings.faction;
  }

  get prof() { return this.g.settings.profile; }
  get region() { return REGIONS.find((r) => r.id === this.g.settings.region) || REGIONS[4]; }

  html() {
    const s = this.g.settings, p = this.prof, lv = levelOf(p.xp);
    const ranks = t('m_ranks');
    const seg = this.g.segHtml.bind(this.g);
    const claimable = TASKS.some((k) => { const [a, b] = k.need(p); return a >= b && !p.claimed.includes(k.id); });
    const modes = [
      ['skirmish', t('m_skirmish'), t('m_skirmishSub'), false],
      ['campaign', t('m_campaign'), t('m_soon'), true],
      ['training', t('m_training'), t('m_trainingSub'), false],
      ['trials', t('m_trials'), t('m_soon'), true],
    ];
    return `
      <header class="m-top">
        <div class="m-prof">
          <div class="m-emb">${EMBLEM[s.faction] || EMBLEM.humans}</div>
          <div class="m-pinfo">
            <b>${t('m_commander')}</b>
            <span>${esc(ranks[lv.n - 1])} · ${t('m_lvl')} ${lv.n}</span>
            <div class="xp" title="${lv.n < MAX_LEVEL ? `${t('m_toNext')}: ${lv.next} XP` : ''}"><i style="width:${Math.round(lv.frac * 100)}%"></i></div>
          </div>
        </div>
        <nav class="m-tabs" role="tablist">
          ${[['map', t('m_tabMap')], ['arsenal', t('m_tabArsenal')], ['chron', t('m_tabChron')]].map(([k, l]) => `<button role="tab" data-tab="${k}" aria-selected="${this.tab === k}">${l}</button>`).join('')}
        </nav>
        <div class="m-cur">
          <span class="cur" title="${t('m_tokensHint')}">${TOKEN}<b>${p.tokens.toLocaleString(getLang())}</b></span>
          <span class="cur" title="${t('m_signsHint')}">${SIGN}<b>${p.signs}</b><button class="cur-plus" data-sheet="camo" aria-label="${t('m_camo')}">+</button></span>
        </div>
      </header>
      <aside class="m-modes">
        ${modes.map(([k, l, sub, lock]) => `<button class="mode${k === 'skirmish' ? ' on' : ''}${lock ? ' locked' : ''}" data-mode="${k}"${lock ? ' aria-disabled="true"' : ''}>
          <span class="mi">${lock ? ICON.lock : ICON[k]}</span><span class="ml"><b>${l}</b><small>${sub}</small></span></button>`).join('')}
        ${this.briefHtml()}
      </aside>
      <main class="m-center">
        <div class="m-pane m-map" data-pane="map"${this.tab === 'map' ? '' : ' hidden'}>
          <canvas class="wmap" aria-label="${t('m_tabMap')}"></canvas>
          <div class="m-pins"></div>
          <div class="m-legend">${['humans', 'infected', 'contested', 'aliens'].map((o) => `<span><i class="sw ${o}"></i>${t('m_own_' + o)}</span>`).join('')}</div>
          <div class="m-maptitle"><b>${t('m_belt')}</b><small>${t('m_year')}</small></div>
        </div>
        <div class="m-pane m-arsenal" data-pane="arsenal"${this.tab === 'arsenal' ? '' : ' hidden'}></div>
        <div class="m-pane m-chron" data-pane="chron"${this.tab === 'chron' ? '' : ' hidden'}>
          <div class="chron-text">
            <h2>${t('m_chronTitle')}</h2>
            ${t('m_chron').map((x) => `<p>${esc(x)}</p>`).join('')}
            <h3>${t('m_phases')}</h3>
            <ol class="phases">${t('m_phaseList').map(([a, b], i) => `<li class="${i === 0 ? 'done' : ''}"><b>${esc(a)}</b><span>${esc(b)}</span></li>`).join('')}</ol>
          </div>
        </div>
      </main>
      <aside class="m-op">
        <div class="op-region"></div>
        <div class="opt"><label>${t('faction')}</label>${seg('faction', [['humans', t('humans')], ['infected', t('infected')]])}</div>
        <div class="opt"><label>${t('difficulty')}</label>${seg('difficulty', [['easy', t('easy')], ['normal', t('normal')], ['hard', t('hard')]])}</div>
        <div class="opt"><label>${t('opponents')}</label>${seg('opponents', [[1, '1'], [3, '3']])}</div>
        <div class="deploy"><button class="primary big" id="btnPlay">${t('play')}</button></div>
      </aside>
      <footer class="m-bot">
        ${[['tasks', t('m_tasks'), claimable], ['rewards', t('m_rewards')], ['camo', t('m_camo')], ['settings', t('m_settings')], ['credits', t('credits')]].map(([k, l, dot]) =>
          `<button class="bb" data-sheet="${k}">${ICON[k]}<span>${l}</span>${dot ? '<i class="dot"></i>' : ''}</button>`).join('')}
        <span class="m-noads">${t('m_noAds')}</span>
      </footer>`;
  }

  // the first unclaimed task, as a briefing card under the modes
  briefHtml() {
    const p = this.prof;
    const k = TASKS.find((x) => !p.claimed.includes(x.id));
    if (!k) return `<div class="m-brief"><small>${t('m_nextTask')}</small><b>${t('m_allTasks')}</b></div>`;
    const [a, b] = k.need(p), done = a >= b;
    return `<button class="m-brief${done ? ' done' : ''}" data-sheet="tasks"><small>${done ? t('m_claimNow') : t('m_nextTask')}</small><b>${esc(t('task_' + k.id))}</b>
      <span class="bar"><i style="width:${Math.min(100, Math.round((a / b) * 100))}%"></i></span>
      <span class="bf"><span>${Math.min(a, b).toLocaleString(getLang())} / ${b.toLocaleString(getLang())}</span><span>${TOKEN} ${k.reward}</span></span></button>`;
  }

  mount(root) {
    this.root = root;
    root.innerHTML = this.html();
    const q = (s) => root.querySelector(s);
    this.canvas = q('.wmap');
    this.pins = q('.m-pins');
    this.pins.innerHTML = REGIONS.map((r) => `<button class="pin ${r.own}${r.locked ? ' locked' : ''}" data-r="${r.id}"><i></i><span>${esc(t('r_' + r.id))}</span></button>`).join('');
    root.onclick = (e) => {
      const tab = e.target.closest('[data-tab]');
      if (tab) { this.g.click(); this.setTab(tab.dataset.tab); return; }
      const pin = e.target.closest('.pin');
      if (pin) { this.g.click(); this.select(pin.dataset.r); return; }
      const mode = e.target.closest('[data-mode]');
      if (mode) {
        this.g.click();
        if (mode.dataset.mode === 'training') this.g.openHelp();
        else if (mode.classList.contains('locked')) this.toast(t('m_soonLong'));
        return;
      }
      const sh = e.target.closest('[data-sheet]');
      if (sh) { this.g.click(); this.g.openSheet(sh.dataset.sheet); return; }
      const fac = e.target.closest('[data-afac]');
      if (fac) { this.g.click(); this.arsenalFaction = fac.dataset.afac; this.renderArsenal(); }
    };
    this.canvas.addEventListener('click', (e) => {
      const r = this.canvas.getBoundingClientRect();
      const fx = ((e.clientX - r.left) - this.ox) / this.sc, fy = ((e.clientY - r.top) - this.oy) / this.sc;
      const reg = regionAt(fx, fy);
      if (reg) { this.g.click(); this.select(reg.id); }
    });
    q('#btnPlay').addEventListener('click', (e) => {
      e.preventDefault();
      this.g.click();
      if (this.region.locked) { this.toast(t('m_lockedRegion')); return; }
      this.g.start();
    });
    this.g.bindSegs(root);
    paintMap(this.canvas, this.region.id);
    this.renderRegion();
    if (this.tab === 'arsenal') this.renderArsenal();
    this.layout();
  }

  // the map covers its pane like a background image; pins follow the same transform
  layout() {
    if (!this.root || this.root.closest('.screen')?.hidden) return;
    const pane = this.canvas.parentElement, W = pane.clientWidth, H = pane.clientHeight;
    if (!W || !H) return;
    const sc = Math.min(W / FW, H / FH) * 1.04;
    this.sc = sc; this.ox = (W - FW * sc) / 2; this.oy = (H - FH * sc) / 2;
    Object.assign(this.canvas.style, { width: FW * sc + 'px', height: FH * sc + 'px', left: this.ox + 'px', top: this.oy + 'px' });
    for (const b of this.pins.children) {
      const r = REGIONS.find((x) => x.id === b.dataset.r);
      b.style.left = (this.ox + r.x * U * sc) + 'px';
      b.style.top = (this.oy + r.y * U * sc) + 'px';
      b.classList.toggle('sel', r.id === this.region.id);
    }
  }

  setTab(tab) {
    this.tab = tab;
    for (const b of this.root.querySelectorAll('[data-tab]')) b.setAttribute('aria-selected', String(b.dataset.tab === tab));
    for (const p of this.root.querySelectorAll('[data-pane]')) p.hidden = p.dataset.pane !== tab;
    if (tab === 'arsenal') this.renderArsenal();
    if (tab === 'map') this.layout();
  }

  select(id) {
    const r = REGIONS.find((x) => x.id === id);
    if (!r) return;
    this.g.settings.region = id;
    this.g.save();
    paintMap(this.canvas, id);
    this.renderRegion();
    this.layout();
  }

  renderRegion() {
    const r = this.region, el = this.root.querySelector('.op-region');
    const stars = '★'.repeat(r.threat) + '☆'.repeat(3 - r.threat);
    el.className = 'op-region ' + r.own;
    el.innerHTML = `
      <span class="own">${t('m_own_' + r.own)}</span>
      <h3>${esc(t('r_' + r.id))}</h3>
      <p>${esc(t('rd_' + r.id))}</p>
      <dl><div><dt>${t('mapSize')}</dt><dd>${t(r.size)}</dd></div><div><dt>${t('m_land')}</dt><dd>${t('land_' + (r.land || 'hills'))}</dd></div><div><dt>${t('m_threat')}</dt><dd class="stars">${stars}</dd></div><div><dt>${t('virit')}</dt><dd>${t('m_rich')[r.rich]}</dd></div></dl>`;
    const play = this.root.querySelector('#btnPlay');
    play.classList.toggle('off', !!r.locked);
    play.textContent = r.locked ? t('m_phase2') : t('play');
  }

  renderArsenal() {
    const el = this.root.querySelector('.m-arsenal');
    const f = this.arsenalFaction;
    const kinds = Object.keys(UNITS).filter((k) => UNITS[k].faction === f);
    el.innerHTML = `<div class="ars-head">${['humans', 'infected'].map((x) => `<button class="chipbtn${x === f ? ' on' : ''}" data-afac="${x}">${t(x)}</button>`).join('')}</div>
      <div class="ars-grid">${kinds.map((k) => {
        const u = UNITS[k];
        return `<div class="ars-card"><div class="ars-pic" data-k="${k}"></div><b>${esc(t(k))}</b><small>${esc(t('d_' + k))}</small>
          <div class="ars-stats"><span>${t('m_hp')} ${u.hp}</span><span>${t('m_cost')} ${u.cost * (u.squad || 1)}</span>${u.squad ? `<span>${t('m_squad')} ×${u.squad}</span>` : ''}<span>${t('m_speed')} ${u.speed}</span></div></div>`;
      }).join('')}</div>`;
    // 3D portraits are rendered once and cached by the renderer
    const R = this.g.renderer;
    for (const pic of el.querySelectorAll('.ars-pic')) {
      try { const c = R.icon(pic.dataset.k, f === 'humans' ? 0 : 1, 160); const img = new Image(); img.src = c.toDataURL(); img.alt = ''; pic.append(img); } catch { /* portraits are optional */ }
    }
  }

  toast(msg) {
    let el = this.root.querySelector('.m-toast');
    if (!el) { el = document.createElement('div'); el.className = 'm-toast'; el.setAttribute('role', 'status'); this.root.append(el); }
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(this.toastT);
    this.toastT = setTimeout(() => el.classList.remove('show'), 2200);
  }

  // ---------- sheets: tasks, rewards, looks, settings ----------
  sheet(kind) {
    const p = this.prof, lv = levelOf(p.xp);
    if (kind === 'tasks') {
      return `<h2>${t('m_tasks')}</h2><ul class="tasks">${TASKS.map((k) => {
        const [a, b] = k.need(p), done = a >= b, got = p.claimed.includes(k.id);
        return `<li class="${got ? 'got' : done ? 'done' : ''}"><div><b>${esc(t('task_' + k.id))}</b><div class="bar"><i style="width:${Math.min(100, Math.round((a / b) * 100))}%"></i></div><small>${Math.min(a, b).toLocaleString(getLang())} / ${b.toLocaleString(getLang())}</small></div>
          <button class="chipbtn${done && !got ? ' on' : ''}" data-claim="${k.id}"${done && !got ? '' : ' disabled'}>${got ? t('m_claimed') : `${TOKEN} ${k.reward}`}</button></li>`;
      }).join('')}</ul>`;
    }
    if (kind === 'rewards') {
      return `<h2>${t('m_rewards')}</h2><p class="muted">${t('m_rewardsIntro')}</p><ul class="rewards">${REWARDS.map(([n, key]) =>
        `<li class="${lv.n >= n ? 'got' : ''}"><span class="rk">${esc(t('m_ranks')[n - 1])}</span><b>${esc(t(key))}</b><small>${lv.n >= n ? t('m_unlocked') : `${t('m_lvl')} ${n}`}</small></li>`).join('')}</ul>`;
    }
    if (kind === 'camo') {
      return `<h2>${t('m_camo')}</h2><p class="muted">${t('m_camoIntro')}</p><ul class="rewards">${CAMOS.map(([key, fac, price]) =>
        `<li><span class="rk">${t(fac)}</span><b>${esc(t('rw_' + key))}</b><small>${TOKEN} ${price} · ${t('m_soon')}</small></li>`).join('')}</ul>`;
    }
    return '';
  }

  bindSheet(card) {
    for (const b of card.querySelectorAll('[data-claim]')) {
      b.addEventListener('click', () => {
        const k = TASKS.find((x) => x.id === b.dataset.claim), p = this.prof;
        if (!k || p.claimed.includes(k.id)) return;
        const [a, n] = k.need(p);
        if (a < n) return;
        p.claimed.push(k.id);
        p.tokens += k.reward;
        this.g.save();
        this.g.click();
        this.g.openSheet('tasks');
      });
    }
  }
}
