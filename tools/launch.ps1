<#
.SYNOPSIS
  Opens Radar on this PC: starts its local server if it is not answering, then opens it in an app window.

.DESCRIPTION
  What the desktop shortcut runs (install.ps1, step 'shortcut'). The server runs hidden in the background
  (one local user, data\radar.db, http://127.0.0.1:<port>/) and keeps running after the window is closed, so the
  next opening is instant; -Stop ends it. Its output goes to data\server-<port>.log, its process id to
  data\server.json, which tools\app.mjs reads too (data\server-<port>.json on another port than the app's own). The
  server reads the settings tools\settings.ps1 kept, if any. A start that fails is noted in data\launch.log: at logon
  nobody sees the window.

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
$own = (Get-Content -LiteralPath (Join-Path $root 'kit.json') -Raw | ConvertFrom-Json).alone.port
$record = Join-Path $root $(if ($Port -eq $own) { 'data\server.json' } else { "data\server-$Port.json" })
# A server started before tools\app.mjs existed.
$former = Join-Path $root "data\server-$Port.pid"
$log = Join-Path $root "data\server-$Port.log"
# A busy PC, or the low priority of a scheduled task, can make the server take minutes to compile and start.
$patience = 180

function Test-Radar {
    try { (Invoke-WebRequest -UseBasicParsing -Uri "${url}api/health" -TimeoutSec 2).StatusCode -eq 200 } catch { $false }
}

# The server the record names, if it still runs. Windows gives the numbers of ended processes to new ones: a process
# younger than the file is another program's.
function Get-RadarServer {
    foreach ($file in $record, $former) {
        if (-not (Test-Path -LiteralPath $file)) { continue }
        $said = Get-Content -LiteralPath $file -Raw
        $id = if ($file -eq $record) { ($said | ConvertFrom-Json).pid } else { $said }
        $p = Get-Process -Id ([int]$id) -ErrorAction SilentlyContinue
        if ($p -and $p.ProcessName -eq 'node' -and $p.StartTime -le (Get-Item -LiteralPath $file).LastWriteTime) { return $p }
    }
}

if ($Stop) {
    $p = Get-RadarServer
    if ($p) { Stop-Process -Id $p.Id; Write-Output "radar: server $($p.Id) stopped" }
    else { Write-Output 'radar: no server of this launcher is running' }
    Remove-Item -LiteralPath $record, $former -ErrorAction SilentlyContinue
    return
}

# A kit pulled and not installed is what most often stops a start (install.ps1, Test-KitInstalled).
function Get-KitAdvice {
    $said = foreach ($dir in 'node_modules\@hub\web-kit', 'vendor\hub-web-kit') {
        $file = Join-Path $root "$dir\package.json"
        if (Test-Path -LiteralPath $file) { (Get-Content -LiteralPath $file -Raw | ConvertFrom-Json).version } else { 'missing' }
    }
    if ($said[0] -ne $said[1]) { " (the kit installed is $($said[0]), the code's is $($said[1]): run .\install.ps1 -Apply)" }
}

# A server another opening has just started is waited for, never doubled.
$p = $null
if (-not (Test-Radar)) { $p = Get-RadarServer } else { $patience = 0 }
if ($patience -and -not $p) {
    $node = (Get-Command node -ErrorAction SilentlyContinue).Source
    if (-not $node) { throw 'radar: Node.js is not on the PATH; run .\install.ps1 -Apply' }
    if (-not (Test-Path -LiteralPath (Join-Path $root 'node_modules\tsx'))) { throw 'radar: the dependencies are missing; run .\install.ps1 -Apply' }
    New-Item -ItemType Directory -Force -Path (Join-Path $root 'data') | Out-Null
    $entry = Join-Path $root 'dist\server.js'
    if (-not (Test-Path -LiteralPath $entry)) { & $node (Join-Path $root 'tools\build-server.mjs') }
    $p = Start-Process -FilePath $node -ArgumentList @("`"$entry`"", '--port', "$Port") `
        -WorkingDirectory $root -WindowStyle Hidden -RedirectStandardOutput $log -RedirectStandardError "$log.err" -PassThru
    Set-Content -LiteralPath $record -Value (ConvertTo-Json -Compress -InputObject @{ pid = $p.Id; port = $Port }) -Encoding ascii
}
if ($patience) {
    $deadline = (Get-Date).AddSeconds($patience)
    while (-not (Test-Radar)) {
        $why = if ($p.HasExited) { 'the server stopped while starting' } elseif ((Get-Date) -gt $deadline) { "the server did not answer in $patience s" }
        if ($why) {
            $why += Get-KitAdvice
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
