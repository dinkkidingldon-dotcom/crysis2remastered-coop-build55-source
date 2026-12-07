using UnityEngine;
using UnityEngine.Rendering;

namespace Virit.Game
{
    // Colours, shaders, shared materials and the small procedural textures everything uses.
    public static class Pal
    {
        public static Color Hex(string h, float a = 1)
        {
            if (string.IsNullOrEmpty(h)) return Color.white;
            if (h[0] == '#') h = h.Substring(1);
            if (h.Length == 3) h = new string(new[] { h[0], h[0], h[1], h[1], h[2], h[2] });
            int v = System.Convert.ToInt32(h.Substring(0, 6), 16);
            return new Color(((v >> 16) & 255) / 255f, ((v >> 8) & 255) / 255f, (v & 255) / 255f, a);
        }

        static bool? linear;
        public static bool Linear
        {
            get => linear ?? (linear = ProjectIsLinear()).Value;
            set => linear = value;
        }

        // apart, so that code using Pal also runs outside the engine once Linear is set
        [System.Runtime.CompilerServices.MethodImpl(System.Runtime.CompilerServices.MethodImplOptions.NoInlining)]
        static bool ProjectIsLinear() => QualitySettings.activeColorSpace == ColorSpace.Linear;

        // Quaternion.Euler (z, then x, then y; radians) in plain maths, so mesh building also runs
        // outside the engine (the geometry tests)
        public static Quaternion Euler(float x, float y, float z)
        {
            Quaternion Axis(float a, float ax, float ay, float az) { float s = Mathf.Sin(a / 2); return new Quaternion(ax * s, ay * s, az * s, Mathf.Cos(a / 2)); }
            return Axis(y, 0, 1, 0) * Axis(x, 1, 0, 0) * Axis(z, 0, 0, 1);
        }

        // vertex colours are not converted by the engine: do it for a linear-space project
        public static Color32 V(Color c, float glow = 0)
        {
            var l = Linear ? c.linear : c;
            return new Color32((byte)(Mathf.Clamp01(l.r) * 255), (byte)(Mathf.Clamp01(l.g) * 255), (byte)(Mathf.Clamp01(l.b) * 255), (byte)(Mathf.Clamp01(glow) * 255));
        }

        public static Color Team(int colorIdx) => Hex(Core.Config.SlotColors[Mathf.Clamp(colorIdx, 0, Core.Config.SlotColors.Length - 1)].Main);
        public static Color TeamLight(int colorIdx) => Hex(Core.Config.SlotColors[Mathf.Clamp(colorIdx, 0, Core.Config.SlotColors.Length - 1)].Light);
    }

    public static class Mats
    {
        static Shader Load(string name)
        {
            var s = Resources.Load<Shader>("Shaders/" + name);
            if (s == null) s = Shader.Find("Virit/" + name);
            if (s == null)
            {
                Debug.LogWarning("VIRIT: shader " + name + " is missing, falling back");
                s = Shader.Find("Sprites/Default") ?? Shader.Find("Unlit/Color");
            }
            return s;
        }

        static Shader world, veins, water, unlit, additive;
        public static Shader WorldShader => world ? world : (world = Load("World"));
        public static Shader VeinsShader => veins ? veins : (veins = Load("Veins"));
        public static Shader WaterShader => water ? water : (water = Load("Water"));
        public static Shader UnlitShader => unlit ? unlit : (unlit = Load("Unlit"));
        public static Shader AdditiveShader => additive ? additive : (additive = Load("Additive"));

        public static Material World(Texture main = null)
        {
            var m = new Material(WorldShader);
            if (main) m.SetTexture("_MainTex", main);
            m.SetTexture("_DetailTex", Detail);
            return m;
        }

        public static Material Unlit(Texture tex = null, bool overlay = false)
        {
            var m = new Material(UnlitShader);
            if (tex) m.SetTexture("_MainTex", tex);
            m.SetFloat("_ZTest", overlay ? (float)CompareFunction.Always : (float)CompareFunction.LessEqual);
            m.renderQueue = overlay ? 3500 : 3000;
            return m;
        }

        public static Material Additive(Texture tex = null)
        {
            var m = new Material(AdditiveShader);
            if (tex) m.SetTexture("_MainTex", tex);
            return m;
        }

        // shared globals: the fog-of-war texture and the map size, read by every world shader
        public static void SetFog(Texture fog, Texture field, int w, int h)
        {
            Shader.SetGlobalTexture("_FogTex", fog);
            if (field) Shader.SetGlobalTexture("_FieldTex", field);
            Shader.SetGlobalVector("_MapSize", new Vector4(w, h, 0, 0));
        }

        static Texture2D detail, dot, ring, white;

        // tileable grey noise around 0.5 that breaks up flat colours
        public static Texture2D Detail
        {
            get
            {
                if (detail) return detail;
                const int N = 128;
                var rnd = new Core.Mulberry32(4242u);
                var v = new float[N * N];
                for (int i = 0; i < v.Length; i++) v[i] = (float)rnd.Next();
                var b = new float[N * N];
                for (int pass = 0; pass < 2; pass++)
                {
                    for (int y = 0; y < N; y++)
                        for (int x = 0; x < N; x++)
                        {
                            float s = 0;
                            for (int dy = -1; dy <= 1; dy++)
                                for (int dx = -1; dx <= 1; dx++) s += v[((y + dy + N) % N) * N + (x + dx + N) % N];
                            b[y * N + x] = s / 9;
                        }
                    var t = v; v = b; b = t;
                }
                var px = new Color32[N * N];
                for (int i = 0; i < px.Length; i++)
                {
                    byte g = (byte)Mathf.Clamp(128 + (v[i] - 0.5f) * 420, 60, 200);
                    px[i] = new Color32(g, g, g, 255);
                }
                detail = new Texture2D(N, N, TextureFormat.RGBA32, true, true) { name = "virit-detail", wrapMode = TextureWrapMode.Repeat, filterMode = FilterMode.Trilinear, anisoLevel = 4 };
                detail.SetPixels32(px);
                detail.Apply(true, true);
                return detail;
            }
        }

        // soft round blob for particles and glows
        public static Texture2D Dot
        {
            get
            {
                if (dot) return dot;
                const int N = 64;
                var px = new Color32[N * N];
                for (int y = 0; y < N; y++)
                    for (int x = 0; x < N; x++)
                    {
                        float dx = (x + 0.5f) / N * 2 - 1, dy = (y + 0.5f) / N * 2 - 1;
                        float d = Mathf.Sqrt(dx * dx + dy * dy);
                        float a = Mathf.Clamp01(1 - d);
                        a = a * a * (3 - 2 * a);
                        px[y * N + x] = new Color32(255, 255, 255, (byte)(a * 255));
                    }
                dot = new Texture2D(N, N, TextureFormat.RGBA32, true) { name = "virit-dot", wrapMode = TextureWrapMode.Clamp };
                dot.SetPixels32(px);
                dot.Apply(true, true);
                return dot;
            }
        }

        // selection ring
        public static Texture2D Ring
        {
            get
            {
                if (ring) return ring;
                const int N = 128;
                var px = new Color32[N * N];
                for (int y = 0; y < N; y++)
                    for (int x = 0; x < N; x++)
                    {
                        float dx = (x + 0.5f) / N * 2 - 1, dy = (y + 0.5f) / N * 2 - 1;
                        float d = Mathf.Sqrt(dx * dx + dy * dy);
                        float a = Mathf.Clamp01(1 - Mathf.Abs(d - 0.86f) / 0.085f);
                        px[y * N + x] = new Color32(255, 255, 255, (byte)(a * 255));
                    }
                ring = new Texture2D(N, N, TextureFormat.RGBA32, true) { name = "virit-ring", wrapMode = TextureWrapMode.Clamp };
                ring.SetPixels32(px);
                ring.Apply(true, true);
                return ring;
            }
        }

        public static Texture2D White
        {
            get
            {
                if (white) return white;
                white = new Texture2D(2, 2, TextureFormat.RGBA32, false) { name = "virit-white" };
                white.SetPixels32(new[] { new Color32(255, 255, 255, 255), new Color32(255, 255, 255, 255), new Color32(255, 255, 255, 255), new Color32(255, 255, 255, 255) });
                white.Apply(false, true);
                return white;
            }
        }
    }
}
