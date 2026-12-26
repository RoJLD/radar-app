<#
.SYNOPSIS
  Opens Radar on this PC: starts its local server if it is not answering, then opens it in an app window.

.DESCRIPTION
  What the desktop shortcut runs (install.ps1, step 'shortcut'). The server runs hidden in the background
  (one local user, data\radar.db, http://127.0.0.1:<port>/) and keeps running after the window is closed, so the
  next opening is instant; -Stop ends it. Its output goes to data\server-<port>.log, its process id to
  data\server-<port>.pid. The server gets the settings tools\settings.ps1 kept, if any. A start that fails is noted
  in data\launch.log: at logon nobody sees the window.

.PARAMETER Port
  The loopback port (default 8790, the hub's machine file may name another).

.PARAMETER Browser
  edge (default) or chrome: the app window (--app); falls back to the default browser.

.PARAMETER Stop
  Stop the server this launcher started on that port, and open nothing.

.PARAMETER NoOpen
  Start the server if needed, open no window (the tests; a host that only serves).

.EXAMPLE
  .\tools\launch.ps1
  .\tools\launch.ps1 -Port 8791
  .\tools\launch.ps1 -Stop
#>
param([int]$Port = 8790, [ValidateSet('edge', 'chrome')][string]$Browser = 'edge', [switch]$Stop, [switch]$NoOpen)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$url = "http://127.0.0.1:$Port/"
$pidFile = Join-Path $root "data\server-$Port.pid"
$log = Join-Path $root "data\server-$Port.log"
# A busy PC, or the low priority of a scheduled task, can make the server take minutes to compile and start.
$patience = 180

function Test-Radar {
    try { (Invoke-WebRequest -UseBasicParsing -Uri "${url}api/health" -TimeoutSec 2).StatusCode -eq 200 } catch { $false }
}

# The server the pid file names, if it still runs. Windows gives the numbers of ended processes to new ones: a process
# younger than the file is another program's.
function Get-RadarServer {
    if (-not (Test-Path -LiteralPath $pidFile)) { return }
    $p = Get-Process -Id ([int](Get-Content -LiteralPath $pidFile -Raw)) -ErrorAction SilentlyContinue
    if ($p -and $p.ProcessName -eq 'node' -and $p.StartTime -le (Get-Item -LiteralPath $pidFile).LastWriteTime) { $p }
}

if ($Stop) {
    $p = Get-RadarServer
    if ($p) { Stop-Process -Id $p.Id; Write-Output "radar: server $($p.Id) stopped" }
    else { Write-Output 'radar: no server of this launcher is running' }
    Remove-Item -LiteralPath $pidFile -ErrorAction SilentlyContinue
    return
}

# A server another opening has just started is waited for, never doubled.
$p = $null
if (-not (Test-Radar)) { $p = Get-RadarServer } else { $patience = 0 }
if ($patience -and -not $p) {
    $node = (Get-Command node -ErrorAction SilentlyContinue).Source
    if (-not $node) { throw 'radar: Node.js is not on the PATH; run .\install.ps1 -Apply' }
    if (-not (Test-Path -LiteralPath (Join-Path $root 'node_modules\tsx'))) { throw 'radar: the dependencies are missing; run .\install.ps1 -Apply' }
    New-Item -ItemType Directory -Force -Path (Join-Path $root 'data') | Out-Null
    # What tools\settings.ps1 kept (the mailbox, the AI), given to the server alone: this shell gets its own values back.
    $kept = Join-Path $root 'data\settings.xml'
    $before = @{}
    if (Test-Path -LiteralPath $kept) {
        $settings = Import-Clixml -LiteralPath $kept
        foreach ($name in @($settings.Keys)) {
            $value = $settings[$name]
            if ($value -is [Security.SecureString]) { $value = (New-Object Net.NetworkCredential('', $value)).Password }
            $before[$name] = [Environment]::GetEnvironmentVariable($name)
            [Environment]::SetEnvironmentVariable($name, $value)
        }
    }
    $p = Start-Process -FilePath $node -ArgumentList @('node_modules/tsx/dist/cli.mjs', 'src/node/server.ts', '--port', "$Port") `
        -WorkingDirectory $root -WindowStyle Hidden -RedirectStandardOutput $log -RedirectStandardError "$log.err" -PassThru
    foreach ($name in @($before.Keys)) { [Environment]::SetEnvironmentVariable($name, $before[$name]) }
    Set-Content -LiteralPath $pidFile -Value $p.Id -Encoding ascii
}
if ($patience) {
    $deadline = (Get-Date).AddSeconds($patience)
    while (-not (Test-Radar)) {
        $why = if ($p.HasExited) { 'the server stopped while starting' } elseif ((Get-Date) -gt $deadline) { "the server did not answer in $patience s" }
        if ($why) {
            $last = Get-Content -LiteralPath "$log.err" -Tail 20 -ErrorAction SilentlyContinue
            Add-Content -LiteralPath (Join-Path $root 'data\launch.log') -Encoding utf8 -Value (@("$(Get-Date -Format s) port ${Port}: $why") + $last)
            throw "radar: $why; see data\launch.log and $log"
        }
        Start-Sleep -Milliseconds 300
    }
}

if ($NoOpen) { Write-Output "radar: serving $url"; return }
# Open to the owner's other devices, Radar asks everybody to sign in: this PC's window comes in by a key, good once.
$node = (Get-Command node -ErrorAction SilentlyContinue).Source
if ($node) {
    Push-Location $root
    try { $key = & $node 'node_modules/tsx/dist/cli.mjs' 'src/node/door-key.ts' | Select-Object -Last 1 } catch { $key = $null } finally { Pop-Location }
    if ($key -like '#key=*') { $url += $key }
}
$candidates = if ($Browser -eq 'edge') {
    @("${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe", "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe")
} else {
    @("$env:ProgramFiles\Google\Chrome\Application\chrome.exe", "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe", "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe")
}
$exe = $candidates | Where-Object { $_ -and (Test-Path -LiteralPath $_) } | Select-Object -First 1
if ($exe) { Start-Process -FilePath $exe -ArgumentList "--app=$url" } else { Start-Process $url }
