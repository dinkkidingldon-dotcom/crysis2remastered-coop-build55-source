using System;
using System.Collections.Generic;
using UnityEngine;
using Virit.Core;

namespace Virit.Game
{
    // Ruined city blocks (port of three/city.js): every building on the map and the scenery past
    // its edge is extruded from a coarse grid of column heights. Intact blocks are flat-topped,
    // damaged ones lose a corner, gutted ones have a jagged skyline, rubble heaps are low mounds.
    // Facades get window bands per storey through vertex colours; pieces merge per chunk.
    public static class CityView
    {
        public const float FLOOR_H = 0.6f;
        const float CELL = 0.5f;
        const int CHUNK = 12;
        const float INSET = 0.05f;

        static readonly Color[] WALL = { Pal.Hex("#8a8680"), Pal.Hex("#8c5a46"), Pal.Hex("#a39268") };
        static readonly Color WINDOW = Pal.Hex("#1d2024"), SOOT = Pal.Hex("#3a3533"), ROOF = Pal.Hex("#5d5a56"),
            BURNT = Pal.Hex("#2f2b29"), RUBBLE = Pal.Hex("#7a746b");

        static float[] Columns(Structure s, Mulberry32 rnd, out int nx, out int nz, out float H)
        {
            nx = (int)Math.Floor((s.X1 - s.X0 + 1) / CELL + 0.5); nz = (int)Math.Floor((s.Y1 - s.Y0 + 1) / CELL + 0.5);
            H = s.Floors * FLOOR_H;
            var h = new float[nx * nz];
            if (s.Ruin == 0) { for (int i = 0; i < h.Length; i++) h[i] = H; }
            else if (s.Ruin == 1)
            {
                int ci = rnd.Next() < 0.5 ? 0 : nx - 1, cj = rnd.Next() < 0.5 ? 0 : nz - 1;
                double r = Math.Max(nx, nz) * (0.55 + rnd.Next() * 0.5);
                for (int j = 0; j < nz; j++)
                    for (int i = 0; i < nx; i++)
                    {
                        double d = Math.Sqrt((i - ci) * (i - ci) + (j - cj) * (j - cj)) / r;
                        double drop = d < 1 ? (1 - d) * H * (0.5 + rnd.Next() * 0.25) : 0;
                        h[j * nx + i] = (float)Math.Max(FLOOR_H * 0.6, Math.Floor((H - drop) / (FLOOR_H * 0.5) + 0.5) * FLOOR_H * 0.5);
                    }
            }
            else if (s.Ruin == 2)
            {
                var raw = new double[nx * nz];
                for (int i = 0; i < raw.Length; i++) raw[i] = rnd.Next();
                for (int j = 0; j < nz; j++)
                    for (int i = 0; i < nx; i++)
                    {
                        double sum = 0, n = 0;
                        for (int dj = -1; dj <= 1; dj++)
                            for (int di = -1; di <= 1; di++)
                            {
                                int a = i + di, b = j + dj;
                                if (a < 0 || b < 0 || a >= nx || b >= nz) continue;
                                double wgt = di != 0 || dj != 0 ? 1 : 2;
                                sum += raw[b * nx + a] * wgt; n += wgt;
                            }
                        double v = sum / n;
                        h[j * nx + i] = (float)Math.Max(FLOOR_H * 0.5, Math.Floor(H * (0.25 + 0.85 * v) / (FLOOR_H * 0.5) + 0.5) * FLOOR_H * 0.5);
                    }
            }
            else
            {
                for (int j = 0; j < nz; j++)
                    for (int i = 0; i < nx; i++)
                    {
                        double dx = (i + 0.5) / nx - 0.5, dz = (j + 0.5) / nz - 0.5;
                        double d = Math.Sqrt(dx * dx + dz * dz) * 2;
                        h[j * nx + i] = (float)(0.12 + (0.55 - 0.35 * d) * (0.5 + rnd.Next() * 0.6));
                    }
            }
            return h;
        }

        // a facade wall from y0 to y1 between two ground points, split into storeys with a window band
        static void Facade(MeshKit k, Vector3 a, Vector3 b, float y0, float y1, Vector3 n, Color wall, float seed, bool windows)
        {
            if (y1 - y0 < 0.02f) return;
            if (!windows)
            {
                k.Quad(new Vector3(a.x, y0, a.z), new Vector3(b.x, y0, b.z), new Vector3(b.x, y1, b.z), new Vector3(a.x, y1, a.z), n, Pal.V(Color.Lerp(wall, SOOT, 0.55f)));
                return;
            }
            float y = y0;
            int storey = 0;
            while (y < y1 - 0.01f)
            {
                float top = Mathf.Min(y1, y + FLOOR_H);
                float f = (top - y) / FLOOR_H;
                // grime towards the street, a little variation per storey
                float shade = 0.82f + 0.12f * Mathf.Repeat(seed * 7.3f + storey * 0.37f, 1f) + Mathf.Min(0.12f, storey * 0.03f);
                var wc = Pal.V(wall * shade);
                if (f > 0.8f)
                {
                    float wa = y + FLOOR_H * 0.32f, wb = y + FLOOR_H * 0.68f;
                    k.Quad(new Vector3(a.x, y, a.z), new Vector3(b.x, y, b.z), new Vector3(b.x, wa, b.z), new Vector3(a.x, wa, a.z), n, wc);
                    bool lit = Mathf.Repeat(seed * 13.1f + storey * 0.61f, 1f) > 0.86f;
                    var win = Pal.V(lit ? new Color(0.35f, 0.3f, 0.18f) : WINDOW);
                    k.Quad(new Vector3(a.x, wa, a.z), new Vector3(b.x, wa, b.z), new Vector3(b.x, wb, b.z), new Vector3(a.x, wb, a.z), n, win);
                    k.Quad(new Vector3(a.x, wb, a.z), new Vector3(b.x, wb, b.z), new Vector3(b.x, top, b.z), new Vector3(a.x, top, a.z), n, wc);
                }
                else k.Quad(new Vector3(a.x, y, a.z), new Vector3(b.x, y, b.z), new Vector3(b.x, top, b.z), new Vector3(a.x, top, a.z), n, Pal.V(Color.Lerp(wall, SOOT, 0.4f)));
                y = top;
                storey++;
            }
        }

        static void AddStructure(MeshKit k, Structure s, Ground g)
        {
            var rnd = new Mulberry32(s.Seed + 11);
            var h = Columns(s, rnd, out int nx, out int nz, out float H);
            float X0 = s.X0, Z0 = s.Y0;
            float baseY = float.PositiveInfinity;
            baseY = Mathf.Min(baseY, g.HeightAt(s.X0, s.Y0));
            baseY = Mathf.Min(baseY, g.HeightAt(s.X1 + 1, s.Y0));
            baseY = Mathf.Min(baseY, g.HeightAt(s.X0, s.Y1 + 1));
            baseY = Mathf.Min(baseY, g.HeightAt(s.X1 + 1, s.Y1 + 1));
            float Y0 = baseY - 0.1f;
            float seed = (s.Seed % 997) / 997f;
            var wall = WALL[Mathf.Clamp(s.Style, 0, WALL.Length - 1)];
            float hAt(int i, int j) => i < 0 || j < 0 || i >= nx || j >= nz ? -1 : h[j * nx + i];
            if (s.Ruin == 0)
            {
                float xa = X0 + INSET, xb = s.X1 + 1 - INSET, za = Z0 + INSET, zb = s.Y1 + 1 - INSET, yt = Y0 + H;
                k.Quad(new Vector3(xa, yt, za), new Vector3(xa, yt, zb), new Vector3(xb, yt, zb), new Vector3(xb, yt, za), Vector3.up, Pal.V(ROOF));
                Facade(k, new Vector3(xa, 0, zb), new Vector3(xa, 0, za), Y0, yt, Vector3.left, wall, seed, true);
                Facade(k, new Vector3(xb, 0, za), new Vector3(xb, 0, zb), Y0, yt, Vector3.right, wall, seed + 0.3f, true);
                Facade(k, new Vector3(xa, 0, za), new Vector3(xb, 0, za), Y0, yt, Vector3.back, wall, seed + 0.5f, true);
                Facade(k, new Vector3(xb, 0, zb), new Vector3(xa, 0, zb), Y0, yt, Vector3.forward, wall, seed + 0.7f, true);
            }
            else
            {
                for (int j = 0; j < nz; j++)
                    for (int i = 0; i < nx; i++)
                    {
                        float hc = h[j * nx + i];
                        float xa = X0 + i * CELL + (i == 0 ? INSET : 0), xb = X0 + (i + 1) * CELL - (i == nx - 1 ? INSET : 0);
                        float za = Z0 + j * CELL + (j == 0 ? INSET : 0), zb = Z0 + (j + 1) * CELL - (j == nz - 1 ? INSET : 0);
                        float yt = Y0 + hc;
                        bool broken = s.Ruin >= 2 || hc < H - 0.01f;
                        var top = s.Ruin == 3 ? RUBBLE : broken ? Color.Lerp(BURNT, wall, 0.25f) : ROOF;
                        k.Quad(new Vector3(xa, yt, za), new Vector3(xa, yt, zb), new Vector3(xb, yt, zb), new Vector3(xb, yt, za), Vector3.up, Pal.V(top * (0.9f + 0.2f * Mathf.Repeat(i * 0.37f + j * 0.61f + seed, 1f))));
                        void Side(float nh, Vector3 a, Vector3 b, Vector3 n)
                        {
                            float lo = nh < 0 ? Y0 : Y0 + nh;
                            if (lo >= yt) return;
                            bool outer = nh < 0 && s.Ruin != 3;
                            Facade(k, a, b, lo, yt, n, s.Ruin == 3 ? RUBBLE : wall, seed + i * 0.11f + j * 0.07f, outer);
                        }
                        Side(hAt(i - 1, j), new Vector3(xa, 0, zb), new Vector3(xa, 0, za), Vector3.left);
                        Side(hAt(i + 1, j), new Vector3(xb, 0, za), new Vector3(xb, 0, zb), Vector3.right);
                        Side(hAt(i, j - 1), new Vector3(xa, 0, za), new Vector3(xb, 0, za), Vector3.back);
                        Side(hAt(i, j + 1), new Vector3(xb, 0, zb), new Vector3(xa, 0, zb), Vector3.forward);
                    }
            }
            // rooftop clutter on intact roofs
            if (s.Ruin <= 1)
            {
                int n = 1 + (int)Math.Floor(rnd.Next() * 3);
                for (int q = 0; q < n; q++)
                {
                    int i = (int)Math.Floor(rnd.Next() * nx), j = (int)Math.Floor(rnd.Next() * nz);
                    if (h[j * nx + i] < H - 0.01f) continue;
                    float sx = 0.18f + (float)rnd.Next() * 0.3f, sz = 0.18f + (float)rnd.Next() * 0.3f, sy = 0.12f + (float)rnd.Next() * 0.3f;
                    k.Box(new Vector3(X0 + (i + 0.5f) * CELL, Y0 + H, Z0 + (j + 0.5f) * CELL), new Vector3(sx, sy, sz), 0, Pal.V(ROOF * 0.9f), Pal.V(ROOF * 0.75f));
                }
            }
            // fallen chunks around damaged buildings
            if (s.Ruin >= 1)
            {
                int n = s.Ruin == 3 ? 6 : 2 + (int)Math.Floor(rnd.Next() * 4);
                int w = s.X1 - s.X0 + 1, d = s.Y1 - s.Y0 + 1;
                for (int q = 0; q < n; q++)
                {
                    int edge = (int)Math.Floor(rnd.Next() * 4);
                    float t = (float)rnd.Next(), outd = 0.12f + (float)rnd.Next() * 0.4f;
                    float x = edge == 0 ? X0 - outd : edge == 1 ? X0 + w + outd : X0 + t * w;
                    float z = edge == 2 ? Z0 - outd : edge == 3 ? Z0 + d + outd : Z0 + t * d;
                    float sz = 0.12f + (float)rnd.Next() * 0.3f;
                    float yaw = (float)rnd.Next() * Mathf.PI;
                    k.Box(new Vector3(x, g.HeightAt(x, z) - 0.05f, z), new Vector3(sz, sz * 0.6f, sz * 0.8f), yaw, Pal.V(RUBBLE), Pal.V(RUBBLE * 0.8f));
                }
            }
        }

        public static GameObject Build(Ground g, Transform parent)
        {
            var root = new GameObject("City");
            root.transform.SetParent(parent, false);
            var mat = Mats.World();
            mat.SetFloat("_DetailAmt", 0.55f);
            mat.SetFloat("_DetailScale", 1.1f);
            foreach (var kv in Geometry(g))
            {
                if (kv.Value.Count == 0) continue;
                MeshKit.Spawn("chunk" + kv.Key, kv.Value.Build("city" + kv.Key), mat, root.transform, true);
            }
            return root;
        }

        // the ruins merged per chunk of the map
        public static Dictionary<int, MeshKit> Geometry(Ground g)
        {
            var chunks = new Dictionary<int, MeshKit>();
            var all = new List<Structure>(g.Map.Structures);
            all.AddRange(g.Outer);
            foreach (var s in all)
            {
                int cx = (int)Math.Floor((s.X0 + Ground.BORDER) / (double)CHUNK), cz = (int)Math.Floor((s.Y0 + Ground.BORDER) / (double)CHUNK);
                int key = cz * 1000 + cx;
                if (!chunks.TryGetValue(key, out var k)) chunks[key] = k = new MeshKit();
                AddStructure(k, s, g);
            }
            return chunks;
        }
    }
}
