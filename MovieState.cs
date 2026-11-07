// Read-only observer for the pinned Steam build's CMovieSystem. The Lua Movie API
// exposes play/stop, but cannot enumerate playing sequences or read their time.
// No code is injected and no game memory is written. Lua applies the host's movie
// state through Movie.PlaySequence/StopSequence and the stock mov_goToFrame command.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

sealed class MovieState : IDisposable
{
	public const string StateFile = "coop_movie_state.txt";
	const string OwnerFile = "coop_movie_owner.txt";
	static readonly CultureInfo Invariant = CultureInfo.InvariantCulture;
	readonly int processId;
	readonly string root, token, owner, temporary;
	readonly Action<string> log;
	readonly Thread thread;
	volatile bool stopping;
	IntPtr handle;
	long imageBase;
	int nextPlayId;
	Dictionary<string, Previous> previous = new Dictionary<string, Previous>(StringComparer.Ordinal);

	sealed class Previous { public long Node; public float Time; public int Id; }
	public int ProcessId { get { return processId; } }

	public MovieState(Process process, string folder, Action<string> logger)
	{
		processId = process.Id;
		root = Path.GetFullPath(folder).TrimEnd('\\');
		string expected = Path.Combine(root, "Bin64", "Crysis2Remastered.exe");
		if (!string.Equals(process.MainModule.FileName, expected, StringComparison.OrdinalIgnoreCase))
			throw new InvalidOperationException("Movie observer target is not this game copy");
		imageBase = process.MainModule.BaseAddress.ToInt64();
		log = logger ?? delegate { };
		token = Guid.NewGuid().ToString("N");
		owner = processId.ToString(Invariant) + ":" + token;
		temporary = Path.Combine(root, StateFile + "." + token + ".tmp");
		File.WriteAllText(Path.Combine(root, OwnerFile), owner, Encoding.ASCII);
		thread = new Thread(Run);
		thread.IsBackground = true;
		thread.Name = "CoopMovieState";
		thread.Start();
	}

	void Run()
	{
		bool reported = false;
		try
		{
			handle = OpenProcess(0x0410 /* query + read */, false, processId);
			if (handle == IntPtr.Zero) throw new IOException("Cannot read game movie state");
			while (!stopping)
			{
				uint exitCode;
				if (!GetExitCodeProcess(handle, out exitCode) || exitCode != 259) break;
				try
				{
					if (File.ReadAllText(Path.Combine(root, OwnerFile)).Trim() != owner) break;
					string text = Capture();
					if (text != null)
					{
						File.WriteAllText(temporary, text, new UTF8Encoding(false));
						if (stopping) break;
						string destination = Path.Combine(root, StateFile);
						if (File.Exists(destination)) File.Replace(temporary, destination, null);
						else File.Move(temporary, destination);
					}
				}
				catch (InvalidDataException ex)
				{
					if (!reported) { reported = true; log("[CoopMovie] " + ex.Message); }
				}
				catch (IOException) { /* list/file changed while reading; keep the last good sample */ }
				Thread.Sleep(100);
			}
		}
		catch (Exception ex) { log("[CoopMovie] " + ex.Message); }
		finally
		{
			if (handle != IntPtr.Zero) { CloseHandle(handle); handle = IntPtr.Zero; }
			try { if (File.Exists(temporary)) File.Delete(temporary); } catch { }
		}
	}

	string Capture()
	{
		long env = Pointer(imageBase + 0x230a470);
		if (env == 0) return null;
		long movie = Pointer(env + 0xd8);
		if (movie == 0) return null;
		// Version/layout guard: CMovieSystem's vtable in Steam build 9461303.
		if (Pointer(movie) != imageBase + 0x1b4feb8)
			throw new InvalidDataException("Unsupported movie system layout");
		long sentinel = Pointer(movie + 0x50);
		if (sentinel == 0) return null;
		long node = Pointer(sentinel);
		long first = node;
		bool paused = Read(movie + 0x71, 1)[0] != 0;
		long utc = (DateTime.UtcNow.Ticks - 621355968000000000L) / 10000;
		StringBuilder text = new StringBuilder();
		text.Append("COOPMOVIE1\t").Append(owner).Append('\t').Append(utc)
			.Append('\t').Append(paused ? "1" : "0").Append('\n');
		Dictionary<string, Previous> current = new Dictionary<string, Previous>(StringComparer.Ordinal);
		HashSet<long> visited = new HashSet<long>();
		while (node != sentinel)
		{
			if (node == 0 || visited.Count >= 128 || !visited.Add(node))
				throw new IOException("Movie list changed");
			byte[] entry = Read(node, 0x30);
			long sequence = BitConverter.ToInt64(entry, 0x10);
			long vtable = Pointer(sequence);
			if (Pointer(vtable + 0x18) != imageBase + 0x98b3d0)
				throw new InvalidDataException("Unsupported sequence layout");
			string name = CString(Pointer(sequence + 0x48)); // cached full name (GetName)
			if (name.Length == 0) name = CString(Pointer(sequence + 0x40));
			if (name.Length == 0 || name.IndexOfAny(new char[] { '\t', '\n', '\r', '"', ';' }) >= 0)
				throw new InvalidDataException("Invalid movie sequence name");
			float time = BitConverter.ToSingle(entry, 0x20);
			float end = BitConverter.ToSingle(entry, 0x1c);
			float speed = BitConverter.ToSingle(entry, 0x24);
			if (!Finite(time) || !Finite(end) || !Finite(speed)) throw new IOException("Movie timing changed");
			Previous old;
			int id = previous.TryGetValue(name, out old) && old.Node == node && time + 0.1f >= old.Time
				? old.Id : ++nextPlayId;
			current[name] = new Previous { Node = node, Time = time, Id = id };
			text.Append(id).Append('\t').Append(time.ToString("R", Invariant)).Append('\t')
				.Append(speed.ToString("R", Invariant)).Append('\t').Append(end.ToString("R", Invariant))
				.Append('\t').Append(name).Append('\n');
			node = BitConverter.ToInt64(entry, 0);
		}
		if (Pointer(sentinel) != first)
			throw new IOException("Movie list changed");
		text.Append("END\n");
		previous = current;
		return text.ToString();
	}

	static bool Finite(float value) { return !float.IsNaN(value) && !float.IsInfinity(value); }
	long Pointer(long address) { return BitConverter.ToInt64(Read(address, 8), 0); }
	byte[] Read(long address, int count)
	{
		byte[] bytes = new byte[count];
		UIntPtr read;
		if (address < 0x10000 || !ReadProcessMemory(handle, new IntPtr(address), bytes, new UIntPtr((uint)count), out read)
			|| read.ToUInt64() != (ulong)count) throw new IOException("Movie memory changed");
		return bytes;
	}
	string CString(long address)
	{
		if (address == 0) return "";
		List<byte> bytes = new List<byte>();
		for (int i = 0; i < 256; i++)
		{
			int count = Math.Min(64, Math.Min(256 - i, 4096 - (int)((address + i) & 4095)));
			byte[] part = Read(address + i, count);
			foreach (byte value in part)
			{
				if (value == 0) return Encoding.UTF8.GetString(bytes.ToArray());
				bytes.Add(value);
			}
			i += count - 1;
		}
		throw new InvalidDataException("Movie name too long");
	}

	public void Dispose()
	{
		stopping = true;
		if (thread != null && thread != Thread.CurrentThread) thread.Join(1500);
	}
	public static void RunForProcess(int id, string root)
	{
		try
		{
			using (Process process = Process.GetProcessById(id))
			using (MovieState observer = new MovieState(process, root, delegate(string s)
			{ try { File.AppendAllText(Path.Combine(root, "coop_movie_monitor.log"), s + Environment.NewLine); } catch { } }))
			{
				while (!process.WaitForExit(1000))
				{
					process.Refresh();
					if (process.Threads.Count == 0) break;
				}
			}
		}
		catch { /* background helper must never create a modal dialog */ }
	}
	[DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr OpenProcess(int access, bool inherit, int id);
	[DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
	[DllImport("kernel32.dll")] static extern bool GetExitCodeProcess(IntPtr handle, out uint code);
	[DllImport("kernel32.dll", SetLastError = true)] static extern bool ReadProcessMemory(IntPtr handle,
		IntPtr address, byte[] buffer, UIntPtr count, out UIntPtr read);
}
