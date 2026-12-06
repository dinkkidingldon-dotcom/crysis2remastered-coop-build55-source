using System.Collections.Generic;
using UnityEngine;
using Virit.Core;
using Rect = UnityEngine.Rect;

namespace Virit.Game
{
    // Touch, mouse and keyboard (port of input.js): camera moves, taps, box selection, dragging
    // the placement ghost, and commands. The game object decides what a tap means.
    // Screen points are Unity's (origin bottom-left).
    public sealed class InputController
    {
        const float TAP_MOVE = 10;     // px a finger may drift and still count as a tap (scaled by dpi)
        const float LONG_PRESS = 0.38f;
        const float DOUBLE_TAP = 0.32f;

        sealed class Ptr { public Vector2 Pos, Start; public float T; public bool Touch, Shift; public int Button; }

        readonly GameRoot g;
        readonly Dictionary<int, Ptr> ptrs = new Dictionary<int, Ptr>();
        string gesture;   // pending | pan | box | pinch | ghost | mousebox | mpan | mclick
        Vector2 vel;
        float pinchD; Vector2 pinchMid;
        float time;
        float lastTapT = -9; Vector2 lastTapP;
        int ghostTx, ghostTy;
        float lastPanT;
        public Rect? Box;          // selection box in screen space
        public Vector2 Hover;

        public InputController(GameRoot game) { g = game; }

        float TapMove => TAP_MOVE * Mathf.Max(1, Screen.dpi / 160f);

        public void Reset() { ptrs.Clear(); gesture = null; Box = null; vel = Vector2.zero; }
        public void StopInertia() => vel = Vector2.zero;

        public void Update(float dt)
        {
            time += dt;
            if (!g.InputActive) { Reset(); return; }
            if (Input.touchCount > 0)
            {
                for (int i = 0; i < Input.touchCount; i++)
                {
                    var t = Input.GetTouch(i);
                    switch (t.phase)
                    {
                        case TouchPhase.Began: Down(t.fingerId, t.position, true, 0, false); break;
                        case TouchPhase.Moved:
                        case TouchPhase.Stationary: Move(t.fingerId, t.position); break;
                        case TouchPhase.Ended: Up(t.fingerId, t.position, false); break;
                        case TouchPhase.Canceled: Up(t.fingerId, t.position, true); break;
                    }
                }
            }
            else
            {
                Vector2 mp = Input.mousePosition;
                bool shift = Input.GetKey(KeyCode.LeftShift) || Input.GetKey(KeyCode.RightShift);
                for (int b = 0; b < 3; b++)
                {
                    if (Input.GetMouseButtonDown(b)) Down(-1 - b, mp, false, b, shift);
                    if (Input.GetMouseButtonUp(b)) Up(-1 - b, mp, false);
                }
                if (ptrs.Count > 0) foreach (var id in new List<int>(ptrs.Keys)) if (id < 0) Move(id, mp);
                if (ptrs.Count == 0) Hover = mp;
                if (ptrs.Count == 0 && g.Mode == "place" && !g.OverUi(mp)) g.MoveGhostTo(g.Cam.ScreenToWorld(mp));
                float wheel = Input.mouseScrollDelta.y;
                if (Mathf.Abs(wheel) > 0.01f && !g.OverUi(mp)) g.Cam.ZoomAt(mp, Mathf.Exp(wheel * 0.16f));
            }
            Keys(dt);
            // long press starts a selection box
            if (gesture == "pending" && ptrs.Count == 1)
            {
                foreach (var pt in ptrs.Values)
                    if (pt.Touch && time - pt.T > LONG_PRESS)
                    {
                        gesture = "box";
                        Box = Rect.MinMaxRect(pt.Start.x, pt.Start.y, pt.Pos.x + 1, pt.Pos.y + 1);
#if (UNITY_ANDROID || UNITY_IOS) && !UNITY_EDITOR
                        Handheld.Vibrate();
#endif
                    }
            }
            // inertia after a flick
            if (ptrs.Count == 0 && vel != Vector2.zero)
            {
                g.Cam.Pan(-vel * dt);
                vel *= Mathf.Exp(-dt * 5.5f);
                if (vel.magnitude < 12) vel = Vector2.zero;
            }
        }

        void Down(int id, Vector2 p, bool touch, int button, bool shift)
        {
            if (g.OverUi(p)) return;
            g.Sfx.Unlock();
            ptrs[id] = new Ptr { Pos = p, Start = p, T = time, Touch = touch, Button = button, Shift = shift };
            vel = Vector2.zero;
            if (ptrs.Count == 2)
            {
                var it = ptrs.Values.GetEnumerator(); it.MoveNext(); var a = it.Current; it.MoveNext(); var b = it.Current;
                gesture = "pinch";
                pinchD = Vector2.Distance(a.Pos, b.Pos);
                pinchMid = (a.Pos + b.Pos) / 2;
                Box = null;
                return;
            }
            if (ptrs.Count > 2) return;
            if (!touch)
            {
                if (button == 1) { gesture = null; g.OnCommandAt(p); return; }
                if (button == 2) { gesture = "mpan"; return; }
                if (g.Mode == "place") { g.MoveGhostTo(g.Cam.ScreenToWorld(p)); gesture = "mclick"; return; }
                gesture = "mousebox";
                return;
            }
            if (g.Mode == "place" && g.NearGhost(p)) { gesture = "ghost"; ghostTx = g.Ghost.Tx; ghostTy = g.Ghost.Ty; return; }
            gesture = g.BoxMode ? "box" : "pending";
        }

        void Move(int id, Vector2 p)
        {
            if (!ptrs.TryGetValue(id, out var pt)) return;
            var d = p - pt.Pos;
            if (d == Vector2.zero && gesture != "pending") return;
            pt.Pos = p;
            if (gesture == "pinch" && ptrs.Count >= 2)
            {
                var it = ptrs.Values.GetEnumerator(); it.MoveNext(); var a = it.Current; it.MoveNext(); var b = it.Current;
                float dd = Vector2.Distance(a.Pos, b.Pos);
                var mid = (a.Pos + b.Pos) / 2;
                if (pinchD > 0) g.Cam.ZoomAt(mid, dd / pinchD);
                g.Cam.Pan(mid - pinchMid);
                pinchD = dd; pinchMid = mid;
                return;
            }
            float moved = Vector2.Distance(p, pt.Start);
            switch (gesture)
            {
                case "pending":
                    if (moved > TapMove) { gesture = "pan"; PanBy(p - pt.Start, false); }
                    break;
                case "pan":
                case "mpan":
                    PanBy(d, true);
                    break;
                case "box":
                    Box = Rect.MinMaxRect(Mathf.Min(pt.Start.x, p.x), Mathf.Min(pt.Start.y, p.y), Mathf.Max(pt.Start.x, p.x), Mathf.Max(pt.Start.y, p.y));
                    break;
                case "mousebox":
                    if (moved > 5) Box = Rect.MinMaxRect(Mathf.Min(pt.Start.x, p.x), Mathf.Min(pt.Start.y, p.y), Mathf.Max(pt.Start.x, p.x), Mathf.Max(pt.Start.y, p.y));
                    break;
                case "mclick":
                    g.MoveGhostTo(g.Cam.ScreenToWorld(p));
                    break;
                case "ghost":
                    if (g.Ghost != null)
                    {
                        var w0 = g.Cam.ScreenToWorld(pt.Start); var w1 = g.Cam.ScreenToWorld(p);
                        g.Ghost.Tx = ghostTx + Mathf.RoundToInt((w1.x - w0.x) / Config.TILE);
                        g.Ghost.Ty = ghostTy + Mathf.RoundToInt((w1.y - w0.y) / Config.TILE);
                        g.RefreshGhost();
                    }
                    break;
            }
        }

        void PanBy(Vector2 d, bool track)
        {
            g.Cam.Pan(d);
            if (track)
            {
                float dt = Mathf.Max(0.001f, time - lastPanT);
                lastPanT = time;
                const float k = 0.35f;
                vel = vel * (1 - k) + (-d / Mathf.Max(dt, 1 / 120f)) * k;
            }
        }

        void Up(int id, Vector2 p, bool cancelled)
        {
            if (!ptrs.TryGetValue(id, out var pt)) return;
            ptrs.Remove(id);
            var gest = gesture;
            if (gest == "pinch")
            {
                if (ptrs.Count == 0) gesture = null;
                vel = Vector2.zero;
                return;
            }
            if (ptrs.Count > 0) return;
            gesture = null;
            if (cancelled) { Box = null; return; }
            switch (gest)
            {
                case "pending":
                    vel = Vector2.zero;
                    Tap(p, false, pt.Shift);
                    break;
                case "pan":
                    if (time - pt.T < 0.05f || time - lastPanT > 0.08f) vel = Vector2.zero;
                    break;
                case "box":
                case "mousebox":
                    if (Box.HasValue)
                    {
                        g.BoxSelect(Box.Value, pt.Shift);
                        Box = null;
                        if (gest == "box" && g.BoxMode) g.BoxMode = false;
                    }
                    else if (gest == "mousebox") Tap(p, true, pt.Shift);
                    break;
                case "mclick":
                    g.OnCommand("confirm", null);
                    break;
                case "ghost":
                    if (Vector2.Distance(p, pt.Start) < TapMove) Tap(p, false, false);
                    break;
            }
        }

        void Tap(Vector2 p, bool mouse, bool shift)
        {
            bool dbl = time - lastTapT < DOUBLE_TAP && Vector2.Distance(p, lastTapP) < 30;
            if (dbl) lastTapT = -9; else { lastTapT = time; lastTapP = p; }
            g.OnTap(p, dbl, mouse, shift);
        }

        void Keys(float dt)
        {
            if (Input.GetKeyDown(KeyCode.A)) g.OnCommand("amove", null);
            if (Input.GetKeyDown(KeyCode.S)) g.OnCommand("stop", null);
            if (Input.GetKeyDown(KeyCode.B)) g.Hud.SetTab("build", true);
            if (Input.GetKeyDown(KeyCode.T)) g.Hud.SetTab("army", true);
            if (Input.GetKeyDown(KeyCode.R)) g.OnCommand("rally", null);
            if (Input.GetKeyDown(KeyCode.Q)) g.SelectArmy();
            if (Input.GetKeyDown(KeyCode.Period) || Input.GetKeyDown(KeyCode.I)) g.NextIdle();
            if (Input.GetKeyDown(KeyCode.Space) || Input.GetKeyDown(KeyCode.H)) g.CenterOnSelection();
            if (Input.GetKeyDown(KeyCode.Return) || Input.GetKeyDown(KeyCode.KeypadEnter)) g.OnCommand("confirm", null);
            if (Input.GetKeyDown(KeyCode.Delete) || Input.GetKeyDown(KeyCode.Backspace)) g.OnCommand("cancelBuild", null);
            for (int i = 0; i < 9; i++) if (Input.GetKeyDown(KeyCode.Alpha1 + i)) g.Hud.PressCameo(i);
            var k = Vector2.zero;
            if (Input.GetKey(KeyCode.UpArrow)) k.y += 1;
            if (Input.GetKey(KeyCode.DownArrow)) k.y -= 1;
            if (Input.GetKey(KeyCode.RightArrow)) k.x += 1;
            if (Input.GetKey(KeyCode.LeftArrow)) k.x -= 1;
            if (k != Vector2.zero) g.Cam.Pan(-k * 760 * dt);
        }
    }
}
