// Computer opponent. Works for any faction through building roles. Omniscient (no fog),
// handicapped by think rate and income.
using System;
using System.Collections.Generic;
using System.Linq;

namespace Virit.Core
{
    public sealed class Ai
    {
        const int TILE = Config.TILE;
        static double Dist(double ax, double ay, double bx, double by) => JsMath.Hypot(ax - bx, ay - by);

        readonly World w;
        public readonly int Pid;
        readonly Player p;
        public readonly string Level;
        readonly DifficultyDef cfg;
        readonly FactionDef F;
        double t;
        int wave;
        bool attacking;
        readonly Dictionary<BuildingRole, string> kinds = new Dictionary<BuildingRole, string>();
        Spot rootSpot;

        // what one think step sees
        List<Unit> units, workers, army;
        List<Building> blds, hqs;
        Building main;

        public Ai(World world, int pid, string level)
        {
            w = world;
            Pid = pid;
            p = world.Players[pid];
            Level = level;
            cfg = Config.Difficulty[level];
            F = Config.Factions[p.Faction];
            t = 0.5 + world.Rand.Next() * cfg.Think;
            wave = cfg.Wave;
            foreach (var k in F.Builds)
            {
                var role = Config.Buildings[k].Role;
                if (!kinds.ContainsKey(role)) kinds[role] = k;
            }
        }

        string K(BuildingRole role) => kinds.TryGetValue(role, out var k) ? k : null;

        public void Update(double dt)
        {
            if (!p.Alive) return;
            t -= dt;
            if (t > 0) return;
            t = cfg.Think;
            Think();
        }

        void Think()
        {
            units = new List<Unit>();
            blds = new List<Building>();
            foreach (var u in w.Units) if (!u.Dead && u.Owner == Pid) units.Add(u);
            foreach (var b in w.Buildings) if (!b.Dead && b.Owner == Pid) blds.Add(b);
            workers = units.Where(u => u.Def.Role == UnitRole.Worker).ToList();
            army = units.Where(u => u.Def.Role != UnitRole.Worker && u.Def.Role != UnitRole.Harvester).ToList();
            hqs = blds.Where(b => b.Def.Role == BuildingRole.Hq).ToList();
            main = hqs.FirstOrDefault(b => b.Built) ?? hqs.FirstOrDefault() ?? blds.FirstOrDefault();
            if (main == null) return;
            Economy();
            string plan = PlanBuild();
            if (plan != null && p.Res >= Config.Buildings[plan].Cost) Build(plan);
            Produce(plan);
            Military();
        }

        int Count(string kind, bool builtOnly = false)
        {
            if (kind == null) return 0;
            int c = 0;
            foreach (var b in blds) if (b.Kind == kind && (!builtOnly || b.Built)) c++;
            return c;
        }

        bool Pending(string kind)
        {
            foreach (var b in blds) if (b.Kind == kind && !b.Built) return true;
            return false;
        }

        void Economy()
        {
            bool humans = p.Faction == Faction.Humans;
            var builtHq = hqs.Where(b => b.Built).ToList();
            if (!humans)
            {
                foreach (var u in workers)
                {
                    if (u.Order != null) continue;
                    Corpse c = null;
                    foreach (var b in blds)
                    {
                        c = w.NearestCorpse(b.X, b.Y, TILE * 14);
                        if (c != null) break;
                    }
                    if (c != null) u.Order = new Order { Type = OrderType.Collect, Corpse = c, LastX = c.X, LastY = c.Y };
                }
            }
            // engineers only build; harvesters do the mining
            int target = humans ? (Level == "easy" ? 3 : 4) : Math.Min(4 + builtHq.Count * 2, 10);
            int queued = builtHq.Sum(h => h.Queue.Count);
            if (workers.Count + queued < target)
            {
                var h = builtHq.FirstOrDefault(b => b.Queue.Count == 0);
                if (h != null && p.Res >= Config.Units[F.Worker].Cost) w.Train(h, F.Worker);
            }
            if (humans)
            {
                // harvesters: a few per plant, ordered at the plant itself
                var plants = blds.Where(b => b.Def.Refinery && b.Built).ToList();
                int per = Level == "easy" ? 1 : Level == "normal" ? 2 : 3;
                int have = units.Count(u => u.Def.Role == UnitRole.Harvester);
                foreach (var b in blds) foreach (var q in b.Queue) if (q.Kind == "harvester") have++;
                if (have < plants.Count * per)
                {
                    var b = plants.FirstOrDefault(x => x.Queue.Count == 0);
                    if (b != null && p.Res >= Config.Units["harvester"].Cost) w.Train(b, "harvester");
                }
            }
        }

        string PlanBuild()
        {
            double time = w.Time;
            bool humans = p.Faction == Faction.Humans;
            int prod = blds.Count(b => b.Def.Trains != null && b.Def.Role != BuildingRole.Hq);
            string kSupply = K(BuildingRole.Supply), kBarracks = K(BuildingRole.Barracks), kFactory = K(BuildingRole.Factory);
            string kDefense = K(BuildingRole.Defense), kAir = K(BuildingRole.Air), kHq = K(BuildingRole.Hq);
            if (humans && Count("refinery") == 0) return RefinerySpot() != null ? "refinery" : null;
            if (p.SupplyCap < Config.MAX_SUPPLY && p.SupplyCap - p.SupplyUsed < 3 + prod * 2 && !Pending(kSupply)) return kSupply;
            if (humans && !Pending("refinery") && time > 200 && p.Res > 350 && Count("refinery") < 1 + Math.Min(3, Math.Floor(time / 280)) && RefinerySpot() != null) return "refinery";
            if (!humans)
            {
                // roots grow straight on green zones and spread the web: first around the nests, then out to
                // the nearest zones nobody else holds
                bool rootsBuilding = Pending("root");
                if (!rootsBuilding && Count("root") < Math.Min(12, 3 + hqs.Count * 2 + Math.Floor(time / 180)))
                {
                    foreach (var h in hqs)
                    {
                        if (!h.Built) continue;
                        var spot = w.FindRootSpot(Pid, h.X, h.Y, 8);
                        if (spot != null) { rootSpot = spot; return "root"; }
                    }
                    var near = w.Fields
                        .Where(f => f.Total > 1200 && Dist((f.Cx + 0.5) * TILE, (f.Cy + 0.5) * TILE, main.X, main.Y) < TILE * 30)
                        .Where(f => !w.Buildings.Any(b => !b.Dead && b.Owner != Pid && Dist(b.X, b.Y, (f.Cx + 0.5) * TILE, (f.Cy + 0.5) * TILE) < TILE * 9))
                        .OrderBy(f => Dist(f.Cx, f.Cy, main.X / TILE, main.Y / TILE))
                        .ToList();
                    foreach (var f in near.Take(3))
                    {
                        var spot = w.FindRootSpot(Pid, (f.Cx + 0.5) * TILE, (f.Cy + 0.5) * TILE, 5);
                        if (spot != null) { rootSpot = spot; return "root"; }
                    }
                }
            }
            if (Count(kBarracks) == 0 && ((humans ? Count("refinery", true) > 0 : time > 55) || time > 70)) return kBarracks;
            double early = Level == "hard" ? 110 : Level == "normal" ? 150 : 220;
            if (Count(kBarracks, true) > 0 && Count(kFactory) == 0 && time > early) return kFactory;
            bool enemyInfected = w.Players.Any(q => q.Alive && q.Id != Pid && q.Faction == Faction.Infected);
            if (humans && enemyInfected && Count(kFactory, true) > 0 && Count("purifier") == 0 && time > 300) return "purifier";
            if (Count(kDefense) < cfg.Turrets && Count(kBarracks, true) > 0 && time > 200 && !Pending(kDefense)) return kDefense;
            if (Count(kBarracks) < 2 && time > 330 && p.Res > 300) return kBarracks;
            if (Level != "easy" && Count(kFactory) < 2 && time > 520 && p.Res > 450) return kFactory;
            if (kAir != null && Count(kFactory, true) > 0 && Count(kAir) == 0 && time > (Level == "hard" ? 300 : Level == "normal" ? 380 : 520) && p.Res > Config.Buildings[kAir].Cost) return kAir;
            // turrets that shoot up when the enemy flies
            bool enemyAir = w.Units.Any(u => !u.Dead && u.Owner != Pid && u.Def.Air != 0 && w.IsEnemy(Pid, u.Owner));
            if (enemyAir && Count(kDefense) < cfg.Turrets + 2 && Count(kBarracks, true) > 0 && !Pending(kDefense) && p.Res > Config.Buildings[kDefense].Cost + 100) return kDefense;
            // the Weave spreads to new green zones with more nests (their web carries the roots)
            if (!humans && hqs.Count < 3 && time > 240 && !Pending(kHq) && p.Res > Config.Buildings[kHq].Cost + 50)
            {
                double left = w.FieldNear(main.X, main.Y, TILE * 12).Total;
                if (left < 2500 || time > 600 + hqs.Count * 300) return kHq;
            }
            return null;
        }

        bool Build(string kind)
        {
            var def = Config.Buildings[kind];
            Spot spot;
            if (kind == "root") spot = rootSpot ?? w.FindRootSpot(Pid, main.X, main.Y, 8);
            else if (kind == "refinery") spot = RefinerySpot();
            else if (def.Role == BuildingRole.Hq) spot = ExpansionSpot(kind);
            else if (def.Role == BuildingRole.Defense || def.Role == BuildingRole.Special)
            {
                var front = FrontPoint(main, 5);
                spot = FindSpot(kind, front.X, front.Y);
            }
            else spot = FindSpot(kind, main.X, main.Y);
            rootSpot = null;
            if (spot == null) return false;
            double cx = (spot.Tx + def.Size / 2.0) * TILE, cy = (spot.Ty + def.Size / 2.0) * TILE;
            Unit builder = null;
            double bd = double.PositiveInfinity;
            foreach (var u in workers)
            {
                if (u.Order != null && u.Order.Type == OrderType.Build) continue;
                double d = Dist(u.X, u.Y, cx, cy) + (u.CarryCorpse != 0 ? 200 : 0);
                if (d < bd) { bd = d; builder = u; }
            }
            var r = w.Place(Pid, kind, spot.Tx, spot.Ty, builder != null ? new List<Unit> { builder } : new List<Unit>(), out _);
            return r == null;
        }

        P2 FrontPoint(Entity from, double tiles)
        {
            double cx = w.Map.PxW / 2.0, cy = w.Map.PxH / 2.0;
            double d = Dist(from.X, from.Y, cx, cy);
            if (d == 0) d = 1;
            return new P2(from.X + ((cx - from.X) / d) * tiles * TILE, from.Y + ((cy - from.Y) / d) * tiles * TILE);
        }

        bool MarginOk(int tx, int ty, int s)
        {
            var map = w.Map;
            for (int y = ty - 1; y <= ty + s; y++)
            {
                for (int x = tx - 1; x <= tx + s; x++)
                {
                    if (x >= tx && x < tx + s && y >= ty && y < ty + s) continue;
                    if (!map.Inside(x, y)) continue;
                    if ((map.Block[y * map.W + x] & GameMap.BLOCK_BUILDING) != 0) return false;
                }
            }
            return true;
        }

        // keep ordinary buildings a little off the green zones so harvesters can get in
        bool NearResource(int tx, int ty, int s, int m)
        {
            var map = w.Map;
            for (int y = ty - m; y < ty + s + m; y++) for (int x = tx - m; x < tx + s + m; x++)
                if (map.Inside(x, y) && map.FieldId[y * map.W + x] >= 0) return true;
            return false;
        }

        // a plant beside a rich green zone: our own zones first, nearest to the base; the plant stands
        // on the edge (or just off the zone) so the harvesters keep the virit
        Spot RefinerySpot()
        {
            var map = w.Map;
            int s = Config.Buildings["refinery"].Size;
            var plants = blds.Where(b => b.Def.Refinery).ToList();
            var fields = w.Fields
                .Where(f => f.Total > 2000)
                .Select(f =>
                {
                    double cx = (f.Cx + 0.5) * TILE, cy = (f.Cy + 0.5) * TILE;
                    int mine = plants.Count(b => Dist(b.X, b.Y, cx, cy) < TILE * 9);
                    bool enemy = w.Buildings.Any(b => !b.Dead && b.Owner != Pid && Dist(b.X, b.Y, cx, cy) < TILE * 9);
                    return new { f, score = Dist(cx, cy, main.X, main.Y) + mine * TILE * 60 + (enemy ? TILE * 40 : 0) };
                })
                .OrderBy(o => o.score)
                .ToList();
            foreach (var o in fields.Take(3))
            {
                Spot best = null;
                double bs = double.PositiveInfinity;
                var seen = new HashSet<int>();
                foreach (int i in o.f.Tiles)
                {
                    int fx = i % map.W, fy = i / map.W;
                    for (int dy = -s - 1; dy <= 1; dy++) for (int dx = -s - 1; dx <= 1; dx++)
                    {
                        int tx = fx + dx, ty = fy + dy, k = ty * map.W + tx;
                        if (seen.Contains(k)) continue;
                        seen.Add(k);
                        if (!w.CanPlace(Pid, "refinery", tx, ty)) continue;
                        int on = 0;
                        for (int y = ty; y < ty + s; y++) for (int x = tx; x < tx + s; x++) if (map.FieldId[y * map.W + x] >= 0) on++;
                        double sc = Dist((tx + s / 2.0) * TILE, (ty + s / 2.0) * TILE, main.X, main.Y) / TILE * 0.4 + on * 1.5;
                        if (sc < bs) { bs = sc; best = new Spot { Tx = tx, Ty = ty }; }
                    }
                }
                if (best != null) return best;
            }
            return null;
        }

        Spot FindSpot(string kind, double x, double y)
        {
            int s = Config.Buildings[kind].Size;
            int ax = (int)Math.Floor(x / TILE) - s / 2, ay = (int)Math.Floor(y / TILE) - s / 2;
            Field field = null;
            double fd = double.PositiveInfinity;
            foreach (var f in w.Fields)
            {
                double d = Dist(f.Cx * TILE, f.Cy * TILE, main.X, main.Y);
                if (d < fd) { fd = d; field = f; }
            }
            for (int r = 2; r <= 14; r++)
            {
                Spot best = null;
                double bestScore = double.NegativeInfinity;
                for (int dy = -r; dy <= r; dy++)
                {
                    for (int dx = -r; dx <= r; dx++)
                    {
                        if (Math.Max(Math.Abs(dx), Math.Abs(dy)) != r) continue;
                        int tx = ax + dx, ty = ay + dy;
                        if (!w.CanPlace(Pid, kind, tx, ty)) continue;
                        if (!MarginOk(tx, ty, s)) continue;
                        if (NearResource(tx, ty, s, 2)) continue;
                        double px = (tx + s / 2.0) * TILE, py = (ty + s / 2.0) * TILE;
                        double score = w.Rand.Next() * 20;
                        if (field != null) score += Dist(px, py, (field.Cx + 0.5) * TILE, (field.Cy + 0.5) * TILE) / TILE * 3;
                        if (score > bestScore) { bestScore = score; best = new Spot { Tx = tx, Ty = ty }; }
                    }
                }
                if (best != null) return best;
            }
            return null;
        }

        Spot ExpansionSpot(string kind)
        {
            var fields = w.Fields
                .Select(f =>
                {
                    double cx = (f.Cx + 0.5) * TILE, cy = (f.Cy + 0.5) * TILE;
                    bool taken = w.Buildings.Any(b => !b.Dead && Dist(b.X, b.Y, cx, cy) < TILE * 9);
                    return new { f, amount = f.Total, taken, d = Dist(cx, cy, main.X, main.Y) };
                })
                .Where(o => !o.taken && o.amount > 1500)
                .OrderBy(o => o.d)
                .ToList();
            foreach (var o in fields)
            {
                int fx = JsMath.RoundInt(o.f.Cx), fy = JsMath.RoundInt(o.f.Cy);
                for (int r = 3; r <= 9; r++)
                {
                    for (int dy = -r; dy <= r; dy++) for (int dx = -r; dx <= r; dx++)
                    {
                        if (Math.Max(Math.Abs(dx), Math.Abs(dy)) != r) continue;
                        int tx = fx - 1 + dx, ty = fy - 1 + dy;
                        if (w.CanPlace(Pid, kind, tx, ty) && MarginOk(tx, ty, 3) && !NearResource(tx, ty, 3, 1)) return new Spot { Tx = tx, Ty = ty };
                    }
                }
            }
            return null;
        }

        string PickUnit(Building b)
        {
            int enemyTotal = 0, enemyArmored = 0, enemyInfected = 0, enemyAir = 0;
            foreach (var u in w.Units)
            {
                if (u.Dead || u.Owner == Pid) continue;
                enemyTotal++;
                if (u.Def.Armor == Armor.Armored) enemyArmored++;
                if (u.Def.Faction == Faction.Infected) enemyInfected++;
                if (u.Def.Air != 0) enemyAir++;
            }
            double arm = enemyTotal != 0 ? (double)enemyArmored / enemyTotal : 0.2;
            // enemy aircraft: lean on the troops that can shoot up
            double air = enemyTotal != 0 ? (double)enemyAir / enemyTotal : 0;
            double inf = enemyTotal != 0 ? (double)enemyInfected / enemyTotal : w.Players.Any(q => q.Id != Pid && q.Faction == Faction.Infected) ? 0.8 : 0;
            var keys = new List<string>();
            var weights = new List<double>();
            foreach (var k in b.Def.Trains)
            {
                if (!w.ReqMet(Pid, k)) continue;
                var ud = Config.Units[k];
                if (ud.Limit != 0 && w.CountKind(Pid, k) >= (Level == "hard" ? ud.Limit : 1)) continue;
                double wt;
                switch (k)
                {
                    case "rifleman": wt = 1 + air; break;
                    case "flamer": wt = (0.25 + inf * 1.1) * (1 - air); break;
                    case "rocketeer": wt = 0.3 + arm * 2 + air * 3; break;
                    case "apc": wt = 0.45 + air * 1.5; break;
                    case "tank": wt = 1 * (1 - air * 0.6); break;
                    case "artillery": wt = w.CountKind(Pid, "artillery") < 3 ? 0.4 * (1 - air) : 0; break;
                    case "harvester": wt = 0; break;
                    case "walker": wt = 0.5 * (1 - air); break;
                    case "leaper": wt = 0.8 * (1 - air); break;
                    case "spitter": wt = 0.6 + arm * 1.5 + air * 3; break;
                    case "bloater": wt = 0.35 * (1 - air); break;
                    case "brute": wt = 1 * (1 - air * 0.6); break;
                    case "queen": wt = 3; break;
                    case "gunship": wt = 1; break;
                    case "stinger": wt = 1; break;
                    default: wt = 0.5; break;
                }
                keys.Add(k);
                weights.Add(wt);
            }
            double sum = 0;
            foreach (var x in weights) sum += x;
            if (sum == 0) return null;
            double r = w.Rand.Next() * sum;
            for (int i = 0; i < keys.Count; i++) { r -= weights[i]; if (r <= 0) return keys[i]; }
            return keys[keys.Count - 1];
        }

        void Produce(string plan)
        {
            double reserve = plan != null ? Config.Buildings[plan].Cost * 0.7 : 0;
            foreach (var b in blds)
            {
                if (!b.Built || b.Def.Trains == null || b.Def.Role == BuildingRole.Hq || b.Def.Role == BuildingRole.Eco || b.Queue.Count >= 2) continue;
                string k = PickUnit(b);
                if (k == null) continue;
                if (p.Res - Config.BatchCost(k) < reserve) continue;
                if (p.SupplyUsed + Config.BatchSupply(k) > p.SupplyCap) continue;
                w.Train(b, k);
            }
        }

        Building PickTarget(double x, double y)
        {
            Building best = null;
            double bd = double.PositiveInfinity;
            foreach (var b in w.Buildings)
            {
                if (b.Dead || b.Owner == Pid || b.Owner < 0) continue;
                double d = Dist(x, y, b.X, b.Y);
                if (d < bd) { bd = d; best = b; }
            }
            return best;
        }

        void Military()
        {
            if (army.Count == 0) return;
            // threat: enemies near any of our buildings
            Unit threat = null;
            double td = double.PositiveInfinity;
            foreach (var u in w.Units)
            {
                if (u.Dead || u.Owner == Pid) continue;
                foreach (var b in blds)
                {
                    double d = Dist(u.X, u.Y, b.X, b.Y);
                    if (d < TILE * 11 && d < td) { td = d; threat = u; }
                }
            }
            if (threat != null)
            {
                var defenders = attacking ? army.Where(u => Dist(u.X, u.Y, main.X, main.Y) < TILE * 22).ToList() : army;
                var idle = defenders.Where(u => u.Order == null || u.Order.Type != OrderType.AMove || Dist(u.Order.X, u.Order.Y, threat.X, threat.Y) > TILE * 4).ToList();
                if (idle.Count > 0) w.CmdMove(idle, threat.X, threat.Y, true);
                return;
            }
            int value = 0;
            double sx = 0, sy = 0;
            foreach (var u in army) { value += u.Def.Supply; }
            foreach (var u in army) sx += u.X;
            foreach (var u in army) sy += u.Y;
            double cx = sx / army.Count, cy = sy / army.Count;
            if (!attacking && value >= wave)
            {
                var tg = PickTarget(cx, cy);
                if (tg != null)
                {
                    attacking = true;
                    wave += cfg.WaveGrow;
                    w.CmdMove(army, tg.X, tg.Y, true);
                }
                return;
            }
            if (attacking)
            {
                if (value < Math.Max(4, wave * 0.3))
                {
                    attacking = false;
                    var rally = FrontPoint(main, 5);
                    w.CmdMove(army, rally.X, rally.Y);
                    return;
                }
                var idle = army.Where(u => u.Order == null && u.Target == null).ToList();
                if (idle.Count > 0)
                {
                    var tg = PickTarget(idle[0].X, idle[0].Y);
                    if (tg != null) w.CmdMove(idle, tg.X, tg.Y, true);
                }
                return;
            }
            var rp = FrontPoint(main, 5);
            var far = army.Where(u => u.Order == null && u.Target == null && Dist(u.X, u.Y, rp.X, rp.Y) > TILE * 6).ToList();
            if (far.Count > 0) w.CmdMove(far, rp.X, rp.Y);
        }
    }
}
