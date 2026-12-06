// The simulation step: units think and move, buildings work, shots fly, the web spreads.
using System;
using System.Collections.Generic;

namespace Virit.Core
{
    public sealed partial class World
    {
        public void Tick(double dt)
        {
            Time += dt;
            TickN++;
            RecountSupply();
            ProcessPaths(16);
            foreach (var ai in Ais) ai.Update(dt);
            // alternate the update order every tick so no player always shoots first
            var units = Units;
            var bs = Buildings;
            bool rev = (TickN & 1) != 0;
            for (int k = 0; k < units.Count; k++) { var u = units[rev ? units.Count - 1 - k : k]; if (!u.Dead) UpdateUnit(u, dt); }
            MoveUnits(dt);
            for (int k = 0; k < bs.Count; k++) { var b = bs[rev ? bs.Count - 1 - k : k]; if (!b.Dead) UpdateBuilding(b, dt); }
            UpdateProjectiles(dt);
            UpdateClouds(dt);
            webT -= dt;
            if (webT <= 0) { webT = 0.25; UpdateWeb(false); }
            UpdateCorpses(dt);
            fieldT -= dt;
            if (fieldT <= 0) { fieldT = 1; RegrowFields(); }
            else if (fieldDirty && TickN % 15 == 0) { fieldDirty = false; FieldVersion++; }
            if (TickN % 6 == 0) UpdateFog();
            if (TickN % 30 == 0) CheckVictory();
            if (TickN % 30 == 0 || AnyDead) Cleanup();
        }

        void Cleanup()
        {
            AnyDead = false;
            Units.RemoveAll(u => u.Dead);
            Buildings.RemoveAll(b => b.Dead);
            Corpses.RemoveAll(c => c.Dead);
        }

        void RecountSupply()
        {
            foreach (var p in Players) { p.SupplyUsed = 0; p.SupplyCap = 0; }
            foreach (var u in Units) if (!u.Dead) Players[u.Owner].SupplyUsed += u.Def.Supply;
            foreach (var b in Buildings)
            {
                if (b.Dead) continue;
                var p = Players[b.Owner];
                if (b.Built && b.Def.Supply != 0) p.SupplyCap += b.Def.Supply;
                foreach (var q in b.Queue) if (q.Started) p.SupplyUsed += Config.BatchSupply(q.Kind);
            }
            foreach (var p in Players) p.SupplyCap = Math.Min(Config.MAX_SUPPLY, p.SupplyCap);
        }

        void AddRes(Player p, double amount)
        {
            p.Res += amount * p.Income;
            p.Stats.Mined += amount;
        }

        void UpdateUnit(Unit u, double dt)
        {
            if (u.Cd > 0) u.Cd -= dt;
            if (u.SlowT > 0) u.SlowT -= dt;
            if (u.LeapCd > 0) u.LeapCd -= dt;
            if (u.LeapT > 0) u.LeapT -= dt;
            if (u.RetryT > 0) u.RetryT -= dt;
            if (u.Firing > 0) u.Firing -= dt;
            if (u.Working > 0) u.Working -= dt;
            var def = u.Def;
            if (def.Faction == Faction.Infected && u.Hp < u.MaxHp)
            {
                int i = TileIdx(u.X, u.Y);
                if (WebOwner[i] == u.Owner && Web[i] > 0.5) u.Hp = Math.Min(u.MaxHp, u.Hp + u.MaxHp * 0.015 * dt);
            }
            if (def.Queen) QueenThink(u, dt);
            if (u.PanicT > 0)
            {
                u.PanicT -= dt;
                u.Target = null;
                StopMove(u);
                return;
            }
            var o = u.Order;
            if (o == null) { Idle(u, dt); return; }
            switch (o.Type)
            {
                case OrderType.Move:
                    MoveTo(u, o.X, o.Y, 0);
                    if (u.Arrived) { u.Order = null; u.Home = new P2(u.X, u.Y); }
                    break;
                case OrderType.AMove:
                    if (u.Target != null && (!ValidTarget(u.Owner, u.Target) || !CanHit(u, u.Target))) u.Target = null;
                    if (u.Target == null && u.Weapon != null)
                    {
                        u.ScanT -= dt;
                        if (u.ScanT <= 0) { u.ScanT = 0.25; u.Target = FindTarget(u, def.Sight * TILE); }
                    }
                    if (u.Target != null) { Engage(u, u.Target, dt); break; }
                    MoveTo(u, o.X, o.Y, 0);
                    if (u.Arrived && Dist(u.X, u.Y, o.X, o.Y) < TILE * 3) { u.Order = null; u.Home = new P2(u.X, u.Y); }
                    break;
                case OrderType.Attack:
                {
                    var t = o.Target;
                    if (!ValidTarget(u.Owner, t) || !CanHit(u, t)) { u.Order = null; u.Target = null; u.Home = new P2(u.X, u.Y); StopMove(u); break; }
                    u.Target = t;
                    Engage(u, t, dt);
                    break;
                }
                case OrderType.Harvest: DoHarvest(u, o, dt); break;
                case OrderType.Collect: DoCollect(u, o, dt); break;
                case OrderType.Build: DoBuild(u, o, dt); break;
                default: u.Order = null; break;
            }
        }

        void Idle(Unit u, double dt)
        {
            if (u.Def.Role == UnitRole.Harvester)
            {
                // a harvester left idle goes back to work after a short pause
                if (u.Dest.HasValue) MoveTo(u, u.Dest.Value.X, u.Dest.Value.Y, 0);
                u.IdleT += dt;
                if (u.IdleT > 4 && (u.Carry > 0 || NearestRefinery(u.Owner, u.X, u.Y) != null)) AutoHarvest(u);
                return;
            }
            if (u.Weapon == null || u.Def.Role == UnitRole.Worker)
            {
                if (u.Dest.HasValue) MoveTo(u, u.Dest.Value.X, u.Dest.Value.Y, 0);
                return;
            }
            if (u.Target != null && (!ValidTarget(u.Owner, u.Target) || !CanHit(u, u.Target))) u.Target = null;
            if (u.Target != null)
            {
                if (Dist(u.X, u.Y, u.Home.X, u.Home.Y) > TILE * 9)
                {
                    u.Target = null;
                    MoveTo(u, u.Home.X, u.Home.Y, 0);
                    return;
                }
                u.Chased = true;
                Engage(u, u.Target, dt);
                return;
            }
            u.ScanT -= dt;
            if (u.ScanT <= 0)
            {
                u.ScanT = 0.3 + Rand.Next() * 0.1;
                var t = FindTarget(u, u.Def.Sight * TILE);
                if (t != null) { u.Target = t; return; }
            }
            if (u.Chased)
            {
                u.Chased = false;
                if (Dist(u.X, u.Y, u.Home.X, u.Home.Y) > TILE * 1.5) MoveTo(u, u.Home.X, u.Home.Y, 0, true);
            }
            if (u.Dest.HasValue && u.Arrived) StopMove(u);
        }

        void Engage(Unit u, Actor t, double dt)
        {
            var w = u.Weapon;
            if (w == null) return;
            if (!CanHit(u, t)) { u.Target = null; return; }
            double d = EdgeDist(u, t);
            double range = w.Range * TILE;
            if (d <= range + (w.Kind == WeaponKind.Melee || w.Kind == WeaponKind.Suicide ? 5 : 0))
            {
                if (u.Dest.HasValue) StopMove(u);
                if (w.MinRange != 0 && d < w.MinRange * TILE)
                {
                    u.Target = null;
                    if (u.Order != null && u.Order.Type == OrderType.Attack) u.Order = null;
                    return;
                }
                double want = JsMath.Atan2(t.Y - u.Y, t.X - u.X);
                bool aimed;
                if (u.Def.Turret)
                {
                    u.Turret = TurnToward(u.Turret, want, 5 * dt);
                    aimed = Math.Abs(AngleDiff(u.Turret, want)) < 0.15;
                }
                else if (u.Def.Vehicle)
                {
                    u.Angle = TurnToward(u.Angle, want, u.Def.Turn * dt);
                    u.Turret = u.Angle;
                    aimed = Math.Abs(AngleDiff(u.Angle, want)) < 0.12;
                }
                else
                {
                    u.Angle = TurnToward(u.Angle, want, 14 * dt);
                    aimed = Math.Abs(AngleDiff(u.Angle, want)) < 0.5;
                }
                if (aimed && u.Cd <= 0) Fire(u, t);
            }
            else
            {
                if (u.Def.Leap && u.LeapCd <= 0 && d < 4.5 * TILE && d > TILE)
                {
                    u.LeapT = 0.45;
                    u.LeapCd = 6;
                    Emit(new GameEvent { Type = "leap", X = u.X, Y = u.Y, Owner = u.Owner, Id = u.Id });
                }
                u.RepathT -= dt;
                if (u.RepathT <= 0 || !u.Dest.HasValue)
                {
                    u.RepathT = 0.45;
                    double near = Math.Max(0, range * 0.8 - (t.Type == EntityType.Building ? 0 : t.Radius));
                    MoveTo(u, t.X, t.Y, near);
                }
            }
        }

        // harvester cycle: drive to a rich tile of the zone, scoop, haul to the plant, unload
        void DoHarvest(Unit u, Order o, double dt)
        {
            double cap = u.Def.Cap != 0 ? u.Def.Cap : 100;
            if ((o.Phase == Phase.Go || o.Phase == Phase.Mine) && u.Carry >= cap - 0.01) o.Phase = Phase.Return;
            if (o.Phase == Phase.Return || o.Phase == Phase.Unload)
            {
                var drop = o.Dock != null && !o.Dock.Dead && o.Dock.Built && o.Dock.Owner == u.Owner ? o.Dock : null;
                if (drop == null) drop = o.Dock = NearestRefinery(u.Owner, u.X, u.Y);
                if (drop == null) { if (u.Carry <= 0) { u.Order = null; u.IdleT = 0; } else if (u.Dest.HasValue) StopMove(u); return; }
                if (o.Phase == Phase.Unload || RectDist(drop, u.X, u.Y) <= u.Radius + 10)
                {
                    if (o.Phase != Phase.Unload) { o.Phase = Phase.Unload; StopMove(u); }
                    u.Working = 0.2;
                    double amt = Math.Min(u.Carry, Econ.UnloadRate * dt);
                    u.Carry -= amt;
                    AddRes(Players[u.Owner], amt);
                    if (u.Carry <= 0.01)
                    {
                        u.Carry = 0;
                        Emit(new GameEvent { Type = "deliver", X = u.X, Y = u.Y, Owner = u.Owner, Amount = cap });
                        o.Phase = Phase.Go; o.Tile = -1;
                    }
                }
                else MoveTo(u, drop.X, drop.Y, 0);
                return;
            }
            int i = o.Tile;
            if (i < 0 || FieldAmt[i] < 1 || Map.Block[i] != 0)
            {
                i = o.Tile = PickFieldTile(u, o);
                if (i < 0)
                {
                    if (u.Carry > 0) o.Phase = Phase.Return;
                    else { u.Order = null; u.IdleT = -6; StopMove(u); }
                    return;
                }
            }
            int w = Map.W;
            double px = (i % w + 0.5) * TILE, py = (i / w + 0.5) * TILE;
            double d = Dist(u.X, u.Y, px, py);
            if (o.Phase == Phase.Mine)
            {
                if (d > TILE * 1.3) { o.Phase = Phase.Go; return; }
                u.Working = 0.2;
                u.Carry += TakeField(i, Math.Min(Econ.HarvestRate * dt, cap - u.Carry));
                o.T += dt;
                if (o.T > 0.45) { o.T = 0; Emit(new GameEvent { Type = "mine", X = px, Y = py, Owner = u.Owner, Id = u.Id }); }
                if (u.Carry >= cap - 0.01) { o.Phase = Phase.Return; o.Tile = -1; }
                else if (FieldAmt[i] < 1) { o.Tile = -1; o.Phase = Phase.Go; }
                return;
            }
            if (d <= TILE * 0.8 || (u.Arrived && d < TILE * 1.6)) { o.Phase = Phase.Mine; o.T = 0; StopMove(u); }
            else MoveTo(u, px, py, 0);
        }

        // distance from a point to the nearest tile of a zone that still holds virit
        double FieldDist(Field f, double x, double y)
        {
            int w = Map.W;
            double d = double.PositiveInfinity;
            foreach (int i in f.Tiles)
            {
                if (FieldAmt[i] < Econ.MinTile) continue;
                double e = (i % w + 0.5) * TILE - x, g = (i / w + 0.5) * TILE - y, q = e * e + g * g;
                if (q < d) d = q;
            }
            return Math.Sqrt(d);
        }

        // richest nearby tile of the ordered zone that no other harvester is working; else the nearest
        // zone with virit left
        int PickFieldTile(Unit u, Order o)
        {
            int w = Map.W;
            var claimed = new HashSet<int>();
            foreach (var v in Units) if (v != u && !v.Dead && v.Order != null && v.Order.Type == OrderType.Harvest && v.Order.Tile >= 0) claimed.Add(v.Order.Tile);
            int best = -1;
            double bs = double.PositiveInfinity;
            void Scan(Field f)
            {
                foreach (int i in f.Tiles)
                {
                    double a = FieldAmt[i];
                    if (a < Econ.MinTile || Map.Block[i] != 0) continue;
                    double s = Dist(u.X, u.Y, (i % w + 0.5) * TILE, (i / w + 0.5) * TILE) + (claimed.Contains(i) ? TILE * 8 : 0) - a * 0.02 * TILE;
                    if (s < bs) { bs = s; best = i; }
                }
            }
            if (o.Field >= 0 && o.Field < Fields.Count) Scan(Fields[o.Field]);
            if (best < 0)
            {
                // the nearest deposit to the harvester that still holds virit, wherever it is
                Field pick = null;
                double pd = double.PositiveInfinity;
                foreach (var f in Fields)
                {
                    if (f.Id == o.Field || f.Total < Econ.MinTile * 4) continue;
                    double d = FieldDist(f, u.X, u.Y);
                    if (d < pd) { pd = d; pick = f; }
                }
                if (pick != null) { o.Field = pick.Id; Scan(pick); }
            }
            return best;
        }

        void DoCollect(Unit u, Order o, double dt)
        {
            if (u.CarryCorpse > 0)
            {
                var drop = NearestDropoff(u);
                if (drop == null) { u.Order = null; return; }
                if (RectDist(drop, u.X, u.Y) <= u.Radius + 8)
                {
                    AddRes(Players[u.Owner], u.CarryCorpse);
                    Emit(new GameEvent { Type = "deliver", X = u.X, Y = u.Y, Owner = u.Owner, Amount = u.CarryCorpse });
                    u.CarryCorpse = 0;
                    o.Corpse = null;
                    StopMove(u);
                }
                else MoveTo(u, drop.X, drop.Y, 0);
                return;
            }
            var c = o.Corpse;
            if (c == null || c.Dead)
            {
                c = o.Corpse = NearestCorpse(o.LastX, o.LastY, TILE * 12);
                if (c == null) { u.Order = null; u.Home = new P2(u.X, u.Y); return; }
            }
            if (Dist(u.X, u.Y, c.X, c.Y) <= u.Radius + 12)
            {
                StopMove(u);
                u.Working = 0.2;
                o.T += dt;
                if (o.T >= 0.8)
                {
                    u.CarryCorpse = c.Human ? Econ.CorpseHuman : Econ.CorpseOther;
                    c.Dead = true;
                    AnyDead = true;
                    o.LastX = c.X; o.LastY = c.Y; o.T = 0;
                }
            }
            else
            {
                o.T = 0;
                MoveTo(u, c.X, c.Y, 0);
            }
        }

        void DoBuild(Unit u, Order o, double dt)
        {
            var b = o.B;
            bool humans = u.Def.Faction == Faction.Humans;
            if (b == null || b.Dead || (b.Built && (!humans || b.Hp >= b.MaxHp)))
            {
                u.Order = u.Resume;
                u.Resume = null;
                if (u.Order == null) u.Home = new P2(u.X, u.Y);
                return;
            }
            if (RectDist(b, u.X, u.Y) - u.Radius <= 10)
            {
                if (u.Dest.HasValue) StopMove(u);
                u.Angle = TurnToward(u.Angle, JsMath.Atan2(b.Y - u.Y, b.X - u.X), 10 * dt);
                u.Working = 0.2;
                if (!b.Built)
                {
                    double step = dt / b.Def.Time;
                    b.Progress += step;
                    b.Hp = Math.Min(b.MaxHp, b.Hp + b.MaxHp * 0.9 * step);
                    if (b.Progress >= 1) OnBuilt(b);
                }
                else b.Hp = Math.Min(b.MaxHp, b.Hp + b.MaxHp * 0.025 * dt);
            }
            else MoveTo(u, b.X, b.Y, 0);
        }

        void QueenThink(Unit u, double dt)
        {
            u.CloudCd -= dt;
            if (u.CloudCd > 0) return;
            int n = 0;
            double sx = 0, sy = 0;
            CellRange(u.X, u.Y, TILE * 6, out int x0, out int x1, out int y0, out int y1);
            for (int cy = y0; cy <= y1; cy++) for (int cx = x0; cx <= x1; cx++)
            {
                var cell = cells[cy * Cw + cx];
                for (int i = 0; i < cell.Count; i++)
                {
                    var v = cell[i];
                    if (v.Dead || !IsEnemy(u.Owner, v.Owner) || Dist(u.X, u.Y, v.X, v.Y) > TILE * 6) continue;
                    n++; sx += v.X; sy += v.Y;
                }
            }
            if (n >= 3)
            {
                Clouds.Add(new Cloud { X = sx / n, Y = sy / n, R = TILE * 2, T = 6, Owner = u.Owner });
                Emit(new GameEvent { Type = "cloud", X = sx / n, Y = sy / n, Owner = u.Owner });
                u.CloudCd = 22;
            }
            else u.CloudCd = 1;
        }
    }
}
