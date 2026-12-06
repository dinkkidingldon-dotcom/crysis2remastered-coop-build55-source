// Relief: the shape of the ground under the city, in tiles (world units, Y up). It is generated
// from the map seed and is symmetric under quarter turns like the map itself, so no start corner
// sits higher than another. The simulation stays on a flat plane; only the renderer reads this.
//
// Every region of the Collapse Belt has its own landscape:
//   hills    rolling hills, the centre on a rise
//   plain    flat ground pitted with big shell craters
//   valley   bases on high ground, a green lowland in the middle
//   ridge    a ring of high ground between the bases and the centre
//   plateau  the city on stepped terraces with embankments between them
//   ford     a shallow river around the centre; the streets wade through it
//   lowland  low ground with flooded hollows
//   swamp    flat, wet, full of pools and hummocks
//   hive     ground swollen into bulges
using System;
using System.Collections.Generic;

namespace Virit.Core
{
    public sealed class LandDef
    {
        public string Id;
        public double Amp, Scale, Centre, Ring, Steps, Bumps, Pools, River, Crater, Ash, Green, Wet;
        public int Craters;
        public double? Water;
    }

    public sealed class Crater
    {
        public double X, Z, R, D;
    }

    public sealed class Relief
    {
        public static readonly Dictionary<string, LandDef> Lands = new Dictionary<string, LandDef>();
        public static readonly List<string> LandIds = new List<string>();
        static void L(LandDef d) { Lands[d.Id] = d; LandIds.Add(d.Id); }
        static Relief()
        {
            L(new LandDef { Id = "hills", Amp = 2.5, Scale = 0.065, Centre = 0.5, Craters = 4, Crater = 1.6 });
            L(new LandDef { Id = "plain", Amp = 0.5, Scale = 0.05, Craters = 14, Crater = 2.2, Ash = 1 });
            L(new LandDef { Id = "valley", Amp = 1.0, Scale = 0.06, Centre = -1.8, Craters = 3, Crater = 1.4, Green = 1 });
            L(new LandDef { Id = "ridge", Amp = 0.9, Scale = 0.07, Ring = 2.4, Craters = 5, Crater = 1.6 });
            L(new LandDef { Id = "plateau", Amp = 2.5, Scale = 0.055, Steps = 0.9, Craters = 4, Crater = 1.5 });
            L(new LandDef { Id = "ford", Amp = 0.45, Scale = 0.05, River = 0.85, Water = -0.25, Craters = 4, Crater = 1.4, Green = 0.5 });
            L(new LandDef { Id = "lowland", Amp = 0.55, Scale = 0.08, Pools = 0.5, Water = -0.2, Craters = 4, Crater = 1.5, Green = 0.6 });
            L(new LandDef { Id = "swamp", Amp = 0.4, Scale = 0.11, Pools = 0.7, Water = -0.12, Bumps = 0.25, Craters = 2, Crater = 1.3, Green = 0.8, Wet = 1 });
            L(new LandDef { Id = "hive", Amp = 1.0, Scale = 0.07, Bumps = 1.1, Craters = 3, Crater = 1.4 });
        }

        // rotate a point k quarter turns about the map centre (same turn as RotTile)
        static void Rot(double X, double Z, int k, int n, out double x, out double z)
        {
            switch (k & 3)
            {
                case 1: x = n - Z; z = X; break;
                case 2: x = n - X; z = n - Z; break;
                case 3: x = Z; z = n - X; break;
                default: x = X; z = Z; break;
            }
        }

        public readonly LandDef Land;
        public readonly double? Water;
        public readonly List<Crater> Craters = new List<Crater>();
        public readonly double BaseLevel;

        readonly GameMap map;
        readonly int n;
        readonly double c;
        readonly Noise noise;
        readonly double hsM, hsSd, bsM, bsSd, psM, psSd;
        readonly Tile[] corners;
        readonly int Rb;
        const int CB = 4;
        readonly int cbw;
        readonly Dictionary<int, List<Crater>> buckets = new Dictionary<int, List<Crater>>();
        readonly double floor;

        delegate double NoiseFn(double x, double z);

        double HillN(double x, double z) => noise.Fbm(x * Land.Scale + 13.1, z * Land.Scale + 7.7, 3);
        double BumpN(double x, double z) => noise.Fbm(x * 0.32 + 41, z * 0.32 - 3, 2);
        double PoolN(double x, double z) => noise.Fbm(x * 0.12 + 91, z * 0.12 + 37, 3);

        // the four rotated copies of a noise, averaged: symmetric, and still noise-like
        double Sym(NoiseFn fn, double X, double Z)
        {
            double s = 0;
            for (int k = 0; k < 4; k++) { Rot(X, Z, k, n, out double x, out double z); s += fn(x, z); }
            return s / 4;
        }

        // normalise the symmetric noise so every landscape gets its amplitude
        void Stat(NoiseFn fn, out double m, out double sd)
        {
            var r = new Mulberry32(99);
            double s = 0, s2 = 0;
            for (int i = 0; i < 400; i++) { double v = Sym(fn, r.Next() * n, r.Next() * n); s += v; s2 += v * v; }
            m = s / 400;
            sd = Math.Sqrt(Math.Max(1e-6, s2 / 400 - m * m));
        }

        public Relief(GameMap map)
        {
            this.map = map;
            n = map.W; c = n / 2.0;
            Land = Lands.TryGetValue(map.Land ?? "hills", out var ld) ? ld : Lands["hills"];
            var rand = new Mulberry32(unchecked((int)(map.Seed == 0 ? 1u : map.Seed)) ^ 0x7e11ef);
            noise = new Noise(rand);
            Stat(HillN, out hsM, out hsSd);
            if (Land.Bumps != 0) Stat(BumpN, out bsM, out bsSd);
            if (Land.Pools != 0) Stat(PoolN, out psM, out psSd);
            Water = Land.Water;

            // base squares are levelled (and kept dry) so buildings stand flat
            corners = map.Corners ?? new Tile[0];
            Rb = map.BaseR != 0 ? map.BaseR : JsMath.RoundInt(n * 0.14);
            BaseLevel = corners.Length > 0 ? Math.Max(Raw(corners[0].X + 0.5, corners[0].Y + 0.5), Water.HasValue ? Water.Value + 0.3 : double.NegativeInfinity) : 0;

            // shell craters: placed in one quarter, copied to the other three
            for (int tries = 0; Craters.Count < Land.Craters * 4 && tries < 2000; tries++)
            {
                double R = Land.Crater * (0.5 + rand.Next() * 0.6);
                double X = 1 + rand.Next() * (n - 2), Z = 1 + rand.Next() * (n - 2);
                if (NearBase(X, Z, R)) continue;
                bool bad = false;
                for (int y = (int)Math.Floor(Z - R); y <= (int)Math.Floor(Z + R) && !bad; y++)
                    for (int x = (int)Math.Floor(X - R); x <= (int)Math.Floor(X + R) && !bad; x++)
                    {
                        if (JsMath.Hypot(x + 0.5 - X, y + 0.5 - Z) > R + 0.3) continue;
                        if (Blocked(x, y) || (R > 1.7 && IsRoad(x, y))) bad = true;
                    }
                if (bad) continue;
                var cand = new Crater[4];
                for (int k = 0; k < 4; k++) { Rot(X, Z, k, n, out double cx, out double cz); cand[k] = new Crater { X = cx, Z = cz, R = R, D = R * 0.3 }; }
                bool overlap = false;
                foreach (var a in cand) foreach (var b in Craters) if (JsMath.Hypot(a.X - b.X, a.Z - b.Z) < a.R + b.R + 0.5) overlap = true;
                if (overlap) continue;
                if (JsMath.Hypot(X - c, Z - c) < R + 0.5) continue;
                Craters.AddRange(cand);
            }
            // bucket the craters for quick lookups
            cbw = (int)Math.Ceiling(n / (double)CB) + 1;
            foreach (var cr in Craters)
            {
                for (int by = (int)Math.Floor((cr.Z - cr.R * 1.6) / CB); by <= (int)Math.Floor((cr.Z + cr.R * 1.6) / CB); by++)
                    for (int bx = (int)Math.Floor((cr.X - cr.R * 1.6) / CB); bx <= (int)Math.Floor((cr.X + cr.R * 1.6) / CB); bx++)
                    {
                        int key = by * cbw + bx;
                        if (!buckets.TryGetValue(key, out var list)) buckets[key] = list = new List<Crater>();
                        list.Add(cr);
                    }
            }
            // water stays shallow: units wade through it, so pool and river beds level out at a ford's depth
            floor = Water.HasValue ? Water.Value - 0.2 : double.NegativeInfinity;
        }

        bool IsRoad(int x, int y) => map.Inside(x, y) && map.Terrain[y * n + x] == T.ROAD;
        bool Blocked(int x, int y) => !map.Inside(x, y) || map.Terrain[y * n + x] == T.BUILDING || map.FieldId[y * n + x] >= 0;
        bool NearBase(double X, double Z, double R)
        {
            foreach (var cc in corners) if (JsMath.Hypot(X - cc.X - 0.5, Z - cc.Y - 0.5) < Rb + R + 1) return true;
            return false;
        }

        // shape of the land before the bases are levelled
        public double Raw(double X, double Z)
        {
            double u = (X - c) / c, v = (Z - c) / c, r = JsMath.Hypot(u, v);
            double h = ((Sym(HillN, X, Z) - hsM) / hsSd) * Land.Amp * 0.45;
            if (Land.Centre != 0) h += Land.Centre * (1 - JsMath.Smoothstep(0.0, 0.62, r));
            if (Land.Ring != 0) { double q = (r - 0.58) / 0.17; h += Land.Ring * Math.Exp(-(q * q)); }
            if (Land.Steps != 0)
            {
                // terraces: flat shelves joined by short embankments
                double s = h / Land.Steps, f = Math.Floor(s), t = s - f;
                h = (f + JsMath.Smoothstep(0.62, 0.95, t)) * Land.Steps;
            }
            if (Land.Bumps != 0)
            {
                double b = (Sym(BumpN, X, Z) - bsM) / bsSd;
                h += Math.Pow(Math.Max(0, b), 1.6) * Land.Bumps * 0.5;
            }
            if (Land.Pools != 0)
            {
                // hollows dip under the water line, the rest stays dry
                double p = (Sym(PoolN, X, Z) - psM) / psSd;
                h -= JsMath.Smoothstep(0.2, 1.3, p) * Land.Pools;
            }
            if (Land.River != 0) { double q = (r - 0.47) / 0.075; h -= Land.River * Math.Exp(-(q * q)); }
            return h;
        }

        public double Levelled(double X, double Z)
        {
            double h = Raw(X, Z), w = 0;
            foreach (var cc in corners)
            {
                double d = JsMath.Hypot(X - cc.X - 0.5, Z - cc.Y - 0.5);
                w = Math.Max(w, 1 - JsMath.Smoothstep(Rb - 0.5, Rb + 4, d));
            }
            return h + (BaseLevel - h) * w;
        }

        // depth change and how much of a crater the point is in (0..1, for the ground texture)
        public double CraterAt(double X, double Z, out double k)
        {
            double dh = 0;
            k = 0;
            if (!buckets.TryGetValue((int)Math.Floor(Z / CB) * cbw + (int)Math.Floor(X / CB), out var list)) return 0;
            foreach (var cr in list)
            {
                double r = JsMath.Hypot(X - cr.X, Z - cr.Z) / cr.R;
                if (r > 1.6) continue;
                // a bowl with a raised, soft rim
                if (r < 1) dh += -cr.D * Math.Pow(1 - r * r, 1.2);
                double q = (r - 1.0) / 0.28;
                dh += cr.D * 0.42 * Math.Exp(-(q * q));
                k = Math.Max(k, 1 - JsMath.Smoothstep(0.75, 1.35, r));
            }
            return dh;
        }

        public double Height(double X, double Z)
        {
            double h = Levelled(X, Z) + CraterAt(X, Z, out _);
            if (h > floor + 0.25) return h;
            // smooth maximum with the floor
            const double k = 0.25;
            double t = JsMath.Clamp(0.5 + (h - floor) / (2 * k), 0, 1);
            return floor + (h - floor) * t + k * t * (1 - t);
        }
    }
}
