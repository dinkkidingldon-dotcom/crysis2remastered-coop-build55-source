// In-game interface: a command console on the right (radar, economy, production tabs with cameos,
// selection and context orders), quick tools on the left, toasts and hints over the battlefield.
import { t } from './i18n.js';
import { UNITS, BUILDINGS, FACTIONS } from './config.js';

const SVG = {
  supply: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M9.5 1 3 9.2h4.2L6.3 15 13 6.6H8.7z"/></svg>',
  pause: '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="3" y="2" width="3.6" height="12" rx="0.6"/><rect x="9.4" y="2" width="3.6" height="12" rx="0.6"/></svg>',
  box: '<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="3" y="3" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-dasharray="3 2.4"/></svg>',
  army: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 12l7-6 7 6" fill="none" stroke="currentColor" stroke-width="2.2"/><path d="M3 16l7-6 7 6" fill="none" stroke="currentColor" stroke-width="2.2" opacity=".55"/></svg>',
  idle: '<svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="7" r="3.2"/><path d="M4 17c.6-3.6 3-5.4 6-5.4s5.4 1.8 6 5.4z"/></svg>',
  attack: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 16 15 5M11 4h5v5" fill="none" stroke="currentColor" stroke-width="2.4"/><path d="M3 13l4 4" stroke="currentColor" stroke-width="2.4"/></svg>',
  stop: '<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="5" y="5" width="10" height="10"/></svg>',
  ok: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 10.5l4 4 8-9" fill="none" stroke="currentColor" stroke-width="2.6"/></svg>',
  x: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 5l10 10M15 5 5 15" fill="none" stroke="currentColor" stroke-width="2.4"/></svg>',
  rally: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 18V3" stroke="currentColor" stroke-width="2.2"/><path d="M6 3.5h9l-2.4 3.2L15 10H6z"/></svg>',
  corpse: '<svg viewBox="0 0 20 20" aria-hidden="true"><ellipse cx="10" cy="12" rx="6.5" ry="3.6"/><circle cx="15.2" cy="9" r="2.4"/></svg>',
  lock: '<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="4.5" y="9" width="11" height="8" rx="1"/><path d="M7 9V6.5a3 3 0 0 1 6 0V9" fill="none" stroke="currentColor" stroke-width="2"/></svg>',
  build: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 17h14M5 17V9l5-4 5 4v8" fill="none" stroke="currentColor" stroke-width="2"/><rect x="8.5" y="11" width="3" height="6"/></svg>',
};

const fmtTime = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const hpColor = (k) => (k > 0.6 ? 'var(--good)' : k > 0.3 ? 'var(--warn)' : 'var(--bad)');

export class Hud {
  constructor(game, root) {
    this.g = game;
    this.root = root;
    this.icons = new Map();
    this.tab = 'build';
    root.innerHTML = `
      <div class="tools">
        <button class="tool" id="btnBox" title="${t('boxSelect')}">${SVG.box}<span>${t('boxSelect')}</span></button>
        <button class="tool" id="btnArmy" title="${t('army')}">${SVG.army}<span>${t('army')}</span></button>
        <button class="tool" id="btnIdle" title="${t('idleWorker')}">${SVG.idle}<span>${t('idleWorker')}</span><i class="badge" id="idleCount" hidden></i></button>
      </div>
      <aside class="side" id="side">
        <div class="side-top">
          <div class="radar"><canvas id="mini" aria-label="${t('radar')}"></canvas></div>
          <div class="econ">
            <div class="meter res" id="chipRes"><img id="resIco" alt=""><b id="res">0</b></div>
            <div class="meter sup" id="chipSup">${SVG.supply}<b id="sup">0/0</b></div>
            <div class="econ-row">
              <span class="clock" id="clock">0:00</span>
              <button class="btn-icon" id="btnPause" aria-label="${t('paused')}">${SVG.pause}</button>
            </div>
          </div>
        </div>
        <div class="tabs" role="tablist">
          <button role="tab" data-tab="build" id="tabBuild">${t('tabBuild')}</button>
          <button role="tab" data-tab="army" id="tabArmy">${t('tabArmy')}<i class="badge" id="armyQ" hidden></i></button>
        </div>
        <div class="cameos" id="cameos"></div>
        <div class="selpanel">
          <div class="sel" id="sel"></div>
          <div class="cmds" id="cmds"></div>
        </div>
      </aside>
      <div class="toasts" id="toasts" aria-live="polite"></div>
      <div class="hint" id="hint" hidden></div>`;
    const $ = (id) => root.querySelector('#' + id);
    this.$side = $('side');
    this.$res = $('res'); this.$sup = $('sup'); this.$clock = $('clock'); this.$resIco = $('resIco');
    this.$sel = $('sel'); this.$cmds = $('cmds'); this.$toasts = $('toasts'); this.$hint = $('hint');
    this.$cameos = $('cameos'); this.$armyQ = $('armyQ');
    this.$mini = $('mini'); this.miniCtx = this.$mini.getContext('2d');
    this.$idle = $('idleCount'); this.$box = $('btnBox');
    this.cmdKey = ''; this.selKey = ''; this.camKey = ''; this.selT = 0; this.last = {};

    const tap = (id, fn) => $(id).addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); this.g.sfx.unlock(); fn(); });
    tap('btnPause', () => this.g.pause());
    tap('btnBox', () => { this.g.boxMode = !this.g.boxMode; this.$box.classList.toggle('on', this.g.boxMode); this.g.sfx.play('click'); });
    tap('btnArmy', () => this.g.selectArmy());
    tap('btnIdle', () => this.g.nextIdle());
    tap('tabBuild', () => this.setTab('build', true));
    tap('tabArmy', () => this.setTab('army', true));

    this.$cameos.addEventListener('pointerdown', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      e.preventDefault(); e.stopPropagation();
      this.g.sfx.unlock();
      if (e.button === 2) this.g.onCommand('untrain', b.dataset.kind);
      else this.g.onCommand(b.dataset.act, b.dataset.kind, b.classList.contains('off'), b.dataset.id);
    });
    this.$cameos.addEventListener('contextmenu', (e) => e.preventDefault());
    this.$cmds.addEventListener('pointerdown', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      e.preventDefault(); e.stopPropagation();
      this.g.sfx.unlock();
      this.g.onCommand(b.dataset.act, b.dataset.kind, b.classList.contains('off'));
    });
    this.$sel.addEventListener('pointerdown', (e) => {
      const b = e.target.closest('[data-act]');
      if (!b) return;
      e.preventDefault(); e.stopPropagation();
      this.g.onSelAction(b.dataset.act, Number(b.dataset.i), b.dataset.kind);
    });
    // the console swallows touches so they never reach the battlefield underneath
    this.$side.addEventListener('pointerdown', (e) => e.stopPropagation());
    // radar: tap/drag to move the camera
    let miniDrag = false;
    const miniMove = (e) => {
      const r = this.$mini.getBoundingClientRect();
      const map = this.g.world.map;
      const x = ((e.clientX - r.left) / r.width) * map.pxW, y = ((e.clientY - r.top) / r.height) * map.pxH;
      this.g.renderer.centerOn(x, y);
      this.g.input.vel.x = this.g.input.vel.y = 0;
    };
    this.$mini.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); miniDrag = true; this.$mini.setPointerCapture(e.pointerId); miniMove(e); });
    this.$mini.addEventListener('pointermove', (e) => { if (miniDrag) miniMove(e); });
    const end = () => { miniDrag = false; };
    this.$mini.addEventListener('pointerup', end);
    this.$mini.addEventListener('pointercancel', end);
  }

  setup() {
    const g = this.g, w = g.world, p = w.players[w.viewer];
    this.icons.clear();
    const F = FACTIONS[p.faction];
    this.root.dataset.fac = p.faction;
    this.resIcon = this.iconUrl(F.resource);
    this.$resIco.src = this.resIcon;
    this.$resIco.alt = t(F.resource);
    this.root.querySelector('#chipRes').title = t(F.resource);
    this.root.querySelector('#chipSup').title = t('supply');
    this.buildKinds = F.builds.slice();
    this.cmdKey = ''; this.selKey = ''; this.camKey = ''; this.cmdHtml = '';
    this.$toasts.innerHTML = '';
    this.$box.classList.toggle('on', g.boxMode);
    this.setTab('build');
    this.resize();
  }

  // the part of the screen the console covers: 'right' panel in landscape, 'bottom' in portrait
  sideRect() {
    if (this.root.hidden) return null;
    const r = this.$side.getBoundingClientRect();
    if (!r.width || !r.height) return null;
    return r.left > 1 ? { edge: 'right', size: window.innerWidth - r.left } : { edge: 'bottom', size: window.innerHeight - r.top };
  }

  resize() {
    const r = this.$mini.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.miniSize = Math.max(60, Math.round(Math.min(r.width, r.height) * dpr));
    this.$mini.width = this.miniSize;
    this.$mini.height = this.miniSize;
  }

  iconUrl(kind, owner) {
    const w = this.g.world;
    const p = w.players[owner ?? w.viewer] || w.players[0];
    const key = kind + '|' + p.colorIdx;
    let u = this.icons.get(key);
    if (!u) {
      const c = this.g.renderer.icon(kind, p.colorIdx, 128);
      u = c.toDataURL ? c.toDataURL() : '';
      this.icons.set(key, u);
    }
    return u;
  }

  setTab(tab, user = false) {
    this.tab = tab;
    if (user) { this.g.sfx.play('click'); this.tabPinned = 3; }
    for (const b of this.root.querySelectorAll('.tabs button')) b.setAttribute('aria-selected', String(b.dataset.tab === tab));
    this.camKey = '';
  }

  toast(msg, kind = '') {
    const d = document.createElement('div');
    d.className = 'toast ' + kind;
    d.textContent = msg;
    this.$toasts.prepend(d);
    while (this.$toasts.children.length > 3) this.$toasts.lastChild.remove();
    setTimeout(() => d.classList.add('out'), 2400);
    setTimeout(() => d.remove(), 2900);
  }

  hint(text) {
    if (!text) { this.$hint.hidden = true; return; }
    this.$hint.hidden = false;
    this.$hint.textContent = text;
  }

  set(el, key, val) {
    if (this.last[key] !== val) { this.last[key] = val; el.textContent = val; }
  }

  update(dt) {
    const g = this.g, w = g.world;
    if (!w) return;
    const p = w.players[w.viewer];
    this.set(this.$res, 'res', String(Math.floor(p.res)));
    this.set(this.$sup, 'sup', `${p.supplyUsed}/${p.supplyCap}`);
    this.$sup.parentElement.classList.toggle('warn', p.supplyUsed >= p.supplyCap && p.supplyCap < 100);
    this.set(this.$clock, 'clock', fmtTime(w.time));
    const idle = g.idleWorkers().length;
    this.set(this.$idle, 'idle', idle ? String(idle) : '');
    this.$idle.hidden = !idle;
    g.renderer.drawMinimap(this.miniCtx, this.miniSize, dt);
    if (this.tabPinned > 0) this.tabPinned -= dt;
    this.selT -= dt;
    if (this.selT <= 0) { this.selT = 0.15; this.autoTab(); this.renderSel(); this.renderCameos(); }
    this.renderCmds();
  }

  // follow the selection: a worker opens construction, a production building opens the army tab
  autoTab() {
    if (this.tabPinned > 0) return;
    const g = this.g;
    const own = g.sel.filter((e) => !e.dead && e.owner === g.world.viewer);
    const key = own.map((e) => e.id).join(',');
    if (key === this.autoKey) return;
    this.autoKey = key;
    if (own.length === 1 && own[0].type === 'building' && own[0].def.trains) this.setTab('army');
    else if (own.some((e) => e.type === 'unit' && e.def.role === 'worker')) this.setTab('build');
  }

  // own production buildings selected right now (all of one kind), or null
  recruiters() {
    const g = this.g, v = g.world.viewer;
    const list = g.sel.filter((e) => !e.dead && e.type === 'building' && e.owner === v && e.def.trains);
    return list.length && list.every((b) => b.kind === list[0].kind) ? list : null;
  }

  cameo(act, kind, o) {
    const state = (o.locked ? ' locked' : o.off ? ' off' : '') + (o.cls ? ' ' + o.cls : '');
    const prog = o.progress > 0 ? `<i class="prog" style="--k:${o.progress.toFixed(3)}"></i>` : '';
    const cnt = o.count ? `<b class="cnt">${o.count}</b>` : '';
    const cost = `<span class="cost${o.poor ? ' poor' : ''}"><img src="${this.resIcon}" alt="">${o.cost}</span>`;
    const lock = o.locked ? `<span class="lock">${SVG.lock}<em>${o.lockText}</em></span>` : '';
    const sq = o.squad > 1 ? `<b class="sq">×${o.squad}</b>` : '';
    const now = o.now ? `<img class="now" src="${this.iconUrl(o.now)}" alt="">` : '';
    return `<button class="cameo${state}" data-act="${act}" data-kind="${kind}"${o.id != null ? ` data-id="${o.id}"` : ''} title="${o.title}">
      <img class="pic" src="${this.iconUrl(kind)}" alt="">${prog}${cnt}${sq}${now}${o.cost != null ? cost : ''}${lock}<span class="nm">${o.name || t(kind)}</span></button>`;
  }

  renderCameos() {
    const g = this.g, w = g.world, v = w.viewer, p = w.players[v];
    let html = '';
    let queued = 0;
    for (const b of w.buildings) if (!b.dead && b.owner === v && b.queue) queued += b.queue.length;
    this.$armyQ.hidden = !queued;
    this.set(this.$armyQ, 'armyQ', queued ? String(queued) : '');
    if (this.tab === 'build') {
      const placing = g.mode === 'place' && g.place ? g.place.kind : null;
      for (const k of this.buildKinds) {
        const d = BUILDINGS[k];
        const req = w.reqMet(v, k);
        html += this.cameo('build', k, {
          cost: d.cost, poor: p.res < d.cost, locked: !req, off: req && p.res < d.cost,
          lockText: req ? '' : t(d.req), title: `${t(k)} · ${d.cost}\n${t('d_' + k)}`,
          count: placing === k ? '●' : 0,
        });
      }
    } else {
      const rec = this.recruiters();
      if (rec) {
        // the recruiting menu of the selected building (or of several of the same kind)
        const built = rec.filter((b) => b.built);
        for (const k of rec[0].def.trains) {
          const d = UNITS[k];
          const req = w.reqMet(v, k);
          let count = 0, progress = 0;
          for (const b of built) b.queue.forEach((q, i) => { if (q.kind === k) { count++; if (i === 0) progress = Math.max(progress, q.t / d.time); } });
          const n = d.squad || 1, cost = d.cost * n;
          const locked = !built.length || !req;
          html += this.cameo('train', k, {
            cost, poor: p.res < cost, locked, off: !locked && p.res < cost, squad: n,
            lockText: !built.length ? t('s_constructing') : t(d.req), title: `${t(k)}${n > 1 ? ' ×' + n : ''} · ${cost}\n${t('d_' + k)}`,
            progress, count,
          });
        }
      } else {
        // no recruiter selected: every production building, tap one to open its menu
        const list = w.buildings.filter((b) => !b.dead && b.owner === v && b.def.trains);
        const seen = {};
        for (const b of list) {
          seen[b.kind] = (seen[b.kind] || 0) + 1;
          const many = list.filter((x) => x.kind === b.kind).length > 1;
          const q = b.queue[0];
          html += this.cameo('pick', b.kind, {
            id: b.id, name: t(b.kind) + (many ? ' ' + seen[b.kind] : ''), title: t('pickBuilding'),
            locked: !b.built, lockText: t('s_constructing'), count: b.queue.length,
            progress: q ? q.t / UNITS[q.kind].time : 0, now: q ? q.kind : null, cls: 'bld',
          });
        }
        if (!list.length) html = `<div class="cameo-hint">${t('noRecruiters')}</div>`;
      }
    }
    if (html !== this.camKey) { this.camKey = html; this.$cameos.innerHTML = html; }
  }

  statusOf(e) {
    if (e.type === 'building') {
      if (!e.built) return `${t('s_constructing')} ${Math.floor(e.progress * 100)}%`;
      if (e.blocked) return t('s_blocked');
      if (e.queue.length) return t('s_training');
      return '';
    }
    if (e.type === 'unit') {
      const o = e.order;
      const load = e.def.role === 'harvester' ? ` · ${Math.floor(e.carry)}/${e.def.cap}` : '';
      if (!o) return (e.target ? t('s_attack') : t('s_idle')) + load;
      if (o.type === 'harvest' && (o.phase === 'return' || o.phase === 'unload')) return t('s_' + o.phase) + load;
      return (t('s_' + o.type) || '') + load;
    }
    if (e.type === 'field') {
      const f = this.g.world.fields[e.id];
      return `${t('amount')}: ${Math.floor(f.total)} / ${Math.floor(f.max)}`;
    }
    return '';
  }

  renderSel() {
    const g = this.g, w = g.world;
    const sel = g.sel.filter((e) => !e.dead);
    if (sel.length !== g.sel.length) g.setSelection(sel);
    if (!sel.length) {
      if (this.selKey !== 'none') { this.selKey = 'none'; this.$sel.className = 'sel empty'; this.$sel.innerHTML = `<div class="sel-empty">${t('selectHint')}</div>`; }
      return;
    }
    this.$sel.className = 'sel';
    if (sel.length === 1) {
      const e = sel[0];
      const kind = e.type === 'field' ? 'virit' : e.type === 'corpse' ? null : e.kind;
      const name = e.type === 'field' ? t('field') : e.type === 'corpse' ? t('corpse') : t(e.kind);
      const hp = e.hp != null ? Math.max(0, e.hp / e.maxHp) : null;
      const own = e.owner === w.viewer;
      let queue = '';
      if (e.type === 'building' && own && e.queue.length) {
        queue = '<div class="queue">' + e.queue.map((q, i) => {
          const k = i === 0 ? q.t / UNITS[q.kind].time : 0;
          return `<button class="qslot" data-act="cancelq" data-i="${i}" aria-label="${t('cancel')}"><img src="${this.iconUrl(q.kind)}" alt=""><i style="height:${Math.round((1 - k) * 100)}%"></i></button>`;
        }).join('') + '</div>';
      }
      const hpTxt = hp != null ? `${Math.ceil(e.hp)}/${e.maxHp}` : '';
      const st = this.statusOf(e);
      const html = `<div class="sel-one">
          ${kind ? `<img class="portrait" src="${this.iconUrl(kind, e.owner >= 0 ? e.owner : undefined)}" alt="">` : ''}
          <div class="info">
            <div class="nm">${name}</div>
            ${hp != null ? `<div class="hpbar"><i style="width:${Math.round(hp * 100)}%;background:${hpColor(hp)}"></i></div>` : ''}
            <div class="st">${[hpTxt, st].filter(Boolean).join(' · ')}</div>
            ${queue}
          </div>
          <button class="x" data-act="clear" data-i="0" aria-label="${t('deselect')}">${SVG.x}</button>
        </div>`;
      if (html !== this.selKey) { this.selKey = html; this.$sel.innerHTML = html; }
      return;
    }
    // several: grouped by kind, tap a group to keep only it
    const groups = new Map();
    for (const u of sel) {
      const gr = groups.get(u.kind) || { kind: u.kind, owner: u.owner, n: 0, hp: 0 };
      gr.n++; gr.hp += u.hp / u.maxHp;
      groups.set(u.kind, gr);
    }
    const html = `<div class="sel-many"><div class="grid">${[...groups.values()].map((gr) => {
      const hp = gr.hp / gr.n;
      return `<button class="u" data-act="kind" data-i="0" data-kind="${gr.kind}" title="${t(gr.kind)}"><img src="${this.iconUrl(gr.kind, gr.owner)}" alt="${t(gr.kind)}"><b>${gr.n}</b><i style="width:${Math.round(hp * 100)}%;background:${hpColor(hp)}"></i></button>`;
    }).join('')}</div>
      <div class="count">${sel.length}</div>
      <button class="x" data-act="clear" data-i="0" aria-label="${t('deselect')}">${SVG.x}</button></div>`;
    if (html !== this.selKey) { this.selKey = html; this.$sel.innerHTML = html; }
  }

  btn(act, label, svg, opts = {}) {
    return `<button class="cmd${opts.off ? ' off' : ''}${opts.on ? ' on' : ''}${opts.wide ? ' wide' : ''}${opts.primary ? ' primary' : ''}" data-act="${act}" title="${label}">${svg}<span class="nm">${label}</span></button>`;
  }

  // digit hotkeys press the cameos of the open tab
  pressCmd(i) {
    const b = this.$cameos.children[i];
    if (b) this.g.onCommand(b.dataset.act, b.dataset.kind, b.classList.contains('off'), b.dataset.id);
  }

  renderCmds() {
    const g = this.g, w = g.world;
    const p = w.players[w.viewer];
    const own = g.sel.filter((e) => !e.dead && e.owner === w.viewer);
    let html = '';
    if (g.mode === 'place') {
      const valid = g.place && g.renderer.ghost && g.renderer.ghost.valid;
      html = this.btn('confirm', t('confirm'), SVG.ok, { off: !valid, wide: true, primary: true }) + this.btn('cancel', t('cancel'), SVG.x);
    } else if (g.mode === 'amove' || g.mode === 'rally') {
      html = this.btn('cancel', t('cancel'), SVG.x, { wide: true });
    } else if (own.length && own[0].type === 'unit') {
      const workers = own.filter((u) => u.def.role === 'worker');
      const fighters = own.filter((u) => u.weapon && u.def.role !== 'worker');
      if (fighters.length) html += this.btn('amove', t('attackMove'), SVG.attack);
      html += this.btn('stop', t('stop'), SVG.stop);
      if (workers.length && p.faction === 'infected') html += this.btn('collect', t('collect'), SVG.corpse);
    } else if (own.length === 1 && own[0].type === 'building') {
      const b = own[0];
      if (!b.built) html = this.btn('cancelBuild', t('cancelBuild'), SVG.x, { wide: true });
      else if (b.def.trains) html += this.btn('rally', t('rally'), SVG.rally);
    }
    if (html !== this.cmdHtml) { this.cmdHtml = html; this.$cmds.innerHTML = html; this.$cmds.hidden = !html; }
  }
}
