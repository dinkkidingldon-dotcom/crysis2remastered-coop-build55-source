using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
using Xunit;
using Xunit.Abstractions;

namespace Virit.Core.Tests
{
    // Whole computer-vs-computer matches, compared second by second with the JavaScript version.
    public class MatchTests
    {
        readonly ITestOutputHelper log;
        public MatchTests(ITestOutputHelper log) { this.log = log; }

        public static IEnumerable<object[]> Matches()
        {
            int n = Fixtures.Load("matches.json").GetArrayLength();
            for (int i = 0; i < n; i++) yield return new object[] { i };
        }

        [Theory]
        [MemberData(nameof(Matches))]
        public void MatchPlaysOutExactlyAsInJavaScript(int index)
        {
            var spec = Fixtures.Load("matches.json")[index];
            string level = spec.P("level").S();
            var opts = new WorldOptions {
                Seed = (uint)spec.P("seed").GetDouble(), Size = spec.P("size").I(),
                Viewer = spec.TryGetProperty("viewer", out var v) ? v.I() : -1,
                Land = spec.TryGetProperty("land", out var l) ? l.S() : "hills",
                Rich = spec.TryGetProperty("rich", out var r) ? r.D() : 1,
            };
            foreach (var f in spec.P("factions").EnumerateArray()) opts.Players.Add(new PlayerOptions { Faction = Config.ParseFaction(f.S()), Ai = level });
            var world = new World(opts);
            long calls0 = world.Rand.Calls;
            foreach (var p in world.Players) world.Ais.Add(new Ai(world, p.Id, level));
            double minutes = spec.P("minutes").D();
            var frames = spec.P("frames");
            int fi = 0;
            long events = 0;
            var kinds = new Dictionary<string, int>();
            while (world.Result == null && world.Time < minutes * 60)
            {
                world.Tick(Config.TICK);
                events += world.Events.Count;
                foreach (var e in world.Events) kinds[e.Type] = kinds.TryGetValue(e.Type, out int c) ? c + 1 : 1;
                world.Events.Clear();
                if (world.TickN % 60 != 0) continue;
                var fr = frames[fi++];
                string at = $"match {index} at tick {world.TickN} ({world.Time / 60:F1} min)";
                double sx = 0, sy = 0, hp = 0, ang = 0, bhp = 0, field = 0, web = 0;
                foreach (var u in world.Units) { sx += u.X; sy += u.Y; hp += u.Hp; ang += u.Angle; }
                foreach (var b in world.Buildings) bhp += b.Hp;
                foreach (var a in world.FieldAmt) field += a;
                foreach (var a in world.Web) web += a;
                Check(at, "time", fr.P("time").D(), world.Time);
                Check(at, "random numbers drawn", fr.P("calls").D(), world.Rand.Calls - calls0);
                Check(at, "next id", fr.P("nextId").D(), world.NextId);
                Check(at, "events", fr.P("events").D(), events);
                Check(at, "units", fr.P("units").D(), world.Units.Count);
                Check(at, "buildings", fr.P("buildings").D(), world.Buildings.Count);
                Check(at, "corpses", fr.P("corpses").D(), world.Corpses.Count);
                Check(at, "projectiles", fr.P("projectiles").D(), world.Projectiles.Count);
                Check(at, "sum x", fr.P("sx").D(), sx);
                Check(at, "sum y", fr.P("sy").D(), sy);
                Check(at, "unit hp", fr.P("hp").D(), hp);
                Check(at, "angles", fr.P("ang").D(), ang);
                Check(at, "building hp", fr.P("bhp").D(), bhp);
                Check(at, "virit", fr.P("field").D(), field);
                Check(at, "web", fr.P("web").D(), web);
                for (int k = 0; k < world.Players.Count; k++)
                {
                    var p = world.Players[k];
                    var pj = fr.P("players")[k];
                    double[] got = { p.Res, p.SupplyUsed, p.SupplyCap, p.Alive ? 1 : 0, p.Stats.Built, p.Stats.Lost, p.Stats.Kills, p.Stats.Mined, p.Stats.Raised, p.Stats.BuildingsLost };
                    string[] names = { "res", "supply", "cap", "alive", "built", "lost", "kills", "mined", "raised", "buildings lost" };
                    for (int j = 0; j < got.Length; j++) Check(at, $"P{k} {names[j]}", pj[j].D(), got[j]);
                }
            }
            Assert.Equal(frames.GetArrayLength(), fi);
            Assert.Equal(spec.P("endTick").I(), world.TickN);
            var res = spec.P("result");
            Assert.Equal(res.ValueKind == JsonValueKind.Null ? null : res.S(), world.Result);
            foreach (var kv in spec.P("kinds").EnumerateObject()) Assert.True(kinds.TryGetValue(kv.Name, out int c) && c == kv.Value.I(), $"event count {kv.Name}");
            var units = spec.P("units");
            Assert.Equal(units.GetArrayLength(), world.Units.Count);
            for (int k = 0; k < world.Units.Count; k++)
            {
                var u = world.Units[k];
                Assert.Equal(units[k][0].I(), u.Id);
                Assert.Equal(units[k][1].S(), u.Kind);
                Assert.Equal(units[k][3].D(), u.X);
                Assert.Equal(units[k][4].D(), u.Y);
            }
            log.WriteLine($"match {index}: {spec.P("factions")} {level} -> {world.Result ?? "no result"} at {world.Time / 60:F1} min, {world.Units.Count} units, all {fi} frames identical");
        }

        static void Check(string at, string what, double want, double got)
        {
            if (want.Equals(got)) return;
            throw new Xunit.Sdk.XunitException($"{at}: {what} differs: JavaScript {want:R}, C# {got:R}");
        }
    }
}
