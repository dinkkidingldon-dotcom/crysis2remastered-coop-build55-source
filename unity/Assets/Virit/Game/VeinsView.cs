using System;
using System.Collections.Generic;
using UnityEngine;
using Virit.Core;

namespace Virit.Game
{
    // Virit in the green zones (port of three/veins.js): glowing veins standing out of the ground
    // like roots and clusters of crystal shards on their knots. The Veins shader sinks both back
    // into the ground as a field is mined out and grows them back with it.
    public static class VeinsView
    {
        const double STEP = 0.2;
        static readonly float[] PROFILE = { -1, -0.62f, 0, 0.62f, 1 };
        static readonly float[] LIFT = { -0.25f, 0.72f, 1, 0.72f, -0.25f };

        sealed class Vein { public List<Vector2> Pts; public double W; }

        public static GameObject Build(World world, Ground g, Transform parent, string quality)
        {
            Geometry(world, g, quality, out var k1, out var k2);
            var root = new GameObject("Virit");
            root.transform.SetParent(parent, false);
            if (k1.Count > 0)
            {
                var fieldMat = new Material(Mats.VeinsShader);
                fieldMat.SetColor("_Color", Pal.Hex("#3b0c4c"));
                fieldMat.SetColor("_Glow", new Color(0.62f, 0.17f, 1f));
                fieldMat.SetFloat("_Smooth", 0.76f);
                fieldMat.SetFloat("_Shard", 0);
                var go = MeshKit.Spawn("veins", k1.Build("veins", true, true), fieldMat, root.transform, false);
                go.GetComponent<MeshRenderer>().receiveShadows = true;
            }
            if (k2.Count > 0)
            {
                var shardMat = new Material(Mats.VeinsShader);
                shardMat.SetColor("_Color", Pal.Hex("#7a32b8"));
                shardMat.SetColor("_Glow", new Color(0.66f, 0.24f, 1f));
                shardMat.SetFloat("_Smooth", 0.88f);
                shardMat.SetFloat("_Shard", 1);
                MeshKit.Spawn("crystals", k2.Build("crystals", true), shardMat, root.transform, quality != "low");
            }
            return root;
        }

        // vein ridges (k1) and crystal clusters (k2) over the green zones
        public static void Geometry(World world, Ground g, string quality, out MeshKit k1, out MeshKit k2)
        {
            var map = world.Map; int n = map.W;
            var rand = new Mulberry32(map.Seed ^ 0xc0ffeeu);
            bool InField(double X, double Z)
            {
                int x = (int)Math.Floor(X), z = (int)Math.Floor(Z);
                return map.Inside(x, z) && map.FieldId[z * n + x] >= 0;
            }
            bool Deep(double X, double Z) => InField(X, Z) && InField(X + 0.4, Z) && InField(X - 0.4, Z) && InField(X, Z + 0.4) && InField(X, Z - 0.4);
            var veins = new List<Vein>();
            var knots = new List<Vector2>();
            void Grow(double X, double Z, double a, double w, int len, int depth)
            {
                var pts = new List<Vector2> { new Vector2((float)X, (float)Z) };
                for (int i = 0; i < len; i++)
                {
                    bool ok = false;
                    for (int tr = 0; tr < 7 && !ok; tr++)
                    {
                        double na = a + (rand.Next() - 0.5) * (0.6 + tr * 0.9);
                        double nx = X + Math.Cos(na) * STEP, nz = Z + Math.Sin(na) * STEP;
                        if (Deep(nx, nz)) { X = nx; Z = nz; a = na; ok = true; }
                    }
                    if (!ok) break;
                    pts.Add(new Vector2((float)X, (float)Z));
                    if (depth < 2 && i > 2 && rand.Next() < 0.07)
                    {
                        knots.Add(new Vector2((float)X, (float)Z));
                        Grow(X, Z, a + (rand.Next() < 0.5 ? 1 : -1) * (0.6 + rand.Next() * 0.7), w * 0.65, (int)Math.Floor(len * 0.55), depth + 1);
                    }
                }
                if (pts.Count >= 4) { veins.Add(new Vein { Pts = pts, W = w }); knots.Add(pts[pts.Count - 1]); }
            }
            double dense = quality == "low" ? 0.5 : 1;
            foreach (var f in world.Fields)
            {
                if (f.Tiles.Count == 0) continue;
                int count = Math.Max(2, (int)Math.Floor(f.Tiles.Count / 5.0 * dense + 0.5));
                for (int k = 0; k < count; k++)
                {
                    int t = f.Tiles[(int)Math.Floor(rand.Next() * f.Tiles.Count)];
                    double X = t % n + 0.2 + rand.Next() * 0.6, Z = t / n + 0.2 + rand.Next() * 0.6;
                    if (!Deep(X, Z)) continue;
                    knots.Add(new Vector2((float)X, (float)Z));
                    Grow(X, Z, rand.Next() * Math.PI * 2, 0.07 + rand.Next() * 0.06, 14 + (int)Math.Floor(rand.Next() * 20), 0);
                }
            }

            // vein ridges
            k1 = new MeshKit();
            var col = Pal.V(Color.white);
            foreach (var v in veins)
            {
                var pts = v.Pts; int N = pts.Count, S = PROFILE.Length, b0 = k1.Count;
                double dist = rand.Next() * 10;
                for (int i = 0; i < N; i++)
                {
                    var p = pts[i]; var a = pts[Math.Max(0, i - 1)]; var b = pts[Math.Min(N - 1, i + 1)];
                    var tng = (b - a); float tl = tng.magnitude; if (tl < 1e-6f) tl = 1; tng /= tl;
                    if (i > 0) dist += (p - pts[i - 1]).magnitude;
                    double tt = i / (double)(N - 1);
                    double taper = Math.Pow(Math.Sin(Math.PI * Math.Min(1, 0.08 + tt * 0.92)), 0.55) * (0.85 + 0.3 * Math.Sin(dist * 5.3 + v.W * 40));
                    float hw = (float)(v.W * taper), hh = (float)(v.W * 0.95 * taper);
                    for (int j = 0; j < S; j++)
                    {
                        float x = p.x - tng.y * PROFILE[j] * hw, z = p.y + tng.x * PROFILE[j] * hw;
                        float lift = LIFT[j] * hh;
                        k1.CurUv0 = new Vector4((float)dist, Mathf.Max(0, lift), 1 - Mathf.Abs(PROFILE[j]), 0);
                        k1.Vert(new Vector3(x, g.HeightAt(x, z) + lift - 0.012f, z), Vector3.up, col);
                    }
                }
                for (int i = 0; i < N - 1; i++)
                    for (int j = 0; j < S - 1; j++)
                    {
                        int a = b0 + i * S + j, b = a + S;
                        // wound so the ridge faces up whichever way the vein runs
                        var pa = k1.Pos[a]; var pb = k1.Pos[b]; var pc = k1.Pos[a + 1];
                        if (Vector3.Cross(pb - pa, pc - pa).y > 0) { k1.Tri(a, b, a + 1); k1.Tri(a + 1, b, b + 1); }
                        else { k1.Tri(a, a + 1, b); k1.Tri(a + 1, b + 1, b); }
                    }
            }
            // crystal clusters on the knots
            k2 = new MeshKit();
            foreach (var kn in knots)
            {
                if (rand.Next() > 0.55) continue;
                int cnt = 2 + (int)Math.Floor(rand.Next() * 4);
                double big = 0.7 + rand.Next() * 0.6;
                for (int i = 0; i < cnt; i++)
                {
                    double a = rand.Next() * Math.PI * 2, r = i > 0 ? 0.04 + rand.Next() * 0.1 : 0;
                    float x = kn.x + (float)(Math.Cos(a) * r), z = kn.y + (float)(Math.Sin(a) * r);
                    if (!Deep(x, z)) continue;
                    double lean = i > 0 ? 0.25 + rand.Next() * 0.45 : rand.Next() * 0.2;
                    double spin = rand.Next() * Math.PI;
                    double hgt = (i > 0 ? 0.14 + rand.Next() * 0.2 : 0.3 + rand.Next() * 0.18) * big, rad = hgt * (0.14 + rand.Next() * 0.06);
                    var basePt = new Vector3(x, g.HeightAt(x, z) - 0.03f, z);
                    var rot = Pal.Euler((float)(Math.Sin(a) * lean), (float)spin, (float)(-Math.Cos(a) * lean));
                    Shard(k2, basePt, rot, (float)rad, (float)hgt, new Vector3(kn.x, basePt.y, kn.y));
                }
            }
        }

        // a hexagonal crystal: a prism with a pointed top, flat-shaded; uv0.y = height fraction,
        // uv1 = the cluster's base point the shader shrinks it towards
        static void Shard(MeshKit k, Vector3 at, Quaternion rot, float rad, float hgt, Vector3 cluster)
        {
            k.CurUv1 = new Vector4(cluster.x, cluster.y, cluster.z, 0);
            const int S = 6;
            Vector3 P(float r, float a, float y) => at + rot * new Vector3(Mathf.Cos(a) * r * rad, y * hgt, Mathf.Sin(a) * r * rad);
            var col = Pal.V(Color.white);
            for (int s = 0; s < S; s++)
            {
                float a0 = s * Mathf.PI * 2 / S, a1 = (s + 1) * Mathf.PI * 2 / S;
                Vector3 b0 = P(1, a0, 0), b1 = P(1, a1, 0), m0 = P(0.62f, a0, 0.72f), m1 = P(0.62f, a1, 0.72f), tip = P(0, 0, 1);
                var n = Vector3.Cross(b1 - b0, m0 - b0).normalized;
                var outward = ((b0 + b1) * 0.5f - at); outward.y = 0;
                if (Vector3.Dot(n, outward) < 0) n = -n;
                k.CurUv0 = new Vector4(0, 0, 0, 0); int i0 = k.Vert(b0, n, col), i1 = k.Vert(b1, n, col);
                k.CurUv0 = new Vector4(0, 0.72f, 0, 0); int i2 = k.Vert(m1, n, col), i3 = k.Vert(m0, n, col);
                if (Vector3.Dot(Vector3.Cross(b1 - b0, m1 - b0), n) > 0) { k.Tri(i0, i1, i2); k.Tri(i0, i2, i3); } else { k.Tri(i0, i2, i1); k.Tri(i0, i3, i2); }
                var n2 = Vector3.Cross(m1 - m0, tip - m0).normalized;
                if (Vector3.Dot(n2, outward + Vector3.up * 0.3f) < 0) n2 = -n2;
                k.CurUv0 = new Vector4(0, 0.72f, 0, 0); int j0 = k.Vert(m0, n2, col), j1 = k.Vert(m1, n2, col);
                k.CurUv0 = new Vector4(0, 1, 0, 0); int j2 = k.Vert(tip, n2, col);
                if (Vector3.Dot(Vector3.Cross(m1 - m0, tip - m0), n2) > 0) k.Tri(j0, j1, j2); else k.Tri(j0, j2, j1);
            }
            k.CurUv0 = Vector4.zero; k.CurUv1 = Vector4.zero;
        }
    }
}
