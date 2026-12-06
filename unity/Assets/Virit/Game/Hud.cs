using System.Collections.Generic;
using UnityEngine;
using Virit.Core;
using Rect = UnityEngine.Rect;

namespace Virit.Game
{
    // In-game interface (port of hud.js), drawn with IMGUI: a command console on the right
    // (radar, economy, production tabs, selection and context orders), quick tools on the left,
    // toasts and hints over the battlefield, health bars over units.
    public sealed class Hud
    {
        readonly GameRoot g;
        public float Scale = 1;
        float gw, gh;                 // screen size in GUI units
        Rect panel, tools;
        string tab = "build";
        float tabPinned, selT;
        string autoKey = "";
        string hint;
        sealed class ToastItem { public string Text, Kind; public float T; }
        readonly List<ToastItem> toasts = new List<ToastItem>();
        readonly List<(string act, string kind, int id)> cameos = new List<(string, string, int)>();
        Vector2 cameoScroll;
        Texture2D mini;
        Color32[] miniPx, miniBasePx;
        float miniT;
        const int MPX = 2;
        bool miniDrag;
        public UiStyle S;

        public Hud(GameRoot game) { g = game; }

        // ---------- layout ----------
        public void BeginGui()
        {
            bool portrait = Screen.height > Screen.width;
            Scale = Mathf.Clamp((portrait ? Screen.width : Screen.height) / 720f, 0.6f, 4f);
            GUI.matrix = Matrix4x4.Scale(new Vector3(Scale, Scale, 1));
            gw = Screen.width / Scale; gh = Screen.height / Scale;
            if (S == null) S = new UiStyle();
            S.Prepare();
            Layout();
        }

        void Layout()
        {
            bool portrait = Screen.height > Screen.width;
            if (!portrait)
            {
                float pw = Mathf.Min(330, gw * 0.36f);
                panel = new Rect(gw - pw, 0, pw, gh);
            }
            else
            {
                float ph = Mathf.Min(440, gh * 0.42f);
                panel = new Rect(0, gh - ph, gw, ph);
            }
            tools = new Rect(8, 8, 64, 3 * 70);
        }

        // the part of the screen the 3D view uses (normalised), right of / above the console
        public Rect ViewportRect()
        {
            if (S == null) { Scale = Mathf.Clamp(Mathf.Min(Screen.width, Screen.height) / 720f, 0.6f, 4f); gw = Screen.width / Scale; gh = Screen.height / Scale; Layout(); }
            bool portrait = Screen.height > Screen.width;
            if (!portrait) return new Rect(0, 0, Mathf.Clamp01(panel.x / gw), 1);
            float h = panel.height / gh;
            return new Rect(0, h, 1, 1 - h);
        }

        Vector2 ToGui(Vector2 screen) => new Vector2(screen.x / Scale, (Screen.height - screen.y) / Scale);

        public bool OverUi(Vector2 screen)
        {
            if (g.Page != "none") return true;
            var p = ToGui(screen);
            if (g.State != "play") return false;
            return panel.Contains(p) || tools.Contains(p);
        }

        public void SetTab(string t, bool user = false)
        {
            tab = t;
            if (user) { g.Sfx.Play("click"); tabPinned = 3; }
        }

        public void Toast(string msg, string kind)
        {
            toasts.Insert(0, new ToastItem { Text = msg, Kind = kind ?? "" });
            while (toasts.Count > 3) toasts.RemoveAt(toasts.Count - 1);
        }

        public void Hint(string text) { hint = text; }
        public void SelDirty() { selT = 0; }

        public void Setup()
        {
            toasts.Clear();
            tab = "build";
            tabPinned = 0;
            autoKey = "";
            BuildMinimapBase();
        }

        public void PressCameo(int i)
        {
            if (i < 0 || i >= cameos.Count) return;
            var c = cameos[i];
            g.OnCommand(c.act, c.kind, c.id);
        }

        public void Update(float dt)
        {
            foreach (var t in toasts) t.T += dt;
            toasts.RemoveAll(t => t.T > 2.9f);
            if (tabPinned > 0) tabPinned -= dt;
            selT -= dt;
            if (selT <= 0) { selT = 0.15f; AutoTab(); }
            miniT -= dt;
            if (miniT <= 0) { miniT = 0.1f; DrawMinimap(); }
        }

        // follow the selection: a worker opens construction, a production building opens the army
        void AutoTab()
        {
            if (tabPinned > 0) return;
            var own = g.Sel.FindAll(e => !e.Dead && e.Owner == g.Viewer);
            var key = string.Join(",", own.ConvertAll(e => e.Id.ToString()).ToArray());
            if (key == autoKey) return;
            autoKey = key;
            if (own.Count == 1 && own[0] is Building b && b.Def.Trains != null && b.Def.Trains.Length > 0) tab = "army";
            else if (own.Exists(e => e is Unit u && u.Def.Role == UnitRole.Worker)) tab = "build";
        }

        // ---------- minimap ----------
        void BuildMinimapBase()
        {
            var map = g.W.Map;
            int mw = map.W * MPX, mh = map.H * MPX;
            if (mini != null) Object.Destroy(mini);
            mini = new Texture2D(mw, mh, TextureFormat.RGBA32, false) { name = "virit-minimap", filterMode = FilterMode.Bilinear, wrapMode = TextureWrapMode.Clamp };
            miniPx = new Color32[mw * mh];
            miniBasePx = new Color32[mw * mh];
            var tex = g.Ground.GroundTex;
            int B = Ground.BORDER; float W = g.Ground.W, H = g.Ground.H;
            for (int y = 0; y < mh; y++)
                for (int x = 0; x < mw; x++)
                {
                    float u = (B + (x + 0.5f) / MPX) / W, v = (B + (y + 0.5f) / MPX) / H;
                    miniBasePx[y * mw + x] = tex.GetPixelBilinear(u, v);
                }
            DrawMinimap();
        }

        void Plot(int x, int y, Color32 c, int mw, int mh)
        {
            if (x < 0 || y < 0 || x >= mw || y >= mh) return;
            miniPx[y * mw + x] = c;
        }

        void PlotLine(Vector2 a, Vector2 b, Color32 c, int mw, int mh)
        {
            int n = Mathf.CeilToInt(Vector2.Distance(a, b)) + 1;
            for (int i = 0; i <= n; i++) { var p = Vector2.Lerp(a, b, i / (float)n); Plot((int)p.x, (int)p.y, c, mw, mh); }
        }

        void DrawMinimap()
        {
            if (mini == null || g.W == null) return;
            var w = g.W; var map = w.Map;
            int mw = map.W * MPX, mh = map.H * MPX;
            bool all = w.Viewer < 0;
            for (int y = 0; y < mh; y++)
                for (int x = 0; x < mw; x++)
                {
                    int ti = (y / MPX) * map.W + x / MPX;
                    var c = miniBasePx[y * mw + x];
                    float k = all || w.Visible[ti] != 0 ? 1f : w.Explored[ti] != 0 ? 0.55f : 0.12f;
                    float web = (all || w.Explored[ti] != 0) ? w.Web[ti] : 0;
                    float r = c.r, gg = c.g, b = c.b;
                    if (web > 0) { r += (70 - r) * web * 0.7f; gg += (30 - gg) * web * 0.7f; b += (90 - b) * web * 0.7f; }
                    if (map.FieldId[ti] >= 0 && (all || w.Explored[ti] != 0))
                    {
                        float a = w.FieldMax[ti] > 0 ? Mathf.Clamp01(w.FieldAmt[ti] / w.FieldMax[ti]) : 0;
                        r += (180 - r) * a * 0.45f; gg += (100 - gg) * a * 0.45f; b += (255 - b) * a * 0.45f;
                    }
                    miniPx[y * mw + x] = new Color32((byte)(r * k), (byte)(gg * k), (byte)(b * k), 255);
                }
            foreach (var b in w.Buildings)
            {
                if (b.Dead) continue;
                if (!all && b.Owner != w.Viewer && !b.Seen) continue;
                Color32 c = Pal.Team(w.Players[b.Owner].ColorIdx);
                for (int y = b.Ty * MPX; y < (b.Ty + b.Size) * MPX; y++)
                    for (int x = b.Tx * MPX; x < (b.Tx + b.Size) * MPX; x++) Plot(x, y, c, mw, mh);
            }
            foreach (var u in w.Units)
            {
                if (u.Dead || !w.IsVisible(u)) continue;
                Color32 c = Pal.TeamLight(w.Players[u.Owner].ColorIdx);
                int x = (int)(u.X / Config.TILE * MPX), y = (int)(u.Y / Config.TILE * MPX);
                Plot(x, y, c, mw, mh); Plot(x + 1, y, c, mw, mh); Plot(x, y + 1, c, mw, mh); Plot(x + 1, y + 1, c, mw, mh);
            }
            // alerts blink
            bool on = Mathf.Repeat(Time.unscaledTime * 3, 1) < 0.6f;
            if (on)
                foreach (var a in g.Alerts)
                {
                    int cx = (int)(a.X / Config.TILE * MPX), cy = (int)(a.Y / Config.TILE * MPX);
                    int r = 5 + (int)(a.T * 4);
                    for (int i = 0; i < 24; i++)
                    {
                        float an = i / 24f * Mathf.PI * 2;
                        Plot(cx + (int)(Mathf.Cos(an) * r), cy + (int)(Mathf.Sin(an) * r), new Color32(255, 70, 50, 255), mw, mh);
                    }
                }
            // what the camera sees
            var rect = g.Cam.Cam.pixelRect;
            var corners = new[] { new Vector2(rect.xMin, rect.yMin), new Vector2(rect.xMax, rect.yMin), new Vector2(rect.xMax, rect.yMax), new Vector2(rect.xMin, rect.yMax) };
            var pts = new Vector2[4];
            for (int i = 0; i < 4; i++) { var p = g.Cam.GroundAt(corners[i]); pts[i] = new Vector2(p.x * MPX, p.z * MPX); }
            var white = new Color32(255, 255, 255, 255);
            for (int i = 0; i < 4; i++) PlotLine(pts[i], pts[(i + 1) % 4], white, mw, mh);
            mini.SetPixels32(miniPx);
            mini.Apply(false);
        }

        // ---------- drawing ----------
        public void Draw()
        {
            var w = g.W;
            if (w == null) return;
            DrawWorldBars();
            if (g.In.Box.HasValue)
            {
                var b = g.In.Box.Value;
                var a = ToGui(new Vector2(b.xMin, b.yMax)); var c = ToGui(new Vector2(b.xMax, b.yMin));
                var r = Rect.MinMaxRect(a.x, a.y, c.x, c.y);
                S.Fill(r, new Color(0.49f, 1f, 0.6f, 0.12f));
                S.Frame(r, new Color(0.49f, 1f, 0.6f, 0.9f), 1.5f);
            }
            if (g.State != "play") return;
            DrawTools();
            DrawToasts();
            DrawPanel();
        }

        void DrawWorldBars()
        {
            var w = g.W;
            var vp = g.Cam.Cam.pixelRect;
            bool close = g.Cam.Dist < 26;
            foreach (var u in w.Units)
            {
                if (u.Dead || !w.IsVisible(u)) continue;
                bool sel = g.Sel.Contains(u);
                bool hurt = u.Hp < u.MaxHp && w.Time - u.LastHit < 3;
                if (!sel && !(hurt && close)) continue;
                var s = g.Cam.WorldToScreen(u.X, u.Y, g.Views.UnitHeight(u) + 0.18f + (float)u.Def.Air);
                if (s.z < 0 || !vp.Contains(new Vector2(s.x, s.y))) continue;
                var p = ToGui(s);
                float wd = Mathf.Clamp(g.Cam.RadiusPx(u.X, u.Y, (float)(u.Radius / Config.TILE)) * 2.2f / Scale, 18, 44);
                Bar(new Rect(p.x - wd / 2, p.y - 3, wd, 4), (float)(u.Hp / u.MaxHp), u.Owner == g.Viewer);
            }
            foreach (var b in w.Buildings)
            {
                if (b.Dead || (w.Viewer >= 0 && b.Owner != w.Viewer && !w.IsVisible(b))) continue;
                bool sel = g.Sel.Contains(b);
                bool hurt = b.Hp < b.MaxHp && w.Time - b.LastHit < 4;
                if (!sel && !hurt && b.Built) continue;
                var s = g.Cam.WorldToScreen(b.X, b.Y, g.Views.BuildingHeight(b) * (b.Built ? 1 : 0.8f) + 0.25f);
                if (s.z < 0 || !vp.Contains(new Vector2(s.x, s.y))) continue;
                var p = ToGui(s);
                float wd = Mathf.Clamp(g.Cam.RadiusPx(b.X, b.Y, b.Size * 0.45f) * 2 / Scale, 36, 110);
                if (!b.Built) { S.Fill(new Rect(p.x - wd / 2, p.y + 3, wd, 4), new Color(0, 0, 0, 0.6f)); S.Fill(new Rect(p.x - wd / 2, p.y + 3, wd * (float)b.Progress, 4), new Color(1f, 0.72f, 0.15f)); }
                if (sel || hurt) Bar(new Rect(p.x - wd / 2, p.y - 3, wd, 5), (float)(b.Hp / b.MaxHp), b.Owner == g.Viewer);
            }
        }

        void Bar(Rect r, float k, bool own)
        {
            S.Fill(new Rect(r.x - 1, r.y - 1, r.width + 2, r.height + 2), new Color(0, 0, 0, 0.7f));
            S.Fill(new Rect(r.x, r.y, r.width * Mathf.Clamp01(k), r.height), HpColor(k, own));
        }

        static Color HpColor(float k, bool own = true) =>
            !own ? new Color(1f, 0.36f, 0.27f) : k > 0.6f ? new Color(0.45f, 0.9f, 0.45f) : k > 0.3f ? new Color(1f, 0.75f, 0.25f) : new Color(1f, 0.33f, 0.25f);

        void DrawTools()
        {
            float y = tools.y;
            if (Tool(new Rect(tools.x, y, 64, 62), Strings.T("boxSelect"), g.BoxMode)) { g.BoxMode = !g.BoxMode; g.Sfx.Play("click"); }
            y += 70;
            if (Tool(new Rect(tools.x, y, 64, 62), Strings.T("army"), false)) g.SelectArmy();
            y += 70;
            int idle = g.IdleWorkers().Count;
            if (Tool(new Rect(tools.x, y, 64, 62), Strings.T("idleWorker") + (idle > 0 ? "\n" + idle : ""), idle > 0)) g.NextIdle();
        }

        bool Tool(Rect r, string label, bool on) => GUI.Button(r, label, on ? S.ToolOn : S.Tool);

        void DrawToasts()
        {
            float cx = panel.x > 1 ? panel.x / 2 : gw / 2, y = 12;
            foreach (var t in toasts)
            {
                float a = t.T > 2.4f ? 1 - (t.T - 2.4f) / 0.5f : 1;
                var size = S.Toast.CalcSize(new GUIContent(t.Text));
                var r = new Rect(cx - size.x / 2 - 14, y, size.x + 28, 34);
                var c = t.Kind == "bad" ? new Color(0.55f, 0.12f, 0.1f, 0.92f * a) : t.Kind == "good" ? new Color(0.12f, 0.38f, 0.18f, 0.92f * a) : t.Kind == "warn" ? new Color(0.5f, 0.36f, 0.08f, 0.92f * a) : new Color(0.1f, 0.1f, 0.12f, 0.9f * a);
                S.Fill(r, c);
                var old = GUI.color; GUI.color = new Color(1, 1, 1, a);
                GUI.Label(r, t.Text, S.Toast);
                GUI.color = old;
                y += 40;
            }
            if (!string.IsNullOrEmpty(hint))
            {
                var size = S.Toast.CalcSize(new GUIContent(hint));
                float bottom = panel.y > 1 ? panel.y : gh;
                var r = new Rect(cx - size.x / 2 - 14, bottom - 56, size.x + 28, 34);
                S.Fill(r, new Color(0, 0, 0, 0.65f));
                GUI.Label(r, hint, S.Toast);
            }
        }

        void DrawPanel()
        {
            var w = g.W; var p = w.Players[w.Viewer];
            S.Fill(panel, new Color(0.06f, 0.06f, 0.075f, 0.94f));
            S.Fill(new Rect(panel.x, panel.y, 2, panel.height), S.Accent * 0.7f);
            float pad = 8, x = panel.x + pad, y = panel.y + pad, wd = panel.width - pad * 2;
            bool portrait = panel.x < 1;
            // radar
            float ms = portrait ? Mathf.Min(panel.height - pad * 2, 220) : Mathf.Min(wd, gh * 0.3f);
            var mr = new Rect(x + (portrait ? 0 : (wd - ms) / 2), y, ms, ms);
            S.Fill(new Rect(mr.x - 1, mr.y - 1, mr.width + 2, mr.height + 2), new Color(0, 0, 0, 1));
            if (mini != null) GUI.DrawTexture(mr, mini, ScaleMode.StretchToFill, false);
            MinimapInput(mr);
            if (portrait) { x = mr.xMax + pad; wd = panel.xMax - x - pad; }
            else y = mr.yMax + pad;

            // economy
            var res = Config.Factions[p.Faction].Resource;
            float ew = (wd - 44) / 3;
            S.Fill(new Rect(x, y, ew - 4, 30), new Color(1, 1, 1, 0.06f));
            S.Fill(new Rect(x + 6, y + 9, 12, 12), res == "virit" ? Pal.Hex(Config.Virit.Main) : new Color(0.62f, 0.2f, 0.28f));
            GUI.Label(new Rect(x + 22, y, ew - 26, 30), Mathf.FloorToInt((float)p.Res).ToString(), S.Big);
            bool capped = p.SupplyUsed >= p.SupplyCap && p.SupplyCap < Config.MAX_SUPPLY;
            S.Fill(new Rect(x + ew, y, ew - 4, 30), capped ? new Color(0.6f, 0.2f, 0.1f, 0.5f) : new Color(1, 1, 1, 0.06f));
            GUI.Label(new Rect(x + ew + 6, y, ew - 10, 30), p.SupplyUsed + "/" + p.SupplyCap, S.Big);
            GUI.Label(new Rect(x + ew * 2, y, ew, 30), Clock(w.Time), S.Big);
            if (GUI.Button(new Rect(x + wd - 40, y, 40, 30), "II", S.Button)) { g.Sfx.Play("click"); g.Pause(); }
            y += 36;

            // tabs
            int queued = 0;
            foreach (var b in w.Buildings) if (!b.Dead && b.Owner == w.Viewer) queued += b.Queue.Count;
            if (GUI.Button(new Rect(x, y, wd / 2 - 2, 32), Strings.T("tabBuild"), tab == "build" ? S.TabOn : S.Tab)) SetTab("build", true);
            if (GUI.Button(new Rect(x + wd / 2 + 2, y, wd / 2 - 2, 32), Strings.T("tabArmy") + (queued > 0 ? "  (" + queued + ")" : ""), tab == "army" ? S.TabOn : S.Tab)) SetTab("army", true);
            y += 38;

            // context orders and selection sit at the bottom; cameos fill what is left
            float cmdH = 46, selH = 104;
            float bottom = panel.yMax - pad;
            var cmdRect = new Rect(x, bottom - cmdH, wd, cmdH);
            var selRect = new Rect(x, cmdRect.y - selH - 6, wd, selH);
            var camRect = new Rect(x, y, wd, Mathf.Max(60, selRect.y - 6 - y));
            DrawCameos(camRect);
            DrawSelection(selRect);
            DrawCommands(cmdRect);
        }

        void MinimapInput(Rect mr)
        {
            var e = Event.current;
            if (e.type == EventType.MouseDown && mr.Contains(e.mousePosition)) { miniDrag = true; e.Use(); }
            if (e.type == EventType.MouseUp) miniDrag = false;
            if (miniDrag && (e.type == EventType.MouseDown || e.type == EventType.MouseDrag || e.type == EventType.Used))
            {
                var m = e.mousePosition;
                var map = g.W.Map;
                float fx = Mathf.Clamp01((m.x - mr.x) / mr.width), fy = Mathf.Clamp01(1 - (m.y - mr.y) / mr.height);
                g.Cam.CenterOn(fx * map.PxW, fy * map.PxH);
                g.In.StopInertia();
                if (e.type == EventType.MouseDrag) e.Use();
            }
        }

        static string Clock(double s) => Mathf.FloorToInt((float)s / 60) + ":" + (Mathf.FloorToInt((float)s) % 60).ToString("00");

        void DrawCameos(Rect area)
        {
            var w = g.W; int v = w.Viewer; var p = w.Players[v];
            cameos.Clear();
            var items = new List<CameoItem>();
            if (tab == "build")
            {
                string placing = g.Mode == "place" ? g.PlaceKind : null;
                foreach (var k in Config.Factions[p.Faction].Builds)
                {
                    var d = Config.Buildings[k];
                    bool req = w.ReqMet(v, k);
                    items.Add(new CameoItem { Act = "build", Kind = k, Name = Strings.T(k), Cost = d.Cost, Poor = p.Res < d.Cost, Locked = !req, LockText = req ? "" : Strings.T(d.Req), Mark = placing == k });
                }
            }
            else
            {
                var rec = g.Recruiters();
                bool same = rec.Count > 0 && rec.TrueForAll(b => b.Kind == rec[0].Kind);
                if (same)
                {
                    var built = rec.FindAll(b => b.Built);
                    foreach (var k in rec[0].Def.Trains)
                    {
                        var d = Config.Units[k];
                        bool req = w.ReqMet(v, k);
                        int count = 0; float prog = 0;
                        foreach (var b in built)
                            for (int i = 0; i < b.Queue.Count; i++)
                                if (b.Queue[i].Kind == k) { count++; if (i == 0) prog = Mathf.Max(prog, (float)(b.Queue[0].T / d.Time)); }
                        int n = d.Squad > 1 ? d.Squad : 1, cost = d.Cost * n;
                        bool locked = built.Count == 0 || !req;
                        items.Add(new CameoItem { Act = "train", Kind = k, Name = Strings.T(k), Cost = cost, Poor = p.Res < cost, Locked = locked, LockText = built.Count == 0 ? Strings.T("s_constructing") : Strings.T(d.Req), Squad = n, Count = count, Progress = prog });
                    }
                }
                else
                {
                    var seen = new Dictionary<string, int>();
                    var list = w.Buildings.FindAll(b => !b.Dead && b.Owner == v && b.Def.Trains != null && b.Def.Trains.Length > 0);
                    foreach (var b in list)
                    {
                        seen[b.Kind] = seen.TryGetValue(b.Kind, out int s) ? s + 1 : 1;
                        bool many = list.FindAll(x => x.Kind == b.Kind).Count > 1;
                        var q = b.Queue.Count > 0 ? b.Queue[0] : null;
                        items.Add(new CameoItem
                        {
                            Act = "pick", Kind = b.Kind, Id = b.Id, Name = Strings.T(b.Kind) + (many ? " " + seen[b.Kind] : ""), Cost = -1,
                            Locked = !b.Built, LockText = Strings.T("s_constructing"), Count = b.Queue.Count,
                            Progress = q != null ? (float)(q.T / Config.Units[q.Kind].Time) : 0, Now = q != null ? Strings.T(q.Kind) : null,
                        });
                    }
                    if (list.Count == 0) { GUI.Label(area, Strings.T("noRecruiters"), S.Small); return; }
                }
            }
            int cols = area.width > 420 ? 4 : 3;
            float cw = (area.width - (cols - 1) * 6) / cols, ch = 66;
            int rows = (items.Count + cols - 1) / cols;
            var view = new Rect(0, 0, area.width - 14, rows * (ch + 6));
            bool scroll = view.height > area.height;
            if (scroll) { cw = (area.width - 14 - (cols - 1) * 6) / cols; cameoScroll = GUI.BeginScrollView(area, cameoScroll, view, false, true); }
            else GUI.BeginGroup(area);
            for (int i = 0; i < items.Count; i++)
            {
                var it = items[i];
                cameos.Add((it.Act, it.Kind, it.Id));
                var r = new Rect((i % cols) * (cw + 6), (i / cols) * (ch + 6), cw, ch);
                Cameo(r, it, i);
            }
            if (scroll) GUI.EndScrollView(); else GUI.EndGroup();
        }

        sealed class CameoItem
        {
            public string Act, Kind, Name, LockText, Now;
            public int Cost, Squad, Count, Id = -1;
            public bool Poor, Locked, Mark;
            public float Progress;
        }

        void Cameo(Rect r, CameoItem it, int index)
        {
            var style = it.Locked ? S.CameoLocked : it.Poor ? S.CameoOff : it.Mark ? S.CameoOn : S.Cameo;
            var e = Event.current;
            // right click (or long press handled by the button) cancels the newest order of that kind
            if (e.type == EventType.MouseDown && e.button == 1 && r.Contains(e.mousePosition) && it.Act == "train") { g.OnCommand("untrain", it.Kind); e.Use(); }
            if (GUI.Button(r, "", style)) g.OnCommand(it.Act, it.Kind, it.Id);
            S.Fill(new Rect(r.x + 4, r.y + 4, 4, r.height - 8), Pal.Team(g.W.Players[g.Viewer].ColorIdx) * (it.Locked ? 0.4f : 1));
            GUI.Label(new Rect(r.x + 12, r.y + 3, r.width - 16, 22), it.Name + (it.Squad > 1 ? " ×" + it.Squad : ""), S.CameoName);
            if (it.Cost >= 0) GUI.Label(new Rect(r.x + 12, r.y + 24, r.width - 16, 18), it.Cost.ToString(), it.Poor ? S.SmallBad : S.Small);
            if (it.Now != null) GUI.Label(new Rect(r.x + 12, r.y + 24, r.width - 16, 18), "> " + it.Now, S.Small);
            if (it.Locked) GUI.Label(new Rect(r.x + 12, r.y + 42, r.width - 16, 20), it.LockText, S.SmallDim);
            else if (index < 9) GUI.Label(new Rect(r.xMax - 18, r.yMax - 20, 14, 18), (index + 1).ToString(), S.SmallDim);
            if (it.Count > 0) { var cr = new Rect(r.xMax - 26, r.y + 4, 22, 20); S.Fill(cr, S.Accent); GUI.Label(cr, it.Count.ToString(), S.Badge); }
            if (it.Mark) { var cr = new Rect(r.xMax - 26, r.y + 4, 22, 20); S.Fill(cr, S.Accent); GUI.Label(cr, "●", S.Badge); }
            if (it.Progress > 0) { S.Fill(new Rect(r.x + 4, r.yMax - 6, r.width - 8, 3), new Color(0, 0, 0, 0.6f)); S.Fill(new Rect(r.x + 4, r.yMax - 6, (r.width - 8) * Mathf.Clamp01(it.Progress), 3), S.Accent); }
        }

        string StatusOf(Entity e)
        {
            if (e is Building b)
            {
                if (!b.Built) return Strings.T("s_constructing") + " " + Mathf.FloorToInt((float)b.Progress * 100) + "%";
                if (b.Blocked) return Strings.T("s_blocked");
                if (b.Queue.Count > 0) return Strings.T("s_training");
                return "";
            }
            if (e is Unit u)
            {
                var o = u.Order;
                string load = u.Def.Role == UnitRole.Harvester ? " · " + Mathf.FloorToInt((float)u.Carry) + "/" + u.Def.Cap : "";
                if (o == null) return (u.Target != null ? Strings.T("s_attack") : Strings.T("s_idle")) + load;
                if (o.Type == OrderType.Harvest && (o.Phase == Phase.Return || o.Phase == Phase.Unload)) return Strings.T(o.Phase == Phase.Return ? "s_return" : "s_unload") + load;
                return Strings.T("s_" + o.Type.ToString().ToLowerInvariant()) + load;
            }
            if (e is FieldTarget f && f.Id >= 0 && f.Id < g.W.Fields.Count)
            {
                var fl = g.W.Fields[f.Id];
                return Strings.T("amount") + ": " + Mathf.FloorToInt((float)fl.Total) + " / " + Mathf.FloorToInt((float)fl.Max);
            }
            return "";
        }

        void DrawSelection(Rect r)
        {
            S.Fill(r, new Color(1, 1, 1, 0.04f));
            var w = g.W;
            var sel = g.Sel.FindAll(e => !e.Dead);
            if (sel.Count != g.Sel.Count) g.SetSelection(sel);
            if (sel.Count == 0) { GUI.Label(new Rect(r.x + 8, r.y, r.width - 16, r.height), Strings.T("selectHint"), S.SmallDimCentre); return; }
            if (GUI.Button(new Rect(r.xMax - 30, r.y + 4, 26, 26), "×", S.Button)) { g.OnSelAction("clear", 0, null); return; }
            if (sel.Count == 1)
            {
                var e = sel[0];
                string name = e is FieldTarget ? Strings.T("field") : e is Corpse ? Strings.T("corpse") : Strings.T(e.Kind);
                if (e.Owner >= 0) S.Fill(new Rect(r.x + 6, r.y + 8, 6, 26), Pal.Team(w.Players[e.Owner].ColorIdx));
                GUI.Label(new Rect(r.x + 18, r.y + 4, r.width - 52, 30), name, S.Title);
                string hpTxt = "";
                if (e is Actor a)
                {
                    float k = Mathf.Max(0, (float)(a.Hp / a.MaxHp));
                    var br = new Rect(r.x + 8, r.y + 38, r.width - 16, 8);
                    S.Fill(br, new Color(0, 0, 0, 0.6f));
                    S.Fill(new Rect(br.x, br.y, br.width * k, br.height), HpColor(k));
                    hpTxt = Mathf.CeilToInt((float)a.Hp) + "/" + Mathf.RoundToInt((float)a.MaxHp);
                }
                var st = StatusOf(e);
                GUI.Label(new Rect(r.x + 8, r.y + 48, r.width - 16, 22), hpTxt + (hpTxt != "" && st != "" ? " · " : "") + st, S.Small);
                if (e is Building qb && qb.Owner == g.Viewer && qb.Queue.Count > 0)
                {
                    float qx = r.x + 8;
                    for (int i = 0; i < qb.Queue.Count && qx < r.xMax - 40; i++)
                    {
                        var q = qb.Queue[i];
                        var qr = new Rect(qx, r.y + 70, 34, 30);
                        if (GUI.Button(qr, "", S.Button)) { g.OnSelAction("cancelq", i, null); return; }
                        GUI.Label(qr, Strings.T(q.Kind).Substring(0, Mathf.Min(3, Strings.T(q.Kind).Length)), S.Badge);
                        if (i == 0) S.Fill(new Rect(qr.x + 2, qr.yMax - 4, (qr.width - 4) * Mathf.Clamp01((float)(q.T / Config.Units[q.Kind].Time)), 3), S.Accent);
                        qx += 38;
                    }
                }
                return;
            }
            // several: grouped by kind, tap a group to keep only it
            var groups = new List<(string kind, int owner, int n, float hp)>();
            foreach (var e in sel)
            {
                if (!(e is Actor a)) continue;
                int gi = groups.FindIndex(x => x.kind == e.Kind);
                if (gi < 0) groups.Add((e.Kind, e.Owner, 1, (float)(a.Hp / a.MaxHp)));
                else { var gr = groups[gi]; groups[gi] = (gr.kind, gr.owner, gr.n + 1, gr.hp + (float)(a.Hp / a.MaxHp)); }
            }
            GUI.Label(new Rect(r.x + 8, r.y + 4, r.width - 50, 24), sel.Count.ToString(), S.Title);
            float gx = r.x + 6, gy = r.y + 32, bw = 74;
            foreach (var gr in groups)
            {
                if (gx + bw > r.xMax - 4) { gx = r.x + 6; gy += 36; }
                if (gy + 32 > r.yMax) break;
                var br = new Rect(gx, gy, bw, 32);
                if (GUI.Button(br, "", S.Button)) { g.OnSelAction("kind", 0, gr.kind); return; }
                GUI.Label(new Rect(br.x + 4, br.y, br.width - 8, 22), Strings.T(gr.kind) + " " + gr.n, S.TinyCentre);
                float k = gr.hp / gr.n;
                S.Fill(new Rect(br.x + 4, br.yMax - 7, (br.width - 8) * k, 3), HpColor(k));
                gx += bw + 4;
            }
        }

        void DrawCommands(Rect r)
        {
            var w = g.W; var p = w.Players[w.Viewer];
            var own = g.Sel.FindAll(e => !e.Dead && e.Owner == w.Viewer);
            var btns = new List<(string act, string label, bool off, bool primary)>();
            if (g.Mode == "place")
            {
                bool valid = g.Ghost != null && g.Ghost.Valid;
                btns.Add(("confirm", Strings.T("confirm"), !valid, true));
                btns.Add(("cancel", Strings.T("cancel"), false, false));
            }
            else if (g.Mode == "amove" || g.Mode == "rally") btns.Add(("cancel", Strings.T("cancel"), false, false));
            else if (own.Count > 0 && own[0] is Unit)
            {
                var units = own.FindAll(e => e is Unit).ConvertAll(e => (Unit)e);
                bool workers = units.Exists(u => u.Def.Role == UnitRole.Worker);
                bool fighters = units.Exists(u => u.Weapon != null && u.Def.Role != UnitRole.Worker);
                if (fighters) btns.Add(("amove", Strings.T("attackMove"), false, false));
                btns.Add(("stop", Strings.T("stop"), false, false));
                if (workers && p.Faction == Faction.Infected) btns.Add(("collect", Strings.T("collect"), false, false));
            }
            else if (own.Count == 1 && own[0] is Building b)
            {
                if (!b.Built) btns.Add(("cancelBuild", Strings.T("cancelBuild"), false, false));
                else if (b.Def.Trains != null && b.Def.Trains.Length > 0) btns.Add(("rally", Strings.T("rally"), false, false));
            }
            if (btns.Count == 0) return;
            float bw = (r.width - (btns.Count - 1) * 6) / btns.Count;
            for (int i = 0; i < btns.Count; i++)
            {
                var bt = btns[i];
                var br = new Rect(r.x + i * (bw + 6), r.y, bw, r.height);
                var style = bt.off ? S.CameoOff : bt.primary ? S.Primary : S.Button;
                if (GUI.Button(br, bt.label, style) && !bt.off) g.OnCommand(bt.act, null);
            }
        }
    }
}
