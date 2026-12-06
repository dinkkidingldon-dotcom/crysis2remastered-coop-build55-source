// Grid A* with octile heuristic, no corner cutting, and line-of-sight smoothing.
// Costs live in 32-bit floats, as in the JavaScript version, so both find the same paths.
using System;
using System.Collections.Generic;

namespace Virit.Core
{
    public struct P2
    {
        public double X, Y;
        public P2(double x, double y) { X = x; Y = y; }
        public override string ToString() => "(" + X + ", " + Y + ")";
    }

    public sealed class PathFinder
    {
        const int TILE = Config.TILE;
        readonly GameMap map;
        readonly float[] g;
        readonly int[] parent;
        readonly uint[] stamp, closed;
        readonly int[] heapIdx;
        readonly float[] heapF;
        int size;
        uint gen;

        public PathFinder(GameMap map)
        {
            this.map = map;
            int n = map.W * map.H;
            g = new float[n];
            parent = new int[n];
            stamp = new uint[n];
            closed = new uint[n];
            heapIdx = new int[n * 8 + 1];
            heapF = new float[n * 8 + 1];
        }

        void Push(int i, double f)
        {
            int k = size++;
            while (k > 0)
            {
                int p = (k - 1) >> 1;
                if (heapF[p] <= f) break;
                heapIdx[k] = heapIdx[p]; heapF[k] = heapF[p];
                k = p;
            }
            heapIdx[k] = i; heapF[k] = (float)f;
        }

        int Pop()
        {
            int top = heapIdx[0];
            int n = --size;
            if (n > 0)
            {
                int li = heapIdx[n];
                float lf = heapF[n];
                int k = 0;
                for (; ; )
                {
                    int ch = 2 * k + 1;
                    if (ch >= n) break;
                    if (ch + 1 < n && heapF[ch + 1] < heapF[ch]) ch++;
                    if (heapF[ch] >= lf) break;
                    heapIdx[k] = heapIdx[ch]; heapF[k] = heapF[ch];
                    k = ch;
                }
                heapIdx[k] = li; heapF[k] = lf;
            }
            return top;
        }

        // Tile indices from start to goal (or the closest reachable tile).
        public List<int> Search(int sx, int sy, int gx, int gy, int maxNodes = 6000)
        {
            int w = map.W, h = map.H;
            byte[] block = map.Block;
            if (++gen >= 0xffffffffu) { gen = 1; Array.Clear(stamp, 0, stamp.Length); Array.Clear(closed, 0, closed.Length); }
            int start = sy * w + sx, goal = gy * w + gx;
            double Hf(int x, int y)
            {
                int dx = Math.Abs(x - gx), dy = Math.Abs(y - gy);
                return (dx + dy) + (JsMath.SQRT2 - 2) * Math.Min(dx, dy);
            }
            size = 0;
            g[start] = 0;
            parent[start] = -1;
            stamp[start] = gen;
            Push(start, Hf(sx, sy));
            int best = start;
            double bestH = Hf(sx, sy);
            int expanded = 0;
            while (size > 0)
            {
                int cur = Pop();
                if (closed[cur] == gen) continue;
                closed[cur] = gen;
                if (cur == goal) { best = cur; break; }
                if (++expanded > maxNodes) break;
                int cx = cur % w, cy = (cur - cx) / w;
                double hc = Hf(cx, cy);
                if (hc < bestH) { bestH = hc; best = cur; }
                double gc = g[cur];
                for (int dy = -1; dy <= 1; dy++)
                {
                    int ny = cy + dy;
                    if (ny < 0 || ny >= h) continue;
                    for (int dx = -1; dx <= 1; dx++)
                    {
                        if (dx == 0 && dy == 0) continue;
                        int nx = cx + dx;
                        if (nx < 0 || nx >= w) continue;
                        int ni = ny * w + nx;
                        if (block[ni] != 0) continue;
                        if (dx != 0 && dy != 0 && (block[cy * w + nx] != 0 || block[ny * w + cx] != 0)) continue;
                        if (closed[ni] == gen) continue;
                        double ng = gc + (dx != 0 && dy != 0 ? JsMath.SQRT2 : 1);
                        if (stamp[ni] != gen || ng < g[ni])
                        {
                            stamp[ni] = gen;
                            g[ni] = (float)ng;
                            parent[ni] = cur;
                            Push(ni, ng + Hf(nx, ny) * 1.001);
                        }
                    }
                }
            }
            var output = new List<int>();
            int kk = best, guard = 0;
            while (kk != -1 && guard++ < w * h)
            {
                output.Add(kk);
                kk = parent[kk];
            }
            output.Reverse();
            return output;
        }

        // Thick line-of-sight test in world pixels (radius in px).
        public bool Clear(double x0, double y0, double x1, double y1, double radius)
        {
            double dx = x1 - x0, dy = y1 - y0;
            double len = JsMath.Hypot(dx, dy);
            if (len < 1) return true;
            double nx = -dy / len, ny = dx / len;
            double steps = Math.Ceiling(len / (TILE * 0.25));
            for (int s = 0; s <= steps; s++)
            {
                double t = s / steps;
                double px = x0 + dx * t, py = y0 + dy * t;
                for (int o = -1; o <= 1; o++)
                {
                    double qx = px + nx * radius * o, qy = py + ny * radius * o;
                    int tx = (int)Math.Floor(qx / TILE), ty = (int)Math.Floor(qy / TILE);
                    if (!map.Free(tx, ty)) return false;
                }
            }
            return true;
        }

        // World-space path from (x,y) px to (tx,ty) px, without the start point.
        public List<P2> Find(double x, double y, double tx, double ty, double radius = 10)
        {
            int w = map.W;
            int sx = (int)Math.Floor(x / TILE), sy = (int)Math.Floor(y / TILE);
            sx = Math.Max(0, Math.Min(w - 1, sx));
            sy = Math.Max(0, Math.Min(map.H - 1, sy));
            if (!map.Free(sx, sy))
            {
                var f = map.NearestFree(sx, sy, sx, sy, 4);
                if (f.HasValue) { sx = f.Value.X; sy = f.Value.Y; }
            }
            int gx = (int)Math.Floor(tx / TILE), gy = (int)Math.Floor(ty / TILE);
            bool exact = true;
            if (!map.Free(gx, gy))
            {
                var f = map.NearestFree(gx, gy, sx, sy, 14);
                if (!f.HasValue) return new List<P2>();
                gx = f.Value.X; gy = f.Value.Y;
                exact = false;
            }
            // Straight line shortcut.
            double ex = exact ? tx : (gx + 0.5) * TILE, ey = exact ? ty : (gy + 0.5) * TILE;
            if (Clear(x, y, ex, ey, radius)) return new List<P2> { new P2(ex, ey) };
            var cells = Search(sx, sy, gx, gy);
            if (cells.Count == 0) return new List<P2>();
            var pts = new List<P2>(cells.Count);
            foreach (int i in cells) pts.Add(new P2((i % w + 0.5) * TILE, (Math.Floor((double)i / w) + 0.5) * TILE));
            bool reached = cells[cells.Count - 1] == gy * w + gx;
            if (reached && exact) pts[pts.Count - 1] = new P2(tx, ty);
            // String pulling.
            var output = new List<P2>();
            double ax = x, ay = y;
            int ii = 0;
            while (ii < pts.Count)
            {
                int j = pts.Count - 1;
                while (j > ii && !Clear(ax, ay, pts[j].X, pts[j].Y, radius)) j--;
                output.Add(pts[j]);
                ax = pts[j].X; ay = pts[j].Y;
                ii = j + 1;
            }
            return output;
        }
    }
}
