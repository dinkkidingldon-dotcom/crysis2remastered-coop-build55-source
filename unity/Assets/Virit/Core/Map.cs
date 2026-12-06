// Map data and procedural city generation.
// Maps are ruined cities: a street grid, blocks of gutted buildings, empty lots, cleared squares
// for the bases and parks. The parks are the green zones where virit grows. Every map is
// symmetric under quarter turns, so all start corners are equal.
using System;
using System.Collections.Generic;

namespace Virit.Core
{
    public static class T
    {
        public const byte GROUND = 0, SAND = 1, WATER = 2, ROCK = 3, ROAD = 4, PAVE = 5, BUILDING = 6, LOT = 7;
    }

    public struct Tile
    {
        public int X, Y;
        public Tile(int x, int y) { X = x; Y = y; }
    }

    public struct Rect
    {
        public int X0, Y0, X1, Y1;
        public Rect(int x0, int y0, int x1, int y1) { X0 = x0; Y0 = y0; X1 = x1; Y1 = y1; }
    }

    // A ruined building on a lot. Floors: storeys; Style: facade material; Ruin: 0 damaged, 1 broken
    // top, 2 gutted, 3 rubble heap. The renderer turns these into geometry.
    public sealed class Structure
    {
        public int X0, Y0, X1, Y1, Floors, Style, Ruin, Seed;
        public Structure Moved(Rect r) => new Structure { X0 = r.X0, Y0 = r.Y0, X1 = r.X1, Y1 = r.Y1, Floors = Floors, Style = Style, Ruin = Ruin, Seed = Seed };
        public Rect Rect => new Rect(X0, Y0, X1, Y1);
    }

    public sealed class Field
    {
        public int Id;
        public string Kind;
        public double Rich, Cx, Cy, Total, Max;
        public bool Main;
        public List<int> Tiles = new List<int>();
    }

    public sealed class StartPos
    {
        public int X, Y, Corner;
    }

    public sealed class GameMap
    {
        public const byte BLOCK_TERRAIN = 1, BLOCK_BUILDING = 2, BLOCK_RESOURCE = 4;

        public readonly int W, H, PxW, PxH;
        public readonly float[] Height;
        public readonly byte[] Terrain, Block;
        public readonly object[] Occupant;
        public readonly short[] FieldId;
        public List<Structure> Structures = new List<Structure>();
        public bool City;
        public uint Seed = 1;
        public string Land = "hills";
        public Tile[] Corners = new Tile[0];
        public int BaseR;
        public int Version;

        public GameMap(int n)
        {
            W = n; H = n; PxW = n * Config.TILE; PxH = n * Config.TILE;
            Height = new float[n * n];
            Terrain = new byte[n * n];
            Block = new byte[n * n];
            Occupant = new object[n * n];
            FieldId = new short[n * n];
            for (int i = 0; i < FieldId.Length; i++) FieldId[i] = -1;
        }

        public bool Inside(int x, int y) => x >= 0 && y >= 0 && x < W && y < H;
        public bool Free(int x, int y) => x >= 0 && y >= 0 && x < W && y < H && Block[y * W + x] == 0;
        public bool TerrainOk(int x, int y) => Inside(x, y) && (Block[y * W + x] & BLOCK_TERRAIN) == 0;

        public void SetBlock(int x, int y, byte flag, bool on, object occupant = null)
        {
            int i = y * W + x;
            if (on) { Block[i] |= flag; if (occupant != null) Occupant[i] = occupant; }
            else { Block[i] &= (byte)~flag; if (Occupant[i] == occupant) Occupant[i] = null; }
            Version++;
        }

        // Nearest free tile to (tx,ty), preferring tiles closer to (fx,fy) on ties.
        public Tile? NearestFree(double tx, double ty, double fx, double fy, int maxR = 12)
        {
            int cx = (int)JsMath.Clamp(JsMath.Round(tx), 0, W - 1);
            int cy = (int)JsMath.Clamp(JsMath.Round(ty), 0, H - 1);
            if (Free(cx, cy)) return new Tile(cx, cy);
            for (int r = 1; r <= maxR; r++)
            {
                Tile? best = null;
                double bd = double.PositiveInfinity;
                for (int dy = -r; dy <= r; dy++)
                {
                    for (int dx = -r; dx <= r; dx++)
                    {
                        if (Math.Max(Math.Abs(dx), Math.Abs(dy)) != r) continue;
                        int x = cx + dx, y = cy + dy;
                        if (!Free(x, y)) continue;
                        double d = dx * dx + dy * dy + 0.01 * ((x - fx) * (x - fx) + (y - fy) * (y - fy));
                        if (d < bd) { bd = d; best = new Tile(x, y); }
                    }
                }
                if (best.HasValue) return best;
            }
            return null;
        }
        public Tile? NearestFree(double tx, double ty) => NearestFree(tx, ty, tx, ty);

        // Rotate integer tile coordinates k quarter-turns around the map centre.
        public static Tile RotTile(int x, int y, int k, int n)
        {
            int rx = x, ry = y;
            for (int i = 0; i < (k & 3); i++) { int nx = n - 1 - ry; ry = rx; rx = nx; }
            return new Tile(rx, ry);
        }

        public static Rect RotRect(Rect r, int k, int n)
        {
            Tile a = RotTile(r.X0, r.Y0, k, n), b = RotTile(r.X1, r.Y1, k, n);
            return new Rect(Math.Min(a.X, b.X), Math.Min(a.Y, b.Y), Math.Max(a.X, b.X), Math.Max(a.Y, b.Y));
        }
    }

    // Streets run along both axes every BLOCK tiles: two lanes, four on the avenues. The pattern
    // mirrors onto itself (x -> n-1-x), so it survives the map rotations. Works outside the map too.
    public sealed class StreetPlan
    {
        public const int BLOCK = 8;
        public readonly double L;
        public StreetPlan(int n) { L = n / (double)BLOCK; }

        // avenues: the central cross on big maps, the second line in from the edge on small ones
        public bool Wide(int k) => k >= 0 && k < L && (L >= 8 ? k == L / 2 - 1 || k == L / 2 : k == 1 || k == L - 2);

        public bool At(int x)
        {
            int k = (int)Math.Floor(x / (double)BLOCK), r = ((x % BLOCK) + BLOCK) % BLOCK;
            return Wide(k) ? r >= 2 && r <= 5 : r == 3 || r == 4;
        }

        public struct Line { public int At; public bool Wide; }

        // centre lines of the streets (in tiles) between a and b, with their width
        public List<Line> Lines(double a, double b)
        {
            var output = new List<Line>();
            for (int k = (int)Math.Floor(a / BLOCK) - 1; k <= (int)Math.Ceiling(b / BLOCK); k++) output.Add(new Line { At = k * BLOCK + 4, Wide = Wide(k) });
            return output;
        }
    }

    public sealed class MapResult
    {
        public GameMap Map;
        public List<StartPos> Starts;
        public List<Field> Fields;
    }

    public static class MapGen
    {
        // maximal runs of non-street tiles in [a, b]
        static List<int[]> BlockRuns(Func<int, bool> at, int a, int b)
        {
            var runs = new List<int[]>();
            for (int x = a; x <= b;)
            {
                if (at(x)) { x++; continue; }
                int e = x;
                while (e + 1 <= b && !at(e + 1)) e++;
                runs.Add(new[] { x, e });
                x = e + 1;
            }
            return runs;
        }

        static readonly int[][] Cut4 = { new[] { 4 }, new[] { 2, 2 } };
        static readonly int[][] Cut5 = { new[] { 5 }, new[] { 2, 3 }, new[] { 3, 2 } };
        static readonly int[][] Cut6 = { new[] { 3, 3 }, new[] { 2, 4 }, new[] { 4, 2 }, new[] { 6 } };

        // Split a block's buildable core into one to four buildings that touch each other (no alleys:
        // gaps narrower than a tank would only trap units).
        static List<Rect> SplitLots(Rect r, Mulberry32 rnd)
        {
            int w = r.X1 - r.X0 + 1, h = r.Y1 - r.Y0 + 1;
            int[] Cut(int len)
            {
                if (len <= 3) return new[] { len };
                int[][] opts = len == 4 ? Cut4 : len == 5 ? Cut5 : len == 6 ? Cut6 : new[] { new[] { len } };
                return opts[(int)Math.Floor(rnd.Next() * opts.Length)];
            }
            int[] xs = Cut(w);
            int[] ys = h >= 4 && rnd.Next() < 0.45 ? Cut(h) : new[] { h };
            var output = new List<Rect>();
            int y = r.Y0;
            foreach (int dy in ys)
            {
                int x = r.X0;
                foreach (int dx in xs) { output.Add(new Rect(x, y, x + dx - 1, y + dy - 1)); x += dx; }
                y += dy;
            }
            return output;
        }

        // Shrink a lot until it stays clear of base squares and parks (and one tile away from them);
        // null when less than 2x2 is left.
        static Rect? TrimLot(Rect lot, Func<Rect, bool> hits)
        {
            Rect? best = null;
            int area = 0;
            for (int a = 0; a <= 3; a++) for (int b = 0; b <= 3; b++) for (int c = 0; c <= 3; c++) for (int e = 0; e <= 3; e++)
            {
                var r = new Rect(lot.X0 + a, lot.Y0 + b, lot.X1 - c, lot.Y1 - e);
                int w = r.X1 - r.X0 + 1, h = r.Y1 - r.Y0 + 1;
                if (w < 2 || h < 2 || w * h <= area) continue;
                bool trimmed = a != 0 || b != 0 || c != 0 || e != 0;
                if (trimmed ? hits(new Rect(r.X0 - 1, r.Y0 - 1, r.X1 + 1, r.Y1 + 1)) : hits(r)) continue;
                best = r; area = w * h;
            }
            return best;
        }

        static Structure MakeStructure(Rect lot, Mulberry32 rnd, double tall)
        {
            double roll = rnd.Next();
            int ruin = roll < 0.05 ? 3 : roll < 0.32 ? 2 : roll < 0.68 ? 1 : 0;
            int floors = ruin == 3 ? 1 : 3 + (int)Math.Floor(rnd.Next() * (2 + tall * 3));
            int style = (int)Math.Floor(rnd.Next() * 3);
            int seed = (int)Math.Floor(rnd.Next() * 1e6);
            return new Structure { X0 = lot.X0, Y0 = lot.Y0, X1 = lot.X1, Y1 = lot.Y1, Floors = floors, Style = style, Ruin = ruin, Seed = seed };
        }

        public static MapResult Generate(uint seed = 1, int size = 64, int players = 2, string land = "hills")
        {
            int n = JsMath.RoundInt(size / (double)StreetPlan.BLOCK) * StreetPlan.BLOCK;
            var rand = new Mulberry32(seed);
            var noise = new Noise(rand);
            var map = new GameMap(n) { City = true, Seed = seed, Land = land ?? "hills" };
            double c = (n - 1) / 2.0;
            var plan = new StreetPlan(n);
            int Idx(int x, int y) => y * n + x;

            // 1. Nearly flat ground: a city sits on levelled land.
            for (int y = 0; y < n; y++) for (int x = 0; x < n; x++) map.Height[Idx(x, y)] = (float)(0.5 + (noise.Fbm(x * 0.05, y * 0.05, 3) - 0.5) * 0.06);

            // 2. Streets everywhere, lots in between (blocks fill them later).
            for (int y = 0; y < n; y++) for (int x = 0; x < n; x++) map.Terrain[Idx(x, y)] = plan.At(x) || plan.At(y) ? T.ROAD : T.LOT;

            // 3. Start corners with cleared squares for the bases.
            int m = JsMath.RoundInt(4 + n * 0.06);
            var corners = new Tile[4];
            for (int k = 0; k < 4; k++) corners[k] = GameMap.RotTile(m, m, k, n);
            int[] startOrder = players == 2 ? new[] { 0, 2 } : players == 3 ? new[] { 0, 1, 2 } : new[] { 0, 1, 2, 3 };
            var starts = new List<StartPos>();
            foreach (int k in startOrder) starts.Add(new StartPos { X = corners[k].X, Y = corners[k].Y, Corner = k });
            var zone = new byte[n * n]; // 1 base square, 2 park
            void Disk(double cx, double cy, double r, Action<int, int> fn)
            {
                for (int y = (int)Math.Floor(cy - r); y <= (int)Math.Ceiling(cy + r); y++)
                    for (int x = (int)Math.Floor(cx - r); x <= (int)Math.Ceiling(cx + r); x++)
                        if (map.Inside(x, y) && JsMath.Hypot(x - cx, y - cy) <= r) fn(x, y);
            }
            int Rb = JsMath.RoundInt(n * 0.14);
            map.Corners = corners;
            map.BaseR = Rb;
            foreach (var cc in corners) Disk(cc.X, cc.Y, Rb, (x, y) => zone[Idx(x, y)] = 1);

            // 4. Parks: the green zones. A home park beside each base, one on the middle of each edge,
            //    one on each diagonal and a large rich one in the centre.
            var fields = new List<Field>();
            void AddField(string kind, double rich, List<int[]> canon, int turns = 4)
            {
                for (int k = 0; k < turns; k++)
                {
                    var f = new Field { Id = fields.Count, Kind = kind, Rich = rich, Main = kind == "home" };
                    foreach (var xy in canon)
                    {
                        var p = GameMap.RotTile(xy[0], xy[1], k, n);
                        if (!map.Inside(p.X, p.Y)) continue;
                        int i = Idx(p.X, p.Y);
                        if (map.FieldId[i] >= 0) continue;
                        map.FieldId[i] = (short)f.Id;
                        zone[i] = 2;
                        f.Tiles.Add(i);
                    }
                    if (f.Tiles.Count > 0) fields.Add(f);
                }
            }
            List<int[]> RectTiles(int x0, int y0, int x1, int y1)
            {
                var output = new List<int[]>();
                for (int y = y0; y <= y1; y++) for (int x = x0; x <= x1; x++) output.Add(new[] { x, y });
                return output;
            }
            List<int[]> Round(int x0, int y0, int x1, int y1) =>
                RectTiles(x0, y0, x1, y1).FindAll(t => !((t[0] == x0 || t[0] == x1) && (t[1] == y0 || t[1] == y1)));
            AddField("home", 1, Round(1, JsMath.RoundInt(n * 0.2), JsMath.RoundInt(n * 0.11), JsMath.RoundInt(n * 0.31)));
            AddField("edge", 1.2, Round(n / 2 - 4, 1, n / 2 + 3, JsMath.RoundInt(n * 0.1)));
            int dg = JsMath.RoundInt(n * 0.31);
            AddField("mid", 1, Round(dg - 2, dg - 2, dg + 2, dg + 2));
            var central = new List<int[]>();
            Disk(c, c, Math.Max(3.6, n * 0.085), (x, y) => central.Add(new[] { x, y }));
            AddField("centre", 1.5, central, 1);
            foreach (var f in fields)
            {
                double sx = 0, sy = 0;
                foreach (int i in f.Tiles) { sx += i % n; sy += i / n; }
                f.Cx = sx / f.Tiles.Count; f.Cy = sy / f.Tiles.Count;
            }

            // 5. City blocks. Each block is generated once for its set of rotated twins, then copied.
            var runs = BlockRuns(plan.At, 0, n - 1);
            var structures = new List<Structure>();
            void Set(int x, int y, byte t) { if (map.Inside(x, y) && zone[Idx(x, y)] == 0) map.Terrain[Idx(x, y)] = t; }
            bool InZone(Rect r)
            {
                for (int y = r.Y0; y <= r.Y1; y++) for (int x = r.X0; x <= r.X1; x++) if (map.Inside(x, y) && zone[Idx(x, y)] != 0) return true;
                return false;
            }
            int Key(Rect r) => r.Y0 * n + r.X0;
            int seedMix = unchecked((int)(uint)((ulong)seed * 7919UL));
            foreach (var yr in runs) foreach (var xr in runs)
            {
                int x0 = xr[0], x1 = xr[1], y0 = yr[0], y1 = yr[1];
                var R = new Rect(x0, y0, x1, y1);
                var twins = new Rect[4];
                for (int k = 0; k < 4; k++) twins[k] = GameMap.RotRect(R, k, n);
                bool skip = false;
                foreach (var tw in twins) if (Key(tw) < Key(R)) skip = true;
                if (skip) continue; // generated from its canonical twin
                bool selfTwin = Key(twins[1]) == Key(R) || Key(twins[2]) == Key(R) || Key(twins[3]) == Key(R);
                int open = 0;
                for (int y = y0; y <= y1; y++) for (int x = x0; x <= x1; x++) if (zone[Idx(x, y)] == 0) open++;
                var rnd = new Mulberry32(seedMix ^ JsMath.Imul(Key(R) + 1, unchecked((int)2654435761u)));
                double d = JsMath.Hypot((x0 + x1) / 2.0 - c, (y0 + y1) / 2.0 - c) / (n / 2.0);
                var tiles = new List<int[]>();
                var structs = new List<Structure>();
                if (selfTwin || open < 6)
                {
                    // inside a base square or a park: open ground
                }
                else if (rnd.Next() < 0.82 + 0.15 * (1 - d))
                {
                    // sidewalks on the sides that face a street, buildings on the rest
                    var core = R;
                    if (x0 > 0 && R.X1 - R.X0 >= 3) core.X0++;
                    if (x1 < n - 1 && R.X1 - R.X0 >= 3) core.X1--;
                    if (y0 > 0 && R.Y1 - R.Y0 >= 3) core.Y0++;
                    if (y1 < n - 1 && R.Y1 - R.Y0 >= 3) core.Y1--;
                    for (int y = y0; y <= y1; y++) for (int x = x0; x <= x1; x++) tiles.Add(new[] { x, y, T.PAVE });
                    foreach (var whole in SplitLots(core, rnd))
                    {
                        // lots reaching into a base square or a park give way to it; now and then one is just empty
                        Rect? lot = TrimLot(whole, InZone);
                        bool empty = !lot.HasValue || rnd.Next() < 0.05;
                        for (int y = whole.Y0; y <= whole.Y1; y++) for (int x = whole.X0; x <= whole.X1; x++)
                        {
                            if (!empty && x >= lot.Value.X0 && x <= lot.Value.X1 && y >= lot.Value.Y0 && y <= lot.Value.Y1) continue;
                            tiles.Add(new[] { x, y, T.LOT });
                        }
                        if (empty) continue;
                        var s = MakeStructure(lot.Value, rnd, 1 - d);
                        structs.Add(s);
                        for (int y = lot.Value.Y0; y <= lot.Value.Y1; y++) for (int x = lot.Value.X0; x <= lot.Value.X1; x++) tiles.Add(new[] { x, y, T.BUILDING });
                    }
                }
                else if (rnd.Next() < 0.45)
                {
                    for (int y = y0; y <= y1; y++) for (int x = x0; x <= x1; x++) tiles.Add(new[] { x, y, T.PAVE }); // car park
                }
                for (int k = 0; k < 4; k++)
                {
                    foreach (var t in tiles) { var p = GameMap.RotTile(t[0], t[1], k, n); Set(p.X, p.Y, (byte)t[2]); }
                    foreach (var s in structs) structures.Add(s.Moved(GameMap.RotRect(s.Rect, k, n)));
                }
            }

            // 6. Base squares and parks are open ground; blocked tiles are the building footprints.
            for (int i = 0; i < n * n; i++)
            {
                if (zone[i] != 0) map.Terrain[i] = T.GROUND;
                map.Block[i] = map.Terrain[i] == T.BUILDING ? GameMap.BLOCK_TERRAIN : (byte)0;
            }

            // 7. Anything units cannot reach becomes rubble.
            var seen = new byte[n * n];
            var q = new Stack<int>();
            int first = Idx(starts[0].X, starts[0].Y);
            q.Push(first);
            seen[first] = 1;
            int[] DX = { 1, -1, 0, 0 }, DY = { 0, 0, 1, -1 };
            while (q.Count > 0)
            {
                int i = q.Pop();
                int x = i % n, y = i / n;
                for (int k = 0; k < 4; k++)
                {
                    int nx = x + DX[k], ny = y + DY[k];
                    if (!map.Inside(nx, ny)) continue;
                    int j = Idx(nx, ny);
                    if (seen[j] != 0 || map.Block[j] != 0) continue;
                    seen[j] = 1;
                    q.Push(j);
                }
            }
            for (int i = 0; i < n * n; i++)
            {
                if (seen[i] != 0 || map.Block[i] != 0) continue;
                map.Terrain[i] = T.BUILDING;
                map.Block[i] = GameMap.BLOCK_TERRAIN;
                int fid = map.FieldId[i];
                if (fid >= 0) { map.FieldId[i] = -1; fields[fid].Tiles.Remove(i); }
                structures.Add(new Structure { X0 = i % n, Y0 = i / n, X1 = i % n, Y1 = i / n, Floors = 1, Style = 0, Ruin = 3, Seed = i });
            }
            map.Structures = structures;
            return new MapResult { Map = map, Starts = starts, Fields = fields };
        }

        // Buildings outside the playable map, so the city runs on past its edge. Same street grid,
        // taller and denser; purely scenery.
        public static List<Structure> BorderStructures(GameMap map, int border)
        {
            int n = map.W;
            var plan = new StreetPlan(n);
            var runs = BlockRuns(plan.At, -border, n - 1 + border);
            var rnd = new Mulberry32(unchecked((int)map.Seed) ^ 0x5eed);
            var output = new List<Structure>();
            foreach (var yr in runs) foreach (var xr in runs)
            {
                int x0 = xr[0], x1 = xr[1], y0 = yr[0], y1 = yr[1];
                // the part of the block that lies outside the map
                var parts = new List<Rect>();
                if (x1 < 0 || y1 < 0 || x0 >= n || y0 >= n) parts.Add(new Rect(x0, y0, x1, y1));
                else
                {
                    if (x0 < 0) parts.Add(new Rect(x0, y0, -1, y1));
                    if (x1 >= n) parts.Add(new Rect(n, y0, x1, y1));
                    int ix0 = Math.Max(0, x0), ix1 = Math.Min(n - 1, x1);
                    if (y0 < 0) parts.Add(new Rect(ix0, y0, ix1, -1));
                    if (y1 >= n) parts.Add(new Rect(ix0, n, ix1, y1));
                }
                foreach (var p in parts)
                {
                    var core = new Rect(p.X0 + (p.X1 - p.X0 >= 3 ? 1 : 0), p.Y0 + (p.Y1 - p.Y0 >= 3 ? 1 : 0), p.X1 - (p.X1 - p.X0 >= 3 ? 1 : 0), p.Y1 - (p.Y1 - p.Y0 >= 3 ? 1 : 0));
                    foreach (var lot in SplitLots(core, rnd)) output.Add(MakeStructure(lot, rnd, 1.4));
                }
            }
            return output;
        }
    }
}
