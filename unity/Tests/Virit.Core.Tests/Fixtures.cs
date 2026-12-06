using System;
using System.IO;
using System.Text.Json;

namespace Virit.Core.Tests
{
    // reference data written by Tests/parity/dump.mjs from the JavaScript version
    static class Fixtures
    {
        public static JsonElement Load(string name)
        {
            string path = Path.Combine(AppContext.BaseDirectory, "Fixtures", name);
            return JsonDocument.Parse(File.ReadAllText(path)).RootElement;
        }

        public static double D(this JsonElement e) => e.ValueKind == JsonValueKind.Null ? double.NaN : e.GetDouble();
        public static int I(this JsonElement e) => e.GetInt32();
        public static string S(this JsonElement e) => e.GetString();
        public static JsonElement P(this JsonElement e, string name) => e.GetProperty(name);
        public static JsonElement At(this JsonElement e, int i) => e[i];
    }
}
