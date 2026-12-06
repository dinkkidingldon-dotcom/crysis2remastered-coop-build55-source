using System.Collections;
using System.Collections.Generic;
using UnityEngine;
using UnityEngine.Rendering;
using Virit.Core;
using Rect = UnityEngine.Rect;

namespace Virit.Game
{
    public sealed class Ghost { public string Kind; public int Tx, Ty; public bool Valid; }
    public sealed class Alert { public double X, Y; public float T; }

    // Game shell (port of main.js): boot, menus, the fixed-step simulation loop, command
    // handling, selection, events and sound routing, and the end screen. Everything is created
    // from code, so the project needs no scene setup: an empty scene boots the game.
    public sealed class GameRoot : MonoBehaviour
    {
        public static GameRoot Instance;

        [RuntimeInitializeOnLoadMethod(RuntimeInitializeLoadType.AfterSceneLoad)]
        static void Boot()
        {
            if (Instance != null) return;
            var go = new GameObject("VIRIT");
            DontDestroyOnLoad(go);
            go.AddComponent<GameRoot>();
        }

        public Settings Settings;
        public string State = "boot";    // boot | menu | loading | play | end
        public string Page = "menu";     // menu | settings | credits | help | pause | end | loading | none
        public bool Paused, HelpOpen;
        string helpReturn;
        public World W;
        public Ground Ground;
        public Views Views;
        public Effects Fx;
        public RtsCamera Cam;
        public InputController In;
        public Hud Hud;
        public Menu Menu;
        public Sfx Sfx;
        public bool InputBroken;
        Light sun;
        GameObject matchRoot;

        public List<Entity> Sel = new List<Entity>();
        public string Mode = "normal";   // normal | place | amove | rally
        public bool BuildMenu, BoxMode;
        public string PlaceKind;
        List<Unit> placeWorkers = new List<Unit>();
        public Ghost Ghost;
        public readonly List<Alert> Alerts = new List<Alert>();
        double acc;
        float endT;
        double lastAlert = -99, lastReady = -99;
        int idleIdx;
        public string EndSummary;

        Mesh boxMesh, lineMesh;
        Material ringMat, ghostMat, lineMat;
        readonly MaterialPropertyBlock mpb = new MaterialPropertyBlock();

        static readonly Dictionary<string, Color> PING = new Dictionary<string, Color>
        {
            { "attack", Pal.Hex("#ff5a3d") }, { "amove", Pal.Hex("#ff5a3d") }, { "harvest", Pal.Hex(Config.Virit.Light) },
            { "build", Pal.Hex("#ffb627") }, { "move", Pal.Hex("#7dff9a") }, { "rally", Color.white },
        };

        public int Viewer => W != null ? W.Viewer : 0;

        void Awake()
        {
            Instance = this;
            Application.targetFrameRate = 60;
            Screen.sleepTimeout = SleepTimeout.NeverSleep;
            Screen.autorotateToPortrait = false;
            Screen.autorotateToPortraitUpsideDown = false;
            Screen.autorotateToLandscapeLeft = true;
            Screen.autorotateToLandscapeRight = true;
            Settings = Settings.Load();
            Strings.SetLang(string.IsNullOrEmpty(Settings.Lang) ? Strings.DetectLang() : Settings.Lang);

            var cam = Camera.main;
            if (cam == null)
            {
                var cg = new GameObject("Camera");
                cg.transform.SetParent(transform, false);
                cam = cg.AddComponent<Camera>();
                cg.AddComponent<AudioListener>();
                cg.tag = "MainCamera";
            }
            cam.clearFlags = CameraClearFlags.SolidColor;
            Cam = new RtsCamera(cam);

            var sg = new GameObject("Sun");
            sg.transform.SetParent(transform, false);
            sun = sg.AddComponent<Light>();
            sun.type = LightType.Directional;
            sun.color = new Color(1f, 0.94f, 0.84f);
            sun.intensity = 1.2f;
            sun.shadows = LightShadows.Soft;
            sun.shadowStrength = 0.75f;
            sg.transform.rotation = Quaternion.LookRotation(new Vector3(0.45f, -0.8f, -0.4f));

            RenderSettings.ambientMode = AmbientMode.Trilight;
            RenderSettings.ambientSkyColor = new Color(0.46f, 0.49f, 0.55f);
            RenderSettings.ambientEquatorColor = new Color(0.36f, 0.35f, 0.33f);
            RenderSettings.ambientGroundColor = new Color(0.2f, 0.18f, 0.16f);
            RenderSettings.fog = true;
            RenderSettings.fogMode = FogMode.Linear;
            RenderSettings.fogColor = new Color(0.27f, 0.28f, 0.3f);
            cam.backgroundColor = RenderSettings.fogColor;

            Sfx = gameObject.AddComponent<Sfx>();
            Sfx.Enabled = Settings.Sound;
            In = new InputController(this);
            Hud = new Hud(this);
            Menu = new Menu(this);
            ApplyQuality();
            try { Input.GetKey(KeyCode.Escape); }
            catch (System.InvalidOperationException) { InputBroken = true; Debug.LogError("VIRIT: set Player Settings > Active Input Handling to 'Both' or 'Input Manager (Old)'"); }
            State = "menu";
            ShowPage("menu");

            boxMesh = UnitBox();
            lineMesh = LineQuad();
            ringMat = Mats.Unlit(Mats.Ring, true);
            ghostMat = Mats.Unlit(Mats.White, false);
            lineMat = Mats.Unlit(Mats.Dot, true);
        }

        public void ApplyQuality()
        {
            var q = Settings.Quality;
            QualitySettings.shadows = q == "low" ? ShadowQuality.Disable : ShadowQuality.All;
            QualitySettings.shadowResolution = q == "ultra" ? ShadowResolution.VeryHigh : q == "high" ? ShadowResolution.High : ShadowResolution.Medium;
            QualitySettings.shadowDistance = q == "ultra" ? 90 : q == "high" ? 70 : 50;
            QualitySettings.shadowCascades = q == "ultra" || q == "high" ? 2 : 1;
            QualitySettings.antiAliasing = q == "ultra" ? 8 : q == "high" ? 4 : q == "medium" ? 2 : 0;
            QualitySettings.anisotropicFiltering = q == "low" ? AnisotropicFiltering.Disable : AnisotropicFiltering.Enable;
            sun.shadows = q == "low" ? LightShadows.None : q == "medium" ? LightShadows.Hard : LightShadows.Soft;
        }

        public void Save() => Settings.Save();

        // ---------- screens ----------
        public void ShowPage(string name) { Page = name; }

        public void OpenHelp()
        {
            HelpOpen = true;
            helpReturn = State == "play" ? (Paused ? "pause" : null) : "menu";
            ShowPage("help");
        }

        public void CloseHelp()
        {
            HelpOpen = false;
            if (!Settings.SeenHelp) { Settings.SeenHelp = true; Save(); }
            ShowPage(helpReturn ?? "none");
        }

        // ---------- match flow ----------
        public void StartMatch()
        {
            State = "loading";
            Paused = false; HelpOpen = false;
            ShowPage("loading");
            StopAllCoroutines();
            StartCoroutine(StartNow());
        }

        IEnumerator StartNow()
        {
            yield return null;
            yield return null;
            EndMatch();
            var s = Settings;
            var own = Config.ParseFaction(s.Faction);
            var other = own == Faction.Humans ? Faction.Infected : Faction.Humans;
            var opts = new WorldOptions();
            opts.Players.Add(new PlayerOptions { Faction = own, Ai = null });
            for (int i = 0; i < s.Opponents; i++) opts.Players.Add(new PlayerOptions { Faction = i % 2 == 0 ? other : own, Ai = s.Difficulty });
            var rng = new System.Random();
            opts.Seed = (uint)rng.Next(1, int.MaxValue) ^ ((uint)rng.Next(0, 65536) << 16);
            var reg = Regions.Find(s.Region);
            opts.Size = Config.MapSizes.TryGetValue(reg.Size, out int sz) ? sz : 64;
            opts.Rich = Regions.RichK[Mathf.Clamp(reg.Rich, 0, 2)];
            opts.Land = reg.Land;
            opts.Viewer = 0;
            var w = new World(opts);
            foreach (var p in w.Players) if (p.Ai != null) w.Ais.Add(new Ai(w, p.Id, p.Ai));
            W = w;
            Sel.Clear(); Alerts.Clear();
            Mode = "normal"; BuildMenu = false; PlaceKind = null; Ghost = null; BoxMode = false;
            endT = 0; lastAlert = -99; lastReady = -99; acc = 0;

            matchRoot = new GameObject("Match");
            matchRoot.transform.SetParent(transform, false);
            int res = s.Quality == "ultra" ? 4 : s.Quality == "high" ? 3 : 2;
            Ground = new Ground(w, res);
            Ground.Build(matchRoot.transform, s.Quality);
            yield return null;
            CityView.Build(Ground, matchRoot.transform);
            VeinsView.Build(w, Ground, matchRoot.transform, s.Quality);
            Views = new Views(w, Ground, matchRoot.transform);
            Fx = new Effects(w, Ground, s.Quality);
            Cam.Ground = Ground;
            Cam.SetZoom(Screen.width < 1400 || Screen.height < 800 ? 13 : 16);
            Building hq = null;
            foreach (var b in w.Buildings) if (b.Owner == 0) { hq = b; break; }
            if (hq != null) Cam.CenterOn(hq.X, hq.Y - Config.TILE);
            w.UpdateFog();
            Ground.UpdateFog(0, true);
            Views.Sync(0);
            In.Reset();
            State = "play";
            Hud.Setup();
            Hud.Hint(null);
            ShowPage("none");
            if (!Settings.SeenHelp) OpenHelp();
        }

        void EndMatch()
        {
            Views?.Destroy();
            Fx?.Clear();
            Ground?.Destroy();
            if (matchRoot) Destroy(matchRoot);
            Views = null; Fx = null; Ground = null; matchRoot = null; W = null;
            Cam.Ground = null;
        }

        public void Pause()
        {
            if (State != "play" || Paused) return;
            Paused = true;
            In.Reset();
            ShowPage("pause");
        }

        public void Resume()
        {
            if (State != "play") return;
            Paused = false;
            ShowPage("none");
        }

        public void ToMenu()
        {
            State = "menu";
            Paused = false; HelpOpen = false;
            SetMode("normal");
            Hud.Hint(null);
            EndMatch();
            ShowPage("menu");
        }

        void OnApplicationPause(bool pause)
        {
            if (pause && State == "play" && !Paused && !HelpOpen) Pause();
        }

        public void OnBack()
        {
            if (HelpOpen) { CloseHelp(); return; }
            if (Page == "settings" || Page == "credits") { ShowPage(State == "menu" ? "menu" : "pause"); return; }
            if (State == "end") { ToMenu(); return; }
            if (State != "play") return;
            if (Paused) { Resume(); return; }
            if (Mode != "normal") { SetMode("normal"); return; }
            if (BuildMenu) { BuildMenu = false; return; }
            if (BoxMode) { BoxMode = false; return; }
            if (Sel.Count > 0) { SetSelection(new List<Entity>()); return; }
            Pause();
        }

        void ShowEnd()
        {
            var p = W.Players[W.Viewer];
            bool win = W.Result == "victory";
            State = "end";
            SetMode("normal");
            Sfx.Play(win ? "victory" : "defeat");
            ShowPage("end");
        }

        // ---------- selection ----------
        public List<Unit> OwnUnits()
        {
            var list = new List<Unit>();
            foreach (var e in Sel) if (!e.Dead && e is Unit u && u.Owner == Viewer) list.Add(u);
            return list;
        }

        public List<Building> Recruiters()
        {
            var list = new List<Building>();
            foreach (var e in Sel) if (!e.Dead && e is Building b && b.Owner == Viewer && b.Def.Trains != null && b.Def.Trains.Length > 0) list.Add(b);
            return list;
        }

        public Building OwnBuilding()
        {
            if (Sel.Count != 1) return null;
            return Sel[0] is Building b && b.Owner == Viewer && !b.Dead ? b : null;
        }

        public void SetSelection(List<Entity> list)
        {
            Sel = new List<Entity>();
            foreach (var e in list) if (e != null && !e.Dead && Sel.Count < 80 && !Sel.Contains(e)) Sel.Add(e);
            bool worker = false, any = false;
            foreach (var u in OwnUnits()) { any = true; if (u.Def.Role == UnitRole.Worker) worker = true; }
            if (!worker) BuildMenu = false;
            if (Mode == "amove" && !any) SetMode("normal");
            if (Mode == "rally" && OwnBuilding() == null) SetMode("normal");
            Hud.SelDirty();
        }

        public void BoxSelect(Rect box, bool add)
        {
            var units = new List<Unit>();
            foreach (var u in W.Units)
            {
                if (u.Dead || u.Owner != Viewer) continue;
                var s = Cam.WorldToScreen(u.X, u.Y, 0.25f);
                if (s.z < 0) continue;
                float r = Cam.RadiusPx(u.X, u.Y, (float)(u.Radius / Config.TILE));
                if (s.x + r >= box.xMin && s.x - r <= box.xMax && s.y + r >= box.yMin && s.y - r <= box.yMax) units.Add(u);
            }
            // a box over a mixed group keeps the fighters and leaves engineers and harvesters out
            bool fighters = false;
            foreach (var u in units) if (Fighter(u)) fighters = true;
            if (fighters) units.RemoveAll(u => !Fighter(u));
            var sel = new List<Entity>();
            if (add) foreach (var u in OwnUnits()) sel.Add(u);
            foreach (var u in units) if (!sel.Contains(u)) sel.Add(u);
            SetSelection(sel);
            Sfx.Play("click");
        }

        static bool Fighter(Unit u) => u.Def.Role != UnitRole.Worker && u.Def.Role != UnitRole.Harvester;

        public void SelectSameOnScreen(string kind)
        {
            var list = new List<Entity>();
            var rect = Cam.Cam.pixelRect;
            foreach (var u in W.Units)
            {
                if (u.Dead || u.Owner != Viewer || u.Kind != kind) continue;
                var s = Cam.WorldToScreen(u.X, u.Y);
                if (s.z > 0 && rect.Contains(new Vector2(s.x, s.y))) list.Add(u);
            }
            SetSelection(list);
        }

        public void SelectArmy()
        {
            if (State != "play") return;
            var army = new List<Entity>();
            foreach (var u in W.Units) if (!u.Dead && u.Owner == Viewer && Fighter(u)) army.Add(u);
            Sfx.Play("click");
            if (army.Count == 0) return;
            bool same = army.Count == Sel.Count && army.TrueForAll(Sel.Contains);
            SetSelection(army);
            if (same) CenterOnSelection();
        }

        public List<Unit> IdleWorkers()
        {
            var list = new List<Unit>();
            if (W == null || W.Viewer < 0) return list;
            foreach (var u in W.Units) if (!u.Dead && u.Owner == W.Viewer && u.Def.Role == UnitRole.Worker && u.Order == null && !u.Dest.HasValue) list.Add(u);
            return list;
        }

        public void NextIdle()
        {
            if (State != "play") return;
            var idle = IdleWorkers();
            Sfx.Play("click");
            if (idle.Count == 0) return;
            var u = idle[idleIdx++ % idle.Count];
            SetSelection(new List<Entity> { u });
            Cam.CenterOn(u.X, u.Y);
        }

        public void CenterOnSelection()
        {
            double x = 0, y = 0; int n = 0;
            foreach (var e in Sel) if (!e.Dead) { x += e.X; y += e.Y; n++; }
            if (n > 0) { Cam.CenterOn(x / n, y / n); return; }
            var hqKind = Config.Factions[W.Players[Viewer].Faction].Hq;
            foreach (var b in W.Buildings) if (!b.Dead && b.Owner == Viewer && b.Kind == hqKind) { Cam.CenterOn(b.X, b.Y); return; }
        }

        // ---------- modes ----------
        public void SetMode(string m)
        {
            Mode = m;
            if (m != "place") { Ghost = null; PlaceKind = null; }
            Hud.Hint(m == "place" ? Strings.T("placeHint") : m == "amove" ? Strings.T("amoveHint") : m == "rally" ? Strings.T("rallyHint") : null);
        }

        Tile? FindSpot(string kind, double x, double y, int maxR)
        {
            int size = Config.Buildings[kind].Size;
            int cx = Mathf.RoundToInt((float)(x / Config.TILE - size / 2.0)), cy = Mathf.RoundToInt((float)(y / Config.TILE - size / 2.0));
            for (int r = 0; r <= maxR; r++)
            {
                Tile? best = null; int bd = int.MaxValue;
                for (int dy = -r; dy <= r; dy++)
                    for (int dx = -r; dx <= r; dx++)
                    {
                        if (Mathf.Max(Mathf.Abs(dx), Mathf.Abs(dy)) != r) continue;
                        if (!W.CanPlace(Viewer, kind, cx + dx, cy + dy)) continue;
                        int d = dx * dx + dy * dy;
                        if (d < bd) { bd = d; best = new Tile(cx + dx, cy + dy); }
                    }
                if (best.HasValue) return best;
            }
            return null;
        }

        Tile? RootSpot(double x, double y, int maxR)
        {
            var s = W.FindRootSpot(Viewer, x, y, maxR);
            return s != null ? new Tile(s.Tx, s.Ty) : (Tile?)null;
        }

        public void StartPlace(string kind)
        {
            var workers = OwnUnits().FindAll(u => u.Def.Role == UnitRole.Worker);
            PlaceKind = kind;
            placeWorkers = workers;
            int size = Config.Buildings[kind].Size;
            var rect = Cam.Cam.pixelRect;
            var c = Cam.ScreenToWorld(new Vector2(rect.x + rect.width / 2, rect.y + rect.height * 0.55f));
            Tile? spot = kind == "root" ? RootSpot(c.x, c.y, 12) : null;
            if (!spot.HasValue) spot = FindSpot(kind, c.x, c.y, 12);
            if (!spot.HasValue && workers.Count > 0) spot = kind == "root" ? RootSpot(workers[0].X, workers[0].Y, 14) : FindSpot(kind, workers[0].X, workers[0].Y, 14);
            if (!spot.HasValue) spot = new Tile(Mathf.RoundToInt(c.x / Config.TILE - size / 2f), Mathf.RoundToInt(c.y / Config.TILE - size / 2f));
            Ghost = new Ghost { Kind = kind, Tx = spot.Value.X, Ty = spot.Value.Y };
            RefreshGhost();
            BuildMenu = false;
            var keep = Ghost;
            SetMode("place");
            Ghost = keep; PlaceKind = kind;
            var s = Cam.WorldToScreen((Ghost.Tx + size / 2.0) * Config.TILE, (Ghost.Ty + size / 2.0) * Config.TILE);
            if (s.x < rect.xMin + 60 || s.y < rect.yMin + 60 || s.x > rect.xMax - 60 || s.y > rect.yMax - 60)
                Cam.CenterOn((Ghost.Tx + size / 2.0) * Config.TILE, (Ghost.Ty + size / 2.0) * Config.TILE);
        }

        public void RefreshGhost()
        {
            if (Ghost == null || W == null) return;
            Ghost.Valid = W.CanPlace(Viewer, Ghost.Kind, Ghost.Tx, Ghost.Ty);
        }

        public void MoveGhostTo(Vector2 world)
        {
            if (Ghost == null) return;
            int size = Config.Buildings[Ghost.Kind].Size;
            Ghost.Tx = Mathf.RoundToInt(world.x / Config.TILE - size / 2f);
            Ghost.Ty = Mathf.RoundToInt(world.y / Config.TILE - size / 2f);
            RefreshGhost();
        }

        public bool NearGhost(Vector2 p)
        {
            if (Ghost == null) return false;
            int size = Config.Buildings[Ghost.Kind].Size;
            double cx = (Ghost.Tx + size / 2.0) * Config.TILE, cy = (Ghost.Ty + size / 2.0) * Config.TILE;
            var s = Cam.WorldToScreen(cx, cy, 0.4f);
            return Vector2.Distance(p, s) < Cam.RadiusPx(cx, cy, size * 0.75f) + 30 * Hud.Scale;
        }

        public void ConfirmPlace()
        {
            if (Ghost == null || PlaceKind == null) return;
            var workers = placeWorkers.FindAll(u => !u.Dead);
            var res = W.Place(Viewer, Ghost.Kind, Ghost.Tx, Ghost.Ty, workers, out _);
            if (res != null)
            {
                Deny(res == "needs" ? Strings.T("needs") + Strings.T(Config.Buildings[Ghost.Kind].Req) : Strings.T(res));
                return;
            }
            Sfx.Play("ack");
            SetMode("normal");
        }

        void Deny(string msg) { Hud.Toast(msg, "warn"); Sfx.Play("error"); }

        // ---------- commands ----------
        void Issue(double x, double y, bool amove, Entity target)
        {
            var units = OwnUnits();
            if (units.Count == 0) { SetMode("normal"); return; }
            string kind;
            if (amove)
            {
                if (target is Actor a && W.IsEnemy(Viewer, target.Owner)) { W.CmdAttack(units, a); kind = "attack"; }
                else { W.CmdMove(units, x, y, true); kind = "amove"; }
                SetMode("normal");
            }
            else kind = W.CmdSmart(units, x, y, target);
            bool onTarget = target != null && kind != "move" && kind != "amove";
            Fx.Ping(onTarget ? target.X : x, onTarget ? target.Y : y, PING.TryGetValue(kind ?? "move", out var c) ? c : PING["move"]);
            Sfx.Play("ack");
        }

        void SetRallyAt(double x, double y, Entity target)
        {
            var b = OwnBuilding();
            if (b == null || b.Def.Trains == null) { SetMode("normal"); return; }
            if (target != null && !(target is FieldTarget || target is Corpse || (target is Building tb && tb.Owner == Viewer))) target = null;
            W.SetRally(b, x, y, target);
            Fx.Ping(target != null ? target.X : x, target != null ? target.Y : y, PING["rally"]);
            Sfx.Play("ack");
            SetMode("normal");
        }

        // screen-space picking against what is drawn: raised units first, then buildings, corpses, fields
        public Entity PickAt(Vector2 s, float slopPx)
        {
            slopPx *= Hud.Scale;
            Entity best = null; float bd = float.PositiveInfinity;
            foreach (var u in W.Units)
            {
                if (u.Dead || !W.IsVisible(u)) continue;
                var p = Cam.WorldToScreen(u.X, u.Y, 0.25f + (float)u.Def.Air);
                if (p.z < 0) continue;
                float r = Cam.RadiusPx(u.X, u.Y, (float)(u.Radius / Config.TILE) + 0.1f) + slopPx;
                float d = Vector2.Distance(p, s);
                if (d < r && d < bd) { bd = d; best = u; }
            }
            if (best != null) return best;
            var ray = Cam.Cam.ScreenPointToRay(new Vector3(s.x, s.y, 0));
            float bt = float.PositiveInfinity;
            foreach (var b in W.Buildings)
            {
                if (b.Dead || (W.Viewer >= 0 && b.Owner != W.Viewer && !b.Seen)) continue;
                float h = Views.BuildingHeight(b) * (b.Built ? 1 : 0.6f);
                float y0 = Ground.HeightPx(b.X, b.Y);
                var box = new Bounds();
                box.SetMinMax(new Vector3(b.Tx + 0.1f, y0 - 0.2f, b.Ty + 0.1f), new Vector3(b.Tx + b.Size - 0.1f, y0 + h, b.Ty + b.Size - 0.1f));
                if (box.IntersectRay(ray, out float t) && t < bt) { bt = t; best = b; }
            }
            if (best != null) return best;
            foreach (var c in W.Corpses)
            {
                if (c.Dead || !W.IsVisible(c)) continue;
                var p = Cam.WorldToScreen(c.X, c.Y, 0.05f);
                float d = Vector2.Distance(p, s);
                if (d < Cam.RadiusPx(c.X, c.Y, 0.35f) + slopPx && d < bd) { bd = d; best = c; }
            }
            if (best != null) return best;
            var gp = Cam.GroundAt(s);
            int tx = Mathf.FloorToInt(gp.x), ty = Mathf.FloorToInt(gp.z);
            if (W.Map.Inside(tx, ty) && (W.Viewer < 0 || W.Explored[ty * W.Map.W + tx] != 0))
                return W.PickField(tx * Config.TILE + Config.TILE / 2.0, ty * Config.TILE + Config.TILE / 2.0);
            return null;
        }

        public void OnTap(Vector2 sp, bool dbl, bool mouse, bool shift)
        {
            var p = Cam.ScreenToWorld(sp);
            if (Mode == "place")
            {
                if (mouse) ConfirmPlace(); else MoveGhostTo(p);
                return;
            }
            var e = PickAt(sp, mouse ? 4 : 14);
            if (Mode == "amove") { Issue(p.x, p.y, true, e); return; }
            if (Mode == "rally") { SetRallyAt(p.x, p.y, e); return; }
            var own = OwnUnits();
            if (e is Unit eu && eu.Owner == Viewer)
            {
                // a tap on a soldier takes the whole squad
                var squad = new List<Entity>();
                if (eu.Squad != 0) { foreach (var u in W.Units) if (!u.Dead && u.Squad == eu.Squad) squad.Add(u); }
                else squad.Add(eu);
                if (dbl) SelectSameOnScreen(eu.Kind);
                else if (shift)
                {
                    if (Sel.Contains(eu)) SetSelection(Sel.FindAll(x => !squad.Contains(x)));
                    else { var list = new List<Entity>(own); foreach (var x in squad) if (!list.Contains(x)) list.Add(x); SetSelection(list); }
                }
                else SetSelection(squad);
                Sfx.Play("click");
                return;
            }
            if (!mouse && own.Count > 0)
            {
                if (e is Building be && be.Owner == Viewer)
                {
                    var workers = own.FindAll(u => u.Def.Role == UnitRole.Worker);
                    bool needsWork = !be.Built || (W.Players[Viewer].Faction == Faction.Humans && be.Hp < be.MaxHp);
                    bool unload = (be.Def.Dropoff && workers.Exists(u => u.CarryCorpse > 0)) || (be.Def.Refinery && be.Built && own.Exists(u => u.Def.Role == UnitRole.Harvester));
                    if (!((workers.Count > 0 && needsWork) || unload)) { SetSelection(new List<Entity> { be }); Sfx.Play("click"); return; }
                }
                Issue(p.x, p.y, false, e);
                return;
            }
            if (e != null)
            {
                if (dbl && e is Building db && db.Owner == Viewer)
                {
                    var list = new List<Entity>();
                    foreach (var b in W.Buildings) if (!b.Dead && b.Owner == Viewer && b.Kind == db.Kind) list.Add(b);
                    SetSelection(list);
                }
                else SetSelection(new List<Entity> { e });
                Sfx.Play("click");
            }
            else if (!shift) SetSelection(new List<Entity>());
        }

        public void OnCommandAt(Vector2 sp)
        {
            if (Mode == "place") { SetMode("normal"); return; }
            var p = Cam.ScreenToWorld(sp);
            var e = PickAt(sp, 4);
            if (Mode == "amove") { Issue(p.x, p.y, true, e); return; }
            if (Mode != "normal") SetMode("normal");
            var b = OwnBuilding();
            if (b != null && b.Def.Trains != null && OwnUnits().Count == 0) { SetRallyAt(p.x, p.y, e); return; }
            Issue(p.x, p.y, false, e);
        }

        public void OnCommand(string act, string kind, int id = -1)
        {
            if (State != "play" || Paused || W == null) return;
            var p = W.Players[Viewer];
            var units = OwnUnits();
            switch (act)
            {
                case "buildmenu":
                    if (units.Exists(u => u.Def.Role == UnitRole.Worker)) { BuildMenu = true; Sfx.Play("click"); } else Deny(Strings.T("noWorkers"));
                    break;
                case "back": BuildMenu = false; Sfx.Play("click"); break;
                case "build":
                {
                    var d = Config.Buildings[kind];
                    if (!W.ReqMet(Viewer, kind)) { Deny(Strings.T("needs") + Strings.T(d.Req)); return; }
                    if (p.Res < d.Cost) { Deny(Strings.T("noMoney")); return; }
                    // the console builds with the selected workers, or calls the nearest free one
                    if (!units.Exists(u => u.Def.Role == UnitRole.Worker))
                    {
                        var c = Cam.ViewCentre;
                        var all = new List<Unit>();
                        foreach (var u in W.Units) if (!u.Dead && u.Owner == Viewer && u.Def.Role == UnitRole.Worker) all.Add(u);
                        if (all.Count == 0) { Deny(Strings.T("noWorkers")); return; }
                        var idle = IdleWorkers();
                        var pool = idle.Count > 0 ? idle : all;
                        Unit best = null; double bd = double.PositiveInfinity;
                        foreach (var u in pool) { double dd = (u.X - c.x) * (u.X - c.x) + (u.Y - c.y) * (u.Y - c.y); if (dd < bd) { bd = dd; best = u; } }
                        SetSelection(new List<Entity> { best });
                    }
                    BuildMenu = true;
                    Sfx.Play("click");
                    StartPlace(kind);
                    break;
                }
                case "pick":
                {
                    foreach (var b in W.Buildings)
                        if (b.Id == id && !b.Dead && b.Owner == Viewer) { SetSelection(new List<Entity> { b }); Cam.CenterOn(b.X, b.Y); Sfx.Play("click"); break; }
                    break;
                }
                case "untrain":
                    foreach (var b in Recruiters())
                        for (int i = b.Queue.Count - 1; i >= 0; i--)
                            if (b.Queue[i].Kind == kind) { W.CancelTrain(b, i); Sfx.Play("click"); return; }
                    break;
                case "confirm": if (Mode == "place") ConfirmPlace(); break;
                case "cancel": SetMode("normal"); Sfx.Play("click"); break;
                case "amove":
                    if (units.Exists(u => u.Weapon != null && u.Def.Role != UnitRole.Worker)) { SetMode("amove"); Sfx.Play("click"); }
                    break;
                case "stop":
                    if (units.Count > 0) { W.CmdStop(units); Sfx.Play("ack"); }
                    break;
                case "collect":
                {
                    bool any = false;
                    foreach (var u in units)
                    {
                        if (u.Def.Role != UnitRole.Worker) continue;
                        var c = W.NearestCorpse(u.X, u.Y, Config.TILE * 40);
                        if (c != null) { W.CmdSmart(new List<Unit> { u }, c.X, c.Y, c); any = true; }
                    }
                    if (any) Sfx.Play("ack"); else Deny(Strings.T("s_idle"));
                    break;
                }
                case "train":
                {
                    // each building recruits on its own: the order goes to the least busy selected one
                    var list = Recruiters().FindAll(b => b.Built && System.Array.IndexOf(b.Def.Trains, kind) >= 0);
                    if (list.Count == 0) { Deny(Strings.T("pickBuilding")); return; }
                    Building pick = list[0];
                    foreach (var b in list) if (b.Queue.Count < pick.Queue.Count) pick = b;
                    var err = W.Train(pick, kind);
                    if (err != null) Deny(err == "needs" ? Strings.T("needs") + Strings.T(Config.Units[kind].Req) : Strings.T(err));
                    else Sfx.Play("click");
                    break;
                }
                case "cancelBuild":
                {
                    var b = OwnBuilding();
                    if (b != null && !b.Built) { W.CancelBuilding(b); SetSelection(new List<Entity>()); Sfx.Play("click"); }
                    break;
                }
                case "rally":
                    if (OwnBuilding() != null && OwnBuilding().Def.Trains != null) { SetMode("rally"); Sfx.Play("click"); }
                    break;
            }
        }

        public void OnSelAction(string act, int i, string kind)
        {
            Sfx.Play("click");
            if (act == "clear") SetSelection(new List<Entity>());
            else if (act == "only") { var live = Sel.FindAll(x => !x.Dead); if (i < live.Count) SetSelection(new List<Entity> { live[i] }); }
            else if (act == "kind") SetSelection(Sel.FindAll(x => !x.Dead && x.Kind == kind));
            else if (act == "cancelq") { var b = OwnBuilding(); if (b != null) W.CancelTrain(b, i); }
        }

        // ---------- events and sound ----------
        public void Sound(string name, double x, double y, float vol = 1)
        {
            var c = Cam.ViewCentre;
            float k = Cam.PxScale();
            var rect = Cam.Cam.pixelRect;
            float hw = rect.width / 2 * k, hh = rect.height / 2 * k;
            float dx = (float)(x - c.x) / hw, dy = (float)(y - c.y) / hh;
            float d = Mathf.Max(Mathf.Abs(dx), Mathf.Abs(dy));
            float fall = d <= 1.1f ? 1 : Mathf.Max(0, 1 - (d - 1.1f) / 1.4f);
            if (fall <= 0.03f) return;
            float near = Mathf.Clamp(1.25f - Cam.Dist / 40, 0.5f, 1);
            Sfx.Play(name, vol * fall * near, Mathf.Clamp(dx * 0.6f, -1, 1));
        }

        void HandleEvents()
        {
            var w = W;
            bool live = State == "play";
            int v = w.Viewer;
            bool Vis(double x, double y) => v < 0 || w.Visible[w.TileIdx(x, y)] != 0;
            foreach (var e in w.Events)
            {
                Fx.OnEvent(e, Views);
                if (!live) continue;
                switch (e.Type)
                {
                    case "shot":
                        if ((Vis(e.X, e.Y) || Vis(e.ToX, e.ToY)) && Config.Weapons.TryGetValue(e.W ?? "", out var wd)) Sound(wd.Sfx, e.X, e.Y, 0.8f);
                        break;
                    case "impact": if (e.Kind != "glob" && Vis(e.X, e.Y)) Sound("explosion", e.X, e.Y, 0.6f); break;
                    case "death": if (e.Vehicle && Vis(e.X, e.Y)) Sound("explosion", e.X, e.Y, 1); break;
                    case "destroyed": Sound("big", e.X, e.Y, 1); break;
                    case "burst": if (Vis(e.X, e.Y)) Sound("burst", e.X, e.Y, 1); break;
                    case "rise": if (Vis(e.X, e.Y)) Sound("rise", e.X, e.Y, 1); break;
                    case "built":
                        if (e.Owner == v) { Sfx.Play("built"); Hud.Toast(Strings.T("buildDone") + Strings.T(e.Kind), "good"); }
                        break;
                    case "trained":
                        if (e.Owner == v && w.Time - lastReady > 1.2) { lastReady = w.Time; Sfx.Play("ready", 0.6f); }
                        break;
                    case "alert":
                        if (e.Owner == v)
                        {
                            if (Alerts.Count < 8) Alerts.Add(new Alert { X = e.X, Y = e.Y });
                            if (w.Time - lastAlert > 10)
                            {
                                lastAlert = w.Time;
                                Sfx.Play("alert");
                                Hud.Toast(Strings.T("underAttack"), "bad");
                            }
                        }
                        break;
                    case "error":
                        if (e.Owner == v) { Hud.Toast(Strings.T(e.Msg), "warn"); Sfx.Play("error"); }
                        break;
                    case "eliminated":
                        if (e.Owner != v) Hud.Toast(Strings.T("eliminated"), "");
                        break;
                }
            }
            w.Events.Clear();
        }

        // ---------- loop ----------
        public bool InputActive => State == "play" && !Paused && !HelpOpen && W != null && !InputBroken && Page == "none";

        public bool OverUi(Vector2 screen) => Hud.OverUi(screen);

        void Update()
        {
            float real = Mathf.Min(0.1f, Mathf.Max(0, Time.unscaledDeltaTime));
            if (!InputBroken && Input.GetKeyDown(KeyCode.Escape)) OnBack();
            var w = W;
            bool running = w != null && (State == "end" || (State == "play" && !Paused && !HelpOpen));
            if (running)
            {
                float speed = State == "play" ? Settings.Speed : 1;
                acc += real * speed;
                int steps = 0;
                while (acc >= Config.TICK && steps < 10)
                {
                    w.Tick(Config.TICK);
                    HandleEvents();
                    acc -= Config.TICK;
                    steps++;
                }
                if (steps >= 10) acc = 0;
            }
            if (!InputBroken) In.Update(real);
            for (int i = Alerts.Count - 1; i >= 0; i--) { Alerts[i].T += real; if (Alerts[i].T > 3) Alerts.RemoveAt(i); }
            if (Mode == "place") RefreshGhost();

            // the battlefield ends where the command console begins
            Cam.Cam.rect = State == "play" || State == "end" ? Hud.ViewportRect() : new Rect(0, 0, 1, 1);
            if (w != null && Ground != null && (State == "play" || State == "end"))
            {
                Ground.UpdateFog(real);
                Ground.UpdateFields();
                Views.Sync(running ? real : 0);
                Cam.Shake = Fx.Shake;
                Cam.Update();
                Fx.Update(running ? real : 0, Cam.Cam);
                DrawOverlays();
                RenderSettings.fogStartDistance = Cam.Dist * 1.6f;
                RenderSettings.fogEndDistance = Cam.Dist * 4.2f + 20;
                Cam.Cam.cullingMask = ~0;
            }
            else
            {
                // menu backdrop: nothing to draw but the clear colour
                Cam.Cam.cullingMask = 0;
            }
            if (State == "play")
            {
                Hud.Update(real);
                if (w.Result != null && !Paused)
                {
                    endT += real;
                    if (endT > 1.6f) ShowEnd();
                }
            }
        }

        void LateUpdate() { Views?.LateSync(); }

        void OnGUI()
        {
            Hud.BeginGui();
            if ((State == "play" || State == "end") && W != null) Hud.Draw();
            Menu.Draw();
        }

        // ---------- overlays in the world ----------
        static Mesh UnitBox()
        {
            var k = new MeshKit();
            k.Box(new Vector3(0, 0, 0), Vector3.one, 0, new Color32(255, 255, 255, 255), new Color32(255, 255, 255, 255));
            return k.Build("unitbox");
        }

        static Mesh LineQuad()
        {
            var m = new Mesh { name = "line" };
            m.vertices = new[] { new Vector3(-0.5f, 0, 0), new Vector3(0.5f, 0, 0), new Vector3(0.5f, 0, 1), new Vector3(-0.5f, 0, 1) };
            m.uv = new[] { new Vector2(0, 0.5f), new Vector2(1, 0.5f), new Vector2(1, 0.5f), new Vector2(0, 0.5f) };
            m.colors32 = new[] { new Color32(255, 255, 255, 255), new Color32(255, 255, 255, 255), new Color32(255, 255, 255, 255), new Color32(255, 255, 255, 255) };
            m.triangles = new[] { 0, 2, 1, 0, 3, 2 };
            m.RecalculateBounds();
            return m;
        }

        void Ring(Vector3 at, float d, Color c)
        {
            mpb.SetColor("_Color", c);
            Graphics.DrawMesh(Fx.RingMesh, Matrix4x4.TRS(at, Quaternion.identity, new Vector3(d, 1, d)), ringMat, 0, null, 0, mpb);
        }

        void Line(Vector3 a, Vector3 b, Color c, float width)
        {
            var dir = b - a;
            float len = dir.magnitude;
            if (len < 0.01f) return;
            mpb.SetColor("_Color", c);
            Graphics.DrawMesh(lineMesh, Matrix4x4.TRS(a, Quaternion.LookRotation(dir / len, Vector3.up), new Vector3(width, 1, len)), lineMat, 0, null, 0, mpb);
        }

        void DrawOverlays()
        {
            var own = new Color(0.49f, 1f, 0.6f, 0.95f); var foe = new Color(1f, 0.35f, 0.24f, 0.95f); var neutral = new Color(1f, 0.85f, 0.4f, 0.9f);
            foreach (var e in Sel)
            {
                if (e.Dead) continue;
                var c = e.Owner == Viewer ? own : e.Owner >= 0 ? foe : neutral;
                if (e is Unit u)
                {
                    float d = Mathf.Max(0.5f, (float)(u.Radius / Config.TILE) * 2.6f);
                    Ring(Ground.Pos(u.X, u.Y, 0.04f + (float)u.Def.Air * 0.02f), d, c);
                }
                else if (e is Building b)
                {
                    Ring(Ground.Pos(b.X, b.Y, 0.05f), b.Size * 1.3f, c);
                    if (b.Owner == Viewer && b.Rally != null)
                    {
                        var r = b.Rally;
                        double rx = r.Target != null && !r.Target.Dead ? r.Target.X : r.X, ry = r.Target != null && !r.Target.Dead ? r.Target.Y : r.Y;
                        Line(Ground.Pos(b.X, b.Y, 0.3f), Ground.Pos(rx, ry, 0.06f), new Color(1, 1, 1, 0.6f), 0.06f);
                        Ring(Ground.Pos(rx, ry, 0.05f), 0.45f, new Color(1, 1, 1, 0.8f));
                    }
                }
                else if (e is Corpse || e is FieldTarget) Ring(Ground.Pos(e.X, e.Y, 0.05f), 0.8f, neutral);
            }
            // orders of the selected units: a faint line to where they are going
            int shown = 0;
            foreach (var e in Sel)
            {
                if (!(e is Unit u) || u.Dead || u.Owner != Viewer || !u.Dest.HasValue || shown++ > 24) continue;
                var dst = u.Dest.Value;
                Line(Ground.Pos(u.X, u.Y, 0.08f), Ground.Pos(dst.X, dst.Y, 0.08f), new Color(0.49f, 1f, 0.6f, 0.25f), 0.035f);
            }
            if (Ghost != null)
            {
                int size = Config.Buildings[Ghost.Kind].Size;
                var c = Ghost.Valid ? new Color(0.3f, 1f, 0.45f, 0.38f) : new Color(1f, 0.25f, 0.2f, 0.42f);
                double cx = (Ghost.Tx + size / 2.0) * Config.TILE, cy = (Ghost.Ty + size / 2.0) * Config.TILE;
                var at = Ground.Pos(cx, cy, 0);
                mpb.SetColor("_Color", c);
                Graphics.DrawMesh(boxMesh, Matrix4x4.TRS(at, Quaternion.identity, new Vector3(size - 0.08f, 0.5f + size * 0.15f, size - 0.08f)), ghostMat, 0, null, 0, mpb);
                Ring(at + Vector3.up * 0.05f, size * 1.3f, Ghost.Valid ? own : foe);
            }
        }
    }
}
