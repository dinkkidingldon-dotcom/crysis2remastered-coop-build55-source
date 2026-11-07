// Guard the three retail main-screen calls that leave CryLobby. A newly created
// embedded host has no CryLobby session, but retail LeaveSession still unloads it.
using System;
using System.Runtime.InteropServices;

static class MenuStartupGuard
{
    static readonly long[] callers={0x141026042L,0x14102681eL,0x14102688fL};
    const long Original=0x14102a690L;
    static IntPtr allocation,flag;
    static bool installed;
    [DllImport("kernel32.dll",SetLastError=true)] static extern bool VirtualProtect(IntPtr address,UIntPtr size,uint protection,out uint old);
    [DllImport("kernel32.dll",SetLastError=true)] static extern IntPtr VirtualAlloc(IntPtr address,UIntPtr size,uint type,uint protection);
    [DllImport("kernel32.dll",SetLastError=true)] static extern bool VirtualFree(IntPtr address,UIntPtr size,uint type);
    [StructLayout(LayoutKind.Sequential)]
    struct MemoryRegion
    {
        internal IntPtr BaseAddress,AllocationBase;
        internal uint AllocationProtect;
        internal ushort PartitionId;
        internal UIntPtr RegionSize;
        internal uint State,Protect,Type;
    }
    [DllImport("kernel32.dll",SetLastError=true)] static extern UIntPtr VirtualQuery(IntPtr address,out MemoryRegion information,UIntPtr length);
    [DllImport("kernel32.dll")] static extern IntPtr GetCurrentProcess();
    [DllImport("kernel32.dll")] static extern bool FlushInstructionCache(IntPtr process,IntPtr address,UIntPtr size);
    internal static void Install()
    {
        if(installed)return;
        if(Marshal.ReadInt32(new IntPtr(Original))!=unchecked((int)0x38ec8348))
            throw new InvalidOperationException("Unsupported main-screen callback");
        foreach(long caller in callers)
            if(Marshal.ReadByte(new IntPtr(caller-5))!=0xe8 || caller+Marshal.ReadInt32(new IntPtr(caller-4))!=Original)
                throw new InvalidOperationException("Unsupported main-screen cancellation callers");
        allocation=AllocateNearCallers();
        if(allocation==IntPtr.Zero)throw new InvalidOperationException("No nearby address for main-screen guard");
        try
        {
        flag=IntPtr.Add(allocation,4096);
        // Leaf thunk: if armed, count and skip this UI-only callback; otherwise
        // tail-jump to the original with the caller's stack and registers intact.
        byte[] code=new byte[31];
        byte[] start={0x48,0xb8};Array.Copy(start,code,2);
        Array.Copy(BitConverter.GetBytes(flag.ToInt64()),0,code,2,8);
        byte[] branch={0x83,0x38,0,0x74,4,0xff,0x40,4,0xc3,0x48,0xb8};
        Array.Copy(branch,0,code,10,branch.Length);
        Array.Copy(BitConverter.GetBytes(Original),0,code,21,8);
        code[29]=0xff;code[30]=0xe0;
        Marshal.Copy(code,0,allocation,code.Length);
        uint old;
        if(!VirtualProtect(allocation,new UIntPtr(4096),0x20,out old))throw new InvalidOperationException("Main-screen guard code protection failed");
        FlushInstructionCache(GetCurrentProcess(),allocation,new UIntPtr(31));
        foreach(long caller in callers)WriteCall(caller,allocation.ToInt64());
        installed=true;
        C.Log("Installed scoped main-screen startup guard at "+allocation.ToString("x"));
        }
        catch
        {
            // Never leave a call pointing to freed memory after partial installation.
            foreach(long caller in callers)
                if(caller+Marshal.ReadInt32(new IntPtr(caller-4))==allocation.ToInt64())WriteCall(caller,Original);
            VirtualFree(allocation,UIntPtr.Zero,0x8000);allocation=flag=IntPtr.Zero;
            throw;
        }
    }
    internal static IntPtr AllocateNearCallers()
    {
        // Keep the original fast path. VirtualAlloc at an occupied address fails
        // rather than replacing the existing region.
        foreach(long region in new[]{0x130000000L,0x150000000L})
        {
            for(int i=0;i<256;i++){
                IntPtr result=VirtualAlloc(new IntPtr(region+i*0x10000L),new UIntPtr(8192),0x3000,4);
                if(result!=IntPtr.Zero)return result;
            }
        }
        // Steam/driver/heap mappings can occupy BOTH preferred ranges. Search
        // MEM_FREE regions throughout the intersection of all rel32 call ranges.
        long lower=0x10000,upper=long.MaxValue;
        foreach(long caller in callers){lower=Math.Max(lower,caller+int.MinValue);upper=Math.Min(upper,caller+int.MaxValue);}
        long cursor=(lower+0xffff)&~0xffffL;
        UIntPtr querySize=new UIntPtr((uint)Marshal.SizeOf(typeof(MemoryRegion)));
        while(cursor<=upper-8191)
        {
            MemoryRegion info;
            if(VirtualQuery(new IntPtr(cursor),out info,querySize)==UIntPtr.Zero)break;
            long next=info.BaseAddress.ToInt64()+(long)info.RegionSize.ToUInt64();
            if(next<=cursor)break;
            if(info.State==0x10000)
            {
                long limit=Math.Min(next,upper+1);
                for(long at=cursor;at<=limit-8192;at+=0x10000){
                    IntPtr result=VirtualAlloc(new IntPtr(at),new UIntPtr(8192),0x3000,4);
                    if(result!=IntPtr.Zero)return result;
                    // A racing allocation may claim this address. Other failures
                    // (e.g. commit exhaustion) will not improve by scanning it all.
                    if(Marshal.GetLastWin32Error()!=487)return IntPtr.Zero;
                }
            }
            cursor=(next+0xffff)&~0xffffL;
        }
        return IntPtr.Zero;
    }
    static void WriteCall(long caller,long target)
    {
        long relative=target-caller;
        if(relative<int.MinValue || relative>int.MaxValue)throw new InvalidOperationException("Main-screen guard target is too far");
        IntPtr address=new IntPtr(caller-5);uint old,ignored;
        if(!VirtualProtect(address,new UIntPtr(5),0x40,out old))throw new InvalidOperationException("Main-screen call protection failed");
        byte[] code=new byte[5];code[0]=0xe8;Array.Copy(BitConverter.GetBytes((int)relative),0,code,1,4);
        Marshal.Copy(code,0,address,5);FlushInstructionCache(GetCurrentProcess(),address,new UIntPtr(5));
        VirtualProtect(address,new UIntPtr(5),old,out ignored);
    }
    internal static void Begin()
    {
        if(!installed)return;
        Marshal.WriteInt32(flag,4,0);Marshal.WriteInt32(flag,0,1);
    }
    internal static void End()
    {
        if(flag==IntPtr.Zero)return;
        Marshal.WriteInt32(flag,0,0);int count=Marshal.ReadInt32(flag,4);Marshal.WriteInt32(flag,4,0);
        if(count>0)C.Log("Suppressed main-menu cancellation during host startup count="+count);
    }
    internal static void Shutdown()
    {
        End();
        if(!installed)return;
        foreach(long caller in callers)
            if(caller+Marshal.ReadInt32(new IntPtr(caller-4))==allocation.ToInt64())WriteCall(caller,Original);
        installed=false;
        C.Log("Removed main-screen startup guard before shutdown");
    }
}
