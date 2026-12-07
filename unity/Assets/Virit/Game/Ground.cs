using System;
using System.Collections.Generic;
using UnityEngine;
using Virit.Core;

namespace Virit.Game
{
    // The city on its relief (port of three/terrain.js): heights over the playable map plus a
    // border of scenery, green zones swollen into mounds, building lots cut into level terraces;
    // a painted ground texture (asphalt, pavement, dirt, grass, scorch); water; and the textures
    // that follow the simulation (fog of war, virit left in the fields).
    // Unity space: X = x / TILE, Z = y / TILE (tiles), Y = height in tiles.
    public sealed class Ground
    {
        public const int BORDER = 9;
        const int PX = 8;   // ground texture pixels per tile
        enum G : byte { None, Road, Pave, Lot, Base, Park, Building }

        static readonly Color GRASS = Pal.Hex("#4f6e2e"), LUSH = Pal.Hex("#3f6a28"), DIRT = Pal.Hex("#6f604a"),
            ASPHALT = Pal.Hex("#3b3b3e"), PAVE = Pal.Hex("#77746d"), SCORCHED = Pal.Hex("#3c3530");

        public readonly World World;
        public readonly GameMap Map;
        public readonly Relief Relief;
        public readonly int RES, W, H, GW, GH;
        public readonly float[] Hgt;
        public readonly List<Structure> Outer;
        public readonly float MinH, MaxH;
        public readonly bool HasWater;
        public readonly float WaterLevel;
        readonly G[] kind;
        readonly float[] green;
        readonly Noise noise;
        readonly StreetPlan plan;

        public Texture2D GroundTex, FogTex, FieldTex;
        public GameObject Root;
        Color32[] fogPx, fieldPx;
        float[] fogCur;
        int fieldVer = -1;
        float[] webCur;

        public Ground(World world, int res)
        {
            World = world;
            Map = world.Map;
            RES = res;
            Relief = new Relief(Map);
            noise = new Noise(new Mulberry32(Map.Seed ^ 0x51ed27u));
            W = Map.W + BORDER * 2; H = Map.H + BORDER * 2;
            plan = new StreetPlan(Map.W);
            Outer = MapGen.BorderStructures(Map, BORDER);
            kind = new G[W * H];
            green = new float[W * H];
            for (int y = 0; y < H; y++)
                for (int x = 0; x < W; x++)
                {
                    int i = y * W + x, mx = x - BORDER, my = y - BORDER;
                    bool street = plan.At(mx) || plan.At(my);
                    if (Map.Inside(mx, my))
                    {
                        int j = my * Map.W + mx;
                        byte t = Map.Terrain[j];
                        if (Map.FieldId[j] >= 0) { kind[i] = G.Park; green[i] = 1; }
                        else if (t == T.ROAD) kind[i] = G.Road;
                        else if (t == T.PAVE) kind[i] = G.Pave;
                        else if (t == T.BUILDING) kind[i] = G.Building;
                        else if (t == T.LOT) kind[i] = G.Lot;
                        else kind[i] = street ? G.Road : G.Base;
                        if (t == T.GROUND && Map.FieldId[j] < 0) kind[i] = G.Base;
                    }
                    else kind[i] = street ? G.Road : G.Pave;
                }
            var structs = new List<Structure>(Map.Structures);
            structs.AddRange(Outer);
            foreach (var s in structs)
                for (int y = s.Y0; y <= s.Y1; y++)
                    for (int x = s.X0; x <= s.X1; x++)
                    {
                        int gx = x + BORDER, gy = y + BORDER;
                        if (gx >= 0 && gy >= 0 && gx < W && gy < H) kind[gy * W + gx] = G.Building;
                    }
            Blur(green, W, H, 1);

            // height samples on the corners of a RES-per-tile grid
            GW = W * RES + 1; GH = H * RES + 1;
            Hgt = new float[GW * GH];
            double? water = Relief.Water;
            for (int gy = 0; gy < GH; gy++)
                for (int gx = 0; gx < GW; gx++)
                {
                    double fx = gx / (double)RES, fy = gy / (double)RES, X = fx - BORDER, Z = fy - BORDER;
                    double h = Relief.Height(X, Z);
                    double g = Sample(green, fx, fy);
                    if (g > 0.01)
                    {
                        double m = JsMath.Smoothstep(0.1, 0.85, g);
                        h += m * (0.12 + 0.3 * JsMath.Smoothstep(0.35, 0.75, noise.Fbm(X * 0.55 + 3, Z * 0.55 - 8, 3)));
                        if (water.HasValue) h = Math.Max(h, h + (water.Value + 0.12 - h) * m);
                    }
                    Hgt[gy * GW + gx] = (float)h;
                }
            // every building stands on a level terrace cut into the slope
            var wBest = new float[GW * GH];
            var lBest = new float[GW * GH];
            foreach (var s in structs)
            {
                int ax = (s.X0 + BORDER) * RES, bx = (s.X1 + 1 + BORDER) * RES, az = (s.Y0 + BORDER) * RES, bz = (s.Y1 + 1 + BORDER) * RES;
                if (bx < 0 || bz < 0 || ax >= GW || az >= GH) continue;
                double sum = 0, lo = double.PositiveInfinity; int cnt = 0;
                for (int gy = Math.Max(0, az); gy <= Math.Min(GH - 1, bz); gy++)
                    for (int gx = Math.Max(0, ax); gx <= Math.Min(GW - 1, bx); gx++)
                    {
                        double v = Hgt[gy * GW + gx]; sum += v; cnt++; lo = Math.Min(lo, v);
                    }
                if (cnt == 0) continue;
                float level = (float)((sum / cnt) * 0.6 + lo * 0.4);
                int m = RES;
                for (int gy = Math.Max(0, az - m); gy <= Math.Min(GH - 1, bz + m); gy++)
                    for (int gx = Math.Max(0, ax - m); gx <= Math.Min(GW - 1, bx + m); gx++)
                    {
                        double dx = Math.Max(Math.Max(ax - gx, 0), gx - bx) / (double)RES, dz = Math.Max(Math.Max(az - gy, 0), gy - bz) / (double)RES;
                        float w = (float)(1 - JsMath.Smoothstep(0, 1, Math.Sqrt(dx * dx + dz * dz)));
                        int i = gy * GW + gx;
                        if (w > wBest[i]) { wBest[i] = w; lBest[i] = level; }
                    }
            }
            float minH = float.PositiveInfinity, maxH = float.NegativeInfinity;
            for (int i = 0; i < Hgt.Length; i++)
            {
                if (wBest[i] > 0) Hgt[i] += (lBest[i] - Hgt[i]) * wBest[i];
                minH = Math.Min(minH, Hgt[i]); maxH = Math.Max(maxH, Hgt[i]);
            }
            MinH = minH; MaxH = maxH;
            WaterLevel = water.HasValue ? (float)water.Value : -99;
            HasWater = water.HasValue && minH < WaterLevel - 0.02f;
        }

        static void Blur(float[] a, int w, int h, int passes)
        {
            var b = new float[a.Length];
            for (int p = 0; p < passes; p++)
            {
                for (int y = 0; y < h; y++)
                    for (int x = 0; x < w; x++)
                    {
                        int i = y * w + x;
                        b[i] = (a[i - (x > 0 ? 1 : 0)] + a[i] + a[i + (x < w - 1 ? 1 : 0)]) / 3;
                    }
                for (int y = 0; y < h; y++)
                    for (int x = 0; x < w; x++)
                    {
                        int i = y * w + x;
                        a[i] = (b[i - (y > 0 ? w : 0)] + b[i] + b[i + (y < h - 1 ? w : 0)]) / 3;
                    }
            }
        }

        double Sample(float[] f, double fx, double fy)
        {
            fx = JsMath.Clamp(fx - 0.5, 0, W - 1.001); fy = JsMath.Clamp(fy - 0.5, 0, H - 1.001);
            int x0 = (int)Math.Floor(fx), y0 = (int)Math.Floor(fy);
            double ax = fx - x0, ay = fy - y0;
            int i = y0 * W + x0;
            return f[i] * (1 - ax) * (1 - ay) + f[i + 1] * ax * (1 - ay) + f[i + W] * (1 - ax) * ay + f[i + W + 1] * ax * ay;
        }

        G KindAt(double X, double Z)
        {
            int x = (int)Math.Floor(X) + BORDER, y = (int)Math.Floor(Z) + BORDER;
            return x < 0 || y < 0 || x >= W || y >= H ? G.Pave : kind[y * W + x];
        }

        // height at a point in tiles (playable area origin at 0,0)
        public float HeightAt(float X, float Z)
        {
            float gx = Mathf.Clamp((X + BORDER) * RES, 0, GW - 1.001f), gy = Mathf.Clamp((Z + BORDER) * RES, 0, GH - 1.001f);
            int x0 = (int)gx, y0 = (int)gy;
            float ax = gx - x0, ay = gy - y0;
            int i = y0 * GW + x0;
            return Hgt[i] * (1 - ax) * (1 - ay) + Hgt[i + 1] * ax * (1 - ay) + Hgt[i + GW] * (1 - ax) * ay + Hgt[i + GW + 1] * ax * ay;
        }

        // height under a simulation point (pixels)
        public float HeightPx(double x, double y) => HeightAt((float)(x / Config.TILE), (float)(y / Config.TILE));

        public Vector3 Pos(double x, double y, float lift = 0) =>
            new Vector3((float)(x / Config.TILE), HeightPx(x, y) + lift, (float)(y / Config.TILE));

        public float SlopeAt(float X, float Z)
        {
            const float e = 0.35f;
            float dx = HeightAt(X + e, Z) - HeightAt(X - e, Z), dz = HeightAt(X, Z + e) - HeightAt(X, Z - e);
            return Mathf.Sqrt(dx * dx + dz * dz) / (2 * e);
        }

        public Vector3 NormalAt(float X, float Z)
        {
            const float e = 0.4f;
            float dx = HeightAt(X + e, Z) - HeightAt(X - e, Z), dz = HeightAt(X, Z + e) - HeightAt(X, Z - e);
            return new Vector3(-dx / (2 * e), 1, -dz / (2 * e)).normalized;
        }

        // ground mix at a point of the extended grid: dirt, asphalt, pavement, burnt; grass the rest
        void MixAt(double fx, double fy, out double d, out double a, out double p, out double b)
        {
            double X = fx - BORDER, Z = fy - BORDER;
            var k = KindAt(X, Z);
            var land = Relief.Land;
            double n1 = noise.Fbm(fx * 0.12, fy * 0.12, 4), n2 = noise.Fbm(fx * 0.5 + 9, fy * 0.5, 3), n3 = noise.Fbm(fx * 1.7 + 3, fy * 1.7 + 5, 2);
            double grn = land.Green, ash = land.Ash;
            d = 0; a = 0; p = 0;
            if (k == G.Road) { a = 1; d = JsMath.Smoothstep(0.66, 0.8, n3) * 0.5; }
            else if (k == G.Pave || k == G.Building) { p = 1; d = JsMath.Smoothstep(0.68, 0.82, n3) * 0.6; }
            else if (k == G.Lot)
            {
                d = (0.55 + 0.4 * JsMath.Smoothstep(0.35, 0.6, n2)) * (1 - grn * 0.55 * JsMath.Smoothstep(0.3, 0.6, n1));
                p = JsMath.Smoothstep(0.62, 0.75, n3) * 0.4;
            }
            else if (k == G.Base)
            {
                bool street = plan.At((int)Math.Floor(X)) || plan.At((int)Math.Floor(Z));
                d = 0.25 + 0.55 * JsMath.Smoothstep(0.45, 0.7, n2);
                if (street) a = 1 - d; else p = 1 - d;
            }
            else d = JsMath.Smoothstep(0.9, 0.35, Sample(green, fx, fy)) * 0.55 + JsMath.Smoothstep(0.62, 0.78, n2) * 0.25;
            double slope = SlopeAt((float)X, (float)Z);
            double steep = JsMath.Smoothstep(0.32, 0.75, slope) * (k == G.Road ? 0.35 : k == G.Pave ? 0.6 : 0.9);
            if (steep > 0) { a *= 1 - steep; p *= 1 - steep; d = d + (1 - d) * steep * (0.55 + 0.45 * n3); }
            if (Relief.Water.HasValue && k != G.Road)
            {
                double wl = Relief.Water.Value;
                double wet = 1 - JsMath.Smoothstep(wl - 0.02, wl + 0.18, HeightAt((float)X, (float)Z));
                a *= 1 - wet; p *= 1 - wet; d = d + (1 - d) * wet * 0.85;
            }
            double war = JsMath.Smoothstep(0.7 - ash * 0.16, 0.82 - ash * 0.12, noise.Fbm(fx * 0.31 + 17, fy * 0.31 + 4, 3));
            b = war * (k == G.Park ? 0.4 : 0.75);
            Relief.CraterAt(X, Z, out double cr);
            if (cr > 0) { b = Math.Max(b, cr * (0.55 + 0.3 * n3)); d = Math.Max(d, cr * 0.6); a *= 1 - cr; p *= 1 - cr; }
            double s = d + a + p;
            if (s > 1) { d /= s; a /= s; p /= s; }
            double keep = 1 - b;
            d *= keep; a *= keep; p *= keep;
        }

        // the painted ground over the extended area (also the minimap picture)
        Texture2D BuildTexture(int maxSide)
        {
            var outPx = PaintGround(maxSide, out int tw, out int th);
            var tex = new Texture2D(tw, th, TextureFormat.RGBA32, true) { name = "virit-ground", wrapMode = TextureWrapMode.Clamp, filterMode = FilterMode.Trilinear, anisoLevel = 8 };
            tex.SetPixels32(outPx);
            tex.Apply(true, false);
            return tex;
        }

        public Color32[] PaintGround(int maxSide, out int tw, out int th)
        {
            int px = PX;
            while (W * px > maxSide && px > 2) px /= 2;
            tw = W * px; th = H * px;
            const int CR = 4;
            int CW = W * CR + 1, CH = H * CR + 1;
            var grid = new Color[CW * CH];
            for (int cy = 0; cy < CH; cy++)
                for (int cx = 0; cx < CW; cx++)
                {
                    double fx = cx / (double)CR, fy = cy / (double)CR;
                    MixAt(fx, fy, out double dd, out double aa, out double pp, out double bb);
                    float gg = (float)Math.Max(0, 1 - dd - aa - pp - bb);
                    float n = (float)noise.Fbm(fx * 0.4, fy * 0.4, 2);
                    var g = Color.Lerp(GRASS, LUSH, n);
                    float X = (float)fx - BORDER, Z = (float)fy - BORDER;
                    float hx = HeightAt(X + 0.5f, Z) - HeightAt(X - 0.5f, Z), hz = HeightAt(X, Z + 0.5f) - HeightAt(X, Z - 0.5f);
                    // light from the north-west so the relief reads on the minimap too
                    float shade = Mathf.Clamp(1 - (hx + hz) * 0.25f, 0.82f, 1.15f);
                    grid[cy * CW + cx] = (g * gg + DIRT * (float)dd + ASPHALT * (float)aa + PAVE * (float)pp + SCORCHED * (float)bb) * shade;
                }
            var rnd = new Mulberry32(1234u);
            var outPx = new Color32[tw * th];
            for (int py = 0; py < th; py++)
            {
                float gy = (py + 0.5f) / px * CR; int y0 = Math.Min(CH - 2, (int)gy); float ay = gy - y0;
                for (int pxx = 0; pxx < tw; pxx++)
                {
                    float gx = (pxx + 0.5f) / px * CR; int x0 = Math.Min(CW - 2, (int)gx); float ax = gx - x0;
                    int i00 = y0 * CW + x0;
                    var c = grid[i00] * (1 - ax) * (1 - ay) + grid[i00 + 1] * ax * (1 - ay) + grid[i00 + CW] * (1 - ax) * ay + grid[i00 + CW + 1] * ax * ay;
                    float k = 0.92f + (float)rnd.Next() * 0.16f;
                    var mx = (pxx / px) ; var my = (py / px);
                    if (kind[my * W + mx] == G.Building) k *= 0.6f;
                    outPx[py * tw + pxx] = new Color(c.r * k, c.g * k, c.b * k, 1);
                }
            }
            return outPx;
        }

        public void Build(Transform parent, string quality)
        {
            Root = new GameObject("Ground");
            Root.transform.SetParent(parent, false);
            int texMax = quality == "ultra" ? 4096 : quality == "high" ? 2048 : quality == "medium" ? 1024 : 512;
            GroundTex = BuildTexture(texMax);

            // the height grid as a mesh, uv over the extended area
            var mesh = new Mesh { name = "ground" };
            mesh.indexFormat = UnityEngine.Rendering.IndexFormat.UInt32;
            var pos = new Vector3[GW * GH];
            var uv = new Vector2[GW * GH];
            var col = new Color32[GW * GH];
            var white = new Color32(255, 255, 255, 0);
            for (int gy = 0; gy < GH; gy++)
                for (int gx = 0; gx < GW; gx++)
                {
                    int i = gy * GW + gx;
                    pos[i] = new Vector3(gx / (float)RES - BORDER, Hgt[i], gy / (float)RES - BORDER);
                    uv[i] = new Vector2(gx / (float)(GW - 1), gy / (float)(GH - 1));
                    col[i] = white;
                }
            var tri = new int[(GW - 1) * (GH - 1) * 6];
            int t = 0;
            for (int gy = 0; gy < GH - 1; gy++)
                for (int gx = 0; gx < GW - 1; gx++)
                {
                    int a = gy * GW + gx, b = a + 1, c = a + GW, d = c + 1;
                    // clockwise seen from above (+Y) in Unity's left-handed space
                    tri[t++] = a; tri[t++] = c; tri[t++] = b;
                    tri[t++] = b; tri[t++] = c; tri[t++] = d;
                }
            mesh.vertices = pos;
            mesh.uv = uv;
            mesh.colors32 = col;
            mesh.triangles = tri;
            mesh.RecalculateNormals();
            mesh.RecalculateBounds();
            var mat = Mats.World(GroundTex);
            mat.SetFloat("_Smooth", 0.08f);
            var go = MeshKit.Spawn("terrain", mesh, mat, Root.transform, false);
            go.GetComponent<MeshRenderer>().receiveShadows = true;

            if (HasWater)
            {
                var wm = new Mesh { name = "water" };
                float x0 = -BORDER, z0 = -BORDER, x1 = Map.W + BORDER, z1 = Map.H + BORDER, y = WaterLevel;
                wm.vertices = new[] { new Vector3(x0, y, z0), new Vector3(x1, y, z0), new Vector3(x0, y, z1), new Vector3(x1, y, z1) };
                wm.uv = new[] { new Vector2(0, 0), new Vector2(1, 0), new Vector2(0, 1), new Vector2(1, 1) };
                wm.triangles = new[] { 0, 2, 1, 1, 2, 3 };
                wm.RecalculateNormals();
                wm.RecalculateTangents();
                wm.RecalculateBounds();
                var wmat = new Material(Mats.WaterShader);
                bool swamp = Relief.Land.Wet > 0;
                wmat.SetColor("_Color", swamp ? new Color(0.17f, 0.2f, 0.13f, 0.8f) : new Color(0.14f, 0.2f, 0.21f, 0.74f));
                MeshKit.Spawn("water", wm, wmat, Root.transform, false);
            }

            // fog of war and field textures, one texel per tile
            FogTex = new Texture2D(Map.W, Map.H, TextureFormat.RGBA32, false, true) { name = "virit-fog", wrapMode = TextureWrapMode.Clamp, filterMode = FilterMode.Bilinear };
            fogPx = new Color32[Map.W * Map.H];
            fogCur = new float[Map.W * Map.H];
            webCur = new float[Map.W * Map.H];
            FieldTex = new Texture2D(Map.W, Map.H, TextureFormat.RGBA32, false, true) { name = "virit-field", wrapMode = TextureWrapMode.Clamp, filterMode = FilterMode.Bilinear };
            fieldPx = new Color32[Map.W * Map.H];
            UpdateFog(1, true);
            UpdateFields();
            Mats.SetFog(FogTex, FieldTex, Map.W, Map.H);
        }

        // fog of war (R): unexplored dark, explored dim, visible lit, eased so it doesn't pop;
        // the Weave (G) where the viewer has seen it
        public void UpdateFog(float dt, bool snap = false)
        {
            var w = World;
            bool all = w.Viewer < 0;
            float k = snap ? 1 : Mathf.Min(1, dt * 6), kw = snap ? 1 : Mathf.Min(1, dt * 2);
            bool changed = false;
            for (int i = 0; i < fogCur.Length; i++)
            {
                float target = all || w.Visible[i] != 0 ? 1f : w.Explored[i] != 0 ? 0.5f : 0.13f;
                float v = fogCur[i];
                if (Mathf.Abs(target - v) < 0.004f) v = target;
                else v += (target - v) * k;
                fogCur[i] = v;
                float wt = all || w.Explored[i] != 0 ? w.Web[i] : 0;
                float wv = webCur[i];
                if (Mathf.Abs(wt - wv) < 0.004f) wv = wt; else wv += (wt - wv) * kw;
                webCur[i] = wv;
                byte b = (byte)(v * 255), g = (byte)(wv * 255);
                if (fogPx[i].r != b || fogPx[i].g != g || snap) { fogPx[i] = new Color32(b, g, w.Purified[i] != 0 ? (byte)255 : (byte)0, 255); changed = true; }
            }
            if (changed) { FogTex.SetPixels32(fogPx); FogTex.Apply(false); }
        }

        public void UpdateFields()
        {
            var w = World;
            if (fieldVer == w.FieldVersion) return;
            fieldVer = w.FieldVersion;
            for (int i = 0; i < fieldPx.Length; i++)
            {
                bool on = Map.FieldId[i] >= 0;
                byte g = on && w.FieldMax[i] > 0 ? (byte)Mathf.RoundToInt(255 * Mathf.Min(1, w.FieldAmt[i] / w.FieldMax[i])) : (byte)0;
                fieldPx[i] = new Color32(on ? (byte)255 : (byte)0, g, 0, 255);
            }
            FieldTex.SetPixels32(fieldPx);
            FieldTex.Apply(false);
        }

        // ray from the camera to the ground: march through the band of heights, then refine
        public Vector3 Raycast(Ray ray)
        {
            var o = ray.origin; var d = ray.direction;
            if (d.y > -1e-4f)
            {
                float tt = d.y < -1e-6f ? -o.y / d.y : 50;
                return o + d * Mathf.Max(0, tt);
            }
            float F(float s) => o.y + d.y * s - HeightAt(o.x + d.x * s, o.z + d.z * s);
            float a = Mathf.Max(0, (MaxH + 0.1f - o.y) / d.y);
            float end = (MinH - 0.1f - o.y) / d.y;
            for (float s = a + 0.15f; s <= end + 0.15f; s += 0.15f)
            {
                if (F(s) <= 0)
                {
                    float lo = a, hi = s;
                    for (int i = 0; i < 10; i++) { float m = (lo + hi) / 2; if (F(m) > 0) lo = m; else hi = m; }
                    return o + d * hi;
                }
                a = s;
            }
            return o + d * end;
        }

        public void Destroy()
        {
            if (Root) UnityEngine.Object.Destroy(Root);
            if (GroundTex) UnityEngine.Object.Destroy(GroundTex);
            if (FogTex) UnityEngine.Object.Destroy(FogTex);
            if (FieldTex) UnityEngine.Object.Destroy(FieldTex);
        }
    }
}
