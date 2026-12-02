// Procedural art: units are drawn every frame (animated), buildings are cached to offscreen canvases.
import { TILE, VIRIT } from './config.js';

export function makeCanvas(w, h) {
  if (typeof OffscreenCanvas !== 'undefined' && typeof document === 'undefined') return new OffscreenCanvas(w, h);
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}

export function rr(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
const ell = (ctx, x, y, rx, ry, fill) => { ctx.beginPath(); ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2); ctx.fillStyle = fill; ctx.fill(); };
const circ = (ctx, x, y, r, fill) => { ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fillStyle = fill; ctx.fill(); };
const line = (ctx, x0, y0, x1, y1, w, color) => { ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.lineWidth = w; ctx.strokeStyle = color; ctx.stroke(); };
const rect = (ctx, x, y, w, h, fill) => { ctx.fillStyle = fill; ctx.fillRect(x, y, w, h); };

function legs(ctx, u, color, spread = 3.5, len = 3) {
  const s = Math.sin(u.anim * 6) * 2.2;
  ell(ctx, -1 + s, -spread, len, 2, color);
  ell(ctx, -1 - s, spread, len, 2, color);
}

// Each function draws a unit centred at 0,0 facing +x. u: {anim, firing, working, carry, carryCorpse, turretRel, t}
export const DRAW_UNIT = {
  engineer(ctx, u, c) {
    legs(ctx, u, '#36332c');
    rect(ctx, -8, -4, 4, 8, '#6a6656');
    ell(ctx, 0, 0, 5.2, 6.8, '#c9b260');
    ell(ctx, 1, 0, 3.6, 5.2, '#b39c4e');
    const w = u.working > 0 ? Math.sin(u.t * 30) * 2 : 0;
    line(ctx, 2, 4, 9 + w, 4.5, 1.8, '#8a8f93');
    circ(ctx, 1, 0, 4.1, c.main);
    circ(ctx, 0.2, -1.2, 1.5, 'rgba(255,255,255,0.4)');
    if (u.carry) {
      ctx.beginPath(); ctx.moveTo(-9, 0); ctx.lineTo(-6, -3.5); ctx.lineTo(-3.5, 0); ctx.lineTo(-6, 3.5); ctx.closePath();
      ctx.fillStyle = VIRIT.main; ctx.fill();
    }
  },
  rifleman(ctx, u, c) {
    legs(ctx, u, '#2d3128');
    ell(ctx, 0, 0, 5.4, 7.8, '#4a5140');
    ell(ctx, 0, -5.6, 2.8, 2.2, c.main);
    ell(ctx, 0, 5.6, 2.8, 2.2, c.main);
    rect(ctx, 2, 1.6, 13, 2.2, '#1c1c1a');
    rect(ctx, 6, 1.2, 3, 3, '#33342f');
    circ(ctx, 1, 0, 4.3, c.dark);
    circ(ctx, 1.4, -0.4, 3.1, c.main);
  },
  flamer(ctx, u, c) {
    legs(ctx, u, '#3a3025');
    circ(ctx, -6.5, -3.4, 3.1, '#a84a26');
    circ(ctx, -6.5, 3.4, 3.1, '#a84a26');
    circ(ctx, -7.2, -4.2, 1.1, '#e08050');
    ell(ctx, 0, 0, 6, 8.4, '#5a4a38');
    rect(ctx, 2, 1.4, 11, 2.8, '#2e2e2c');
    rect(ctx, 11.5, 1, 2.4, 3.6, '#555');
    if (u.firing > 0) circ(ctx, 14, 2.8, 1.6, '#ffd27a');
    circ(ctx, 1, 0, 4.4, c.main);
    rect(ctx, 3, -1.6, 2.2, 3.2, '#ffb35c');
  },
  rocketeer(ctx, u, c) {
    legs(ctx, u, '#2d3128');
    rect(ctx, -7, -3.5, 5, 7, '#4f4a3a');
    ell(ctx, 0, 0, 5.2, 7.6, '#4a5140');
    rect(ctx, -9, -7, 24, 4.2, '#46523a');
    rect(ctx, 4, -7, 3, 4.2, c.main);
    rect(ctx, 14, -7.4, 2, 5, '#222');
    circ(ctx, 1, 0.6, 4.2, c.dark);
    circ(ctx, 1.4, 0.2, 3, c.main);
  },
  apc(ctx, u, c) {
    for (const [x, y] of [[-11, -10.5], [4, -10.5], [-11, 7.5], [4, 7.5]]) { rr(ctx, x, y, 8, 3.2, 1.2); ctx.fillStyle = '#1b1b1a'; ctx.fill(); }
    rr(ctx, -15, -8.5, 30, 17, 4); ctx.fillStyle = c.dark; ctx.fill();
    rr(ctx, -12, -6.5, 21, 13, 3); ctx.fillStyle = c.main; ctx.fill();
    rr(ctx, 8, -6, 6, 12, 2); ctx.fillStyle = '#25313a'; ctx.fill();
    rect(ctx, 9.5, -4.5, 2, 9, 'rgba(160,220,255,0.45)');
    line(ctx, -10, 0, 4, 0, 1, 'rgba(0,0,0,0.25)');
    ctx.save(); ctx.translate(-2, 0); ctx.rotate(u.turretRel || 0);
    circ(ctx, 0, 0, 4.8, '#2a2f33');
    rect(ctx, 3, -1.1, 10, 2.2, '#121212');
    ctx.restore();
  },
  tank(ctx, u, c) {
    for (const y of [-12.5, 5.5]) {
      rr(ctx, -18, y, 36, 7, 2); ctx.fillStyle = '#252523'; ctx.fill();
      ctx.strokeStyle = '#3d3d39'; ctx.lineWidth = 1;
      const off = (u.anim * 9) % 4;
      ctx.beginPath();
      for (let x = -17 + off; x < 17; x += 4) { ctx.moveTo(x, y + 1); ctx.lineTo(x, y + 6); }
      ctx.stroke();
    }
    rr(ctx, -16, -8, 32, 16, 3); ctx.fillStyle = c.dark; ctx.fill();
    rr(ctx, -13, -6, 24, 12, 2); ctx.fillStyle = 'rgba(255,255,255,0.08)'; ctx.fill();
    ctx.save(); ctx.translate(-1, 0); ctx.rotate(u.turretRel || 0);
    rect(ctx, 6, -1.8, 18, 3.6, '#262626');
    rect(ctx, 22, -2.6, 4, 5.2, '#1a1a1a');
    rr(ctx, -8, -7, 15, 14, 4); ctx.fillStyle = c.main; ctx.fill();
    rr(ctx, -6, -5, 9, 4, 2); ctx.fillStyle = 'rgba(255,255,255,0.2)'; ctx.fill();
    circ(ctx, -3, 2, 2.4, c.dark);
    ctx.restore();
  },
  artillery(ctx, u, c) {
    for (const y of [-11, 5]) { rr(ctx, -18, y, 34, 6, 2); ctx.fillStyle = '#252523'; ctx.fill(); }
    line(ctx, -18, -8, -23, -12, 2, '#333');
    line(ctx, -18, 8, -23, 12, 2, '#333');
    rr(ctx, -17, -7, 30, 14, 3); ctx.fillStyle = c.dark; ctx.fill();
    rr(ctx, -15, -5, 12, 10, 2); ctx.fillStyle = c.main; ctx.fill();
    const recoil = u.firing > 0 ? 4 : 0;
    rect(ctx, 0 - recoil, -2, 30, 4, '#2b2b29');
    rect(ctx, 28 - recoil, -2.8, 4, 5.6, '#1a1a1a');
    circ(ctx, 1, 0, 6, c.main);
    circ(ctx, 1, 0, 3, c.dark);
  },
  scavenger(ctx, u, c) {
    ctx.lineCap = 'round';
    for (let i = 0; i < 4; i++) {
      const side = i < 2 ? -1 : 1;
      const front = i % 2 ? 3 : -3;
      const ph = u.anim * 8 + i * 1.6;
      line(ctx, front * 0.5, side * 3, front + Math.sin(ph) * 2.5, side * 8.5, 1.6, '#3e3240');
    }
    if (u.carryCorpse) ell(ctx, -9, 0, 5, 4, '#3a3436');
    ell(ctx, 0, 0, 8, 5.4, '#6c5b6a');
    ell(ctx, -1, 0, 5, 3.2, '#5a4a58');
    circ(ctx, -3, 0, 1.8, c.main);
    circ(ctx, 7, 0, 3.2, '#8a7886');
    line(ctx, 9, -1.5, 11.5, -2.5, 1.2, '#2a2228');
    line(ctx, 9, 1.5, 11.5, 2.5, 1.2, '#2a2228');
    ctx.lineCap = 'butt';
  },
  walker(ctx, u, c) {
    legs(ctx, u, '#3a3a3e', 3.4, 2.6);
    const sway = Math.sin(u.anim * 4) * 1.5;
    ctx.lineCap = 'round';
    line(ctx, 0, -4.6, 9.5 + sway, -3.6, 2.2, '#8c818a');
    line(ctx, 0, 4.6, 9.5 - sway, 3.6, 2.2, '#8c818a');
    ctx.lineCap = 'butt';
    ell(ctx, 0, 0, 4.8, 7, '#4b4d51');
    ell(ctx, -1.5, -2, 2, 2.6, '#3c3d40');
    rect(ctx, -1.2, -7.6, 2.4, 2.4, c.main);
    circ(ctx, 1.6, 0, 3.8, '#9a8b95');
    circ(ctx, 2.6, -1, 1, '#b35bd6');
    circ(ctx, 0.8, 1.4, 0.8, '#b35bd6');
  },
  leaper(ctx, u, c) {
    ctx.lineCap = 'round';
    const ph = u.anim * 9;
    for (let i = 0; i < 4; i++) {
      const side = i < 2 ? -1 : 1;
      const front = i % 2 ? 1 : -1;
      const sw = Math.sin(ph + i * 1.7) * 2;
      line(ctx, front * 2, side * 2.5, front * 7 + sw, side * 8, 1.8, '#4a3a4a');
      circ(ctx, front * 7 + sw, side * 8, 1, '#d8c8d8');
    }
    ctx.lineCap = 'butt';
    ell(ctx, 0, 0, 7, 4, '#3f3140');
    line(ctx, -5, 0, 4, 0, 1.2, '#6a4f6c');
    rect(ctx, -3, -1, 2, 2, c.main);
    ell(ctx, 7, 0, 3.2, 2.6, '#5c4a5c');
    circ(ctx, 8.5, -1, 0.8, '#ff9df0');
    circ(ctx, 8.5, 1, 0.8, '#ff9df0');
  },
  spitter(ctx, u, c) {
    legs(ctx, u, '#3a3038');
    const p = 1 + Math.sin(u.t * 3 + (u.seed || 0)) * 0.07;
    ell(ctx, 0, 0, 5.4, 7, '#5a4d58');
    const g = ctx.createRadialGradient(-4, -1, 1, -4, 0, 6.5 * p);
    g.addColorStop(0, '#d4ff8a'); g.addColorStop(0.5, '#86d04a'); g.addColorStop(1, '#3a6224');
    circ(ctx, -4, 0, 6.2 * p, g);
    rect(ctx, -1, -7.3, 2.2, 2.2, c.main);
    circ(ctx, 3.2, 0, 3.5, '#8c7c88');
    circ(ctx, 5.4, 0, 1.4, '#2a1e28');
  },
  bloater(ctx, u, c) {
    legs(ctx, u, '#3a3038', 5, 3);
    const p = 1 + Math.sin(u.t * 4 + (u.seed || 0)) * 0.05;
    const g = ctx.createRadialGradient(-2, -3, 2, 0, 0, 11 * p);
    g.addColorStop(0, '#b19ab2'); g.addColorStop(1, '#55425c');
    circ(ctx, 0, 0, 10.5 * p, g);
    for (let i = 0; i < 6; i++) {
      const a = i * 1.05 + 0.4;
      circ(ctx, Math.cos(a) * 6.5 * p, Math.sin(a) * 6.5 * p, 2 + (i % 2), i % 2 ? '#c45ce8' : '#9be55a');
    }
    circ(ctx, 0, 0, 2.2, c.main);
    circ(ctx, 9.5, 0, 3, '#8c7c88');
  },
  brute(ctx, u, c) {
    legs(ctx, u, '#3a3038', 6, 4);
    const sw = Math.sin(u.anim * 3) * 1.5;
    ell(ctx, 7 + sw, -10, 6.5, 5.2, '#6b5868');
    ell(ctx, 7 - sw, 10, 6.5, 5.2, '#6b5868');
    const g = ctx.createRadialGradient(-2, -4, 2, 0, 0, 15);
    g.addColorStop(0, '#806a80'); g.addColorStop(1, '#4a3a4a');
    ell(ctx, 0, 0, 10, 14.5, g);
    ctx.strokeStyle = '#a44bd0'; ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.moveTo(-6, -8); ctx.quadraticCurveTo(-2, -2, -6, 6); ctx.moveTo(2, -10); ctx.quadraticCurveTo(4, 0, 0, 10); ctx.stroke();
    rect(ctx, -8, -2.5, 3, 5, c.main);
    circ(ctx, 6, 0, 4.4, '#7d6a7a');
    circ(ctx, 8, -1.2, 0.9, '#ff9df0');
    circ(ctx, 8, 1.2, 0.9, '#ff9df0');
  },
  queen(ctx, u, c) {
    const p = 1 + Math.sin(u.t * 2.5) * 0.04;
    ctx.lineCap = 'round';
    for (let i = 0; i < 6; i++) {
      const side = i < 3 ? -1 : 1;
      const k = i % 3;
      const sw = Math.sin(u.anim * 4 + i) * 2;
      line(ctx, -2 + k * 5, side * 8, -6 + k * 8 + sw, side * 19, 2.4, '#3e2c44');
    }
    ctx.lineCap = 'butt';
    ell(ctx, -24, 0, 8 * p, 6.5 * p, '#3f2c46');
    ell(ctx, -15, 0, 11 * p, 9.5 * p, '#4d3555');
    for (let i = -1; i <= 1; i++) line(ctx, -19 + i * 4, -8, -19 + i * 4, 8, 1, 'rgba(20,10,25,0.5)');
    const g = ctx.createRadialGradient(-15, 0, 1, -15, 0, 8 * p);
    g.addColorStop(0, '#ffd8ff'); g.addColorStop(0.4, '#d27cff'); g.addColorStop(1, 'rgba(160,70,220,0)');
    circ(ctx, -15, 0, 8 * p, g);
    ell(ctx, 0, 0, 10, 11, '#6b5373');
    ctx.beginPath(); ctx.arc(0, 0, 13, 0, Math.PI * 2); ctx.lineWidth = 2; ctx.strokeStyle = c.main; ctx.stroke();
    for (let i = -3; i <= 3; i++) {
      const a = i * 0.32;
      ctx.beginPath();
      ctx.moveTo(8 + Math.cos(a + 0.12) * 5, Math.sin(a + 0.12) * 5);
      ctx.lineTo(8 + Math.cos(a) * 12, Math.sin(a) * 12);
      ctx.lineTo(8 + Math.cos(a - 0.12) * 5, Math.sin(a - 0.12) * 5);
      ctx.fillStyle = '#c8b0d0'; ctx.fill();
    }
    circ(ctx, 9, 0, 5.6, '#7d6585');
    circ(ctx, 12, -2, 1.2, '#ffb8ff');
    circ(ctx, 12, 2, 1.2, '#ffb8ff');
  },
};

// ---------- buildings (drawn into a canvas at scale 2, origin = top-left of footprint) ----------
function pad(ctx, S) {
  rr(ctx, 2, 2, S - 4, S - 4, 7);
  ctx.fillStyle = '#4a4b47'; ctx.fill();
  ctx.lineWidth = 2; ctx.strokeStyle = '#2b2c29'; ctx.stroke();
  ctx.strokeStyle = 'rgba(255,210,80,0.35)'; ctx.lineWidth = 1.5;
  ctx.setLineDash([5, 5]);
  rr(ctx, 6, 6, S - 12, S - 12, 5); ctx.stroke();
  ctx.setLineDash([]);
}
function membrane(ctx, S, seed) {
  const cx = S / 2, cy = S / 2, R = S * 0.47;
  ctx.beginPath();
  for (let i = 0; i <= 24; i++) {
    const a = (i / 24) * Math.PI * 2;
    const r = R * (0.9 + 0.1 * Math.sin(a * 5 + seed));
    const x = cx + Math.cos(a) * r, y = cy + Math.sin(a) * r;
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
  const g = ctx.createRadialGradient(cx, cy, 4, cx, cy, R);
  g.addColorStop(0, '#4a2e4f'); g.addColorStop(1, '#25162a');
  ctx.fillStyle = g; ctx.fill();
  ctx.strokeStyle = '#8a3fb0'; ctx.lineWidth = 1;
  for (let i = 0; i < 7; i++) {
    const a = seed + i * 0.9;
    ctx.beginPath(); ctx.moveTo(cx, cy);
    ctx.quadraticCurveTo(cx + Math.cos(a + 0.4) * R * 0.6, cy + Math.sin(a + 0.4) * R * 0.6, cx + Math.cos(a) * R * 0.95, cy + Math.sin(a) * R * 0.95);
    ctx.stroke();
  }
}
function nodules(ctx, S, c, n, r) {
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + 0.3;
    const x = S / 2 + Math.cos(a) * S * r, y = S / 2 + Math.sin(a) * S * r;
    circ(ctx, x, y, 3.6, '#2a1a2e');
    circ(ctx, x, y, 2.6, c.main);
  }
}

export const DRAW_BUILDING = {
  hq(ctx, S, c) {
    pad(ctx, S);
    rr(ctx, 12, 14, S - 24, S - 34, 6);
    const g = ctx.createLinearGradient(0, 14, 0, S - 20);
    g.addColorStop(0, '#8d908b'); g.addColorStop(1, '#5d605b');
    ctx.fillStyle = g; ctx.fill();
    rect(ctx, 12, 14, S - 24, 7, c.main);
    for (let i = 0; i < 6; i++) rect(ctx, 18 + i * 11, 26, 6, 4, i % 2 ? '#9fd8ff' : '#2a3a46');
    const d = ctx.createRadialGradient(S / 2 - 5, S / 2 - 4, 2, S / 2, S / 2, 18);
    d.addColorStop(0, c.light); d.addColorStop(1, c.dark);
    circ(ctx, S / 2, S / 2 + 2, 17, '#2b2d2b');
    circ(ctx, S / 2, S / 2 + 2, 15, d);
    rect(ctx, S / 2 - 8, S - 22, 16, 12, '#2a2c2a');
    line(ctx, S - 20, 22, S - 20, 6, 2, '#999');
  },
  generator(ctx, S, c) {
    pad(ctx, S);
    for (const [x, y] of [[20, 24], [44, 40]]) {
      const g = ctx.createRadialGradient(x - 4, y - 4, 2, x, y, 13);
      g.addColorStop(0, '#b4b8b3'); g.addColorStop(1, '#565a55');
      circ(ctx, x, y, 13, '#2d2f2c');
      circ(ctx, x, y, 11.5, g);
      circ(ctx, x, y, 4, '#3b3e3a');
    }
    line(ctx, 28, 30, 38, 34, 4, '#3b3e3a');
    rect(ctx, 6, S - 12, S - 12, 5, c.main);
  },
  barracks(ctx, S, c) {
    pad(ctx, S);
    rr(ctx, 8, 16, S - 16, S - 36, 4); ctx.fillStyle = '#626959'; ctx.fill();
    for (let i = 0; i < 7; i++) rect(ctx, 8, 18 + i * 8, S - 16, 4, i % 2 ? '#6e7663' : '#58604f');
    rect(ctx, 8, S / 2 - 6, S - 16, 5, c.main);
    rect(ctx, S / 2 - 8, S - 22, 16, 14, '#2a2c28');
    for (let i = 0; i < 4; i++) ell(ctx, 18 + i * 8, S - 12, 4, 3, '#a39a78');
    for (let i = 0; i < 4; i++) ell(ctx, S - 18 - i * 8, S - 12, 4, 3, '#a39a78');
  },
  factory(ctx, S, c) {
    pad(ctx, S);
    rr(ctx, 6, 10, S - 12, S - 26, 4); ctx.fillStyle = '#5b5e5b'; ctx.fill();
    for (let i = 0; i < 6; i++) {
      const y = 18 + i * 10;
      ctx.beginPath(); ctx.moveTo(8, y); ctx.lineTo(S - 8, y); ctx.lineTo(S - 8, y + 6); ctx.lineTo(8, y + 2); ctx.closePath();
      ctx.fillStyle = i % 2 ? '#707470' : '#666a66'; ctx.fill();
    }
    rect(ctx, 6, 10, S - 12, 6, c.main);
    ctx.save();
    ctx.beginPath(); ctx.rect(30, S - 22, S - 60, 16); ctx.clip();
    rect(ctx, 30, S - 22, S - 60, 16, '#e6b625');
    ctx.strokeStyle = '#1e1e1e'; ctx.lineWidth = 4;
    for (let x = 20; x < S; x += 10) { ctx.beginPath(); ctx.moveTo(x, S - 22); ctx.lineTo(x + 16, S - 6); ctx.stroke(); }
    ctx.restore();
    circ(ctx, S - 20, 22, 8, '#3a3a3a');
    circ(ctx, S - 20, 22, 5, '#151515');
  },
  purifier(ctx, S, c) {
    pad(ctx, S);
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
      const x = S / 2 + Math.cos(a) * 18, y = S / 2 + Math.sin(a) * 18;
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.closePath();
    const g = ctx.createLinearGradient(0, 12, 0, S - 12);
    g.addColorStop(0, '#8a8e89'); g.addColorStop(1, '#585c57');
    ctx.fillStyle = g; ctx.fill();
    ctx.strokeStyle = '#e0b020'; ctx.lineWidth = 3; ctx.setLineDash([4, 4]); ctx.stroke(); ctx.setLineDash([]);
    circ(ctx, S / 2, S / 2, 9, '#262626');
    for (const [x, y] of [[8, 8], [S - 14, 8], [8, S - 14], [S - 14, S - 14]]) rect(ctx, x, y, 6, 6, c.main);
  },
  bunker(ctx, S, c) {
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
      const x = S / 2 + Math.cos(a) * 29, y = S / 2 + Math.sin(a) * 29;
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.closePath();
    const g = ctx.createRadialGradient(S / 2 - 6, S / 2 - 6, 4, S / 2, S / 2, 30);
    g.addColorStop(0, '#8b8c85'); g.addColorStop(1, '#4f504b');
    ctx.fillStyle = g; ctx.fill();
    ctx.lineWidth = 2; ctx.strokeStyle = '#2b2c28'; ctx.stroke();
    ctx.beginPath(); ctx.arc(S / 2, S / 2, 21, 0, Math.PI * 2); ctx.strokeStyle = c.main; ctx.lineWidth = 3; ctx.stroke();
  },
  nest(ctx, S, c) {
    membrane(ctx, S, 1.3);
    const g = ctx.createRadialGradient(S / 2 - 8, S / 2 - 10, 4, S / 2, S / 2, 32);
    g.addColorStop(0, '#8a6d8d'); g.addColorStop(1, '#4a3550');
    circ(ctx, S / 2, S / 2, 31, g);
    ctx.strokeStyle = '#5d4363'; ctx.lineWidth = 2;
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      ctx.beginPath(); ctx.arc(S / 2, S / 2, 22, a, a + 0.5); ctx.stroke();
    }
    ell(ctx, S / 2, S / 2 + 2, 12, 9, '#1a0e1d');
    nodules(ctx, S, c, 5, 0.36);
  },
  node(ctx, S, c) {
    membrane(ctx, S, 2.1);
    for (const [x, y, r] of [[22, 40, 8], [42, 42, 7], [32, 22, 7]]) circ(ctx, x, y, r, '#5a3f60');
    const g = ctx.createRadialGradient(S / 2 - 5, S / 2 - 6, 2, S / 2, S / 2, 17);
    g.addColorStop(0, '#a585aa'); g.addColorStop(1, '#4d3352');
    circ(ctx, S / 2, S / 2, 16, g);
    ctx.beginPath(); ctx.arc(S / 2, S / 2, 19, 0, Math.PI * 2); ctx.strokeStyle = c.main; ctx.lineWidth = 2.5; ctx.stroke();
  },
  root(ctx, S, c) {
    membrane(ctx, S, 3.7);
    for (let i = 0; i < 6; i++) {
      const a = i * 1.05;
      ctx.save(); ctx.translate(S / 2 + Math.cos(a) * 10, S / 2 + Math.sin(a) * 10); ctx.rotate(a);
      ell(ctx, 0, 0, 10, 5, i % 2 ? '#5a4250' : '#47333f');
      ctx.restore();
    }
    circ(ctx, S / 2, S / 2, 11, '#6e5464');
    circ(ctx, S / 2, S / 2, 4, c.main);
  },
  incubator(ctx, S, c) {
    membrane(ctx, S, 4.4);
    for (const [x, y, rx, ry] of [[32, 34, 14, 17], [63, 32, 13, 16], [34, 65, 13, 15], [63, 63, 15, 17]]) {
      const g = ctx.createRadialGradient(x - 4, y - 5, 2, x, y, ry);
      g.addColorStop(0, '#d8bcd8'); g.addColorStop(1, '#6d4f72');
      ell(ctx, x, y, rx, ry, g);
      ctx.strokeStyle = '#9c4fc0'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(x - rx * 0.6, y); ctx.quadraticCurveTo(x, y - ry * 0.5, x + rx * 0.5, y + ry * 0.4); ctx.stroke();
    }
    nodules(ctx, S, c, 4, 0.44);
  },
  womb(ctx, S, c) {
    membrane(ctx, S, 5.2);
    const g = ctx.createRadialGradient(S / 2 - 10, S / 2 - 10, 4, S / 2, S / 2, 36);
    g.addColorStop(0, '#b392b6'); g.addColorStop(1, '#4d3352');
    ell(ctx, S / 2, S / 2, 36, 30, g);
    ctx.strokeStyle = '#3d2742'; ctx.lineWidth = 3;
    for (let i = -2; i <= 2; i++) {
      ctx.beginPath(); ctx.ellipse(S / 2 + i * 11, S / 2, 4, 27 - Math.abs(i) * 4, 0, 0, Math.PI * 2); ctx.stroke();
    }
    nodules(ctx, S, c, 4, 0.44);
  },
  sporetower(ctx, S, c) {
    membrane(ctx, S, 6.6);
    circ(ctx, S / 2, S / 2, 14, '#5d4462');
    ctx.beginPath(); ctx.arc(S / 2, S / 2, 22, 0, Math.PI * 2); ctx.strokeStyle = c.main; ctx.lineWidth = 2.5; ctx.stroke();
  },
};

// Crystal shard cluster sprite (several variants).
export function drawCrystal(ctx, x, y, s, seed) {
  const shards = 4;
  for (let i = 0; i < shards; i++) {
    const a = seed * 6.28 + i * 1.7;
    const ox = Math.cos(a) * 5 * s, oy = Math.sin(a) * 4 * s;
    const h = (10 + ((seed * 97 + i * 13) % 6)) * s;
    const wdt = 4.2 * s;
    const lean = Math.sin(a) * 3 * s;
    const bx = x + ox, by = y + oy + 4 * s;
    ctx.beginPath();
    ctx.moveTo(bx - wdt, by);
    ctx.lineTo(bx - wdt * 0.6 + lean, by - h * 0.8);
    ctx.lineTo(bx + lean, by - h);
    ctx.lineTo(bx + wdt * 0.6 + lean, by - h * 0.8);
    ctx.lineTo(bx + wdt, by);
    ctx.closePath();
    ctx.fillStyle = VIRIT.dark; ctx.fill();
    ctx.beginPath();
    ctx.moveTo(bx - wdt, by);
    ctx.lineTo(bx - wdt * 0.6 + lean, by - h * 0.8);
    ctx.lineTo(bx + lean, by - h);
    ctx.lineTo(bx + lean * 0.3, by);
    ctx.closePath();
    ctx.fillStyle = VIRIT.main; ctx.fill();
    ctx.beginPath();
    ctx.moveTo(bx - wdt * 0.3 + lean * 0.5, by - h * 0.5);
    ctx.lineTo(bx + lean, by - h);
    ctx.lineTo(bx - wdt * 0.2 + lean * 0.8, by - h * 0.85);
    ctx.closePath();
    ctx.fillStyle = VIRIT.light; ctx.fill();
  }
}

export const UNIT_SCALE = TILE / 32;
