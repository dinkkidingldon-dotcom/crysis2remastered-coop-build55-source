using System;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;

// Host-owned slots point to unique native generations. Publishing the small
// slot record last keeps an unsuccessful save from replacing a working slot.
static class Checkpoints
{
    sealed class Record
    {
        internal string Name,File,Map,Time,WorldHash,InventoryHash,NativeHash;
    }
    sealed class Options:IDisposable
    {
        readonly string[] names={"g_saveLoadUseExportedEntityList","g_saveLoadBasicEntityOptimization","g_useXMLCPBinForSaveLoad","es_layerSaveLoadSerialization"};
        readonly int[] old=new int[4];int applied;
        internal Options(){try{for(int i=0;i<names.Length;i++){old[i]=C.VariableInt(names[i]);C.Run(names[i]+" "+(i==3?1:0));applied++;}}catch{Dispose();throw;}}
        public void Dispose(){for(int i=applied-1;i>=0;i--)C.Run(names[i]+" "+old[i]);applied=0;}
    }
    static string operation,ticket,nativeName,saveFolder,stagedMap;
    static int slot,phase,stableLength;
    static DateTime at,deadline;
    static Record loading;
    static string Root(string name){return Path.Combine(C.Root,name);}
    [DllImport("shell32.dll")] static extern int SHGetKnownFolderPath(ref Guid id,uint flags,IntPtr token,out IntPtr path);
    static string SaveFolder()
    {
        string folder=C.VariableText("sys_user_folder");
        if(Path.IsPathRooted(folder))return Path.Combine(folder,"SaveGames");
        if(!Regex.IsMatch(folder??"","^[^\\\\/:*?\"<>|\r\n]{1,128}$") || folder=="." || folder=="..")throw new IOException("Invalid game profile folder");
        Guid id=new Guid("4c5c32ff-bb9d-43b0-b5b4-2d72e54eaaa4");IntPtr pointer;
        if(SHGetKnownFolderPath(ref id,0,IntPtr.Zero,out pointer)!=0)throw new IOException("Saved Games folder is unavailable");
        string saved;try{saved=Marshal.PtrToStringUni(pointer);}finally{Marshal.FreeCoTaskMem(pointer);}
        return Path.Combine(Path.Combine(saved,folder),"SaveGames");
    }
    static string Slots {get{return Path.Combine(saveFolder,"CoopSlots");}}
    static string State(string name,string extension){return Path.Combine(Slots,name+extension);}
    static string Info(int index){return Path.Combine(Slots,"slot"+index+".txt");}
    static string Hash(string path)
    {
        using(var stream=new FileStream(path,FileMode.Open,FileAccess.Read,FileShare.Read))
        using(var sha=SHA256.Create())return BitConverter.ToString(sha.ComputeHash(stream)).Replace("-","").ToLowerInvariant();
    }
    static bool Digest(string value){return Regex.IsMatch(value??"","^[a-f0-9]{64}$");}
    static bool ValidName(string name){return Regex.IsMatch(name??"","^coop_checkpoint_[1-3]_[a-f0-9]{16}\\.CSF$");}
    static Record Read(int index,bool verify)
    {
        string path=Info(index);if(!File.Exists(path))return null;
        if(new FileInfo(path).Length>4096)throw new InvalidDataException("Checkpoint record is too large");
        string[] lines=File.ReadAllLines(path,Encoding.UTF8);
        if(lines.Length!=8 || lines[0]!="C2COOP_CHECKPOINT_1" || !ValidName(lines[1]) ||
           Path.GetFileName(lines[2])!=lines[2] || lines[2].Length>200 ||
           !(lines[2]==lines[1] || lines[2].EndsWith("_"+lines[1],StringComparison.Ordinal)) ||
           !Session.ValidLevel(lines[3]) || !Digest(lines[5]) || !Digest(lines[6]) || !Digest(lines[7]))throw new InvalidDataException("Invalid checkpoint record");
        DateTime stamp;if(!DateTime.TryParse(lines[4],CultureInfo.InvariantCulture,DateTimeStyles.RoundtripKind,out stamp))throw new InvalidDataException("Invalid checkpoint date");
        var record=new Record{Name=lines[1],File=lines[2],Map=lines[3],Time=lines[4],NativeHash=lines[5],InventoryHash=lines[6],WorldHash=lines[7]};
        if(verify && (Hash(State(record.Name,".native"))!=record.NativeHash || Hash(State(record.Name,".inventory"))!=record.InventoryHash || Hash(State(record.Name,".world"))!=record.WorldHash))
            throw new InvalidDataException("Checkpoint data is missing or changed");
        return record;
    }
    static void Message(string key)
    {
        C.Log("Checkpoint: "+key);
        File.WriteAllText(Root("coop_checkpoint_notice.txt"),"@"+key,new UTF8Encoding(false));
    }
    internal static void Request(string[] args)
    {
        int index;
        if(args.Length!=2 || (args[0]!="save" && args[0]!="load") || !int.TryParse(args[1],out index) || index<1 || index>3)throw new ArgumentException("Invalid checkpoint operation");
        if(operation!=null){Message("coop_checkpoint_busy");return;}
        if(!Session.ActiveHost){Message("coop_checkpoint_host_only");return;}
        try{saveFolder=SaveFolder();Directory.CreateDirectory(Slots);}
        catch(Exception ex){C.Log("Checkpoint storage unavailable: "+ex.Message);Message("coop_checkpoint_failed");return;}
        Record record=null;
        if(args[0]=="load"){
            try{record=Read(index,true);if(record==null){Message("coop_checkpoint_empty");return;}}
            catch(Exception ex){C.Log("Checkpoint validation failed: "+ex.Message);Message("coop_checkpoint_invalid");return;}
        }
        operation=args[0];slot=index;phase=0;loading=record;
    }
    static void ClearStage()
    {
        foreach(string name in new[]{"coop_checkpoint_stage.ready","coop_checkpoint_stage.finished","coop_checkpoint_stage.error","coop_checkpoint_stage.inventory","coop_checkpoint_stage.world"})if(File.Exists(Root(name)))File.Delete(Root(name));
    }
    static void Lua(string action){File.WriteAllText(Root("coop_checkpoint_lua.txt"),action,new UTF8Encoding(false));}
    static bool Ack(string file,string value){return File.Exists(Root(file)) && File.ReadAllText(Root(file)).Trim()==value;}
    static void LuaError(){if(File.Exists(Root("coop_checkpoint_stage.error")))throw new InvalidOperationException("Checkpoint script: "+File.ReadAllText(Root("coop_checkpoint_stage.error")));}
    static void Save()
    {
        if(!Session.ActiveHost)throw new InvalidOperationException("Host session ended before saving");
        if(phase==0){
            stagedMap=Session.CurrentLevel;ticket=Guid.NewGuid().ToString("N").Substring(0,16);
            nativeName="coop_checkpoint_"+slot+"_"+ticket+".CSF";ClearStage();
            Lua("prepare "+ticket);phase=1;deadline=DateTime.Now.AddSeconds(8);return;
        }
        if(phase==1){
            LuaError();
            if(!Ack("coop_checkpoint_stage.ready",ticket)){if(DateTime.Now>=deadline)throw new IOException("World snapshot preparation timed out");return;}
            bool accepted=false;
            try{
                using(var options=new Options())accepted=NativeCheckpoint.Save(nativeName);
            }finally{Lua("finish "+ticket);}
            if(!accepted){Message("coop_checkpoint_unavailable");operation=null;ClearStage();return;}
            phase=2;stableLength=-1;at=DateTime.Now.AddSeconds(0.5);deadline=DateTime.Now.AddSeconds(20);return;
        }
        if(DateTime.Now<at)return;at=DateTime.Now.AddSeconds(0.5);
        LuaError();if(!Ack("coop_checkpoint_stage.finished",ticket)){if(DateTime.Now>=deadline)throw new IOException("Checkpoint snapshot cleanup timed out");return;}
        string file=null;
        foreach(string candidate in Directory.GetFiles(saveFolder,"*"+nativeName)){
            string name=Path.GetFileName(candidate);
            if(name==nativeName || name.EndsWith("_"+nativeName,StringComparison.Ordinal)){if(file!=null)throw new IOException("Ambiguous native checkpoint file");file=candidate;}
        }
        int length=file==null?0:checked((int)new FileInfo(file).Length);
        if(length<=1000 || stableLength!=length){stableLength=length;if(DateTime.Now>=deadline)throw new IOException("Checkpoint writer did not finish");return;}
        // An exclusive open also verifies the engine has released its writer.
        using(var complete=new FileStream(file,FileMode.Open,FileAccess.Read,FileShare.None)){}
        string inventory=Root("coop_checkpoint_stage.inventory"),world=Root("coop_checkpoint_stage.world");
        if(new FileInfo(inventory).Length>16000 || new FileInfo(world).Length>1048576)throw new InvalidDataException("Checkpoint supplement is too large");
        // The engine may rewrite its working save during a load. Keep the
        // committed generation separate so repeated loads use identical data.
        File.Copy(file,State(nativeName,".native"),true);
        File.Copy(inventory,State(nativeName,".inventory"),true);File.Copy(world,State(nativeName,".world"),true);
        string[] lines={"C2COOP_CHECKPOINT_1",nativeName,Path.GetFileName(file),stagedMap,DateTime.UtcNow.ToString("o",CultureInfo.InvariantCulture),Hash(State(nativeName,".native")),Hash(State(nativeName,".inventory")),Hash(State(nativeName,".world"))};
        string temporary=Info(slot)+"."+ticket+".tmp";File.WriteAllLines(temporary,lines,new UTF8Encoding(false));
        if(File.Exists(Info(slot)))File.Replace(temporary,Info(slot),Info(slot)+".bak");else File.Move(temporary,Info(slot));
        C.Log("Committed host checkpoint slot="+slot+" map="+stagedMap+" native="+Path.GetFileName(file));
        ClearStage();Message("coop_checkpoint_saved_"+slot);operation=null;
    }
    static void Load()
    {
        if(phase==0){
            // Validation precedes disconnect. A missing/corrupted slot cannot
            // terminate the current session.
            loading=Read(slot,true);if(loading==null)throw new IOException("Empty checkpoint slot");
            ticket=Guid.NewGuid().ToString("N").Substring(0,16);
            if(File.Exists(Root("coop_checkpoint_stage.error")))File.Delete(Root("coop_checkpoint_stage.error"));
            Lua("flush "+ticket);phase=1;deadline=DateTime.Now.AddSeconds(8);return;
        }
        LuaError();
        if(phase==1){
            if(!Ack("coop_checkpoint_stage.flushed",ticket)){if(DateTime.Now>=deadline)throw new IOException("Checkpoint profile flush timed out");return;}
            Session.BeginCheckpointLoad();phase=2;at=DateTime.Now.AddSeconds(1.5);deadline=DateTime.Now.AddSeconds(20);return;
        }
        if(phase==3){
            if(!File.Exists(Root("coop_checkpoint_restored.ready")) || !File.ReadAllText(Root("coop_checkpoint_restored.ready")).Trim().Equals(loading.Map,StringComparison.OrdinalIgnoreCase)){
                if(DateTime.Now>=deadline)throw new IOException("World synchronization snapshot was not restored");return;
            }
            Session.CompleteCheckpointLoad(loading.Map);
            File.Delete(Root("coop_checkpoint_restore.world"));File.Delete(Root("coop_checkpoint_restored.ready"));
            C.Log("Loaded host checkpoint slot="+slot+" map="+loading.Map+" in current process");
            Message("coop_checkpoint_loaded");operation=null;loading=null;return;
        }
        if(DateTime.Now<at)return;
        if(!Session.CheckpointContextEnded){if(DateTime.Now>=deadline)throw new IOException("Previous game context did not close");return;}
        File.Copy(State(loading.Name,".native"),Path.Combine(saveFolder,loading.File),true);
        File.Copy(State(loading.Name,".inventory"),Root("coop_campaign_inventory.txt"),true);
        File.Copy(State(loading.Name,".world"),Root("coop_checkpoint_restore.world"),true);
        if(File.Exists(Root("coop_checkpoint_restored.ready")))File.Delete(Root("coop_checkpoint_restored.ready"));
        Session.PrepareCheckpointLoad();
        bool accepted;using(var options=new Options())accepted=NativeCheckpoint.Load(loading.Name);
        if(!accepted)throw new IOException("The engine could not load the checkpoint");
        Lua("restore "+ticket);phase=3;deadline=DateTime.Now.AddSeconds(8);
    }
    internal static bool Tick()
    {
        if(operation==null)return false;
        string current=operation;
        try{if(current=="save")Save();else Load();}
        catch(IOException ex){
            // Native save writers may keep the file open for a few frames.
            if(current=="save" && phase>=1 && DateTime.Now<deadline)return true;
            Fail(current,ex);
        }
        catch(Exception ex){Fail(current,ex);}
        return true;
    }
    static void Fail(string current,Exception error)
    {
        C.Log("Checkpoint "+current+" failed: "+error);
        try{if(current=="save" && ticket!=null)Lua("finish "+ticket);else if(Session.CheckpointLoading)Session.CancelCheckpointLoad();}catch(Exception ex){C.Log("Checkpoint cleanup: "+ex.Message);}
        operation=null;loading=null;Message("coop_checkpoint_failed");
    }
    internal static void Shutdown(){operation=null;loading=null;NativeCheckpoint.Shutdown();}
}
