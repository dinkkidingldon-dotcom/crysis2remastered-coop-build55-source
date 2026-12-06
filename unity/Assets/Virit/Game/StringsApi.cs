using System.Collections.Generic;
using UnityEngine;

namespace Virit.Game
{
    // UI text lookup (the tables live in the generated Strings.cs). Russian and English; the
    // language follows the device unless the player picks one.
    public static partial class Strings
    {
        public static string Lang = "ru";

        public static string DetectLang()
        {
            var l = Application.systemLanguage;
            return l == SystemLanguage.Russian || l == SystemLanguage.Ukrainian || l == SystemLanguage.Belarusian ? "ru" : "en";
        }

        public static void SetLang(string l) { Lang = l == "ru" ? "ru" : "en"; }

        public static string T(string key)
        {
            if (string.IsNullOrEmpty(key)) return "";
            var d = Lang == "ru" ? Ru : En;
            if (d.TryGetValue(key, out var v)) return v;
            if (En.TryGetValue(key, out v)) return v;
            return key;
        }

        // lists (help rows come as "keys\u0001meaning" pairs)
        public static string[] List(string key)
        {
            var d = Lang == "ru" ? RuLists : EnLists;
            if (d.TryGetValue(key, out var v)) return v;
            return EnLists.TryGetValue(key, out v) ? v : new string[0];
        }

        public static List<KeyValuePair<string, string>> Pairs(string key)
        {
            var list = new List<KeyValuePair<string, string>>();
            foreach (var row in List(key))
            {
                int i = row.IndexOf('\u0001');
                list.Add(i < 0 ? new KeyValuePair<string, string>(row, "") : new KeyValuePair<string, string>(row.Substring(0, i), row.Substring(i + 1)));
            }
            return list;
        }
    }
}
