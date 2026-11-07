// A version-checked IGame::Update wrapper. Keeps the original call and return value,
// then invokes the managed tick on the game thread, including in the main menu.
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;

static class NativeFrame
{
    [UnmanagedFunctionPointer(CallingConvention.Winapi)]
    internal delegate void Tick();
    static Tick callback;
    static Tick shutdownCallback;
    static IntPtr allocation;
    [DllImport("kernel32.dll",SetLastError=true)]
    static extern IntPtr VirtualAlloc(IntPtr address, UIntPtr size, uint type, uint protection);
    [DllImport("kernel32.dll",SetLastError=true)]
    static extern bool VirtualProtect(IntPtr address, UIntPtr size, uint protection, out uint previous);
    [DllImport("kernel32.dll")]
    static extern IntPtr GetCurrentProcess();
    [DllImport("kernel32.dll")]
    static extern bool FlushInstructionCache(IntPtr process, IntPtr address, UIntPtr size);
    [DllImport("kernel32.dll")]
    [return:MarshalAs(UnmanagedType.I1)]
    static extern bool RtlAddFunctionTable(IntPtr table, uint count, ulong baseAddress);

    internal static void Install(IntPtr env, Tick tick, Tick shutdown)
    {
        if (allocation != IntPtr.Zero) return;
        IntPtr game=Marshal.ReadIntPtr(env,0x88);
        IntPtr table=Marshal.ReadIntPtr(game);
        if(table.ToInt64()!=0x141bcbdd8L || Marshal.ReadIntPtr(table,0x28).ToInt64()!=0x140feff00L ||
           Marshal.ReadIntPtr(table,0x20).ToInt64()!=0x140ff2250L)
            throw new InvalidOperationException("Unsupported IGame::Update layout");
        callback=tick;
        shutdownCallback=shutdown;
        List<byte> code=new List<byte>();
        code.AddRange(new byte[]{0x48,0x83,0xec,0x28,0x48,0xb8});
        code.AddRange(BitConverter.GetBytes(0x140feff00L));
        code.AddRange(new byte[]{0xff,0xd0,0x89,0x44,0x24,0x20,0x48,0xb8});
        code.AddRange(BitConverter.GetBytes(Marshal.GetFunctionPointerForDelegate(callback).ToInt64()));
        code.AddRange(new byte[]{0xff,0xd0,0x8b,0x44,0x24,0x20,0x48,0x83,0xc4,0x28,0xc3});
        allocation=VirtualAlloc(IntPtr.Zero,new UIntPtr(4096),0x3000,4);
        if(allocation==IntPtr.Zero)throw new InvalidOperationException("Frame wrapper allocation failed");
        Marshal.Copy(code.ToArray(),0,allocation,code.Count);
        List<byte> stop=new List<byte>(new byte[]{0x48,0x83,0xec,0x28,0x48,0x89,0x4c,0x24,0x20,0x48,0xb8});
        stop.AddRange(BitConverter.GetBytes(Marshal.GetFunctionPointerForDelegate(shutdownCallback).ToInt64()));
        stop.AddRange(new byte[]{0xff,0xd0,0x48,0x8b,0x4c,0x24,0x20,0x48,0xb8});
        stop.AddRange(BitConverter.GetBytes(0x140ff2250L));
        stop.AddRange(new byte[]{0xff,0xd0,0x48,0x83,0xc4,0x28,0xc3});
        Marshal.Copy(stop.ToArray(),0,IntPtr.Add(allocation,0x100),stop.Count);
        // Both wrappers allocate 28 bytes. Keep unwind records for process lifetime.
        Marshal.Copy(new byte[]{1,4,1,0,4,0x42,0,0},0,IntPtr.Add(allocation,0x200),8);
        Marshal.WriteInt32(allocation,0x220,0);
        Marshal.WriteInt32(allocation,0x224,code.Count);
        Marshal.WriteInt32(allocation,0x228,0x200);
        Marshal.WriteInt32(allocation,0x22c,0x100);
        Marshal.WriteInt32(allocation,0x230,0x100+stop.Count);
        Marshal.WriteInt32(allocation,0x234,0x200);
        uint old;
        if(!VirtualProtect(allocation,new UIntPtr(4096),0x20,out old) ||
           !RtlAddFunctionTable(IntPtr.Add(allocation,0x220),2,(ulong)allocation.ToInt64()))
            throw new InvalidOperationException("Frame wrapper initialization failed");
        FlushInstructionCache(GetCurrentProcess(),allocation,new UIntPtr(4096));
        IntPtr slot=IntPtr.Add(table,0x28);
        if(!VirtualProtect(slot,new UIntPtr(8),4,out old))throw new InvalidOperationException("Frame slot is read-only");
        Marshal.WriteIntPtr(slot,allocation);
        uint ignored;
        if(!VirtualProtect(slot,new UIntPtr(8),old,out ignored))throw new InvalidOperationException("Could not restore frame slot protection");
        slot=IntPtr.Add(table,0x20);
        if(!VirtualProtect(slot,new UIntPtr(8),4,out old))throw new InvalidOperationException("Shutdown slot is read-only");
        Marshal.WriteIntPtr(slot,IntPtr.Add(allocation,0x100));
        if(!VirtualProtect(slot,new UIntPtr(8),old,out ignored))throw new InvalidOperationException("Could not restore shutdown slot protection");
    }
}
