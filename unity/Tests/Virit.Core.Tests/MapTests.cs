using System;
using System.Linq;
using System.Text;
using Xunit;

namespace Virit.Core.Tests
{
    public class MapTests
    {
        [Fact]
        public void MapsMatchTheJavaScriptGenerator()
        {
            foreach (var m in Fixtures.Load("maps.json").EnumerateArray())
            {
                uint seed = (uint)m.P("seed").GetDouble();
                int size = m.P("size").I(), players = m.P("players").I();
                string label = $"seed {seed} size {size} players {players}";
                var r = MapGen.Generate(seed, size, players);
                var map = r.Map;
                Assert.Equal(m.P("n").I(), map.W);
                Assert.Equal(m.P("baseR").I(), map.BaseR);
                Assert.True(m.P("terrain").S() == string.Concat(map.Terrain.Select(t => (char)('0' + t))), "terrain " + label);
                Assert.True(m.P("block").S() == string.Concat(map.Block.Select(t => (char)('0' + t))), "block " + label);
                var fid = m.P("fieldId").EnumerateArray().Select(e => e.I()).ToArray();
                Assert.True(fid.SequenceEqual(map.FieldId.Select(v => (int)v)), "fieldId " + label);
                double hsum = 0;
                foreach (var h in map.Height) hsum += h;
                Assert.Equal(m.P("heightSum").D(), hsum);
                int[] hi = { 0, 17, 333, 1000, 2047 };
                for (int k = 0; k < hi.Length; k++) Assert.Equal(m.P("heights")[k].D(), (double)map.Height[hi[k]]);
                for (int k = 0; k < 4; k++) { Assert.Equal(m.P("corners")[k][0].I(), map.Corners[k].X); Assert.Equal(m.P("corners")[k][1].I(), map.Corners[k].Y); }
                Assert.Equal(m.P("starts").GetArrayLength(), r.Starts.Count);
                for (int k = 0; k < r.Starts.Count; k++)
                {
                    Assert.Equal(m.P("starts")[k][0].I(), r.Starts[k].X);
                    Assert.Equal(m.P("starts")[k][1].I(), r.Starts[k].Y);
                    Assert.Equal(m.P("starts")[k][2].I(), r.Starts[k].Corner);
                }
                var js = m.P("structures");
                Assert.Equal(js.GetArrayLength(), map.Structures.Count);
                for (int k = 0; k < map.Structures.Count; k++)
                {
                    var s = map.Structures[k];
                    int[] want = js[k].EnumerateArray().Select(e => e.I()).ToArray();
                    Assert.Equal(want, new[] { s.X0, s.Y0, s.X1, s.Y1, s.Floors, s.Style, s.Ruin, s.Seed });
                }
                var jf = m.P("fields");
                Assert.Equal(jf.GetArrayLength(), r.Fields.Count);
                for (int k = 0; k < r.Fields.Count; k++)
                {
                    var f = r.Fields[k];
                    Assert.Equal(jf[k].P("id").I(), f.Id);
                    Assert.Equal(jf[k].P("kind").S(), f.Kind);
                    Assert.Equal(jf[k].P("rich").D(), f.Rich);
                    Assert.Equal(jf[k].P("cx").D(), f.Cx);
                    Assert.Equal(jf[k].P("cy").D(), f.Cy);
                    Assert.Equal(jf[k].P("tiles").EnumerateArray().Select(e => e.I()).ToArray(), f.Tiles.ToArray());
                }
            }
        }

        [Fact]
        public void MapsAreSymmetricUnderQuarterTurns()
        {
            foreach (int size in new[] { 48, 64, 80 })
            {
                var map = MapGen.Generate(99, size, 4).Map;
                int n = map.W;
                for (int y = 0; y < n; y++) for (int x = 0; x < n; x++)
                {
                    var p = GameMap.RotTile(x, y, 1, n);
                    Assert.Equal(map.Block[y * n + x], map.Block[p.Y * n + p.X]);
                    Assert.Equal(map.FieldId[y * n + x] >= 0, map.FieldId[p.Y * n + p.X] >= 0);
                }
            }
        }

        [Fact]
        public void ReliefMatchesTheJavaScriptVersion()
        {
            foreach (var rj in Fixtures.Load("relief.json").EnumerateArray())
            {
                uint seed = (uint)rj.P("seed").GetDouble();
                var map = MapGen.Generate(seed, rj.P("size").I(), 2, rj.P("land").S()).Map;
                var r = new Relief(map);
                string label = $"{rj.P("land").S()} seed {seed}";
                Assert.True(Math.Abs(rj.P("baseLevel").D() - r.BaseLevel) < 1e-9, "baseLevel " + label);
                var water = rj.P("water");
                if (water.ValueKind == System.Text.Json.JsonValueKind.Null) Assert.False(r.Water.HasValue);
                else Assert.Equal(water.D(), r.Water.Value);
                var cr = rj.P("craters");
                Assert.Equal(cr.GetArrayLength(), r.Craters.Count);
                for (int k = 0; k < r.Craters.Count; k++)
                {
                    Assert.Equal(cr[k][0].D(), r.Craters[k].X);
                    Assert.Equal(cr[k][1].D(), r.Craters[k].Z);
                    Assert.Equal(cr[k][2].D(), r.Craters[k].R);
                }
                foreach (var p in rj.P("pts").EnumerateArray())
                {
                    double X = p[0].D(), Z = p[1].D();
                    double h = r.Height(X, Z), dh = r.CraterAt(X, Z, out double k);
                    Assert.True(Math.Abs(p[2].D() - h) < 1e-9, $"height {label} at {X},{Z}: {p[2].D()} vs {h}");
                    Assert.True(Math.Abs(p[3].D() - dh) < 1e-9, "crater depth " + label);
                    Assert.True(Math.Abs(p[4].D() - k) < 1e-12, "crater mask " + label);
                }
            }
        }

        [Fact]
        public void PathsMatchTheJavaScriptVersion()
        {
            foreach (var pj in Fixtures.Load("paths.json").EnumerateArray())
            {
                var world = new World(new WorldOptions {
                    Seed = (uint)pj.P("seed").I(), Size = pj.P("size").I(), Viewer = -1,
                    Players = { new PlayerOptions { Faction = Faction.Humans }, new PlayerOptions { Faction = Faction.Infected } },
                });
                foreach (var q in pj.P("queries").EnumerateArray())
                {
                    var path = world.Pf.Find(q.P("x").D(), q.P("y").D(), q.P("tx").D(), q.P("ty").D(), q.P("radius").D());
                    var want = q.P("path");
                    Assert.Equal(want.GetArrayLength(), path.Count);
                    for (int k = 0; k < path.Count; k++)
                    {
                        Assert.Equal(want[k][0].D(), path[k].X);
                        Assert.Equal(want[k][1].D(), path[k].Y);
                    }
                }
            }
        }
    }
}
