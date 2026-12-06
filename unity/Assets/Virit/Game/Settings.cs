using UnityEngine;

namespace Virit.Game
{
    // Player settings, kept in PlayerPrefs.
    public sealed class Settings
    {
        public string Lang = "";
        public bool Sound = true;
        public string Quality = "high";   // ultra | high | medium | low
        public string Faction = "humans";
        public string Difficulty = "normal";
        public int Opponents = 1;
        public float Speed = 1;
        public string Region = "rust";
        public bool SeenHelp;

        public static readonly string[] Qualities = { "ultra", "high", "medium", "low" };

        public static Settings Load()
        {
            var s = new Settings();
            s.Quality = Application.isMobilePlatform ? "medium" : "high";
            s.Lang = PlayerPrefs.GetString("virit.lang", s.Lang);
            s.Sound = PlayerPrefs.GetInt("virit.sound", 1) != 0;
            s.Quality = PlayerPrefs.GetString("virit.quality", s.Quality);
            s.Faction = PlayerPrefs.GetString("virit.faction", s.Faction);
            s.Difficulty = PlayerPrefs.GetString("virit.difficulty", s.Difficulty);
            s.Opponents = Mathf.Clamp(PlayerPrefs.GetInt("virit.opponents", s.Opponents), 1, 3);
            s.Speed = PlayerPrefs.GetFloat("virit.speed", s.Speed);
            s.Region = PlayerPrefs.GetString("virit.region", s.Region);
            s.SeenHelp = PlayerPrefs.GetInt("virit.seenHelp", 0) != 0;
            if (s.Faction != "humans" && s.Faction != "infected") s.Faction = "humans";
            if (System.Array.IndexOf(Qualities, s.Quality) < 0) s.Quality = "high";
            return s;
        }

        public void Save()
        {
            PlayerPrefs.SetString("virit.lang", Lang ?? "");
            PlayerPrefs.SetInt("virit.sound", Sound ? 1 : 0);
            PlayerPrefs.SetString("virit.quality", Quality);
            PlayerPrefs.SetString("virit.faction", Faction);
            PlayerPrefs.SetString("virit.difficulty", Difficulty);
            PlayerPrefs.SetInt("virit.opponents", Opponents);
            PlayerPrefs.SetFloat("virit.speed", Speed);
            PlayerPrefs.SetString("virit.region", Region);
            PlayerPrefs.SetInt("virit.seenHelp", SeenHelp ? 1 : 0);
            PlayerPrefs.Save();
        }
    }
}
