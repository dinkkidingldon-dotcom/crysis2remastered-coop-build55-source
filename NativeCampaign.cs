// Pinned build9461303 interfaces, called only on the game's main thread.
using System;
using System.Globalization;
using System.Runtime.InteropServices;

static class NativeCampaign
{
    [UnmanagedFunctionPointer(CallingConvention.Winapi)] delegate IntPtr Get(IntPtr self);
    [UnmanagedFunctionPointer(CallingConvention.Winapi)] delegate IntPtr ById(IntPtr self,uint id);
    [UnmanagedFunctionPointer(CallingConvention.Winapi)] delegate IntPtr ByName(IntPtr self,IntPtr name);
    [UnmanagedFunctionPointer(CallingConvention.Winapi)] delegate byte Flag(IntPtr self);
    [UnmanagedFunctionPointer(CallingConvention.Winapi)] delegate float Health(IntPtr self);
    [UnmanagedFunctionPointer(CallingConvention.Winapi)] delegate byte Accessory(IntPtr self,IntPtr cls);
    [StructLayout(LayoutKind.Sequential)] struct Vec3 { public float x,y,z; }
    [UnmanagedFunctionPointer(CallingConvention.Winapi)]
    delegate byte Exit(IntPtr self,[MarshalAs(UnmanagedType.I1)]bool transition,[MarshalAs(UnmanagedType.I1)]bool force,ref Vec3 pos);
    static IntPtr Read(IntPtr self,int offset){return Marshal.ReadIntPtr(self,offset);}
    static T Slot<T>(IntPtr self,int offset) where T:class
    {
        if(self==IntPtr.Zero)throw new InvalidOperationException("Missing native interface");
        return Marshal.GetDelegateForFunctionPointer(Read(Read(self,0),offset),typeof(T)) as T;
    }
    static IntPtr Env {get{return Marshal.ReadIntPtr(new IntPtr(0x14230a470L));}}
    static IntPtr Framework()
    {
        IntPtr game=Read(Env,0x88);return Slot<Get>(game,0x70)(game);
    }
    static IntPtr Actor(uint id)
    {
        IntPtr fw=Framework(),actors=Slot<Get>(fw,0xc8)(fw);
        IntPtr actor=Slot<ById>(actors,0x18)(actors,id);
        if(actor!=IntPtr.Zero && Slot<Flag>(actor,0x228)(actor)==0)return IntPtr.Zero;
        return actor;
    }
    static readonly string[] accessories={"AssaultScope","AY69Ironsight","Detonator","ExtendedClip","FelineIronsight",
        "GaussAttachment","GrenadeLauncher","GrendelIronsight","KVoltIronsight","LaserSight","LightShotgun",
        "MK60Ironsight","PistolLaserSight","Rapid","Reflex","ScarabIronsight","SDMHologram","Silencer","SilencerPistol","Single","SniperScope"};
    static void Unlock(uint id)
    {
        IntPtr actor=Actor(id);if(actor==IntPtr.Zero)return;
        IntPtr inventory=Slot<Get>(actor,0x1d8)(actor);
        if(inventory==IntPtr.Zero || Read(inventory,0).ToInt64()!=0x141af2758L)throw new InvalidOperationException("Unsupported inventory layout");
        // CInventory::AddAccessory, verified against its class-vector and listener updates.
        IntPtr addPtr=new IntPtr(0x1404a92d0L);
        if(Marshal.ReadInt32(addPtr)!=unchecked((int)0x245c8948))throw new InvalidOperationException("Unsupported accessory routine");
        var add=Marshal.GetDelegateForFunctionPointer(addPtr,typeof(Accessory)) as Accessory;
        IntPtr entities=Read(Env,0x98),registry=Slot<Get>(entities,0x38)(entities);
        int changed=0;
        foreach(string name in accessories)
        {
            IntPtr text=Marshal.StringToHGlobalAnsi(name);
            try{
                IntPtr cls=Slot<ByName>(registry,0x18)(registry,text);
                if(cls!=IntPtr.Zero && Slot<Accessory>(inventory,0x198)(inventory,cls)==0)
                {if(add(inventory,cls)!=0)changed++;}
            }finally{Marshal.FreeHGlobal(text);}
        }
        if(changed>0)C.Log("Unlocked compatible accessory pool actor="+id+" added="+changed);
    }
    static void ExitDead(uint id,uint vehicleId)
    {
        IntPtr actor=Actor(id);if(actor==IntPtr.Zero || !(Slot<Health>(actor,0xc8)(actor)<=0))return;
        IntPtr fw=Framework(),vehicles=Slot<Get>(fw,0xf8)(fw);
        IntPtr vehicle=Slot<ById>(vehicles,0x60)(vehicles,vehicleId);if(vehicle==IntPtr.Zero)return;
        IntPtr seat=Slot<ById>(vehicle,0x1b8)(vehicle,id);if(seat==IntPtr.Zero)return;
        Vec3 exit=new Vec3();byte result=Slot<Exit>(seat,0x88)(seat,false,true,ref exit);
        C.Log("Dead passenger forced exit actor="+id+" vehicle="+vehicleId+" result="+result);
    }
    static void FinishEntry(uint id,uint vehicleId)
    {
        IntPtr actor=Actor(id);
        if(actor==IntPtr.Zero || Slot<Flag>(actor,0x230)(actor)==0 || !(Slot<Health>(actor,0xc8)(actor)>0))return;
        IntPtr fw=Framework(),vehicles=Slot<Get>(fw,0xf8)(fw);
        IntPtr vehicle=Slot<ById>(vehicles,0x60)(vehicles,vehicleId);
        if(vehicle==IntPtr.Zero || Slot<Get>(actor,0x2d0)(actor)!=vehicle)return;
        IntPtr seat=Slot<ById>(vehicle,0x1b8)(vehicle,id);
        if(seat==IntPtr.Zero || Read(seat,0).ToInt64()!=0x141adc6b0L)return;
        IntPtr getter=Read(Read(seat,0),0x40);
        if(getter.ToInt64()!=0x140385610L || Marshal.ReadInt32(getter)!=unchecked((int)0x5841b60f))
            throw new InvalidOperationException("Unsupported seat transition layout");
        // Enter has already linked the passenger and called OnActorSitDown. The MP
        // owner can keep eVST_Entering while the server is seated (eVST_None), so
        // OnAction refuses exit/controls. Only finish this stalled local transition.
        if(Slot<Flag>(seat,0x40)(seat)==1){Marshal.WriteByte(seat,0x58,0);C.Log("Finished stalled local vehicle entry actor="+id+" vehicle="+vehicleId);}
    }
    static void PrepareRevive(uint id)
    {
        IntPtr actor=Actor(id);
        if(actor==IntPtr.Zero || Read(actor,0).ToInt64()!=0x141bd90f8L || Marshal.ReadByte(Env,0x1a9)==0)return;
        if(Marshal.ReadInt64(new IntPtr(0x14105f280L))!=0x000100ec81485640L)
            throw new InvalidOperationException("Unsupported player corpse layout");
        // CPlayer::SpawnCorpse (14105f280) consumes this pending-clone bit before
        // Revive. Co-op resurrects the same body, so keep no extra MP respawn corpse.
        byte flags=Marshal.ReadByte(actor,0x28ee);
        if((flags&4)!=0){Marshal.WriteByte(actor,0x28ee,(byte)(flags&~4));C.Log("Suppressed retained player corpse actor="+id);}
    }
    internal static bool Handle(string op,string[] args)
    {
        if(op!="unlock_accessories" && op!="exit_dead_vehicle" && op!="finish_vehicle_entry" && op!="prepare_player_revive")return false;
        uint actor,vehicle;
        // EntityId includes generation/salt bits; a rejoining player can exceed65535.
        if(args.Length!=((op=="unlock_accessories" || op=="prepare_player_revive")?1:2) || !uint.TryParse(args[0],NumberStyles.None,CultureInfo.InvariantCulture,out actor) || actor==0 || actor==uint.MaxValue)
            throw new ArgumentException("Invalid campaign actor");
        if(op=="unlock_accessories")Unlock(actor);
        else if(op=="prepare_player_revive")PrepareRevive(actor);
        else{
            if(!uint.TryParse(args[1],NumberStyles.None,CultureInfo.InvariantCulture,out vehicle) || vehicle==0 || vehicle==uint.MaxValue)throw new ArgumentException("Invalid vehicle");
            if(op=="exit_dead_vehicle")ExitDead(actor,vehicle);else FinishEntry(actor,vehicle);
        }
        return true;
    }
}
