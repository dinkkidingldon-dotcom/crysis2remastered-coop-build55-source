using System.Collections.Generic;
using UnityEngine;
using Virit.Core;

namespace Virit.Game
{
    // The 3D objects that follow the simulation: one view per unit, building and corpse.
    // A view root sits on the ground at the entity and turns with it; its +X is the front.
    public sealed class UnitView
    {
        public Unit U;
        public GameObject Root;
        Transform holder, turret, weapon, hand;
        ModelAnim anim;
        ModelDef def;
        float angle, lastX, lastY, deathT;
        Quaternion tilt = Quaternion.identity;
        public bool Dying;
        public float Height = 0.6f;

        public static UnitView Create(Unit u, Player owner, Transform parent)
        {
            var v = new UnitView { U = u };
            v.Root = new GameObject(u.Kind + "#" + u.Id);
            v.Root.transform.SetParent(parent, false);
            v.holder = new GameObject("model").transform;
            v.holder.SetParent(v.Root.transform, false);
            Models.Defs.TryGetValue(u.Kind, out v.def);
            var team = Pal.Team(owner.ColorIdx);
            GameObject model = null;
            if (v.def != null && v.def.File != null)
            {
                bool byH = v.def.H > 0;
                model = Models.Instantiate(v.def.File, v.holder, v.def.Yaw, byH ? "h" : "len", byH ? v.def.H : v.def.Len > 0 ? v.def.Len : 0.8f, v.def.SkipMat);
            }
            if (model != null)
            {
                Models.Tint(model, team, v.def.Paint > 0 ? v.def.Paint * 0.55f : v.def.TintAmt * 2.5f);
                if (v.def.TurretY > 0) v.turret = Models.SplitTurret(model, v.holder, v.def.TurretY);
                v.anim = ModelAnim.Attach(model, v.def);
                v.Height = Models.Measure(model.transform, v.holder).size.y;
                if (v.def.WeaponFile != null) v.AttachWeapon(model);
                if (v.def.Lift != 0) v.holder.localPosition = new Vector3(0, v.def.Lift, 0);
            }
            else
            {
                var s = Models.StandIn(u.Kind, v.holder, team, false, 1);
                v.turret = s.transform.Find("turret");
                v.Height = Models.Measure(s.transform, v.holder).size.y;
            }
            v.angle = (float)u.Angle;
            v.lastX = (float)u.X; v.lastY = (float)u.Y;
            return v;
        }

        void AttachWeapon(GameObject model)
        {
            foreach (var t in model.GetComponentsInChildren<Transform>())
            {
                var n = t.name.ToLowerInvariant().Replace(" ", "").Replace("_", "").Replace(".", "").Replace(":", "");
                if (n.EndsWith("righthand") || n.EndsWith("handr") || n == "rhand" || n.EndsWith("handright")) { hand = t; break; }
            }
            if (hand == null) return;
            var w = new GameObject("weapon").transform;
            w.SetParent(Root.transform, false);
            var inner = Models.Instantiate(def.WeaponFile, w, 0, "len", def.WeaponLen);
            if (inner == null) { Object.Destroy(w.gameObject); return; }
            // longest side forward
            var b = Models.Measure(inner.transform, w);
            if (b.size.z > b.size.x) inner.transform.localRotation = Quaternion.Euler(0, 90, 0) * inner.transform.localRotation;
            weapon = w;
        }

        public void Update(World world, Ground g, float dt, bool visible)
        {
            var u = U;
            if (Root.activeSelf != visible) Root.SetActive(visible);
            if (!visible && !Dying) { lastX = (float)u.X; lastY = (float)u.Y; return; }
            float x = (float)u.X, y = (float)u.Y;
            float moved = Mathf.Sqrt((x - lastX) * (x - lastX) + (y - lastY) * (y - lastY)) / Config.TILE;
            float speed = dt > 0 ? moved / dt : 0;
            lastX = x; lastY = y;
            float air = (float)u.Def.Air;
            float lift = air;
            if (air > 0) lift += Mathf.Sin(Time.time * 2.1f + u.Id) * 0.05f;
            if (u.LeapT > 0) lift += Mathf.Sin((float)((0.45 - u.LeapT) / 0.45) * Mathf.PI) * 0.45f;
            var pos = g.Pos(u.X, u.Y, lift);
            if (Dying)
            {
                deathT += dt;
                if (deathT > 2.2f) pos.y -= (deathT - 2.2f) * 0.25f;
                Root.transform.position = pos;
                anim?.Play("death");
                return;
            }
            angle = Mathf.LerpAngle(angle * Mathf.Rad2Deg, (float)u.Angle * Mathf.Rad2Deg, Mathf.Min(1, dt * 14)) * Mathf.Deg2Rad;
            var heading = Quaternion.Euler(0, -angle * Mathf.Rad2Deg, 0);
            if (u.Def.Vehicle && air <= 0)
            {
                var n = g.NormalAt(pos.x, pos.z);
                tilt = Quaternion.Slerp(tilt, Quaternion.FromToRotation(Vector3.up, n), Mathf.Min(1, dt * 6));
            }
            else if (air > 0)
            {
                // aircraft bank into turns and dip their nose when moving
                float bank = Mathf.Clamp(Mathf.DeltaAngle(angle * Mathf.Rad2Deg, (float)u.Angle * Mathf.Rad2Deg), -25, 25);
                tilt = Quaternion.Slerp(tilt, Quaternion.Euler(bank, 0, speed > 0.1f ? -6 : 0), Mathf.Min(1, dt * 4));
            }
            Root.transform.SetPositionAndRotation(pos, tilt * heading);
            if (turret != null)
            {
                float rel = (float)(u.Def.Turret ? u.Turret - u.Angle : 0);
                turret.localRotation = Quaternion.Euler(0, -rel * Mathf.Rad2Deg, 0);
            }
            if (anim != null)
            {
                string role = u.Firing > 0 ? "attack" : u.Working > 0 ? "work" : speed > 0.05f ? "walk" : "idle";
                anim.Play(role, role == "walk" ? Mathf.Clamp(speed / 1.1f, 0.6f, 1.7f) : 1);
            }
        }

        public void LateUpdate()
        {
            anim?.LateUpdate();
            if (weapon != null && hand != null && Root.activeSelf)
            {
                weapon.position = hand.position;
                weapon.rotation = Root.transform.rotation;
            }
        }

        // a unit with a death clip falls over before it goes; others vanish at once (effects cover it)
        public bool StartDying()
        {
            if (anim == null || !anim.Has("death") || !Root.activeSelf) return false;
            Dying = true;
            if (weapon != null) Object.Destroy(weapon.gameObject);
            weapon = null;
            return true;
        }

        public bool DeathDone => deathT > 3.4f;

        public void Destroy()
        {
            anim?.Dispose();
            if (Root) Object.Destroy(Root);
        }
    }

    public sealed class BuildingView
    {
        public Building B;
        public GameObject Root;
        Transform holder, turret;
        public float Height = 1;

        public static BuildingView Create(Building b, Player owner, Transform parent)
        {
            var v = new BuildingView { B = b };
            v.Root = new GameObject(b.Kind + "#" + b.Id);
            v.Root.transform.SetParent(parent, false);
            v.holder = new GameObject("model").transform;
            v.holder.SetParent(v.Root.transform, false);
            var team = Pal.Team(owner.ColorIdx);
            Models.Defs.TryGetValue(b.Kind, out var def);
            bool any = false;
            if (def != null && def.Parts != null)
            {
                foreach (var p in def.Parts)
                {
                    if (p.File == "@pad") { Pad(v.holder, p, team); any = true; continue; }
                    var part = new GameObject(p.File).transform;
                    part.SetParent(v.holder, false);
                    var inner = Models.Instantiate(p.File, part, p.Yaw, "foot", p.Size);
                    if (inner == null) { Object.Destroy(part.gameObject); continue; }
                    part.localPosition = new Vector3(p.X, 0, p.Z);
                    Models.Tint(inner, team, 0.18f);
                    any = true;
                }
            }
            else if (def != null && def.File != null)
            {
                var inner = Models.Instantiate(def.File, v.holder, def.Yaw, "foot", def.Fit * b.Size, def.SkipMat);
                if (inner != null)
                {
                    Models.Tint(inner, team, def.TintAmt * 2.5f);
                    if (def.TurretY > 0) v.turret = Models.SplitTurret(inner, v.holder, def.TurretY);
                    any = true;
                }
            }
            if (!any) Models.StandIn(b.Kind, v.holder, team, true, b.Size);
            v.Height = Mathf.Max(0.4f, Models.Measure(v.holder, v.holder).size.y);
            return v;
        }

        static void Pad(Transform holder, Part p, Color team)
        {
            var k = new MeshKit();
            var slab = Pal.V(new Color(0.3f, 0.3f, 0.31f)); var edge = Pal.V(new Color(0.22f, 0.22f, 0.23f));
            var paint = Pal.V(new Color(0.95f, 0.78f, 0.25f));
            k.Box(new Vector3(p.X, 0, p.Z), new Vector3(p.Size, 0.08f, p.Size), 0, slab, edge);
            float s = p.Size * 0.32f, t = 0.07f;
            // the H in the middle
            k.Box(new Vector3(p.X - s * 0.45f, 0.08f, p.Z), new Vector3(t, 0.01f, s), 0, paint, paint);
            k.Box(new Vector3(p.X + s * 0.45f, 0.08f, p.Z), new Vector3(t, 0.01f, s), 0, paint, paint);
            k.Box(new Vector3(p.X, 0.08f, p.Z), new Vector3(s * 0.9f, 0.01f, t), 0, paint, paint);
            var tc = Pal.V(team);
            k.Box(new Vector3(p.X - p.Size * 0.46f, 0.08f, p.Z), new Vector3(0.05f, 0.01f, p.Size * 0.9f), 0, tc, tc);
            k.Box(new Vector3(p.X + p.Size * 0.46f, 0.08f, p.Z), new Vector3(0.05f, 0.01f, p.Size * 0.9f), 0, tc, tc);
            MeshKit.Spawn("pad", k.Build("pad"), Models.StandInMat, holder, false);
        }

        public void Update(World world, Ground g, float dt, bool visible)
        {
            var b = B;
            if (Root.activeSelf != visible) Root.SetActive(visible);
            if (!visible) return;
            var pos = g.Pos(b.X, b.Y, -0.02f);
            Root.transform.position = pos;
            float k = b.Built ? 1 : Mathf.Lerp(0.15f, 1f, (float)b.Progress);
            var sc = holder.localScale;
            if (Mathf.Abs(sc.y - k) > 0.001f) holder.localScale = new Vector3(1, Mathf.Lerp(sc.y, k, Mathf.Min(1, dt * 8)), 1);
            if (turret != null) turret.localRotation = Quaternion.Euler(0, -(float)b.Turret * Mathf.Rad2Deg, 0);
        }

        public void Destroy() { if (Root) Object.Destroy(Root); }
    }

    public sealed class Views
    {
        readonly World w;
        readonly Ground g;
        readonly Transform root;
        public readonly Dictionary<Unit, UnitView> Units = new Dictionary<Unit, UnitView>();
        public readonly Dictionary<Building, BuildingView> Buildings = new Dictionary<Building, BuildingView>();
        readonly Dictionary<Corpse, GameObject> corpses = new Dictionary<Corpse, GameObject>();
        readonly List<UnitView> dying = new List<UnitView>();
        readonly HashSet<Unit> liveU = new HashSet<Unit>();
        readonly HashSet<Building> liveB = new HashSet<Building>();
        readonly HashSet<Corpse> liveC = new HashSet<Corpse>();
        readonly List<Unit> goneU = new List<Unit>();
        readonly List<Building> goneB = new List<Building>();
        readonly List<Corpse> goneC = new List<Corpse>();
        Mesh corpseHuman, corpseOther;

        public Views(World world, Ground ground, Transform parent)
        {
            w = world; g = ground;
            root = new GameObject("Entities").transform;
            root.SetParent(parent, false);
        }

        public float UnitHeight(Unit u) => Units.TryGetValue(u, out var v) ? v.Height : 0.6f;
        public float BuildingHeight(Building b) => Buildings.TryGetValue(b, out var v) ? v.Height : 1;

        public void Sync(float dt)
        {
            liveU.Clear();
            foreach (var u in w.Units)
            {
                if (u.Dead) continue;
                liveU.Add(u);
                if (!Units.TryGetValue(u, out var v)) Units[u] = v = UnitView.Create(u, w.Players[u.Owner], root);
                v.Update(w, g, dt, w.IsVisible(u));
            }
            goneU.Clear();
            foreach (var kv in Units) if (!liveU.Contains(kv.Key)) goneU.Add(kv.Key);
            foreach (var u in goneU)
            {
                var v = Units[u];
                Units.Remove(u);
                if (v.StartDying()) dying.Add(v); else v.Destroy();
            }
            for (int i = dying.Count - 1; i >= 0; i--)
            {
                var v = dying[i];
                v.Update(w, g, dt, true);
                if (v.DeathDone) { v.Destroy(); dying.RemoveAt(i); }
            }

            liveB.Clear();
            foreach (var b in w.Buildings)
            {
                if (b.Dead) continue;
                liveB.Add(b);
                if (!Buildings.TryGetValue(b, out var v)) Buildings[b] = v = BuildingView.Create(b, w.Players[b.Owner], root);
                bool vis = w.Viewer < 0 || b.Owner == w.Viewer || b.Seen || w.IsVisible(b);
                v.Update(w, g, dt, vis);
            }
            goneB.Clear();
            foreach (var kv in Buildings) if (!liveB.Contains(kv.Key)) goneB.Add(kv.Key);
            foreach (var b in goneB) { Buildings[b].Destroy(); Buildings.Remove(b); }

            liveC.Clear();
            foreach (var c in w.Corpses)
            {
                if (c.Dead) continue;
                liveC.Add(c);
                if (!corpses.TryGetValue(c, out var go)) corpses[c] = go = MakeCorpse(c);
                bool vis = w.IsVisible(c);
                if (go.activeSelf != vis) go.SetActive(vis);
                if (!vis) continue;
                float rise = (float)c.Rise;
                float pulse = rise > 0 ? 1 + Mathf.Sin(Time.time * 9) * 0.12f * Mathf.Min(1, rise) : 1;
                float fade = Mathf.Clamp01((float)c.Life / 6f);
                go.transform.position = g.Pos(c.X, c.Y, -0.03f * (1 - fade));
                go.transform.localScale = new Vector3(pulse, pulse * Mathf.Lerp(0.3f, 1, fade), pulse);
            }
            goneC.Clear();
            foreach (var kv in corpses) if (!liveC.Contains(kv.Key)) goneC.Add(kv.Key);
            foreach (var c in goneC) { Object.Destroy(corpses[c]); corpses.Remove(c); }
        }

        public void LateSync()
        {
            foreach (var v in Units.Values) v.LateUpdate();
            foreach (var v in dying) v.LateUpdate();
        }

        GameObject MakeCorpse(Corpse c)
        {
            if (corpseHuman == null)
            {
                var k = new MeshKit();
                k.Prism(Vector3.zero, 0.2f, 0.14f, 0.07f, 8, Pal.V(new Color(0.28f, 0.1f, 0.08f)));
                k.Box(new Vector3(0.05f, 0, 0.02f), new Vector3(0.42f, 0.09f, 0.16f), 0.4f, Pal.V(new Color(0.33f, 0.31f, 0.24f)), Pal.V(new Color(0.25f, 0.24f, 0.2f)));
                corpseHuman = k.Build("corpse-human");
                var k2 = new MeshKit();
                k2.Prism(Vector3.zero, 0.24f, 0.12f, 0.09f, 7, Pal.V(new Color(0.22f, 0.12f, 0.18f)));
                k2.Prism(new Vector3(0.08f, 0, -0.05f), 0.12f, 0.05f, 0.12f, 6, Pal.V(new Color(0.3f, 0.14f, 0.22f)));
                corpseOther = k2.Build("corpse-other");
            }
            var go = MeshKit.Spawn("corpse", c.Human ? corpseHuman : corpseOther, Models.StandInMat, root, false);
            go.transform.rotation = Quaternion.Euler(0, -(float)c.Angle * Mathf.Rad2Deg, 0);
            return go;
        }

        public void Destroy()
        {
            foreach (var v in Units.Values) v.Destroy();
            foreach (var v in dying) v.Destroy();
            foreach (var v in Buildings.Values) v.Destroy();
            foreach (var c in corpses.Values) Object.Destroy(c);
            Units.Clear(); dying.Clear(); Buildings.Clear(); corpses.Clear();
            if (root) Object.Destroy(root.gameObject);
        }
    }
}
