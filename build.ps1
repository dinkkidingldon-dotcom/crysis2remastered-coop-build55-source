$ErrorActionPreference = 'Stop'
$compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path -LiteralPath $compiler -PathType Leaf)) {
    throw 'The 64-bit .NET Framework C# compiler is required.'
}

$sources = @(
    'C2Core.cs', 'NativeFrame.cs', 'Session.cs', 'NativeCampaign.cs',
    'NativeTransition.cs', 'MenuStartupGuard.cs', 'NativeWeaponAudio.cs',
    'NativeFriendMenu.cs', 'NativeCheckpoint.cs', 'Checkpoints.cs',
    'SteamTunnel.cs', 'MovieState.cs'
)
$sourcePaths = $sources | ForEach-Object { Join-Path $PSScriptRoot $_ }
$outputDirectory = Join-Path $PSScriptRoot 'out'
New-Item -Path $outputDirectory -ItemType Directory -Force | Out-Null
$output = Join-Path $outputDirectory 'C2Core.dll'

& $compiler /nologo /target:library /platform:x64 /optimize+ /codepage:65001 "/out:$output" @sourcePaths
if ($LASTEXITCODE -ne 0) {
    throw "C2Core.dll compilation failed with exit code $LASTEXITCODE."
}
Get-Item -LiteralPath $output
