using System.Collections.Generic;
using UnityEngine;

namespace Virit.Game
{
    // Synthesised sound effects (port of audio.js): every sound is rendered once from filtered
    // noise and oscillators into an AudioClip and played through a small pool of sources.
    // No audio files ship with the game.
    public sealed class Sfx : MonoBehaviour
    {
        const int RATE = 44100;
        const float MASTER = 0.55f;
        public bool Enabled = true;
        readonly Dictionary<string, AudioClip[]> clips = new Dictionary<string, AudioClip[]>();
        readonly Dictionary<string, float> last = new Dictionary<string, float>();
        AudioSource[] pool;
        int next;
        System.Random rnd = new System.Random(7);

        void Awake()
        {
            pool = new AudioSource[16];
            for (int i = 0; i < pool.Length; i++)
            {
                var s = gameObject.AddComponent<AudioSource>();
                s.playOnAwake = false;
                s.spatialBlend = 0;
                pool[i] = s;
            }
        }

        public void Unlock() { }

        static readonly Dictionary<string, float> GAP = new Dictionary<string, float>
        {
            { "rifle", 0.05f }, { "pistol", 0.08f }, { "mg", 0.04f }, { "flame", 0.12f }, { "rocket", 0.1f }, { "cannon", 0.08f },
            { "artillery", 0.1f }, { "bite", 0.07f }, { "smash", 0.1f }, { "spit", 0.08f }, { "explosion", 0.06f }, { "big", 0.15f },
            { "burst", 0.1f }, { "rise", 0.3f }, { "ack", 0.15f }, { "error", 0.3f }, { "alert", 2f },
        };

        public void Play(string name, float vol = 1, float pan = 0)
        {
            if (!Enabled || vol < 0.03f || string.IsNullOrEmpty(name)) return;
            float now = Time.unscaledTime;
            if (GAP.TryGetValue(name, out float gap))
            {
                if (last.TryGetValue(name, out float l) && now - l < gap) return;
                last[name] = now;
            }
            if (!clips.TryGetValue(name, out var set)) clips[name] = set = Render(name);
            if (set == null || set.Length == 0) return;
            var s = pool[next];
            next = (next + 1) % pool.Length;
            s.clip = set[rnd.Next(set.Length)];
            s.volume = Mathf.Clamp01(vol * MASTER);
            s.panStereo = Mathf.Clamp(pan, -1, 1);
            s.pitch = 1;
            s.Play();
        }

        // ---------- synthesis ----------
        sealed class Buf
        {
            public float[] D;
            public Buf(float secs) { D = new float[Mathf.CeilToInt(secs * RATE) + 1]; }
        }

        // white noise through a biquad (band- or low-pass) whose cutoff can sweep, decaying out
        static void Noise(Buf b, System.Random r, float t, float dur, float freq, float q = 1, bool lowpass = false, float vol = 0.4f, float sweep = 0)
        {
            int s0 = (int)(t * RATE), n = (int)(dur * RATE);
            double x1 = 0, x2 = 0, y1 = 0, y2 = 0;
            double b0 = 0, b1 = 0, b2 = 0, a1 = 0, a2 = 0;
            for (int i = 0; i < n && s0 + i < b.D.Length; i++)
            {
                if (i % 32 == 0)
                {
                    double k = i / (double)n;
                    double f = sweep > 0 ? freq * System.Math.Pow(System.Math.Max(40 / freq, sweep), k) : freq;
                    double w0 = 2 * System.Math.PI * System.Math.Min(f, RATE * 0.45) / RATE, cs = System.Math.Cos(w0), sn = System.Math.Sin(w0);
                    double alpha = sn / (2 * System.Math.Max(0.1, q));
                    double a0;
                    if (lowpass) { b0 = (1 - cs) / 2; b1 = 1 - cs; b2 = (1 - cs) / 2; }
                    else { b0 = alpha; b1 = 0; b2 = -alpha; }
                    a0 = 1 + alpha; a1 = -2 * cs; a2 = 1 - alpha;
                    b0 /= a0; b1 /= a0; b2 /= a0; a1 /= a0; a2 /= a0;
                }
                double x = r.NextDouble() * 2 - 1;
                double y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
                x2 = x1; x1 = x; y2 = y1; y1 = y;
                double env = vol * System.Math.Pow(0.001 / vol, i / (double)n);
                b.D[s0 + i] += (float)(y * env * (lowpass ? 1 : 2.2));
            }
        }

        static void Tone(Buf b, float t, float dur, float freq, float to = 0, string type = "sine", float vol = 0.2f)
        {
            int s0 = (int)(t * RATE), n = (int)(dur * RATE);
            double ph = 0;
            int att = (int)(0.01 * RATE);
            for (int i = 0; i < n && s0 + i < b.D.Length; i++)
            {
                double k = i / (double)n;
                double f = to > 0 ? freq * System.Math.Pow(to / freq, k) : freq;
                ph += f / RATE;
                ph -= System.Math.Floor(ph);
                double v;
                switch (type)
                {
                    case "square": v = ph < 0.5 ? 1 : -1; break;
                    case "triangle": v = 1 - 4 * System.Math.Abs(ph - 0.5); break;
                    case "sawtooth": v = 2 * ph - 1; break;
                    default: v = System.Math.Sin(ph * 2 * System.Math.PI); break;
                }
                double env = i < att ? 0.0001 * System.Math.Pow(vol / 0.0001, i / (double)att) : vol * System.Math.Pow(0.0001 / vol, (i - att) / (double)System.Math.Max(1, n - att));
                b.D[s0 + i] += (float)(v * env);
            }
        }

        AudioClip[] Render(string name)
        {
            int variants = 1;
            switch (name) { case "rifle": case "pistol": case "mg": case "bite": case "explosion": case "spit": case "smash": variants = 3; break; }
            var list = new List<AudioClip>();
            for (int v = 0; v < variants; v++)
            {
                var r = new System.Random(name.GetHashCode() + v * 977);
                Buf b = null;
                switch (name)
                {
                    case "rifle": b = new Buf(0.12f); Noise(b, r, 0, 0.08f, 2200, 0.8f, false, 0.18f); break;
                    case "pistol": b = new Buf(0.1f); Noise(b, r, 0, 0.06f, 2800, 1, false, 0.12f); break;
                    case "mg": b = new Buf(0.08f); Noise(b, r, 0, 0.05f, 1800, 1.2f, false, 0.16f); break;
                    case "flame": b = new Buf(0.3f); Noise(b, r, 0, 0.25f, 600, 0.5f, true, 0.2f); break;
                    case "rocket": b = new Buf(0.5f); Noise(b, r, 0, 0.45f, 1500, 0.7f, false, 0.2f, 0.3f); break;
                    case "cannon": b = new Buf(0.35f); Noise(b, r, 0, 0.3f, 700, 1, true, 0.35f); Tone(b, 0, 0.25f, 120, 50, "sine", 0.3f); break;
                    case "artillery": b = new Buf(0.55f); Noise(b, r, 0, 0.5f, 500, 1, true, 0.4f); Tone(b, 0, 0.4f, 90, 35, "sine", 0.35f); break;
                    case "bite": b = new Buf(0.1f); Noise(b, r, 0, 0.07f, 900, 3, false, 0.12f); break;
                    case "smash": b = new Buf(0.22f); Tone(b, 0, 0.18f, 140, 60, "triangle", 0.3f); Noise(b, r, 0, 0.12f, 400, 1, true, 0.25f); break;
                    case "spit": b = new Buf(0.16f); Tone(b, 0, 0.12f, 500, 180, "sine", 0.12f); Noise(b, r, 0, 0.1f, 1200, 4, false, 0.08f); break;
                    case "explosion": b = new Buf(0.75f); Noise(b, r, 0, 0.7f, 500, 1, true, 0.5f, 0.3f); Tone(b, 0, 0.5f, 70, 30, "sine", 0.4f); break;
                    case "big": b = new Buf(1.35f); Noise(b, r, 0, 1.3f, 400, 1, true, 0.7f, 0.2f); Tone(b, 0, 1f, 55, 25, "sine", 0.5f); break;
                    case "burst": b = new Buf(0.65f); Noise(b, r, 0, 0.6f, 800, 1, true, 0.45f, 0.4f); Tone(b, 0, 0.4f, 200, 60, "sawtooth", 0.12f); break;
                    case "rise": b = new Buf(0.65f); Tone(b, 0, 0.6f, 110, 70, "sawtooth", 0.08f); Tone(b, 0, 0.6f, 160, 95, "sine", 0.12f); break;
                    case "click": b = new Buf(0.07f); Tone(b, 0, 0.05f, 900, 0, "sine", 0.12f); break;
                    case "ack": b = new Buf(0.16f); Tone(b, 0, 0.06f, 660, 0, "sine", 0.12f); Tone(b, 0.07f, 0.07f, 880, 0, "sine", 0.12f); break;
                    case "ready": b = new Buf(0.36f); Tone(b, 0, 0.09f, 523, 0, "sine", 0.14f); Tone(b, 0.09f, 0.09f, 659, 0, "sine", 0.14f); Tone(b, 0.18f, 0.16f, 784, 0, "sine", 0.14f); break;
                    case "built": b = new Buf(0.55f); Tone(b, 0, 0.3f, 392, 0, "triangle", 0.12f); Tone(b, 0.12f, 0.4f, 587, 0, "triangle", 0.12f); break;
                    case "error": b = new Buf(0.2f); Tone(b, 0, 0.16f, 160, 0, "square", 0.08f); break;
                    case "alert":
                        b = new Buf(0.66f);
                        for (int i = 0; i < 2; i++) { Tone(b, i * 0.32f, 0.15f, 880, 0, "square", 0.07f); Tone(b, i * 0.32f + 0.16f, 0.15f, 660, 0, "square", 0.07f); }
                        break;
                    case "victory": b = new Buf(0.9f); { float[] f = { 523, 659, 784, 1046 }; for (int i = 0; i < 4; i++) Tone(b, i * 0.15f, 0.4f, f[i], 0, "triangle", 0.15f); } break;
                    case "defeat": b = new Buf(1.2f); { float[] f = { 392, 330, 262, 196 }; for (int i = 0; i < 4; i++) Tone(b, i * 0.22f, 0.5f, f[i], 0, "sawtooth", 0.08f); } break;
                    default: return null;
                }
                // soft clip instead of the web version's compressor
                for (int i = 0; i < b.D.Length; i++) { float x = b.D[i] * 1.6f; b.D[i] = x / (1 + Mathf.Abs(x)); }
                var clip = AudioClip.Create("sfx-" + name + v, b.D.Length, 1, RATE, false);
                clip.SetData(b.D, 0);
                list.Add(clip);
            }
            return list.ToArray();
        }
    }
}
