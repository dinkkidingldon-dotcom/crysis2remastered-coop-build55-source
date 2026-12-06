// Static game data. Distances are in tiles, speeds in tiles per second, times in seconds.
// The simulation works in "pixels": TILE pixels to a tile (kept from the JavaScript version so
// the numbers in both versions match).
using System.Collections.Generic;

namespace Virit.Core
{
    public enum Faction { Humans, Infected }
    public enum Armor { Light, Armored }
    public enum WeaponKind { Hitscan, Flame, Missile, Shell, Arc, Melee, Glob, Suicide }
    public enum UnitRole { None, Worker, Harvester }
    public enum BuildingRole { Hq, Supply, Barracks, Factory, Air, Special, Defense, Eco }
    // where a building may stand: off the green zones, anywhere, or only on them
    public enum FieldRule { Off, Any, Only }

    public sealed class SlotColor
    {
        public readonly string Main, Dark, Light;
        public SlotColor(string main, string dark, string light) { Main = main; Dark = dark; Light = light; }
    }

    // Aa: damage factor against aircraft, used instead of the armour factor. A weapon without it
    // (0) cannot shoot at aircraft (melee, flame, tank and artillery shells).
    public sealed class WeaponDef
    {
        public string Id;
        public double Dmg, Cd, Range, MinRange, Speed, Splash, Aa, Cone, Slow;
        public WeaponKind Kind;
        public double MultLight = 1, MultArmored = 1, MultBuilding = 1;
        public bool Burns;
        public string Sfx, Tracer, Color;
    }

    // Organic: leaves a corpse. Human: the corpse can rise as a walker.
    // Squad: infantry is recruited as a squad of this many; cost and supply are per soldier, time is
    // for the whole squad. Air: flight height in tiles (0 on the ground).
    public sealed class UnitDef
    {
        public string Id;
        public Faction Faction;
        public UnitRole Role;
        public int Cost, Supply, Squad = 1, Limit, Cap;
        public double Time, Hp, Speed, Radius, Sight, Turn, Air;
        public Armor Armor;
        public string Weapon, From, Req;
        public WeaponDef WeaponDef;
        public bool Organic, Human, Vehicle, Turret, Leap, Queen;
    }

    public sealed class BuildingDef
    {
        public string Id;
        public Faction Faction;
        public BuildingRole Role;
        public int Cost, Size, Supply, Purify;
        public double Time, Hp, Sight, Web, Spacing, Drain, DrainR;
        public string[] Trains;
        public FieldRule Field;
        public bool Refinery, Dropoff, Anywhere;
        public string FreeUnit, Req, Weapon;
        public WeaponDef WeaponDef;
    }

    public sealed class FactionDef
    {
        public string Hq, Worker, StartExtra, Resource;
        public int StartWorkers, StartRes;
        public string[] Builds;
    }

    public sealed class DifficultyDef
    {
        public double Think, Income;
        public int MaxWorkers, Wave, WaveGrow, Turrets;
    }

    public static class Econ
    {
        public const double StartRes = 150;
        public const double FieldMax = 150;     // virit per green-zone tile (rich zones hold more)
        public const double FieldRegrow = 0.12; // per tile per second, up to its maximum
        public const double HarvestRate = 22;   // virit per second a harvester scoops up
        public const double UnloadRate = 60;    // virit per second at the plant
        public const double MinTile = 12;       // tiles poorer than this are not worth a trip
        public const double CorpseHuman = 25;   // biomass for a human corpse delivered to a nest
        public const double CorpseOther = 15;
        public const double CorpseLife = 45;
        public const double RiseTime = 4;
    }

    public static class Config
    {
        public const int TILE = 32;
        public const double TICK = 1.0 / 60;
        public const int MAX_SUPPLY = 100;

        // Humans wear bright red (then orange, yellow, white for extra human players); the Weave
        // takes cold colours. Purple is reserved for virit and the Weave itself.
        public static readonly SlotColor[] SlotColors = {
            new SlotColor("#ff1e1e", "#8a0c0c", "#ffaaa0"),
            new SlotColor("#ff8a14", "#8a4306", "#ffd09a"),
            new SlotColor("#ffd51c", "#8a6f06", "#fff0a0"),
            new SlotColor("#e8e8e8", "#6a6a6a", "#ffffff"),
            new SlotColor("#3d8bff", "#173f86", "#a9cbff"),
            new SlotColor("#2fe0c8", "#0f6e62", "#a6f5ea"),
            new SlotColor("#8cff3a", "#3f7a10", "#d4ffaa"),
            new SlotColor("#ff5ac8", "#85195e", "#ffb3e6"),
        };
        public static readonly Dictionary<Faction, int[]> FactionColors = new Dictionary<Faction, int[]> {
            { Faction.Humans, new[] { 0, 1, 2, 3 } },
            { Faction.Infected, new[] { 4, 5, 6, 7 } },
        };
        public static readonly SlotColor Virit = new SlotColor("#b56cff", "#45197a", "#f0dcff");
        public const string WebBase = "#3a1d44", WebVein = "#a347c8", WebGlow = "#d27cff";

        static WeaponDef W(string id, double dmg, double cd, double range, WeaponKind kind, double light, double armored, double building,
            double speed = 0, double splash = 0, double aa = 0, double minRange = 0, double cone = 0, double slow = 0, bool burns = false,
            string sfx = null, string tracer = null, string color = null)
        {
            return new WeaponDef {
                Id = id, Dmg = dmg, Cd = cd, Range = range, Kind = kind, MultLight = light, MultArmored = armored, MultBuilding = building,
                Speed = speed, Splash = splash, Aa = aa, MinRange = minRange, Cone = cone, Slow = slow, Burns = burns, Sfx = sfx, Tracer = tracer, Color = color,
            };
        }

        public static readonly Dictionary<string, WeaponDef> Weapons = new Dictionary<string, WeaponDef>();
        public static readonly Dictionary<string, UnitDef> Units = new Dictionary<string, UnitDef>();
        public static readonly Dictionary<string, BuildingDef> Buildings = new Dictionary<string, BuildingDef>();
        // unit and building kinds in the order the JavaScript version lists them
        public static readonly List<string> UnitKinds = new List<string>();
        public static readonly List<string> BuildingKinds = new List<string>();
        public static readonly Dictionary<Faction, FactionDef> Factions = new Dictionary<Faction, FactionDef>();
        public static readonly Dictionary<string, DifficultyDef> Difficulty = new Dictionary<string, DifficultyDef>();
        public static readonly Dictionary<string, int> MapSizes = new Dictionary<string, int> { { "small", 48 }, { "medium", 64 }, { "large", 80 } };
        // the poison cloud a queen leaves behind
        public static readonly WeaponDef CloudWeapon = new WeaponDef { Id = "cloud", MultLight = 1, MultArmored = 0.7, MultBuilding = 0.4 };

        static void AddW(WeaponDef w) { Weapons[w.Id] = w; }
        static void AddU(UnitDef u)
        {
            if (u.Weapon != null) u.WeaponDef = Weapons[u.Weapon];
            Units[u.Id] = u; UnitKinds.Add(u.Id);
        }
        static void AddB(BuildingDef b)
        {
            if (b.Weapon != null) b.WeaponDef = Weapons[b.Weapon];
            Buildings[b.Id] = b; BuildingKinds.Add(b.Id);
        }

        static Config()
        {
            // humans
            AddW(W("pistol", 4, 1.0, 2.5, WeaponKind.Hitscan, 1, 0.4, 0.4, aa: 0.5, sfx: "pistol", tracer: "#fff2b0"));
            AddW(W("rifle", 8, 0.8, 4.5, WeaponKind.Hitscan, 1, 0.45, 0.5, aa: 0.8, sfx: "rifle", tracer: "#fff2b0"));
            AddW(W("flame", 4.2, 0.2, 2.6, WeaponKind.Flame, 1.35, 0.55, 0.6, cone: 0.5, sfx: "flame", burns: true));
            AddW(W("rocket", 24, 2.0, 5.5, WeaponKind.Missile, 0.5, 1.6, 1.1, speed: 9, aa: 1.5, sfx: "rocket"));
            AddW(W("mg", 5, 0.35, 4.5, WeaponKind.Hitscan, 1.25, 0.35, 0.35, aa: 1.2, sfx: "mg", tracer: "#ffe680"));
            AddW(W("cannon", 30, 1.8, 5.5, WeaponKind.Shell, 0.65, 1.25, 1.2, speed: 16, splash: 0.6, sfx: "cannon"));
            AddW(W("howitzer", 42, 4.2, 10, WeaponKind.Arc, 1.1, 0.8, 1.6, minRange: 2.5, speed: 7, splash: 1.3, sfx: "artillery"));
            AddW(W("heliRockets", 16, 1.0, 5.5, WeaponKind.Missile, 0.9, 1.3, 1.0, speed: 12, aa: 1.0, sfx: "rocket"));
            AddW(W("bunker", 16, 1.0, 7, WeaponKind.Shell, 1, 1, 0.8, speed: 18, splash: 0.35, aa: 0.7, sfx: "cannon"));
            // infected
            AddW(W("claw", 4, 1.0, 0.3, WeaponKind.Melee, 1, 0.5, 0.5, sfx: "bite"));
            AddW(W("bite", 7, 1.1, 0.35, WeaponKind.Melee, 1, 0.6, 0.8, sfx: "bite"));
            AddW(W("slash", 9, 0.6, 0.35, WeaponKind.Melee, 1.1, 0.5, 0.5, sfx: "bite"));
            AddW(W("acid", 14, 1.6, 5, WeaponKind.Glob, 0.8, 1.4, 1.0, speed: 8, splash: 0.4, aa: 1.1, sfx: "spit", color: "#9cff5a"));
            AddW(W("burst", 70, 1, 0.4, WeaponKind.Suicide, 1, 0.8, 2.0, splash: 1.6, sfx: "burst"));
            AddW(W("smash", 34, 1.5, 0.45, WeaponKind.Melee, 1, 1, 1.2, splash: 0.7, sfx: "smash"));
            AddW(W("spore", 20, 2.0, 6, WeaponKind.Glob, 1, 0.9, 1, speed: 7, splash: 1.0, aa: 0.9, sfx: "spit", color: "#d27cff"));
            AddW(W("sting", 10, 0.9, 1.8, WeaponKind.Glob, 1.1, 0.8, 0.9, speed: 11, splash: 0.25, aa: 1.0, sfx: "spit", color: "#9cff5a"));
            AddW(W("sporeTower", 14, 1.3, 6.5, WeaponKind.Glob, 1, 1, 0.8, speed: 9, splash: 0.3, slow: 0.35, aa: 1.3, sfx: "spit", color: "#d27cff"));

            const Faction H = Faction.Humans, I = Faction.Infected;
            AddU(new UnitDef { Id = "engineer", Faction = H, Role = UnitRole.Worker, Cost = 50, Supply = 1, Time = 12, Hp = 60, Speed = 2.6, Radius = 0.3, Sight = 6, Armor = Armor.Light, Weapon = "pistol", From = "hq", Organic = true, Human = true });
            AddU(new UnitDef { Id = "rifleman", Faction = H, Cost = 60, Supply = 1, Squad = 4, Time = 30, Hp = 90, Speed = 2.4, Radius = 0.28, Sight = 7, Armor = Armor.Light, Weapon = "rifle", From = "barracks", Organic = true, Human = true });
            AddU(new UnitDef { Id = "flamer", Faction = H, Cost = 80, Supply = 1, Squad = 3, Time = 26, Hp = 110, Speed = 2.3, Radius = 0.3, Sight = 6, Armor = Armor.Light, Weapon = "flame", From = "barracks", Organic = true, Human = true });
            AddU(new UnitDef { Id = "rocketeer", Faction = H, Cost = 90, Supply = 1, Squad = 3, Time = 28, Hp = 70, Speed = 2.2, Radius = 0.28, Sight = 7, Armor = Armor.Light, Weapon = "rocket", From = "barracks", Organic = true, Human = true });
            AddU(new UnitDef { Id = "harvester", Faction = H, Role = UnitRole.Harvester, Cost = 150, Supply = 2, Time = 20, Hp = 420, Speed = 1.9, Radius = 0.5, Sight = 5, Armor = Armor.Armored, From = "refinery", Vehicle = true, Turn = 2.6, Cap = 100 });
            AddU(new UnitDef { Id = "apc", Faction = H, Cost = 100, Supply = 2, Time = 18, Hp = 150, Speed = 4.2, Radius = 0.42, Sight = 8, Armor = Armor.Light, Weapon = "mg", From = "factory", Vehicle = true, Turret = true, Turn = 6 });
            AddU(new UnitDef { Id = "tank", Faction = H, Cost = 200, Supply = 3, Time = 28, Hp = 380, Speed = 2.0, Radius = 0.52, Sight = 7, Armor = Armor.Armored, Weapon = "cannon", From = "factory", Vehicle = true, Turret = true, Turn = 3 });
            AddU(new UnitDef { Id = "artillery", Faction = H, Cost = 225, Supply = 3, Time = 32, Hp = 150, Speed = 1.7, Radius = 0.52, Sight = 8, Armor = Armor.Armored, Weapon = "howitzer", From = "factory", Vehicle = true, Turn = 2.5 });
            // aircraft fly straight over everything and only anti-air weapons reach them
            AddU(new UnitDef { Id = "gunship", Faction = H, Cost = 300, Supply = 3, Time = 30, Hp = 320, Speed = 4.0, Radius = 0.55, Sight = 9, Armor = Armor.Armored, Weapon = "heliRockets", From = "helipad", Vehicle = true, Air = 1.6, Turn = 3.2 });

            AddU(new UnitDef { Id = "scavenger", Faction = I, Role = UnitRole.Worker, Cost = 40, Supply = 1, Time = 10, Hp = 55, Speed = 2.8, Radius = 0.3, Sight = 6, Armor = Armor.Light, Weapon = "claw", From = "nest", Organic = true });
            AddU(new UnitDef { Id = "walker", Faction = I, Cost = 40, Supply = 1, Squad = 5, Time = 24, Hp = 70, Speed = 1.7, Radius = 0.28, Sight = 5, Armor = Armor.Light, Weapon = "bite", From = "incubator", Organic = true });
            AddU(new UnitDef { Id = "leaper", Faction = I, Cost = 60, Supply = 1, Squad = 3, Time = 20, Hp = 65, Speed = 4.0, Radius = 0.28, Sight = 7, Armor = Armor.Light, Weapon = "slash", From = "incubator", Organic = true, Leap = true });
            AddU(new UnitDef { Id = "spitter", Faction = I, Cost = 75, Supply = 1, Squad = 3, Time = 24, Hp = 75, Speed = 2.2, Radius = 0.3, Sight = 7, Armor = Armor.Light, Weapon = "acid", From = "incubator", Organic = true });
            AddU(new UnitDef { Id = "bloater", Faction = I, Cost = 60, Supply = 1, Squad = 2, Time = 16, Hp = 95, Speed = 1.9, Radius = 0.36, Sight = 5, Armor = Armor.Light, Weapon = "burst", From = "incubator", Organic = true });
            AddU(new UnitDef { Id = "brute", Faction = I, Cost = 175, Supply = 3, Time = 25, Hp = 520, Speed = 2.0, Radius = 0.5, Sight = 6, Armor = Armor.Armored, Weapon = "smash", From = "womb", Organic = true });
            AddU(new UnitDef { Id = "queen", Faction = I, Cost = 300, Supply = 4, Time = 40, Hp = 750, Speed = 1.4, Radius = 0.62, Sight = 9, Armor = Armor.Armored, Weapon = "spore", From = "womb", Organic = true, Queen = true, Limit = 2 });
            AddU(new UnitDef { Id = "stinger", Faction = I, Cost = 80, Supply = 1, Squad = 3, Time = 26, Hp = 110, Speed = 5.0, Radius = 0.36, Sight = 8, Armor = Armor.Light, Weapon = "sting", From = "hive", Organic = true, Air = 1.15 });

            AddB(new BuildingDef { Id = "hq", Faction = H, Role = BuildingRole.Hq, Cost = 400, Time = 60, Hp = 1500, Size = 3, Sight = 7, Supply = 10, Trains = new[] { "engineer" } });
            // extraction plant: stands anywhere (on a green zone or beside one), comes with a
            // harvester and takes its loads; harvesters drive to the nearest zone with virit left
            AddB(new BuildingDef { Id = "refinery", Faction = H, Role = BuildingRole.Eco, Cost = 300, Time = 30, Hp = 900, Size = 3, Sight = 6, Field = FieldRule.Any, Refinery = true, Trains = new[] { "harvester" }, FreeUnit = "harvester" });
            AddB(new BuildingDef { Id = "generator", Faction = H, Role = BuildingRole.Supply, Cost = 100, Time = 20, Hp = 450, Size = 2, Sight = 5, Supply = 8 });
            AddB(new BuildingDef { Id = "barracks", Faction = H, Role = BuildingRole.Barracks, Cost = 150, Time = 35, Hp = 850, Size = 3, Sight = 6, Trains = new[] { "rifleman", "flamer", "rocketeer" } });
            AddB(new BuildingDef { Id = "factory", Faction = H, Role = BuildingRole.Factory, Cost = 200, Time = 45, Hp = 1100, Size = 3, Sight = 6, Trains = new[] { "apc", "tank", "artillery", "harvester" }, Req = "barracks" });
            AddB(new BuildingDef { Id = "helipad", Faction = H, Role = BuildingRole.Air, Cost = 250, Time = 40, Hp = 900, Size = 3, Sight = 7, Trains = new[] { "gunship" }, Req = "factory" });
            AddB(new BuildingDef { Id = "purifier", Faction = H, Role = BuildingRole.Special, Cost = 150, Time = 30, Hp = 500, Size = 2, Sight = 7, Purify = 6, Req = "barracks" });
            AddB(new BuildingDef { Id = "bunker", Faction = H, Role = BuildingRole.Defense, Cost = 125, Time = 25, Hp = 600, Size = 2, Sight = 8, Weapon = "bunker", Req = "barracks" });

            AddB(new BuildingDef { Id = "nest", Faction = I, Role = BuildingRole.Hq, Cost = 350, Time = 55, Hp = 1400, Size = 3, Sight = 7, Supply = 10, Trains = new[] { "scavenger" }, Dropoff = true, Web = 7, Anywhere = true });
            AddB(new BuildingDef { Id = "node", Faction = I, Role = BuildingRole.Supply, Cost = 75, Time = 18, Hp = 320, Size = 2, Sight = 6, Supply = 8, Web = 6 });
            // root: the Weave's plant. Grows straight on a green zone (no web needed), drinks the
            // virit around it without harvesters, builds fast, keeps its distance from other roots
            // and spreads the web
            AddB(new BuildingDef { Id = "root", Faction = I, Role = BuildingRole.Eco, Cost = 100, Time = 14, Hp = 300, Size = 2, Sight = 5, Field = FieldRule.Only, Anywhere = true, Spacing = 4.5, Drain = 5.2, DrainR = 2.6, Web = 4.5 });
            AddB(new BuildingDef { Id = "incubator", Faction = I, Role = BuildingRole.Barracks, Cost = 150, Time = 32, Hp = 800, Size = 3, Sight = 6, Trains = new[] { "walker", "leaper", "spitter", "bloater" } });
            AddB(new BuildingDef { Id = "womb", Faction = I, Role = BuildingRole.Factory, Cost = 200, Time = 42, Hp = 1000, Size = 3, Sight = 6, Trains = new[] { "brute", "queen" }, Req = "incubator" });
            AddB(new BuildingDef { Id = "hive", Faction = I, Role = BuildingRole.Air, Cost = 225, Time = 36, Hp = 850, Size = 3, Sight = 7, Trains = new[] { "stinger" }, Req = "womb" });
            AddB(new BuildingDef { Id = "sporetower", Faction = I, Role = BuildingRole.Defense, Cost = 120, Time = 24, Hp = 520, Size = 2, Sight = 8, Weapon = "sporeTower", Req = "incubator" });

            Factions[H] = new FactionDef {
                Hq = "hq", Worker = "engineer", StartWorkers = 3, StartRes = 500, Resource = "virit",
                Builds = new[] { "refinery", "generator", "barracks", "factory", "helipad", "bunker", "purifier", "hq" },
            };
            Factions[I] = new FactionDef {
                Hq = "nest", Worker = "scavenger", StartWorkers = 3, StartExtra = "root", StartRes = 200, Resource = "biomass",
                Builds = new[] { "node", "root", "incubator", "womb", "hive", "sporetower", "nest" },
            };

            Difficulty["easy"] = new DifficultyDef { Think = 2.2, Income = 0.8, MaxWorkers = 12, Wave = 8, WaveGrow = 3, Turrets = 0 };
            Difficulty["normal"] = new DifficultyDef { Think = 1.1, Income = 1.0, MaxWorkers = 16, Wave = 10, WaveGrow = 4, Turrets = 1 };
            Difficulty["hard"] = new DifficultyDef { Think = 0.6, Income = 1.3, MaxWorkers = 20, Wave = 12, WaveGrow = 5, Turrets = 2 };
        }

        public static int SquadOf(string kind) => Units[kind].Squad;
        public static int BatchCost(string kind) => Units[kind].Cost * Units[kind].Squad;
        public static int BatchSupply(string kind) => Units[kind].Supply * Units[kind].Squad;
        public static string FactionId(Faction f) => f == Faction.Humans ? "humans" : "infected";
        public static Faction ParseFaction(string s) => s == "infected" ? Faction.Infected : Faction.Humans;
    }
}
