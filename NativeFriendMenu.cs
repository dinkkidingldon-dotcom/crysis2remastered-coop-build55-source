// Redraw only the open friend-list screen after its localization data changes.
using System;
using System.Runtime.InteropServices;
static class NativeFriendMenu
{
    [UnmanagedFunctionPointer(CallingConvention.Winapi)] delegate void ShowScreen(IntPtr menu,int index,byte animate);
    static bool warned;
    internal static bool Refresh()
    {
        try{
            IntPtr game=Marshal.ReadIntPtr(new IntPtr(0x142415338L));
            if(game==IntPtr.Zero)return false;
            IntPtr menu=Marshal.ReadIntPtr(game,0xc8);
            if(menu==IntPtr.Zero || Marshal.ReadIntPtr(menu).ToInt64()!=0x141bd3b78L || Marshal.ReadInt32(menu,0xa54)!=2 || Marshal.ReadIntPtr(menu,0x9e0)==IntPtr.Zero)return false;
            int index=Marshal.ReadInt32(menu,0xa40);
            IntPtr start=Marshal.ReadIntPtr(menu,0xa0),end=Marshal.ReadIntPtr(menu,0xa8);
            long length=end.ToInt64()-start.ToInt64();
            if(index<0 || length<=0 || length%8!=0 || length>8192 || index>=length/8)return false;
            IntPtr screen=Marshal.ReadIntPtr(start,index*8);
            if(screen==IntPtr.Zero)return false;
            string name=Marshal.PtrToStringAnsi(Marshal.ReadIntPtr(screen,0x4d0));
            if(name!="coop_join_a" && name!="coop_join_b")return false;
            IntPtr function=new IntPtr(0x141025d10L);
            if(Marshal.ReadInt64(function)!=unchecked((long)0x83485610245c8948UL))throw new InvalidOperationException("Unsupported friend-screen render layout");
            var show=Marshal.GetDelegateForFunctionPointer(function,typeof(ShowScreen)) as ShowScreen;
            show(menu,index,0);
            C.Log("Redrew visible friend list "+name);return true;
        }catch(Exception ex){if(!warned){warned=true;C.Log("Friend list redraw: "+ex.Message);}return false;}
    }
}
