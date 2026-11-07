using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Net.NetworkInformation;
using System.Security;
using System.Text;
using System.Text.RegularExpressions;

static class Session
{
    static SteamTunnel tunnel;
    static MovieState movies;
    static List<Steam.HostInfo> hosts=new List<Steam.HostInfo>();
    static string mode="",level="",destination="",language="english";
    static bool stopping,announced;
    static DateTime nextScan, nextPresence, restartAt;
    static DateTime friendRefreshUntil;
    static string friendView="";
#if C2R_INPUT_TEST
    internal static string TestFriendLabel;
#endif
    static string restartMode,restartLevel,restartDestination;
#if C2R_INPUT_TEST
    static string testNext;
#endif
    static string pendingLevel,changingLevel;
    static string pendingClientMode,pendingClientTarget;
    static DateTime clientAt,clientDeadline,tunnelStopAt;
    static bool clientStarting;
    static int clientAttempts;
    static long clientLogOffset;
    static DateTime clientLogAt;
    static string createLevel;
    static DateTime changeAt,changeDeadline;
    static bool IsTest { get { return C.Root.StartsWith(@"A:\C2R_CoopTest\",StringComparison.OrdinalIgnoreCase); } }
    internal static bool TestMode { get { return IsTest; } }
    internal static bool ActiveHost {get{return mode=="host" && changingLevel==null && pendingLevel==null && NativeTransition.HasServerContext();}}
    internal static string CurrentLevel {get{return level;}}
    internal static bool CheckpointLoading {get{return mode=="checkpoint";}}
    static int checkpointPort;
    internal static bool CheckpointContextEnded {get{return MarshalContextEnded();}}
    static bool MarshalContextEnded()
    {
        IntPtr framework=System.Runtime.InteropServices.Marshal.ReadIntPtr(new IntPtr(0x14232adb8L));
        return System.Runtime.InteropServices.Marshal.ReadIntPtr(framework,0x50)==IntPtr.Zero;
    }
    static string PathFor(string name) { return Path.Combine(C.Root,name); }
    static string Take(string name)
    {
        string path=PathFor(name);if(!File.Exists(path))return null;
        string text=File.ReadAllText(path).Trim(' ','\r','\n');if(text.Length==0)return null;
        File.Delete(path);return text;
    }
    internal static void Init()
    {
        NativeTransition.Install();
        Steam.Log=C.Log;
        foreach(string name in new[]{"coop_start.txt","coop_rejoin.txt","coop_next_level.txt","coop_host_ready.txt","coop_client_ready.txt","coop_level_log_start.txt",
            "coop_checkpoint_lua.txt","coop_checkpoint_notice.txt","coop_checkpoint_stage.ready","coop_checkpoint_stage.finished",
            "coop_checkpoint_stage.flushed","coop_checkpoint_stage.error","coop_checkpoint_stage.inventory","coop_checkpoint_stage.world",
            "coop_checkpoint_restore.world","coop_checkpoint_restored.ready"})
            if(File.Exists(PathFor(name)))File.Delete(PathFor(name));
        nextScan=DateTime.Now.AddSeconds(2);
        language=CultureInfo.CurrentCulture.TwoLetterISOLanguageName=="ru"?"russian":"english";
        try{movies=new MovieState(Process.GetCurrentProcess(),C.Root,C.Log);}catch(Exception ex){C.Log("Movie observer: "+ex.Message);}
    }
    static bool SteamReady()
    {
        if(Steam.Ready)return true;
        string error=Steam.AttachToGame();
        if(error!=null){Status(error);return false;}
        if(!File.Exists(PathFor("coop_name.txt")))
        {
            string name=Regex.Replace(Steam.MyName,"[^ -~]", "_").Replace("%", "").Trim();
            if(name.Length==0)name="Player";if(name.Length>24)name=name.Substring(0,24);
            File.WriteAllText(PathFor("coop_name.txt"),name+Environment.NewLine,Encoding.ASCII);
        }
        C.Log("Embedded Steam attached; SDK remains owned by the game");return true;
    }
    static void Status(string text)
    {
        C.Log(text);File.WriteAllText(PathFor("coop_core_status.txt"),text,new UTF8Encoding(false));
    }
    static string Text(string en,string ru) { return language=="russian"?ru:en; }
    static void Row(StringBuilder xml,string key,string text)
    {
        xml.Append("<Row><Cell ss:Index=\"2\"><Data ss:Type=\"String\">").Append(SecurityElement.Escape(key))
           .Append("</Data></Cell><Cell><Data ss:Type=\"String\">").Append(SecurityElement.Escape(text))
           .Append("</Data></Cell><Cell><Data ss:Type=\"String\">").Append(SecurityElement.Escape(text))
           .Append("</Data></Cell></Row>");
    }
    static void Refresh(string locale,bool manual=false)
    {
        if(manual)friendRefreshUntil=DateTime.Now.AddSeconds(5);
        if(locale=="russian" || locale=="english")language=locale;
        string status;
        if(SteamReady())
        {
            Steam.Pump();hosts=Steam.FindHosts();hosts.Sort(delegate(Steam.HostInfo a,Steam.HostInfo b){return string.Compare(a.Name,b.Name,StringComparison.OrdinalIgnoreCase);});
            status=hosts.Count>0?Text("Choose your friend's game","Выберите игру друга"):
                Text("No friends hosting yet","Нет открытых игр друзей");
        }
        else{hosts.Clear();status=Text("Steam connection is not ready","Подключение к Steam пока не готово");}
#if C2R_INPUT_TEST
        if(IsTest && TestFriendLabel!=null){
            hosts.Clear();
            if(TestFriendLabel.Length>0)hosts.Add(new Steam.HostInfo{Id=1,Name=TestFriendLabel,Level="FDR"});
            status=hosts.Count>0?Text("Choose your friend's game","Выберите игру друга"):Text("No friends hosting yet","Нет открытых игр друзей");
        }
#endif
        StringBuilder xml=new StringBuilder("<?xml version=\"1.0\" encoding=\"utf-8\"?><Workbook xmlns=\"urn:schemas-microsoft-com:office:spreadsheet\" xmlns:ss=\"urn:schemas-microsoft-com:office:spreadsheet\"><Worksheet ss:Name=\"Sheet1\"><Table>");
        xml.Append("<Row><Cell/><Cell><Data ss:Type=\"String\">KEY</Data></Cell><Cell><Data ss:Type=\"String\">ORIGINAL TEXT</Data></Cell><Cell><Data ss:Type=\"String\">TRANSLATED TEXT</Data></Cell></Row>");
        Row(xml,"coop_friend_status",status);
        for(int i=0;i<8;i++)Row(xml,"coop_friend_"+(i+1),i<hosts.Count?hosts[i].Name:Text("— Empty —","— Нет игры —"));
        xml.Append("</Table></Worksheet></Workbook>");
        string folder=PathFor("GameCrysis2/Localization");Directory.CreateDirectory(folder);
        File.WriteAllText(Path.Combine(folder,"coop_friends.xml"),xml.ToString(),new UTF8Encoding(false));
        C.ReloadLabels();
        string view=xml.ToString();
        if(manual || view!=friendView)NativeFriendMenu.Refresh();
        friendView=view;
        nextScan=DateTime.Now.AddSeconds(DateTime.Now<friendRefreshUntil?1:5);
        if(manual)C.Log("Friend refresh requested; hosts="+hosts.Count);
    }
    internal static bool Handle(string op,string[] args)
    {
#if C2R_INPUT_TEST
        if(op=="changelevel" && IsTest)
        {
            if(args.Length!=1 || !ValidLevel(args[0]))throw new ArgumentException("Invalid campaign level");
            testNext=args[0];return true;
        }
#endif
        if(op=="refresh"){Refresh(args.Length>0?args[0]:language,true);return true;}
        if(op=="checkpoint"){Checkpoints.Request(args);return true;}
        if(op=="resume"){Resume();return true;}
        if(op=="host" || op=="companion")
        {
            if(args.Length!=1 || !ValidLevel(args[0]))throw new ArgumentException("Invalid campaign level");
            if(op=="host" && !SteamReady())return true;
            if(op=="host"){createLevel=args[0];Status(Text("Starting game…","Запуск игры…"));}
            else Schedule(op,args[0],"",0);
            return true;
        }
        if(op=="join")
        {
            int index;
            if(args.Length!=1 || !int.TryParse(args[0],out index) || index<1 || index>hosts.Count || index>8)
            {Status(Text("Select an available friend's game","Выберите доступную игру друга"));return true;}
            string target=hosts[index-1].Id.ToString(CultureInfo.InvariantCulture);
            if(!ClientPending("join",target))Schedule("join","",target,0);return true;
        }
        if(op=="joinip" && IsTest)
        {
            if(args.Length!=1 || !Regex.IsMatch(args[0],"^[0-9.]+:[0-9]{1,5}$"))throw new ArgumentException("Invalid test address");
            if(!ClientPending("joinip",args[0]))Schedule("joinip","",args[0],0);return true;
        }
        if(op=="exit"){C.Queue("saveProfile");Shutdown();C.Queue("quit");return true;}
        return false;
    }
    internal static bool ValidLevel(string value)
    {
        return Regex.IsMatch(value??"","^[A-Za-z0-9_]{1,32}$") && Directory.Exists(PathFor("GameCrysis2/Levels/"+value));
    }
    static bool ClientPending(string role,string target)
    {
        return (restartMode==role && restartDestination==target) || (pendingClientMode==role && pendingClientTarget==target)
            || (clientStarting && mode==role && destination==target);
    }
    static void Schedule(string role,string map,string target,double delay)
    {
        MenuStartupGuard.End();
        createLevel=null;
        pendingLevel=changingLevel=null;
        restartMode=role;restartLevel=map;restartDestination=target;restartAt=DateTime.Now.AddSeconds(delay);
        Status(Text("Starting game…","Запуск игры…"));
    }
    internal static void Tick()
    {
        if(stopping)return;
        if(Checkpoints.Tick())return;
        DateTime now=DateTime.Now;
        if(createLevel!=null)
        {
            string map=createLevel;createLevel=null;
            if(mode=="host" && NativeTransition.HasServerContext())
            {pendingLevel=map;changeAt=now;}
            else StartHost(map);
        }
#if C2R_INPUT_TEST
        if(testNext!=null){string value=testNext;testNext=null;NativeTransition.Change(value);return;}
#endif
        if(restartMode!=null && now>=restartAt)
        {
            string role=restartMode,map=restartLevel,target=restartDestination;restartMode=null;
            if(role=="join" || role=="joinip")BeginClient(role,target);
            else Restart(role,map,target);
            return;
        }
        if(tunnelStopAt!=DateTime.MinValue && now>=tunnelStopAt){tunnelStopAt=DateTime.MinValue;StopTunnel();}
        if(pendingClientMode!=null && now>=clientAt){ConnectClient();return;}
        string start=Take("coop_start.txt");
        if(start!=null)
        {
            if(start=="menu")
            {
                MenuStartupGuard.End();
                restartMode=null;createLevel=pendingLevel=changingLevel=pendingClientMode=pendingClientTarget=null;clientStarting=false;mode="";
                if(Steam.Ready)Steam.ClearHosting();C.Queue("disconnect");tunnelStopAt=now.AddSeconds(1);
            }
            else
            {
                string[] words=start.Split(new[]{' '},StringSplitOptions.RemoveEmptyEntries);
                if(words.Length==2)Handle(words[0],new[]{words[1]});
            }
        }
        string next=Take("coop_next_level.txt");
        if(next!=null){next=next.Replace('\\','/');next=next.Substring(next.LastIndexOf('/')+1);}
        if(next!=null && mode=="host" && ValidLevel(next) && pendingLevel==null && changingLevel==null)
        {
            pendingLevel=next;changeAt=now.AddSeconds(1);
            Status(Text("Loading next mission…","Загрузка следующей миссии…"));
        }
        if(pendingLevel!=null && now>=changeAt)
        {
            string map=pendingLevel;pendingLevel=null;
            if(File.Exists(PathFor("coop_host_ready.txt")))File.Delete(PathFor("coop_host_ready.txt"));
            if(Steam.Ready)Steam.ClearHosting();
            // Keep the game processes, native channels and Steam relay alive. The engine
            // drives the remote context change; no disconnect/connect or restart helper.
            if(NativeTransition.Change(map))
            {
                changingLevel=map;changeDeadline=DateTime.Now.AddMinutes(3);
            }
            else
            {
                File.WriteAllText(PathFor("coop_host_ready.txt"),level+"\n");
                Status(Text("Could not change mission","Не удалось сменить миссию"));
            }
        }
        if(changingLevel!=null)
        {
            string ready=PathFor("coop_host_ready.txt");
            if(File.Exists(ready) && File.ReadAllText(ready).Trim().Equals(changingLevel,StringComparison.OrdinalIgnoreCase))
            {
                level=changingLevel;changingLevel=null;announced=false;nextPresence=now;
                MenuStartupGuard.End();
                Status(Text("Mission ready: ","Миссия загружена: ")+level);
            }
            else if(now>=changeDeadline)
            {
                changeDeadline=DateTime.MaxValue;
                MenuStartupGuard.End();
                Status(Text("Mission loading timed out; see Game.log","Загрузка миссии затянулась; см. Game.log"));
            }
        }
        string rejoin=Take("coop_rejoin.txt");
        if(rejoin!=null && pendingClientMode==null && (mode=="join" || mode=="joinip")){
            if(clientStarting)RetryClient(now);else Schedule(mode,"",destination,4);
        }
        if(clientStarting)
        {
            string ready=Take("coop_client_ready.txt");
            if(ready!=null && ValidLevel(ready)){
                level=ready;clientStarting=false;clientAttempts=0;MenuStartupGuard.End();
                Status(Text("Connected: ","Подключено: ")+level);
                C.Log("Client level ready in original process");
            }else if(now>=clientDeadline)StopClientStartup();
            else if(ClientConnectionFailed(now))RetryClient(now);
        }
        if(mode=="host" && Steam.Ready && File.Exists(PathFor("coop_host_ready.txt")) && now>=nextPresence)
        {
            if(!IsTest)Steam.SetHosting(level);
            if(!announced){announced=true;C.Log("Host level is ready"+ (IsTest?" (test presence suppressed)":""));}
            nextPresence=now.AddSeconds(15);
        }
        if(now>=nextScan)Refresh(language);
        else if(Steam.Ready && tunnel==null)Steam.Pump();
    }
    static Dictionary<string,string> Settings(string file)
    {
        Dictionary<string,string> values=new Dictionary<string,string>(StringComparer.OrdinalIgnoreCase);
        if(File.Exists(PathFor(file)))foreach(string line in File.ReadAllLines(PathFor(file)))
        {
            int split=line.IndexOf('=');if(split>0)values[line.Substring(0,split).Trim()]=line.Substring(split+1).Trim();
        }
        return values;
    }
    static void StartHost(string map)
    {
        if(!SteamReady())return;
        // A failed optional front-end guard must not disable joining as a client.
        // Retry it before creating any host state, rather than leave a half-started host.
        MenuStartupGuard.Install();
        StopTunnel();Steam.ClearHosting();
        // The retail local channel can retain its retired nub/socket after leaving.
        // A new context uses a free UDP port; the Steam relay targets that port.
        var used=new HashSet<int>();foreach(var endpoint in IPGlobalProperties.GetIPGlobalProperties().GetActiveUdpListeners())used.Add(endpoint.Port);
        int hostPort=Port();while(used.Contains(hostPort) && hostPort<65535)hostPort++;
        if(used.Contains(hostPort))throw new IOException("No free game port");
        tunnel=SteamTunnel.StartHost(hostPort,C.Log);mode="host";level=map;destination="";announced=false;
        File.WriteAllText(PathFor("coop_host_port.txt"),hostPort+"\n",Encoding.ASCII);
        if(File.Exists(PathFor("coop_companion.txt")))File.Delete(PathFor("coop_companion.txt"));
        if(File.Exists(PathFor("coop_host_ready.txt")))File.Delete(PathFor("coop_host_ready.txt"));
        int difficulty=2,value;string text;
        if(Settings("coop_settings.txt").TryGetValue("difficulty",out text) && int.TryParse(text,out value) && value>=1 && value<=4) difficulty=value;
        C.Queue("sv_gamerules SinglePlayer");C.Queue("sv_port "+hostPort);
        C.Queue("g_difficultyLevel "+difficulty);C.Queue("e_ObjQuality 0");
        C.Queue("net_packetsendrate 30");C.Queue("sv_bandwidth 400000");C.Queue("cl_bandwidth 400000");
        MenuStartupGuard.Begin();
        NativeTransition.LeaveFrontendForSession();
        NativeTransition.MarkLogBoundary();
        C.Queue("fg_SystemEnable 1");C.Queue("map "+map+" s nb");
        changingLevel=map;changeDeadline=DateTime.Now.AddMinutes(3);
        C.Log("Created embedded host in current process level="+map);
    }
    static void BeginClient(string role,string target)
    {
        if(role=="join"){
            ulong id;if(!ulong.TryParse(target,out id) || !SteamReady() || !Steam.IsFriend(id))throw new InvalidDataException("Invalid friend host");
        }else if(role!="joinip" || !IsTest || !Regex.IsMatch(target,"^[0-9.]+:[0-9]{1,5}$"))throw new ArgumentException("Invalid client destination");
        MenuStartupGuard.End();
        createLevel=pendingLevel=changingLevel=null;clientStarting=false;clientAttempts=0;mode="";
        if(Steam.Ready)Steam.ClearHosting();
        Take("coop_rejoin.txt");Take("coop_client_ready.txt");
        pendingClientMode=role;pendingClientTarget=target;
        // Let the old channel's disconnect datagram pass through the old relay
        // before replacing it. Neither the process nor the Steam SDK restarts.
        C.Queue("disconnect");clientAt=DateTime.Now.AddSeconds(1);
        C.Log("Queued client connection in current process");
    }
    static int FreePort(int preferred)
    {
        var used=new HashSet<int>();foreach(var endpoint in IPGlobalProperties.GetIPGlobalProperties().GetActiveUdpListeners())used.Add(endpoint.Port);
        int port=preferred;while(used.Contains(port) && port<65535)port++;
        if(used.Contains(port))throw new IOException("No free game port");return port;
    }
    static void ConnectClient()
    {
        string role=pendingClientMode,target=pendingClientTarget;pendingClientMode=pendingClientTarget=null;
        tunnelStopAt=DateTime.MinValue;StopTunnel();
        string address=target;
        if(role=="join"){
            ulong id=ulong.Parse(target,CultureInfo.InvariantCulture);int relay=FreePort(64095);
            tunnel=SteamTunnel.StartClient(id,relay,C.Log);address="127.0.0.1:"+relay;
        }
        mode=role;destination=target;level="";announced=false;
        Take("coop_rejoin.txt");Take("coop_client_ready.txt");Take("coop_host_ready.txt");
        string companion=PathFor("coop_companion.txt");if(File.Exists(companion))File.Delete(companion);
        try{MenuStartupGuard.Install();}catch(Exception ex){C.Log("Client startup guard unavailable: "+ex.Message);}
        MenuStartupGuard.Begin();NativeTransition.LeaveFrontendForSession();NativeTransition.MarkLogBoundary();
        C.Queue("sv_gamerules SinglePlayer");C.Queue("sv_port "+FreePort(IsTest?64189:Port()));
        C.Queue("e_ObjQuality 0");C.Queue("net_packetsendrate 30");C.Queue("sv_bandwidth 400000");C.Queue("cl_bandwidth 400000");
        clientLogOffset=File.Exists(PathFor("Game.log"))?new FileInfo(PathFor("Game.log")).Length:0;
        clientLogAt=DateTime.Now;
        C.Queue("fg_SystemEnable 0");C.Queue("connect "+address);
        if(clientAttempts==0)clientDeadline=DateTime.Now.AddMinutes(3);
        clientAttempts++;clientStarting=true;
        Status(Text("Connecting to friend…","Подключение к другу…"));
        C.Log("Started client in current process role="+role+" endpoint="+address);
    }
    static bool ClientConnectionFailed(DateTime now)
    {
        if(now<clientLogAt)return false;clientLogAt=now.AddSeconds(0.5);
        // No Lua rules entity exists when the native handshake is refused.
        // Inspect only newly appended native log data, never an earlier failure.
        try{
            using(var stream=new FileStream(PathFor("Game.log"),FileMode.Open,FileAccess.Read,FileShare.ReadWrite)){
                if(stream.Length<clientLogOffset)clientLogOffset=0;
                stream.Position=Math.Max(clientLogOffset,stream.Length-65536);
                using(var reader=new StreamReader(stream)){
                    string added=reader.ReadToEnd();
                    // Keep a small overlap for a line appended in two writes.
                    clientLogOffset=Math.Max(0,stream.Position-128);
                    return added.IndexOf("Failed connecting to server:",StringComparison.Ordinal)>=0;
                }
            }
        }catch(IOException){return false;}
    }
    static void RetryClient(DateTime now)
    {
        if(clientAttempts>=12 || now>=clientDeadline){StopClientStartup();return;}
        clientStarting=false;MenuStartupGuard.End();
        pendingClientMode=mode;pendingClientTarget=destination;clientAt=now.AddSeconds(2);
        C.Queue("disconnect");C.Log("Retrying native client handshake in current process attempt="+(clientAttempts+1));
    }
    static void StopClientStartup()
    {
        clientStarting=false;pendingClientMode=pendingClientTarget=null;MenuStartupGuard.End();
        C.Queue("disconnect");tunnelStopAt=DateTime.Now.AddSeconds(1);mode="";
        Status(Text("Could not connect; refresh the friends list and try again","Не удалось подключиться; обновите список друзей и повторите вход"));
    }
    static int Port()
    {
        if(IsTest)return 64187;
        int port=64087;string text;int value;
        if(Settings("coop_launcher.ini").TryGetValue("port",out text) && int.TryParse(text,out value) && value>1024 && value<65536)port=value;
        return port;
    }
    internal static void BeginCheckpointLoad()
    {
        if(!ActiveHost)throw new InvalidOperationException("Only the active host can load a checkpoint");
        MenuStartupGuard.End();
        createLevel=pendingLevel=changingLevel=restartMode=pendingClientMode=pendingClientTarget=null;clientStarting=false;
        if(Steam.Ready)Steam.ClearHosting();
        Take("coop_host_ready.txt");mode="checkpoint";
        C.Queue("disconnect");
        Status(Text("Loading host checkpoint…","Загрузка сохранения хоста…"));
    }
    internal static void PrepareCheckpointLoad()
    {
        if(mode!="checkpoint" || !CheckpointContextEnded)throw new InvalidOperationException("No authorized checkpoint load transaction");
        StopTunnel();tunnelStopAt=DateTime.MinValue;checkpointPort=FreePort(Port());
        File.WriteAllText(PathFor("coop_host_port.txt"),checkpointPort+"\n",Encoding.ASCII);
        C.Run("sv_gamerules SinglePlayer");C.Run("sv_port "+checkpointPort);
        C.Run("e_ObjQuality 0");C.Run("net_packetsendrate 30");C.Run("sv_bandwidth 400000");C.Run("cl_bandwidth 400000");C.Run("fg_SystemEnable 1");
        MenuStartupGuard.Install();MenuStartupGuard.Begin();NativeTransition.LeaveFrontendForSession();NativeTransition.MarkLogBoundary();
    }
    internal static void CompleteCheckpointLoad(string map)
    {
        if(mode!="checkpoint" || !ValidLevel(map) || !NativeTransition.HasServerContext())throw new InvalidOperationException("Checkpoint host did not become ready");
        tunnel=SteamTunnel.StartHost(checkpointPort,C.Log);mode="host";level=map;destination="";announced=false;nextPresence=DateTime.Now;
        File.WriteAllText(PathFor("coop_host_ready.txt"),map+"\n",Encoding.ASCII);MenuStartupGuard.End();
        Status(Text("Checkpoint loaded: ","Сохранение загружено: ")+map);
    }
    internal static void CancelCheckpointLoad()
    {
        MenuStartupGuard.End();StopTunnel();if(Steam.Ready)Steam.ClearHosting();mode="";level="";
    }
    static void Resume()
    {
        string text=Take("coop_core_resume.txt");if(text==null)return;
        string[] parts=text.Split('\t');if(parts.Length!=3)throw new InvalidDataException("Invalid startup record");
        string role=parts[0],map=parts[1],target=parts[2];
        if((role=="host" || role=="companion") && !ValidLevel(map))throw new InvalidDataException("Invalid startup level");
        if(role=="host")
        {
            if(!SteamReady())return;StopTunnel();tunnel=SteamTunnel.StartHost(Port(),C.Log);announced=false;
        }
        else if(role=="join")
        {
            ulong id;if(!ulong.TryParse(target,out id) || !SteamReady() || !Steam.IsFriend(id))throw new InvalidDataException("Invalid friend host");
            StopTunnel();tunnel=SteamTunnel.StartClient(id,64095,C.Log);
        }
        else if(role!="companion" && role!="joinip")throw new InvalidDataException("Invalid startup role");
        mode=role;level=map;destination=target;C.Log("Resumed embedded role="+mode+" level="+level);
    }
    static void StopTunnel()
    {
        if(tunnel!=null){tunnel.Stop();tunnel=null;}
    }
    internal static void Shutdown()
    {
        if(stopping)return;stopping=true;
        NativeTransition.RestoreWarehouseEffects();
        MenuStartupGuard.Shutdown();
        Checkpoints.Shutdown();
        NativeWeaponAudio.Shutdown();
        try{StopTunnel();Steam.DetachFromGame();}catch(Exception ex){C.Log("Network shutdown: "+ex.Message);}
        try{if(movies!=null){movies.Dispose();movies=null;}}catch(Exception ex){C.Log("Movie shutdown: "+ex.Message);}
        C.Log("Embedded session stopped before game shutdown");
    }
    static void Restart(string role,string map,string target)
    {
        if((role=="host" || role=="companion") && !ValidLevel(map))throw new ArgumentException("Invalid campaign level");
        if(role=="join" && !Regex.IsMatch(target,"^[0-9]{1,20}$"))throw new ArgumentException("Invalid Steam host");
        if(role=="joinip" && (!IsTest || !Regex.IsMatch(target,"^[0-9.]+:[0-9]{1,5}$")))throw new ArgumentException("Invalid test address");
        if(role!="host" && role!="companion" && role!="join" && role!="joinip")throw new ArgumentException("Invalid role");
        StopTunnel();if(Steam.Ready)Steam.ClearHosting();
        File.WriteAllText(PathFor("coop_core_resume.txt"),role+"\t"+map+"\t"+target+"\n",Encoding.ASCII);
        string companion=PathFor("coop_companion.txt");
        if(role=="companion")File.WriteAllText(companion,"1\n");else if(File.Exists(companion))File.Delete(companion);
        int difficulty=2;string text;int value;
        if(Settings("coop_settings.txt").TryGetValue("difficulty",out text) && int.TryParse(text,out value) && value>=1 && value<=4)difficulty=value;
        int localPort=IsTest && (role=="join" || role=="joinip")?64189:Port();
        string args=(IsTest?"+sys_spec 1 +sys_MaxFPS 60 ":"")+
            "+sv_gamerules SinglePlayer +sv_port "+localPort+" +wait_frames 600 +g_difficultyLevel "+difficulty+
            " +e_ObjQuality 0 +net_packetsendrate 30 +sv_bandwidth 400000 +cl_bandwidth 400000 +coop_core resume ";
        if(role=="host")args+="+fg_SystemEnable 1 +map "+map+" s nb";
        else if(role=="companion")args+="+fg_SystemEnable 1 +map "+map;
        else args+="+fg_SystemEnable 0 +connect "+(role=="join"?"127.0.0.1:64095":target);
        File.WriteAllText(PathFor("coop_core_launch.txt"),args,Encoding.ASCII);
        string helperFile=PathFor("Restart-CoopGame.ps1");
        if(!File.Exists(helperFile))throw new FileNotFoundException("Game restart helper is missing",helperFile);
        // A short-lived Windows helper waits for this process to release its mutex and
        // profile before starting the game. All session/network work stays in the DLL.
        ProcessStartInfo start=new ProcessStartInfo("powershell.exe","-NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File \""+
            helperFile+"\" -ParentPid "+Process.GetCurrentProcess().Id+" -GameDir \""+C.Root+"\""+(IsTest?" -Hidden":""));
        start.UseShellExecute=false;start.CreateNoWindow=true;start.WindowStyle=ProcessWindowStyle.Hidden;
        using(Process helper=Process.Start(start)){C.Log("Game restart scheduled through Windows; role="+role+" level="+map);}
        C.Queue("saveProfile");Shutdown();C.Queue("quit");
    }
}
