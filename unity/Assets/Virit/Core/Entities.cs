// Everything the simulation moves, builds, kills and leaves behind.
using System.Collections.Generic;

namespace Virit.Core
{
    public enum EntityType { Unit, Building, Corpse, Field }
    public enum OrderType { Move, AMove, Attack, Harvest, Collect, Build }
    public enum Phase { Go, Mine, Return, Unload }

    public abstract class Entity
    {
        public int Id;
        public EntityType Type;
        public string Kind;
        public int Owner;
        public double X, Y, Radius;
        public bool Dead;
        // flight height in tiles, 0 on the ground
        public virtual double Air => 0;
    }

    // a unit or a building: has hit points and may carry a weapon
    public abstract class Actor : Entity
    {
        public double Hp, MaxHp;
        public WeaponDef Weapon;
        public string WeaponName;
        public double Turret, Cd, ScanT, Anim;
        public double LastHit = -99;
        public Actor Target;
    }

    public sealed class Order
    {
        public OrderType Type;
        public double X, Y;               // move, amove
        public Actor Target;              // attack
        public int Field = -1, Tile = -1; // harvest
        public Phase Phase;
        public double T;
        public Building Dock;
        public Corpse Corpse;             // collect
        public double LastX, LastY;
        public Building B;                // build
        public Order Clone() => (Order)MemberwiseClone();
    }

    public sealed class Unit : Actor
    {
        public readonly UnitDef Def;
        public double Vx, Vy, Angle, Speed;
        public Order Order, Resume;
        public List<P2> Path;
        public int Pi;
        public P2? Dest;
        public double Near;
        public bool PathPending, Arrived, Chased;
        public double RetryT, RepathT;
        public double Carry, CarryCorpse, IdleT;
        public double ProgT, LastX, LastY;
        public int StuckN;
        public double SlowT, PanicT, LeapCd, LeapT, CloudCd = 8;
        public P2 Home;
        public double Working, Firing;
        public int Squad;
        public bool Exploded;
        public override double Air => Def.Air;

        public Unit(World world, string kind, int owner, double x, double y)
        {
            Id = world.NextId++;
            Type = EntityType.Unit;
            Kind = kind;
            Def = Config.Units[kind];
            Owner = owner;
            X = x; Y = y;
            Angle = System.Math.PI / 2;
            Turret = Angle;
            MaxHp = Def.Hp;
            Hp = MaxHp;
            Radius = Def.Radius * Config.TILE;
            Speed = Def.Speed * Config.TILE;
            Weapon = Def.WeaponDef;
            WeaponName = Def.Weapon;
            Cd = world.Rand.Next() * 0.4;
            ScanT = world.Rand.Next() * 0.3;
            LastX = x; LastY = y;
            Home = new P2(x, y);
            Anim = world.Rand.Next() * 10;
        }
    }

    public sealed class TrainItem
    {
        public string Kind;
        public double T;
        public bool Started;
    }

    public sealed class Rally
    {
        public double X, Y;
        public Entity Target;
    }

    public sealed class Building : Actor
    {
        public readonly BuildingDef Def;
        public int Tx, Ty, Size;
        public bool Built;
        public double Progress;
        public readonly List<TrainItem> Queue = new List<TrainItem>();
        public Rally Rally;
        public double WebR, DrainT = 1;
        public bool Seen, Blocked;

        public Building(World world, string kind, int owner, int tx, int ty, bool built)
        {
            Id = world.NextId++;
            Type = EntityType.Building;
            Kind = kind;
            Def = Config.Buildings[kind];
            Owner = owner;
            Tx = tx; Ty = ty;
            Size = Def.Size;
            X = (tx + Size / 2.0) * Config.TILE;
            Y = (ty + Size / 2.0) * Config.TILE;
            Radius = Size * Config.TILE * 0.42;
            MaxHp = Def.Hp;
            Hp = built ? MaxHp : MaxHp * 0.1;
            Built = built;
            Progress = built ? 1 : 0;
            Weapon = Def.WeaponDef;
            WeaponName = Def.Weapon;
            Turret = System.Math.PI / 2;
            Anim = world.Rand.Next() * 10;
        }
    }

    public sealed class Corpse : Entity
    {
        public bool Human;
        public double Angle, Life, Rise;

        public Corpse(World world, Unit u)
        {
            Id = world.NextId++;
            Type = EntityType.Corpse;
            X = u.X; Y = u.Y;
            Kind = u.Kind;
            Owner = u.Owner;
            Human = u.Def.Human;
            Angle = u.Angle + (world.Rand.Next() - 0.5);
            Life = Econ.CorpseLife;
            Radius = u.Radius;
        }
    }

    // what a tap on a green zone selects or targets (Id is the zone's id)
    public sealed class FieldTarget : Entity
    {
        public int Tile;
        public double Amount, Max;
    }

    public sealed class Projectile
    {
        public WeaponKind Kind;
        public WeaponDef W;
        public string WName;
        public int Owner;
        public Actor Target;
        public double X, Y, Sx, Sy, Tx, Ty, T, Dur, H, A, Sa, Ta;
    }

    public sealed class Cloud
    {
        public double X, Y, R, T, Tick;
        public int Owner;
    }

    public sealed class PlayerStats
    {
        public int Built, Lost, Kills, Raised, BuildingsLost;
        public double Mined;
    }

    public sealed class Player
    {
        public int Id;
        public Faction Faction;
        public int ColorIdx;
        public SlotColor Color;
        public double Res;
        public int SupplyUsed, SupplyCap;
        public bool Alive = true;
        public string Ai;
        public double Income;
        public StartPos Start;
        public readonly PlayerStats Stats = new PlayerStats();
        public double AlertT = -99, NoteT = -99;
    }

    // Something the renderer, the sound or the HUD may want to show. Fields a type does not use stay 0.
    public sealed class GameEvent
    {
        public string Type;
        public int Owner = -1, Id, Size, Tx, Ty;
        public string Kind, W, Msg;
        public double X, Y, ToX, ToY, A, H, Th, R, Air, Amount;
        public bool Vehicle;
    }

    public sealed class PlayerOptions
    {
        public Faction Faction;
        public string Ai;  // difficulty for a computer player, null for a human
        public int? Color;
    }

    public sealed class WorldOptions
    {
        public uint Seed = 1;
        public int Size = 64;
        public double Rich = 1;
        public string Land = "hills";
        public int Viewer = 0;
        public List<PlayerOptions> Players = new List<PlayerOptions>();
    }
}
