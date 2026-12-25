param(
    [Parameter(Mandatory)][ValidateSet("x64","arm64")][string]$Arch,
    [Parameter(Mandatory)][string]$Engine,
    [string]$Output = "out"
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$stage = Join-Path ([IO.Path]::GetTempPath()) ("kit-pack-" + [guid]::NewGuid())
$kit = Join-Path $stage herdr-kit
try {
    New-Item -ItemType Directory -Path $kit -Force | Out-Null
    New-Item -ItemType Directory -Path $Output -Force | Out-Null
    Copy-Item -LiteralPath $Engine -Destination "$kit/herdr-kitd.exe"
    Copy-Item -LiteralPath "$root/herdr/mods/kit" -Destination "$kit/mod" -Recurse
    Copy-Item -LiteralPath "$root/LICENSE","$root/THIRD_PARTY.md" -Destination $kit
    foreach ($file in 'gpui-kit.d.ts','jsconfig.json') {
        if (Test-Path -LiteralPath "$kit/mod/$file") { Remove-Item -LiteralPath "$kit/mod/$file" }
    }
    $name = "herdr-kit-windows-$Arch.zip"
    $zip = Join-Path (Resolve-Path $Output) $name
    tar.exe -a -cf $zip -C $stage herdr-kit
    if ($LASTEXITCODE) { throw 'Packaging failed' }
    $hash = (Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash.ToLowerInvariant()
    [IO.File]::WriteAllText((Join-Path (Resolve-Path $Output) SHA256SUMS), "$hash  $name" + [char]10)
} finally {
    if ((Resolve-Path -LiteralPath $stage).Path -eq [IO.Path]::GetFullPath($stage)) {
        Remove-Item -LiteralPath $stage -Force -Recurse
    }
}
