using UnityEngine;
using Virit.Core;
using Rect = UnityEngine.Rect;

namespace Virit.Game
{
    // Menus drawn with IMGUI (a compact port of menu.js and the screens in main.js): skirmish
    // setup (faction, difficulty, opponents, region), settings, how to play, credits, pause and
    // the end of a match.
    public sealed class Menu
    {
        readonly GameRoot g;
        Vector2 regionScroll, creditScroll, helpScroll;
        bool gfxHint;
        static readonly string[] Q = { "qUltra", "qHigh", "qMedium", "qLow" };

        public Menu(GameRoot game) { g = game; }

        UiStyle S => g.Hud.S;
        float W => Screen.width / g.Hud.Scale;
        float H => Screen.height / g.Hud.Scale;

        public void Draw()
        {
            S.Accent = g.Settings.Faction == "infected" ? UiStyle.Infected : UiStyle.Humans;
            S.Prepare();
            if (g.InputBroken) { Card(520, 200, () => GUILayout.Label("Player Settings > Other Settings > Active Input Handling: set it to \"Both\" (or \"Input Manager (Old)\") and restart.", S.Para)); return; }
            switch (g.Page)
            {
                case "menu": Main(); break;
                case "settings": Main(true); Settings(); break;
                case "credits": if (g.State == "menu") Main(true); CreditsPage(); break;
                case "help": if (g.State == "menu") Main(true); Help(); break;
                case "pause": Dim(); Pause(); break;
                case "end": Dim(); End(); break;
                case "loading": Loading(); break;
            }
        }

        void Dim() => S.Fill(new Rect(0, 0, W, H), new Color(0, 0, 0, 0.55f));

        void Card(float w, float h, System.Action body)
        {
            w = Mathf.Min(w, W - 24); h = Mathf.Min(h, H - 24);
            var r = new Rect((W - w) / 2, (H - h) / 2, w, h);
            S.Fill(r, new Color(0.08f, 0.08f, 0.1f, 0.97f));
            S.Fill(new Rect(r.x, r.y, r.width, 3), S.Accent);
            GUILayout.BeginArea(new Rect(r.x + 18, r.y + 16, r.width - 36, r.height - 30));
            body();
            GUILayout.EndArea();
        }

        bool Seg(string label, bool on, float width = 0)
        {
            var opts = width > 0 ? new[] { GUILayout.Height(40), GUILayout.Width(width) } : new[] { GUILayout.Height(40) };
            return GUILayout.Button(label, on ? S.ChipOn : S.Chip, opts);
        }

        void Loading()
        {
            S.Fill(new Rect(0, 0, W, H), new Color(0.043f, 0.039f, 0.055f));
            GUI.Label(new Rect(0, H / 2 - 60, W, 60), Strings.T("title"), S.Huge);
            GUI.Label(new Rect(0, H / 2 + 10, W, 30), Strings.T("generating"), new GUIStyle(S.Label) { alignment = TextAnchor.MiddleCenter });
        }

        // ---------- main menu: skirmish setup ----------
        void Main(bool behind = false)
        {
            var s = g.Settings;
            S.Fill(new Rect(0, 0, W, H), new Color(0.043f, 0.039f, 0.055f));
            // a dim relief of the region in the background: just bands of colour
            for (int i = 0; i < 12; i++) S.Fill(new Rect(0, H * i / 12f, W, H / 12f), Color.Lerp(new Color(0.07f, 0.06f, 0.08f), S.Accent * 0.12f, i / 11f));
            float pad = 20, left = pad, colW = Mathf.Min(460, W * 0.46f);
            GUI.Label(new Rect(left, pad, colW, 64), Strings.T("title"), new GUIStyle(S.Huge) { alignment = TextAnchor.MiddleLeft });
            GUI.Label(new Rect(left, pad + 62, colW, 24), Strings.T("tagline"), S.Small);
            GUI.Label(new Rect(left, pad + 88, colW, 60), Strings.T("lore"), S.Para);
            if (behind) GUI.enabled = false;

            GUILayout.BeginArea(new Rect(left, pad + 156, colW, H - pad * 2 - 156));
            GUILayout.Label(Strings.T("faction"), S.Title);
            GUILayout.BeginHorizontal();
            foreach (var f in new[] { "humans", "infected" })
                if (GUILayout.Button(Strings.T(f) + "\n" + Strings.T(f + "Sub"), s.Faction == f ? S.ChipOn : S.Chip, GUILayout.Height(64))) { s.Faction = f; g.Save(); g.Sfx.Play("click"); }
            GUILayout.EndHorizontal();
            GUILayout.Space(8);
            GUILayout.Label(Strings.T("difficulty"), S.Title);
            GUILayout.BeginHorizontal();
            foreach (var d in new[] { "easy", "normal", "hard" })
                if (Seg(Strings.T(d), s.Difficulty == d)) { s.Difficulty = d; g.Save(); g.Sfx.Play("click"); }
            GUILayout.EndHorizontal();
            GUILayout.Space(8);
            GUILayout.Label(Strings.T("opponents"), S.Title);
            GUILayout.BeginHorizontal();
            for (int n = 1; n <= 3; n++)
                if (Seg(n.ToString(), s.Opponents == n)) { s.Opponents = n; g.Save(); g.Sfx.Play("click"); }
            GUILayout.EndHorizontal();
            GUILayout.Space(14);
            if (GUILayout.Button(Strings.T("play"), S.Primary, GUILayout.Height(56))) { g.Sfx.Play("click"); g.StartMatch(); }
            GUILayout.Space(8);
            GUILayout.BeginHorizontal();
            if (GUILayout.Button(Strings.T("m_settings"), S.Chip, GUILayout.Height(40))) { g.Sfx.Play("click"); gfxHint = false; g.ShowPage("settings"); }
            if (GUILayout.Button(Strings.T("howTo"), S.Chip, GUILayout.Height(40))) { g.Sfx.Play("click"); g.OpenHelp(); }
            if (GUILayout.Button(Strings.T("credits"), S.Chip, GUILayout.Height(40))) { g.Sfx.Play("click"); g.ShowPage("credits"); }
            GUILayout.EndHorizontal();
            GUILayout.EndArea();

            // regions of the Collapse Belt
            float rx = left + colW + pad, rw = W - rx - pad;
            if (rw > 200)
            {
                GUI.Label(new Rect(rx, pad + 8, rw, 30), Strings.T("m_belt"), S.Title);
                var area = new Rect(rx, pad + 44, rw, H - pad * 2 - 44);
                float rowH = 74;
                var view = new Rect(0, 0, rw - 16, Regions.All.Length * (rowH + 6));
                regionScroll = GUI.BeginScrollView(area, regionScroll, view, false, false);
                for (int i = 0; i < Regions.All.Length; i++)
                {
                    var r = Regions.All[i];
                    var rr = new Rect(0, i * (rowH + 6), view.width, rowH);
                    bool on = s.Region == r.Id;
                    bool was = GUI.enabled;
                    if (r.Locked) GUI.enabled = false;
                    if (GUI.Button(rr, "", on ? S.CameoOn : S.Cameo) && !r.Locked) { s.Region = r.Id; g.Save(); g.Sfx.Play("click"); }
                    GUI.enabled = was;
                    var own = r.Own == "humans" ? UiStyle.Humans : r.Own == "infected" ? UiStyle.Infected : r.Own == "aliens" ? Pal.Hex("#3fd0c9") : Pal.Hex("#d65646");
                    S.Fill(new Rect(rr.x + 6, rr.y + 8, 5, rr.height - 16), own);
                    GUI.Label(new Rect(rr.x + 20, rr.y + 6, rr.width - 30, 24), Strings.T("r_" + r.Id), S.CameoName);
                    var rich = Strings.List("m_rich");
                    string info = Strings.T("m_land") + ": " + Strings.T("land_" + r.Land) + " · " + Strings.T("mapSize") + ": " + Strings.T(r.Size)
                        + " · " + Strings.T("m_threat") + ": " + new string('■', r.Threat) + (rich.Length == 3 ? " · " + rich[Mathf.Clamp(r.Rich, 0, 2)] : "");
                    GUI.Label(new Rect(rr.x + 20, rr.y + 28, rr.width - 30, 20), info, S.Small);
                    GUI.Label(new Rect(rr.x + 20, rr.y + 48, rr.width - 30, 20), r.Locked ? Strings.T("m_lockedRegion") : Strings.T("rd_" + r.Id), S.SmallDim);
                }
                GUI.EndScrollView();
            }
            GUI.enabled = true;
        }

        void Settings()
        {
            var s = g.Settings;
            Dim();
            Card(560, 360, () =>
            {
                GUILayout.Label(Strings.T("m_settings"), S.Title);
                GUILayout.Space(10);
                GUILayout.BeginHorizontal();
                GUILayout.Label(Strings.T("language"), S.Label, GUILayout.Width(150));
                if (Seg("Русский", Strings.Lang == "ru")) { Strings.SetLang("ru"); s.Lang = "ru"; g.Save(); g.Sfx.Play("click"); }
                if (Seg("English", Strings.Lang == "en")) { Strings.SetLang("en"); s.Lang = "en"; g.Save(); g.Sfx.Play("click"); }
                GUILayout.EndHorizontal();
                GUILayout.BeginHorizontal();
                GUILayout.Label(Strings.T("sound"), S.Label, GUILayout.Width(150));
                if (Seg(Strings.T("on"), s.Sound)) { s.Sound = true; g.Sfx.Enabled = true; g.Save(); g.Sfx.Play("click"); }
                if (Seg(Strings.T("off"), !s.Sound)) { s.Sound = false; g.Sfx.Enabled = false; g.Save(); }
                GUILayout.EndHorizontal();
                GUILayout.BeginHorizontal();
                GUILayout.Label(Strings.T("graphics"), S.Label, GUILayout.Width(150));
                for (int i = 0; i < Settings_.Length; i++)
                    if (Seg(Strings.T(Q[i]), s.Quality == Settings_[i])) { s.Quality = Settings_[i]; g.Save(); g.ApplyQuality(); gfxHint = true; g.Sfx.Play("click"); }
                GUILayout.EndHorizontal();
                // always laid out (empty when hidden): a control that appears in the middle of a
                // click event would not match the layout pass
                GUILayout.Label(gfxHint ? Strings.T("gfxRestart") : " ", S.SmallDim);
                GUILayout.FlexibleSpace();
                if (GUILayout.Button(Strings.T("close"), S.Primary, GUILayout.Height(46))) { g.Sfx.Play("click"); g.ShowPage(g.State == "menu" ? "menu" : "pause"); }
            });
        }

        static readonly string[] Settings_ = Virit.Game.Settings.Qualities;

        void CreditsPage()
        {
            Dim();
            Card(720, 560, () =>
            {
                GUILayout.Label(Strings.T("credits"), S.Title);
                GUILayout.Label(Strings.T("creditsIntro"), S.Para);
                GUILayout.Space(6);
                creditScroll = GUILayout.BeginScrollView(creditScroll);
                var list = Credits.All;
                if (list.Count == 0) GUILayout.Label("CREDITS.md", S.Small);
                foreach (var c in list)
                {
                    if (GUILayout.Button(c.Title, S.Chip, GUILayout.Height(30)) && !string.IsNullOrEmpty(c.Url)) Application.OpenURL(c.Url);
                    GUILayout.Label(Strings.T("creditsBy") + " " + (c.Author == "" ? "—" : c.Author) + " · " + c.License + " · " + c.Source, S.SmallDim);
                    GUILayout.Space(4);
                }
                GUILayout.EndScrollView();
                if (GUILayout.Button(Strings.T("close"), S.Primary, GUILayout.Height(46))) { g.Sfx.Play("click"); g.ShowPage(g.State == "menu" ? "menu" : "pause"); }
            });
        }

        void Help()
        {
            if (g.State != "menu") Dim();
            Card(760, 600, () =>
            {
                GUILayout.Label(Strings.T("howTo"), S.Title);
                helpScroll = GUILayout.BeginScrollView(helpScroll);
                bool touch = Input.touchSupported && Application.isMobilePlatform;
                foreach (var kv in Strings.Pairs(touch ? "helpTouch" : "helpMouse"))
                {
                    GUILayout.BeginHorizontal();
                    GUILayout.Label(kv.Key, new GUIStyle(S.Small) { fontStyle = FontStyle.Bold, wordWrap = true }, GUILayout.Width(220));
                    GUILayout.Label(kv.Value, S.Para);
                    GUILayout.EndHorizontal();
                    GUILayout.Space(4);
                }
                GUILayout.Space(8);
                GUILayout.Label(Strings.T("helpGoal"), S.Para);
                GUILayout.Space(6);
                GUILayout.Label(Strings.T("helpHumans"), new GUIStyle(S.Para) { normal = { textColor = UiStyle.Humans } });
                GUILayout.Space(6);
                GUILayout.Label(Strings.T("helpInfected"), new GUIStyle(S.Para) { normal = { textColor = UiStyle.Infected } });
                GUILayout.EndScrollView();
                if (GUILayout.Button(Strings.T("close"), S.Primary, GUILayout.Height(46))) { g.Sfx.Play("click"); g.CloseHelp(); }
            });
        }

        void Pause()
        {
            var s = g.Settings;
            Card(480, 400, () =>
            {
                GUILayout.Label(Strings.T("paused"), S.Title);
                GUILayout.Space(8);
                if (GUILayout.Button(Strings.T("resume"), S.Primary, GUILayout.Height(52))) { g.Sfx.Play("click"); g.Resume(); }
                GUILayout.Space(8);
                GUILayout.BeginHorizontal();
                GUILayout.Label(Strings.T("speed"), S.Label, GUILayout.Width(120));
                foreach (var sp in new[] { 1f, 1.5f, 2f })
                    if (Seg(sp + "×", Mathf.Approximately(s.Speed, sp))) { s.Speed = sp; g.Save(); g.Sfx.Play("click"); }
                GUILayout.EndHorizontal();
                GUILayout.BeginHorizontal();
                if (GUILayout.Button(Strings.T("sound") + ": " + (s.Sound ? Strings.T("on") : Strings.T("off")), S.Chip, GUILayout.Height(40))) { s.Sound = !s.Sound; g.Sfx.Enabled = s.Sound; g.Save(); g.Sfx.Play("click"); }
                if (GUILayout.Button(Strings.T("howTo"), S.Chip, GUILayout.Height(40))) { g.Sfx.Play("click"); g.OpenHelp(); }
                GUILayout.EndHorizontal();
                GUILayout.FlexibleSpace();
                GUILayout.BeginHorizontal();
                if (GUILayout.Button(Strings.T("restart"), S.Chip, GUILayout.Height(44))) { g.Sfx.Play("click"); g.StartMatch(); }
                if (GUILayout.Button(Strings.T("quit"), S.Chip, GUILayout.Height(44))) { g.Sfx.Play("click"); g.ToMenu(); }
                GUILayout.EndHorizontal();
            });
        }

        void End()
        {
            var w = g.W;
            if (w == null) return;
            var p = w.Players[w.Viewer];
            bool win = w.Result == "victory";
            Card(520, 460, () =>
            {
                GUILayout.Label(win ? Strings.T("victory") : Strings.T("defeat"), new GUIStyle(S.Huge) { fontSize = 40, normal = { textColor = win ? new Color(0.5f, 1f, 0.6f) : new Color(1f, 0.4f, 0.3f) } });
                GUILayout.Label(win ? Strings.T("victoryText") : Strings.T("defeatText"), S.Para);
                GUILayout.Space(10);
                var res = Config.Factions[p.Faction].Resource;
                Row(Strings.T("time"), Mathf.FloorToInt((float)w.Time / 60) + ":" + (Mathf.FloorToInt((float)w.Time) % 60).ToString("00"));
                Row(Strings.T("unitsBuilt"), p.Stats.Built.ToString());
                Row(Strings.T("unitsLost"), p.Stats.Lost.ToString());
                Row(Strings.T("kills"), p.Stats.Kills.ToString());
                Row(Strings.T("mined") + " (" + Strings.T(res) + ")", Mathf.RoundToInt((float)p.Stats.Mined).ToString());
                if (p.Faction == Faction.Infected) Row(Strings.T("raised"), p.Stats.Raised.ToString());
                GUILayout.FlexibleSpace();
                GUILayout.BeginHorizontal();
                if (GUILayout.Button(Strings.T("playAgain"), S.Primary, GUILayout.Height(50))) { g.Sfx.Play("click"); g.StartMatch(); }
                if (GUILayout.Button(Strings.T("quit"), S.Chip, GUILayout.Height(50))) { g.Sfx.Play("click"); g.ToMenu(); }
                GUILayout.EndHorizontal();
            });
        }

        void Row(string a, string b)
        {
            GUILayout.BeginHorizontal();
            GUILayout.Label(a, S.Label);
            GUILayout.FlexibleSpace();
            GUILayout.Label(b, S.Big);
            GUILayout.EndHorizontal();
        }
    }
}
