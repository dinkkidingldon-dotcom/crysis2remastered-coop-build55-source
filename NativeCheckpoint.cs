// Pinned Steam9461303 world serialization. Every operation runs on the game thread.
using System;
using System.Text.RegularExpressions;
using System.Runtime.InteropServices;

static class NativeCheckpoint
{
    [UnmanagedFunctionPointer(CallingConvention.Winapi)] delegate byte SaveGame(IntPtr fw,IntPtr name,byte quick,byte immediate,int reason,byte ignoreDelay,IntPtr checkpoint);
    [UnmanagedFunctionPointer(CallingConvention.Winapi)] delegate byte LoadGame(IntPtr fw,IntPtr name,byte quick,byte ignoreDelay);
    [UnmanagedFunctionPointer(CallingConvention.Winapi)] delegate void AllowSave(IntPtr fw,byte allowed);
    [UnmanagedFunctionPointer(CallingConvention.Winapi)] delegate void SetMaxPlayers(IntPtr server,int count);
    [UnmanagedFunctionPointer(CallingConvention.Winapi)] delegate void SyncNetwork(IntPtr network,int phase);
    [UnmanagedFunctionPointer(CallingConvention.Winapi)] delegate void RemoveObject(IntPtr context,uint id);
    static RemoveObject originalRemove,removeHook;
    static IntPtr remapCode;
    static bool completing;
    static int staleRemovals;
    static IntPtr Env {get{return Marshal.ReadIntPtr(new IntPtr(0x14230a470L));}}
    static IntPtr Framework {get{return Marshal.ReadIntPtr(new IntPtr(0x14232adb8L));}}
    [DllImport("kernel32.dll",SetLastError=true)] static extern bool VirtualProtect(IntPtr address,UIntPtr size,uint protection,out uint old);
    [DllImport("kernel32.dll")] static extern IntPtr GetCurrentProcess();
    [DllImport("kernel32.dll")] static extern bool FlushInstructionCache(IntPtr process,IntPtr address,UIntPtr size);
    static byte[] Bytes(string hex){byte[] value=new byte[hex.Length/2];for(int i=0;i<value.Length;i++)value[i]=Convert.ToByte(hex.Substring(i*2,2),16);return value;}
    static void Require(long address,byte[] expected)
    {
        for(int i=0;i<expected.Length;i++)if(Marshal.ReadByte(new IntPtr(address),i)!=expected[i])
            throw new InvalidOperationException("Unsupported checkpoint layout at "+address.ToString("x"));
    }
    static void Write(long address,byte[] value)
    {
        IntPtr at=new IntPtr(address);uint old,ignored;
        if(!VirtualProtect(at,new UIntPtr((uint)value.Length),0x40,out old))throw new InvalidOperationException("Checkpoint code protection failed");
        try{Marshal.Copy(value,0,at,value.Length);FlushInstructionCache(GetCurrentProcess(),at,new UIntPtr((uint)value.Length));}
        finally{VirtualProtect(at,new UIntPtr((uint)value.Length),old,out ignored);}
    }
    sealed class CodeScope:IDisposable
    {
        readonly long address;readonly byte[] original;
        internal CodeScope(long address,string old,byte[] value){this.address=address;original=Bytes(old);if(original.Length!=value.Length)throw new ArgumentException("Patch size");Require(address,original);Write(address,value);}
        public void Dispose(){Write(address,original);}
    }
    static void ValidName(string name)
    {
        if(!Regex.IsMatch(name??"","^coop_checkpoint_[1-3]_[a-f0-9]{16}\\.CSF$"))throw new ArgumentException("Invalid checkpoint filename");
    }
    static void Install()
    {
        Require(0x14033b960L,Bytes("889134070000c3"));
        if(removeHook!=null)return;
        IntPtr slot=new IntPtr(0x141af0a60L);
        if(Marshal.ReadIntPtr(slot).ToInt64()!=0x14048e2b0L)throw new InvalidOperationException("Unsupported queued entity removal callback");
        originalRemove=Marshal.GetDelegateForFunctionPointer(Marshal.ReadIntPtr(slot),typeof(RemoveObject)) as RemoveObject;
        removeHook=delegate(IntPtr context,uint id){
            // LoadGame recreates saved IDs before NET_TO_GAME has delivered the
            // old world's delete notifications. Only the explicit completion
            // barrier consumes these stale callbacks; ordinary removals stay native.
            if(completing){staleRemovals++;return;}
            originalRemove(context,id);
        };
        Write(slot.ToInt64(),BitConverter.GetBytes(Marshal.GetFunctionPointerForDelegate(removeHook).ToInt64()));
    }
    static void PrepareRemap()
    {
        if(remapCode!=IntPtr.Zero)return;
        byte[] code=Bytes("4883ec38ff505048894424204885c00f84b70000004181fe008000000f82aa00000049837f24000f859f000000488b053c945d0180b8a9010000000f848b000000488b4c2420488b01ff5018488bc8488b00ff50108138566568690f856b000000817804636c65530f855e000000817808656174530f855100000081780c657269610f85440000008178106c697a650f8537000000807814720f852d000000498b57dc4533c0468a0c00463a0c020f85110000004584c90f840f00000049ffc0e9e1ffffff33c0e905000000488b442420498d4f244883c438c3");
        IntPtr memory=MenuStartupGuard.AllocateNearCallers();
        if(memory==IntPtr.Zero)throw new InvalidOperationException("No nearby checkpoint helper memory");
        int rip=0;while(rip<code.Length-7 && !(code[rip]==0x48 && code[rip+1]==0x8b && code[rip+2]==5))rip++;
        if(rip>=code.Length-7)throw new InvalidOperationException("Invalid checkpoint helper relocation");
        int relative=checked((int)(0x14230a470L-(memory.ToInt64()+rip+7)));
        checked{int unused=(int)(memory.ToInt64()-0x1403d6209L);}
        Array.Copy(BitConverter.GetBytes(relative),0,code,rip+3,4);Marshal.Copy(code,0,memory,code.Length);
        uint ignored;if(!VirtualProtect(memory,new UIntPtr(4096),0x20,out ignored))throw new InvalidOperationException("Checkpoint helper protection failed");
        FlushInstructionCache(GetCurrentProcess(),memory,new UIntPtr((uint)code.Length));remapCode=memory;
    }
    internal static bool Save(string name)
    {
        ValidName(name);
        if(Marshal.ReadByte(Env,0x1a8)==0 || !NativeTransition.HasServerContext())throw new InvalidOperationException("Only the active host can save");
        Install();IntPtr fw=Framework,text=Marshal.StringToHGlobalAnsi(name);
        byte allowed=Marshal.ReadByte(fw,0x734);
        var allow=Marshal.GetDelegateForFunctionPointer(new IntPtr(0x14033b960L),typeof(AllowSave)) as AllowSave;
        try{
            using(var gate=new CodeScope(0x14032db2fL,"80b8a901000000752d",Bytes("80b8a801000000742d"))){
                // Campaign graphs disable automatic checkpoints independently of
                // death/cutscene checks. Enable only this explicit manual operation.
                allow(fw,1);
                var save=Marshal.GetDelegateForFunctionPointer(new IntPtr(0x14032da80L),typeof(SaveGame)) as SaveGame;
                bool result=save(fw,text,0,1,0,1,IntPtr.Zero)!=0;C.Log("Native host checkpoint save accepted="+result);return result;
            }
        }finally{allow(fw,allowed);Marshal.FreeHGlobal(text);}
    }
    internal static bool Load(string name)
    {
        ValidName(name);
        if(Marshal.ReadByte(Env,0x1a9)!=0 || Marshal.ReadIntPtr(Framework,0x50)!=IntPtr.Zero)
            throw new InvalidOperationException("Checkpoint loading requires the old context to finish disconnecting");
        Install();PrepareRemap();Require(0x14032df76L,Bytes("756b"));
        byte[] hook=Bytes("e8000000009090");Array.Copy(BitConverter.GetBytes(checked((int)(remapCode.ToInt64()-0x1403d6209L))),0,hook,1,4);
        IntPtr namePointer=Marshal.StringToHGlobalAnsi(name);bool result;
        try{
            using(var count=new CodeScope(0x14032e0e7L,"c744245401000000",Bytes("c744245404000000")))
            using(var flags=new CodeScope(0x1403d592eL,"834b1850",Bytes("834b1810")))
            using(var remap=new CodeScope(0x1403d6204L,"ff5050498d4f24",hook)){
                var load=Marshal.GetDelegateForFunctionPointer(new IntPtr(0x14032df10L),typeof(LoadGame)) as LoadGame;
                result=load(Framework,namePointer,0,1)!=0;
            }
            if(!result)return false;
            IntPtr action=Marshal.ReadIntPtr(Framework,0x50),server=Marshal.ReadIntPtr(action,0x50);
            if(server==IntPtr.Zero || Marshal.ReadIntPtr(server).ToInt64()!=0x141ae13e0L)throw new InvalidOperationException("Unsupported restored server nub");
            // The stock loader forces this value to1 near its end, independently
            // of sv_maxplayers and the context startup parameters.
            var max=Marshal.GetDelegateForFunctionPointer(new IntPtr(0x1403d91f0L),typeof(SetMaxPlayers)) as SetMaxPlayers;max(server,4);
            staleRemovals=0;completing=true;
            try{
                IntPtr network=Marshal.ReadIntPtr(Env,0x10);
                var sync=Marshal.GetDelegateForFunctionPointer(Marshal.ReadIntPtr(Marshal.ReadIntPtr(network),0x88),typeof(SyncNetwork)) as SyncNetwork;
                sync(network,0);sync(network,1);
            }finally{completing=false;}
            C.Log("Native host checkpoint loaded; stale removals="+staleRemovals+" maxPlayers=4");return true;
        }finally{Marshal.FreeHGlobal(namePointer);}
    }
    internal static void Shutdown()
    {
        completing=false;
        if(removeHook==null)return;
        IntPtr slot=new IntPtr(0x141af0a60L);
        if(Marshal.ReadIntPtr(slot)==Marshal.GetFunctionPointerForDelegate(removeHook))Write(slot.ToInt64(),BitConverter.GetBytes(0x14048e2b0L));
    }
}
