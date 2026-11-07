// Pinned build 9461303: use the server's existing network context for a map change.
using System;
using System.IO;
using System.Runtime.InteropServices;

static class NativeTransition
{
    [UnmanagedFunctionPointer(CallingConvention.Winapi)]
    delegate byte ChangeContext(IntPtr framework,IntPtr parameters);
    [UnmanagedFunctionPointer(CallingConvention.Winapi)]
    delegate void ClearMenu(IntPtr self,IntPtr next,int count,byte release,byte unpause,byte silent);
#if C2R_INPUT_TEST
    [UnmanagedFunctionPointer(CallingConvention.Winapi)] delegate void LoadingError(IntPtr self,IntPtr info,IntPtr text);
#endif
    [UnmanagedFunctionPointer(CallingConvention.Winapi)] delegate IntPtr LoadLevel(IntPtr self,IntPtr name);
    [UnmanagedFunctionPointer(CallingConvention.Winapi)] delegate void UnloadLevel(IntPtr self);
    [UnmanagedFunctionPointer(CallingConvention.Winapi)] delegate void PrepareLevel(IntPtr self,IntPtr name);
    [UnmanagedFunctionPointer(CallingConvention.Winapi)] delegate int ResetEntities(IntPtr task);
    [UnmanagedFunctionPointer(CallingConvention.Winapi)] delegate void ClearCache(IntPtr cache);
#if C2R_INPUT_TEST
    static LoadingError originalError,errorHook;
#endif
    static LoadLevel originalLoad,loadHook;
    static PrepareLevel originalPrepare,prepareHook;
    static string preparedLevel;
    static bool warehouseEffectsFallback;
    [DllImport("kernel32.dll",SetLastError=true)] static extern bool VirtualProtect(IntPtr address,UIntPtr size,uint protection,out uint old);
    internal static void Install()
    {
        if(loadHook!=null)return;
        IntPtr framework=Marshal.ReadIntPtr(new IntPtr(0x14232adb8L));
        IntPtr levels=Marshal.ReadIntPtr(framework,0x4d8),table=Marshal.ReadIntPtr(levels);
        if(table.ToInt64()!=0x141ae5110L || Marshal.ReadIntPtr(table,0x78).ToInt64()!=0x140401560L ||
           Marshal.ReadIntPtr(table,0x80).ToInt64()!=0x140403840L || Marshal.ReadIntPtr(table,0x98).ToInt64()!=0x140402970L ||
           Marshal.ReadInt64(new IntPtr(0x14055f600L))!=unchecked((long)0x28ec834857415540UL) ||
           Marshal.ReadInt64(new IntPtr(0x14102c360L))!=unchecked((long)0x6c894808245c8948UL))
            throw new InvalidOperationException("Unsupported level transition layout");
        IntPtr slot;uint old,ignored;
#if C2R_INPUT_TEST
        originalError=Marshal.GetDelegateForFunctionPointer(Marshal.ReadIntPtr(table,0x20),typeof(LoadingError)) as LoadingError;
        errorHook=delegate(IntPtr self,IntPtr info,IntPtr text){C.Log("LEVEL ERROR "+Marshal.PtrToStringAnsi(text));originalError(self,info,text);};
        slot=IntPtr.Add(table,0x20);
        if(!VirtualProtect(slot,new UIntPtr(8),4,out old))throw new InvalidOperationException("Level diagnostic hook failed");
        Marshal.WriteIntPtr(slot,Marshal.GetFunctionPointerForDelegate(errorHook));VirtualProtect(slot,new UIntPtr(8),old,out ignored);
#endif
        originalLoad=Marshal.GetDelegateForFunctionPointer(Marshal.ReadIntPtr(table,0x78),typeof(LoadLevel)) as LoadLevel;
        loadHook=delegate(IntPtr self,IntPtr name){
            string level=Marshal.PtrToStringAnsi(name);
            if(IsNetworkGame() && (Marshal.ReadIntPtr(self,0x38)!=IntPtr.Zero || !string.Equals(level,preparedLevel,StringComparison.OrdinalIgnoreCase))){
                CleanupScene(self,table);originalPrepare(self,name);preparedLevel=level;
            }
            IntPtr loaded = originalLoad(self,name);
            UpdateWarehouseEffects(loaded == IntPtr.Zero ? null : level);
            return loaded;
        };
        slot=IntPtr.Add(table,0x78);
        if(!VirtualProtect(slot,new UIntPtr(8),4,out old))throw new InvalidOperationException("Level load hook failed");
        Marshal.WriteIntPtr(slot,Marshal.GetFunctionPointerForDelegate(loadHook));VirtualProtect(slot,new UIntPtr(8),old,out ignored);
        originalPrepare=Marshal.GetDelegateForFunctionPointer(Marshal.ReadIntPtr(table,0x98),typeof(PrepareLevel)) as PrepareLevel;
        prepareHook=delegate(IntPtr self,IntPtr name){
            // Clear borrowed game-cache references while the old entities still live.
            // Entity teardown must wait for the network's context-loading barrier.
            if(IsNetworkGame() && Marshal.ReadIntPtr(self,0x38)!=IntPtr.Zero)ClearGameCache();
            originalPrepare(self,name);preparedLevel=Marshal.PtrToStringAnsi(name);
        };
        slot=IntPtr.Add(table,0x98);
        if(!VirtualProtect(slot,new UIntPtr(8),4,out old))throw new InvalidOperationException("Level prepare hook failed");
        Marshal.WriteIntPtr(slot,Marshal.GetFunctionPointerForDelegate(prepareHook));VirtualProtect(slot,new UIntPtr(8),old,out ignored);
    }
    static bool IsNetworkGame()
    {
        IntPtr env=Marshal.ReadIntPtr(new IntPtr(0x14230a470L));
        return env!=IntPtr.Zero && Marshal.ReadByte(env,0x1a9)!=0;
    }
    static bool IsRemoteClient()
    {
        IntPtr env = Marshal.ReadIntPtr(new IntPtr(0x14230a470L));
        return env != IntPtr.Zero && Marshal.ReadByte(env, 0x1a9) != 0 && Marshal.ReadByte(env, 0x1a8) == 0;
    }
    static void UpdateWarehouseEffects(string level)
    {
        try
        {
            if (!IsRemoteClient() || !string.Equals(Path.GetFileName(level), "Warehouse", StringComparison.OrdinalIgnoreCase))
            {
                RestoreWarehouseEffects();
                return;
            }
            if (C.VariableText("sv_gamerules") != "SinglePlayer" || C.VariableInt("r_MotionBlurDOFVersion") != 1)
                return;

            // Warehouse's CryEngine 5.6 depth of field path outputs a black
            // scene on remote clients. The original path renders the scene
            // while keeping depth of field and motion blur available.
            C.SetWarehouseEffectsVersion(0);
            warehouseEffectsFallback = true;
            C.Log("Warehouse client: using original motion blur and depth of field");
        }
        catch (Exception ex) { C.Log("Warehouse renderer setup: " + ex.Message); }
    }
    internal static void RestoreEffectsAfterDisconnect()
    {
        if (!warehouseEffectsFallback) return;
        IntPtr framework = Marshal.ReadIntPtr(new IntPtr(0x14232adb8L));
        if (!IsRemoteClient() || framework == IntPtr.Zero || Marshal.ReadIntPtr(framework, 0x50) == IntPtr.Zero)
            RestoreWarehouseEffects();
    }
    internal static void RestoreWarehouseEffects()
    {
        if (!warehouseEffectsFallback) return;
        warehouseEffectsFallback = false;
        try
        {
            if (C.VariableInt("r_MotionBlurDOFVersion") == 0) C.SetWarehouseEffectsVersion(1);
            C.Log("Warehouse client: restored motion blur and depth of field version");
        }
        catch (Exception ex) { C.Log("Warehouse renderer restore: " + ex.Message); }
    }
    internal static void LeaveFrontendForSession()
    {
        // Retire the active front end before map changes gEnv->bMultiplayer.
        // Otherwise PrepareNextLevel refreshes the SP menu and its main-screen
        // callback calls LeaveGameSession on the new, nonblocking game context.
        IntPtr game=Marshal.ReadIntPtr(new IntPtr(0x142415338L));
        IntPtr menu=game==IntPtr.Zero?IntPtr.Zero:Marshal.ReadIntPtr(game,0xc8);
        if(menu==IntPtr.Zero || Marshal.ReadInt32(menu,0xa54)==0)return;
        IntPtr function=new IntPtr(0x141019010L);
        if(Marshal.ReadIntPtr(menu).ToInt64()!=0x141bd3b78L ||
           Marshal.ReadInt64(function)!=unchecked((long)0x44894420244c8844UL))
            throw new InvalidOperationException("Unsupported front-end handoff layout");
        C.Log("Closing active front end before session startup");
        var clear=Marshal.GetDelegateForFunctionPointer(function,typeof(ClearMenu)) as ClearMenu;
        clear(menu,IntPtr.Zero,0,1,1,0);
    }
    internal static bool HasServerContext()
    {
        IntPtr framework=Marshal.ReadIntPtr(new IntPtr(0x14232adb8L));
        IntPtr action=framework==IntPtr.Zero?IntPtr.Zero:Marshal.ReadIntPtr(framework,0x50);
        return action!=IntPtr.Zero && Marshal.ReadIntPtr(action,0x40)!=IntPtr.Zero;
    }
    static void CleanupScene(IntPtr self,IntPtr table)
    {
            if(IsNetworkGame() && Marshal.ReadIntPtr(self,0x38)!=IntPtr.Zero){
                C.Log("Unloading previous scene at native LoadLevel barrier");
                ClearGameCache();
                // The level destructor releases character assets. Delete the old entities
                // through the engine's context task before releasing those assets.
                IntPtr task=Marshal.AllocHGlobal(16);
                try{
                    Marshal.WriteInt64(task,0,0);Marshal.WriteInt64(task,8,0);
                    var reset=Marshal.GetDelegateForFunctionPointer(new IntPtr(0x14055f600L),typeof(ResetEntities)) as ResetEntities;
                    reset(task);
                }finally{Marshal.FreeHGlobal(task);}
                var unload=Marshal.GetDelegateForFunctionPointer(Marshal.ReadIntPtr(table,0x80),typeof(UnloadLevel)) as UnloadLevel;
                unload(self);
                MarkLogBoundary();
            }
    }
    internal static void MarkLogBoundary()
    {
        try{File.WriteAllText(Path.Combine(C.Root,"coop_level_log_start.txt"),new FileInfo(Path.Combine(C.Root,"Game.log")).Length.ToString());}
        catch(IOException ex){C.Log("Level log boundary: "+ex.Message);}
    }
    static void ClearGameCache()
    {
        IntPtr game=Marshal.ReadIntPtr(Marshal.ReadIntPtr(new IntPtr(0x14230a470L)),0x88);
        IntPtr cache=Marshal.ReadIntPtr(game,0x38);
        if(cache!=IntPtr.Zero){
            var clear=Marshal.GetDelegateForFunctionPointer(new IntPtr(0x14102c360L),typeof(ClearCache)) as ClearCache;
            clear(cache);
        }
    }
    internal static bool Change(string level)
    {
        IntPtr env=Marshal.ReadIntPtr(new IntPtr(0x14230a470L));
        if(env==IntPtr.Zero || Marshal.ReadByte(env,0x1a8)==0)
            throw new InvalidOperationException("Only the current server can change levels");
        IntPtr framework=Marshal.ReadIntPtr(new IntPtr(0x14232adb8L));
        if(framework==IntPtr.Zero || Marshal.ReadIntPtr(framework,0x50)==IntPtr.Zero)
            throw new InvalidOperationException("No running game context");
        IntPtr function=new IntPtr(0x14032d1b0L);
        if(Marshal.ReadInt64(function)!=unchecked((long)0x50498b4828ec8348UL))
            throw new InvalidOperationException("Unsupported ChangeGameContext routine");
        // SGameContextParams: level, rules, demo recorder, demo playback.
        IntPtr map=Marshal.StringToHGlobalAnsi(level),rules=Marshal.StringToHGlobalAnsi("SinglePlayer");
        IntPtr parameters=Marshal.AllocHGlobal(32);
        try
        {
            Marshal.WriteIntPtr(parameters,0,map);Marshal.WriteIntPtr(parameters,8,rules);
            Marshal.WriteIntPtr(parameters,16,IntPtr.Zero);Marshal.WriteIntPtr(parameters,24,IntPtr.Zero);
            var change=Marshal.GetDelegateForFunctionPointer(function,typeof(ChangeContext)) as ChangeContext;
            bool result=change(framework,parameters)!=0;
            C.Log("Native ChangeGameContext level="+level+" accepted="+result);
            if(result){IntPtr levels=Marshal.ReadIntPtr(framework,0x4d8);prepareHook(levels,map);}
            return result;
        }
        finally{Marshal.FreeHGlobal(parameters);Marshal.FreeHGlobal(rules);Marshal.FreeHGlobal(map);}
    }
}
