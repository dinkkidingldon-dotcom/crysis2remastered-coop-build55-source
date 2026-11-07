// Steam P2P relay for the co-op game traffic (coop-anything, phase 14).
// The game keeps talking plain UDP; the two launchers carry its packets between the PCs over Steam
// (ISteamNetworkingMessages: a direct route or Valve's relays, found by Steam - no open ports, no VPN).
// The launcher runs the Steam API under its own AppID (2096600 by default, 480 = Spacewar as a
// fallback); the game process keeps its own steam_appid.txt.
//   host:   every friend gets a local UDP socket that talks to the game's sv_port on 127.0.0.1
//   client: the game connects to 127.0.0.1:<local port>; everything goes to the host's SteamID
// Discovery: the host sets rich presence c2coop=host; friends running the same AppID see it.
// Flat API of steam_api64.dll 7.30.20.28 (SDK 1.5x, no SteamAPI_InitFlat): plain P/Invoke, x64.
using System;
using System.Collections.Generic;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

static class Steam
{
	const string Dll = "steam_api64.dll";
	const int FriendFlagImmediate = 4;
	const int RelationshipFriend = 3;
	public const string PresenceKey = "c2coop";

	public static readonly object Sync = new object();   // every Steam call goes under it
	public static bool Ready;
	public static uint AppId;
	public static ulong MyId;
	public static string MyName = "";
	public static bool AcceptAnyone = false;             // only Steam friends may connect
	public static Action<string> Log = delegate { };
	static bool embedded;

	// The game already owns SteamAPI_Init/Shutdown. Reuse its initialized SDK;
	// network workers must not run the game's general callback dispatcher.
	public static string AttachToGame()
	{
		lock (Sync)
		{
			if (Ready) return null;
			friends=SteamAPI_SteamFriends_v017();user=SteamAPI_SteamUser_v021();
			messages=SteamAPI_SteamNetworkingMessages_SteamAPI_v002();
			netUtils=SteamAPI_SteamNetworkingUtils_SteamAPI_v004();
			sockets=SteamAPI_SteamNetworkingSockets_SteamAPI_v012();
			if (friends==IntPtr.Zero || user==IntPtr.Zero || messages==IntPtr.Zero || netUtils==IntPtr.Zero)
				return "Steam is not ready";
			MyId=SteamAPI_ISteamUser_GetSteamID(user);
			if (MyId==0) return "Steam account is not ready";
			AppId=2096600;MyName=Utf8(SteamAPI_ISteamFriends_GetPersonaName(friends));
			onRequest=OnSessionRequest;onFailed=OnSessionFailed;
			SteamAPI_ISteamNetworkingUtils_SetGlobalCallback_MessagesSessionRequest(netUtils,onRequest);
			SteamAPI_ISteamNetworkingUtils_SetGlobalCallback_MessagesSessionFailed(netUtils,onFailed);
			SteamAPI_ISteamNetworkingUtils_InitRelayNetworkAccess(netUtils);
			embedded=true;Ready=true;return null;
		}
	}

	public static void DetachFromGame()
	{
		lock (Sync)
		{
			if (!embedded || !Ready) return;
			SteamAPI_ISteamFriends_ClearRichPresence(friends);
			SteamAPI_ISteamNetworkingUtils_SetGlobalCallback_MessagesSessionRequest(netUtils,null);
			SteamAPI_ISteamNetworkingUtils_SetGlobalCallback_MessagesSessionFailed(netUtils,null);
			Ready=false;exiting=true;
		}
	}

	static IntPtr friends, user, messages, netUtils, sockets;
	static bool exiting;
	static SessionFn onRequest, onFailed;                // kept alive: Steam holds the raw pointers

	// ---------------------------------------------------------------------------------------------
	// start / stop
	// null when ready, else what went wrong
	public static string Init(string bin, uint appId)
	{
		if (exiting) return "Steam API завершает работу; запустите лаунчер заново";
		if (Ready) return null;
		// steam_api reads it on SteamAPI_Init; set before the DLL loads its CRT environment
		Environment.SetEnvironmentVariable("SteamAppId", appId.ToString());
		Environment.SetEnvironmentVariable("SteamGameId", appId.ToString());
		string dll = Path.Combine(bin, Dll);
		if (!File.Exists(dll)) return "нет файла " + dll;
		if (LoadLibraryW(dll) == IntPtr.Zero) return "не загружается " + dll + " (ошибка " + Marshal.GetLastWin32Error() + ")";
		lock (Sync)
		{
			if (!SteamAPI_Init()) return "Steam API не запустился (AppID " + appId + "): Steam не запущен или на этом аккаунте нет игры";
			friends = SteamAPI_SteamFriends_v017();
			user = SteamAPI_SteamUser_v021();
			messages = SteamAPI_SteamNetworkingMessages_SteamAPI_v002();
			netUtils = SteamAPI_SteamNetworkingUtils_SteamAPI_v004();
			sockets = SteamAPI_SteamNetworkingSockets_SteamAPI_v012();
			if (friends == IntPtr.Zero || user == IntPtr.Zero || messages == IntPtr.Zero || netUtils == IntPtr.Zero)
			{
				SteamAPI_Shutdown();
				return "в steam_api64.dll нет нужных интерфейсов";
			}
			AppId = appId;
			MyId = SteamAPI_ISteamUser_GetSteamID(user);
			MyName = Utf8(SteamAPI_ISteamFriends_GetPersonaName(friends));
			onRequest = OnSessionRequest;
			onFailed = OnSessionFailed;
			SteamAPI_ISteamNetworkingUtils_SetGlobalCallback_MessagesSessionRequest(netUtils, onRequest);
			SteamAPI_ISteamNetworkingUtils_SetGlobalCallback_MessagesSessionFailed(netUtils, onFailed);
			SteamAPI_ISteamNetworkingUtils_InitRelayNetworkAccess(netUtils);
			Ready = true;
		}
		return null;
	}

	// Call only when the caller is about to exit, after every tunnel worker has joined.
	public static void PrepareForProcessExit()
	{
		lock (Sync)
		{
			if (!Ready) return;
			exiting = true;
			Ready = false;
			SteamAPI_ISteamFriends_ClearRichPresence(friends);
			// StopTunnel has joined the worker before this call. Do not accept new sessions
			// while draining the notifications from the ones the worker just closed.
			SteamAPI_ISteamNetworkingUtils_SetGlobalCallback_MessagesSessionRequest(netUtils, null);
			SteamAPI_ISteamNetworkingUtils_SetGlobalCallback_MessagesSessionFailed(netUtils, null);
			Log("Steam: closing networking callbacks");
			for (int i = 0; i < 20; i++)
			{
				SteamAPI_RunCallbacks();
				if (sockets != IntPtr.Zero) SteamAPI_ISteamNetworkingSockets_RunCallbacks(sockets);
				Thread.Sleep(10);
			}
			SteamAPI_ReleaseCurrentThreadMemory();
			// The game's bundled SDK can crash inside SteamAPI_Shutdown after a P2P
			// session (0xc0000005), following an "Invalid pipe handle" assertion.
			// All sessions, callbacks and presence are already closed above/by Stop.
			// Keep the SDK loaded until process teardown; Steam reclaims its IPC pipe
			// when this process exits. Never reinitialize or reuse the API afterwards.
			friends = user = messages = netUtils = sockets = IntPtr.Zero;
			Log("Steam: соединение закрыто, выход из процесса");
		}
	}

	// call often (the tunnel thread does): delivers session requests and failures
	public static void Pump()
	{
		lock (Sync)
		{
			if (!Ready) return;
			if (!embedded) SteamAPI_RunCallbacks();
			// The bundled 7.30.20.28 DLL needs the networking dispatcher as well:
			// without it the host's global session-request callback is not delivered.
			if (sockets != IntPtr.Zero) SteamAPI_ISteamNetworkingSockets_RunCallbacks(sockets);
		}
	}

	// Steamworks uses per-thread scratch storage. Release it on the tunnel worker
	// before the worker terminates, while its Steam pipe is still valid.
	public static void ReleaseThreadMemory()
	{
		lock (Sync) { if (Ready) SteamAPI_ReleaseCurrentThreadMemory(); }
	}

	// ESteamNetworkingAvailability of the relay network: 100 = ready
	public static int RelayStatus()
	{
		lock (Sync) { return Ready ? SteamAPI_ISteamNetworkingUtils_GetRelayNetworkStatus(netUtils, IntPtr.Zero) : 0; }
	}

	public static string RelayStatusText(int s)
	{
		switch (s)
		{
			case 100: return "готова";
			case 1: case 2: case 3: return "подключается";
			case -10: return "переподключается";
			case -100: case -101: return "ошибка";
			case -102: return "недоступна";
			default: return s.ToString();
		}
	}

	// ---------------------------------------------------------------------------------------------
	// friends and presence
	public struct HostInfo { public ulong Id; public string Name; public string Level; }

	public static void SetHosting(string level)
	{
		lock (Sync)
		{
			if (!Ready) return;
			SteamAPI_ISteamFriends_SetRichPresence(friends, Z(PresenceKey), Z("host"));
			SteamAPI_ISteamFriends_SetRichPresence(friends, Z(PresenceKey + "_level"), Z(level ?? ""));
			SteamAPI_ISteamFriends_SetRichPresence(friends, Z("status"), Z("Crysis 2 Remastered - Coop: хост"));
		}
	}

	public static void ClearHosting()
	{
		lock (Sync) { if (Ready) SteamAPI_ISteamFriends_ClearRichPresence(friends); }
	}

	// friends that run the same AppID and host a co-op game right now
	public static List<HostInfo> FindHosts()
	{
		List<HostInfo> found = new List<HostInfo>();
		lock (Sync)
		{
			if (!Ready) return found;
			int n = SteamAPI_ISteamFriends_GetFriendCount(friends, FriendFlagImmediate);
			for (int i = 0; i < n; i++)
			{
				ulong id = SteamAPI_ISteamFriends_GetFriendByIndex(friends, i, FriendFlagImmediate);
				FriendGameInfo g;
				if (!SteamAPI_ISteamFriends_GetFriendGamePlayed(friends, id, out g)) continue;
				if ((uint)(g.GameId & 0xFFFFFF) != AppId) continue;
				SteamAPI_ISteamFriends_RequestFriendRichPresence(friends, id);
				if (Presence(id, PresenceKey) != "host") continue;
				HostInfo h;
				h.Id = id;
				h.Name = FriendName(id);
				h.Level = Presence(id, PresenceKey + "_level");
				found.Add(h);
			}
		}
		return found;
	}

	// every friend currently in this AppID, with their c2coop presence (for tunneltest list)
	public static List<string> DescribeFriendsInApp()
	{
		List<string> r = new List<string>();
		lock (Sync)
		{
			if (!Ready) return r;
			int n = SteamAPI_ISteamFriends_GetFriendCount(friends, FriendFlagImmediate);
			r.Add("друзей всего: " + n);
			for (int i = 0; i < n; i++)
			{
				ulong id = SteamAPI_ISteamFriends_GetFriendByIndex(friends, i, FriendFlagImmediate);
				FriendGameInfo g;
				if (!SteamAPI_ISteamFriends_GetFriendGamePlayed(friends, id, out g)) continue;
				SteamAPI_ISteamFriends_RequestFriendRichPresence(friends, id);
				r.Add(string.Format("  {0} ({1}): играет в {2}, c2coop={3}", FriendName(id), id, g.GameId & 0xFFFFFF, Presence(id, PresenceKey)));
			}
		}
		return r;
	}

	public static string FriendName(ulong id)
	{
		lock (Sync) { return Ready ? Utf8(SteamAPI_ISteamFriends_GetFriendPersonaName(friends, id)) : id.ToString(); }
	}

	public static bool IsFriend(ulong id)
	{
		lock (Sync) { return Ready && SteamAPI_ISteamFriends_GetFriendRelationship(friends, id) == RelationshipFriend; }
	}

	static string Presence(ulong id, string key)
	{
		return Utf8(SteamAPI_ISteamFriends_GetFriendRichPresence(friends, id, Z(key)));
	}

	// ---------------------------------------------------------------------------------------------
	// messages
	public const int SendUnreliable = 1 | 32;   // no Nagle delay; restart a broken session by itself
	public const int SendReliable = 8 | 32;

	// a SteamNetworkingIdentity for a SteamID (136 bytes, freed with FreeIdentity)
	public static IntPtr MakeIdentity(ulong id)
	{
		IntPtr p = Marshal.AllocHGlobal(IdentitySize);
		for (int i = 0; i < IdentitySize; i += 8) Marshal.WriteInt64(p, i, 0);
		Marshal.WriteInt32(p, 0, 16);   // k_ESteamNetworkingIdentityType_SteamID
		Marshal.WriteInt32(p, 4, 8);
		Marshal.WriteInt64(p, 8, (long)id);
		return p;
	}

	public static void FreeIdentity(IntPtr p) { if (p != IntPtr.Zero) Marshal.FreeHGlobal(p); }

	// EResult: 1 = OK
	public static int Send(IntPtr identity, byte[] data, int size, int flags, int channel)
	{
		lock (Sync) { return Ready ? SteamAPI_ISteamNetworkingMessages_SendMessageToUser(messages, identity, data, (uint)size, flags, channel) : 0; }
	}

	public static int Receive(int channel, IntPtr[] into)
	{
		lock (Sync) { return Ready ? SteamAPI_ISteamNetworkingMessages_ReceiveMessagesOnChannel(messages, channel, into, into.Length) : 0; }
	}

	// SteamNetworkingMessage_t: m_pData @0, m_cbSize @8, m_identityPeer @16
	public static ulong MessageSender(IntPtr m) { return SteamAPI_SteamNetworkingIdentity_GetSteamID64(IntPtr.Add(m, 16)); }

	public static int MessageCopy(IntPtr m, byte[] into)
	{
		int n = Math.Min(Marshal.ReadInt32(m, 8), into.Length);
		Marshal.Copy(Marshal.ReadIntPtr(m, 0), into, 0, n);
		return n;
	}

	public static void Release(IntPtr m) { SteamAPI_SteamNetworkingMessage_t_Release(m); }

	public static void CloseSession(IntPtr identity)
	{
		lock (Sync) { if (Ready) SteamAPI_ISteamNetworkingMessages_CloseSessionWithUser(messages, identity); }
	}

	// "ping 35 мс, через relay fra" / "напрямую"; null while there is no session
	public static string SessionText(IntPtr identity)
	{
		IntPtr info = Marshal.AllocHGlobal(ConnInfoSize), status = Marshal.AllocHGlobal(256);
		try
		{
			for (int i = 0; i < ConnInfoSize; i += 8) Marshal.WriteInt64(info, i, 0);
			for (int i = 0; i < 256; i += 8) Marshal.WriteInt64(status, i, 0);
			int state;
			lock (Sync)
			{
				if (!Ready) return null;
				state = SteamAPI_ISteamNetworkingMessages_GetSessionConnectionInfo(messages, identity, info, status);
			}
			if (state == 0) return null;
			if (state == 1 || state == 2) return "соединяется";
			if (state != 3) return "соединение закрыто (" + state + ")";
			int ping = Marshal.ReadInt32(status, 4);
			int relay = Marshal.ReadInt32(info, 172);
			return string.Format("ping {0} мс, {1}", ping, relay != 0 ? "через сервер Steam " + PopName(relay) : "напрямую");
		}
		finally
		{
			Marshal.FreeHGlobal(info);
			Marshal.FreeHGlobal(status);
		}
	}

	static string PopName(int pop)
	{
		StringBuilder sb = new StringBuilder();
		for (int shift = 24; shift >= 0; shift -= 8)
		{
			int c = (pop >> shift) & 0xFF;
			if (c >= 32 && c < 127) sb.Append((char)c);
		}
		return sb.ToString();
	}

	// SteamNetworkingMessagesSessionRequest_t: the remote identity at offset 0
	static void OnSessionRequest(IntPtr request)
	{
		ulong id = SteamAPI_SteamNetworkingIdentity_GetSteamID64(request);
		bool ok = AcceptAnyone || IsFriend(id);
		if (ok) SteamAPI_ISteamNetworkingMessages_AcceptSessionWithUser(messages, request);
		Log(string.Format("Steam: {0} ({1}) {2}", FriendName(id), id, ok ? "подключается" : "не в друзьях — отклонено"));
	}

	// SteamNetworkingMessagesSessionFailed_t: SteamNetConnectionInfo_t (end reason @180, debug text @184)
	static void OnSessionFailed(IntPtr failed)
	{
		ulong id = SteamAPI_SteamNetworkingIdentity_GetSteamID64(failed);
		Log(string.Format("Steam: связь с {0} не удалась ({1}: {2})", FriendName(id), Marshal.ReadInt32(failed, 180), Ascii(IntPtr.Add(failed, 184), 128)));
	}

	// ---------------------------------------------------------------------------------------------
	// marshalling
	const int IdentitySize = 136;
	const int ConnInfoSize = 704;

	[StructLayout(LayoutKind.Sequential, Pack = 8)]
	struct FriendGameInfo { public ulong GameId; public uint GameIp; public ushort GamePort, QueryPort; public ulong Lobby; }

	[UnmanagedFunctionPointer(CallingConvention.Cdecl)] delegate void SessionFn(IntPtr param);

	static byte[] Z(string s) { return Encoding.UTF8.GetBytes(s + "\0"); }

	static string Utf8(IntPtr p)
	{
		if (p == IntPtr.Zero) return "";
		int n = 0;
		while (Marshal.ReadByte(p, n) != 0) n++;
		byte[] b = new byte[n];
		Marshal.Copy(p, b, 0, n);
		return Encoding.UTF8.GetString(b);
	}

	static string Ascii(IntPtr p, int max)
	{
		StringBuilder sb = new StringBuilder();
		for (int i = 0; i < max; i++)
		{
			byte c = Marshal.ReadByte(p, i);
			if (c == 0) break;
			sb.Append(c >= 32 && c < 127 ? (char)c : '?');
		}
		return sb.ToString();
	}

	[DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern IntPtr LoadLibraryW(string path);
	[DllImport(Dll, CallingConvention = CallingConvention.Cdecl)] [return: MarshalAs(UnmanagedType.I1)] static extern bool SteamAPI_Init();
	[DllImport(Dll, CallingConvention = CallingConvention.Cdecl)] static extern void SteamAPI_Shutdown();
	[DllImport(Dll, CallingConvention = CallingConvention.Cdecl)] static extern void SteamAPI_RunCallbacks();
	[DllImport(Dll, CallingConvention = CallingConvention.Cdecl)] static extern void SteamAPI_ReleaseCurrentThreadMemory();
	[DllImport(Dll, CallingConvention = CallingConvention.Cdecl)] static extern IntPtr SteamAPI_SteamFriends_v017();
	[DllImport(Dll, CallingConvention = CallingConvention.Cdecl)] static extern IntPtr SteamAPI_SteamUser_v021();
	[DllImport(Dll, CallingConvention = CallingConvention.Cdecl)] static extern IntPtr SteamAPI_SteamNetworkingMessages_SteamAPI_v002();
	[DllImport(Dll, CallingConvention = CallingConvention.Cdecl)] static extern IntPtr SteamAPI_SteamNetworkingUtils_SteamAPI_v004();
	[DllImport(Dll, CallingConvention = CallingConvention.Cdecl)] static extern IntPtr SteamAPI_SteamNetworkingSockets_SteamAPI_v012();
	[DllImport(Dll, CallingConvention = CallingConvention.Cdecl)] static extern ulong SteamAPI_ISteamUser_GetSteamID(IntPtr self);
	[DllImport(Dll, CallingConvention = CallingConvention.Cdecl)] static extern IntPtr SteamAPI_ISteamFriends_GetPersonaName(IntPtr self);
	[DllImport(Dll, CallingConvention = CallingConvention.Cdecl)] static extern int SteamAPI_ISteamFriends_GetFriendCount(IntPtr self, int flags);
	[DllImport(Dll, CallingConvention = CallingConvention.Cdecl)] static extern ulong SteamAPI_ISteamFriends_GetFriendByIndex(IntPtr self, int index, int flags);
	[DllImport(Dll, CallingConvention = CallingConvention.Cdecl)] static extern IntPtr SteamAPI_ISteamFriends_GetFriendPersonaName(IntPtr self, ulong id);
	[DllImport(Dll, CallingConvention = CallingConvention.Cdecl)] static extern int SteamAPI_ISteamFriends_GetFriendRelationship(IntPtr self, ulong id);
	[DllImport(Dll, CallingConvention = CallingConvention.Cdecl)] [return: MarshalAs(UnmanagedType.I1)] static extern bool SteamAPI_ISteamFriends_GetFriendGamePlayed(IntPtr self, ulong id, out FriendGameInfo info);
	[DllImport(Dll, CallingConvention = CallingConvention.Cdecl)] static extern IntPtr SteamAPI_ISteamFriends_GetFriendRichPresence(IntPtr self, ulong id, byte[] key);
	[DllImport(Dll, CallingConvention = CallingConvention.Cdecl)] static extern void SteamAPI_ISteamFriends_RequestFriendRichPresence(IntPtr self, ulong id);
	[DllImport(Dll, CallingConvention = CallingConvention.Cdecl)] [return: MarshalAs(UnmanagedType.I1)] static extern bool SteamAPI_ISteamFriends_SetRichPresence(IntPtr self, byte[] key, byte[] value);
	[DllImport(Dll, CallingConvention = CallingConvention.Cdecl)] static extern void SteamAPI_ISteamFriends_ClearRichPresence(IntPtr self);
	[DllImport(Dll, CallingConvention = CallingConvention.Cdecl)] static extern void SteamAPI_ISteamNetworkingUtils_InitRelayNetworkAccess(IntPtr self);
	[DllImport(Dll, CallingConvention = CallingConvention.Cdecl)] static extern int SteamAPI_ISteamNetworkingUtils_GetRelayNetworkStatus(IntPtr self, IntPtr details);
	[DllImport(Dll, CallingConvention = CallingConvention.Cdecl)] [return: MarshalAs(UnmanagedType.I1)] static extern bool SteamAPI_ISteamNetworkingUtils_SetGlobalCallback_MessagesSessionRequest(IntPtr self, SessionFn fn);
	[DllImport(Dll, CallingConvention = CallingConvention.Cdecl)] [return: MarshalAs(UnmanagedType.I1)] static extern bool SteamAPI_ISteamNetworkingUtils_SetGlobalCallback_MessagesSessionFailed(IntPtr self, SessionFn fn);
	[DllImport(Dll, CallingConvention = CallingConvention.Cdecl)] static extern int SteamAPI_ISteamNetworkingMessages_SendMessageToUser(IntPtr self, IntPtr identity, byte[] data, uint size, int flags, int channel);
	[DllImport(Dll, CallingConvention = CallingConvention.Cdecl)] static extern int SteamAPI_ISteamNetworkingMessages_ReceiveMessagesOnChannel(IntPtr self, int channel, [Out] IntPtr[] messages, int max);
	[DllImport(Dll, CallingConvention = CallingConvention.Cdecl)] [return: MarshalAs(UnmanagedType.I1)] static extern bool SteamAPI_ISteamNetworkingMessages_AcceptSessionWithUser(IntPtr self, IntPtr identity);
	[DllImport(Dll, CallingConvention = CallingConvention.Cdecl)] [return: MarshalAs(UnmanagedType.I1)] static extern bool SteamAPI_ISteamNetworkingMessages_CloseSessionWithUser(IntPtr self, IntPtr identity);
	[DllImport(Dll, CallingConvention = CallingConvention.Cdecl)] static extern int SteamAPI_ISteamNetworkingMessages_GetSessionConnectionInfo(IntPtr self, IntPtr identity, IntPtr info, IntPtr status);
	[DllImport(Dll, CallingConvention = CallingConvention.Cdecl)] static extern void SteamAPI_SteamNetworkingMessage_t_Release(IntPtr message);
	[DllImport(Dll, CallingConvention = CallingConvention.Cdecl)] static extern ulong SteamAPI_SteamNetworkingIdentity_GetSteamID64(IntPtr identity);
	[DllImport(Dll, CallingConvention = CallingConvention.Cdecl)] static extern void SteamAPI_ISteamNetworkingSockets_RunCallbacks(IntPtr self);
}

// Carries the game's UDP packets over Steam. Runs its own thread; Log and Status are safe to read
// from the UI thread (Log is raised on the tunnel thread).
class SteamTunnel
{
	const int ChData = 0, ChControl = 1;
	const int PeerTimeoutSeconds = 120;
	static readonly byte[] Hello = Encoding.ASCII.GetBytes("C2COOP HELLO 1");
	static readonly byte[] Welcome = Encoding.ASCII.GetBytes("C2COOP WELCOME 1");
	// Control and unreliable data travel on independent Steam channels. A new game's
	// first UDP packet must wait for GAMEACK; every data packet also carries its game
	// token so a delayed old packet cannot enter the replacement socket (2026-11-04).
	const string NewGamePrefix = "C2COOP NEWGAME 2 ", GameAckPrefix = "C2COOP GAMEACK 2 ";
	const int DataHeader = 20; // "C2D2" + 16-byte game token

	public readonly bool IsHost;
	public readonly int Port;            // host: the game's sv_port; client: local port the game connects to
	public readonly ulong HostId;        // client only
	public volatile string Status = "";
	public Action<string> Log = delegate { };

	class Peer
	{
		public ulong Id;
		public string Name;
		public IntPtr Identity;
		public Socket Udp;              // host: talks to the game's sv_port
		public DateTime Seen;
		public long PacketsIn, PacketsOut;
		public byte[] GameToken;
		public string GameNonce;
		public readonly HashSet<string> RetiredGames = new HashSet<string>();
		public readonly Queue<string> RetiredOrder = new Queue<string>();
	}

	readonly Dictionary<ulong, Peer> peers = new Dictionary<ulong, Peer>();
	Socket clientUdp;                    // client: the game sends here
	EndPoint gameEndPoint;               // client: where the game sends from
	IntPtr hostIdentity;
	bool welcomed;
	byte[] gameToken, newGameControl;
	string gameNonce;
	bool waitingForGame;
	DateTime lastNewGame;
	readonly Queue<byte[]> pendingGame = new Queue<byte[]>();
	volatile bool resetLocalGame;
	DateTime hostSeen, lastHello, lastReport, lastLogged;
	long clientIn, clientOut;
	long sendFailures;
	int lastSendResult;
	Thread thread;
	volatile bool stop;

	SteamTunnel(bool isHost, int port, ulong hostId)
	{
		IsHost = isHost;
		Port = port;
		HostId = hostId;
	}

	public static SteamTunnel StartHost(int gamePort, Action<string> log)
	{
		SteamTunnel t = new SteamTunnel(true, gamePort, 0);
		if (log != null) t.Log = log;
		t.Start();
		return t;
	}

	// throws SocketException when the local port is taken
	public static SteamTunnel StartClient(ulong hostId, int localPort, Action<string> log)
	{
		SteamTunnel t = new SteamTunnel(false, localPort, hostId);
		if (log != null) t.Log = log;
		t.clientUdp = LocalSocket(localPort);
		t.hostIdentity = Steam.MakeIdentity(hostId);
		t.Start();
		return t;
	}

	void Start()
	{
		thread = new Thread(Run);
		thread.IsBackground = true;
		thread.Name = "SteamTunnel";
		thread.Start();
	}

	public void Stop()
	{
		stop = true;
		// Never let the caller shut Steam down while its native calls or cleanup
		// are still running on this thread.
		if (thread != null && !thread.Join(5000))
			throw new TimeoutException("Steam tunnel worker did not stop; Steam API is still in use");
	}

	// Called after the launcher stopped the old process, before it launches a new one.
	// This also handles Windows reusing exactly the same local UDP source port.
	public void BeginNewGame() { if (!IsHost) resetLocalGame = true; }

	static Socket LocalSocket(int port)
	{
		Socket s = new Socket(AddressFamily.InterNetwork, SocketType.Dgram, ProtocolType.Udp);
		// no WSAECONNRESET from ICMP "port unreachable" while the game is not listening yet
		s.IOControl(-1744830452 /* SIO_UDP_CONNRESET */, new byte[] { 0 }, null);
		s.Bind(new IPEndPoint(IPAddress.Loopback, port));
		return s;
	}

	void Run()
	{
		timeBeginPeriod(1);
		byte[] buf = new byte[65536];
		IntPtr[] msgs = new IntPtr[64];
		IPEndPoint gamePort = new IPEndPoint(IPAddress.Loopback, Port);
		Log(IsHost
			? "Steam: хост ждёт друзей, игра на UDP " + Port
			: "Steam: соединение с " + Steam.FriendName(HostId) + ", игра подключается к 127.0.0.1:" + Port);
		try
		{
			while (!stop)
			{
				if (!IsHost && resetLocalGame)
				{
					resetLocalGame = false;
					gameEndPoint = null; gameToken = null; newGameControl = null;
					pendingGame.Clear(); waitingForGame = true;
					for (int discard = 0; discard < 128 && clientUdp.Available > 0; discard++) SafeReceive(clientUdp, buf);
				}
				Steam.Pump();
				bool busy = false;

				// Steam -> game
				int n;
				while (!stop && (n = Steam.Receive(ChData, msgs)) > 0)
				{
					busy = true;
					for (int i = 0; i < n; i++)
					{
						ulong from = Steam.MessageSender(msgs[i]);
						int size = Steam.MessageCopy(msgs[i], buf);
						Steam.Release(msgs[i]);
						if (IsHost)
						{
							Peer p = GetPeer(from);
							if (p == null || !DataMatches(buf, size, p.GameToken)) continue;
							Buffer.BlockCopy(buf, DataHeader, buf, 0, size - DataHeader); size -= DataHeader;
							p.Seen = DateTime.Now;
							p.PacketsIn++;
							SafeSendTo(p.Udp, buf, size, gamePort);
						}
						else if (from == HostId && !waitingForGame && DataMatches(buf, size, gameToken))
						{
							Buffer.BlockCopy(buf, DataHeader, buf, 0, size - DataHeader); size -= DataHeader;
							hostSeen = DateTime.Now;
							clientIn++;
							if (!welcomed) { welcomed = true; Log("Steam: хост на связи"); }
							if (gameEndPoint != null) SafeSendTo(clientUdp, buf, size, gameEndPoint);
						}
					}
				}
				while (!stop && (n = Steam.Receive(ChControl, msgs)) > 0)
				{
					for (int i = 0; i < n; i++)
					{
						ulong from = Steam.MessageSender(msgs[i]);
						int size = Steam.MessageCopy(msgs[i], buf);
						Steam.Release(msgs[i]);
						string text = Encoding.ASCII.GetString(buf, 0, size);
						if (IsHost && text.StartsWith("C2COOP HELLO"))
						{
							Peer p = GetPeer(from);
							if (p != null) { p.Seen = DateTime.Now; Steam.Send(p.Identity, Welcome, Welcome.Length, Steam.SendReliable, ChControl); }
						}
						else if (IsHost && text.StartsWith(NewGamePrefix, StringComparison.Ordinal))
						{
							string nonce = text.Substring(NewGamePrefix.Length);
							Guid parsed;
							if (!Guid.TryParseExact(nonce, "N", out parsed)) continue;
							Peer p = GetPeer(from);
							if (p != null)
							{
								p.Seen = DateTime.Now;
								if (p.RetiredGames.Contains(nonce)) continue;
								byte[] token = parsed.ToByteArray();
								if (!TokensEqual(p.GameToken, token))
								{
									// Bind before closing so Windows cannot hand back the old port.
									Socket replacement = LocalSocket(0), old = p.Udp;
									if (p.GameNonce != null)
									{
										p.RetiredGames.Add(p.GameNonce); p.RetiredOrder.Enqueue(p.GameNonce);
										if (p.RetiredOrder.Count > 256) p.RetiredGames.Remove(p.RetiredOrder.Dequeue());
									}
									p.Udp = replacement; p.GameToken = token; p.GameNonce = nonce; old.Close();
									Log("Steam: " + p.Name + " — новый игровой сеанс " + nonce.Substring(0, 8));
								}
								byte[] ack = Encoding.ASCII.GetBytes(GameAckPrefix + nonce);
								Steam.Send(p.Identity, ack, ack.Length, Steam.SendReliable, ChControl);
							}
						}
						else if (!IsHost && from == HostId && text == GameAckPrefix + gameNonce)
						{
							waitingForGame = false; hostSeen = DateTime.Now;
							while (pendingGame.Count > 0)
							{
								byte[] packet = pendingGame.Dequeue();
								SendData(hostIdentity, packet, packet.Length, gameToken); clientOut++;
							}
						}
						else if (!IsHost && from == HostId && text.StartsWith("C2COOP WELCOME"))
						{
							hostSeen = DateTime.Now;
							if (!welcomed) { welcomed = true; Log("Steam: хост на связи"); }
						}
					}
				}

				// game -> Steam
				if (IsHost)
				{
					foreach (Peer p in peers.Values)
					{
						while (!stop && p.Udp.Available > 0)
						{
							busy = true;
							int size = SafeReceive(p.Udp, buf);
							if (size <= 0) break;
							p.PacketsOut++;
							SendData(p.Identity, buf, size, p.GameToken);
						}
					}
				}
				else
				{
					while (!stop && clientUdp.Available > 0)
					{
						busy = true;
						EndPoint ep = new IPEndPoint(IPAddress.Any, 0);
						int size;
						try { size = clientUdp.ReceiveFrom(buf, ref ep); } catch (SocketException) { break; }
						if (gameEndPoint == null || !ep.Equals(gameEndPoint))
						{
							gameNonce = Guid.NewGuid().ToString("N"); gameToken = new Guid(gameNonce).ToByteArray();
							newGameControl = Encoding.ASCII.GetBytes(NewGamePrefix + gameNonce);
							waitingForGame = true; pendingGame.Clear(); lastNewGame = DateTime.Now;
							Steam.Send(hostIdentity, newGameControl, newGameControl.Length, Steam.SendReliable, ChControl);
							Log("Steam: ожидаем подтверждение игрового сеанса " + gameNonce.Substring(0, 8));
						}
						gameEndPoint = ep;
						if (waitingForGame)
						{
							if (pendingGame.Count < 64)
							{
								byte[] packet = new byte[size]; Buffer.BlockCopy(buf, 0, packet, 0, size);
								pendingGame.Enqueue(packet);
							}
						}
						else { clientOut++; SendData(hostIdentity, buf, size, gameToken); }
					}
					if (waitingForGame && newGameControl != null && (DateTime.Now - lastNewGame).TotalSeconds >= 2)
					{
						lastNewGame = DateTime.Now;
						Steam.Send(hostIdentity, newGameControl, newGameControl.Length, Steam.SendReliable, ChControl);
					}
					if (!welcomed && (DateTime.Now - lastHello).TotalSeconds >= 2)
					{
						lastHello = DateTime.Now;
						Steam.Send(hostIdentity, Hello, Hello.Length, Steam.SendReliable, ChControl);
					}
				}

				Housekeeping();
				if (!busy) Wait();
			}
		}
		catch (Exception ex)
		{
			Log("Steam: туннель остановлен из-за ошибки: " + ex.Message);
			Status = "ошибка туннеля";
		}
		finally
		{
			foreach (Peer p in peers.Values) { Steam.CloseSession(p.Identity); Steam.FreeIdentity(p.Identity); p.Udp.Close(); }
			peers.Clear();
			if (clientUdp != null) clientUdp.Close();
			if (hostIdentity != IntPtr.Zero) { Steam.CloseSession(hostIdentity); Steam.FreeIdentity(hostIdentity); hostIdentity = IntPtr.Zero; }
			Steam.ReleaseThreadMemory();
			timeEndPeriod(1);
		}
	}

	// waits up to 1 ms for game packets (Steam has no handle to wait on, so it is polled)
	void Wait()
	{
		List<Socket> read = new List<Socket>();
		if (IsHost) foreach (Peer p in peers.Values) read.Add(p.Udp);
		else read.Add(clientUdp);
		if (read.Count == 0) { Thread.Sleep(1); return; }
		try { Socket.Select(read, null, null, 1000); } catch (SocketException) { Thread.Sleep(1); }
	}

	Peer GetPeer(ulong id)
	{
		Peer p;
		if (peers.TryGetValue(id, out p)) return p;
		if (!Steam.AcceptAnyone && !Steam.IsFriend(id)) return null;
		p = new Peer();
		p.Id = id;
		p.Name = Steam.FriendName(id);
		p.Identity = Steam.MakeIdentity(id);
		p.Udp = LocalSocket(0);
		p.Seen = DateTime.Now;
		peers[id] = p;
		Log("Steam: подключился " + p.Name);
		return p;
	}

	void Housekeeping()
	{
		DateTime now = DateTime.Now;
		if ((now - lastReport).TotalSeconds < 5) return;
		lastReport = now;
		bool log = (now - lastLogged).TotalSeconds >= 30;
		if (log) lastLogged = now;
		if (IsHost)
		{
			List<ulong> gone = new List<ulong>();
			List<string> parts = new List<string>();
			foreach (Peer p in peers.Values)
			{
				if ((now - p.Seen).TotalSeconds > PeerTimeoutSeconds) { gone.Add(p.Id); continue; }
				parts.Add(p.Name + ": " + (Steam.SessionText(p.Identity) ?? "нет сессии") +
					(log ? string.Format(" (пакетов: от друга {0}, к другу {1})", p.PacketsIn, p.PacketsOut) : ""));
			}
			foreach (ulong id in gone)
			{
				Peer p = peers[id];
				Log("Steam: " + p.Name + " отключился");
				Steam.CloseSession(p.Identity);
				Steam.FreeIdentity(p.Identity);
				p.Udp.Close();
				peers.Remove(id);
			}
			Status = parts.Count == 0
				? "Steam: ждём друзей (сеть Steam " + Steam.RelayStatusText(Steam.RelayStatus()) + ")"
				: "Steam: " + string.Join("; ", parts.ToArray());
		}
		else
		{
			string s = Steam.SessionText(hostIdentity);
			bool silent = welcomed && (now - hostSeen).TotalSeconds > 15;
			Status = !welcomed ? "Steam: ищем хоста " + Steam.FriendName(HostId) + "... " + (s ?? "")
				: silent ? "Steam: хост не отвечает" : "Steam: хост " + Steam.FriendName(HostId) + ", " + (s ?? "");
		}
		if (log)
		{
			string counters = IsHost ? "" : string.Format(" (пакетов: к хосту {0}, от хоста {1})", clientOut, clientIn);
			if (sendFailures > 0) counters += string.Format(" [не отправлено {0}, код Steam {1}]", sendFailures, lastSendResult);
			Log(Status + counters);
		}
	}

	static bool TokensEqual(byte[] a, byte[] b)
	{
		if (a == null || b == null || a.Length != 16 || b.Length != 16) return false;
		for (int i = 0; i < 16; i++) if (a[i] != b[i]) return false;
		return true;
	}

	static bool DataMatches(byte[] packet, int size, byte[] token)
	{
		if (size <= DataHeader || token == null || packet[0] != 67 || packet[1] != 50 || packet[2] != 68 || packet[3] != 50) return false;
		for (int i = 0; i < 16; i++) if (packet[i + 4] != token[i]) return false;
		return true;
	}

	void SendData(IntPtr identity, byte[] buf, int size, byte[] token)
	{
		if (token == null) return;
		byte[] packet = new byte[size + DataHeader];
		packet[0] = 67; packet[1] = 50; packet[2] = 68; packet[3] = 50;
		Buffer.BlockCopy(token, 0, packet, 4, 16); Buffer.BlockCopy(buf, 0, packet, DataHeader, size);
		int r = Steam.Send(identity, packet, packet.Length, Steam.SendUnreliable, ChData);
		if (r != 1) { sendFailures++; lastSendResult = r; }
	}

	static void SafeSendTo(Socket s, byte[] buf, int size, EndPoint to)
	{
		try { s.SendTo(buf, 0, size, SocketFlags.None, to); } catch (SocketException) { }
	}

	static int SafeReceive(Socket s, byte[] buf)
	{
		try { return s.Receive(buf); } catch (SocketException) { return -1; }
	}

	[DllImport("winmm.dll")] static extern uint timeBeginPeriod(uint ms);
	[DllImport("winmm.dll")] static extern uint timeEndPeriod(uint ms);
}
