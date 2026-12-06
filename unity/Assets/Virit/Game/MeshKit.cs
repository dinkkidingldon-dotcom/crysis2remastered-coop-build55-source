using System.Collections.Generic;
using UnityEngine;
using UnityEngine.Rendering;

namespace Virit.Game
{
    // Builds meshes from quads, boxes and prisms with vertex colours (and optional extra uv data).
    public sealed class MeshKit
    {
        public readonly List<Vector3> Pos = new List<Vector3>();
        public readonly List<Vector3> Nrm = new List<Vector3>();
        public readonly List<Color32> Col = new List<Color32>();
        public readonly List<Vector4> Uv0 = new List<Vector4>();
        public readonly List<Vector4> Uv1 = new List<Vector4>();
        public readonly List<int> Idx = new List<int>();
        public Vector4 CurUv0, CurUv1;

        public int Count => Pos.Count;

        public int Vert(Vector3 p, Vector3 n, Color32 c)
        {
            Pos.Add(p); Nrm.Add(n); Col.Add(c); Uv0.Add(CurUv0); Uv1.Add(CurUv1);
            return Pos.Count - 1;
        }

        public void Tri(int a, int b, int c) { Idx.Add(a); Idx.Add(b); Idx.Add(c); }

        // quad a-b-c-d; the winding is fixed up so the face points along n
        public void Quad(Vector3 a, Vector3 b, Vector3 c, Vector3 d, Vector3 n, Color32 col)
        {
            int i = Vert(a, n, col), j = Vert(b, n, col), k = Vert(c, n, col), l = Vert(d, n, col);
            // Unity faces are clockwise seen from the front
            var face = Vector3.Cross(b - a, c - a);
            if (Vector3.Dot(face, n) > 0) { Tri(i, j, k); Tri(i, k, l); }
            else { Tri(i, k, j); Tri(i, l, k); }
        }

        // axis-aligned box (optionally turned about its vertical axis), bottom at y0
        public void Box(Vector3 centreBottom, Vector3 size, float yaw, Color32 top, Color32 side)
        {
            float c = Mathf.Cos(yaw), s = Mathf.Sin(yaw);
            Vector3 P(float x, float y, float z) => new Vector3(centreBottom.x + x * c - z * s, centreBottom.y + y, centreBottom.z + x * s + z * c);
            Vector3 N(float x, float z) => new Vector3(x * c - z * s, 0, x * s + z * c);
            float hx = size.x / 2, hz = size.z / 2, h = size.y;
            Quad(P(-hx, h, -hz), P(-hx, h, hz), P(hx, h, hz), P(hx, h, -hz), Vector3.up, top);
            Quad(P(-hx, 0, -hz), P(-hx, 0, hz), P(-hx, h, hz), P(-hx, h, -hz), N(-1, 0), side);
            Quad(P(hx, 0, hz), P(hx, 0, -hz), P(hx, h, -hz), P(hx, h, hz), N(1, 0), side);
            Quad(P(hx, 0, -hz), P(-hx, 0, -hz), P(-hx, h, -hz), P(hx, h, -hz), N(0, -1), side);
            Quad(P(-hx, 0, hz), P(hx, 0, hz), P(hx, h, hz), P(-hx, h, hz), N(0, 1), side);
        }

        // prism (cylinder, cone when r1 = 0) standing on y0, flat-shaded sides
        public void Prism(Vector3 bottom, float r0, float r1, float h, int sides, Color32 col, bool cap = true)
        {
            for (int k = 0; k < sides; k++)
            {
                float a0 = k * Mathf.PI * 2 / sides, a1 = (k + 1) * Mathf.PI * 2 / sides;
                var d0 = new Vector3(Mathf.Cos(a0), 0, Mathf.Sin(a0));
                var d1 = new Vector3(Mathf.Cos(a1), 0, Mathf.Sin(a1));
                var b0 = bottom + d0 * r0; var b1 = bottom + d1 * r0;
                var t0 = bottom + d0 * r1 + Vector3.up * h; var t1 = bottom + d1 * r1 + Vector3.up * h;
                var mid = (d0 + d1).normalized;
                var n = new Vector3(mid.x * h, r0 - r1, mid.z * h).normalized;
                if (r1 > 0.0001f) Quad(b0, b1, t1, t0, n, col);
                else
                {
                    int i = Vert(b0, n, col), j = Vert(b1, n, col), l = Vert(t0, n, col);
                    if (Vector3.Dot(Vector3.Cross(b1 - b0, t0 - b0), n) > 0) Tri(i, j, l); else Tri(i, l, j);
                }
                if (cap && r1 > 0.0001f)
                {
                    var c = bottom + Vector3.up * h;
                    int i = Vert(c, Vector3.up, col), j = Vert(t0, Vector3.up, col), l = Vert(t1, Vector3.up, col);
                    if (Vector3.Dot(Vector3.Cross(t0 - c, t1 - c), Vector3.up) > 0) Tri(i, j, l); else Tri(i, l, j);
                }
            }
        }

        public Mesh Build(string name, bool extraUv = false, bool recalcNormals = false)
        {
            var m = new Mesh { name = name };
            m.indexFormat = Pos.Count > 65000 ? IndexFormat.UInt32 : IndexFormat.UInt16;
            m.SetVertices(Pos);
            m.SetNormals(Nrm);
            m.SetColors(Col);
            if (extraUv) { m.SetUVs(0, Uv0); m.SetUVs(1, Uv1); }
            m.SetTriangles(Idx, 0);
            if (recalcNormals) m.RecalculateNormals();
            m.RecalculateBounds();
            return m;
        }

        public static GameObject Spawn(string name, Mesh mesh, Material mat, Transform parent, bool shadows = true)
        {
            var go = new GameObject(name);
            go.transform.SetParent(parent, false);
            go.AddComponent<MeshFilter>().sharedMesh = mesh;
            var r = go.AddComponent<MeshRenderer>();
            r.sharedMaterial = mat;
            r.shadowCastingMode = shadows ? ShadowCastingMode.On : ShadowCastingMode.Off;
            r.receiveShadows = true;
            return go;
        }
    }
}
