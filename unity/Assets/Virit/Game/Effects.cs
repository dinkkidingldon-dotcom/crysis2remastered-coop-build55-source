using System.Collections.Generic;
using UnityEngine;
using Virit.Core;

namespace Virit.Game
{
    // Camera-facing particle quads, simulated on the CPU and drawn as one mesh per batch.
    public sealed class Particles
    {
        struct P
        {
            public Vector3 Pos, Vel;
            public float Life, Max, Size, Grow, Drag, Gravity, Spin;
            public Color Col;
        }

        readonly P[] ps;
        int n, drawn;
        readonly Mesh mesh;
        readonly Material mat;
        readonly Vector3[] verts;
        readonly Color32[] cols;
        readonly Vector2[] uvs;
        readonly bool fadeIn;

        public Particles(string name, Material material, int max, bool fadeIn = false)
        {
            ps = new P[max];
            mat = material;
            this.fadeIn = fadeIn;
            verts = new Vector3[max * 4];
            cols = new Color32[max * 4];
            uvs = new Vector2[max * 4];
            var tris = new int[max * 6];
            for (int i = 0; i < max; i++)
            {
                uvs[i * 4] = new Vector2(0, 0); uvs[i * 4 + 1] = new Vector2(1, 0); uvs[i * 4 + 2] = new Vector2(1, 1); uvs[i * 4 + 3] = new Vector2(0, 1);
                tris[i * 6] = i * 4; tris[i * 6 + 1] = i * 4 + 2; tris[i * 6 + 2] = i * 4 + 1;
                tris[i * 6 + 3] = i * 4; tris[i * 6 + 4] = i * 4 + 3; tris[i * 6 + 5] = i * 4 + 2;
            }
            mesh = new Mesh { name = name };
            mesh.indexFormat = max * 4 > 65000 ? UnityEngine.Rendering.IndexFormat.UInt32 : UnityEngine.Rendering.IndexFormat.UInt16;
            mesh.MarkDynamic();
            mesh.vertices = verts;
            mesh.uv = uvs;
            mesh.colors32 = cols;
            mesh.triangles = tris;
            mesh.bounds = new Bounds(Vector3.zero, Vector3.one * 10000);
        }

        public int Count => n;

        public void Spawn(Vector3 pos, Vector3 vel, float life, float size, float grow, Color col, float drag = 0, float gravity = 0)
        {
            if (n >= ps.Length)
            {
                // full: replace the oldest-looking particle
                int k = Random.Range(0, ps.Length);
                ps[k] = Make(pos, vel, life, size, grow, col, drag, gravity);
                return;
            }
            ps[n++] = Make(pos, vel, life, size, grow, col, drag, gravity);
        }

        static P Make(Vector3 pos, Vector3 vel, float life, float size, float grow, Color col, float drag, float gravity) =>
            new P { Pos = pos, Vel = vel, Life = life, Max = life, Size = size, Grow = grow, Col = col, Drag = drag, Gravity = gravity, Spin = Random.value * 6.28f };

        public void Update(float dt, Camera cam)
        {
            for (int i = 0; i < n;)
            {
                ref var p = ref ps[i];
                p.Life -= dt;
                if (p.Life <= 0) { ps[i] = ps[--n]; continue; }
                p.Vel *= Mathf.Max(0, 1 - p.Drag * dt);
                p.Vel.y += p.Gravity * dt;
                p.Pos += p.Vel * dt;
                p.Size += p.Grow * dt;
                i++;
            }
            if (cam == null) return;
            var right = cam.transform.right; var up = cam.transform.up;
            // collapse the quads freed since the last frame
            for (int i = n; i < drawn; i++) { int o = i * 4; verts[o] = verts[o + 1] = verts[o + 2] = verts[o + 3] = Vector3.zero; }
            drawn = n;
            for (int i = 0; i < n; i++)
            {
                int o = i * 4;
                var p = ps[i];
                float t = 1 - p.Life / p.Max;
                float a = fadeIn ? Mathf.Min(1, t * 6) * (1 - t) : 1 - t * t;
                float s = Mathf.Max(0.001f, p.Size) * 0.5f;
                float c = Mathf.Cos(p.Spin), sn = Mathf.Sin(p.Spin);
                var r = (right * c + up * sn) * s; var u = (up * c - right * sn) * s;
                verts[o] = p.Pos - r - u; verts[o + 1] = p.Pos + r - u; verts[o + 2] = p.Pos + r + u; verts[o + 3] = p.Pos - r + u;
                var col = p.Col; col.a *= a;
                var c32 = (Color32)new Color(Mathf.Clamp01(col.r), Mathf.Clamp01(col.g), Mathf.Clamp01(col.b), Mathf.Clamp01(col.a));
                cols[o] = cols[o + 1] = cols[o + 2] = cols[o + 3] = c32;
            }
            mesh.vertices = verts;
            mesh.colors32 = cols;
            Graphics.DrawMesh(mesh, Matrix4x4.identity, mat, 0);
        }

        public void Clear() { n = 0; }
    }

    // Glowing line segments (tracers, beams) as camera-facing ribbons.
    public sealed class Lines
    {
        struct L { public Vector3 A, B; public Color Col; public float Life, Max, Width; }
        readonly List<L> list = new List<L>();
        readonly Mesh mesh = new Mesh { name = "lines" };
        readonly Material mat;
        readonly List<Vector3> v = new List<Vector3>();
        readonly List<Color32> c = new List<Color32>();
        readonly List<Vector2> uv = new List<Vector2>();
        readonly List<int> t = new List<int>();

        public Lines(Material m) { mat = m; mesh.MarkDynamic(); }

        public void Add(Vector3 a, Vector3 b, Color col, float life, float width) =>
            list.Add(new L { A = a, B = b, Col = col, Life = life, Max = life, Width = width });

        public void Update(float dt, Camera cam)
        {
            v.Clear(); c.Clear(); uv.Clear(); t.Clear();
            var eye = cam != null ? cam.transform.position : Vector3.up * 50;
            for (int i = list.Count - 1; i >= 0; i--)
            {
                var l = list[i];
                l.Life -= dt;
                if (l.Life <= 0) { list.RemoveAt(i); continue; }
                list[i] = l;
                var dir = l.B - l.A;
                var side = Vector3.Cross(dir, eye - (l.A + l.B) * 0.5f).normalized * l.Width * 0.5f;
                int o = v.Count;
                v.Add(l.A - side); v.Add(l.A + side); v.Add(l.B + side); v.Add(l.B - side);
                var col = l.Col; col.a *= l.Life / l.Max;
                var c32 = (Color32)new Color(Mathf.Clamp01(col.r), Mathf.Clamp01(col.g), Mathf.Clamp01(col.b), Mathf.Clamp01(col.a));
                c.Add(c32); c.Add(c32); c.Add(c32); c.Add(c32);
                uv.Add(new Vector2(0, 0.5f)); uv.Add(new Vector2(1, 0.5f)); uv.Add(new Vector2(1, 0.5f)); uv.Add(new Vector2(0, 0.5f));
                t.Add(o); t.Add(o + 1); t.Add(o + 2); t.Add(o); t.Add(o + 2); t.Add(o + 3);
            }
            mesh.Clear();
            if (v.Count == 0 || cam == null) return;
            mesh.SetVertices(v); mesh.SetColors(c); mesh.SetUVs(0, uv); mesh.SetTriangles(t, 0);
            mesh.bounds = new Bounds(Vector3.zero, Vector3.one * 10000);
            Graphics.DrawMesh(mesh, Matrix4x4.identity, mat, 0);
        }

        public void Clear() => list.Clear();
    }

    // Everything that flashes, flies, burns and smokes, driven by simulation events and the
    // projectiles and clouds in flight.
    public sealed class Effects
    {
        readonly World w;
        readonly Ground g;
        readonly Particles glow, fire, smoke, proj;
        readonly Lines lines, beams;
        readonly Dictionary<Projectile, Vector3> prev = new Dictionary<Projectile, Vector3>();
        readonly HashSet<Projectile> live = new HashSet<Projectile>();
        readonly List<Projectile> gone = new List<Projectile>();
        readonly float density;
        public float Shake;

        struct PingFx { public Vector3 P; public Color C; public float T; }
        readonly List<PingFx> pings = new List<PingFx>();
        readonly Mesh ringMesh;
        readonly Material ringMat;
        readonly MaterialPropertyBlock mpb = new MaterialPropertyBlock();

        public Effects(World world, Ground ground, string quality)
        {
            w = world; g = ground;
            density = quality == "low" ? 0.45f : quality == "medium" ? 0.7f : 1f;
            int cap = quality == "low" ? 900 : 2400;
            var add = Mats.Additive(Mats.Dot);
            var alpha = Mats.Unlit(Mats.Dot);
            glow = new Particles("fx-glow", add, cap);
            fire = new Particles("fx-fire", Mats.Additive(Mats.Dot), cap / 2);
            smoke = new Particles("fx-smoke", alpha, cap, true);
            proj = new Particles("fx-proj", Mats.Additive(Mats.Dot), 600);
            lines = new Lines(Mats.Additive(Mats.Dot));
            beams = new Lines(Mats.Additive(Mats.Dot));
            ringMesh = Quad();
            ringMat = Mats.Unlit(Mats.Ring, true);
        }

        static Mesh Quad()
        {
            var m = new Mesh { name = "ring" };
            m.vertices = new[] { new Vector3(-0.5f, 0, -0.5f), new Vector3(0.5f, 0, -0.5f), new Vector3(0.5f, 0, 0.5f), new Vector3(-0.5f, 0, 0.5f) };
            m.uv = new[] { new Vector2(0, 0), new Vector2(1, 0), new Vector2(1, 1), new Vector2(0, 1) };
            m.colors32 = new[] { new Color32(255, 255, 255, 255), new Color32(255, 255, 255, 255), new Color32(255, 255, 255, 255), new Color32(255, 255, 255, 255) };
            m.triangles = new[] { 0, 2, 1, 0, 3, 2 };
            m.RecalculateBounds();
            return m;
        }

        public Mesh RingMesh => ringMesh;
        public Material RingMat => ringMat;

        bool Vis(double x, double y) => w.Viewer < 0 || w.Visible[w.TileIdx(x, y)] != 0;
        Vector3 P(double x, double y, float lift) => g.Pos(x, y, lift);
        static Vector3 Rnd(float s) => new Vector3(Random.Range(-s, s), Random.Range(-s, s), Random.Range(-s, s));
        static Color HexOr(string h, Color d) => string.IsNullOrEmpty(h) ? d : Pal.Hex(h);

        public void Ping(double x, double y, Color c) => pings.Add(new PingFx { P = P(x, y, 0.05f), C = c, T = 0 });

        public void OnEvent(GameEvent e, Views views)
        {
            switch (e.Type)
            {
                case "shot": Shot(e); break;
                case "impact": Impact(e); break;
                case "death": Death(e); break;
                case "destroyed": Destroyed(e); break;
                case "burst": if (Vis(e.X, e.Y)) Burst(P(e.X, e.Y, 0.3f), new Color(0.55f, 0.85f, 0.2f), 1.6f); break;
                case "rise": if (Vis(e.X, e.Y)) Burst(P(e.X, e.Y, 0.1f), new Color(0.6f, 0.25f, 0.9f), 0.8f); break;
                case "burn": if (Vis(e.X, e.Y)) for (int i = 0; i < 4 * density; i++) fire.Spawn(P(e.X, e.Y, 0.15f) + Rnd(0.15f), new Vector3(0, 0.6f, 0), 0.5f, 0.25f, 0.2f, new Color(1, 0.55f, 0.2f)); break;
                case "leap": if (Vis(e.X, e.Y)) for (int i = 0; i < 6 * density; i++) smoke.Spawn(P(e.X, e.Y, 0.05f), Rnd(0.6f) + Vector3.up * 0.2f, 0.7f, 0.18f, 0.35f, new Color(0.45f, 0.4f, 0.35f, 0.5f), 2); break;
                case "mine": if (Vis(e.X, e.Y)) for (int i = 0; i < 3; i++) glow.Spawn(P(e.X, e.Y, 0.1f), Rnd(0.4f) + Vector3.up * 0.8f, 0.5f, 0.12f, -0.1f, new Color(0.7f, 0.35f, 1f), 1, -1.5f); break;
                case "deliver": if (Vis(e.X, e.Y)) Ping(e.X, e.Y, new Color(0.75f, 0.45f, 1f)); break;
                case "cloud": if (Vis(e.X, e.Y)) Burst(P(e.X, e.Y, 0.2f), new Color(0.45f, 0.75f, 0.15f), 1.2f); break;
                case "built": if (e.Owner == w.Viewer) Ping(e.X, e.Y, new Color(1f, 0.75f, 0.25f)); break;
            }
        }

        void Shot(GameEvent e)
        {
            if (!Vis(e.X, e.Y) && !Vis(e.ToX, e.ToY)) return;
            if (!Config.Weapons.TryGetValue(e.W ?? "", out var wd)) return;
            var from = P(e.X, e.Y, 0.36f + (float)e.H);
            var to = P(e.ToX, e.ToY, 0.3f + (float)e.Th);
            var tc = HexOr(wd.Tracer ?? wd.Color, new Color(1f, 0.8f, 0.45f));
            switch (wd.Kind)
            {
                case WeaponKind.Hitscan:
                    glow.Spawn(from, Vector3.zero, 0.06f, 0.32f, 0, new Color(1f, 0.8f, 0.4f) * 1.4f);
                    lines.Add(from, to + Rnd(0.06f), tc * 1.5f, 0.07f, 0.035f);
                    glow.Spawn(to + Rnd(0.08f), Rnd(0.5f), 0.12f, 0.12f, 0, new Color(1f, 0.7f, 0.35f));
                    break;
                case WeaponKind.Flame:
                {
                    var dir = to - from;
                    for (int i = 0; i < 10 * density; i++)
                    {
                        float k = Random.value;
                        fire.Spawn(from + dir * k * 0.3f, dir * (1.6f + Random.value) + Rnd(0.3f), 0.35f + Random.value * 0.15f, 0.12f, 0.9f, new Color(1f, 0.5f + Random.value * 0.2f, 0.15f), 0.5f, 0.5f);
                    }
                    break;
                }
                case WeaponKind.Melee:
                    if (Vis(e.ToX, e.ToY)) for (int i = 0; i < 3; i++) glow.Spawn(to + Rnd(0.1f), Rnd(0.8f), 0.2f, 0.1f, 0, new Color(0.7f, 0.12f, 0.1f));
                    break;
                default:
                    glow.Spawn(from, Vector3.zero, 0.1f, wd.Kind == WeaponKind.Arc || wd.Kind == WeaponKind.Shell ? 0.7f : 0.4f, 0, new Color(1f, 0.75f, 0.35f) * 1.3f);
                    if (wd.Kind == WeaponKind.Shell || wd.Kind == WeaponKind.Arc)
                        for (int i = 0; i < 4 * density; i++) smoke.Spawn(from + Rnd(0.1f), Rnd(0.3f) + Vector3.up * 0.3f, 1.2f, 0.25f, 0.4f, new Color(0.55f, 0.52f, 0.5f, 0.45f), 1.5f);
                    break;
            }
        }

        void Impact(GameEvent e)
        {
            if (!Vis(e.X, e.Y)) return;
            float r = (float)(e.R / Config.TILE);
            var at = P(e.X, e.Y, 0.15f + (float)e.H);
            if (e.Kind == "glob")
            {
                var c = e.W != null && Config.Weapons.TryGetValue(e.W, out var wd) && wd.Color == "#9cff5a" ? new Color(0.45f, 1f, 0.25f) : new Color(0.8f, 0.35f, 1f);
                for (int i = 0; i < 10 * density; i++) glow.Spawn(at, Rnd(1.4f) + Vector3.up, 0.45f, 0.16f, 0, c, 1, -5);
                return;
            }
            if (r < 0.4f) { for (int i = 0; i < 4; i++) glow.Spawn(at + Rnd(0.05f), Rnd(1.2f), 0.15f, 0.1f, 0, new Color(1f, 0.75f, 0.4f)); return; }
            Explosion(at, r, false);
        }

        void Death(GameEvent e)
        {
            if (!Vis(e.X, e.Y)) return;
            var at = P(e.X, e.Y, 0.25f + (float)e.Air);
            if (e.Vehicle) { Explosion(at, 0.6f + (float)(e.R / Config.TILE), true); return; }
            bool organic = Config.Units.TryGetValue(e.Kind ?? "", out var ud) && ud.Organic;
            var c = organic ? new Color(0.35f, 0.08f, 0.2f, 0.8f) : new Color(0.45f, 0.05f, 0.04f, 0.8f);
            for (int i = 0; i < 6 * density; i++) smoke.Spawn(at, Rnd(0.7f) + Vector3.up * 0.4f, 0.5f, 0.12f, 0.2f, c, 2, -3);
        }

        void Destroyed(GameEvent e)
        {
            var at = P(e.X, e.Y, 0.5f);
            if (!Vis(e.X, e.Y) && e.Owner != w.Viewer) return;
            Explosion(at, 1.2f + e.Size * 0.5f, true);
            for (int i = 0; i < e.Size * 6 * density; i++)
                smoke.Spawn(at + new Vector3(Random.Range(-1f, 1f) * e.Size * 0.4f, 0, Random.Range(-1f, 1f) * e.Size * 0.4f), Vector3.up * (0.4f + Random.value * 0.5f) + Rnd(0.2f), 3 + Random.value * 2, 0.6f, 0.5f, new Color(0.2f, 0.19f, 0.18f, 0.6f), 0.4f);
            Shake = Mathf.Max(Shake, 0.6f);
        }

        public void Explosion(Vector3 at, float r, bool big)
        {
            int n = (int)((big ? 22 : 10) * density * Mathf.Clamp(r, 0.6f, 2.5f));
            glow.Spawn(at, Vector3.zero, 0.18f, r * 2.2f, r * 2, new Color(1f, 0.8f, 0.5f) * 1.2f);
            for (int i = 0; i < n; i++)
            {
                var v = Rnd(1) * r * 2.2f + Vector3.up * r * 1.2f;
                fire.Spawn(at + Rnd(r * 0.3f), v, 0.35f + Random.value * 0.35f, r * 0.45f, r * 0.8f, new Color(1f, 0.45f + Random.value * 0.3f, 0.15f), 3, -1);
            }
            for (int i = 0; i < n; i++)
                smoke.Spawn(at + Rnd(r * 0.4f), Rnd(0.5f) * r + Vector3.up * (0.4f + Random.value * 0.6f), 1.6f + Random.value * 1.4f, r * 0.6f, r * 0.7f, new Color(0.24f, 0.22f, 0.21f, 0.65f), 1.2f);
            if (big) for (int i = 0; i < n / 2; i++) glow.Spawn(at, Rnd(1) * 3 + Vector3.up * 3, 0.8f, 0.07f, 0, new Color(1f, 0.7f, 0.3f), 0.3f, -9);
            if (big) Shake = Mathf.Max(Shake, 0.25f * r);
        }

        void Burst(Vector3 at, Color c, float r)
        {
            glow.Spawn(at, Vector3.zero, 0.3f, r * 1.6f, r, c);
            for (int i = 0; i < 16 * density; i++)
                smoke.Spawn(at + Rnd(0.2f), Rnd(1) * r + Vector3.up * 0.5f, 1.2f + Random.value, r * 0.5f, r * 0.6f, new Color(c.r * 0.6f, c.g * 0.6f, c.b * 0.6f, 0.55f), 1.5f);
        }

        public void Update(float dt, Camera cam)
        {
            // projectiles in flight
            live.Clear();
            foreach (var p in w.Projectiles)
            {
                live.Add(p);
                if (!Vis(p.X, p.Y)) continue;
                float Y = 0.45f + (float)(p.H / Config.TILE);
                if (p.Sa != 0 || p.Ta != 0)
                {
                    double d0 = JsMath.Hypot(p.Tx - p.Sx, p.Ty - p.Sy);
                    double k = d0 > 1 ? System.Math.Min(1, JsMath.Hypot(p.X - p.Sx, p.Y - p.Sy) / d0) : 1;
                    Y += (float)(p.Sa * (1 - k) + p.Ta * k - (p.Sa != 0 ? 0.4 : 0.15 * k));
                }
                var at = P(p.X, p.Y, Y);
                prev.TryGetValue(p, out var pv);
                bool hasPrev = prev.ContainsKey(p);
                prev[p] = at;
                if (p.Kind == WeaponKind.Glob)
                {
                    var c = p.W.Color == "#9cff5a" ? new Color(0.45f, 1f, 0.25f) : new Color(0.8f, 0.35f, 1f);
                    proj.Spawn(at, Vector3.zero, 0.02f, 0.32f, 0, c);
                    if (Random.value < dt * 25) glow.Spawn(at, Vector3.down * 0.5f, 0.3f, 0.1f, 0, c, 0.8f);
                }
                else if (p.Kind == WeaponKind.Missile)
                {
                    proj.Spawn(at, Vector3.zero, 0.02f, 0.34f, 0, new Color(1f, 0.7f, 0.35f));
                    if (hasPrev)
                    {
                        var back = at - (at - pv) * 1.5f;
                        if (Random.value < dt * 40) fire.Spawn(back, Vector3.zero, 0.18f, 0.22f, 0.2f, new Color(1f, 0.6f, 0.25f));
                        if (Random.value < dt * 30 * density) smoke.Spawn(back, Rnd(0.1f) + Vector3.up * 0.15f, 1.1f + Random.value * 0.5f, 0.14f, 0.35f, new Color(0.6f, 0.58f, 0.55f, 0.42f), 1.5f);
                    }
                }
                else
                {
                    proj.Spawn(at, Vector3.zero, 0.02f, p.Kind == WeaponKind.Arc ? 0.3f : 0.2f, 0, new Color(1f, 0.8f, 0.4f));
                    if (hasPrev) beams.Add(pv, at, new Color(1f, 0.62f, 0.25f), 0.12f, p.Kind == WeaponKind.Arc ? 0.06f : 0.045f);
                }
            }
            gone.Clear();
            foreach (var kv in prev) if (!live.Contains(kv.Key)) gone.Add(kv.Key);
            foreach (var p in gone) prev.Remove(p);

            // poison clouds keep smoking where they hang
            foreach (var c in w.Clouds)
            {
                if (!Vis(c.X, c.Y) || Random.value > dt * 14 * density) continue;
                float r = (float)(c.R / Config.TILE);
                var at = P(c.X + Random.Range(-1f, 1f) * c.R * 0.7, c.Y + Random.Range(-1f, 1f) * c.R * 0.7, 0.2f);
                smoke.Spawn(at, Rnd(0.15f) + Vector3.up * 0.1f, 2.2f, r * 0.7f, r * 0.2f, new Color(0.42f, 0.62f, 0.15f, 0.35f), 0.5f);
            }

            glow.Update(dt, cam);
            fire.Update(dt, cam);
            smoke.Update(dt, cam);
            proj.Update(dt, cam);
            lines.Update(dt, cam);
            beams.Update(dt, cam);

            // command pings: a ring that opens and fades
            for (int i = pings.Count - 1; i >= 0; i--)
            {
                var pg = pings[i];
                pg.T += dt;
                if (pg.T > 0.6f) { pings.RemoveAt(i); continue; }
                pings[i] = pg;
                float s = 0.3f + pg.T * 1.6f;
                var c = pg.C; c.a = 1 - pg.T / 0.6f;
                mpb.SetColor("_Color", c);
                Graphics.DrawMesh(ringMesh, Matrix4x4.TRS(pg.P, Quaternion.identity, new Vector3(s, 1, s)), ringMat, 0, null, 0, mpb);
            }
            Shake = Mathf.Max(0, Shake - dt * 1.5f);
        }

        public void Clear()
        {
            glow.Clear(); fire.Clear(); smoke.Clear(); proj.Clear(); lines.Clear(); beams.Clear(); pings.Clear(); prev.Clear();
        }
    }
}
