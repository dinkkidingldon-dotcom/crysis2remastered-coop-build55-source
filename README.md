# Crysis 2 Remastered Co-op · Build 55 DLL source

This snapshot contains the C# sources used to compile `C2Core.dll`, the in-process module in Build 55 of the Windows Steam campaign co-op mod. The remaining release files are PowerShell and batch scripts, Lua and XML changes in game PAKs, and documentation.

The module runs in the co-op copy of game build `9461303`. It connects the in-game Co-op menu to Steam friends and Steam Networking Messages, manages host and client sessions, and bridges level transitions and host checkpoints. Version-specific hooks work with the game process's memory. The DLL can be compiled without installing Steam or the game.

## Build on Windows x64

Use PowerShell and the 64-bit C# compiler included with .NET Framework 4.8 or 4.8.1. From the directory containing these sources, run:

```powershell
.\build.ps1
```

The output is `out\C2Core.dll`. The script compiles an optimized x64 library with the release source order and with test symbols disabled. The legacy .NET Framework compiler emits a fresh PE timestamp and module version ID on each build.

[Nexus Mods file 69](https://www.nexusmods.com/crysis2remastered/mods/40?tab=files)
