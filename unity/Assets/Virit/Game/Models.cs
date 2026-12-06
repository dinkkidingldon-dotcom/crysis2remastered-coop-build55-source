using System.Collections.Generic;
using UnityEngine;
using Virit.Core;

namespace Virit.Game
{
    // How each unit and building looks (port of three/assets.js DEFS): which glb model, how to fit
    // it (length, height or footprint), its yaw, turret split, team tint and animation clips.
    // Models are imported in the editor by glTFast into Resources/Models (see the VIRIT menu);
    // anything missing falls back to simple procedural shapes so the game always runs.
    public sealed class ModelDef
    {
        public string File;
        public float Len, H, Fit, Yaw, TurretY = -1, Lift, Paint, TintAmt;
        public string WeaponFile; public float WeaponLen;
        public Dictionary<string, string> Clips;
        public Part[] Parts;
        public bool PinRoot;
        public string[] SkipMat;
    }

    public struct Part
    {
        public string File; public float X, Z, Size, Yaw;
        public Part(string f, float x, float z, float s, float y) { File = f; X = x; Z = z; Size = s; Yaw = y; }
    }

    public static class Models
    {
        const float HALF_PI = Mathf.PI / 2, INF_H = 0.68f;

        static Dictionary<string, string> Clips(string idle, string walk, string attack, string work = null, string death = null)
        {
            var d = new Dictionary<string, string> { { "idle", idle }, { "walk", walk }, { "attack", attack } };
            if (work != null) d["work"] = work;
            if (death != null) d["death"] = death;
            return d;
        }

        static readonly Dictionary<string, string> SOLDIER = Clips("idle simple", "simple walk", "simple shoot", null, "simple death");

        public static readonly Dictionary<string, ModelDef> Defs = new Dictionary<string, ModelDef>
        {
            // humans
            { "engineer", new ModelDef { File = "soldier", WeaponFile = "wpn_rifle", WeaponLen = 0.27f, H = INF_H, Yaw = HALF_PI, Paint = 0.62f, Clips = Clips("idle simple", "simple walk", "simple shoot", "reload crouch", "simple death") } },
            { "rifleman", new ModelDef { File = "soldier", WeaponFile = "wpn_rifle", WeaponLen = 0.32f, H = INF_H, Yaw = HALF_PI, Paint = 0.82f, Clips = SOLDIER } },
            { "flamer", new ModelDef { File = "soldier", WeaponFile = "wpn_flamer", WeaponLen = 0.36f, H = INF_H, Yaw = HALF_PI, Paint = 0.82f, Clips = SOLDIER } },
            { "rocketeer", new ModelDef { File = "soldier", WeaponFile = "wpn_rocket", WeaponLen = 0.36f, H = INF_H, Yaw = HALF_PI, Paint = 0.82f, Clips = SOLDIER } },
            { "apc", new ModelDef { File = "apc", Len = 1.15f, Yaw = HALF_PI, TurretY = 0.7f, Paint = 0.86f } },
            { "tank", new ModelDef { File = "tank", Len = 1.35f, Yaw = 0, TurretY = 0.62f, Paint = 0.86f } },
            { "artillery", new ModelDef { File = "artillery", Len = 1.45f, Yaw = -HALF_PI, Paint = 0.86f } },
            { "hq", new ModelDef { File = "hq", Fit = 0.96f, TintAmt = 0.12f } },
            { "generator", new ModelDef { File = "generator", Fit = 0.85f, TintAmt = 0.1f } },
            { "barracks", new ModelDef { File = "barracks", Fit = 0.95f, Yaw = HALF_PI, TintAmt = 0.1f, SkipMat = new[] { "window_glass", "inside", "ceiling", "camera" } } },
            { "factory", new ModelDef { File = "factory", Fit = 0.98f, TintAmt = 0.1f } },
            { "purifier", new ModelDef { File = "purifier", Fit = 1.0f, TintAmt = 0.08f, SkipMat = new[] { "grass" } } },
            { "bunker", new ModelDef { File = "bunker", Fit = 0.8f, Yaw = HALF_PI, TurretY = 0.6f, TintAmt = 0.15f } },
            { "refinery", new ModelDef { Parts = new[] { new Part("refinery", 0, -0.5f, 2.85f, HALF_PI), new Part("crate", 1.05f, 0.95f, 0.42f, 0.3f), new Part("barrel", 0.55f, 1.1f, 0.28f, 0), new Part("barrel", 0.75f, 0.82f, 0.28f, 0), new Part("barrel", -1.1f, 1.05f, 0.28f, 0) } } },
            { "harvester", new ModelDef { File = "harvester", Len = 1.25f, Yaw = HALF_PI, Paint = 0.7f } },
            { "gunship", new ModelDef { File = "gunship", Len = 1.5f, Yaw = HALF_PI, Paint = 0.8f, Clips = Clips("#0", "#0", "#0") } },
            { "helipad", new ModelDef { Parts = new[] { new Part("@pad", 0.2f, 0.2f, 2.55f, 0), new Part("generator", -1.05f, -1.05f, 0.85f, 0), new Part("crate", 1.15f, -1.15f, 0.42f, 0.3f), new Part("barrel", -1.2f, 1.05f, 0.28f, 0), new Part("barrel", -0.95f, 1.2f, 0.28f, 0), new Part("barrier", 1.2f, 0.95f, 0.75f, HALF_PI) } } },
            // infected
            { "scavenger", new ModelDef { File = "scavenger", Len = 0.75f, Yaw = HALF_PI, TintAmt = 0.12f, Clips = Clips("Idle", "Walk", "Attack(1)", "Attack(2)", "Death") } },
            { "walker", new ModelDef { File = "walker", H = 0.7f, Yaw = HALF_PI, TintAmt = 0.1f, Clips = Clips("Idle", "Walk_InPlace", "Attack", null, "FallingBack") } },
            { "leaper", new ModelDef { File = "leaper", Len = 0.8f, Yaw = HALF_PI, TintAmt = 0.12f, Clips = Clips("#0", "#0", "#0") } },
            { "spitter", new ModelDef { File = "spitter", H = 0.72f, Yaw = HALF_PI, TintAmt = 0.1f, PinRoot = true, Clips = Clips("Zombie_Idle", "Zombie_Walk_Root", "Zombie_Skill") } },
            { "bloater", new ModelDef { File = "bloater", Len = 0.85f, Yaw = 0, TintAmt = 0.1f } },
            { "brute", new ModelDef { File = "brute", H = 1.1f, Yaw = HALF_PI, TintAmt = 0.1f, Clips = Clips("IdleComplete", "Walk_InPlace", "Jump") } },
            { "queen", new ModelDef { File = "queen", Len = 1.4f, Yaw = HALF_PI, TintAmt = 0.1f, Clips = Clips("Basic Idle", "Walk Cycle", "Shield Block", null, "Burrow") } },
            { "stinger", new ModelDef { File = "stinger", Len = 0.55f, Yaw = HALF_PI, Lift = -0.31f, TintAmt = 0.12f, Clips = Clips("wasp_idle", "wasp_idle", "wasp_attack", null, "wasp_death") } },
            { "nest", new ModelDef { Parts = new[] { new Part("flesh_blob", 0, 0, 1.9f, 0), new Part("egg_cluster", 0.85f, 0.7f, 0.9f, 1), new Part("egg_sack", -0.9f, 0.6f, 0.8f, 2), new Part("pod", 0.7f, -0.85f, 0.9f, 4) } } },
            { "node", new ModelDef { Parts = new[] { new Part("egg_cluster", 0, 0, 1.5f, 0) } } },
            { "root", new ModelDef { Parts = new[] { new Part("pod", 0, 0, 1.25f, 0.6f) } } },
            { "incubator", new ModelDef { Parts = new[] { new Part("egg_sack", -0.55f, -0.3f, 1.35f, 0), new Part("egg_sack", 0.6f, 0.45f, 1.1f, 2.2f), new Part("egg_cluster", 0.5f, -0.8f, 1.0f, 1) } } },
            { "womb", new ModelDef { Parts = new[] { new Part("pod", 0, 0, 2.2f, 0.4f), new Part("egg_cluster", -0.9f, 0.9f, 0.9f, 2) } } },
            { "sporetower", new ModelDef { Parts = new[] { new Part("flesh_blob", 0, 0, 1.35f, 0) } } },
            { "hive", new ModelDef { Parts = new[] { new Part("egg_sack", 0.05f, -0.25f, 1.75f, 0.5f), new Part("pod", -0.9f, 0.75f, 0.85f, 2), new Part("pod", 0.85f, 0.8f, 0.75f, 4.2f), new Part("egg_cluster", 0.95f, -0.95f, 0.7f, 1), new Part("egg_cluster", -1.0f, -0.9f, 0.6f, 3) } } },
        };

        static readonly Dictionary<string, GameObject> prefabs = new Dictionary<string, GameObject>();
        static readonly HashSet<string> missing = new HashSet<string>();

        public static GameObject Prefab(string file)
        {
            if (string.IsNullOrEmpty(file) || file[0] == '@') return null;
            if (prefabs.TryGetValue(file, out var p)) return p;
            if (missing.Contains(file)) return null;
            p = Resources.Load<GameObject>("Models/" + file);
            if (p == null) { missing.Add(file); Debug.Log("VIRIT: model " + file + " not imported, using a stand-in shape"); return null; }
            prefabs[file] = p;
            return p;
        }

        public static bool AnyMissing => missing.Count > 0;

        // bounds of every renderer under t, in the space of `space`
        public static Bounds Measure(Transform t, Transform space)
        {
            bool any = false;
            var b = new Bounds();
            foreach (var r in t.GetComponentsInChildren<Renderer>())
            {
                if (!r.enabled) continue;
                var wb = r.bounds;
                var c = wb.center; var e = wb.extents;
                for (int i = 0; i < 8; i++)
                {
                    var corner = c + new Vector3((i & 1) != 0 ? e.x : -e.x, (i & 2) != 0 ? e.y : -e.y, (i & 4) != 0 ? e.z : -e.z);
                    var lp = space.InverseTransformPoint(corner);
                    if (!any) { b = new Bounds(lp, Vector3.zero); any = true; }
                    else b.Encapsulate(lp);
                }
            }
            return b;
        }

        static void Strip(GameObject go)
        {
            foreach (var c in go.GetComponentsInChildren<Collider>()) Object.Destroy(c);
        }

        static bool Skip(Renderer r, string[] skip)
        {
            if (skip == null) return false;
            foreach (var m in r.sharedMaterials)
            {
                if (m == null) continue;
                var n = m.name.ToLowerInvariant();
                foreach (var s in skip) if (n.Contains(s)) return true;
            }
            return false;
        }

        // An instance of a model inside `holder` (a child of the view root, at the root's origin),
        // turned so its front faces the root's +X, scaled and centred with its feet at y = 0.
        // mode: "len" longest side, "h" height, "foot" footprint side.
        public static GameObject Instantiate(string file, Transform holder, float yaw, string mode, float target, string[] skipMat = null)
        {
            var prefab = Prefab(file);
            if (prefab == null) return null;
            var inner = new GameObject(file);
            inner.transform.SetParent(holder, false);
            // glTFast mirrors glTF's X into Unity space: a turn of pi - yaw lines the model's front up
            // with the view root's +X, the way the web version turned it by yaw in its own space
            inner.transform.localRotation = Quaternion.Euler(0, (Mathf.PI - yaw) * Mathf.Rad2Deg, 0);
            var go = Object.Instantiate(prefab, inner.transform, false);
            Strip(go);
            if (skipMat != null) foreach (var r in go.GetComponentsInChildren<Renderer>()) if (Skip(r, skipMat)) r.enabled = false;
            var b = Measure(go.transform, holder);
            float dim = mode == "h" ? b.size.y : Mathf.Max(b.size.x, b.size.z);
            float s = dim > 1e-4f ? target / dim : 1;
            inner.transform.localScale = Vector3.one * s;
            for (int k = 0; k < 2; k++)
            {
                b = Measure(go.transform, holder);
                inner.transform.localPosition -= new Vector3(b.center.x, b.min.y, b.center.z);
            }
            return inner;
        }

        // the turret: renderers whose middle sits above turretY of the height move under a pivot
        public static Transform SplitTurret(GameObject inner, Transform holder, float turretY)
        {
            var all = Measure(inner.transform, holder);
            float height = all.size.y, cut = all.min.y + turretY * height;
            var parts = new List<Renderer>();
            var tb = new Bounds(); bool any = false;
            foreach (var r in inner.GetComponentsInChildren<Renderer>())
            {
                if (r is SkinnedMeshRenderer) continue;
                var b = Measure(r.transform, holder);
                if (b.center.y <= cut) continue;
                parts.Add(r);
                if (!any) { tb = b; any = true; } else tb.Encapsulate(b);
            }
            if (!any || parts.Count == inner.GetComponentsInChildren<Renderer>().Length) return null;
            var pivot = new GameObject("turret").transform;
            pivot.SetParent(holder, false);
            // the turret ring sits over the middle of its footprint; barrels stick out to the front
            float px = (tb.min.x + Mathf.Min(tb.max.x, tb.min.x + (tb.max.z - tb.min.z))) / 2;
            pivot.localPosition = new Vector3(px, tb.min.y, tb.center.z);
            foreach (var r in parts) r.transform.SetParent(pivot, true);
            return pivot;
        }

        // team colour over the model's own colours (multiplied, so textures keep their detail)
        public static void Tint(GameObject go, Color team, float amount)
        {
            if (amount <= 0) return;
            var mpb = new MaterialPropertyBlock();
            foreach (var r in go.GetComponentsInChildren<Renderer>())
            {
                var mats = r.sharedMaterials;
                for (int i = 0; i < mats.Length; i++)
                {
                    var m = mats[i];
                    if (m == null) continue;
                    mpb.Clear();
                    foreach (var prop in new[] { "baseColorFactor", "_BaseColor", "_Color" })
                    {
                        if (!m.HasProperty(prop)) continue;
                        var c = m.GetColor(prop);
                        var t = Color.Lerp(Color.white, team * 1.35f, amount);
                        mpb.SetColor(prop, new Color(c.r * t.r, c.g * t.g, c.b * t.b, c.a));
                    }
                    r.SetPropertyBlock(mpb, i);
                }
            }
        }

        // ---------- procedural stand-ins ----------
        public static GameObject StandIn(string kind, Transform holder, Color team, bool building, int size)
        {
            var k = new MeshKit();
            var tc = Pal.V(team); var dark = Pal.V(team * 0.55f); var grey = Pal.V(new Color(0.42f, 0.42f, 0.4f)); var flesh = Pal.V(new Color(0.45f, 0.22f, 0.3f));
            Transform turret = null;
            bool infected = Config.Units.TryGetValue(kind, out var ud) ? ud.Faction == Faction.Infected : Config.Buildings.TryGetValue(kind, out var bd) && bd.Faction == Faction.Infected;
            if (building)
            {
                float s = size * 0.9f;
                if (infected)
                {
                    k.Prism(Vector3.zero, s * 0.45f, s * 0.2f, 0.7f + size * 0.15f, 9, flesh);
                    k.Prism(new Vector3(s * 0.25f, 0, s * 0.2f), s * 0.2f, 0.05f, 0.6f, 7, Pal.V(team * 0.8f));
                }
                else
                {
                    k.Box(Vector3.zero, new Vector3(s, 0.25f, s), 0, grey, grey);
                    k.Box(new Vector3(0, 0.25f, 0), new Vector3(s * 0.8f, 0.5f + size * 0.15f, s * 0.7f), 0, tc, dark);
                }
            }
            else if (kind == "tank" || kind == "apc" || kind == "artillery" || kind == "harvester")
            {
                k.Box(Vector3.zero, new Vector3(1.1f, 0.32f, 0.7f), 0, tc, dark);
                k.Box(new Vector3(0, 0, 0.32f), new Vector3(1.15f, 0.2f, 0.14f), 0, grey, grey);
                k.Box(new Vector3(0, 0, -0.32f), new Vector3(1.15f, 0.2f, 0.14f), 0, grey, grey);
            }
            else if (kind == "gunship" || kind == "stinger")
            {
                k.Box(Vector3.zero, new Vector3(0.9f, 0.25f, 0.3f), 0, tc, dark);
                k.Box(new Vector3(0, 0.25f, 0), new Vector3(1.4f, 0.03f, 0.08f), 0.6f, grey, grey);
            }
            else if (infected)
            {
                float r = ud != null ? (float)(ud.Radius / Config.TILE) : 0.25f;
                k.Prism(Vector3.zero, r * 0.8f, r * 0.5f, r * 1.6f + 0.15f, 7, flesh);
                k.Prism(new Vector3(r * 0.4f, r * 1.3f, 0), r * 0.4f, 0.02f, r * 0.6f, 6, Pal.V(team));
            }
            else
            {
                k.Prism(Vector3.zero, 0.09f, 0.08f, 0.42f, 6, tc);
                k.Prism(new Vector3(0, 0.42f, 0), 0.07f, 0.05f, 0.14f, 6, Pal.V(new Color(0.75f, 0.6f, 0.5f)));
                k.Box(new Vector3(0.12f, 0.3f, 0.06f), new Vector3(0.3f, 0.05f, 0.05f), 0, grey, grey);
            }
            var go = MeshKit.Spawn("standin", k.Build("standin-" + kind), StandInMat, holder, true);
            if (!building && (kind == "tank" || kind == "apc"))
            {
                var tk = new MeshKit();
                tk.Box(Vector3.zero, new Vector3(0.5f, 0.2f, 0.42f), 0, tc, dark);
                tk.Box(new Vector3(0.45f, 0.06f, 0), new Vector3(0.5f, 0.07f, 0.07f), 0, grey, grey);
                turret = MeshKit.Spawn("turret", tk.Build("standin-turret"), StandInMat, holder, true).transform;
                turret.localPosition = new Vector3(0, 0.32f, 0);
                turret.SetParent(go.transform, true);
            }
            return go;
        }

        static Material standInMat;
        public static Material StandInMat
        {
            get
            {
                if (standInMat) return standInMat;
                standInMat = Mats.World();
                standInMat.SetFloat("_Smooth", 0.3f);
                standInMat.SetFloat("_DetailAmt", 0.2f);
                return standInMat;
            }
        }
    }
}
