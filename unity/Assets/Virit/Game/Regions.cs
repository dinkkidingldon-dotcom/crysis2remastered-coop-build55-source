namespace Virit.Game
{
    // The regions of the Collapse Belt (menu.js REGIONS): who holds them, map size, threat,
    // virit richness and landscape.
    public sealed class Region
    {
        public string Id, Own, Size, Land;
        public int Threat, Rich;
        public bool Locked;
    }

    public static class Regions
    {
        public static readonly double[] RichK = { 0.8, 1, 1.25 };

        public static readonly Region[] All =
        {
            new Region { Id = "north", Own = "humans", Size = "medium", Threat = 1, Rich = 1, Land = "plateau" },
            new Region { Id = "steel", Own = "humans", Size = "small", Threat = 1, Rich = 0, Land = "plateau" },
            new Region { Id = "eastdome", Own = "humans", Size = "medium", Threat = 1, Rich = 1, Land = "ridge" },
            new Region { Id = "frontier", Own = "humans", Size = "small", Threat = 2, Rich = 1, Land = "hills" },
            new Region { Id = "rust", Own = "contested", Size = "medium", Threat = 2, Rich = 1, Land = "hills" },
            new Region { Id = "ash", Own = "contested", Size = "large", Threat = 2, Rich = 1, Land = "plain" },
            new Region { Id = "green", Own = "contested", Size = "medium", Threat = 2, Rich = 2, Land = "valley" },
            new Region { Id = "ford", Own = "contested", Size = "medium", Threat = 2, Rich = 1, Land = "ford" },
            new Region { Id = "harbor", Own = "infected", Size = "medium", Threat = 3, Rich = 1, Land = "lowland" },
            new Region { Id = "swamps", Own = "infected", Size = "large", Threat = 3, Rich = 2, Land = "swamp" },
            new Region { Id = "hive", Own = "infected", Size = "small", Threat = 3, Rich = 1, Land = "hive" },
            new Region { Id = "crater", Own = "aliens", Size = "large", Threat = 3, Rich = 2, Land = "plain", Locked = true },
        };

        public static Region Find(string id)
        {
            foreach (var r in All) if (r.Id == id && !r.Locked) return r;
            return All[4];
        }
    }
}
