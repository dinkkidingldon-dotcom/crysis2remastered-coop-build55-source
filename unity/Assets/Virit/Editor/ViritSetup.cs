using System;
using System.IO;
using System.Linq;
using UnityEditor;
using UnityEditor.Build;
using UnityEditor.Build.Reporting;
using UnityEditor.PackageManager;
using UnityEditor.PackageManager.Requests;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.SceneManagement;

namespace Virit.EditorTools
{
    // One-click project setup and command-line builds.
    //   VIRIT > Setup project        install the meshopt package, copy the models and credits in from
    //                                ../virit/public, make the scene, set the player settings
    //   VIRIT > Build Android APK    Builds/Android/virit.apk
    //   VIRIT > Build iOS (Xcode)    Builds/iOS (open the Xcode project on a Mac)
    // Batch mode:
    //   Unity -batchmode -quit -projectPath unity -executeMethod Virit.EditorTools.ViritSetup.BuildAndroid
    [InitializeOnLoad]
    public static class ViritSetup
    {
        public const string ScenePath = "Assets/Scenes/Main.unity";
        const string ModelsDir = "Assets/Virit/Resources/Models";
        const string CreditsPath = "Assets/Virit/Resources/credits.json";
        const string Meshopt = "com.unity.meshopt.decompress";
        const string AppId = "com.virit.game";

        static string Root => Path.GetFullPath(Path.Combine(Application.dataPath, "..", ".."));
        static string Source => Path.Combine(Root, "virit", "public");
        static string ManifestPath => Path.Combine(Application.dataPath, "..", "Packages", "manifest.json");
        // the models are meshopt-compressed: glTFast decodes them only once this package is in the
        // project (and its scripts are compiled), so the models are copied in after it
        static bool HasMeshopt => File.ReadAllText(ManifestPath).Contains("\"" + Meshopt + "\"");

        // the first time the project is opened, do the setup without being asked (a few tries per
        // editor session: adding the package reloads the scripts, and the setup then goes on)
        static ViritSetup()
        {
            if (Application.isBatchMode) return;
            EditorApplication.delayCall += () =>
            {
                if (EditorApplication.isPlayingOrWillChangePlaymode) return;
                if (Directory.Exists(ModelsDir) && File.Exists(ScenePath)) return;
                int tries = SessionState.GetInt("virit.autoSetup", 0);
                if (tries >= 3) return;
                SessionState.SetInt("virit.autoSetup", tries + 1);
                Setup();
            };
        }

        [MenuItem("VIRIT/Setup project", priority = 0)]
        public static void Setup()
        {
            MakeScene();
            ApplyPlayerSettings();
            if (!HasMeshopt)
            {
                AddPackage(Meshopt);
                Debug.Log("[VIRIT] installing " + Meshopt + "; the models are copied in once it is ready"
                    + (Application.isBatchMode ? " (run the setup again)." : " (automatically, or run VIRIT > Setup project again)."));
                return;
            }
            int copied = CopyContent();
            Debug.Log($"[VIRIT] setup done: {copied} files copied from {Source}. Press Play (scene {ScenePath}).");
        }

        [MenuItem("VIRIT/Reimport models", priority = 1)]
        public static void ReimportModels()
        {
            if (Directory.Exists(ModelsDir)) AssetDatabase.ImportAsset(ModelsDir, ImportAssetOptions.ImportRecursive | ImportAssetOptions.ForceUpdate);
        }

        // ---------- packages ----------
        static AddRequest addReq;

        static void AddPackage(string name)
        {
            addReq = Client.Add(name);
            if (Application.isBatchMode)
            {
                // batch builds wait here; the editor keeps running and recompiles afterwards
                var t0 = DateTime.Now;
                while (!addReq.IsCompleted && (DateTime.Now - t0).TotalSeconds < 300) System.Threading.Thread.Sleep(100);
                Report();
            }
            else EditorApplication.update += Poll;
        }

        static void Poll()
        {
            if (addReq == null || !addReq.IsCompleted) return;
            EditorApplication.update -= Poll;
            Report();
        }

        static void Report()
        {
            if (addReq.Status == StatusCode.Success) Debug.Log("[VIRIT] package added: " + addReq.Result.packageId);
            else if (addReq.Error != null) Debug.LogError("[VIRIT] could not add " + Meshopt + ": " + addReq.Error.message
                + "\nAdd it by hand: Window > Package Manager > + > Add package by name > " + Meshopt);
            addReq = null;
        }

        // ---------- models and credits ----------
        static int CopyContent()
        {
            int n = 0;
            var models = Path.Combine(Source, "models");
            if (!Directory.Exists(models))
            {
                Debug.LogWarning("[VIRIT] models not found at " + models + ": units and buildings will use stand-in shapes.");
            }
            else
            {
                Directory.CreateDirectory(ModelsDir);
                foreach (var f in Directory.GetFiles(models, "*.glb"))
                {
                    var dst = Path.Combine(ModelsDir, Path.GetFileName(f));
                    if (File.Exists(dst) && new FileInfo(dst).Length == new FileInfo(f).Length) continue;
                    File.Copy(f, dst, true);
                    n++;
                }
            }
            var credits = Path.Combine(Source, "credits.json");
            if (File.Exists(credits))
            {
                Directory.CreateDirectory(Path.GetDirectoryName(CreditsPath));
                File.Copy(credits, CreditsPath, true);
                n++;
            }
            AssetDatabase.Refresh();
            return n;
        }

        // ---------- scene ----------
        static void MakeScene()
        {
            if (!File.Exists(ScenePath))
            {
                if (!Application.isBatchMode && !EditorSceneManager.SaveCurrentModifiedScenesIfUserWantsTo()) return;
                Directory.CreateDirectory(Path.GetDirectoryName(ScenePath));
                // the game builds everything from code (GameRoot boots itself after the scene loads);
                // fog is switched on here only so that the build keeps the linear fog shader variants
                var scene = EditorSceneManager.NewScene(NewSceneSetup.EmptyScene, NewSceneMode.Single);
                RenderSettings.fog = true;
                RenderSettings.fogMode = FogMode.Linear;
                RenderSettings.fogStartDistance = 30;
                RenderSettings.fogEndDistance = 90;
                EditorSceneManager.SaveScene(scene, ScenePath);
            }
            var list = EditorBuildSettings.scenes.Where(s => s.path != ScenePath).ToList();
            list.Insert(0, new EditorBuildSettingsScene(ScenePath, true));
            EditorBuildSettings.scenes = list.ToArray();
            if (!Application.isBatchMode && SceneManager.GetActiveScene().path != ScenePath) EditorSceneManager.OpenScene(ScenePath);
        }

        // ---------- player settings ----------
        static void ApplyPlayerSettings()
        {
            PlayerSettings.companyName = "VIRIT";
            PlayerSettings.productName = "VIRIT";
            PlayerSettings.colorSpace = ColorSpace.Linear;
            PlayerSettings.SetApplicationIdentifier(NamedBuildTarget.Android, AppId);
            PlayerSettings.SetApplicationIdentifier(NamedBuildTarget.iOS, AppId);
            PlayerSettings.SetScriptingBackend(NamedBuildTarget.Android, ScriptingImplementation.IL2CPP);
            PlayerSettings.Android.targetArchitectures = AndroidArchitecture.ARM64;
            PlayerSettings.Android.minSdkVersion = AndroidSdkVersions.AndroidApiLevel24;
            PlayerSettings.defaultInterfaceOrientation = UIOrientation.AutoRotation;
            PlayerSettings.allowedAutorotateToLandscapeLeft = true;
            PlayerSettings.allowedAutorotateToLandscapeRight = true;
            PlayerSettings.allowedAutorotateToPortrait = false;
            PlayerSettings.allowedAutorotateToPortraitUpsideDown = false;
            PlayerSettings.SplashScreen.backgroundColor = new Color32(0x0b, 0x0a, 0x0e, 0xff);
            PlayerSettings.runInBackground = false;
            // the game reads UnityEngine.Input (touches, mouse, keys): the old input manager must be on
            var ps = AssetDatabase.LoadAllAssetsAtPath("ProjectSettings/ProjectSettings.asset").FirstOrDefault();
            if (ps != null)
            {
                var so = new SerializedObject(ps);
                var p = so.FindProperty("activeInputHandler");
                if (p != null && p.intValue == 1)
                {
                    p.intValue = 2; // Both
                    so.ApplyModifiedProperties();
                    Debug.LogWarning("[VIRIT] Active Input Handling set to \"Both\". Restart the editor for it to take effect.");
                }
            }
            AssetDatabase.SaveAssets();
        }

        // ---------- builds ----------
        [MenuItem("VIRIT/Build Android APK", priority = 20)]
        public static void BuildAndroid() => Build(BuildTarget.Android, "Builds/Android/virit.apk");

        [MenuItem("VIRIT/Build iOS (Xcode project)", priority = 21)]
        public static void BuildIOS() => Build(BuildTarget.iOS, "Builds/iOS");

        static void Build(BuildTarget target, string path)
        {
            bool ready = HasMeshopt;
            Setup();
            if (!ready)
            {
                // glTFast has to be recompiled with the meshopt decoder before the models import
                Debug.LogError("[VIRIT] " + Meshopt + " was just added: run the build again.");
                if (Application.isBatchMode) EditorApplication.Exit(2);
                return;
            }
            if (target == BuildTarget.Android) EditorUserBuildSettings.buildAppBundle = false;
            var report = BuildPipeline.BuildPlayer(new BuildPlayerOptions
            {
                scenes = new[] { ScenePath },
                locationPathName = path,
                target = target,
                options = BuildOptions.None,
            });
            var s = report.summary;
            Debug.Log($"[VIRIT] build {s.result}: {path}, {s.totalSize / (1024 * 1024)} MB, {s.totalErrors} errors, {s.totalTime}");
            if (Application.isBatchMode && s.result != BuildResult.Succeeded) EditorApplication.Exit(1);
        }
    }
}
