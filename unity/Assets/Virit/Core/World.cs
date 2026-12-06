// Game simulation. No engine code here, so it also runs headless for AI-vs-AI tests.
// A straight port of the JavaScript version: same rules, same random sequence, same results.
using System;
using System.Collections.Generic;
using System.Linq;

namespace Virit.Core
{
    public sealed class Spot
    {
        public int Tx, Ty;
        public double Amount;
    }

    public sealed class FieldNearResult
    {
        public double Total;
        public readonly List<int> Tiles = new List<int>();
    }

    public sealed partial class World
    {
        const int TILE = Config.TILE;
        const double TAU = JsMath.TAU;

        public static double Dist(double ax, double ay, double bx, double by) => JsMath.Hypot(ax - bx, ay - by);

        public static double AngleDiff(double a, double b)
        {
            double d = (b - a) % TAU;
            if (d > Math.PI) d -= TAU;
            if (d < -Math.PI) d += TAU;
            return d;
        }

        static double TurnToward(double a, double b, double max)
        {
            double d = AngleDiff(a, b);
            return Math.Abs(d) <= max ? b : a + JsMath.Sign(d) * max;
        }

        public readonly uint Seed;
        public readonly Mulberry32 Rand;
        public readonly GameMap Map;
        public readonly PathFinder Pf;
        public readonly List<Field> Fields;
        public double Time;
        public int TickN, SquadN;
        public int NextId = 1;
        public readonly List<Unit> Units = new List<Unit>();
        public readonly List<Building> Buildings = new List<Building>();
        public readonly List<Corpse> Corpses = new List<Corpse>();
        public List<Projectile> Projectiles = new List<Projectile>();
        public readonly List<Cloud> Clouds = new List<Cloud>();
        public readonly List<GameEvent> Events = new List<GameEvent>();
        readonly Queue<Unit> pathQueue = new Queue<Unit>();
        public readonly List<Ai> Ais = new List<Ai>();
        public string Result;
        public bool AnyDead;

        public readonly int CellSize = 64, Cw, Ch;
        readonly List<Unit>[] cells;

        // green zones: virit left in each tile, its cap, and a version the renderer watches
        public readonly float[] FieldAmt, FieldMax;
        public int FieldVersion;
        double fieldT = 1;
        bool fieldDirty;
        // the Weave's web: strength 0..1 and owner per tile; purifiers clear it
        public readonly float[] Web;
        public readonly sbyte[] WebOwner, WebCover;
        public readonly byte[] Purified;
        public int WebVersion;
        double webT;
        // fog of war for the viewer (-1: no fog)
        public readonly int Viewer;
        public readonly byte[] Visible, Explored;
        public int FogVersion;
        readonly List<int[]> circles = new List<int[]>();
        public readonly List<Player> Players = new List<Player>();

        public World(WorldOptions opts)
        {
            Seed = opts.Seed == 0 ? 1 : opts.Seed;
            Rand = new Mulberry32(Seed ^ 0x9e3779b9u);
            var gen = MapGen.Generate(Seed, opts.Size, opts.Players.Count, opts.Land);
            Map = gen.Map;
            Pf = new PathFinder(Map);
            Fields = gen.Fields;
            Cw = (int)Math.Ceiling(Map.PxW / (double)CellSize);
            Ch = (int)Math.Ceiling(Map.PxH / (double)CellSize);
            cells = new List<Unit>[Cw * Ch];
            for (int i = 0; i < cells.Length; i++) cells[i] = new List<Unit>();
            int n = Map.W * Map.H;
            FieldAmt = new float[n];
            FieldMax = new float[n];
            double rich = opts.Rich == 0 ? 1 : opts.Rich;
            foreach (var f in Fields)
            {
                f.Total = 0; f.Max = 0;
                foreach (int i in f.Tiles) { FieldMax[i] = FieldAmt[i] = (float)(Econ.FieldMax * f.Rich * rich); f.Total += FieldMax[i]; }
                f.Max = f.Total;
            }
            Web = new float[n];
            WebOwner = new sbyte[n];
            for (int i = 0; i < n; i++) WebOwner[i] = -1;
            Purified = new byte[n];
            WebCover = new sbyte[n];
            Viewer = opts.Viewer;
            Visible = new byte[n];
            Explored = new byte[n];
            for (int r = 0; r <= 14; r++)
            {
                var list = new List<int>();
                for (int dy = -r; dy <= r; dy++) for (int dx = -r; dx <= r; dx++) if (dx * dx + dy * dy <= r * r + r) { list.Add(dx); list.Add(dy); }
                circles.Add(list.ToArray());
            }

            var colorUse = new Dictionary<Faction, int> { { Faction.Humans, 0 }, { Faction.Infected, 0 } };
            for (int i = 0; i < opts.Players.Count; i++)
            {
                var po = opts.Players[i];
                int colorIdx = po.Color ?? Config.FactionColors[po.Faction][colorUse[po.Faction]++ % 4];
                Players.Add(new Player {
                    Id = i, Faction = po.Faction, ColorIdx = colorIdx, Color = Config.SlotColors[colorIdx],
                    Res = Config.Factions[po.Faction].StartRes, Ai = po.Ai,
                    Income = po.Ai != null ? Config.Difficulty[po.Ai].Income : 1,
                    Start = gen.Starts[i],
                });
            }

            var hqs = new List<Building>();
            foreach (var p in Players)
            {
                var F = Config.Factions[p.Faction];
                var b = AddBuilding(F.Hq, p.Id, p.Start.X - 1, p.Start.Y - 1, true, true);
                if (b.Def.Web != 0) b.WebR = b.Def.Web;
                hqs.Add(b);
            }
            UpdateWeb(true);
            for (int i = 0; i < Players.Count; i++) SetupStart(Players[i], hqs[i]);
            RecountSupply();
            UpdateFog();
        }

        public void Emit(GameEvent e)
        {
            if (Events.Count < 600) Events.Add(e);
        }

        // ---------- creation ----------
        public Unit AddUnit(string kind, int owner, double x, double y)
        {
            var u = new Unit(this, kind, owner, x, y);
            Units.Add(u);
            return u;
        }

        public Building AddBuilding(string kind, int owner, int tx, int ty, bool built, bool silent = false)
        {
            var b = new Building(this, kind, owner, tx, ty, built);
            for (int y = ty; y < ty + b.Size; y++) for (int x = tx; x < tx + b.Size; x++) Map.SetBlock(x, y, GameMap.BLOCK_BUILDING, true, b);
            Buildings.Add(b);
            if (built) OnBuilt(b, silent);
            return b;
        }

        void AddCorpse(Unit u)
        {
            if (Corpses.Count > 160) Corpses.RemoveAt(0);
            Corpses.Add(new Corpse(this, u));
        }

        void SetupStart(Player p, Building hq)
        {
            var F = Config.Factions[p.Faction];
            double cx = Map.W / 2.0, cy = Map.H / 2.0;
            double dx = JsMath.Sign(cx - p.Start.X), dy = JsMath.Sign(cy - p.Start.Y);
            for (int k = 0; k < F.StartWorkers; k++)
            {
                var f = Map.NearestFree(p.Start.X + dx * 3 + (k % 2) * dx, p.Start.Y + dy * 3 + (k >> 1) * dy, p.Start.X, p.Start.Y, 6);
                if (!f.HasValue) continue;
                AddUnit(F.Worker, p.Id, (f.Value.X + 0.5) * TILE + (k - 1.5) * 4, (f.Value.Y + 0.5) * TILE);
            }
            if (F.StartExtra == "root")
            {
                var spot = FindRootSpot(p.Id, hq.X, hq.Y, 12);
                if (spot != null) AddBuilding("root", p.Id, spot.Tx, spot.Ty, true, true);
            }
        }

        void OnBuilt(Building b, bool silent = false)
        {
            b.Built = true;
            b.Progress = 1;
            if (!silent) Emit(new GameEvent { Type = "built", Owner = b.Owner, Kind = b.Kind, X = b.X, Y = b.Y });
            // an extraction plant rolls out its first harvester
            if (b.Def.FreeUnit != null) SpawnFrom(b, b.Def.FreeUnit);
        }

        // ---------- green zones ----------
        public int FieldAt(double x, double y) => Map.FieldId[TileIdx(x, y)];

        public FieldTarget MakeFieldTarget(int fid, int i)
        {
            var f = Fields[fid];
            int w = Map.W;
            return new FieldTarget {
                Type = EntityType.Field, Id = fid, Tile = i, X = (i % w + 0.5) * TILE, Y = (i / w + 0.5) * TILE,
                Amount = f.Total, Max = f.Max, Owner = -1, Radius = TILE * 0.5,
            };
        }

        // virit within r of (x, y): the sum, and the tiles that hold it
        public FieldNearResult FieldNear(double x, double y, double r)
        {
            int w = Map.W;
            var output = new FieldNearResult();
            int x0 = Math.Max(0, (int)Math.Floor((x - r) / TILE)), x1 = Math.Min(w - 1, (int)Math.Floor((x + r) / TILE));
            int y0 = Math.Max(0, (int)Math.Floor((y - r) / TILE)), y1 = Math.Min(Map.H - 1, (int)Math.Floor((y + r) / TILE));
            for (int ty = y0; ty <= y1; ty++) for (int tx = x0; tx <= x1; tx++)
            {
                int i = ty * w + tx;
                if (FieldAmt[i] <= 0 || Dist((tx + 0.5) * TILE, (ty + 0.5) * TILE, x, y) > r) continue;
                output.Total += FieldAmt[i];
                output.Tiles.Add(i);
            }
            return output;
        }

        double TakeField(int i, double amount)
        {
            double take = Math.Min(amount, FieldAmt[i]);
            if (take <= 0) return 0;
            FieldAmt[i] = (float)(FieldAmt[i] - take);
            int fid = Map.FieldId[i];
            if (fid >= 0) Fields[fid].Total -= take;
            fieldDirty = true;
            return take;
        }

        // roots drink evenly from the ground around them
        double DrainField(double x, double y, double r, double amount)
        {
            var near = FieldNear(x, y, r);
            if (near.Total <= 0) return 0;
            double k = Math.Min(1, amount / near.Total);
            double got = 0;
            foreach (int i in near.Tiles) got += TakeField(i, FieldAmt[i] * k);
            return got;
        }

        void RegrowFields()
        {
            foreach (var f in Fields)
            {
                foreach (int i in f.Tiles)
                {
                    double a = FieldAmt[i], mx = FieldMax[i];
                    if (a >= mx) continue;
                    double g = Math.Min(mx - a, Econ.FieldRegrow);
                    FieldAmt[i] = (float)(a + g);
                    f.Total += g;
                }
            }
            FieldVersion++;
        }

        public Spot FindRootSpot(int pid, double x, double y, int maxTiles)
        {
            int cx = (int)Math.Floor(x / TILE), cy = (int)Math.Floor(y / TILE);
            Spot best = null;
            double bestScore = double.NegativeInfinity;
            double r = Config.Buildings["root"].DrainR * TILE;
            var roots = new List<Building>();
            foreach (var b in Buildings) if (!b.Dead && b.Def.Drain != 0) roots.Add(b);
            for (int ty = cy - maxTiles; ty <= cy + maxTiles; ty++)
            {
                for (int tx = cx - maxTiles; tx <= cx + maxTiles; tx++)
                {
                    if (!CanPlace(pid, "root", tx, ty)) continue;
                    double px = (tx + 1) * TILE, py = (ty + 1) * TILE;
                    double amount = FieldNear(px, py, r).Total;
                    if (amount < 300) continue;
                    // keep roots apart so they do not drink from the same ground
                    int crowd = 0;
                    foreach (var b in roots) if (Dist(b.X, b.Y, px, py) < r * 1.6) crowd++;
                    double score = Math.Min(amount, 2500) / 25 - crowd * 120 - Dist(px, py, x, y) / TILE;
                    if (score > bestScore) { bestScore = score; best = new Spot { Tx = tx, Ty = ty, Amount = amount }; }
                }
            }
            return best;
        }

        public Building NearestRefinery(int owner, double x, double y)
        {
            Building best = null;
            double bd = double.PositiveInfinity;
            foreach (var b in Buildings)
            {
                if (b.Dead || !b.Built || b.Owner != owner || !b.Def.Refinery) continue;
                double d = Dist(x, y, b.X, b.Y);
                if (d < bd) { bd = d; best = b; }
            }
            return best;
        }

        // ---------- queries ----------
        public bool IsEnemy(int a, int b) => a >= 0 && b >= 0 && a != b;

        public bool ValidTarget(int owner, Entity t) =>
            t != null && !t.Dead && (t.Type == EntityType.Unit || t.Type == EntityType.Building) && IsEnemy(owner, t.Owner);

        // aircraft are reached only by anti-air weapons
        public bool CanHit(Actor src, Entity t) =>
            !(t != null && t.Type == EntityType.Unit && t.Air != 0) || (src.Weapon != null && src.Weapon.Aa != 0);

        public double RectDist(Building b, double x, double y)
        {
            double x0 = b.Tx * TILE, y0 = b.Ty * TILE, x1 = x0 + b.Size * TILE, y1 = y0 + b.Size * TILE;
            double dx = x < x0 ? x0 - x : x > x1 ? x - x1 : 0;
            double dy = y < y0 ? y0 - y : y > y1 ? y - y1 : 0;
            return JsMath.Hypot(dx, dy);
        }

        public double EdgeDist(Entity src, Entity t)
        {
            double sr = src.Type == EntityType.Unit ? src.Radius : 0;
            if (t.Type == EntityType.Building) return Math.Max(0, RectDist((Building)t, src.X, src.Y) - sr);
            return Math.Max(0, Dist(src.X, src.Y, t.X, t.Y) - sr - t.Radius);
        }

        // range of spatial-hash cells around a point
        void CellRange(double x, double y, double r, out int x0, out int x1, out int y0, out int y1)
        {
            int cs = CellSize;
            x0 = Math.Max(0, (int)Math.Floor((x - r) / cs)); x1 = Math.Min(Cw - 1, (int)Math.Floor((x + r) / cs));
            y0 = Math.Max(0, (int)Math.Floor((y - r) / cs)); y1 = Math.Min(Ch - 1, (int)Math.Floor((y + r) / cs));
        }

        // units near a point (as of the last movement step), into a reusable list
        public List<Unit> UnitsNear(double x, double y, double r, List<Unit> into)
        {
            into.Clear();
            CellRange(x, y, r, out int x0, out int x1, out int y0, out int y1);
            for (int cy = y0; cy <= y1; cy++) for (int cx = x0; cx <= x1; cx++)
            {
                var cell = cells[cy * Cw + cx];
                for (int i = 0; i < cell.Count; i++) into.Add(cell[i]);
            }
            return into;
        }

        public int TileIdx(double x, double y)
        {
            int tx = Math.Max(0, Math.Min(Map.W - 1, (int)Math.Floor(x / TILE)));
            int ty = Math.Max(0, Math.Min(Map.H - 1, (int)Math.Floor(y / TILE)));
            return ty * Map.W + tx;
        }

        public bool IsVisible(Entity e)
        {
            if (Viewer < 0 || e.Owner == Viewer) return true;
            if (e is Building b)
            {
                for (int y = b.Ty; y < b.Ty + b.Size; y++) for (int x = b.Tx; x < b.Tx + b.Size; x++) if (Visible[y * Map.W + x] != 0) return true;
                return false;
            }
            return Visible[TileIdx(e.X, e.Y)] == 1;
        }

        public Actor FindTarget(Actor src, double range)
        {
            int owner = src.Owner;
            double minR = src.Weapon != null && src.Weapon.MinRange != 0 ? src.Weapon.MinRange * TILE : 0;
            bool aa = src.Weapon != null && src.Weapon.Aa != 0;
            Actor best = null;
            double bestScore = double.PositiveInfinity;
            CellRange(src.X, src.Y, range + 24, out int x0, out int x1, out int y0, out int y1);
            for (int cy = y0; cy <= y1; cy++) for (int cx = x0; cx <= x1; cx++)
            {
                var cell = cells[cy * Cw + cx];
                for (int i = 0; i < cell.Count; i++)
                {
                    var v = cell[i];
                    if (v.Dead || !IsEnemy(owner, v.Owner) || (v.Def.Air != 0 && !aa)) continue;
                    double d = EdgeDist(src, v);
                    if (d > range || d < minR) continue;
                    double score = d - (v.Weapon != null && v.Def.Role != UnitRole.Worker ? 96 : 0);
                    if (score < bestScore) { bestScore = score; best = v; }
                }
            }
            if (best != null) return best;
            foreach (var b in Buildings)
            {
                if (b.Dead || !IsEnemy(owner, b.Owner)) continue;
                double d = EdgeDist(src, b);
                if (d > range || d < minR) continue;
                double score = d - (b.Weapon != null ? 64 : 0);
                if (score < bestScore) { bestScore = score; best = b; }
            }
            return best;
        }

        public Corpse NearestCorpse(double x, double y, double maxD)
        {
            Corpse best = null;
            double bd = maxD;
            foreach (var c in Corpses)
            {
                if (c.Dead) continue;
                double d = Dist(x, y, c.X, c.Y);
                if (d < bd) { bd = d; best = c; }
            }
            return best;
        }

        Building NearestDropoff(Unit u)
        {
            Building best = null;
            double bd = double.PositiveInfinity;
            foreach (var b in Buildings)
            {
                if (b.Dead || !b.Built || b.Owner != u.Owner || !b.Def.Dropoff) continue;
                double d = Dist(u.X, u.Y, b.X, b.Y);
                if (d < bd) { bd = d; best = b; }
            }
            return best;
        }

        // what is under a tap at (x, y): a unit, a building, a corpse or a green zone
        public Entity Pick(double x, double y, double slop = 0)
        {
            Unit best = null;
            double bd = double.PositiveInfinity;
            foreach (var u in Units)
            {
                if (u.Dead || !IsVisible(u)) continue;
                double d = Dist(x, y, u.X, u.Y) - u.Radius - slop;
                if (d < 0 && d < bd) { bd = d; best = u; }
            }
            if (best != null) return best;
            foreach (var b in Buildings)
            {
                if (b.Dead) continue;
                if (b.Owner != Viewer && Viewer >= 0 && !b.Seen) continue;
                if (RectDist(b, x, y) <= slop * 0.5) return b;
            }
            foreach (var c in Corpses)
            {
                if (c.Dead || !IsVisible(c)) continue;
                if (Dist(x, y, c.X, c.Y) <= 10 + slop) return c;
            }
            return PickField(x, y);
        }

        public FieldTarget PickField(double x, double y)
        {
            int tx = (int)Math.Floor(x / TILE), ty = (int)Math.Floor(y / TILE);
            if (!Map.Inside(tx, ty)) return null;
            int i = ty * Map.W + tx, fid = Map.FieldId[i];
            if (fid < 0 || (Viewer >= 0 && Explored[i] == 0)) return null;
            return MakeFieldTarget(fid, i);
        }

        // ---------- placement ----------
        public bool ReqMet(int pid, string kind)
        {
            string req = Config.Buildings.TryGetValue(kind, out var bd) ? bd.Req : Config.Units[kind].Req;
            if (req == null) return true;
            foreach (var b in Buildings) if (!b.Dead && b.Built && b.Owner == pid && b.Kind == req) return true;
            return false;
        }

        public bool CanPlace(int pid, string kind, int tx, int ty)
        {
            if (!Config.Buildings.TryGetValue(kind, out var d) || d.Faction != Players[pid].Faction) return false;
            return PlaceProblem(pid, kind, tx, ty) == null;
        }

        // why a building cannot go here: null if it can
        public string PlaceProblem(int pid, string kind, int tx, int ty)
        {
            var d = Config.Buildings[kind];
            for (int y = ty; y < ty + d.Size; y++)
            {
                for (int x = tx; x < tx + d.Size; x++)
                {
                    if (!Map.Free(x, y)) return "cantBuild";
                    int i = y * Map.W + x;
                    // green zones are kept for extraction: only plants and roots stand on them,
                    // and only where the player has seen the ground
                    bool onField = Map.FieldId[i] >= 0;
                    if (d.Field == FieldRule.Only && (!onField || (pid == Viewer && Explored[i] == 0))) return "needField";
                    if (d.Field == FieldRule.Off && onField) return "notOnField";
                    if (Players[pid].Faction == Faction.Infected && !d.Anywhere && (WebOwner[i] != pid || Web[i] < 0.5)) return "needWeb";
                }
            }
            // roots keep apart, so a green zone holds only a few of them
            if (d.Spacing != 0)
            {
                double cx = (tx + d.Size / 2.0) * TILE, cy = (ty + d.Size / 2.0) * TILE, r = d.Spacing * TILE;
                foreach (var b in Buildings) if (!b.Dead && b.Kind == kind && Dist(b.X, b.Y, cx, cy) < r) return "tooClose";
            }
            return null;
        }

        // lay a foundation and send workers to it; null on success, else why not
        public string Place(int pid, string kind, int tx, int ty, List<Unit> workers, out Building building)
        {
            building = null;
            var d = Config.Buildings[kind];
            var p = Players[pid];
            if (!ReqMet(pid, kind)) return "needs";
            if (d.Faction != p.Faction) return "cantBuild";
            string why = PlaceProblem(pid, kind, tx, ty);
            if (why != null) return why;
            if (p.Res < d.Cost) return "noMoney";
            p.Res -= d.Cost;
            building = AddBuilding(kind, pid, tx, ty, false);
            CmdBuild(workers ?? new List<Unit>(), building);
            return null;
        }

        public void CancelBuilding(Building b)
        {
            if (b.Dead || b.Built) return;
            Players[b.Owner].Res += Math.Floor(b.Def.Cost * 0.75);
            RemoveBuilding(b);
            Emit(new GameEvent { Type = "cancel", X = b.X, Y = b.Y, Owner = b.Owner });
        }

        void RemoveBuilding(Building b)
        {
            b.Dead = true;
            for (int y = b.Ty; y < b.Ty + b.Size; y++) for (int x = b.Tx; x < b.Tx + b.Size; x++) Map.SetBlock(x, y, GameMap.BLOCK_BUILDING, false, b);
        }

        // ---------- production ----------
        public int CountKind(int pid, string kind)
        {
            int c = 0;
            foreach (var u in Units) if (!u.Dead && u.Owner == pid && u.Kind == kind) c++;
            foreach (var b in Buildings) if (!b.Dead && b.Owner == pid) foreach (var q in b.Queue) if (q.Kind == kind) c++;
            return c;
        }

        // queue a unit (or a squad); null on success, else why not
        public string Train(Building b, string kind)
        {
            var ud = Config.Units[kind];
            var p = Players[b.Owner];
            if (!b.Built || b.Dead || b.Def.Trains == null || Array.IndexOf(b.Def.Trains, kind) < 0) return "invalid";
            if (b.Queue.Count >= 5) return "queueFull";
            if (ud.Limit != 0 && CountKind(b.Owner, kind) >= ud.Limit) return "limit";
            if (!ReqMet(b.Owner, kind)) return "needs";
            int cost = Config.BatchCost(kind);
            if (p.Res < cost) return "noMoney";
            p.Res -= cost;
            b.Queue.Add(new TrainItem { Kind = kind });
            return null;
        }

        public void CancelTrain(Building b, int idx)
        {
            if (idx < 0 || idx >= b.Queue.Count) return;
            var q = b.Queue[idx];
            Players[b.Owner].Res += Config.BatchCost(q.Kind);
            if (q.Started) Players[b.Owner].SupplyUsed -= Config.BatchSupply(q.Kind);
            b.Queue.RemoveAt(idx);
        }

        public void SetRally(Building b, double x, double y, Entity target = null)
        {
            b.Rally = new Rally { X = x, Y = y, Target = target };
        }

        // a finished order: one unit, or a whole squad that steps out together and keeps its squad id
        List<Unit> SpawnSquad(Building b, string kind)
        {
            int n = Config.SquadOf(kind);
            if (n == 1) return new List<Unit> { SpawnFrom(b, kind) };
            int squad = ++SquadN;
            var output = new List<Unit>();
            for (int i = 0; i < n; i++)
            {
                var u = SpawnFrom(b, kind, i > 0, true);
                u.Squad = squad;
                output.Add(u);
            }
            var r = b.Rally;
            if (r != null && r.Target != null && !r.Target.Dead) CmdSmart(output, r.Target.X, r.Target.Y, r.Target);
            else if (r != null) CmdMove(output, r.X, r.Y);
            return output;
        }

        Unit SpawnFrom(Building b, string kind, bool quiet = false, bool noOrder = false)
        {
            int ex = b.Tx + b.Size / 2, ey = b.Ty + b.Size;
            // aircraft lift off the pad itself; the rest walk or drive out of the door
            double fx, fy;
            if (Config.Units[kind].Air != 0) { fx = b.X / TILE - 0.5; fy = b.Y / TILE - 0.5; }
            else
            {
                var f = Map.NearestFree(ex, ey, ex, ey + 2, 8);
                if (f.HasValue) { fx = f.Value.X; fy = f.Value.Y; } else { fx = ex; fy = ey; }
            }
            double ux = (fx + 0.5) * TILE + (Rand.Next() - 0.5) * 16;
            double uy = (fy + 0.5) * TILE + (Rand.Next() - 0.5) * 16;
            var u = AddUnit(kind, b.Owner, ux, uy);
            var p = Players[b.Owner];
            p.Stats.Built++;
            if (!quiet) Emit(new GameEvent { Type = "trained", Owner = b.Owner, Kind = kind, X = u.X, Y = u.Y });
            if (noOrder) return u;
            var r = b.Rally;
            bool harv = u.Def.Role == UnitRole.Harvester;
            if (r != null && r.Target != null && !r.Target.Dead) CmdSmart(new List<Unit> { u }, r.Target.X, r.Target.Y, r.Target);
            else if (harv) AutoHarvest(u);
            else if (r != null)
            {
                double mx = r.X + (Rand.Next() - 0.5) * 40;
                double my = r.Y + (Rand.Next() - 0.5) * 40;
                CmdMove(new List<Unit> { u }, mx, my);
            }
            return u;
        }

        // a harvester with nothing to do drives to the nearest zone with virit
        public bool AutoHarvest(Unit u, int fid = -1)
        {
            if (u.Def.Role != UnitRole.Harvester) return false;
            u.Order = new Order { Type = OrderType.Harvest, Field = fid, Tile = -1, Phase = u.Carry >= u.Def.Cap ? Phase.Return : Phase.Go };
            u.IdleT = 0;
            return true;
        }
    }
}
