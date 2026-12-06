using System.Collections.Generic;
using UnityEngine;

namespace Virit.Game
{
    // IMGUI look: dark panels, flat buttons, an accent colour per faction. Sizes are in GUI units
    // (the HUD scales the GUI matrix so 720 units fill the short side of the screen).
    public sealed class UiStyle
    {
        public Color Accent = Pal.Hex("#e3a33b");
        public GUIStyle Button, Primary, Tool, ToolOn, Tab, TabOn, Cameo, CameoOn, CameoOff, CameoLocked, CameoName,
            Label, Small, SmallBad, SmallDim, SmallDimCentre, TinyCentre, Title, Big, Huge, Badge, Toast, Para, Chip, ChipOn;
        readonly Dictionary<Color, Texture2D> fills = new Dictionary<Color, Texture2D>();
        bool ready;
        Color builtFor;

        public static readonly Color Humans = Pal.Hex("#e3a33b"), Infected = Pal.Hex("#a060ec");

        public Texture2D Tex(Color c)
        {
            if (fills.TryGetValue(c, out var t) && t != null) return t;
            t = new Texture2D(1, 1, TextureFormat.RGBA32, false) { hideFlags = HideFlags.HideAndDontSave };
            t.SetPixel(0, 0, c);
            t.Apply(false, true);
            fills[c] = t;
            return t;
        }

        public void Fill(Rect r, Color c)
        {
            var old = GUI.color;
            GUI.color = c;
            GUI.DrawTexture(r, Texture2D.whiteTexture);
            GUI.color = old;
        }

        public void Frame(Rect r, Color c, float t)
        {
            Fill(new Rect(r.x, r.y, r.width, t), c);
            Fill(new Rect(r.x, r.yMax - t, r.width, t), c);
            Fill(new Rect(r.x, r.y, t, r.height), c);
            Fill(new Rect(r.xMax - t, r.y, t, r.height), c);
        }

        GUIStyle Btn(Color bg, Color hover, Color active, Color text, int size, FontStyle fs = FontStyle.Bold, TextAnchor a = TextAnchor.MiddleCenter)
        {
            var s = new GUIStyle(GUI.skin.button)
            {
                fontSize = size, fontStyle = fs, alignment = a, wordWrap = true, richText = false,
                border = new RectOffset(0, 0, 0, 0), margin = new RectOffset(0, 0, 0, 0), padding = new RectOffset(6, 6, 4, 4),
            };
            s.normal.background = Tex(bg); s.normal.textColor = text;
            s.hover.background = Tex(hover); s.hover.textColor = text;
            s.active.background = Tex(active); s.active.textColor = text;
            s.focused.background = Tex(bg); s.focused.textColor = text;
            s.onNormal.background = Tex(active); s.onNormal.textColor = text;
            return s;
        }

        GUIStyle Lbl(int size, Color c, FontStyle fs = FontStyle.Normal, TextAnchor a = TextAnchor.MiddleLeft, bool wrap = false)
        {
            var s = new GUIStyle(GUI.skin.label) { fontSize = size, fontStyle = fs, alignment = a, wordWrap = wrap, clipping = TextClipping.Clip, padding = new RectOffset(0, 0, 0, 0), margin = new RectOffset(0, 0, 0, 0) };
            s.normal.textColor = c;
            return s;
        }

        public void Prepare()
        {
            if (ready && builtFor == Accent) return;
            ready = true; builtFor = Accent;
            var text = new Color(0.93f, 0.92f, 0.9f);
            var dim = new Color(0.6f, 0.6f, 0.62f);
            var a = Accent;
            Button = Btn(new Color(0.16f, 0.16f, 0.19f), new Color(0.22f, 0.22f, 0.26f), new Color(0.3f, 0.3f, 0.35f), text, 15);
            Primary = Btn(a * 0.85f, a, a * 0.7f, new Color(0.08f, 0.07f, 0.06f), 17);
            Tool = Btn(new Color(0.08f, 0.08f, 0.1f, 0.85f), new Color(0.16f, 0.16f, 0.2f, 0.9f), new Color(0.25f, 0.25f, 0.3f), text, 12);
            ToolOn = Btn(a * 0.75f, a * 0.85f, a, new Color(0.08f, 0.07f, 0.06f), 12);
            Tab = Btn(new Color(0.11f, 0.11f, 0.13f), new Color(0.17f, 0.17f, 0.2f), new Color(0.22f, 0.22f, 0.26f), dim, 15);
            TabOn = Btn(new Color(0.2f, 0.2f, 0.24f), new Color(0.22f, 0.22f, 0.26f), new Color(0.25f, 0.25f, 0.3f), a, 15);
            Cameo = Btn(new Color(0.14f, 0.14f, 0.17f), new Color(0.2f, 0.2f, 0.24f), new Color(0.28f, 0.28f, 0.33f), text, 13);
            CameoOn = Btn(a * 0.45f, a * 0.55f, a * 0.6f, text, 13);
            CameoOff = Btn(new Color(0.12f, 0.1f, 0.1f), new Color(0.16f, 0.13f, 0.13f), new Color(0.2f, 0.16f, 0.16f), dim, 13);
            CameoLocked = Btn(new Color(0.09f, 0.09f, 0.1f), new Color(0.11f, 0.11f, 0.12f), new Color(0.13f, 0.13f, 0.14f), dim, 13);
            CameoName = Lbl(14, text, FontStyle.Bold);
            Label = Lbl(16, text);
            Small = Lbl(13, new Color(0.85f, 0.85f, 0.85f));
            SmallBad = Lbl(13, new Color(1f, 0.45f, 0.35f), FontStyle.Bold);
            SmallDim = Lbl(12, dim);
            SmallDimCentre = Lbl(13, dim, FontStyle.Normal, TextAnchor.MiddleCenter, true);
            TinyCentre = Lbl(11, text, FontStyle.Normal, TextAnchor.MiddleCenter);
            Title = Lbl(18, text, FontStyle.Bold);
            Big = Lbl(17, text, FontStyle.Bold);
            Huge = Lbl(54, a, FontStyle.Bold, TextAnchor.MiddleCenter);
            Badge = Lbl(12, new Color(0.08f, 0.07f, 0.06f), FontStyle.Bold, TextAnchor.MiddleCenter);
            Toast = Lbl(16, Color.white, FontStyle.Bold, TextAnchor.MiddleCenter);
            Para = Lbl(15, new Color(0.86f, 0.86f, 0.86f), FontStyle.Normal, TextAnchor.UpperLeft, true);
            Chip = Btn(new Color(0.14f, 0.14f, 0.17f), new Color(0.2f, 0.2f, 0.24f), new Color(0.26f, 0.26f, 0.3f), text, 15, FontStyle.Normal);
            ChipOn = Btn(a * 0.8f, a * 0.9f, a, new Color(0.08f, 0.07f, 0.06f), 15, FontStyle.Bold);
        }
    }
}
