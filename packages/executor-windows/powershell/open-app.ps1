#Requires -Version 5.1
<#
.SYNOPSIS
  Open an app by name for voice-access (Windows).
  Usage: open-app.ps1 <base64 UTF-16LE app name>
  Prints {"ok":true,"app":…,"method":…} as JSON on success, throws when
  the app cannot be found.

.DESCRIPTION
  Tries, in order:
  1. Start-Process with the name as given (executables on PATH, e.g.
     "notepad", "msedge", "WhatsApp" when installed as a desktop app).
  2. Start-menu / Store apps via Get-StartApps (fuzzy name match), opened
     through shell:AppsFolder\<AppUserModelId>.
  3. Start-Process with ".exe" appended.
  NOTE: this script was written and reviewed on Linux and has NOT been
  run on Windows yet — see packages/executor-windows/README.md.
#>
$ErrorActionPreference = "Stop"

$name = [System.Text.Encoding]::Unicode.GetString(
    [System.Convert]::FromBase64String($args[0]))
if (-not $name -or $name.Trim().Length -eq 0) { throw "cannot open an app with an empty name" }

try {
    [void](Start-Process $name -PassThru -ErrorAction Stop)
    @{ ok = $true; app = $name; method = "start-process" } | ConvertTo-Json -Compress
    exit 0
} catch {}

$apps = @(Get-StartApps -ErrorAction SilentlyContinue |
    Where-Object { $_.Name -like "*$name*" })
if ($apps.Count -gt 0) {
    Start-Process ("shell:AppsFolder\" + $apps[0].AppID) -ErrorAction Stop
    @{ ok = $true; app = $apps[0].Name; method = "start-apps" } | ConvertTo-Json -Compress
    exit 0
}

try {
    [void](Start-Process "$name.exe" -PassThru -ErrorAction Stop)
    @{ ok = $true; app = "$name.exe"; method = "start-process-exe" } | ConvertTo-Json -Compress
    exit 0
} catch {}

throw "App not found: $name"
