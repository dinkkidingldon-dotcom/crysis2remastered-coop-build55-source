using System.Collections.Generic;
using UnityEngine;
using UnityEngine.Animations;
using UnityEngine.Playables;

namespace Virit.Game
{
    // Plays a model's clips by role (idle, walk, attack, work, death). glTFast imports clips as
    // legacy Animation clips by default; models imported for Mecanim are driven through a
    // PlayableGraph instead. Clip names match loosely (exact, then suffix, then substring).
    public sealed class ModelAnim
    {
        Animation legacy;
        readonly Dictionary<string, string> legacyNames = new Dictionary<string, string>();
        PlayableGraph graph;
        AnimationPlayableOutput output;
        readonly Dictionary<string, AnimationClip> clips = new Dictionary<string, AnimationClip>();
        AnimationClipPlayable current;
        string state;
        Transform pinBone;
        Vector3 pinPos;

        public bool Has(string role) => legacy != null ? legacyNames.ContainsKey(role) : clips.ContainsKey(role);

        static string Match(IList<string> names, string want)
        {
            if (string.IsNullOrEmpty(want) || names.Count == 0) return null;
            if (want[0] == '#')
            {
                int.TryParse(want.Substring(1), out int i);
                return i >= 0 && i < names.Count ? names[i] : names[0];
            }
            foreach (var n in names) if (n == want) return n;
            var lw = want.ToLowerInvariant();
            foreach (var n in names) if (n.ToLowerInvariant().EndsWith(lw)) return n;
            foreach (var n in names) if (n.ToLowerInvariant().Contains(lw)) return n;
            var compact = lw.Replace(" ", "").Replace("_", "");
            foreach (var n in names) if (n.ToLowerInvariant().Replace(" ", "").Replace("_", "").Contains(compact)) return n;
            return null;
        }

        public static ModelAnim Attach(GameObject model, ModelDef def)
        {
            if (def.Clips == null || model == null) return null;
            var a = new ModelAnim();
            a.legacy = model.GetComponentInChildren<Animation>();
            if (a.legacy != null)
            {
                var names = new List<string>();
                foreach (AnimationState st in a.legacy) names.Add(st.name);
                foreach (var kv in def.Clips)
                {
                    var n = Match(names, kv.Value);
                    if (n != null) a.legacyNames[kv.Key] = n;
                }
                foreach (var kv in a.legacyNames)
                {
                    var st = a.legacy[kv.Value];
                    if (st != null) st.wrapMode = kv.Key == "death" ? WrapMode.ClampForever : WrapMode.Loop;
                }
                a.legacy.playAutomatically = false;
                a.legacy.cullingType = AnimationCullingType.BasedOnRenderers;
                if (a.legacyNames.Count == 0) return null;
            }
            else
            {
                var all = Resources.LoadAll<AnimationClip>("Models/" + def.File);
                if (all == null || all.Length == 0) return null;
                var names = new List<string>();
                foreach (var c in all) names.Add(c.name);
                foreach (var kv in def.Clips)
                {
                    var n = Match(names, kv.Value);
                    if (n == null) continue;
                    foreach (var c in all) if (c.name == n) { a.clips[kv.Key] = c; break; }
                }
                if (a.clips.Count == 0) return null;
                // the clips' curve paths start at the glTF scene root: the instance under our wrapper
                var animator = model.GetComponentInChildren<Animator>();
                if (animator == null)
                {
                    var root = model.transform.childCount > 0 ? model.transform.GetChild(0).gameObject : model;
                    animator = root.AddComponent<Animator>();
                }
                animator.applyRootMotion = false;
                a.graph = PlayableGraph.Create("virit-anim");
                a.graph.SetTimeUpdateMode(DirectorUpdateMode.GameTime);
                a.output = AnimationPlayableOutput.Create(a.graph, "anim", animator);
            }
            if (def.PinRoot)
            {
                var smr = model.GetComponentInChildren<SkinnedMeshRenderer>();
                if (smr != null && smr.rootBone != null) { a.pinBone = smr.rootBone; a.pinPos = smr.rootBone.localPosition; }
            }
            return a;
        }

        public void Play(string role, float speed = 1)
        {
            if (!Has(role)) role = role == "work" && Has("attack") ? "attack" : "idle";
            if (!Has(role)) return;
            if (legacy != null)
            {
                var name = legacyNames[role];
                var st = legacy[name];
                if (st != null) st.speed = speed;
                if (state != role)
                {
                    state = role;
                    if (role == "death") legacy.Play(name);
                    else legacy.CrossFade(name, 0.18f);
                }
                return;
            }
            if (state != role)
            {
                state = role;
                if (current.IsValid()) current.Destroy();
                current = AnimationClipPlayable.Create(graph, clips[role]);
                output.SetSourcePlayable(current);
                if (!graph.IsPlaying()) graph.Play();
            }
            if (current.IsValid())
            {
                current.SetSpeed(speed);
                var clip = clips[role];
                // loop by wrapping time (death holds its last frame)
                double t = current.GetTime();
                if (clip.length > 0)
                {
                    if (role == "death") { if (t > clip.length) current.SetTime(clip.length); }
                    else if (t > clip.length) current.SetTime(t % clip.length);
                }
            }
        }

        // after the animation pose: pin a root-motion clip's hips in place
        public void LateUpdate()
        {
            if (pinBone != null) pinBone.localPosition = new Vector3(pinPos.x, pinBone.localPosition.y, pinPos.z);
        }

        public void Dispose()
        {
            if (graph.IsValid()) graph.Destroy();
        }
    }
}
