// Remastered ships campaign weapon banks. The retail entity sound proxy still
// rewrites sounds/w_* into *_mp when the framework is networked, after XML lookup.
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;

static class NativeWeaponAudio
{
    [UnmanagedFunctionPointer(CallingConvention.Winapi)]
    delegate void MapName(IntPtr self,IntPtr source,IntPtr destination,UIntPtr capacity);
    [DllImport("kernel32.dll",SetLastError=true)] static extern bool VirtualProtect(IntPtr address,UIntPtr size,uint protection,out uint old);
    static MapName original,hook;
    static IntPtr slot,entry;
    static readonly HashSet<string> logged=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
    internal static void Install(IntPtr env)
    {
        IntPtr sound=Marshal.ReadIntPtr(env,0xa8);
        if(sound==IntPtr.Zero){C.Log("Weapon audio: no sound backend");return;}
        slot=IntPtr.Add(Marshal.ReadIntPtr(sound),0x98);entry=Marshal.ReadIntPtr(slot);
        if(entry.ToInt64()!=0x140c148c0L){C.Log("Weapon audio: bank mapper unavailable for this backend");slot=IntPtr.Zero;return;}
        original=Marshal.GetDelegateForFunctionPointer(entry,typeof(MapName)) as MapName;
        hook=Map;
        Write(Marshal.GetFunctionPointerForDelegate(hook));
        C.Log("Installed campaign weapon audio bank mapper");
    }
    static void Write(IntPtr value)
    {
        uint old,ignored;
        if(!VirtualProtect(slot,new UIntPtr(8),4,out old))throw new InvalidOperationException("Weapon audio mapper protection failed");
        Marshal.WriteIntPtr(slot,value);VirtualProtect(slot,new UIntPtr(8),old,out ignored);
    }
    static void Map(IntPtr self,IntPtr source,IntPtr destination,UIntPtr capacity)
    {
        try
        {
            string name=Marshal.PtrToStringAnsi(source);
            if(name!=null && name.StartsWith("sounds/w_",StringComparison.OrdinalIgnoreCase))
            {
                ulong size=capacity.ToUInt64();
                if(size==0 || size>1048576){original(self,source,destination,capacity);return;}
                // Copy raw bytes, including the terminator, to preserve the game's
                // encoding and bounded C-string behaviour. No global mode toggles.
                int length=0,max=(int)size-1;
                while(length<max && Marshal.ReadByte(source,length)!=0)length++;
                byte[] bytes=new byte[length+1];if(length>0)Marshal.Copy(source,bytes,0,length);
                Marshal.Copy(bytes,0,destination,bytes.Length);
                int colon=name.IndexOf(':');string bank=colon<0?name:name.Substring(0,colon);
                bool first;lock(logged){first=logged.Add(bank);}
                if(first)C.Log("Weapon audio uses campaign bank: "+bank);
                return;
            }
        }
        catch(Exception ex){C.Log("Weapon audio mapper: "+ex.Message);}
        original(self,source,destination,capacity);
    }
    internal static void Shutdown()
    {
        if(hook!=null && slot!=IntPtr.Zero && Marshal.ReadIntPtr(slot)==Marshal.GetFunctionPointerForDelegate(hook))Write(entry);
    }
}
