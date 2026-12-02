// Grid A* with octile heuristic, no corner cutting, and line-of-sight smoothing.
import { TILE } from './config.js';

const SQRT2 = Math.SQRT2;

export class PathFinder {
  constructor(map) {
    this.map = map;
    const n = map.w * map.h;
    this.g = new Float32Array(n);
    this.parent = new Int32Array(n);
    this.stamp = new Uint32Array(n);
    this.closed = new Uint32Array(n);
    this.heapIdx = new Int32Array(n + 1);
    this.heapF = new Float32Array(n + 1);
    this.size = 0;
    this.gen = 0;
  }

  push(i, f) {
    let k = this.size++;
    const hi = this.heapIdx, hf = this.heapF;
    while (k > 0) {
      const p = (k - 1) >> 1;
      if (hf[p] <= f) break;
      hi[k] = hi[p]; hf[k] = hf[p];
      k = p;
    }
    hi[k] = i; hf[k] = f;
  }

  pop() {
    const hi = this.heapIdx, hf = this.heapF;
    const top = hi[0];
    const n = --this.size;
    if (n > 0) {
      const li = hi[n], lf = hf[n];
      let k = 0;
      for (;;) {
        let ch = 2 * k + 1;
        if (ch >= n) break;
        if (ch + 1 < n && hf[ch + 1] < hf[ch]) ch++;
        if (hf[ch] >= lf) break;
        hi[k] = hi[ch]; hf[k] = hf[ch];
        k = ch;
      }
      hi[k] = li; hf[k] = lf;
    }
    return top;
  }

  // Returns array of tile indices from start to goal (or closest reachable), or null.
  search(sx, sy, gx, gy, maxNodes = 6000) {
    const map = this.map, w = map.w, h = map.h, block = map.block;
    if (++this.gen >= 0xffffffff) { this.gen = 1; this.stamp.fill(0); this.closed.fill(0); }
    const gen = this.gen;
    const start = sy * w + sx, goal = gy * w + gx;
    const hfun = (x, y) => {
      const dx = Math.abs(x - gx), dy = Math.abs(y - gy);
      return (dx + dy) + (SQRT2 - 2) * Math.min(dx, dy);
    };
    this.size = 0;
    this.g[start] = 0;
    this.parent[start] = -1;
    this.stamp[start] = gen;
    this.push(start, hfun(sx, sy));
    let best = start, bestH = hfun(sx, sy);
    let expanded = 0;
    while (this.size > 0) {
      const cur = this.pop();
      if (this.closed[cur] === gen) continue;
      this.closed[cur] = gen;
      if (cur === goal) { best = cur; break; }
      if (++expanded > maxNodes) break;
      const cx = cur % w, cy = (cur - cx) / w;
      const hc = hfun(cx, cy);
      if (hc < bestH) { bestH = hc; best = cur; }
      const gc = this.g[cur];
      for (let dy = -1; dy <= 1; dy++) {
        const ny = cy + dy;
        if (ny < 0 || ny >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const nx = cx + dx;
          if (nx < 0 || nx >= w) continue;
          const ni = ny * w + nx;
          if (block[ni] && ni !== goal) continue;
          if (block[ni] && ni === goal) continue;
          if (dx !== 0 && dy !== 0) {
            if (block[cy * w + nx] || block[ny * w + cx]) continue;
          }
          if (this.closed[ni] === gen) continue;
          const ng = gc + (dx !== 0 && dy !== 0 ? SQRT2 : 1);
          if (this.stamp[ni] !== gen || ng < this.g[ni]) {
            this.stamp[ni] = gen;
            this.g[ni] = ng;
            this.parent[ni] = cur;
            this.push(ni, ng + hfun(nx, ny) * 1.001);
          }
        }
      }
    }
    const out = [];
    let k = best;
    let guard = 0;
    while (k !== -1 && guard++ < w * h) {
      out.push(k);
      k = this.parent[k];
    }
    out.reverse();
    return out;
  }

  // Thick line-of-sight test in world pixels (radius in px).
  clear(x0, y0, x1, y1, radius) {
    const map = this.map;
    const dx = x1 - x0, dy = y1 - y0;
    const len = Math.hypot(dx, dy);
    if (len < 1) return true;
    const nx = -dy / len, ny = dx / len;
    const steps = Math.ceil(len / (TILE * 0.25));
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const px = x0 + dx * t, py = y0 + dy * t;
      for (let o = -1; o <= 1; o++) {
        const qx = px + nx * radius * o, qy = py + ny * radius * o;
        const tx = Math.floor(qx / TILE), ty = Math.floor(qy / TILE);
        if (!map.free(tx, ty)) return false;
      }
    }
    return true;
  }

  // World-space path from (x,y) px to (tx,ty) px. Returns array of {x,y} (excluding start).
  find(x, y, tx, ty, radius = 10) {
    const map = this.map, w = map.w;
    let sx = Math.floor(x / TILE), sy = Math.floor(y / TILE);
    sx = Math.max(0, Math.min(w - 1, sx));
    sy = Math.max(0, Math.min(map.h - 1, sy));
    if (!map.free(sx, sy)) {
      const f = map.nearestFree(sx, sy, sx, sy, 4);
      if (f) { sx = f.x; sy = f.y; }
    }
    let gx = Math.floor(tx / TILE), gy = Math.floor(ty / TILE);
    let exact = true;
    if (!map.free(gx, gy)) {
      const f = map.nearestFree(gx, gy, sx, sy, 14);
      if (!f) return [];
      gx = f.x; gy = f.y;
      exact = false;
    }
    // Straight line shortcut.
    if (this.clear(x, y, exact ? tx : (gx + 0.5) * TILE, exact ? ty : (gy + 0.5) * TILE, radius)) {
      return [{ x: exact ? tx : (gx + 0.5) * TILE, y: exact ? ty : (gy + 0.5) * TILE }];
    }
    const cells = this.search(sx, sy, gx, gy);
    if (!cells.length) return [];
    const pts = cells.map((i) => ({ x: ((i % w) + 0.5) * TILE, y: (Math.floor(i / w) + 0.5) * TILE }));
    const reached = cells[cells.length - 1] === gy * w + gx;
    if (reached && exact) pts[pts.length - 1] = { x: tx, y: ty };
    // String pulling.
    const out = [];
    let ax = x, ay = y, i = 0;
    while (i < pts.length) {
      let j = pts.length - 1;
      while (j > i && !this.clear(ax, ay, pts[j].x, pts[j].y, radius)) j--;
      out.push(pts[j]);
      ax = pts[j].x; ay = pts[j].y;
      i = j + 1;
    }
    return out;
  }
}
