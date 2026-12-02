// Touch, mouse and keyboard input. Turns raw pointer events into camera moves, taps, box selection,
// placement drags and commands; the game object decides what a tap means.
import { TILE, BUILDINGS } from './config.js';

const TAP_MOVE = 10;      // px a finger may drift and still count as a tap
const LONG_PRESS = 0.38;  // s to start box selection with one finger
const DOUBLE_TAP = 0.32;  // s between taps for a double tap

export class Input {
  constructor(game, canvas) {
    this.g = game;
    this.canvas = canvas;
    this.ptrs = new Map();
    this.gesture = null;     // 'pending' | 'pan' | 'box' | 'pinch' | 'ghost' | 'mousebox' | 'mpan'
    this.vel = { x: 0, y: 0 };
    this.keys = new Set();
    this.lastTap = { t: -9, x: 0, y: 0 };
    this.hover = null;
    this.time = 0;

    const opt = { passive: false };
    canvas.addEventListener('pointerdown', (e) => this.down(e), opt);
    window.addEventListener('pointermove', (e) => this.move(e), opt);
    window.addEventListener('pointerup', (e) => this.up(e), opt);
    window.addEventListener('pointercancel', (e) => this.up(e, true), opt);
    canvas.addEventListener('wheel', (e) => this.wheel(e), opt);
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('keydown', (e) => this.keydown(e));
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => { this.keys.clear(); this.ptrs.clear(); this.gesture = null; });
  }

  pos(e) {
    const r = this.canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  get active() { return this.g.state === 'play' && !this.g.paused && this.g.world; }

  down(e) {
    if (!this.active) return;
    e.preventDefault();
    this.g.sfx.unlock();
    try { this.canvas.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    const p = this.pos(e);
    const touch = e.pointerType !== 'mouse';
    this.ptrs.set(e.pointerId, { x: p.x, y: p.y, sx: p.x, sy: p.y, t: this.time, touch, button: e.button, shift: e.shiftKey });
    this.vel.x = this.vel.y = 0;
    const g = this.g;

    if (this.ptrs.size === 2) {
      // second finger: switch to pinch, abandon whatever the first finger was doing
      const [a, b] = [...this.ptrs.values()];
      this.gesture = 'pinch';
      this.pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 };
      g.renderer.box = null;
      return;
    }
    if (this.ptrs.size > 2) return;

    if (!touch) {
      if (e.button === 2) { this.gesture = null; g.onCommandAt(p.x, p.y); return; }
      if (e.button === 1) { this.gesture = 'mpan'; return; }
      if (g.mode === 'place') { this.updateHoverGhost(p); this.gesture = 'mclick'; return; }
      this.gesture = 'mousebox';
      return;
    }
    if (g.mode === 'place' && this.nearGhost(p)) { this.gesture = 'ghost'; this.ghostStart = { ...g.renderer.ghost }; return; }
    this.gesture = g.boxMode ? 'box' : 'pending';
  }

  nearGhost(p) {
    const R = this.g.renderer, gh = R.ghost;
    if (!gh) return false;
    const size = BUILDINGS[gh.kind].size;
    const cx = (gh.tx + size / 2) * TILE, cy = (gh.ty + size / 2) * TILE;
    const s = R.worldToScreen(cx, cy, 0.4);
    return Math.hypot(p.x - s.x, p.y - s.y) < R.radiusPx(cx, cy, size * 0.75) + 30;
  }

  move(e) {
    const pt = this.ptrs.get(e.pointerId);
    const g = this.g;
    if (!pt) {
      if (e.pointerType === 'mouse' && this.active) {
        const p = this.pos(e);
        this.hover = p;
        if (g.mode === 'place') this.updateHoverGhost(p);
      }
      return;
    }
    e.preventDefault();
    const p = this.pos(e);
    const dx = p.x - pt.x, dy = p.y - pt.y;
    pt.x = p.x; pt.y = p.y;
    const R = g.renderer;
    if (this.gesture === 'pinch' && this.ptrs.size >= 2) {
      const [a, b] = [...this.ptrs.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      if (this.pinch.d > 0) R.zoomAt(mx, my, d / this.pinch.d);
      R.pan(mx - this.pinch.mx, my - this.pinch.my);
      this.pinch = { d, mx, my };
      return;
    }
    const moved = Math.hypot(p.x - pt.sx, p.y - pt.sy);
    switch (this.gesture) {
      case 'pending':
        if (moved > TAP_MOVE) { this.gesture = 'pan'; this.panBy(p.x - pt.sx, p.y - pt.sy, 0); }
        break;
      case 'pan':
      case 'mpan':
        this.panBy(dx, dy, e.timeStamp);
        break;
      case 'box':
        R.box = { x0: pt.sx, y0: pt.sy, x1: p.x, y1: p.y };
        break;
      case 'mousebox':
        if (moved > 5) R.box = { x0: pt.sx, y0: pt.sy, x1: p.x, y1: p.y };
        break;
      case 'mclick':
        this.updateHoverGhost(p);
        break;
      case 'ghost': {
        const gh = R.ghost;
        if (!gh) break;
        const w0 = R.screenToWorld(pt.sx, pt.sy), w1 = R.screenToWorld(p.x, p.y);
        gh.tx = this.ghostStart.tx + Math.round((w1.x - w0.x) / TILE);
        gh.ty = this.ghostStart.ty + Math.round((w1.y - w0.y) / TILE);
        g.refreshGhost();
        break;
      }
      default:
    }
  }

  panBy(dx, dy, ts) {
    const R = this.g.renderer;
    R.pan(dx, dy);
    if (ts) {
      const dt = Math.max(1, ts - (this.lastPanTs || ts - 16)) / 1000;
      this.lastPanTs = ts;
      const k = 0.35;
      this.vel.x = this.vel.x * (1 - k) + (-dx / dt) * k;
      this.vel.y = this.vel.y * (1 - k) + (-dy / dt) * k;
    }
  }

  up(e, cancelled = false) {
    const pt = this.ptrs.get(e.pointerId);
    if (!pt) return;
    this.ptrs.delete(e.pointerId);
    const g = this.g;
    const R = g.renderer;
    if (!this.active) { this.gesture = null; R.box = null; return; }
    const p = this.pos(e);
    const gest = this.gesture;
    if (gest === 'pinch') {
      if (this.ptrs.size === 0) this.gesture = null;
      this.vel.x = this.vel.y = 0;
      return;
    }
    if (this.ptrs.size) return;
    this.gesture = null;
    if (cancelled) { R.box = null; return; }
    switch (gest) {
      case 'pending':
        this.vel.x = this.vel.y = 0;
        this.tap(p, false, pt.shift);
        break;
      case 'pan':
        if (this.time - pt.t < 0.05 || e.timeStamp - (this.lastPanTs || 0) > 80) this.vel.x = this.vel.y = 0;
        break;
      case 'box':
      case 'mousebox':
        if (R.box) {
          g.boxSelect(R.box, pt.shift);
          R.box = null;
          if (gest === 'box' && g.boxMode) g.setBoxMode(false);
        } else if (gest === 'mousebox') this.tap(p, true, pt.shift);
        break;
      case 'mclick':
        g.onCommand('confirm');
        break;
      case 'ghost':
        if (Math.hypot(p.x - pt.sx, p.y - pt.sy) < TAP_MOVE) this.tap(p, false, false);
        break;
      default:
    }
  }

  tap(p, mouse, shift) {
    const dbl = this.time - this.lastTap.t < DOUBLE_TAP && Math.hypot(p.x - this.lastTap.x, p.y - this.lastTap.y) < 30;
    this.lastTap = dbl ? { t: -9, x: 0, y: 0 } : { t: this.time, x: p.x, y: p.y };
    this.g.onTap(p.x, p.y, { dbl, mouse, shift });
  }

  updateHoverGhost(p) {
    const g = this.g, R = g.renderer;
    if (!R.ghost) return;
    const w = R.screenToWorld(p.x, p.y);
    const size = BUILDINGS[R.ghost.kind].size;
    R.ghost.tx = Math.round(w.x / TILE - size / 2);
    R.ghost.ty = Math.round(w.y / TILE - size / 2);
    g.refreshGhost();
  }

  wheel(e) {
    if (!this.active) return;
    e.preventDefault();
    const p = this.pos(e);
    const dy = e.deltaMode === 1 ? e.deltaY * 30 : e.deltaY;
    if (e.ctrlKey || Math.abs(dy) > 0) this.g.renderer.zoomAt(p.x, p.y, Math.exp(-dy * 0.0016));
  }

  keydown(e) {
    const g = this.g;
    if (e.code === 'Escape' || e.code === 'KeyP') {
      e.preventDefault();
      g.onBack();
      return;
    }
    if (!this.active) return;
    if (e.target && /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
    this.keys.add(e.code);
    switch (e.code) {
      case 'KeyA': if (!e.ctrlKey) g.onCommand('amove'); break;
      case 'KeyS': g.onCommand('stop'); break;
      case 'KeyB': g.hud.setTab('build', true); break;
      case 'KeyT': g.hud.setTab('army', true); break;
      case 'KeyR': g.onCommand('rally'); break;
      case 'KeyQ': g.selectArmy(); break;
      case 'Period': case 'KeyI': g.nextIdle(); break;
      case 'Space': case 'KeyH': e.preventDefault(); g.centerOnSelection(); break;
      case 'Enter': g.onCommand('confirm'); break;
      case 'Delete': case 'Backspace': g.onCommand('cancelBuild'); break;
      default:
        if (/^Digit[1-9]$/.test(e.code)) g.hud.pressCmd(Number(e.code.slice(5)) - 1);
    }
    if (e.code.startsWith('Arrow')) e.preventDefault();
  }

  update(dt) {
    this.time += dt;
    const g = this.g;
    if (!this.active) { this.vel.x = this.vel.y = 0; return; }
    const R = g.renderer;
    // long press starts a selection box
    if (this.gesture === 'pending' && this.ptrs.size === 1) {
      const pt = [...this.ptrs.values()][0];
      if (pt.touch && this.time - pt.t > LONG_PRESS) {
        this.gesture = 'box';
        R.box = { x0: pt.sx, y0: pt.sy, x1: pt.x + 1, y1: pt.y + 1 };
        g.haptic('light');
      }
    }
    // keyboard pan
    let kx = 0, ky = 0;
    if (this.keys.has('ArrowUp')) ky -= 1;
    if (this.keys.has('ArrowDown')) ky += 1;
    if (this.keys.has('ArrowRight')) kx += 1;
    if (this.keys.has('ArrowLeft')) kx -= 1;
    if (kx || ky) R.pan(-kx * 760 * dt, -ky * 760 * dt);
    // inertia after a flick
    if (!this.ptrs.size && (this.vel.x || this.vel.y)) {
      R.pan(-this.vel.x * dt, -this.vel.y * dt);
      const f = Math.exp(-dt * 5.5);
      this.vel.x *= f; this.vel.y *= f;
      if (Math.hypot(this.vel.x, this.vel.y) < 12) this.vel.x = this.vel.y = 0;
    }
  }
}
