// In-process co-op entry point for the pinned Steam build. No child process or UI.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text.RegularExpressions;

public static class C
{
    static bool ready;
    static IntPtr console;
    static Execute execute;
    static Command callback;
    static readonly List<IntPtr> strings = new List<IntPtr>();
    static string root;
    static bool inTick;
    static long nextTick;
    static bool frameSeen;

    [UnmanagedFunctionPointer(CallingConvention.Winapi)]
    delegate void Command(IntPtr args);
    [UnmanagedFunctionPointer(CallingConvention.Winapi)]
    delegate void AddCommand(IntPtr self, IntPtr name, Command command, int flags, IntPtr help);
    [UnmanagedFunctionPointer(CallingConvention.Winapi)]
    delegate void Execute(IntPtr self, IntPtr text, [MarshalAs(UnmanagedType.I1)] bool silent,
                         [MarshalAs(UnmanagedType.I1)] bool defer);
    [UnmanagedFunctionPointer(CallingConvention.Winapi)]
    delegate int ArgCount(IntPtr self);
    [UnmanagedFunctionPointer(CallingConvention.Winapi)]
    delegate IntPtr Arg(IntPtr self, int index);
    [UnmanagedFunctionPointer(CallingConvention.Winapi)]
    delegate IntPtr GetPointer(IntPtr self);
    [UnmanagedFunctionPointer(CallingConvention.Winapi)] delegate IntPtr GetVariable(IntPtr self,IntPtr name);
    [UnmanagedFunctionPointer(CallingConvention.Winapi)] delegate int SetVariableFlags(IntPtr self,int flags);
    [UnmanagedFunctionPointer(CallingConvention.Winapi)] delegate void SetVariableInt(IntPtr self,int value);
    [UnmanagedFunctionPointer(CallingConvention.Winapi)]
    delegate void LoadLabels(IntPtr self, IntPtr filename, [MarshalAs(UnmanagedType.I1)] bool reload);

    static IntPtr Read(IntPtr p, int offset) { return Marshal.ReadIntPtr(p, offset); }
    static T Slot<T>(IntPtr obj, int offset) where T : class
    {
        return Marshal.GetDelegateForFunctionPointer(Read(Read(obj, 0), offset), typeof(T)) as T;
    }
    static IntPtr Keep(string text)
    {
        IntPtr p = Marshal.StringToHGlobalAnsi(text); strings.Add(p); return p;
    }
    internal static string Root { get { return root; } }
    internal static void Log(string text)
    {
        try { File.AppendAllText(Path.Combine(root, "coop_core.log"), DateTime.Now.ToString("HH:mm:ss ") + text + Environment.NewLine); }
        catch (IOException) { }
    }

    // ICLRRuntimeHost::ExecuteInDefaultAppDomain requires public static int(string).
    public static int S(string ignored)
    {
        if (ready) return 1;
        root = Path.GetDirectoryName(Assembly.GetExecutingAssembly().Location);
        try
        {
            Process process = Process.GetCurrentProcess();
            root = Path.GetDirectoryName(Path.GetDirectoryName(process.MainModule.FileName));
            if (process.MainModule.BaseAddress.ToInt64() != 0x140000000L ||
                !Path.GetFileName(process.MainModule.FileName).Equals("Crysis2Remastered.exe", StringComparison.OrdinalIgnoreCase))
                throw new InvalidOperationException("Unsupported game process");
            IntPtr env = Marshal.ReadIntPtr(new IntPtr(0x14230a470L));
            console = Read(env, 0xa0);
            if (console == IntPtr.Zero) throw new InvalidOperationException("Game console is not ready");
            execute = Slot<Execute>(console, 0x110);
            callback = OnCommand; // Native console retains this pointer; keep its delegate rooted.
            Slot<AddCommand>(console, 0x100)(console, Keep("coop_core"), callback, 0,
                Keep("In-process co-op session control"));
            Session.Init();
            try{
#if C2R_INPUT_TEST
                if(Session.TestMode && File.Exists(Path.Combine(root,"coop_test_guard_unavailable.txt")))
                    throw new InvalidOperationException("Isolated unavailable-guard fixture");
                if(Session.TestMode && File.Exists(Path.Combine(root,"coop_test_guard_occupied.txt")))NativeInputTest.OccupyGuardRanges();
#endif
                MenuStartupGuard.Install();
            }
            catch(Exception ex){Log("Host startup guard unavailable; client sessions remain enabled: "+ex.Message);}
            NativeWeaponAudio.Install(env);
            NativeFrame.Install(env,OnFrame,Session.Shutdown);
            ready = true;
            File.WriteAllText(Path.Combine(root,"coop_core_pid.txt"),process.Id+Environment.NewLine);
            Log("READY pid=" + process.Id + " console=" + console.ToString("x"));
            return 0;
        }
        catch (Exception ex) { Log("INIT ERROR " + ex); return -1; }
    }

    internal static void Queue(string text)
    {
        IntPtr p = Marshal.StringToHGlobalAnsi(text);
        try { execute(console, p, false, true); }
        finally { Marshal.FreeHGlobal(p); }
        Log("QUEUED " + text);
    }
    internal static void Run(string text)
    {
        IntPtr pointer=Marshal.StringToHGlobalAnsi(text);
        try{execute(console,pointer,false,false);}finally{Marshal.FreeHGlobal(pointer);}
    }
    static IntPtr Variable(string name)
    {
        IntPtr pointer=Marshal.StringToHGlobalAnsi(name);
        try{IntPtr value=Slot<GetVariable>(console,0xb0)(console,pointer);if(value==IntPtr.Zero)throw new InvalidOperationException("Missing variable "+name);return value;}
        finally{Marshal.FreeHGlobal(pointer);}
    }
    internal static int VariableInt(string name){IntPtr value=Variable(name);return Slot<ArgCount>(value,0x10)(value);}
    internal static string VariableText(string name){IntPtr value=Variable(name);return Marshal.PtrToStringAnsi(Slot<GetPointer>(value,0x20)(value))??"";}
    internal static void SetWarehouseEffectsVersion(int version)
    {
        IntPtr variable = Variable("r_MotionBlurDOFVersion");
        IntPtr table = Read(variable, 0);
        if (Read(table, 0x28).ToInt64() != 0x140caa840L ||
            Read(table, 0x50).ToInt64() != 0x1400b2960L ||
            Read(table, 0x58).ToInt64() != 0x140d1e020L)
            throw new InvalidOperationException("Unsupported motion blur and depth of field variable");

        // The network CVar guard normally rejects local writes. Allow only
        // this renderer setting for the duration of its native setter.
        const int AllowLocalChange = 0x80;
        int flags = Slot<ArgCount>(variable, 0x50)(variable);
        var setFlags = Slot<SetVariableFlags>(variable, 0x58);
        try
        {
            setFlags(variable, flags | AllowLocalChange);
            Slot<SetVariableInt>(variable, 0x28)(variable, version);
        }
        finally { setFlags(variable, flags); }
        if (Slot<ArgCount>(variable, 0x10)(variable) != version)
            throw new InvalidOperationException("Motion blur and depth of field version was rejected");
    }
    internal static void ReloadLabels()
    {
        IntPtr env=Marshal.ReadIntPtr(new IntPtr(0x14230a470L));
        // CScriptSystem::Init passes gEnv+b0 to CScriptBind_System as ISystem
        // (140bdec00 -> 140befb60 -> 140bf1f00). gEnv+10 is INetwork.
        IntPtr system=Read(env,0xb0);
        IntPtr manager=Slot<GetPointer>(system,0x438)(system);
        if(manager==IntPtr.Zero)return;
        IntPtr path=Marshal.StringToHGlobalAnsi("Localization/coop_friends.xml");
        try{Slot<LoadLabels>(manager,0x60)(manager,path,true);}
        finally{Marshal.FreeHGlobal(path);}
    }
    static string GetArg(IntPtr args, int index)
    {
        return Marshal.PtrToStringAnsi(Slot<Arg>(args, 0x10)(args, index)) ?? "";
    }
    static void OnCommand(IntPtr args)
    {
        try
        {
            int count = Slot<ArgCount>(args, 8)(args);
            string op = count > 1 ? GetArg(args, 1) : "status";
            Log("COMMAND " + op + " argc=" + count);
            List<string> values=new List<string>();
            for(int i=2;i<count;i++)values.Add(GetArg(args,i));
#if C2R_INPUT_TEST
            if(op=="test_checkpoint" && Session.TestMode){NativeCheckpointTest.Run(values.ToArray());return;}
            if(op=="test_audio" && Session.TestMode){NativeInputTest.Audio(values.ToArray());return;}
            if(op=="test_menu" && Session.TestMode){NativeInputTest.Menu(values.ToArray());return;}
            if(op=="test_input" && Session.TestMode){NativeInputTest.Run(values.ToArray());return;}
            if(op=="test_profile" && Session.TestMode){NativeInputTest.Profile(values.ToArray());return;}
            if(op=="test_pending_corpse" && Session.TestMode){NativeInputTest.PendingCorpse(values.ToArray());return;}
#endif
            if(NativeCampaign.Handle(op,values.ToArray()))return;
            if(Session.Handle(op,values.ToArray()))return;
            if(op=="ui_capture" && Session.TestMode){Queue("r_GetScreenShot 1");return;}
            if (op == "status") return;
            if (op == "map" && count == 3)
            {
                string level = GetArg(args, 2);
                if (!Regex.IsMatch(level, "^[A-Za-z0-9_]{1,32}$")) throw new ArgumentException("Invalid level");
                Queue("disconnect");
                Queue("wait_frames 120");
                Queue("map " + level + " s nb");
            }
            else if (op == "connect" && count == 3)
            {
                string address = GetArg(args, 2);
                if (!Regex.IsMatch(address, "^[A-Za-z0-9.:-]{1,128}$")) throw new ArgumentException("Invalid address");
                NativeTransition.MarkLogBoundary();
                Queue("connect " + address);
            }
            else if (op == "leave") Queue("disconnect");
            else Log("Unknown or incomplete command");
        }
        catch (Exception ex) { Log("COMMAND ERROR " + ex); }
    }
    static void OnFrame()
    {
        long now=Stopwatch.GetTimestamp();
        if(now<nextTick)return;
        nextTick=now+Stopwatch.Frequency/2;
        if (inTick) return;
        inTick = true;
        try
        {
            if(!frameSeen){frameSeen=true;Log("FRAME callback active");}
            NativeTransition.RestoreEffectsAfterDisconnect();
            Session.Tick();
            string path = Path.Combine(root, "coop_core_request.txt");
            if (!File.Exists(path)) return;
            string request = File.ReadAllText(path).Trim();
            if (request.Length == 0) return;
            File.Delete(path);
#if C2R_INPUT_TEST
            if(Session.TestMode && Regex.IsMatch(request,"^test_menu (warm|friends|friends_empty|friends_late|select (Warehouse|FDR)|cancel|cancel_unprotected|cancel_other)$")){Queue("coop_core "+request);return;}
            if(Session.TestMode && Regex.IsMatch(request,"^test_joinip [0-9.]+:[0-9]{1,5}$")){Queue("coop_core joinip "+request.Substring(12));return;}
            if(Session.TestMode && Regex.IsMatch(request,"^test_checkpoint (save|quick|full|fullsp)$")){Queue("coop_core "+request);return;}
#endif
            // Console-only diagnostic inbox; no shell execution. The native callback
            // validates the operation and arguments on this same game thread.
            if (Regex.IsMatch(request, "^(status|leave|resume|ui_capture|checkpoint (save|load) [1-3]|map [A-Za-z0-9_]{1,32}|connect [A-Za-z0-9.:-]{1,128})$"))
                Queue("coop_core " + request);
            else Log("Rejected invalid request");
        }
        catch (IOException) { }
        catch (Exception ex) { Log("FRAME ERROR " + ex); }
        finally { inTick = false; }
    }
}
