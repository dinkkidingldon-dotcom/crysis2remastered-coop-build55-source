// In-game DOM interface: resources, minimap, selection panel, command buttons, toasts.
import { t } from './i18n.js';
import { UNITS, BUILDINGS, FACTIONS } from './config.js';

const SVG = {
  supply: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M9.5 1 3 9.2h4.2L6.3 15 13 6.6H8.7z"/></svg>',
  pause: '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="3" y="2" width="3.6" height="12" rx="1"/><rect x="9.4" y="2" width="3.6" height="12" rx="1"/></svg>',
  box: '<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="3" y="3" width="14" height="14" rx="2" fill="none" stroke="currentColor" stroke-width="2" stroke-dasharray="3 2.4"/></svg>',
  army: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 12l7-6 7 6" fill="none" stroke="currentColor" stroke-width="2.2"/><path d="M3 16l7-6 7 6" fill="none" stroke="currentColor" stroke-width="2.2" opacity=".55"/></svg>',
  idle: '<svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="7" r="3.2"/><path d="M4 17c.6-3.6 3-5.4 6-5.4s5.4 1.8 6 5.4z"/></svg>',
  attack: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 16 15 5M11 4h5v5" fill="none" stroke="currentColor" stroke-width="2.4"/><path d="M3 13l4 4" stroke="currentColor" stroke-width="2.4"/></svg>',
  stop: '<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="4.5" y="4.5" width="11" height="11" rx="2"/></svg>',
  build: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 17h14M5 17V9l5-4 5 4v8" fill="none" stroke="currentColor" stroke-width="2"/><rect x="8.5" y="11" width="3" height="6"/></svg>',
  back: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M12 4l-6 6 6 6" fill="none" stroke="currentColor" stroke-width="2.4"/></svg>',
  ok: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 10.5l4 4 8-9" fill="none" stroke="currentColor" stroke-width="2.6"/></svg>',
  x: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 5l10 10M15 5 5 15" fill="none" stroke="currentColor" stroke-width="2.4"/></svg>',
  rally: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 18V3" stroke="currentColor" stroke-width="2.2"/><path d="M6 3.5h9l-2.4 3.2L15 10H6z"/></svg>',
  corpse: '<svg viewBox="0 0 20 20" aria-hidden="true"><ellipse cx="10" cy="12" rx="6.5" ry="3.6"/><circle cx="15.2" cy="9" r="2.4"/></svg>',
};

const fmtTime = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

export class Hud {
  constructor(game, root) {
    this.g = game;
    this.root = root;
    this.icons = new Map();
    root.innerHTML = `
      <div class="topbar">
        <div class="chip res" id="chipRes"><img id="resIco" alt=""><b id="res">0</b></div>
        <div class="chip sup" id="chipSup">${SVG.supply}<b id="sup">0/0</b></div>
        <div class="chip clock" id="clock">0:00</div>
        <button class="btn-icon" id="btnPause" aria-label="${t('paused')}">${SVG.pause}</button>
      </div>
      <div class="tools">
        <button class="tool" id="btnBox">${SVG.box}<span>${t('boxSelect')}</span></button>
        <button class="tool" id="btnArmy">${SVG.army}<span>${t('army')}</span></button>
        <button class="tool" id="btnIdle">${SVG.idle}<span>${t('idleWorker')}</span><i class="badge" id="idleCount" hidden></i></button>
      </div>
      <div class="mini"><canvas id="mini" aria-label="Minimap"></canvas></div>
      <div class="dock"><div class="sel" id="sel"></div><div class="cmds" id="cmds"></div></div>
      <div class="toasts" id="toasts" aria-live="polite"></div>
      <div class="hint" id="hint" hidden></div>`;
    const $ = (id) => root.querySelector('#' + id);
    this.$res = $('res'); this.$sup = $('sup'); this.$clock = $('clock'); this.$resIco = $('resIco');
    this.$sel = $('sel'); this.$cmds = $('cmds'); this.$toasts = $('toasts'); this.$hint = $('hint');
    this.$mini = $('mini'); this.miniCtx = this.$mini.getContext('2d');
    this.$idle = $('idleCount'); this.$box = $('btnBox');
    this.cmdKey = ''; this.selKey = ''; this.selT = 0; this.last = {};

    const tap = (id, fn) => $(id).addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); this.g.sfx.unlock(); fn(); });
    tap('btnPause', () => this.g.pause());
    tap('btnBox', () => { this.g.boxMode = !this.g.boxMode; this.$box.classList.toggle('on', this.g.boxMode); this.g.sfx.play('click'); });
    tap('btnArmy', () => this.g.selectArmy());
    tap('btnIdle', () => this.g.nextIdle());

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
      this.g.onSelAction(b.dataset.act, Number(b.dataset.i));
    });
    // minimap: tap/drag to move the camera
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
    const res = FACTIONS[p.faction].resource;
    this.resIcon = this.iconUrl(res);
    this.$resIco.src = this.resIcon;
    this.$resIco.alt = t(res);
    this.root.querySelector('#chipRes').title = t(res);
    this.root.querySelector('#chipSup').title = t('supply');
    this.cmdKey = ''; this.selKey = '';
    this.$toasts.innerHTML = '';
    this.$box.classList.toggle('on', g.boxMode);
    this.resize();
  }

  resize() {
    const r = this.$mini.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.miniSize = Math.max(60, Math.round(r.width * dpr));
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
    this.selT -= dt;
    if (this.selT <= 0) { this.selT = 0.15; this.renderSel(); }
    this.renderCmds();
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
      if (!o) return e.target ? t('s_attack') : t('s_idle');
      return t('s_' + o.type) || '';
    }
    if (e.type === 'resource') return `${t('amount')}: ${Math.floor(e.amount)}`;
    return '';
  }

  renderSel() {
    const g = this.g, w = g.world;
    const sel = g.sel.filter((e) => !e.dead);
    if (sel.length !== g.sel.length) g.setSelection(sel);
    if (!sel.length) {
      if (this.selKey !== 'none') { this.selKey = 'none'; this.$sel.classList.add('empty'); this.$sel.innerHTML = `<div class="sel-empty">${t('selectHint')}</div>`; }
      return;
    }
    this.$sel.classList.remove('empty');
    if (sel.length === 1) {
      const e = sel[0];
      const kind = e.type === 'resource' ? 'virit' : e.type === 'corpse' ? null : e.kind;
      const name = e.type === 'resource' ? t('crystal') : e.type === 'corpse' ? t('corpse') : t(e.kind);
      const hp = e.hp != null ? Math.max(0, e.hp / e.maxHp) : null;
      const own = e.owner === w.viewer;
      let queue = '';
      if (e.type === 'building' && own && e.queue.length) {
        queue = '<div class="queue">' + e.queue.map((q, i) => {
          const k = i === 0 ? q.t / UNITS[q.kind].time : 0;
          return `<button class="qslot" data-act="cancelq" data-i="${i}" aria-label="${t('cancel')}"><img src="${this.iconUrl(q.kind)}" alt=""><i style="height:${Math.round(k * 100)}%"></i></button>`;
        }).join('') + '</div>';
      }
      const hpTxt = hp != null ? `${Math.ceil(e.hp)}/${e.maxHp}` : '';
      const st = this.statusOf(e);
      const desc = own && e.type !== 'resource' ? t('d_' + e.kind) : '';
      const html = `<div class="sel-one">
          ${kind ? `<img class="portrait" src="${this.iconUrl(kind, e.owner >= 0 ? e.owner : undefined)}" alt="">` : ''}
          <div class="info">
            <div class="nm">${name}</div>
            ${hp != null ? `<div class="hpbar"><i style="width:${Math.round(hp * 100)}%;background:${hp > 0.6 ? 'var(--good)' : hp > 0.3 ? 'var(--warn)' : 'var(--bad)'}"></i></div>` : ''}
            <div class="st">${[hpTxt, st].filter(Boolean).join(' · ')}</div>
            ${queue || (desc ? `<div class="desc">${desc}</div>` : '')}
          </div>
          <button class="x" data-act="clear" data-i="0" aria-label="${t('deselect')}">${SVG.x}</button>
        </div>`;
      if (html !== this.selKey) { this.selKey = html; this.$sel.innerHTML = html; }
      return;
    }
    const shown = sel.slice(0, 18);
    const html = `<div class="sel-many"><div class="grid">${shown.map((u, i) => {
      const hp = u.hp / u.maxHp;
      return `<button class="u" data-act="only" data-i="${i}"><img src="${this.iconUrl(u.kind, u.owner)}" alt="${t(u.kind)}"><i style="width:${Math.round(hp * 100)}%;background:${hp > 0.6 ? 'var(--good)' : hp > 0.3 ? 'var(--warn)' : 'var(--bad)'}"></i></button>`;
    }).join('')}${sel.length > 18 ? `<span class="more">+${sel.length - 18}</span>` : ''}</div>
      <div class="count">${sel.length}</div>
      <button class="x" data-act="clear" data-i="0" aria-label="${t('deselect')}">${SVG.x}</button></div>`;
    if (html !== this.selKey) { this.selKey = html; this.$sel.innerHTML = html; }
  }

  btn(act, kind, label, opts = {}) {
    const icon = opts.svg || `<img src="${this.iconUrl(kind)}" alt="">`;
    const cost = opts.cost != null ? `<span class="cost"><img src="${this.resIcon}" alt="">${opts.cost}</span>` : '';
    return `<button class="cmd${opts.off ? ' off' : ''}${opts.on ? ' on' : ''}${opts.wide ? ' wide' : ''}" data-act="${act}" data-kind="${kind || ''}" title="${opts.title || label}">${icon}<span class="nm">${label}</span>${cost}</button>`;
  }

  pressCmd(i) {
    const b = this.$cmds.children[i];
    if (b) this.g.onCommand(b.dataset.act, b.dataset.kind, b.classList.contains('off'));
  }

  renderCmds() {
    const g = this.g, w = g.world;
    const p = w.players[w.viewer];
    const F = FACTIONS[p.faction];
    const own = g.sel.filter((e) => !e.dead && e.owner === w.viewer);
    let html = '';
    let key = g.mode + '|' + g.buildMenu + '|' + Math.floor(p.res / 5) + '|';
    if (g.mode === 'place') {
      const valid = g.place && g.renderer.ghost && g.renderer.ghost.valid;
      key += valid;
      html = this.btn('confirm', '', t('confirm'), { svg: SVG.ok, off: !valid, wide: true }) + this.btn('cancel', '', t('cancel'), { svg: SVG.x });
    } else if (g.mode === 'amove') {
      html = this.btn('cancel', '', t('cancel'), { svg: SVG.x, wide: true });
    } else if (own.length && own[0].type === 'unit') {
      const workers = own.filter((u) => u.def.role === 'worker');
      key += own.length + '|' + workers.length;
      if (g.buildMenu && workers.length) {
        for (const k of F.builds) {
          const d = BUILDINGS[k];
          const req = w.reqMet(w.viewer, k);
          key += req ? 1 : 0;
          html += this.btn('build', k, t(k), { cost: d.cost, off: !req || p.res < d.cost, title: `${t(k)}: ${t('d_' + k)}` });
        }
        html += this.btn('back', '', t('back'), { svg: SVG.back });
      } else {
        const fighters = own.filter((u) => u.weapon && u.def.role !== 'worker');
        if (fighters.length) html += this.btn('amove', '', t('attackMove'), { svg: SVG.attack });
        html += this.btn('stop', '', t('stop'), { svg: SVG.stop });
        if (workers.length) html += this.btn('buildmenu', '', t('build'), { svg: SVG.build });
        if (workers.length && p.faction === 'infected') html += this.btn('collect', '', t('collect'), { svg: SVG.corpse });
      }
    } else if (own.length === 1 && own[0].type === 'building') {
      const b = own[0];
      key += b.id + '|' + b.built;
      if (!b.built) html = this.btn('cancelBuild', '', t('cancelBuild'), { svg: SVG.x, wide: true });
      else if (b.def.trains) {
        for (const k of b.def.trains) {
          const d = UNITS[k];
          const req = w.reqMet(w.viewer, k);
          key += req ? 1 : 0;
          html += this.btn('train', k, t(k), { cost: d.cost, off: !req || p.res < d.cost || b.queue.length >= 5, title: `${t(k)}: ${t('d_' + k)}` });
        }
        html += this.btn('rally', '', t('rally'), { svg: SVG.rally });
      }
    }
    if (key !== this.cmdKey || html !== this.cmdHtml) {
      this.cmdKey = key;
      if (html !== this.cmdHtml) { this.cmdHtml = html; this.$cmds.innerHTML = html; }
    }
  }
}
