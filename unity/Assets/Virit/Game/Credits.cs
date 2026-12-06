using System.Collections.Generic;
using System.Text;
using UnityEngine;

namespace Virit.Game
{
    // Authors of the third-party models and textures (CC BY 4.0 / CC0), read from
    // Resources/credits.json (copied from virit/public/credits.json by the VIRIT setup menu).
    public sealed class CreditEntry { public string Key, Title, Author, Url, License, LicenseUrl, Source; }

    public static class Credits
    {
        static List<CreditEntry> list;

        public static List<CreditEntry> All
        {
            get
            {
                if (list != null) return list;
                list = new List<CreditEntry>();
                var ta = Resources.Load<TextAsset>("credits");
                if (ta == null) return list;
                try
                {
                    var root = new MiniJson(ta.text).Parse() as Dictionary<string, object>;
                    if (root == null) return list;
                    foreach (var kv in root)
                    {
                        if (!(kv.Value is Dictionary<string, object> o)) continue;
                        string S(string k) => o.TryGetValue(k, out var v) && v != null ? v.ToString() : "";
                        list.Add(new CreditEntry { Key = kv.Key, Title = S("title"), Author = S("author"), Url = S("url"), License = S("license"), LicenseUrl = S("licenseUrl"), Source = S("source") });
                    }
                    list.Sort((a, b) => string.CompareOrdinal(a.Source + a.Title, b.Source + b.Title));
                }
                catch (System.Exception e) { Debug.LogWarning("VIRIT: credits.json: " + e.Message); }
                return list;
            }
        }
    }

    // A small JSON reader: objects, arrays, strings, numbers, booleans, null.
    public sealed class MiniJson
    {
        readonly string s;
        int i;
        public MiniJson(string text) { s = text; }

        public object Parse() { Ws(); var v = Value(); Ws(); return v; }

        void Ws() { while (i < s.Length && char.IsWhiteSpace(s[i])) i++; }

        object Value()
        {
            Ws();
            if (i >= s.Length) throw new System.FormatException("unexpected end");
            char c = s[i];
            if (c == '{') return Obj();
            if (c == '[') return Arr();
            if (c == '"') return Str();
            if (s.Length - i >= 4 && string.CompareOrdinal(s, i, "true", 0, 4) == 0) { i += 4; return true; }
            if (s.Length - i >= 5 && string.CompareOrdinal(s, i, "false", 0, 5) == 0) { i += 5; return false; }
            if (s.Length - i >= 4 && string.CompareOrdinal(s, i, "null", 0, 4) == 0) { i += 4; return null; }
            int st = i;
            while (i < s.Length && "+-0123456789.eE".IndexOf(s[i]) >= 0) i++;
            return double.Parse(s.Substring(st, i - st), System.Globalization.CultureInfo.InvariantCulture);
        }

        Dictionary<string, object> Obj()
        {
            var d = new Dictionary<string, object>();
            i++; Ws();
            if (s[i] == '}') { i++; return d; }
            while (true)
            {
                Ws(); var k = Str(); Ws();
                if (s[i] != ':') throw new System.FormatException("':' expected");
                i++;
                d[k] = Value(); Ws();
                if (s[i] == ',') { i++; continue; }
                if (s[i] == '}') { i++; return d; }
                throw new System.FormatException("',' or '}' expected");
            }
        }

        List<object> Arr()
        {
            var l = new List<object>();
            i++; Ws();
            if (s[i] == ']') { i++; return l; }
            while (true)
            {
                l.Add(Value()); Ws();
                if (s[i] == ',') { i++; continue; }
                if (s[i] == ']') { i++; return l; }
                throw new System.FormatException("',' or ']' expected");
            }
        }

        string Str()
        {
            if (s[i] != '"') throw new System.FormatException("string expected");
            i++;
            var sb = new StringBuilder();
            while (i < s.Length && s[i] != '"')
            {
                char c = s[i++];
                if (c != '\\') { sb.Append(c); continue; }
                char e = s[i++];
                switch (e)
                {
                    case 'n': sb.Append('\n'); break;
                    case 't': sb.Append('\t'); break;
                    case 'r': sb.Append('\r'); break;
                    case 'b': sb.Append('\b'); break;
                    case 'f': sb.Append('\f'); break;
                    case 'u': sb.Append((char)System.Convert.ToInt32(s.Substring(i, 4), 16)); i += 4; break;
                    default: sb.Append(e); break;
                }
            }
            i++;
            return sb.ToString();
        }
    }
}
