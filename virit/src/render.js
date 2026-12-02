// Canvas renderer: baked terrain, Weave layer, entities, effects, fog of war, minimap.
import { TILE, VIRIT, WEAPONS, BUILDINGS, UNITS } from './config.js';
import { mulberry32, makeNoise, smoothstep } from './rng.js';
import { DRAW_UNIT, DRAW_BUILDING, drawCrystal, makeCanvas, rr } from './sprites.js';

const TAU = Math.PI * 2;
const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

const C = {
  dirt: hex('#6b6450'), grass: hex('#4f6532'), lush: hex('#3f5a2a'), sand: hex('#8c8268'),
  shallow: hex('#2d5a62'), deep: hex('#132f3a'), rock: hex('#6e6961'), rockHi: hex('#a09a8e'),
  corrupt: hex('#2e1f35'), foam: hex('#9fb8b0'),
};

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.cam = { x: 0, y: 0, zoom: 1 };
    this.dpr = 1;
    this.w = 1; this.h = 1;
    this.particles = [];
    this.tracers = [];
    this.pings = [];
    this.flashes = [];
    this.shake = 0;
    this.time = 0;
    this.ghost = null;
    this.box = null;
    this.selection = [];
    this.sprites = new Map();
    this.world = null;
  }

  resize(w, h) {
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.w = w; this.h = h;
    this.canvas.width = Math.round(w * this.dpr);
    this.canvas.height = Math.round(h * this.dpr);
    this.canvas.style.width = w + 'px';
    this.canvas.style.height = h + 'px';
  }

  setWorld(world) {
    this.world = world;
    this.particles.length = 0;
    this.tracers.length = 0;
    this.pings.length = 0;
    this.smokers = [];
    const map = world.map;
    this.bakeTerrain();
    this.webMask = makeCanvas(map.w, map.h);
    this.webMaskCtx = this.webMask.getContext('2d');
    this.webMaskImg = this.webMaskCtx.createImageData(map.w, map.h);
    this.webScale = 12;
    this.webLayer = makeCanvas(map.w * this.webScale, map.h * this.webScale);
    this.webCtx = this.webLayer.getContext('2d');
    this.webPattern = this.webCtx.createPattern(this.makeVeinTile(), 'repeat');
    this.webVer = -1; this.webT = 0;
    this.fog = makeCanvas(map.w, map.h);
    this.fogCtx = this.fog.getContext('2d');
    this.fogImg = this.fogCtx.createImageData(map.w, map.h);
    this.fogVer = -1;
    this.miniT = 0;
  }

  // ---------- terrain ----------
  bakeTerrain() {
    const world = this.world, map = world.map;
    const n = map.w;
    const W = map.pxW, H = map.pxH;
    const rand = mulberry32(map.seed * 31 + 7);
    const { noise, fbm } = makeNoise(rand);
    const green = new Float32Array(n * n);
    const corrupt = new Float32Array(n * n);
    const lifted = new Float32Array(n * n);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const i = y * n + x;
      green[i] = fbm(x * 0.07 + 11, y * 0.07 + 3, 3);
      lifted[i] = map.height[i] + smoothstep(map.rockLevel - 0.01, map.rockLevel + 0.02, map.height[i]) * 0.35;
    }
    for (const r of world.resources) {
      for (let y = r.ty - 6; y <= r.ty + 6; y++) for (let x = r.tx - 6; x <= r.tx + 6; x++) {
        if (!map.inside(x, y)) continue;
        const d = Math.hypot(x - r.tx, y - r.ty);
        const v = Math.max(0, 1 - d / 5.5);
        const i = y * n + x;
        if (v > corrupt[i]) corrupt[i] = v;
      }
    }
    // detail noise tile
    const DN = 256;
    const detail = new Float32Array(DN * DN);
    for (let y = 0; y < DN; y++) for (let x = 0; x < DN; x++) {
      detail[y * DN + x] = noise(x * 0.11, y * 0.11) * 0.6 + noise(x * 0.37 + 50, y * 0.37) * 0.4 - 0.5;
    }
    const canvas = makeCanvas(W, H);
    const ctx = canvas.getContext('2d');
    const img = ctx.createImageData(W, H);
    const data = img.data;
    const hh = map.height, wl = map.waterLevel, sl = map.sandLevel, rl = map.rockLevel;
    let seedHash = 1234567;
    for (let py = 0; py < H; py++) {
      const fy = (py + 0.5) / TILE - 0.5;
      let y0 = Math.floor(fy); let ty = fy - y0;
      if (y0 < 0) { y0 = 0; ty = 0; }
      let y1 = y0 + 1; if (y1 >= n) { y1 = n - 1; }
      for (let px = 0; px < W; px++) {
        const fx = (px + 0.5) / TILE - 0.5;
        let x0 = Math.floor(fx); let tx = fx - x0;
        if (x0 < 0) { x0 = 0; tx = 0; }
        let x1 = x0 + 1; if (x1 >= n) { x1 = n - 1; }
        const i00 = y0 * n + x0, i10 = y0 * n + x1, i01 = y1 * n + x0, i11 = y1 * n + x1;
        const bl = (arr) => {
          const a = arr[i00], b = arr[i10], c = arr[i01], d = arr[i11];
          return a + (b - a) * tx + (c - a) * ty + (a - b - c + d) * tx * ty;
        };
        const det = detail[(py & 255) * DN + (px & 255)];
        const h = bl(hh) + det * 0.012;
        const g = bl(green);
        const cr = bl(corrupt);
        // gradient of lifted height for hillshade
        const la = lifted[i00], lb = lifted[i10], lc = lifted[i01], ld = lifted[i11];
        const gx = (lb - la) + (la - lb - lc + ld) * ty;
        const gy = (lc - la) + (la - lb - lc + ld) * tx;
        seedHash = (seedHash * 1103515245 + 12345) & 0x7fffffff;
        const grain = ((seedHash >> 8) & 255) / 255 - 0.5;
        let col;
        if (h < wl) {
          const depth = Math.min(1, (wl - h) / 0.08);
          col = mix(C.shallow, C.deep, depth);
          if (wl - h < 0.006) col = mix(col, C.foam, 0.35);
          col = mix(col, col, 0);
        } else {
          const gt = smoothstep(0.42, 0.66, g);
          col = mix(C.dirt, C.grass, gt);
          if (g > 0.62) col = mix(col, C.lush, smoothstep(0.62, 0.75, g));
          const st = smoothstep(sl + 0.025, wl, h);
          col = mix(col, C.sand, st);
          const rk = smoothstep(rl - 0.008, rl + 0.01, h);
          if (rk > 0) col = mix(col, mix(C.rock, C.rockHi, smoothstep(rl, rl + 0.15, h)), rk);
          if (cr > 0) col = mix(col, C.corrupt, cr * 0.7 * (1 - rk));
        }
        const shade = Math.max(0.55, Math.min(1.45, 1 + (gx + gy) * 2.2));
        const bright = 1 + det * 0.22 + grain * 0.06;
        const o = (py * W + px) * 4;
        data[o] = col[0] * shade * bright;
        data[o + 1] = col[1] * shade * bright;
        data[o + 2] = col[2] * shade * bright;
        data[o + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    this.decorate(ctx, rand, green, corrupt);
    this.terrain = canvas;
    this.terrainCtx = ctx;
    // minimap base
    const mm = makeCanvas(n * 2, n * 2);
    const mctx = mm.getContext('2d');
    mctx.imageSmoothingEnabled = true;
    mctx.drawImage(canvas, 0, 0, n * 2, n * 2);
    this.miniBase = mm;
  }

  decorate(ctx, rand, green, corrupt) {
    const world = this.world, map = world.map, n = map.w;
    const nearStart = (x, y) => world.players.some((p) => Math.hypot(p.start.x - x, p.start.y - y) < 5);
    // vein cracks around crystal nodes
    ctx.lineCap = 'round';
    for (const r of world.resources) {
      for (let k = 0; k < 3; k++) {
        let x = r.x, y = r.y, a = rand() * TAU;
        const len = 20 + rand() * 50;
        ctx.beginPath(); ctx.moveTo(x, y);
        for (let s = 0; s < len; s += 6) { a += (rand() - 0.5) * 0.9; x += Math.cos(a) * 6; y += Math.sin(a) * 6; ctx.lineTo(x, y); }
        ctx.strokeStyle = 'rgba(40,10,50,0.8)'; ctx.lineWidth = 3; ctx.stroke();
        ctx.strokeStyle = 'rgba(190,110,255,0.55)'; ctx.lineWidth = 1.2; ctx.stroke();
      }
    }
    for (let ty = 0; ty < n; ty++) {
      for (let tx = 0; tx < n; tx++) {
        const i = ty * n + tx;
        if (map.block[i] || nearStart(tx, ty)) continue;
        const px = (tx + rand()) * TILE, py = (ty + rand()) * TILE;
        const r = rand();
        const g = green[i];
        if (corrupt[i] > 0.4) continue;
        if (r < 0.014) this.deadTree(ctx, px, py, rand);
        else if (r < 0.03) this.slab(ctx, px, py, rand);
        else if (r < 0.034) this.wreck(ctx, px, py, rand);
        else if (g > 0.55 && r < 0.12) this.bush(ctx, px, py, rand);
        else if (r < 0.2) {
          ctx.fillStyle = `rgba(30,28,22,${0.25 + rand() * 0.2})`;
          ctx.beginPath(); ctx.arc(px, py, 1 + rand() * 1.8, 0, TAU); ctx.fill();
        }
      }
    }
    ctx.lineCap = 'butt';
  }
  deadTree(ctx, x, y, rand) {
    ctx.strokeStyle = 'rgba(0,0,0,0.25)'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + 10, y + 8); ctx.stroke();
    ctx.strokeStyle = '#3d3226'; ctx.lineWidth = 2;
    for (let k = 0; k < 5; k++) {
      const a = rand() * TAU, l = 5 + rand() * 9;
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); ctx.stroke();
    }
    ctx.fillStyle = '#2e261d'; ctx.beginPath(); ctx.arc(x, y, 2.6, 0, TAU); ctx.fill();
  }
  slab(ctx, x, y, rand) {
    ctx.save(); ctx.translate(x, y); ctx.rotate(rand() * TAU);
    const w = 8 + rand() * 12, h = 6 + rand() * 8;
    ctx.fillStyle = 'rgba(0,0,0,0.25)'; ctx.fillRect(-w / 2 + 2, -h / 2 + 3, w, h);
    ctx.fillStyle = '#7d7b74'; ctx.fillRect(-w / 2, -h / 2, w, h);
    ctx.fillStyle = '#93918a'; ctx.fillRect(-w / 2, -h / 2, w, 2);
    ctx.strokeStyle = '#55534d'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(-w / 2 + 2, 0); ctx.lineTo(w / 4, h / 3); ctx.stroke();
    ctx.restore();
  }
  wreck(ctx, x, y, rand) {
    ctx.save(); ctx.translate(x, y); ctx.rotate(rand() * TAU);
    ctx.fillStyle = 'rgba(0,0,0,0.3)'; rr(ctx, -11, -5, 24, 13, 4); ctx.fill();
    ctx.fillStyle = '#6b4a32'; rr(ctx, -12, -7, 24, 13, 4); ctx.fill();
    ctx.fillStyle = '#4a3324'; rr(ctx, -5, -5, 10, 9, 2); ctx.fill();
    ctx.fillStyle = '#8a6040'; ctx.fillRect(-10, -6, 4, 3);
    ctx.restore();
  }
  bush(ctx, x, y, rand) {
    const k = 2 + Math.floor(rand() * 3);
    ctx.fillStyle = 'rgba(0,0,0,0.22)';
    ctx.beginPath(); ctx.arc(x + 2, y + 3, 5, 0, TAU); ctx.fill();
    for (let i = 0; i < k; i++) {
      ctx.fillStyle = i % 2 ? '#3c5226' : '#4a6430';
      ctx.beginPath(); ctx.arc(x + (rand() - 0.5) * 7, y + (rand() - 0.5) * 7, 3 + rand() * 2.5, 0, TAU); ctx.fill();
    }
  }

  makeVeinTile() {
    const S = 128;
    const c = makeCanvas(S, S);
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#3b1c46';
    ctx.fillRect(0, 0, S, S);
    const rand = mulberry32(99);
    for (let i = 0; i < 40; i++) {
      ctx.fillStyle = `rgba(${70 + rand() * 30},${25 + rand() * 15},${80 + rand() * 30},0.5)`;
      ctx.beginPath(); ctx.arc(rand() * S, rand() * S, 4 + rand() * 10, 0, TAU); ctx.fill();
    }
    ctx.lineCap = 'round';
    for (let k = 0; k < 9; k++) {
      let x = rand() * S, y = rand() * S, a = rand() * TAU;
      const pts = [];
      for (let s = 0; s < 14; s++) { a += (rand() - 0.5) * 0.8; x += Math.cos(a) * 7; y += Math.sin(a) * 7; pts.push([x, y]); }
      for (const [w, col] of [[3.2, 'rgba(25,8,32,0.8)'], [1.6, 'rgba(150,60,200,0.9)'], [0.6, 'rgba(240,170,255,0.8)']]) {
        ctx.lineWidth = w; ctx.strokeStyle = col;
        for (const ox of [-S, 0, S]) for (const oy of [-S, 0, S]) {
          ctx.beginPath(); ctx.moveTo(pts[0][0] + ox, pts[0][1] + oy);
          for (const p of pts) ctx.lineTo(p[0] + ox, p[1] + oy);
          ctx.stroke();
        }
      }
    }
    for (let i = 0; i < 30; i++) {
      ctx.fillStyle = 'rgba(220,130,255,0.6)';
      ctx.beginPath(); ctx.arc(rand() * S, rand() * S, 0.8 + rand() * 1.2, 0, TAU); ctx.fill();
    }
    return c;
  }

  updateLayers(dt) {
    const world = this.world, map = world.map, n = map.w * map.h;
    this.webT -= dt;
    if (world.webVersion !== this.webVer && this.webT <= 0) {
      this.webVer = world.webVersion;
      this.webT = 0.3;
      const d = this.webMaskImg.data;
      for (let i = 0; i < n; i++) {
        const o = i * 4;
        d[o] = 255; d[o + 1] = 255; d[o + 2] = 255;
        d[o + 3] = Math.min(255, world.web[i] * 300);
      }
      this.webMaskCtx.putImageData(this.webMaskImg, 0, 0);
      const c = this.webCtx;
      c.globalCompositeOperation = 'source-over';
      c.clearRect(0, 0, this.webLayer.width, this.webLayer.height);
      c.imageSmoothingEnabled = true;
      c.drawImage(this.webMask, 0, 0, this.webLayer.width, this.webLayer.height);
      c.globalCompositeOperation = 'source-in';
      c.fillStyle = this.webPattern;
      c.fillRect(0, 0, this.webLayer.width, this.webLayer.height);
      c.globalCompositeOperation = 'source-over';
    }
    if (world.viewer >= 0 && world.fogVersion !== this.fogVer) {
      this.fogVer = world.fogVersion;
      const d = this.fogImg.data;
      for (let i = 0; i < n; i++) {
        const o = i * 4;
        d[o] = 6; d[o + 1] = 5; d[o + 2] = 10;
        d[o + 3] = world.visible[i] ? 0 : world.explored[i] ? 150 : 242;
      }
      this.fogCtx.putImageData(this.fogImg, 0, 0);
    }
  }

  // ---------- sprites ----------
  buildingSprite(kind, colorIdx, color) {
    const key = kind + '|' + colorIdx;
    let s = this.sprites.get(key);
    if (!s) {
      const S = BUILDINGS[kind].size * TILE;
      s = makeCanvas(S * 2, S * 2);
      const ctx = s.getContext('2d');
      ctx.scale(2, 2);
      DRAW_BUILDING[kind](ctx, S, color);
      this.sprites.set(key, s);
    }
    return s;
  }
  crystalSprite(seed) {
    const v = Math.floor(seed * 4);
    const key = 'crystal' + v;
    let s = this.sprites.get(key);
    if (!s) {
      s = makeCanvas(64, 64);
      const ctx = s.getContext('2d');
      ctx.scale(2, 2);
      drawCrystal(ctx, 16, 18, 1, v / 4 + 0.13);
      this.sprites.set(key, s);
    }
    return s;
  }

  icon(kind, color, colorIdx, size = 96) {
    const c = makeCanvas(size, size);
    const ctx = c.getContext('2d');
    if (BUILDINGS[kind]) {
      const spr = this.buildingSprite(kind, colorIdx, color);
      ctx.drawImage(spr, size * 0.06, size * 0.06, size * 0.88, size * 0.88);
    } else if (UNITS[kind]) {
      const r = UNITS[kind].radius * TILE;
      const sc = (size * 0.36) / Math.max(10, r + 6);
      ctx.translate(size / 2, size / 2);
      ctx.scale(sc, sc);
      ctx.rotate(-Math.PI / 2);
      DRAW_UNIT[kind](ctx, { anim: 0.3, t: 0, firing: 0, working: 0, carry: 0, turretRel: 0, seed: 0 }, color);
    } else if (kind === 'virit') {
      ctx.scale(size / 32, size / 32);
      drawCrystal(ctx, 16, 20, 0.85, 0.37);
    } else if (kind === 'biomass') {
      ctx.scale(size / 32, size / 32);
      const g = ctx.createRadialGradient(13, 13, 2, 16, 16, 12);
      g.addColorStop(0, '#e8b8f0'); g.addColorStop(0.5, '#a24fc8'); g.addColorStop(1, '#4a1d5c');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(16, 16, 11, 0, TAU); ctx.fill();
      ctx.fillStyle = '#9be55a'; ctx.beginPath(); ctx.arc(21, 12, 3, 0, TAU); ctx.fill();
    }
    return c;
  }

  // ---------- camera ----------
  screenToWorld(sx, sy) { return { x: this.cam.x + sx / this.cam.zoom, y: this.cam.y + sy / this.cam.zoom }; }
  worldToScreen(x, y) { return { x: (x - this.cam.x) * this.cam.zoom, y: (y - this.cam.y) * this.cam.zoom }; }
  clampCam() {
    const map = this.world.map;
    const vw = this.w / this.cam.zoom, vh = this.h / this.cam.zoom;
    const m = 140 / this.cam.zoom;
    const minX = -m, maxX = map.pxW - vw + m, minY = -m - 40 / this.cam.zoom, maxY = map.pxH - vh + m;
    this.cam.x = maxX < minX ? (map.pxW - vw) / 2 : Math.max(minX, Math.min(maxX, this.cam.x));
    this.cam.y = maxY < minY ? (map.pxH - vh) / 2 : Math.max(minY, Math.min(maxY, this.cam.y));
  }
  centerOn(x, y) {
    this.cam.x = x - this.w / 2 / this.cam.zoom;
    this.cam.y = y - this.h / 2 / this.cam.zoom;
    this.clampCam();
  }
  zoomAt(sx, sy, factor) {
    const before = this.screenToWorld(sx, sy);
    this.cam.zoom = Math.max(0.4, Math.min(2.4, this.cam.zoom * factor));
    this.cam.x = before.x - sx / this.cam.zoom;
    this.cam.y = before.y - sy / this.cam.zoom;
    this.clampCam();
  }

  // ---------- effects ----------
  add(p) {
    if (this.particles.length > 1400) this.particles.shift();
    this.particles.push(p);
  }
  burst(x, y, count, opts) {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * TAU, s = (opts.speed || 60) * (0.3 + Math.random() * 0.7);
      this.add({
        x: x + (Math.random() - 0.5) * (opts.spread || 0), y: y + (Math.random() - 0.5) * (opts.spread || 0),
        vx: Math.cos(a) * s, vy: Math.sin(a) * s - (opts.rise || 0),
        life: (opts.life || 0.6) * (0.6 + Math.random() * 0.6), t: 0,
        size: (opts.size || 3) * (0.6 + Math.random() * 0.8), grow: opts.grow || 0,
        color: opts.color, add: !!opts.add, drag: opts.drag ?? 2, kind: opts.kind || 'dot',
      });
    }
  }
  explosion(x, y, r, big = false) {
    this.flashes.push({ x, y, r: r * 2.2, t: 0, life: 0.18 });
    this.burst(x, y, big ? 26 : 12, { speed: r * 4, life: 0.5, size: r * 0.35, color: [255, 170, 60], add: true, grow: 6 });
    this.burst(x, y, big ? 18 : 8, { speed: r * 2, life: 1.4, size: r * 0.4, color: [60, 56, 52], grow: 14, rise: 12, drag: 1.5, kind: 'smoke' });
    this.burst(x, y, big ? 14 : 6, { speed: r * 7, life: 0.5, size: 1.6, color: [255, 230, 150], add: true, drag: 1 });
    this.scorch(x, y, r * 0.9);
    const d = Math.hypot(x - (this.cam.x + this.w / 2 / this.cam.zoom), y - (this.cam.y + this.h / 2 / this.cam.zoom));
    if (d < 500) this.shake = Math.min(8, this.shake + (big ? 6 : 2) * (1 - d / 500));
  }
  scorch(x, y, r, color = 'rgba(20,16,12,') {
    const ctx = this.terrainCtx;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, color + '0.5)'); g.addColorStop(1, color + '0)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill();
  }
  ping(x, y, color) { this.pings.push({ x, y, color, t: 0 }); }

  onEvent(e) {
    const world = this.world;
    const vis = (x, y) => world.viewer < 0 || world.visible[world.tileIdx(x, y)];
    switch (e.type) {
      case 'shot': {
        if (!vis(e.x, e.y) && !vis(e.tx, e.ty)) return;
        const w = WEAPONS[e.w];
        if (w.kind === 'hitscan') {
          this.tracers.push({ x0: e.x, y0: e.y, x1: e.tx + (Math.random() - 0.5) * 6, y1: e.ty + (Math.random() - 0.5) * 6, t: 0, life: 0.07, color: w.tracer });
          this.flashes.push({ x: e.x, y: e.y, r: e.w === 'pistol' ? 5 : 7, t: 0, life: 0.06 });
        } else if (w.kind === 'flame') {
          for (let i = 0; i < 5; i++) {
            const a = e.a + (Math.random() - 0.5) * 0.6, s = 120 + Math.random() * 60;
            this.add({ x: e.x, y: e.y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: 0.45, t: 0, size: 3, grow: 18, color: [255, 140 + Math.random() * 60, 40], add: true, drag: 3, kind: 'dot' });
          }
        } else if (w.kind === 'melee') {
          this.burst(e.tx, e.ty, 3, { speed: 40, life: 0.25, size: 1.6, color: [200, 120, 220], add: false });
        } else if (w.kind === 'shell' || w.kind === 'arc') {
          this.flashes.push({ x: e.x, y: e.y, r: w.kind === 'arc' ? 16 : 11, t: 0, life: 0.09 });
          this.burst(e.x, e.y, 4, { speed: 30, life: 0.9, size: 4, color: [120, 115, 105], grow: 10, kind: 'smoke' });
        } else if (w.kind === 'missile') {
          this.burst(e.x, e.y, 3, { speed: 20, life: 0.6, size: 3, color: [150, 145, 135], grow: 8, kind: 'smoke' });
        } else if (w.kind === 'glob') {
          this.burst(e.x, e.y, 3, { speed: 30, life: 0.3, size: 2, color: e.w === 'acid' ? [150, 255, 90] : [210, 124, 255], add: true });
        }
        break;
      }
      case 'impact': {
        if (!vis(e.x, e.y)) return;
        if (e.kind === 'glob') {
          const col = e.w === 'acid' ? [150, 255, 90] : [210, 124, 255];
          this.burst(e.x, e.y, 10, { speed: 70, life: 0.5, size: 2.5, color: col, add: true });
          this.scorch(e.x, e.y, e.r * 0.8, e.w === 'acid' ? 'rgba(60,90,20,' : 'rgba(70,20,90,');
        } else this.explosion(e.x, e.y, Math.max(10, e.r), e.w === 'howitzer');
        break;
      }
      case 'death': {
        if (!vis(e.x, e.y)) return;
        if (e.vehicle) {
          this.explosion(e.x, e.y, e.r * 1.2, true);
          this.wreckDecal(e.x, e.y, e.r, e.a);
          this.smokers.push({ x: e.x, y: e.y, t: 6, rate: 0.15, acc: 0, fire: true });
        } else if (UNITS[e.kind].faction === 'infected') {
          this.burst(e.x, e.y, 10, { speed: 60, life: 0.6, size: 2.4, color: [150, 70, 180] });
          this.scorch(e.x, e.y, 10, 'rgba(60,20,70,');
        } else {
          this.burst(e.x, e.y, 6, { speed: 40, life: 0.7, size: 3, color: [90, 85, 75], grow: 6, kind: 'smoke' });
        }
        break;
      }
      case 'destroyed': {
        const s = e.size * TILE;
        for (let i = 0; i < 5; i++) {
          setTimeout(() => this.explosion(e.x + (Math.random() - 0.5) * s * 0.7, e.y + (Math.random() - 0.5) * s * 0.7, 18 + Math.random() * 12, true), i * 120);
        }
        this.rubble(e.tx, e.ty, e.size);
        this.smokers.push({ x: e.x, y: e.y, t: 10, rate: 0.08, acc: 0, fire: true, spread: s * 0.5 });
        break;
      }
      case 'burn':
        if (vis(e.x, e.y)) this.burst(e.x, e.y, 8, { speed: 30, life: 0.8, size: 3, color: [255, 150, 50], add: true, grow: 6, rise: 30 });
        break;
      case 'rise':
        if (vis(e.x, e.y)) this.burst(e.x, e.y, 14, { speed: 40, life: 0.9, size: 2.5, color: [200, 110, 255], add: true, rise: 40 });
        break;
      case 'burst':
        if (vis(e.x, e.y)) {
          this.flashes.push({ x: e.x, y: e.y, r: 50, t: 0, life: 0.2, color: '190,120,255' });
          this.burst(e.x, e.y, 30, { speed: 140, life: 0.9, size: 4, color: [160, 230, 90], grow: 10 });
          this.burst(e.x, e.y, 20, { speed: 60, life: 1.6, size: 6, color: [140, 70, 170], grow: 20, kind: 'smoke' });
          this.scorch(e.x, e.y, 40, 'rgba(60,80,20,');
        }
        break;
      case 'cloud':
        break;
      case 'mine':
        if (vis(e.x, e.y)) this.burst(e.x, e.y - 6, 3, { speed: 30, life: 0.4, size: 1.6, color: [220, 160, 255], add: true });
        break;
      case 'leap':
        if (vis(e.x, e.y)) this.burst(e.x, e.y, 5, { speed: 30, life: 0.5, size: 3, color: [110, 100, 85], grow: 6, kind: 'smoke' });
        break;
      case 'built':
        if (vis(e.x, e.y)) this.burst(e.x, e.y, 16, { speed: 80, life: 0.8, size: 4, color: [120, 110, 95], grow: 10, kind: 'smoke', spread: 30 });
        break;
      default:
    }
  }
  wreckDecal(x, y, r, a) {
    const ctx = this.terrainCtx;
    ctx.save(); ctx.translate(x, y); ctx.rotate(a || 0);
    ctx.fillStyle = 'rgba(25,22,20,0.85)';
    rr(ctx, -r, -r * 0.7, r * 2, r * 1.4, 4); ctx.fill();
    ctx.fillStyle = 'rgba(60,40,30,0.8)';
    rr(ctx, -r * 0.5, -r * 0.45, r, r * 0.9, 3); ctx.fill();
    ctx.restore();
  }
  rubble(tx, ty, size) {
    const ctx = this.terrainCtx;
    const x0 = tx * TILE, y0 = ty * TILE, S = size * TILE;
    ctx.fillStyle = 'rgba(30,27,24,0.7)';
    rr(ctx, x0 + 3, y0 + 3, S - 6, S - 6, 8); ctx.fill();
    for (let i = 0; i < size * 14; i++) {
      ctx.fillStyle = ['#4f4c46', '#3a3733', '#6a665e', '#2a2725'][i % 4];
      const s = 2 + Math.random() * 6;
      ctx.fillRect(x0 + 4 + Math.random() * (S - 8), y0 + 4 + Math.random() * (S - 8), s, s * 0.7);
    }
  }

  stepFx(dt) {
    for (const p of this.particles) {
      p.t += dt;
      const k = Math.exp(-p.drag * dt);
      p.vx *= k; p.vy *= k;
      p.x += p.vx * dt; p.y += p.vy * dt;
      p.size += p.grow * dt;
    }
    this.particles = this.particles.filter((p) => p.t < p.life);
    for (const t of this.tracers) t.t += dt;
    this.tracers = this.tracers.filter((t) => t.t < t.life);
    for (const f of this.flashes) f.t += dt;
    this.flashes = this.flashes.filter((f) => f.t < f.life);
    for (const p of this.pings) p.t += dt;
    this.pings = this.pings.filter((p) => p.t < 0.6);
    for (const s of this.smokers) {
      s.t -= dt; s.acc += dt;
      while (s.acc > s.rate) {
        s.acc -= s.rate;
        const sp = s.spread || 6;
        this.add({ x: s.x + (Math.random() - 0.5) * sp, y: s.y + (Math.random() - 0.5) * sp, vx: 6, vy: -18, life: 2, t: 0, size: 4, grow: 10, color: [45, 42, 40], drag: 0.5, kind: 'smoke' });
        if (s.fire && Math.random() < 0.5) this.add({ x: s.x + (Math.random() - 0.5) * sp, y: s.y + (Math.random() - 0.5) * sp, vx: 0, vy: -20, life: 0.5, t: 0, size: 3, grow: 4, color: [255, 140, 40], add: true, drag: 1, kind: 'dot' });
      }
    }
    this.smokers = this.smokers.filter((s) => s.t > 0);
    this.shake = Math.max(0, this.shake - dt * 18);
  }

  // ---------- frame ----------
  render(dt, ui) {
    const world = this.world;
    if (!world) return;
    this.time += dt;
    const t = this.time;
    this.stepFx(dt);
    this.updateLayers(dt);
    const ctx = this.ctx;
    const map = world.map;
    const z = this.cam.zoom * this.dpr;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#0b0a0e';
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    const sx = (Math.random() - 0.5) * this.shake, sy = (Math.random() - 0.5) * this.shake;
    const camX = this.cam.x + sx / this.cam.zoom, camY = this.cam.y + sy / this.cam.zoom;
    ctx.setTransform(z, 0, 0, z, -camX * z, -camY * z);
    const vx0 = camX, vy0 = camY, vx1 = camX + this.w / this.cam.zoom, vy1 = camY + this.h / this.cam.zoom;
    const inView = (x, y, m = 60) => x > vx0 - m && x < vx1 + m && y > vy0 - m && y < vy1 + m;
    // terrain
    const tx0 = Math.max(0, Math.floor(vx0)), ty0 = Math.max(0, Math.floor(vy0));
    const tx1 = Math.min(map.pxW, Math.ceil(vx1)), ty1 = Math.min(map.pxH, Math.ceil(vy1));
    ctx.imageSmoothingEnabled = this.cam.zoom < 1.5;
    if (tx1 > tx0 && ty1 > ty0) ctx.drawImage(this.terrain, tx0, ty0, tx1 - tx0, ty1 - ty0, tx0, ty0, tx1 - tx0, ty1 - ty0);
    ctx.imageSmoothingEnabled = true;
    // weave
    const ws = this.webScale / TILE;
    if (tx1 > tx0 && ty1 > ty0) {
      ctx.globalAlpha = 0.9;
      ctx.drawImage(this.webLayer, tx0 * ws, ty0 * ws, (tx1 - tx0) * ws, (ty1 - ty0) * ws, tx0, ty0, tx1 - tx0, ty1 - ty0);
      ctx.globalAlpha = 1;
    }
    // map edge
    ctx.strokeStyle = 'rgba(0,0,0,0.6)'; ctx.lineWidth = 4;
    ctx.strokeRect(-2, -2, map.pxW + 4, map.pxH + 4);

    const sel = new Set(this.selection);
    const viewer = world.viewer;
    // placement / range underlays
    for (const e of this.selection) {
      if (e.dead || e.owner !== viewer) continue;
      if (e.type === 'building' && e.def.purify) this.rangeCircle(ctx, e.x, e.y, e.def.purify * TILE, 'rgba(255,170,60,0.5)');
      if (e.type === 'building' && e.weapon) this.rangeCircle(ctx, e.x, e.y, e.weapon.range * TILE, 'rgba(255,255,255,0.25)');
      if (e.type === 'building' && e.rally && e.def.trains) {
        const rx = e.rally.target && !e.rally.target.dead ? e.rally.target.x : e.rally.x;
        const ry = e.rally.target && !e.rally.target.dead ? e.rally.target.y : e.rally.y;
        ctx.setLineDash([6, 6]); ctx.strokeStyle = 'rgba(140,255,170,0.7)'; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.moveTo(e.x, e.y); ctx.lineTo(rx, ry); ctx.stroke(); ctx.setLineDash([]);
        ctx.fillStyle = 'rgba(140,255,170,0.9)';
        ctx.beginPath(); ctx.moveTo(rx, ry); ctx.lineTo(rx, ry - 16); ctx.lineTo(rx + 10, ry - 12); ctx.lineTo(rx, ry - 8); ctx.fill();
      }
    }
    // corpses
    for (const c of world.corpses) {
      if (c.dead || !inView(c.x, c.y) || !world.isVisible(c)) continue;
      this.drawCorpse(ctx, c, t);
    }
    // resources + root tendrils
    for (const r of world.resources) {
      if (r.dead || !inView(r.x, r.y)) continue;
      if (viewer >= 0 && !world.explored[r.ty * map.w + r.tx]) continue;
      const pulse = 0.5 + 0.5 * Math.sin(t * 2 + r.seed * 10);
      const g = ctx.createRadialGradient(r.x, r.y, 2, r.x, r.y, 26);
      g.addColorStop(0, `rgba(200,120,255,${0.35 + pulse * 0.2})`); g.addColorStop(1, 'rgba(200,120,255,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(r.x, r.y, 26, 0, TAU); ctx.fill();
      const s = 0.55 + 0.45 * (r.amount / r.max);
      const spr = this.crystalSprite(r.seed);
      ctx.drawImage(spr, r.x - 16 * s, r.y - 20 * s, 32 * s, 32 * s);
      if (sel.has(r)) this.selRing(ctx, r.x, r.y, 16, 'rgba(255,230,120,0.9)');
    }
    for (const b of world.buildings) {
      if (b.dead || !b.nodes.length || !inView(b.x, b.y, 120)) continue;
      if (viewer >= 0 && b.owner !== viewer && !b.seen) continue;
      for (const n of b.nodes) {
        if (n.dead) continue;
        const k = (t * 1.5 + n.seed) % 1;
        ctx.strokeStyle = '#3d2442'; ctx.lineWidth = 5; ctx.lineCap = 'round';
        const mx = (b.x + n.x) / 2 + Math.sin(n.seed * 10) * 12, my = (b.y + n.y) / 2 + Math.cos(n.seed * 10) * 12;
        ctx.beginPath(); ctx.moveTo(b.x, b.y); ctx.quadraticCurveTo(mx, my, n.x, n.y); ctx.stroke();
        ctx.strokeStyle = '#a347c8'; ctx.lineWidth = 1.6; ctx.stroke();
        const qx = (1 - k) * (1 - k) * n.x + 2 * (1 - k) * k * mx + k * k * b.x;
        const qy = (1 - k) * (1 - k) * n.y + 2 * (1 - k) * k * my + k * k * b.y;
        ctx.fillStyle = '#f0c8ff'; ctx.beginPath(); ctx.arc(qx, qy, 2.4, 0, TAU); ctx.fill();
        ctx.lineCap = 'butt';
      }
    }
    // buildings
    const blds = world.buildings.filter((b) => !b.dead && inView(b.x, b.y, b.size * TILE) && (viewer < 0 || b.owner === viewer || b.seen));
    blds.sort((a, b) => a.y - b.y);
    for (const b of blds) this.drawBuilding(ctx, b, t, sel.has(b));
    // units
    const units = world.units.filter((u) => !u.dead && inView(u.x, u.y) && world.isVisible(u));
    units.sort((a, b) => a.y - b.y);
    for (const u of units) {
      ctx.fillStyle = 'rgba(0,0,0,0.28)';
      ctx.beginPath(); ctx.ellipse(u.x + 2, u.y + 3, u.radius * 1.05, u.radius * 0.8, 0, 0, TAU); ctx.fill();
      if (sel.has(u)) this.selRing(ctx, u.x, u.y, u.radius + 3, u.owner === viewer ? 'rgba(120,255,150,0.95)' : 'rgba(255,90,80,0.95)');
    }
    for (const u of units) this.drawUnit(ctx, u, t);
    // projectiles
    for (const p of world.projectiles) {
      if (!inView(p.x, p.y)) continue;
      if (viewer >= 0 && !world.visible[world.tileIdx(p.x, p.y)]) continue;
      this.drawProjectile(ctx, p);
    }
    // death clouds
    for (const c of world.clouds) {
      if (!inView(c.x, c.y, 80)) continue;
      const a = Math.min(1, c.t / 1.5) * 0.5;
      for (let i = 0; i < 5; i++) {
        const ang = t * 0.6 + i * 1.3;
        const g = ctx.createRadialGradient(c.x + Math.cos(ang) * 14, c.y + Math.sin(ang) * 14, 2, c.x, c.y, c.r);
        g.addColorStop(0, `rgba(170,230,90,${a})`); g.addColorStop(1, 'rgba(120,60,160,0)');
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(c.x, c.y, c.r, 0, TAU); ctx.fill();
      }
    }
    // particles
    for (const p of this.particles) {
      if (!inView(p.x, p.y)) continue;
      const k = 1 - p.t / p.life;
      ctx.globalCompositeOperation = p.add ? 'lighter' : 'source-over';
      const [r, g, b] = p.color;
      ctx.fillStyle = `rgba(${r | 0},${g | 0},${b | 0},${p.kind === 'smoke' ? k * 0.45 : k})`;
      ctx.beginPath(); ctx.arc(p.x, p.y, Math.max(0.5, p.size), 0, TAU); ctx.fill();
    }
    ctx.globalCompositeOperation = 'lighter';
    for (const tr of this.tracers) {
      ctx.strokeStyle = tr.color; ctx.globalAlpha = 1 - tr.t / tr.life; ctx.lineWidth = 1.4;
      ctx.beginPath(); ctx.moveTo(tr.x0, tr.y0); ctx.lineTo(tr.x1, tr.y1); ctx.stroke();
    }
    for (const f of this.flashes) {
      const k = 1 - f.t / f.life;
      const g = ctx.createRadialGradient(f.x, f.y, 0, f.x, f.y, f.r);
      g.addColorStop(0, `rgba(${f.color || '255,220,150'},${k})`); g.addColorStop(1, `rgba(${f.color || '255,160,60'},0)`);
      ctx.globalAlpha = 1; ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(f.x, f.y, f.r, 0, TAU); ctx.fill();
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    // fog
    if (viewer >= 0) {
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(this.fog, 0, 0, map.w, map.h, 0, 0, map.pxW, map.pxH);
    }
    // bars
    for (const u of units) {
      if (sel.has(u) || (u.hp < u.maxHp && t - u.lastHit < 4)) this.bar(ctx, u.x, u.y - u.radius - 6, u.radius * 2.2, u.hp / u.maxHp);
    }
    for (const b of blds) {
      const S = b.size * TILE;
      if (sel.has(b) || b.hp < b.maxHp * 0.999) this.bar(ctx, b.x, b.ty * TILE - 4, S * 0.8, b.hp / b.maxHp);
      if (!b.built) this.bar(ctx, b.x, b.ty * TILE + S + 4, S * 0.8, b.progress, '#e8c050');
      else if (b.queue.length && b.owner === viewer) {
        const q = b.queue[0];
        this.bar(ctx, b.x, b.ty * TILE + S + 4, S * 0.8, q.t / UNITS[q.kind].time, b.blocked ? '#ff7050' : '#7fd0ff');
      }
    }
    // pings
    for (const p of this.pings) {
      const k = p.t / 0.6;
      ctx.strokeStyle = p.color; ctx.globalAlpha = 1 - k; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.ellipse(p.x, p.y, 14 * (1 - k * 0.6), 9 * (1 - k * 0.6), 0, 0, TAU); ctx.stroke();
      ctx.globalAlpha = 1;
    }
    // placement ghost
    if (this.ghost) this.drawGhost(ctx, this.ghost, t);
    // screen-space overlays
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    if (this.box) {
      const { x0, y0, x1, y1 } = this.box;
      ctx.fillStyle = 'rgba(120,255,150,0.12)';
      ctx.strokeStyle = 'rgba(120,255,150,0.9)'; ctx.lineWidth = 1.2;
      ctx.fillRect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0));
      ctx.strokeRect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0));
    }
    void ui;
  }

  rangeCircle(ctx, x, y, r, color) {
    ctx.strokeStyle = color; ctx.lineWidth = 1.5; ctx.setLineDash([5, 6]);
    ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.stroke(); ctx.setLineDash([]);
  }
  selRing(ctx, x, y, r, color) {
    ctx.strokeStyle = color; ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.ellipse(x, y + 2, r, r * 0.72, 0, 0, TAU); ctx.stroke();
  }
  bar(ctx, cx, y, w, f, color) {
    f = Math.max(0, Math.min(1, f));
    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    ctx.fillRect(cx - w / 2 - 1, y - 1, w + 2, 5);
    ctx.fillStyle = color || (f > 0.6 ? '#5fe07a' : f > 0.3 ? '#f0c040' : '#ff5a45');
    ctx.fillRect(cx - w / 2, y, w * f, 3);
  }

  drawCorpse(ctx, c, t) {
    const k = Math.min(1, c.life / 5);
    ctx.save();
    ctx.translate(c.x, c.y); ctx.rotate(c.angle);
    ctx.globalAlpha = 0.85 * k;
    ctx.fillStyle = c.human ? '#3b3c36' : '#3a2c3a';
    ctx.beginPath(); ctx.ellipse(0, 0, c.radius * 1.1, c.radius * 0.7, 0, 0, TAU); ctx.fill();
    ctx.fillStyle = c.human ? '#56594d' : '#5a4258';
    ctx.beginPath(); ctx.arc(c.radius * 0.8, 0, c.radius * 0.45, 0, TAU); ctx.fill();
    if (c.rise > 0) {
      ctx.globalAlpha = Math.min(1, c.rise / 2) * (0.6 + 0.4 * Math.sin(t * 10));
      ctx.strokeStyle = '#d27cff'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(0, 0, c.radius * 1.4, 0, TAU); ctx.stroke();
    }
    ctx.restore();
  }

  drawUnit(ctx, u, t) {
    const color = this.world.players[u.owner].color;
    ctx.save();
    ctx.translate(u.x, u.y);
    ctx.rotate(u.angle);
    const fake = { anim: u.anim, t, firing: u.firing, working: u.working, carry: u.carry, carryCorpse: u.carryCorpse, turretRel: u.turret - u.angle, seed: u.id };
    const f = DRAW_UNIT[u.kind];
    if (f) f(ctx, fake, color);
    if (u.hp < u.maxHp && t - u.lastHit < 0.08) {
      ctx.globalCompositeOperation = 'lighter';
      ctx.fillStyle = 'rgba(255,255,255,0.35)';
      ctx.beginPath(); ctx.arc(0, 0, u.radius, 0, TAU); ctx.fill();
      ctx.globalCompositeOperation = 'source-over';
    }
    ctx.restore();
    if (u.panicT > 0) {
      ctx.fillStyle = '#ffd0ff';
      ctx.font = 'bold 10px sans-serif';
      ctx.fillText('?', u.x - 3, u.y - u.radius - 8);
    }
    if (u.def.vehicle && u.hp < u.maxHp * 0.35 && Math.random() < 0.15) {
      this.add({ x: u.x, y: u.y, vx: 4, vy: -16, life: 1.4, t: 0, size: 3, grow: 8, color: [40, 38, 36], drag: 0.5, kind: 'smoke' });
    }
  }

  drawBuilding(ctx, b, t, selected) {
    const world = this.world;
    const p = world.players[b.owner];
    const S = b.size * TILE;
    const x0 = b.tx * TILE, y0 = b.ty * TILE;
    const spr = this.buildingSprite(b.kind, p.colorIdx, p.color);
    const infected = b.def.faction === 'infected';
    ctx.fillStyle = 'rgba(0,0,0,0.32)';
    rr(ctx, x0 + 6, y0 + 7, S - 4, S - 4, 10); ctx.fill();
    if (selected) {
      ctx.strokeStyle = b.owner === world.viewer ? 'rgba(120,255,150,0.95)' : 'rgba(255,90,80,0.95)';
      ctx.lineWidth = 2; rr(ctx, x0 - 2, y0 - 2, S + 4, S + 4, 8); ctx.stroke();
    }
    if (!b.built) {
      if (infected) {
        const s = 0.35 + 0.65 * b.progress;
        ctx.globalAlpha = 0.75;
        ctx.drawImage(spr, b.x - (S * s) / 2, b.y - (S * s) / 2, S * s, S * s);
        ctx.globalAlpha = 1;
      } else {
        ctx.globalAlpha = 0.35;
        ctx.drawImage(spr, x0, y0, S, S);
        ctx.globalAlpha = 1;
        const h = S * b.progress;
        ctx.save(); ctx.beginPath(); ctx.rect(x0, y0 + S - h, S, h); ctx.clip();
        ctx.drawImage(spr, x0, y0, S, S);
        ctx.restore();
        ctx.strokeStyle = 'rgba(230,190,80,0.6)'; ctx.lineWidth = 1;
        ctx.beginPath();
        for (let k = 8; k < S; k += 12) { ctx.moveTo(x0 + k, y0 + 4); ctx.lineTo(x0 + k, y0 + S - h); ctx.moveTo(x0 + 4, y0 + k); ctx.lineTo(x0 + S - 4, y0 + k); }
        ctx.stroke();
      }
      return;
    }
    if (infected) {
      const pulse = 1 + Math.sin(t * 2 + b.anim) * 0.012;
      ctx.drawImage(spr, b.x - (S * pulse) / 2, b.y - (S * pulse) / 2, S * pulse, S * pulse);
    } else ctx.drawImage(spr, x0, y0, S, S);
    // dynamic parts
    const cx = b.x, cy = b.y;
    switch (b.kind) {
      case 'hq': {
        const on = Math.sin(t * 4 + b.anim) > 0;
        ctx.fillStyle = on ? '#ff6050' : '#5a2020';
        ctx.beginPath(); ctx.arc(x0 + S - 20, y0 + 6, 2.4, 0, TAU); ctx.fill();
        break;
      }
      case 'generator': {
        const g = ctx.createRadialGradient(x0 + 44, y0 + 18, 0, x0 + 44, y0 + 18, 10);
        g.addColorStop(0, `rgba(240,200,255,${0.7 + 0.3 * Math.sin(t * 5)})`); g.addColorStop(1, 'rgba(180,108,255,0)');
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x0 + 44, y0 + 18, 10, 0, TAU); ctx.fill();
        ctx.fillStyle = VIRIT.main; ctx.beginPath(); ctx.arc(x0 + 44, y0 + 18, 3.5, 0, TAU); ctx.fill();
        break;
      }
      case 'factory':
        if (b.queue.length && Math.random() < 0.2) this.add({ x: x0 + S - 20, y: y0 + 22, vx: 8, vy: -20, life: 1.8, t: 0, size: 3, grow: 8, color: [70, 68, 65], drag: 0.4, kind: 'smoke' });
        break;
      case 'purifier': {
        const f = 0.7 + 0.3 * Math.sin(t * 13) * Math.sin(t * 7);
        const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, 12);
        g.addColorStop(0, `rgba(255,240,180,${f})`); g.addColorStop(0.5, `rgba(255,140,40,${f * 0.8})`); g.addColorStop(1, 'rgba(255,80,20,0)');
        ctx.globalCompositeOperation = 'lighter';
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(cx, cy, 12, 0, TAU); ctx.fill();
        ctx.globalCompositeOperation = 'source-over';
        break;
      }
      case 'bunker':
        ctx.save(); ctx.translate(cx, cy); ctx.rotate(b.turret);
        ctx.fillStyle = '#1c1c1a'; ctx.fillRect(4, -4.5, 16, 3); ctx.fillRect(4, 1.5, 16, 3);
        ctx.fillStyle = p.color.dark; ctx.beginPath(); ctx.arc(0, 0, 9, 0, TAU); ctx.fill();
        ctx.fillStyle = p.color.main; ctx.beginPath(); ctx.arc(-1, -1, 5, 0, TAU); ctx.fill();
        ctx.restore();
        break;
      case 'nest': case 'node': case 'womb': {
        const r = b.kind === 'node' ? 6 : 9;
        const gy = b.kind === 'nest' ? cy + 2 : cy;
        const g = ctx.createRadialGradient(cx, gy, 0, cx, gy, r * 1.6);
        g.addColorStop(0, `rgba(255,200,255,${0.6 + 0.4 * Math.sin(t * 3 + b.anim)})`); g.addColorStop(1, 'rgba(180,80,230,0)');
        ctx.globalCompositeOperation = 'lighter';
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(cx, gy, r * 1.6, 0, TAU); ctx.fill();
        ctx.globalCompositeOperation = 'source-over';
        break;
      }
      case 'sporetower':
        ctx.save(); ctx.translate(cx, cy); ctx.rotate(b.turret);
        ctx.fillStyle = '#8b6b8f'; ctx.beginPath(); ctx.arc(2, 0, 10, 0, TAU); ctx.fill();
        ctx.fillStyle = '#2a1a2e'; ctx.beginPath(); ctx.arc(8, 0, 4, 0, TAU); ctx.fill();
        ctx.fillStyle = `rgba(220,140,255,${0.6 + 0.4 * Math.sin(t * 4)})`; ctx.beginPath(); ctx.arc(8, 0, 2, 0, TAU); ctx.fill();
        ctx.restore();
        break;
      default:
    }
    if (b.hp < b.maxHp * 0.5 && Math.random() < 0.12) {
      const fx = x0 + 10 + Math.random() * (S - 20), fy = y0 + 10 + Math.random() * (S - 20);
      if (infected) this.add({ x: fx, y: fy, vx: 0, vy: 10, life: 0.8, t: 0, size: 2.5, grow: 1, color: [150, 70, 180], drag: 1, kind: 'dot' });
      else this.add({ x: fx, y: fy, vx: 4, vy: -20, life: 1.5, t: 0, size: 3, grow: 9, color: [40, 38, 36], drag: 0.5, kind: 'smoke' });
    }
  }

  drawProjectile(ctx, p) {
    const y = p.y - p.h;
    if (p.h > 0) {
      ctx.fillStyle = 'rgba(0,0,0,0.3)';
      ctx.beginPath(); ctx.arc(p.x, p.y, 2.5, 0, TAU); ctx.fill();
    }
    if (p.kind === 'missile') {
      this.add({ x: p.x, y: p.y, vx: 0, vy: 0, life: 0.5, t: 0, size: 2, grow: 7, color: [170, 165, 155], drag: 1, kind: 'smoke' });
      ctx.save(); ctx.translate(p.x, y); ctx.rotate(p.a);
      ctx.fillStyle = '#ddd'; ctx.fillRect(-5, -1.5, 8, 3);
      ctx.fillStyle = '#ffb040'; ctx.beginPath(); ctx.arc(-6, 0, 2.5, 0, TAU); ctx.fill();
      ctx.restore();
    } else if (p.kind === 'glob') {
      ctx.fillStyle = p.w.color || '#9cff5a';
      ctx.beginPath(); ctx.arc(p.x, y, 3.4, 0, TAU); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.6)';
      ctx.beginPath(); ctx.arc(p.x - 1, y - 1, 1.2, 0, TAU); ctx.fill();
    } else {
      ctx.fillStyle = '#fff0b0';
      ctx.beginPath(); ctx.arc(p.x, y, p.kind === 'arc' ? 3.2 : 2.2, 0, TAU); ctx.fill();
      ctx.strokeStyle = 'rgba(255,200,100,0.6)'; ctx.lineWidth = 2;
      const dx = p.tx - p.sx, dy = p.ty - p.sy, d = Math.hypot(dx, dy) || 1;
      ctx.beginPath(); ctx.moveTo(p.x, y); ctx.lineTo(p.x - (dx / d) * 10, y - (dy / d) * 10); ctx.stroke();
    }
  }

  drawGhost(ctx, g, t) {
    const d = BUILDINGS[g.kind];
    const x0 = g.tx * TILE, y0 = g.ty * TILE, S = d.size * TILE;
    const world = this.world;
    const p = world.players[world.viewer];
    ctx.globalAlpha = 0.55;
    ctx.drawImage(this.buildingSprite(g.kind, p.colorIdx, p.color), x0, y0, S, S);
    ctx.globalAlpha = 1;
    for (let y = 0; y < d.size; y++) for (let x = 0; x < d.size; x++) {
      const ok = g.valid;
      ctx.fillStyle = ok ? 'rgba(90,255,140,0.22)' : 'rgba(255,70,60,0.32)';
      ctx.fillRect(x0 + x * TILE + 1, y0 + y * TILE + 1, TILE - 2, TILE - 2);
    }
    ctx.strokeStyle = g.valid ? 'rgba(120,255,160,0.95)' : 'rgba(255,90,80,0.95)';
    ctx.lineWidth = 2; ctx.setLineDash([6, 4]); ctx.lineDashOffset = -t * 20;
    ctx.strokeRect(x0, y0, S, S); ctx.setLineDash([]);
    const cx = x0 + S / 2, cy = y0 + S / 2;
    if (d.drainR) this.rangeCircle(ctx, cx, cy, d.drainR * TILE, 'rgba(210,124,255,0.9)');
    if (d.purify) this.rangeCircle(ctx, cx, cy, d.purify * TILE, 'rgba(255,170,60,0.8)');
    if (d.web) this.rangeCircle(ctx, cx, cy, d.web * TILE, 'rgba(210,124,255,0.5)');
    if (d.weapon) this.rangeCircle(ctx, cx, cy, WEAPONS[d.weapon].range * TILE, 'rgba(255,255,255,0.4)');
  }

  drawMinimap(mctx, size, dt) {
    const world = this.world;
    if (!world) return;
    this.miniT -= dt;
    const map = world.map;
    const k = size / map.pxW;
    if (this.miniT <= 0 || !this.miniCache) {
      this.miniT = 0.25;
      if (!this.miniCache || this.miniCache.width !== size) { this.miniCache = makeCanvas(size, size); }
      const c = this.miniCache.getContext('2d');
      c.imageSmoothingEnabled = true;
      c.drawImage(this.miniBase, 0, 0, size, size);
      c.globalAlpha = 0.85;
      c.drawImage(this.webLayer, 0, 0, size, size);
      c.globalAlpha = 1;
      const viewer = world.viewer;
      c.fillStyle = VIRIT.main;
      for (const r of world.resources) {
        if (r.dead || (viewer >= 0 && !world.explored[r.ty * map.w + r.tx])) continue;
        c.fillRect(r.x * k - 1, r.y * k - 1, 2, 2);
      }
      for (const b of world.buildings) {
        if (b.dead || (viewer >= 0 && b.owner !== viewer && !b.seen)) continue;
        c.fillStyle = world.players[b.owner].color.main;
        c.fillRect(b.tx * TILE * k, b.ty * TILE * k, Math.max(3, b.size * TILE * k), Math.max(3, b.size * TILE * k));
      }
      for (const u of world.units) {
        if (u.dead || !world.isVisible(u)) continue;
        c.fillStyle = world.players[u.owner].color.light;
        c.fillRect(u.x * k - 1, u.y * k - 1, 2, 2);
      }
      if (viewer >= 0) c.drawImage(this.fog, 0, 0, size, size);
    }
    mctx.clearRect(0, 0, size, size);
    mctx.drawImage(this.miniCache, 0, 0);
    mctx.strokeStyle = 'rgba(255,255,255,0.9)';
    mctx.lineWidth = 1;
    mctx.strokeRect(this.cam.x * k, this.cam.y * k, (this.w / this.cam.zoom) * k, (this.h / this.cam.zoom) * k);
    for (const pg of this.alerts || []) {
      const a = 1 - pg.t / 3;
      mctx.strokeStyle = `rgba(255,80,60,${a})`;
      mctx.beginPath(); mctx.arc(pg.x * k, pg.y * k, 4 + (pg.t % 1) * 8, 0, TAU); mctx.stroke();
    }
  }
}
