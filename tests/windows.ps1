# Installs the kit into Herdr of Windows the way docs/windows.md says, on a machine made for it: it installs a Linux and Herdr. .github/workflows/windows.yml runs it.
$ErrorActionPreference = 'Continue'
$linux = 'Ubuntu-24.04'
$app = "$env:LOCALAPPDATA\Programs\herdr-app\herdr-app.exe"
$home_ = "$HOME\.config\herdr-app"
$script:bad = 0
function Check($ok, $what, $more = '') { if ($ok) { Write-Host "ok   $what" } else { Write-Host "FAIL $what $more"; $script:bad++ } }
function Linux { wsl -d $linux -u root -- sh "$kit/windows.sh" @args 2>&1 | Out-String }
New-Item -ItemType Directory -Force shots | Out-Null
function Shot($name) { & $app shot "$PWD\shots\$name.png" | Out-Null }

wsl --install -d $linux --no-launch | Out-Null
$kit = (wsl -d $linux -u root -- wslpath -a ("$PSScriptRoot" -replace '\\', '/')).Trim()
$said = Linux prepare $kit
Check (-not $LASTEXITCODE) 'the Linux is ready' $said
irm https://releases.herdr.dev/app/install.ps1 | iex

$said = Linux install $kit
Check ($said -match "Herdr doesn't work with this Linux yet") 'before Herdr knows the Linux the setup says so' $said
New-Item -ItemType Directory -Force $home_ | Out-Null
"{`"wsl`":`"$linux`"}" | Set-Content "$home_\settings.json"
# The first-run dialog stays above every shot even after Esc. Start this clean
# profile as if its welcome had been dismissed with the close button.
if (-not (Test-Path "$home_\shared.json")) { '{"frame.welcomed":"skipped"}' | Set-Content "$home_\shared.json" }
Start-Process $app
for ($i = 0; $i -lt 60 -and -not (Test-Path "$home_\layouts\main.json"); $i++) { Start-Sleep 1 }
Start-Sleep 5
$said = Linux install $kit
Check ($said -match 'is installed') 'the kit is installed' $said
& $app do layout.switch --name kit | Out-Null
Start-Sleep 6
$status = & $app status | Out-String | ConvertFrom-Json
Check ($status.layout -eq 'kit' -and -not $status.errors) 'the window shows it without errors' ($status | ConvertTo-Json -Depth 4)
Check ($status.overlays -notcontains 'frame-welcome') 'the window is visible in the screenshots'
$keys = Get-Content "$home_\keys.json" -Raw | ConvertFrom-Json
Check ($keys.'layout:kit'.'ctrl-1' -eq 'kit.go-1' -and -not $keys.'layout:kit'.'cmd-1') 'with the keys of Windows'

Shot welcome
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
$picture = "$HOME\Pictures\a picture.png"
New-Item -ItemType Directory -Force "$HOME\Pictures" | Out-Null
$b = New-Object Drawing.Bitmap 320, 200; $g = [Drawing.Graphics]::FromImage($b); $g.Clear([Drawing.Color]::SteelBlue); $g.Dispose(); $b.Save($picture)
powershell.exe -NoProfile -STA -Command "Add-Type -AssemblyName System.Windows.Forms, System.Drawing; [Windows.Forms.Clipboard]::SetImage([Drawing.Image]::FromFile('$picture'))"
$said = Linux look $kit $picture
Write-Host $said
Check (-not $LASTEXITCODE) 'the engine and the window understand each other'

# Keys as a person presses them.
function Press($keys) { [Windows.Forms.SendKeys]::SendWait($keys); Start-Sleep -Milliseconds 1500 }
(New-Object -ComObject WScript.Shell).AppActivate((Get-Process herdr-app | Where-Object MainWindowHandle | Select-Object -First 1).Id) | Out-Null
Start-Sleep 1
Press '{ESC}'; Shot start
Press '^1'; Shot first
Press '%{DOWN}'; Shot next
Press '^+w'; Shot closed
Press '^+e'; Shot files
Press '^+o'; Press 'cover.png'; Press '{ENTER}'; Shot picture
Set-Clipboard -Value 'before copying from the viewer'
Press '^c'
powershell.exe -NoProfile -STA -Command @'
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
for ($i = 0; $i -lt 25; $i++) {
    $p = [Windows.Forms.Clipboard]::GetImage()
    if ($p) {
        if ($p.Width -eq 320 -and $p.Height -eq 200) { exit 0 }
        exit 1
    }
    Start-Sleep -Milliseconds 200
}
exit 1
'@
Check (-not $LASTEXITCODE) 'Ctrl+C in the viewer copies the full-size image'
wsl -d $linux -u root -- /root/.local/bin/herdr-kitd lang ru
Start-Sleep 4; Shot russian
$status = & $app status | Out-String | ConvertFrom-Json
Check ($status.layout -eq 'kit' -and -not $status.errors) 'the viewer has no errors' ($status | ConvertTo-Json -Depth 4)

Stop-Process -Name herdr-app
Start-Sleep 30
Check ((wsl -d $linux -u root -- sh -c "ps -eo etimes,args | grep '[h]erdr-kitd serve'") -match '^\s*(\d{2,})') 'agents outlive the window'
$said = wsl -d $linux -u root -- /root/.local/bin/herdr-kitd remove 2>&1 | Out-String
Check ($said -match 'is removed' -and -not (Test-Path "$home_\mods\kit")) 'it can be removed' $said
if ($script:bad) { Write-Host "$script:bad failed"; exit 1 }
Write-Host 'all good'; exit 0
