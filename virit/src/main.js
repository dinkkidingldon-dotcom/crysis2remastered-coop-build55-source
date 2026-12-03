// Game shell: menus, the main loop, command handling, sound routing and the end screen.
import { World } from './world.js';
import { AI } from './ai.js';
import { Renderer } from './three/renderer.js';
import { loadAssets, credits, initGpu } from './three/assets.js';
import { Hud } from './hud.js';
import { Input } from './input.js';
import { Sfx } from './audio.js';
import { initNative, haptic, setHaptics } from './native.js';
import { t, setLang, getLang, detectLang } from './i18n.js';
import { TICK, TILE, BUILDINGS, UNITS, WEAPONS, MAP_SIZES, VIRIT, FACTIONS } from './config.js';
import { Menu, REGIONS, RICH_K, awardMatch, newProfile, levelOf } from './menu.js';

const store = {
  get(k, d) {
    try { const v = localStorage.getItem('virit.' + k); return v == null ? d : JSON.parse(v); } catch { return d; }
  },
  set(k, v) {
    try { localStorage.setItem('virit.' + k, JSON.stringify(v)); } catch { /* storage is optional */ }
  },
};

const QLABEL = { ultra: 'qUltra', high: 'qHigh', medium: 'qMedium', low: 'qLow' };
// phones and tablets start on medium graphics: no bloom, smaller shadows, fewer pixels
const COARSE = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
const DEFAULTS = { lang: null, sound: true, haptics: true, quality: COARSE ? 'medium' : 'high', faction: 'humans', difficulty: 'normal', size: 'medium', opponents: 1, speed: 1, seenHelp: false, region: 'rust', profile: null };
const PING = { attack: '#ff5a3d', amove: '#ff5a3d', harvest: VIRIT.light, build: '#ffb627', move: '#7dff9a', rally: '#ffffff' };
const fmtTime = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

class Game {
  constructor() {
    this.settings = { ...DEFAULTS, ...store.get('settings', {}) };
    this.settings.profile = { ...newProfile(), ...(this.settings.profile || {}) };
    setLang(this.settings.lang || detectLang());
    this.canvas = document.getElementById('game');
    this.ui = document.getElementById('ui');
    this.hudEl = document.getElementById('hud');
    this.renderer = new Renderer(this.canvas);
    this.renderer.quality = this.settings.quality;
    initGpu(this.renderer.gl);
    this.sfx = new Sfx();
    this.sfx.setEnabled(this.settings.sound);
    setHaptics(this.settings.haptics);
    this.state = 'menu';
    this.paused = false;
    this.helpOpen = false;
    this.world = null;
    this.sel = [];
    this.mode = 'normal';
    this.buildMenu = false;
    this.place = null;
    this.boxMode = false;
    this.alerts = [];
    this.acc = 0;
    this.last = performance.now();
    this.idleIdx = 0;
    this.hud = new Hud(this, this.hudEl);
    this.input = new Input(this, this.canvas);
    this.onResize();
    window.addEventListener('resize', () => this.onResize());
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.onAppPause(); });
    initNative(this);
    this.buildMenus();
    // models and textures first, then the menu with a live battle behind it
    this.state = 'boot';
    this.showScreen('loading');
    this.setLoading(0);
    loadAssets((f) => this.setLoading(f), this.settings.quality).catch((err) => console.warn('assets', err)).finally(() => {
      this.setLoading(null);
      this.state = 'menu';
      this.showScreen('menu');
    });
    this.frame = this.frame.bind(this);
    requestAnimationFrame(this.frame);
  }

  save() { store.set('settings', this.settings); }
  haptic(k) { haptic(k); }

  onResize() {
    let w = window.innerWidth, h = window.innerHeight;
    // in a match the battlefield ends where the command console begins
    const side = this.state === 'play' ? this.hud.sideRect() : null;
    if (side && side.edge === 'right') w = Math.max(200, Math.round(w - side.size));
    else if (side) h = Math.max(160, Math.round(h - side.size));
    this.renderer.resize(w, h);
    if (this.world) this.renderer.clampCam();
    this.hud.resize();
    this.menu?.layout();
  }

  // ---------- screens ----------
  segHtml(key, opts) {
    const s = this.settings;
    return `<div class="seg" role="radiogroup" data-key="${key}">${opts.map(([v, label, sub]) =>
      `<button role="radio" data-v="${v}" aria-checked="${String(s[key]) === String(v)}">${label}${sub ? `<small>${sub}</small>` : ''}</button>`).join('')}</div>`;
  }

  bindSegs(root) {
    for (const g of root.querySelectorAll('.seg')) {
      g.addEventListener('click', (e) => {
        const b = e.target.closest('button');
        if (!b) return;
        this.click();
        const key = g.dataset.key;
        const raw = b.dataset.v;
        this.settings[key] = typeof DEFAULTS[key] === 'number' ? Number(raw) : raw;
        this.save();
        for (const x of g.children) x.setAttribute('aria-checked', String(x === b));
        if (key === 'faction' && this.menu) this.menu.mount(this.ui.querySelector('#scr-menu'));
      });
    }
  }

  click() { this.sfx.unlock(); this.sfx.play('click'); }

  buildMenus() {
    const s = this.settings;
    const seg = (key, opts) => this.segHtml(key, opts);
    const touch = matchMedia('(pointer: coarse)').matches;
    const helpRows = (touch ? t('helpTouch') : t('helpMouse')).map(([a, b]) => `<li><b>${esc(a)}</b><span>${esc(b)}</span></li>`).join('');
    this.ui.innerHTML = `
      <section class="screen menu2" id="scr-menu" hidden></section>
      <section class="screen dim" id="scr-sheet" hidden><div class="card sheet"><div class="sheet-body"></div><button class="primary" id="btnSheetClose">${t('close')}</button></div></section>
      <section class="screen dim" id="scr-settings" hidden>
        <div class="card">
          <h2>${t('m_settings')}</h2>
          <div class="row">
            <button class="chipbtn" id="btnLang">${t('language')}: ${getLang().toUpperCase()}</button>
            <button class="chipbtn" id="btnSound">${t('sound')}: ${s.sound ? t('on') : t('off')}</button>
            <button class="chipbtn" id="btnGfx">${t('graphics')}: ${t(QLABEL[s.quality] || 'qHigh')}</button>
            <button class="chipbtn" id="btnHaptics">${t('m_haptics')}: ${s.haptics ? t('on') : t('off')}</button>
          </div>
          <p class="set-note" id="gfxHint" hidden>${t('gfxRestart')}</p>
          <button class="primary" id="btnSettingsClose">${t('close')}</button>
        </div>
      </section>
      <section class="screen dim" id="scr-loading" hidden><div class="loading"><div class="spinner"></div><p id="load-msg">${t('generating')}</p><div class="load-bar" hidden><i></i></div></div></section>
      <section class="screen dim" id="scr-pause" hidden>
        <div class="card">
          <h2>${t('paused')}</h2>
          <button class="primary" id="btnResume">${t('resume')}</button>
          <div class="opt"><label>${t('speed')}</label>${seg('speed', [[1, '1×'], [1.5, '1.5×'], [2, '2×']])}</div>
          <div class="row">
            <button class="chipbtn" id="btnSound2">${t('sound')}: ${s.sound ? t('on') : t('off')}</button>
            <button class="chipbtn" id="btnHow2">${t('howTo')}</button>
          </div>
          <div class="row">
            <button class="ghost" id="btnRestart">${t('restart')}</button>
            <button class="ghost danger" id="btnQuit">${t('quit')}</button>
          </div>
        </div>
      </section>
      <section class="screen dim" id="scr-end" hidden><div class="card end" id="endCard"></div></section>
      <section class="screen dim" id="scr-credits" hidden>
        <div class="card credits">
          <h2>${t('credits')}</h2>
          <p>${t('creditsIntro')}</p>
          <ul class="credit-list" id="creditList"></ul>
          <button class="primary" id="btnCreditsClose">${t('close')}</button>
        </div>
      </section>
      <section class="screen dim" id="scr-help" hidden>
        <div class="card help">
          <h2>${t('howTo')}</h2>
          <ul class="keys">${helpRows}</ul>
          <p>${t('helpGoal')}</p>
          <p class="fh">${t('helpHumans')}</p>
          <p class="fi">${t('helpInfected')}</p>
          <button class="primary" id="btnHelpClose">${t('close')}</button>
        </div>
      </section>`;
    const $ = (id) => this.ui.querySelector('#' + id);
    const on = (id, fn) => $(id).addEventListener('click', (e) => { e.preventDefault(); this.sfx.unlock(); this.sfx.play('click'); fn(); });
    on('btnHow2', () => this.openHelp());
    on('btnSheetClose', () => this.showScreen('menu'));
    on('btnSettingsClose', () => this.showScreen('menu'));
    on('btnHaptics', () => {
      this.settings.haptics = !this.settings.haptics;
      setHaptics(this.settings.haptics);
      this.save();
      $('btnHaptics').textContent = `${t('m_haptics')}: ${this.settings.haptics ? t('on') : t('off')}`;
    });
    on('btnHelpClose', () => this.closeHelp());
    on('btnResume', () => this.resume());
    on('btnRestart', () => this.start());
    on('btnQuit', () => this.toMenu());
    on('btnLang', () => {
      const next = getLang() === 'ru' ? 'en' : 'ru';
      setLang(next);
      this.settings.lang = next;
      this.save();
      this.hud = new Hud(this, this.hudEl);
      this.buildMenus();
      this.showScreen('settings');
    });
    const sound = () => {
      this.settings.sound = !this.settings.sound;
      this.sfx.setEnabled(this.settings.sound);
      this.save();
      const label = `${t('sound')}: ${this.settings.sound ? t('on') : t('off')}`;
      $('btnSound').textContent = label;
      $('btnSound2').textContent = label;
    };
    on('btnGfx', () => {
      const order = ['ultra', 'high', 'medium', 'low'];
      this.settings.quality = order[(order.indexOf(this.settings.quality) + 1) % order.length];
      this.save();
      this.renderer.setQuality(this.settings.quality);
      $('btnGfx').textContent = `${t('graphics')}: ${t(QLABEL[this.settings.quality])}`;
      // textures are cut to size while loading, so their size changes with the next launch
      $('gfxHint').hidden = false;
    });
    on('btnCreditsClose', () => this.showScreen(this.state === 'menu' ? 'menu' : 'pause'));
    on('btnSound', sound);
    on('btnSound2', sound);
    this.bindSegs($('scr-pause'));
    this.menu = new Menu(this);
    this.menu.mount($('scr-menu'));
  }

  openSheet(kind) {
    if (kind === 'settings') { this.showScreen('settings'); return; }
    if (kind === 'credits') { this.openCredits(); return; }
    const card = this.ui.querySelector('#scr-sheet .sheet-body');
    card.innerHTML = this.menu.sheet(kind);
    this.menu.bindSheet(card);
    this.showScreen('sheet');
  }

  openCredits() {
    this.showScreen('credits');
    const list = this.ui.querySelector('#creditList');
    if (list.childElementCount) return;
    credits().then((c) => {
      const rows = Object.values(c).sort((a, b) => (a.source || '').localeCompare(b.source || '') || a.title.localeCompare(b.title));
      list.innerHTML = rows.map((r) => `<li><a href="${esc(r.url)}" target="_blank" rel="noopener">${esc(r.title)}</a>
        <span>${t('creditsBy')} ${esc(r.author || '—')} · <a href="${esc(r.licenseUrl || '#')}" target="_blank" rel="noopener">${esc(r.license)}</a> · ${esc(r.source || '')}</span></li>`).join('');
    }).catch(() => { list.innerHTML = '<li>CREDITS.md</li>'; });
  }

  setLoading(f) {
    const msg = this.ui.querySelector('#load-msg'), bar = this.ui.querySelector('.load-bar');
    if (!msg) return;
    if (f == null) { msg.textContent = t('generating'); bar.hidden = true; return; }
    msg.textContent = `${t('loadingAssets')} · ${Math.round(f * 100)}%`;
    bar.hidden = false;
    bar.firstChild.style.width = `${Math.round(f * 100)}%`;
  }

  showScreen(name) {
    const prev = this.screen;
    this.screen = name;
    // sheets, settings and credits open over the war table instead of replacing it
    const over = this.state === 'menu' && ['sheet', 'settings', 'credits', 'help'].includes(name);
    for (const s of this.ui.querySelectorAll('.screen')) s.hidden = s.id !== 'scr-' + name && !(over && s.id === 'scr-menu');
    if (name === 'menu' && this.menu) { if (prev !== 'menu') this.menu.mount(this.ui.querySelector('#scr-menu')); else this.menu.layout(); }
    else if (over && this.menu) this.menu.layout();
    this.hudEl.hidden = !(this.state === 'play');
    document.body.classList.toggle('in-game', this.state === 'play');
    if (this.renderer.world) this.onResize();
  }

  openHelp() {
    this.helpOpen = true;
    this.helpReturn = this.state === 'play' ? (this.paused ? 'pause' : null) : 'menu';
    this.showScreen('help');
  }
  closeHelp() {
    this.helpOpen = false;
    if (!this.settings.seenHelp) { this.settings.seenHelp = true; this.save(); }
    if (this.helpReturn) this.showScreen(this.helpReturn);
    else this.showScreen('none');
  }

  // ---------- match flow ----------
  start() {
    this.state = 'loading';
    this.paused = false;
    this.helpOpen = false;
    this.attract = null;
    this.showScreen('loading');
    setTimeout(() => this.startNow(), 40);
  }

  startNow() {
    const s = this.settings;
    const other = s.faction === 'humans' ? 'infected' : 'humans';
    const players = [{ faction: s.faction, ai: null }];
    for (let i = 0; i < s.opponents; i++) players.push({ faction: i % 2 === 0 ? other : s.faction, ai: s.difficulty });
    const seed = (Math.random() * 4294967295) >>> 0;
    const reg = REGIONS.find((r) => r.id === s.region && !r.locked) || REGIONS[4];
    const w = new World({ seed, size: MAP_SIZES[reg.size] || MAP_SIZES.medium, rich: RICH_K[reg.rich], land: reg.land, players, viewer: 0 });
    w.ais = w.players.filter((p) => p.ai).map((p) => new AI(w, p.id, p.ai));
    this.world = w;
    this.sel = [];
    this.alerts = [];
    this.mode = 'normal';
    this.buildMenu = false;
    this.place = null;
    this.boxMode = false;
    this.endT = 0;
    this.lastAlert = -99;
    this.lastReady = -99;
    this.acc = 0;
    const R = this.renderer;
    R.ghost = null;
    R.box = null;
    R.selection = this.sel;
    R.alerts = this.alerts;
    R.setWorld(w);
    R.setZoom(R.w < 700 || R.h < 500 ? 12 : 16);
    const hq = w.buildings.find((b) => b.owner === 0);
    R.centerOn(hq.x, hq.y + TILE);
    this.state = 'play';
    this.hud.setup();
    this.hud.hint(null);
    this.showScreen('none');
    this.onResize();
    if (!this.settings.seenHelp) this.openHelp();
  }

  pause() {
    if (this.state !== 'play' || this.paused) return;
    this.paused = true;
    this.input.ptrs.clear();
    this.renderer.box = null;
    this.showScreen('pause');
  }
  resume() {
    if (this.state !== 'play') return;
    this.paused = false;
    this.last = performance.now();
    this.showScreen('none');
  }
  toMenu() {
    this.state = 'menu';
    this.paused = false;
    this.helpOpen = false;
    this.setMode('normal');
    this.hud.hint(null);
    this.showScreen('menu');
  }

  onAppPause() {
    if (this.state === 'play' && !this.paused && !this.helpOpen) this.pause();
  }

  onBack() {
    if (this.helpOpen) { this.closeHelp(); return; }
    if (this.state === 'end') { this.toMenu(); return; }
    if (this.state !== 'play') return;
    if (this.paused) { this.resume(); return; }
    if (this.mode !== 'normal') { this.setMode('normal'); return; }
    if (this.buildMenu) { this.buildMenu = false; return; }
    if (this.boxMode) { this.setBoxMode(false); return; }
    if (this.sel.length) { this.setSelection([]); return; }
    this.pause();
  }

  showEnd() {
    const w = this.world, p = w.players[w.viewer];
    const win = w.result === 'victory';
    this.state = 'end';
    this.setMode('normal');
    this.sfx.play(win ? 'victory' : 'defeat');
    haptic(win ? 'success' : 'error');
    const res = FACTIONS[p.faction].resource;
    const rows = [
      [t('time'), fmtTime(w.time)],
      [t('unitsBuilt'), p.stats.built],
      [t('unitsLost'), p.stats.lost],
      [t('kills'), p.stats.kills],
      [`${t('mined')} (${t(res)})`, Math.round(p.stats.mined)],
    ];
    if (p.faction === 'infected') rows.push([t('raised'), p.stats.raised]);
    const s = this.settings;
    const got = awardMatch(s.profile, { win, kills: p.stats.kills, mined: p.faction === 'humans' ? p.stats.mined : 0, difficulty: s.difficulty, opponents: s.opponents, faction: p.faction });
    this.save();
    const lv = levelOf(s.profile.xp);
    const card = this.ui.querySelector('#endCard');
    card.className = 'card end ' + (win ? 'win' : 'lose');
    card.innerHTML = `
      <h2>${win ? t('victory') : t('defeat')}</h2>
      <p>${win ? t('victoryText') : t('defeatText')}</p>
      <table>${rows.map(([a, b]) => `<tr><td>${esc(a)}</td><td>${esc(b)}</td></tr>`).join('')}</table>
      <p class="earned">+${got.xp} XP · +${got.tokens} ${t('m_tokens')}${got.levelUp ? ` · <b>${t('m_newRank')}: ${esc(t('m_ranks')[lv.n - 1])}</b>` : ''}</p>
      <div class="row"><button class="primary" id="btnAgain">${t('playAgain')}</button><button class="ghost" id="btnMenu">${t('quit')}</button></div>`;
    card.querySelector('#btnAgain').addEventListener('click', () => { this.sfx.play('click'); this.start(); });
    card.querySelector('#btnMenu').addEventListener('click', () => { this.sfx.play('click'); this.toMenu(); });
    this.showScreen('end');
  }

  // ---------- selection ----------
  get viewer() { return this.world.viewer; }
  ownUnits() { return this.sel.filter((e) => !e.dead && e.type === 'unit' && e.owner === this.viewer); }
  recruiters() {
    return this.sel.filter((e) => !e.dead && e.type === 'building' && e.owner === this.viewer && e.def.trains);
  }
  ownBuilding() {
    const b = this.sel[0];
    return this.sel.length === 1 && b && b.type === 'building' && b.owner === this.viewer && !b.dead ? b : null;
  }
  setSelection(list) {
    this.sel = list.filter((e) => e && !e.dead).slice(0, 80);
    this.renderer.selection = this.sel;
    if (!this.ownUnits().some((u) => u.def.role === 'worker')) this.buildMenu = false;
    if (this.mode === 'amove' && !this.ownUnits().length) this.setMode('normal');
    if (this.mode === 'rally' && !this.ownBuilding()) this.setMode('normal');
    this.hud.selT = 0;
  }
  setBoxMode(on) {
    this.boxMode = on;
    this.hud.$box.classList.toggle('on', on);
  }
  boxSelect(box, add) {
    const R = this.renderer, w = this.world;
    const x0 = Math.min(box.x0, box.x1), x1 = Math.max(box.x0, box.x1), y0 = Math.min(box.y0, box.y1), y1 = Math.max(box.y0, box.y1);
    let units = w.units.filter((u) => {
      if (u.dead || u.owner !== this.viewer) return false;
      const s = R.worldToScreen(u.x, u.y, 0.25);
      const r = R.radiusPx(u.x, u.y, u.radius / TILE);
      return s.x + r >= x0 && s.x - r <= x1 && s.y + r >= y0 && s.y - r <= y1;
    });
    // a box over a mixed group keeps the fighters and leaves engineers and harvesters out
    const fighter = (u) => u.def.role !== 'worker' && u.def.role !== 'harvester';
    if (units.some(fighter)) units = units.filter(fighter);
    if (add) units = [...new Set([...this.ownUnits(), ...units])];
    this.setSelection(units);
    this.sfx.play('click');
    if (units.length) haptic('light');
  }
  selectSameOnScreen(kind) {
    const R = this.renderer;
    const units = this.world.units.filter((u) => {
      if (u.dead || u.owner !== this.viewer || u.kind !== kind) return false;
      const s = R.worldToScreen(u.x, u.y);
      return s.x >= 0 && s.x <= R.w && s.y >= 0 && s.y <= R.h;
    });
    this.setSelection(units);
  }
  selectArmy() {
    if (this.state !== 'play') return;
    const army = this.world.units.filter((u) => !u.dead && u.owner === this.viewer && u.def.role !== 'worker' && u.def.role !== 'harvester');
    this.sfx.play('click');
    if (!army.length) return;
    const same = army.length === this.sel.length && army.every((u) => this.sel.includes(u));
    this.setSelection(army);
    if (same) this.centerOnSelection();
  }
  idleWorkers() {
    const w = this.world;
    if (!w || w.viewer < 0) return [];
    return w.units.filter((u) => !u.dead && u.owner === w.viewer && u.def.role === 'worker' && !u.order && !u.dest);
  }
  nextIdle() {
    if (this.state !== 'play') return;
    const idle = this.idleWorkers();
    this.sfx.play('click');
    if (!idle.length) return;
    const u = idle[this.idleIdx++ % idle.length];
    this.setSelection([u]);
    this.renderer.centerOn(u.x, u.y);
  }
  centerOnSelection() {
    const R = this.renderer;
    const list = this.sel.filter((e) => !e.dead);
    if (list.length) {
      const x = list.reduce((s, e) => s + e.x, 0) / list.length, y = list.reduce((s, e) => s + e.y, 0) / list.length;
      R.centerOn(x, y);
    } else {
      const hq = this.world.buildings.find((b) => !b.dead && b.owner === this.viewer && b.kind === FACTIONS[this.world.players[this.viewer].faction].hq);
      if (hq) R.centerOn(hq.x, hq.y);
    }
  }

  // ---------- modes ----------
  setMode(m) {
    this.mode = m;
    if (m !== 'place') { this.renderer.ghost = null; this.place = null; }
    this.hud.hint(m === 'place' ? t('placeHint') : m === 'amove' ? t('amoveHint') : m === 'rally' ? t('rallyHint') : null);
  }

  findSpot(kind, x, y, maxR) {
    const w = this.world, size = BUILDINGS[kind].size;
    const cx = Math.round(x / TILE - size / 2), cy = Math.round(y / TILE - size / 2);
    for (let r = 0; r <= maxR; r++) {
      let best = null, bd = Infinity;
      for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        if (!w.canPlace(this.viewer, kind, cx + dx, cy + dy)) continue;
        const d = dx * dx + dy * dy;
        if (d < bd) { bd = d; best = { tx: cx + dx, ty: cy + dy }; }
      }
      if (best) return best;
    }
    return null;
  }

  startPlace(kind) {
    const w = this.world, R = this.renderer;
    const workers = this.ownUnits().filter((u) => u.def.role === 'worker');
    this.place = { kind, workers };
    const size = BUILDINGS[kind].size;
    const c = R.screenToWorld(R.w / 2, R.h * 0.45);
    let spot = kind === 'root' ? w.findRootSpot(this.viewer, c.x, c.y, 12) : null;
    if (!spot) spot = this.findSpot(kind, c.x, c.y, 12);
    if (!spot && workers.length) spot = kind === 'root' ? w.findRootSpot(this.viewer, workers[0].x, workers[0].y, 14) : this.findSpot(kind, workers[0].x, workers[0].y, 14);
    if (!spot) spot = { tx: Math.round(c.x / TILE - size / 2), ty: Math.round(c.y / TILE - size / 2) };
    R.ghost = { kind, tx: spot.tx, ty: spot.ty, valid: false };
    this.refreshGhost();
    this.buildMenu = false;
    this.setMode('place');
    const s = R.worldToScreen((spot.tx + size / 2) * TILE, (spot.ty + size / 2) * TILE);
    if (s.x < 60 || s.y < 60 || s.x > R.w - 60 || s.y > R.h - 60) R.centerOn((spot.tx + size / 2) * TILE, (spot.ty + size / 2) * TILE);
  }

  refreshGhost() {
    const g = this.renderer.ghost;
    if (!g || !this.world) return;
    g.valid = this.world.canPlace(this.viewer, g.kind, g.tx, g.ty);
  }

  moveGhostTo(x, y) {
    const g = this.renderer.ghost;
    if (!g) return;
    const size = BUILDINGS[g.kind].size;
    g.tx = Math.round(x / TILE - size / 2);
    g.ty = Math.round(y / TILE - size / 2);
    this.refreshGhost();
  }

  confirmPlace() {
    const w = this.world, g = this.renderer.ghost;
    if (!g || !this.place) return;
    const workers = this.place.workers.filter((u) => !u.dead);
    const res = w.place(this.viewer, g.kind, g.tx, g.ty, workers);
    if (typeof res === 'string') {
      const msg = res === 'needs' ? t('needs') + t(BUILDINGS[g.kind].req) : t(res);
      this.hud.toast(msg, 'warn');
      this.sfx.play('error');
      return;
    }
    this.sfx.play('ack');
    haptic('light');
    this.setMode('normal');
  }

  // ---------- commands ----------
  issue(x, y, amove, target) {
    const w = this.world, R = this.renderer;
    const units = this.ownUnits();
    if (!units.length) { this.setMode('normal'); return; }
    let kind;
    if (amove) {
      if (target && (target.type === 'unit' || target.type === 'building') && w.isEnemy(this.viewer, target.owner)) {
        w.cmdAttack(units, target);
        kind = 'attack';
      } else {
        w.cmdMove(units, x, y, true);
        kind = 'amove';
      }
      this.setMode('normal');
    } else kind = w.cmdSmart(units, x, y, target);
    const px = target && kind !== 'move' && kind !== 'amove' ? target.x : x;
    const py = target && kind !== 'move' && kind !== 'amove' ? target.y : y;
    R.ping(px, py, PING[kind] || PING.move);
    this.sfx.play('ack');
    haptic('light');
  }

  setRallyAt(x, y, target) {
    const w = this.world, b = this.ownBuilding();
    if (!b || !b.def.trains) { this.setMode('normal'); return; }
    if (target && !(target.type === 'field' || target.type === 'corpse' || (target.type === 'building' && target.owner === this.viewer))) target = null;
    w.setRally(b, x, y, target);
    this.renderer.ping(target ? target.x : x, target ? target.y : y, PING.rally);
    this.sfx.play('ack');
    this.setMode('normal');
  }

  onTap(sx, sy, { dbl, mouse, shift }) {
    const w = this.world, R = this.renderer, v = this.viewer;
    const p = R.screenToWorld(sx, sy);
    if (this.mode === 'place') {
      if (mouse) this.confirmPlace(); else this.moveGhostTo(p.x, p.y);
      return;
    }
    const e = R.pickAt(sx, sy, mouse ? 4 : 14);
    if (this.mode === 'amove') { this.issue(p.x, p.y, true, e); return; }
    if (this.mode === 'rally') { this.setRallyAt(p.x, p.y, e); return; }
    const own = this.ownUnits();
    if (e && e.type === 'unit' && e.owner === v) {
      // a tap on a soldier takes the whole squad
      const squad = e.squad ? w.units.filter((u) => !u.dead && u.squad === e.squad) : [e];
      if (dbl) this.selectSameOnScreen(e.kind);
      else if (shift) this.setSelection(this.sel.includes(e) ? this.sel.filter((x) => !squad.includes(x)) : [...own, ...squad.filter((x) => !own.includes(x))]);
      else this.setSelection(squad);
      this.sfx.play('click');
      return;
    }
    if (!mouse && own.length) {
      if (e && e.type === 'building' && e.owner === v) {
        const workers = own.filter((u) => u.def.role === 'worker');
        const needsWork = !e.built || (w.players[v].faction === 'humans' && e.hp < e.maxHp);
        const unload = (e.def.dropoff && workers.some((u) => u.carryCorpse > 0)) || (e.def.refinery && e.built && own.some((u) => u.def.role === 'harvester'));
        if (!((workers.length && needsWork) || unload)) { this.setSelection([e]); this.sfx.play('click'); return; }
      }
      this.issue(p.x, p.y, false, e);
      return;
    }
    if (e) {
      if (dbl && e.type === 'building' && e.owner === v) this.setSelection(w.buildings.filter((b) => !b.dead && b.owner === v && b.kind === e.kind));
      else this.setSelection([e]);
      this.sfx.play('click');
    } else if (!shift) this.setSelection([]);
  }

  onCommandAt(sx, sy) {
    if (this.mode === 'place') { this.setMode('normal'); return; }
    const p = this.renderer.screenToWorld(sx, sy);
    const e = this.renderer.pickAt(sx, sy, 4);
    if (this.mode === 'amove') { this.issue(p.x, p.y, true, e); return; }
    if (this.mode !== 'normal') this.setMode('normal');
    const b = this.ownBuilding();
    if (b && b.def.trains && !this.ownUnits().length) { this.setRallyAt(p.x, p.y, e); return; }
    this.issue(p.x, p.y, false, e);
  }

  onCommand(act, kind, off, id) {
    if (this.state !== 'play' || this.paused) return;
    const w = this.world, v = this.viewer, p = w.players[v];
    const units = this.ownUnits();
    const deny = (msg) => { this.hud.toast(msg, 'warn'); this.sfx.play('error'); };
    switch (act) {
      case 'buildmenu':
        if (units.some((u) => u.def.role === 'worker')) { this.buildMenu = true; this.sfx.play('click'); } else deny(t('noWorkers'));
        break;
      case 'back': this.buildMenu = false; this.sfx.play('click'); break;
      case 'build': {
        const d = BUILDINGS[kind];
        if (!w.reqMet(v, kind)) { deny(t('needs') + t(d.req)); return; }
        if (p.res < d.cost) { deny(t('noMoney')); return; }
        // the console builds with the selected workers, or calls the nearest free one
        if (!units.some((u) => u.def.role === 'worker')) {
          const c = this.renderer.viewCenter();
          const all = w.units.filter((u) => !u.dead && u.owner === v && u.def.role === 'worker');
          if (!all.length) { deny(t('noWorkers')); return; }
          const idle = this.idleWorkers();
          const pool = idle.length ? idle : all;
          pool.sort((a, b) => Math.hypot(a.x - c.x, a.y - c.y) - Math.hypot(b.x - c.x, b.y - c.y));
          this.setSelection([pool[0]]);
        }
        this.buildMenu = true;
        this.sfx.play('click');
        this.startPlace(kind);
        break;
      }
      case 'pick': {
        // the army tab lists the production buildings: a tap opens that building's recruiting menu
        const b = w.buildings.find((x) => String(x.id) === String(id) && !x.dead && x.owner === v);
        if (!b) return;
        this.setSelection([b]);
        this.renderer.centerOn(b.x, b.y);
        this.sfx.play('click');
        break;
      }
      case 'untrain': {
        // the newest order of that kind in the selected building(s)
        for (const b of this.recruiters()) {
          for (let i = b.queue.length - 1; i >= 0; i--) {
            if (b.queue[i].kind === kind) { w.cancelTrain(b, i); this.sfx.play('click'); return; }
          }
        }
        break;
      }
      case 'confirm':
        if (this.mode === 'place') this.confirmPlace();
        break;
      case 'cancel': this.setMode('normal'); this.sfx.play('click'); break;
      case 'amove':
        if (units.some((u) => u.weapon && u.def.role !== 'worker')) { this.setMode('amove'); this.sfx.play('click'); }
        break;
      case 'stop':
        if (units.length) { w.cmdStop(units); this.sfx.play('ack'); }
        break;
      case 'collect': {
        let any = false;
        for (const u of units) {
          if (u.def.role !== 'worker') continue;
          const c = w.nearestCorpse(u.x, u.y, TILE * 40);
          if (c) { w.cmdSmart([u], c.x, c.y, c); any = true; }
        }
        if (any) this.sfx.play('ack'); else deny(t('s_idle'));
        break;
      }
      case 'train': {
        // each building recruits on its own: the order goes to the selected one (the least busy
        // of them when several of one kind are selected)
        const list = this.recruiters().filter((b) => b.built && b.def.trains.includes(kind));
        if (!list.length) { deny(t('pickBuilding')); return; }
        list.sort((a, c) => a.queue.length - c.queue.length);
        const err = w.train(list[0], kind);
        if (err) deny(err === 'needs' ? t('needs') + t(UNITS[kind].req) : t(err));
        else { this.sfx.play('click'); haptic('light'); }
        void off;
        break;
      }
      case 'cancelBuild': {
        const b = this.ownBuilding();
        if (b && !b.built) { w.cancelBuilding(b); this.setSelection([]); this.sfx.play('click'); }
        break;
      }
      case 'rally':
        if (this.ownBuilding() && this.ownBuilding().def.trains) { this.setMode('rally'); this.sfx.play('click'); }
        break;
      default:
    }
  }

  onSelAction(act, i, kind) {
    const w = this.world;
    this.sfx.play('click');
    if (act === 'clear') this.setSelection([]);
    else if (act === 'only') { const e = this.sel.filter((x) => !x.dead)[i]; if (e) this.setSelection([e]); }
    else if (act === 'kind') this.setSelection(this.sel.filter((x) => !x.dead && x.kind === kind));
    else if (act === 'cancelq') { const b = this.ownBuilding(); if (b) w.cancelTrain(b, i); }
  }

  // ---------- events and sound ----------
  sound(name, x, y, vol = 1) {
    const v = this.view || (this.view = this.viewInfo());
    const dx = (x - v.x) / v.hw, dy = (y - v.y) / v.hh;
    const d = Math.max(Math.abs(dx), Math.abs(dy));
    const fall = d <= 1.1 ? 1 : Math.max(0, 1 - (d - 1.1) / 1.4);
    if (fall <= 0.03) return;
    this.sfx.play(name, vol * fall * v.near, Math.max(-1, Math.min(1, dx * 0.6)));
  }

  viewInfo() {
    const R = this.renderer, c = R.viewCenter(), k = R.pxScale();
    return { x: c.x, y: c.y, hw: (R.w / 2) * k, hh: (R.h / 2) * k, near: Math.max(0.5, Math.min(1, 1.25 - R.dist / 40)) };
  }

  handleEvents() {
    const w = this.world, ev = w.events;
    this.view = null;
    const live = this.state === 'play';
    const v = w.viewer;
    const vis = (x, y) => v < 0 || w.visible[w.tileIdx(x, y)];
    for (const e of ev) {
      this.renderer.onEvent(e);
      if (!live) continue;
      switch (e.type) {
        case 'shot': if (vis(e.x, e.y) || vis(e.tx, e.ty)) this.sound(WEAPONS[e.w].sfx, e.x, e.y, 0.8); break;
        case 'impact': if (e.kind !== 'glob' && vis(e.x, e.y)) this.sound('explosion', e.x, e.y, 0.6); break;
        case 'death': if (e.vehicle && vis(e.x, e.y)) this.sound('explosion', e.x, e.y, 1); break;
        case 'destroyed':
          this.sound('big', e.x, e.y, 1);
          if (e.owner === v) haptic('heavy');
          break;
        case 'burst': if (vis(e.x, e.y)) this.sound('burst', e.x, e.y, 1); break;
        case 'rise': if (vis(e.x, e.y)) this.sound('rise', e.x, e.y, 1); break;
        case 'built':
          if (e.owner === v) { this.sfx.play('built'); this.hud.toast(t('buildDone') + t(e.kind), 'good'); }
          break;
        case 'trained':
          if (e.owner === v && w.time - this.lastReady > 1.2) { this.lastReady = w.time; this.sfx.play('ready', 0.6); }
          break;
        case 'alert':
          if (e.owner === v) {
            if (this.alerts.length < 8) this.alerts.push({ x: e.x, y: e.y, t: 0 });
            if (w.time - this.lastAlert > 10) {
              this.lastAlert = w.time;
              this.sfx.play('alert');
              this.hud.toast(t('underAttack'), 'bad');
              haptic('medium');
            }
          }
          break;
        case 'error':
          if (e.owner === v) { this.hud.toast(t(e.msg), 'warn'); this.sfx.play('error'); }
          break;
        case 'eliminated':
          if (e.owner !== v) this.hud.toast(t('eliminated'));
          break;
        default:
      }
    }
    ev.length = 0;
  }

  // ---------- loop ----------
  frame(now) {
    requestAnimationFrame(this.frame);
    const real = Math.min(0.1, Math.max(0, (now - this.last) / 1000));
    this.last = now;
    const w = this.world;
    // the menu covers the screen: the old battlefield is neither simulated nor drawn behind it
    const running = w && (this.state === 'end' || (this.state === 'play' && !this.paused && !this.helpOpen));
    if (running) {
      const speed = this.state === 'play' ? this.settings.speed : 1;
      this.acc += real * speed;
      let steps = 0;
      while (this.acc >= TICK && steps < 10) {
        w.tick(TICK);
        this.handleEvents();
        this.acc -= TICK;
        steps++;
      }
      if (steps >= 10) this.acc = 0;
    }
    this.input.update(real);
    for (const a of this.alerts) a.t += real;
    while (this.alerts.length && this.alerts[0].t > 3) this.alerts.shift();
    this.renderer.alerts = this.alerts;
    if (this.mode === 'place') this.refreshGhost();
    if (w && this.state !== 'loading' && this.state !== 'menu') this.renderer.render(running ? real : 0);
    if (this.state === 'play') {
      this.hud.update(real);
      if (w.result && !this.paused) {
        this.endT += real;
        if (this.endT > 1.6) this.showEnd();
      }
    }
  }
}

function boot() {
  try {
    window.__virit = new Game();
  } catch (err) {
    document.body.innerHTML = `<pre style="color:#fff;padding:16px;white-space:pre-wrap">VIRIT failed to start:\n${esc(err && err.stack || err)}</pre>`;
    throw err;
  }
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
else boot();
