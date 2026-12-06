// Movement, collisions, buildings at work, the web, corpses, fog of war and the end of the game.
using System;
using System.Collections.Generic;

namespace Virit.Core
{
    public sealed partial class World
    {
        void MoveUnits(double dt)
        {
            var units = Units;
            for (int i = 0; i < units.Count; i++)
            {
                var u = units[i];
                if (u.Dead) continue;
                double dx = 0, dy = 0, spd = 0;
                if (u.Path != null && u.Pi < u.Path.Count)
                {
                    var wp = u.Path[u.Pi];
                    bool last = u.Pi == u.Path.Count - 1;
                    double ddx = wp.X - u.X, ddy = wp.Y - u.Y;
                    double d = JsMath.Hypot(ddx, ddy);
                    double reach = last ? Math.Max(u.Near, 3) : TILE * 0.5;
                    if (d <= reach)
                    {
                        u.Pi++;
                        if (u.Pi >= u.Path.Count) { u.Path = null; u.Arrived = true; }
                    }
                    else
                    {
                        dx = ddx / d; dy = ddy / d;
                        spd = u.Speed;
                        if (last && u.Near <= 0 && d < 20) spd *= Math.Max(0.35, d / 20);
                    }
                }
                if (spd > 0)
                {
                    if (u.SlowT > 0) spd *= 0.65;
                    if (u.CarryCorpse != 0) spd *= 0.75;
                    if (u.LeapT > 0) spd *= 2.6;
                    double want = JsMath.Atan2(dy, dx);
                    if (u.Def.Vehicle)
                    {
                        double diff = AngleDiff(u.Angle, want);
                        u.Angle = TurnToward(u.Angle, want, u.Def.Turn * dt);
                        spd *= Math.Abs(diff) < Math.PI / 2 ? Math.Max(0.2, JsMath.Cos(diff)) : 0.1;
                        u.Vx = JsMath.Cos(u.Angle) * spd;
                        u.Vy = JsMath.Sin(u.Angle) * spd;
                        if (u.Def.Turret && u.Target == null) u.Turret = TurnToward(u.Turret, u.Angle, 3 * dt);
                    }
                    else
                    {
                        u.Angle = TurnToward(u.Angle, want, 14 * dt);
                        u.Vx = dx * spd;
                        u.Vy = dy * spd;
                    }
                    u.Anim += dt * spd / 20;
                }
                else
                {
                    u.Vx = 0; u.Vy = 0;
                    if (u.Def.Turret && u.Target == null) u.Turret = TurnToward(u.Turret, u.Angle, 2 * dt);
                }
                u.X += u.Vx * dt;
                u.Y += u.Vy * dt;
                // stuck detection
                if (u.Path != null && u.Def.Air == 0)
                {
                    u.ProgT += dt;
                    if (u.ProgT >= 0.6)
                    {
                        double moved = Dist(u.X, u.Y, u.LastX, u.LastY);
                        if (moved < u.Speed * 0.6 * 0.2)
                        {
                            u.StuckN++;
                            double toDest = u.Dest.HasValue ? Dist(u.X, u.Y, u.Dest.Value.X, u.Dest.Value.Y) : 0;
                            if ((u.StuckN >= 2 && toDest < TILE * 2.5) || u.StuckN >= 6) { u.Path = null; u.Arrived = true; }
                            else if (u.StuckN % 2 == 0 && u.Dest.HasValue) RequestPath(u);
                        }
                        else if (u.StuckN > 0) u.StuckN--;
                        u.ProgT = 0; u.LastX = u.X; u.LastY = u.Y;
                    }
                }
            }
            // spatial hash
            foreach (var c in cells) c.Clear();
            int cs = CellSize;
            foreach (var u in units)
            {
                if (u.Dead) continue;
                int cx = Math.Max(0, Math.Min(Cw - 1, (int)Math.Floor(u.X / cs)));
                int cy = Math.Max(0, Math.Min(Ch - 1, (int)Math.Floor(u.Y / cs)));
                cells[cy * Cw + cx].Add(u);
            }
            // separation
            foreach (var u in units)
            {
                if (u.Dead) continue;
                int cx = (int)Math.Floor(u.X / cs), cy = (int)Math.Floor(u.Y / cs);
                for (int yy = cy - 1; yy <= cy + 1; yy++)
                {
                    if (yy < 0 || yy >= Ch) continue;
                    for (int xx = cx - 1; xx <= cx + 1; xx++)
                    {
                        if (xx < 0 || xx >= Cw) continue;
                        var cell = cells[yy * Cw + xx];
                        for (int k = 0; k < cell.Count; k++)
                        {
                            var v = cell[k];
                            if (v.Id <= u.Id || v.Dead || (v.Def.Air != 0) != (u.Def.Air != 0)) continue;
                            double ddx = v.X - u.X, ddy = v.Y - u.Y;
                            double rr = u.Radius + v.Radius;
                            double d2 = ddx * ddx + ddy * ddy;
                            if (d2 >= rr * rr) continue;
                            if (d2 < 0.0001) { ddx = Rand.Next() - 0.5; ddy = Rand.Next() - 0.5; d2 = ddx * ddx + ddy * ddy; }
                            double d = Math.Sqrt(d2);
                            double push = (rr - d) * 0.5;
                            double nx = ddx / d, ny = ddy / d;
                            bool um = u.Path != null, vm = v.Path != null;
                            double wu = 0.5, wv = 0.5;
                            if (um && !vm) { wu = 0.2; wv = 0.8; } else if (!um && vm) { wu = 0.8; wv = 0.2; }
                            double mu = u.Radius * u.Radius, mv = v.Radius * v.Radius;
                            wu *= (2 * mv) / (mu + mv); wv *= (2 * mu) / (mu + mv);
                            u.X -= nx * push * wu; u.Y -= ny * push * wu;
                            v.X += nx * push * wv; v.Y += ny * push * wv;
                        }
                    }
                }
            }
            foreach (var u in units)
            {
                if (u.Dead) continue;
                if (u.Def.Air != 0)
                {
                    u.X = Math.Max(u.Radius, Math.Min(Map.PxW - u.Radius, u.X));
                    u.Y = Math.Max(u.Radius, Math.Min(Map.PxH - u.Radius, u.Y));
                }
                else ResolveTerrain(u);
            }
        }

        void ResolveTerrain(Unit u)
        {
            double r = u.Radius;
            int tx = (int)Math.Floor(u.X / TILE), ty = (int)Math.Floor(u.Y / TILE);
            if (!Map.Free(tx, ty))
            {
                var f = Map.NearestFree(tx, ty, tx, ty, 8);
                if (f.HasValue)
                {
                    double x0 = f.Value.X * TILE + 2, x1 = (f.Value.X + 1) * TILE - 2, y0 = f.Value.Y * TILE + 2, y1 = (f.Value.Y + 1) * TILE - 2;
                    u.X = Math.Max(x0, Math.Min(x1, u.X));
                    u.Y = Math.Max(y0, Math.Min(y1, u.Y));
                }
                return;
            }
            for (int yy = ty - 1; yy <= ty + 1; yy++)
            {
                for (int xx = tx - 1; xx <= tx + 1; xx++)
                {
                    if (Map.Free(xx, yy)) continue;
                    double x0 = xx * TILE, y0 = yy * TILE;
                    double cx = Math.Max(x0, Math.Min(x0 + TILE, u.X));
                    double cy = Math.Max(y0, Math.Min(y0 + TILE, u.Y));
                    double ddx = u.X - cx, ddy = u.Y - cy;
                    double d2 = ddx * ddx + ddy * ddy;
                    if (d2 < r * r && d2 > 0.0001)
                    {
                        double d = Math.Sqrt(d2);
                        u.X += (ddx / d) * (r - d);
                        u.Y += (ddy / d) * (r - d);
                    }
                }
            }
            u.X = Math.Max(r, Math.Min(Map.PxW - r, u.X));
            u.Y = Math.Max(r, Math.Min(Map.PxH - r, u.Y));
        }

        void UpdateBuilding(Building b, double dt)
        {
            var p = Players[b.Owner];
            if (!b.Built) return;
            if (b.Def.Faction == Faction.Infected)
            {
                if (b.Kind != "nest" && WebUnder(b) < 0.25)
                {
                    b.Hp -= 5 * dt;
                    b.LastHit = Time;
                    if (b.Hp <= 0) { Kill(b, -1, false); return; }
                }
                else if (b.Hp < b.MaxHp) b.Hp = Math.Min(b.MaxHp, b.Hp + 2.5 * dt);
            }
            if (b.Queue.Count > 0)
            {
                var item = b.Queue[0];
                var ud = Config.Units[item.Kind];
                if (!item.Started)
                {
                    if (p.SupplyUsed + Config.BatchSupply(item.Kind) > p.SupplyCap)
                    {
                        b.Blocked = true;
                        if (b.Owner == Viewer && Time - p.NoteT > 10)
                        {
                            p.NoteT = Time;
                            Emit(new GameEvent { Type = "error", Owner = b.Owner, Msg = "noSupply" });
                        }
                    }
                    else
                    {
                        item.Started = true;
                        b.Blocked = false;
                        p.SupplyUsed += Config.BatchSupply(item.Kind);
                    }
                }
                if (item.Started)
                {
                    item.T += dt;
                    if (item.T >= ud.Time)
                    {
                        b.Queue.RemoveAt(0);
                        SpawnSquad(b, item.Kind);
                    }
                }
            }
            else b.Blocked = false;
            if (b.Weapon != null)
            {
                if (b.Cd > 0) b.Cd -= dt;
                double range = b.Weapon.Range * TILE;
                if (b.Target != null && (!ValidTarget(b.Owner, b.Target) || !CanHit(b, b.Target) || EdgeDist(b, b.Target) > range)) b.Target = null;
                b.ScanT -= dt;
                if (b.Target == null && b.ScanT <= 0)
                {
                    b.ScanT = 0.3;
                    b.Target = FindTarget(b, range);
                }
                if (b.Target != null)
                {
                    double want = JsMath.Atan2(b.Target.Y - b.Y, b.Target.X - b.X);
                    b.Turret = TurnToward(b.Turret, want, 4 * dt);
                    if (Math.Abs(AngleDiff(b.Turret, want)) < 0.12 && b.Cd <= 0) Fire(b, b.Target);
                }
            }
            if (b.Def.Drain != 0)
            {
                b.DrainT -= dt;
                if (b.DrainT <= 0)
                {
                    b.DrainT = 1;
                    double got = DrainField(b.X, b.Y, b.Def.DrainR * TILE, b.Def.Drain);
                    if (got > 0) AddRes(p, got);
                }
            }
            if (b.Def.Web != 0 && b.WebR < b.Def.Web) b.WebR = Math.Min(b.Def.Web, b.WebR + 0.6 * dt);
        }

        public double WebUnder(Building b)
        {
            double s = 0;
            for (int y = b.Ty; y < b.Ty + b.Size; y++) for (int x = b.Tx; x < b.Tx + b.Size; x++)
            {
                int i = y * Map.W + x;
                if (WebOwner[i] == b.Owner) s += Web[i];
            }
            return s / (b.Size * b.Size);
        }

        void UpdateWeb(bool instant)
        {
            int w = Map.W, n = w * Map.H;
            var cover = WebCover;
            for (int i = 0; i < n; i++) cover[i] = -1;
            Array.Clear(Purified, 0, Purified.Length);
            foreach (var b in Buildings)
            {
                if (b.Dead) continue;
                if (b.Def.Web != 0 && (b.Built || instant))
                {
                    int r = (int)Math.Floor(b.WebR);
                    int cx = (int)Math.Floor(b.X / TILE), cy = (int)Math.Floor(b.Y / TILE);
                    var list = circles[Math.Min(14, r)];
                    for (int k = 0; k < list.Length; k += 2)
                    {
                        int x = cx + list[k], y = cy + list[k + 1];
                        if (x < 0 || y < 0 || x >= w || y >= Map.H) continue;
                        int i = y * w + x;
                        if (cover[i] == -1 || WebOwner[i] == b.Owner) cover[i] = (sbyte)b.Owner;
                    }
                }
                if (b.Def.Purify != 0 && b.Built)
                {
                    int cx = (int)Math.Floor(b.X / TILE), cy = (int)Math.Floor(b.Y / TILE);
                    var list = circles[b.Def.Purify];
                    for (int k = 0; k < list.Length; k += 2)
                    {
                        int x = cx + list[k], y = cy + list[k + 1];
                        if (x < 0 || y < 0 || x >= w || y >= Map.H) continue;
                        Purified[y * w + x] = 1;
                    }
                }
            }
            bool changed = false;
            for (int i = 0; i < n; i++)
            {
                double old = Web[i];
                double s = old;
                bool terrainOk = (Map.Block[i] & 1) == 0;
                if (Purified[i] != 0 || !terrainOk) s -= instant ? 1 : 0.15;
                else if (cover[i] >= 0)
                {
                    if (WebOwner[i] == cover[i] || s <= 0)
                    {
                        WebOwner[i] = cover[i];
                        s += instant ? 1 : 0.12;
                    }
                    else s -= 0.12;
                }
                else s -= instant ? 1 : 0.02;
                if (s <= 0) { s = 0; WebOwner[i] = -1; }
                if (s > 1) s = 1;
                if (s != old) { Web[i] = (float)s; changed = true; }
            }
            if (changed) WebVersion++;
        }

        void UpdateCorpses(double dt)
        {
            List<Unit> queens = null;
            for (int ci = 0; ci < Corpses.Count; ci++)
            {
                var c = Corpses[ci];
                if (c.Dead) continue;
                c.Life -= dt;
                if (c.Life <= 0) { c.Dead = true; AnyDead = true; continue; }
                if (!c.Human) continue;
                int i = TileIdx(c.X, c.Y);
                if (Purified[i] != 0)
                {
                    c.Dead = true;
                    AnyDead = true;
                    Emit(new GameEvent { Type = "burn", X = c.X, Y = c.Y });
                    continue;
                }
                int riser = -1;
                if (Web[i] > 0.5 && WebOwner[i] >= 0) riser = WebOwner[i];
                else
                {
                    if (queens == null) { queens = new List<Unit>(); foreach (var u in Units) if (!u.Dead && u.Def.Queen) queens.Add(u); }
                    foreach (var q in queens) if (Dist(q.X, q.Y, c.X, c.Y) < TILE * 4) { riser = q.Owner; break; }
                }
                if (riser >= 0 && Players[riser].Alive && Players[riser].Faction == Faction.Infected)
                {
                    c.Rise += dt;
                    if (c.Rise >= Econ.RiseTime)
                    {
                        c.Dead = true;
                        AnyDead = true;
                        var z = AddUnit("walker", riser, c.X, c.Y);
                        z.Angle = c.Angle;
                        Players[riser].Stats.Raised++;
                        Emit(new GameEvent { Type = "rise", X = c.X, Y = c.Y, Owner = riser });
                    }
                }
                else c.Rise = Math.Max(0, c.Rise - dt);
            }
        }

        void Stamp(double x, double y, int r)
        {
            int w = Map.W, h = Map.H;
            int cx = (int)Math.Floor(x / TILE), cy = (int)Math.Floor(y / TILE);
            var list = circles[Math.Min(14, r)];
            for (int k = 0; k < list.Length; k += 2)
            {
                int tx = cx + list[k], ty = cy + list[k + 1];
                if (tx < 0 || ty < 0 || tx >= w || ty >= h) continue;
                Visible[ty * w + tx] = 1;
            }
        }

        public void UpdateFog()
        {
            int v = Viewer;
            if (v < 0) return;
            Array.Clear(Visible, 0, Visible.Length);
            foreach (var u in Units) if (!u.Dead && u.Owner == v) Stamp(u.X, u.Y, (int)u.Def.Sight);
            foreach (var b in Buildings) if (!b.Dead && b.Owner == v) Stamp(b.X, b.Y, b.Built ? (int)b.Def.Sight : 3);
            for (int i = 0; i < Visible.Length; i++) if (Visible[i] != 0) Explored[i] = 1;
            foreach (var b in Buildings) if (!b.Seen && !b.Dead && b.Owner != v && IsVisible(b)) b.Seen = true;
            FogVersion++;
        }

        void CheckVictory()
        {
            foreach (var p in Players)
            {
                if (!p.Alive) continue;
                bool has = false;
                foreach (var b in Buildings) if (!b.Dead && b.Owner == p.Id) { has = true; break; }
                if (!has)
                {
                    p.Alive = false;
                    for (int i = 0; i < Units.Count; i++) { var u = Units[i]; if (!u.Dead && u.Owner == p.Id) Kill(u, -1, false); }
                    Emit(new GameEvent { Type = "eliminated", Owner = p.Id });
                }
            }
            if (Result != null) return;
            int alive = 0;
            foreach (var p in Players) if (p.Alive) alive++;
            if (Viewer >= 0)
            {
                if (!Players[Viewer].Alive) Result = "defeat";
                else if (alive == 1) Result = "victory";
            }
            else if (alive <= 1) Result = "over";
        }
    }
}
