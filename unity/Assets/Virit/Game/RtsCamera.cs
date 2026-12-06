using UnityEngine;
using Virit.Core;

namespace Virit.Game
{
    // The battlefield camera (port of the renderer's camera): looks down at 49 degrees from a
    // distance of 8..42 tiles at a target on the ground, pans by dragging the ground under the
    // finger, zooms about a screen point. Screen points are Unity's (origin bottom-left).
    public sealed class RtsCamera
    {
        public readonly Camera Cam;
        public Ground Ground;
        public float Dist = 16;
        public float Pitch = 49;
        public Vector3 Target;
        public float Shake;
        float camY;

        public RtsCamera(Camera cam)
        {
            Cam = cam;
            Cam.fieldOfView = 36;
            Cam.nearClipPlane = 0.5f;
            Cam.farClipPlane = 400;
        }

        public void Update()
        {
            if (Ground == null) return;
            var t = Target;
            // look at the ground under the view centre, averaged so terraces and craters don't jolt it
            float gy = 0;
            gy += Ground.HeightAt(t.x, t.z);
            gy += Ground.HeightAt(t.x - 3, t.z) + Ground.HeightAt(t.x + 3, t.z);
            gy += Ground.HeightAt(t.x, t.z - 3) + Ground.HeightAt(t.x, t.z + 3);
            gy /= 5;
            camY = Mathf.Lerp(camY == 0 ? gy : camY, gy, 0.25f);
            float sx = (Random.value - 0.5f) * Shake * 0.08f, sz = (Random.value - 0.5f) * Shake * 0.08f;
            float p = Pitch * Mathf.Deg2Rad;
            Cam.transform.position = new Vector3(t.x + sx, camY + Dist * Mathf.Sin(p), t.z - Dist * Mathf.Cos(p) + sz);
            Cam.transform.rotation = Quaternion.Euler(Pitch, 0, 0);
        }

        public Vector3 GroundAt(Vector2 screen)
        {
            if (Ground == null) return Target;
            return Ground.Raycast(Cam.ScreenPointToRay(new Vector3(screen.x, screen.y, 0)));
        }

        // simulation pixels under a screen point
        public Vector2 ScreenToWorld(Vector2 screen)
        {
            var p = GroundAt(screen);
            return new Vector2(p.x * Config.TILE, p.z * Config.TILE);
        }

        public Vector3 WorldToScreen(double x, double y, float lift = 0)
        {
            var p = Ground != null ? Ground.Pos(x, y, lift) : new Vector3((float)(x / Config.TILE), lift, (float)(y / Config.TILE));
            return Cam.WorldToScreenPoint(p);
        }

        public float RadiusPx(double x, double y, float rTiles)
        {
            var a = WorldToScreen(x, y); var b = WorldToScreen(x + rTiles * Config.TILE, y);
            return Vector2.Distance(a, b);
        }

        public Vector2 ViewCentre => new Vector2(Target.x * Config.TILE, Target.z * Config.TILE);

        Vector2 Centre => new Vector2(Cam.pixelRect.x + Cam.pixelRect.width / 2, Cam.pixelRect.y + Cam.pixelRect.height / 2);

        // world pixels per screen pixel around the view centre (pick tolerance, sound)
        public float PxScale()
        {
            var c = Centre;
            var a = GroundAt(c); var b = GroundAt(c + new Vector2(100, 0));
            return Vector3.Distance(a, b) * Config.TILE / 100;
        }

        public void Clamp()
        {
            if (Ground == null) return;
            var m = Ground.Map;
            Target.x = Mathf.Clamp(Target.x, 0, m.W);
            Target.z = Mathf.Clamp(Target.z, -1, m.H - 1);
            Dist = Mathf.Clamp(Dist, 8, 42);
            Update();
        }

        public void CenterOn(double x, double y)
        {
            Target = new Vector3((float)(x / Config.TILE), 0, (float)(y / Config.TILE));
            Clamp();
        }

        // drag the ground by a screen delta
        public void Pan(Vector2 d)
        {
            var c = Centre;
            var a = GroundAt(c); var b = GroundAt(c - d);
            Target.x += b.x - a.x;
            Target.z += b.z - a.z;
            Clamp();
        }

        public void ZoomAt(Vector2 screen, float factor)
        {
            var before = GroundAt(screen);
            Dist = Mathf.Clamp(Dist / factor, 8, 42);
            Update();
            var after = GroundAt(screen);
            Target.x += before.x - after.x;
            Target.z += before.z - after.z;
            Clamp();
        }

        public void SetZoom(float d) { Dist = d; Clamp(); }
    }
}
