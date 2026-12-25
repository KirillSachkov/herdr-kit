# Run in Windows PowerShell or PowerShell 7. A checkout can build locally with -FromSource.
[CmdletBinding(DefaultParameterSetName='Release')]
param(
    [Parameter(ParameterSetName='Release')][ValidatePattern('^v[0-9]+\.[0-9]+\.[0-9]+(-[A-Za-z0-9.-]+)?$')][string]$Tag,
    [Parameter(Mandatory,ParameterSetName='Source')][switch]$FromSource
)
$ErrorActionPreference = 'Stop'
if ($env:OS -ne 'Windows_NT') { throw 'On Linux and macOS run install.sh.' }
function Install-KitPackage([string]$Engine, [string]$Mod) {
    & $Engine setup $Mod
    if ($LASTEXITCODE) { throw 'Herdr Kit setup failed.' }
}
if ($FromSource) {
    Push-Location $PSScriptRoot
    try {
        cargo build --locked --release
        if ($LASTEXITCODE) { throw 'Build failed.' }
        $target = (cargo metadata --format-version 1 --no-deps | ConvertFrom-Json).target_directory
        Install-KitPackage "$target/release/herdr-kitd.exe" "$PSScriptRoot/herdr/mods/kit"
    } finally { Pop-Location }
    return
}
$repo = 'KirillSachkov/herdr-kit'
$arch = switch ($env:PROCESSOR_ARCHITEW6432 + $env:PROCESSOR_ARCHITECTURE) {
    { $_ -like 'ARM64*' } { 'arm64'; break }
    { $_ -like 'AMD64*' } { 'x64'; break }
    default { throw 'Expected Windows x64 or ARM64.' }
}
$name = "herdr-kit-windows-$arch.zip"
$ref = if ($Tag) { "tags/$Tag" } else { 'latest' }
$release = Invoke-RestMethod "https://api.github.com/repos/$repo/releases/$ref"
$asset = $release.assets | Where-Object name -eq $name
if (!$asset) { throw "No $name in this release. Use -FromSource in a checkout." }
$work = Join-Path ([IO.Path]::GetTempPath()) ("kit-install-" + [guid]::NewGuid())
New-Item -ItemType Directory -Path $work | Out-Null
try {
    $zip = Join-Path $work $name
    Invoke-WebRequest -UseBasicParsing -Uri $asset.browser_download_url -OutFile $zip
    if ("sha256:$((Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash)" -ne $asset.digest) { throw 'SHA-256 mismatch.' }
    gh.exe attestation verify $zip --repo $repo --signer-workflow "$repo/.github/workflows/release.yml" --source-ref "refs/tags/$($release.tag_name)" --deny-self-hosted-runners
    if ($LASTEXITCODE) { throw 'Could not verify build provenance.' }
    Expand-Archive -LiteralPath $zip -DestinationPath $work
    Install-KitPackage "$work/herdr-kit/herdr-kitd.exe" "$work/herdr-kit/mod"
} finally {
    if ((Resolve-Path -LiteralPath $work).Path -eq [IO.Path]::GetFullPath($work)) {
        Remove-Item -LiteralPath $work -Recurse -Force
    }
}
