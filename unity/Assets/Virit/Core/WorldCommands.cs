// Player and AI commands: moving in formation, attacking, building, harvesting.
using System;
using System.Collections.Generic;
using System.Linq;

namespace Virit.Core
{
    public sealed partial class World
    {
        sealed class Slot { public double X, Y; public bool Used; }

        static readonly int[] FDX = { 1, -1, 0, 0, 1, -1, 1, -1 }, FDY = { 0, 0, 1, -1, 1, -1, -1, 1 };

        static bool Big(Unit u) => u.Def.Vehicle || u.Radius > 14;

        // goal points for a group around (x, y): small units share a tile in pairs, vehicles take a whole tile
        public List<P2> Formation(List<Unit> units, double x, double y)
        {
            if (units.Count == 1) return new List<P2> { new P2(x, y) };
            int ftx = (int)Math.Floor(x / TILE), fty = (int)Math.Floor(y / TILE);
            var start = Map.NearestFree(ftx, fty, ftx, fty, 10);
            if (!start.HasValue) return units.Select(_ => new P2(x, y)).ToList();
            var slots = new List<Tile>();
            var seen = new HashSet<int> { start.Value.Y * Map.W + start.Value.X };
            var q = new Queue<Tile>();
            q.Enqueue(start.Value);
            double need = 0;
            foreach (var u in units) need += Big(u) ? 1 : 0.5;
            while (q.Count > 0 && slots.Count < Math.Ceiling(need) + 2)
            {
                var c = q.Dequeue();
                slots.Add(c);
                for (int d = 0; d < 8; d++)
                {
                    int nx = c.X + FDX[d], ny = c.Y + FDY[d], k = ny * Map.W + nx;
                    if (seen.Contains(k) || !Map.Free(nx, ny)) continue;
                    seen.Add(k);
                    q.Enqueue(new Tile(nx, ny));
                }
            }
            // Sub-slots: small units share a tile in pairs.
            var free = new List<Slot>();
            foreach (var s in slots)
            {
                double cx = (s.X + 0.5) * TILE, cy = (s.Y + 0.5) * TILE;
                free.Add(new Slot { X = cx - 7, Y = cy - 5 });
                free.Add(new Slot { X = cx + 7, Y = cy + 5 });
            }
            free[0] = new Slot { X = x, Y = y };
            var order = units.OrderBy(u => Dist(u.X, u.Y, x, y)).ToList();
            var output = new Dictionary<Unit, P2>();
            foreach (var u in order)
            {
                Slot best = null;
                double bd = double.PositiveInfinity;
                foreach (var p in free)
                {
                    if (p.Used) continue;
                    double d = Dist(p.X, p.Y, x, y) * 1.5 + Dist(p.X, p.Y, u.X, u.Y) * 0.2;
                    if (d < bd) { bd = d; best = p; }
                }
                if (best == null) best = new Slot { X = x, Y = y };
                best.Used = true;
                if (Big(u))
                {
                    // a vehicle takes the whole tile: mark the paired sub-slot used
                    int idx = free.IndexOf(best);
                    if (idx >= 0)
                    {
                        int pi = idx % 2 == 0 ? idx + 1 : idx - 1;
                        if (pi < free.Count) free[pi].Used = true;
                    }
                }
                output[u] = new P2(best.X, best.Y);
            }
            return units.Select(u => output[u]).ToList();
        }

        public void CmdMove(List<Unit> units, double x, double y, bool attack = false)
        {
            units = units.Where(u => !u.Dead).ToList();
            if (units.Count == 0) return;
            var slots = Formation(units, x, y);
            for (int i = 0; i < units.Count; i++)
            {
                var u = units[i];
                u.Order = new Order { Type = attack ? OrderType.AMove : OrderType.Move, X = slots[i].X, Y = slots[i].Y };
                u.Target = null;
                u.Resume = null;
                MoveTo(u, slots[i].X, slots[i].Y, 0, true);
            }
        }

        public void CmdAttack(List<Unit> units, Actor target)
        {
            foreach (var u in units)
            {
                if (u.Dead) continue;
                u.Resume = null;
                if (u.Weapon == null) { CmdMove(new List<Unit> { u }, target.X, target.Y); continue; }
                u.Order = new Order { Type = OrderType.Attack, Target = target };
                u.Target = target;
                u.RepathT = 0;
            }
        }

        public void CmdStop(List<Unit> units)
        {
            foreach (var u in units)
            {
                u.Order = null; u.Target = null; u.Resume = null;
                StopMove(u);
                u.Home = new P2(u.X, u.Y);
            }
        }

        public void CmdBuild(List<Unit> units, Building b)
        {
            foreach (var u in units)
            {
                if (u.Dead || u.Def.Role != UnitRole.Worker) continue;
                if (u.Order != null && (u.Order.Type == OrderType.Harvest || u.Order.Type == OrderType.Collect))
                {
                    u.Resume = u.Order.Clone();
                    u.Resume.Phase = Phase.Go;
                }
                u.Order = new Order { Type = OrderType.Build, B = b };
                u.Target = null;
            }
        }

        // the right-click of an RTS: attack, harvest, collect, build or move, by what is at the point.
        // Returns what was ordered: "attack", "harvest", "build" or "move".
        public string CmdSmart(List<Unit> units, double x, double y, Entity target)
        {
            units = units.Where(u => !u.Dead).ToList();
            if (units.Count == 0) return "move";
            int owner = units[0].Owner;
            if (target != null && (target.Type == EntityType.Unit || target.Type == EntityType.Building) && IsEnemy(owner, target.Owner))
            {
                CmdAttack(units, (Actor)target);
                return "attack";
            }
            var workers = units.Where(u => u.Def.Role == UnitRole.Worker).ToList();
            var others = units.Where(u => u.Def.Role != UnitRole.Worker).ToList();
            var harvs = units.Where(u => u.Def.Role == UnitRole.Harvester).ToList();
            var faction = Players[owner].Faction;
            if (target is FieldTarget ft && harvs.Count > 0)
            {
                foreach (var u in harvs)
                {
                    u.Order = new Order {
                        Type = OrderType.Harvest, Field = ft.Id, Tile = FieldAmt[ft.Tile] >= Econ.MinTile ? ft.Tile : -1,
                        Phase = u.Carry >= u.Def.Cap ? Phase.Return : Phase.Go,
                    };
                    u.Resume = null;
                }
                var rest = units.Where(u => u.Def.Role != UnitRole.Harvester).ToList();
                if (rest.Count > 0) CmdMove(rest, x, y);
                return "harvest";
            }
            if (target is Building tb && tb.Owner == owner && tb.Built && tb.Def.Refinery && harvs.Count > 0)
            {
                foreach (var u in harvs) u.Order = new Order { Type = OrderType.Harvest, Phase = u.Carry > 0 ? Phase.Return : Phase.Go, Dock = tb };
                var rest = units.Where(u => u.Def.Role != UnitRole.Harvester).ToList();
                if (rest.Count > 0) CmdMove(rest, x, y);
                return "harvest";
            }
            if (target is Corpse corpse && faction == Faction.Infected && workers.Count > 0)
            {
                foreach (var u in workers) { u.Order = new Order { Type = OrderType.Collect, Corpse = corpse, LastX = corpse.X, LastY = corpse.Y }; u.Resume = null; }
                if (others.Count > 0) CmdMove(others, x, y);
                return "harvest";
            }
            if (target is Building own && own.Owner == owner && workers.Count > 0)
            {
                bool needsWork = !own.Built || (faction == Faction.Humans && own.Hp < own.MaxHp);
                if (needsWork)
                {
                    CmdBuild(workers, own);
                    if (others.Count > 0) CmdMove(others, x, y);
                    return "build";
                }
                if (own.Def.Dropoff)
                {
                    foreach (var u in workers) if (u.CarryCorpse > 0) u.Order = new Order { Type = OrderType.Collect, LastX = u.X, LastY = u.Y };
                }
            }
            CmdMove(units, x, y);
            return "move";
        }

        public void MoveTo(Unit u, double x, double y, double near, bool force = false)
        {
            if (force || !u.Dest.HasValue || Math.Abs(u.Dest.Value.X - x) > 12 || Math.Abs(u.Dest.Value.Y - y) > 12)
            {
                u.Dest = new P2(x, y);
                u.Near = near;
                u.Arrived = false;
                u.StuckN = 0;
                u.Path = null;
                RequestPath(u);
            }
            else if (u.Arrived && u.Path == null && !u.PathPending && u.RetryT <= 0 && Dist(u.X, u.Y, x, y) > Math.Max(near, 8) + TILE * 0.75)
            {
                u.Arrived = false;
                u.RetryT = 1;
                RequestPath(u);
            }
        }

        void StopMove(Unit u)
        {
            u.Dest = null;
            u.Path = null;
            u.Arrived = false;
        }

        void RequestPath(Unit u)
        {
            if (u.Def.Air != 0)
            {
                // aircraft fly straight over buildings and ruins
                u.Path = u.Dest.HasValue ? new List<P2> { u.Dest.Value } : null;
                u.Pi = 0;
                u.Arrived = u.Path == null;
                u.ProgT = 0; u.LastX = u.X; u.LastY = u.Y;
                return;
            }
            if (!u.PathPending)
            {
                u.PathPending = true;
                pathQueue.Enqueue(u);
            }
        }

        void ProcessPaths(int budget)
        {
            while (budget-- > 0 && pathQueue.Count > 0)
            {
                var u = pathQueue.Dequeue();
                u.PathPending = false;
                if (u.Dead || !u.Dest.HasValue) continue;
                var p = Pf.Find(u.X, u.Y, u.Dest.Value.X, u.Dest.Value.Y, u.Radius * 0.8);
                u.Pi = 0;
                if (p.Count == 0) { u.Path = null; u.Arrived = true; } else u.Path = p;
                u.ProgT = 0; u.LastX = u.X; u.LastY = u.Y;
            }
        }
    }
}
