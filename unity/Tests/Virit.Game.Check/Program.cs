using System;
using System.Collections.Generic;
using UnityEngine;
using Virit.Core;
using Virit.Game;

// Runs the parts of the game that need no engine (see Virit.Game.Check.csproj). Exit code 1 on a failure.

static class H
{
    static int fails;
    static void Fail(string m) { fails++; Console.WriteLine("FAIL " + m); }

    static void CheckKit(string name, MeshKit k)
    {
        int n = k.Count;
        if (k.Nrm.Count != n || k.Col.Count != n || k.Uv0.Count != n || k.Uv1.Count != n) Fail(name + ": attribute counts differ");
        if (k.Idx.Count % 3 != 0) Fail(name + ": index count not a multiple of 3");
        foreach (var i in k.Idx) if (i < 0 || i >= n) { Fail(name + ": index out of range " + i + " / " + n); break; }
        for (int i = 0; i < n; i++)
        {
            var p = k.Pos[i]; var q = k.Nrm[i];
            if (!Fin(p.x) || !Fin(p.y) || !Fin(p.z)) { Fail(name + ": bad position " + p); break; }
            if (!Fin(q.x) || !Fin(q.y) || !Fin(q.z) || q.sqrMagnitude < 0.5f) { Fail(name + ": bad normal " + q + " at " + i); break; }
            var u = k.Uv0[i]; var v = k.Uv1[i];
            if (!Fin(u.x) || !Fin(u.y) || !Fin(u.z) || !Fin(v.x) || !Fin(v.y) || !Fin(v.z)) { Fail(name + ": bad uv"); break; }
        }
        // degenerate triangles
        int deg = 0;
        for (int t = 0; t < k.Idx.Count; t += 3)
        {
            var a = k.Pos[k.Idx[t]]; var b = k.Pos[k.Idx[t + 1]]; var c = k.Pos[k.Idx[t + 2]];
            if (Vector3.Cross(b - a, c - a).sqrMagnitude < 1e-14f) deg++;
        }
        if (deg > k.Idx.Count / 3 / 20) Fail(name + ": " + deg + " degenerate triangles of " + k.Idx.Count / 3);
    }
    static bool Fin(float f) => !float.IsNaN(f) && !float.IsInfinity(f);

    static World MakeWorld(Region reg, uint seed, int opponents, string faction, string diff)
    {
        var own = Config.ParseFaction(faction);
        var other = own == Faction.Humans ? Faction.Infected : Faction.Humans;
        var opts = new WorldOptions();
        opts.Players.Add(new PlayerOptions { Faction = own, Ai = null });
        for (int i = 0; i < opponents; i++) opts.Players.Add(new PlayerOptions { Faction = i % 2 == 0 ? other : own, Ai = diff });
        opts.Seed = seed;
        opts.Size = Config.MapSizes.TryGetValue(reg.Size, out int sz) ? sz : 64;
        opts.Rich = Regions.RichK[Mathf.Clamp(reg.Rich, 0, 2)];
        opts.Land = reg.Land;
        opts.Viewer = 0;
        var w = new World(opts);
        foreach (var p in w.Players) if (p.Ai != null) w.Ais.Add(new Ai(w, p.Id, p.Ai));
        return w;
    }

    static int Main(string[] args)
    {
        Pal.Linear = false;
        var sw = System.Diagnostics.Stopwatch.StartNew();
        // strings: every unit, building, region and land has a name in both languages
        foreach (var lang in new[] { "ru", "en" })
        {
            Strings.SetLang(lang);
            var keys = new List<string>();
            keys.AddRange(Config.Units.Keys); keys.AddRange(Config.Buildings.Keys);
            foreach (var r in Regions.All) { keys.Add("r_" + r.Id); keys.Add("rd_" + r.Id); keys.Add("land_" + r.Land); keys.Add(r.Size); }
            foreach (var k in keys) if (Strings.T(k) == k) Fail(lang + ": no string for " + k);
        }
        Strings.SetLang("ru");
        uint[] seeds = { 1, 777, 0xBEEF };
        int si = 0;
        foreach (var reg in Regions.All)
        {
            foreach (var res in new[] { 2, 4 })
            {
                uint seed = seeds[si++ % seeds.Length] + (uint)res;
                string tag = reg.Id + "/" + reg.Land + "/" + reg.Size + " res" + res + " seed" + seed;
                try
                {
                    var w = MakeWorld(reg, seed, 1 + (si % 3), si % 2 == 0 ? "humans" : "infected", "hard");
                    var g = new Ground(w, res);
                    foreach (var h in g.Hgt) if (!Fin(h)) { Fail(tag + ": bad height"); break; }
                    if (g.MaxH - g.MinH > 12) Fail(tag + ": relief range " + (g.MaxH - g.MinH));
                    var px = g.PaintGround(res == 4 ? 4096 : 1024, out int tw, out int th);
                    if (px.Length != tw * th) Fail(tag + ": ground pixels");
                    long sum = 0; foreach (var c in px) sum += c.r + c.g + c.b;
                    double mean = sum / (3.0 * px.Length);
                    if (mean < 20 || mean > 200) Fail(tag + ": ground mean " + mean);
                    int verts = 0, tris = 0;
                    foreach (var kv in CityView.Geometry(g)) { CheckKit(tag + " city" + kv.Key, kv.Value); verts += kv.Value.Count; tris += kv.Value.Idx.Count / 3; }
                    VeinsView.Geometry(w, g, res == 4 ? "ultra" : "low", out var k1, out var k2);
                    CheckKit(tag + " veins", k1); CheckKit(tag + " crystals", k2);
                    // a few minutes of play: AIs fight, nothing throws
                    for (int t = 0; t < 60 * 60 * 4; t++) { w.Tick(Config.TICK); w.Events.Clear(); if (w.Result != null) break; }
                    Console.WriteLine($"ok {tag}: map {w.Map.W} ground {tw}x{th} city {verts}v/{tris}t veins {k1.Count}v crystals {k2.Count}v units {w.Units.Count} t={w.Time:F0}s {(w.Result ?? "")}");
                }
                catch (Exception e) { Fail(tag + ": " + e.GetType().Name + " " + e.Message + "\n" + e.StackTrace); }
            }
        }
        Console.WriteLine($"{fails} failures, {sw.Elapsed.TotalSeconds:F0}s");
        return fails == 0 ? 0 : 1;
    }
}
