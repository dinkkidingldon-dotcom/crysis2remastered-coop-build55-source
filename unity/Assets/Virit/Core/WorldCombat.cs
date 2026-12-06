// Shooting, damage and death.
using System;
using System.Collections.Generic;

namespace Virit.Core
{
    public sealed partial class World
    {
        void Fire(Actor src, Actor t)
        {
            var w = src.Weapon;
            src.Cd = w.Cd * (0.92 + Rand.Next() * 0.16);
            var su = src as Unit;
            double ang = su == null || su.Def.Turret ? src.Turret : su.Angle;
            double reach = su == null ? ((Building)src).Size * TILE * 0.35 : src.Radius * 1.2;
            double mx = src.X + JsMath.Cos(ang) * reach, my = src.Y + JsMath.Sin(ang) * reach;
            if (su != null) su.Firing = 0.12;
            string wname = src.WeaponName;
            Emit(new GameEvent { Type = "shot", W = wname, X = mx, Y = my, ToX = t.X, ToY = t.Y, Owner = src.Owner, A = ang, Id = src.Id, H = src.Air, Th = t.Air });
            switch (w.Kind)
            {
                case WeaponKind.Melee:
                    Damage(t, w.Dmg, src.Owner, w, src);
                    if (w.Splash != 0) Splash(t.X, t.Y, w.Splash * TILE, w.Dmg * 0.5, src.Owner, w, t);
                    break;
                case WeaponKind.Hitscan:
                    Damage(t, w.Dmg, src.Owner, w, src);
                    break;
                case WeaponKind.Flame:
                {
                    double range = w.Range * TILE + 8;
                    double dir = JsMath.Atan2(t.Y - src.Y, t.X - src.X);
                    bool hitTarget = false;
                    CellRange(src.X, src.Y, range + 24, out int x0, out int x1, out int y0, out int y1);
                    for (int cy = y0; cy <= y1; cy++) for (int cx = x0; cx <= x1; cx++)
                    {
                        var cell = cells[cy * Cw + cx];
                        for (int i = 0; i < cell.Count; i++)
                        {
                            var v = cell[i];
                            if (v.Dead || !IsEnemy(src.Owner, v.Owner) || v.Def.Air != 0) continue;
                            if (EdgeDist(src, v) > range) continue;
                            if (Math.Abs(AngleDiff(dir, JsMath.Atan2(v.Y - src.Y, v.X - src.X))) > w.Cone) continue;
                            if (v == t) hitTarget = true;
                            Damage(v, w.Dmg, src.Owner, w, src);
                        }
                    }
                    if (!hitTarget && !t.Dead) Damage(t, w.Dmg, src.Owner, w, src);
                    for (int i = 0; i < Corpses.Count; i++)
                    {
                        var c = Corpses[i];
                        if (c.Dead || Dist(src.X, src.Y, c.X, c.Y) > range) continue;
                        if (Math.Abs(AngleDiff(dir, JsMath.Atan2(c.Y - src.Y, c.X - src.X))) > w.Cone) continue;
                        c.Dead = true;
                        AnyDead = true;
                        Emit(new GameEvent { Type = "burn", X = c.X, Y = c.Y });
                    }
                    break;
                }
                case WeaponKind.Suicide:
                    ExplodeBloater((Unit)src, 1);
                    break;
                default:
                {
                    double jitter = w.Kind == WeaponKind.Arc ? TILE * 0.5 : w.Kind == WeaponKind.Glob ? TILE * 0.2 : 0;
                    double tx = t.X + (Rand.Next() - 0.5) * jitter * 2;
                    double ty = t.Y + (Rand.Next() - 0.5) * jitter * 2;
                    double d = Dist(mx, my, tx, ty);
                    Projectiles.Add(new Projectile {
                        Kind = w.Kind, W = w, WName = wname, Owner = src.Owner, Target = t,
                        X = mx, Y = my, Sx = mx, Sy = my, Tx = tx, Ty = ty,
                        Dur = Math.Max(0.05, d / (w.Speed * TILE)), A = ang, Sa = src.Air, Ta = t.Air,
                    });
                    break;
                }
            }
        }

        void ExplodeBloater(Unit u, double mult)
        {
            if (u.Exploded) return;
            u.Exploded = true;
            var w = Config.Weapons["burst"];
            Splash(u.X, u.Y, w.Splash * TILE, w.Dmg * mult, u.Owner, w, null);
            Emit(new GameEvent { Type = "burst", X = u.X, Y = u.Y, Owner = u.Owner });
            if (!u.Dead)
            {
                u.Dead = true;
                AnyDead = true;
                Players[u.Owner].Stats.Lost++;
            }
        }

        void Splash(double x, double y, double r, double dmg, int owner, WeaponDef w, Actor direct)
        {
            CellRange(x, y, r + 24, out int x0, out int x1, out int y0, out int y1);
            for (int cy = y0; cy <= y1; cy++) for (int cx = x0; cx <= x1; cx++)
            {
                var cell = cells[cy * Cw + cx];
                for (int i = 0; i < cell.Count; i++)
                {
                    var v = cell[i];
                    if (v.Dead || !IsEnemy(owner, v.Owner) || (v.Def.Air != 0 && w.Aa == 0 && v != direct)) continue;
                    double d = Math.Max(0, Dist(x, y, v.X, v.Y) - v.Radius);
                    if (d > r) continue;
                    double f = v == direct ? 1 : 1 - 0.5 * (d / r);
                    Damage(v, dmg * f, owner, w, null);
                    if (w.Slow != 0) v.SlowT = 2;
                }
            }
            for (int i = 0; i < Buildings.Count; i++)
            {
                var b = Buildings[i];
                if (b.Dead || !IsEnemy(owner, b.Owner)) continue;
                double d = RectDist(b, x, y);
                if (d > r) continue;
                Damage(b, dmg * (1 - 0.5 * (d / r)), owner, w, null);
            }
        }

        void Damage(Actor t, double dmg, int owner, WeaponDef w, Actor attacker)
        {
            if (t.Dead) return;
            var tu = t as Unit;
            double m;
            if (tu != null && tu.Def.Air != 0) m = w != null ? w.Aa : 1;
            else if (w == null) m = 1;
            else m = tu == null ? w.MultBuilding : tu.Def.Armor == Armor.Armored ? w.MultArmored : w.MultLight;
            if (m <= 0) return;
            t.Hp -= dmg * m;
            t.LastHit = Time;
            var p = Players[t.Owner];
            if (t.Owner == Viewer && Time - p.AlertT > 14)
            {
                p.AlertT = Time;
                Emit(new GameEvent { Type = "alert", X = t.X, Y = t.Y, Owner = t.Owner });
            }
            if (attacker != null && tu != null && tu.Order == null && tu.Target == null && tu.Weapon != null && tu.Def.Role != UnitRole.Worker
                && ValidTarget(tu.Owner, attacker) && CanHit(tu, attacker))
                tu.Target = attacker;
            if (t.Hp <= 0) Kill(t, owner, w != null && w.Burns);
        }

        void Kill(Actor e, int killer, bool burned)
        {
            if (e.Dead) return;
            e.Dead = true;
            e.Hp = 0;
            AnyDead = true;
            var p = Players[e.Owner];
            if (killer >= 0 && killer != e.Owner) Players[killer].Stats.Kills++;
            if (e is Unit u)
            {
                p.Stats.Lost++;
                if (u.Kind == "bloater") ExplodeBloater(u, 0.5);
                else if (u.Def.Organic && !burned) AddCorpse(u);
                if (burned && u.Def.Organic) Emit(new GameEvent { Type = "burn", X = u.X, Y = u.Y });
                if (u.Def.Queen)
                {
                    CellRange(u.X, u.Y, TILE * 8, out int x0, out int x1, out int y0, out int y1);
                    for (int cy = y0; cy <= y1; cy++) for (int cx = x0; cx <= x1; cx++)
                    {
                        var cell = cells[cy * Cw + cx];
                        for (int i = 0; i < cell.Count; i++)
                        {
                            var v = cell[i];
                            if (!v.Dead && v.Owner == u.Owner && Dist(v.X, v.Y, u.X, u.Y) < TILE * 8) v.PanicT = 3;
                        }
                    }
                }
                Emit(new GameEvent { Type = "death", X = u.X, Y = u.Y, Kind = u.Kind, Owner = u.Owner, Vehicle = u.Def.Vehicle, R = u.Radius, A = u.Angle, Air = u.Def.Air, Id = u.Id });
            }
            else if (e is Building b)
            {
                p.Stats.BuildingsLost++;
                RemoveBuilding(b);
                Emit(new GameEvent { Type = "destroyed", X = b.X, Y = b.Y, Kind = b.Kind, Owner = b.Owner, Size = b.Size, Tx = b.Tx, Ty = b.Ty, Id = b.Id });
            }
        }

        void UpdateProjectiles(double dt)
        {
            var output = new List<Projectile>();
            for (int i = 0; i < Projectiles.Count; i++)
            {
                var p = Projectiles[i];
                p.T += dt;
                bool hit = false;
                if (p.Kind == WeaponKind.Missile)
                {
                    if (p.Target != null && !p.Target.Dead) { p.Tx = p.Target.X; p.Ty = p.Target.Y; }
                    double dx = p.Tx - p.X, dy = p.Ty - p.Y;
                    double d = JsMath.Hypot(dx, dy);
                    double step = p.W.Speed * TILE * dt;
                    p.A = JsMath.Atan2(dy, dx);
                    if (d <= step + 4 || p.T > 4) { p.X = p.Tx; p.Y = p.Ty; hit = true; }
                    else { p.X += (dx / d) * step; p.Y += (dy / d) * step; }
                }
                else
                {
                    double k = Math.Min(1, p.T / p.Dur);
                    p.X = p.Sx + (p.Tx - p.Sx) * k;
                    p.Y = p.Sy + (p.Ty - p.Sy) * k;
                    double arcH = p.Kind == WeaponKind.Arc ? Math.Min(160, p.Dur * 90) : p.Kind == WeaponKind.Glob ? Math.Min(60, p.Dur * 50) : 0;
                    p.H = JsMath.Sin(k * Math.PI) * arcH;
                    if (k >= 1) hit = true;
                }
                if (hit) Impact(p); else output.Add(p);
            }
            Projectiles = output;
        }

        void Impact(Projectile p)
        {
            var w = p.W;
            if (w.Splash != 0)
            {
                Actor direct = null;
                if (p.Target != null && !p.Target.Dead)
                {
                    bool close = p.Target is Building tb ? RectDist(tb, p.Tx, p.Ty) < 8 : Dist(p.Target.X, p.Target.Y, p.Tx, p.Ty) < p.Target.Radius + 8;
                    if (close) direct = p.Target;
                }
                Splash(p.Tx, p.Ty, w.Splash * TILE, w.Dmg, p.Owner, w, direct);
            }
            else if (p.Target != null && !p.Target.Dead) Damage(p.Target, w.Dmg, p.Owner, w, null);
            Emit(new GameEvent { Type = "impact", X = p.Tx, Y = p.Ty, W = p.WName, Kind = KindName(p.Kind), R = (w.Splash != 0 ? w.Splash : 0.3) * TILE, H = p.Ta });
        }

        public static string KindName(WeaponKind k)
        {
            switch (k)
            {
                case WeaponKind.Hitscan: return "hitscan";
                case WeaponKind.Flame: return "flame";
                case WeaponKind.Missile: return "missile";
                case WeaponKind.Shell: return "shell";
                case WeaponKind.Arc: return "arc";
                case WeaponKind.Melee: return "melee";
                case WeaponKind.Glob: return "glob";
                default: return "suicide";
            }
        }

        void UpdateClouds(double dt)
        {
            if (Clouds.Count == 0) return;
            for (int ci = 0; ci < Clouds.Count; ci++)
            {
                var c = Clouds[ci];
                c.T -= dt;
                c.Tick -= dt;
                if (c.Tick > 0) continue;
                c.Tick = 0.5;
                CellRange(c.X, c.Y, c.R + 24, out int x0, out int x1, out int y0, out int y1);
                for (int cy = y0; cy <= y1; cy++) for (int cx = x0; cx <= x1; cx++)
                {
                    var cell = cells[cy * Cw + cx];
                    for (int i = 0; i < cell.Count; i++)
                    {
                        var v = cell[i];
                        if (v.Dead || !IsEnemy(c.Owner, v.Owner) || Dist(v.X, v.Y, c.X, c.Y) > c.R + v.Radius) continue;
                        Damage(v, 6, c.Owner, Config.CloudWeapon, null);
                    }
                }
            }
            Clouds.RemoveAll(c => c.T <= 0);
        }
    }
}
