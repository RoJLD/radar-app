<#
.SYNOPSIS
  Gives Radar an https address on your private network, with a certificate made on this PC, for your own phone.

.DESCRIPTION
  1. Makes the certificate, good for this PC's name alone (data\https, out of git). The key that signed it is not
     kept: nobody can make another in its name.
  2. Asks Tailscale to carry the port to Radar (tailscale serve --tcp). Only the devices of your network reach it.
  3. Starts Radar again. Then, in Radar, Digest tab, "Sur ton telephone" does the rest.
  Safe to run again: a certificate still good is kept, so that the phone has nothing to install twice.

.PARAMETER Name
  This PC's name on the private network (default: the one Tailscale gives).

.PARAMETER Port
  The port of the address, and of the Radar on this PC (default 8790).

.PARAMETER Remove
  Take the address and the certificate away. Close Radar to your devices in its page first.

.PARAMETER NoRestart
  Do not start Radar again.

.EXAMPLE
  .\tools\phone.ps1
  .\tools\phone.ps1 -Remove
#>
param([string]$Name, [int]$Port = 8790, [switch]$Remove, [switch]$NoRestart)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$https = Join-Path (Join-Path $root 'data') 'https'
$behind = 8793 # src\node\server.ts, privatePortFrom

$tailscale = (Get-Command tailscale -ErrorAction SilentlyContinue).Source
if (-not $tailscale) { throw 'radar: Tailscale is not on the PATH' }

function Restart-Radar {
    if ($NoRestart) { return }
    & (Join-Path $PSScriptRoot 'launch.ps1') -Port $Port -Stop
    & (Join-Path $PSScriptRoot 'launch.ps1') -Port $Port -NoOpen
}

# What Tailscale already carries on that port: another program's is left alone.
$carried = $null
$serve = (& $tailscale serve status --json | Out-String).Trim()
if ($serve) {
    $table = ($serve | ConvertFrom-Json).TCP
    if ($table -and $table.PSObject.Properties["$Port"]) { $carried = $table.PSObject.Properties["$Port"].Value.TCPForward; if (-not $carried) { $carried = 'a web page' } }
}
$mine = $carried -eq "127.0.0.1:$behind"
if ($carried -and -not $mine) { throw "radar: Tailscale already uses the port $Port for $carried; nothing was changed" }

if ($Remove) {
    if ($mine) { & $tailscale serve "--tcp=$Port" off; if ($LASTEXITCODE) { throw "radar: tailscale refused ($LASTEXITCODE)" } }
    if (Test-Path -LiteralPath $https) { Remove-Item -LiteralPath $https -Recurse }
    Restart-Radar
    Write-Output 'Adresse et certificat retires. Tu peux aussi supprimer le profil sur le telephone.'
    return
}

if (-not $Name) { $Name = (& $tailscale status --json | Out-String | ConvertFrom-Json).Self.DNSName }
if (-not $Name) { throw 'radar: Tailscale gives this PC no name; pass -Name' }
$Name = $Name.TrimEnd('.').ToLowerInvariant()

$place = Join-Path $https 'place.json'
$good = $false
if (Test-Path -LiteralPath $place) {
    $was = Get-Content -LiteralPath $place -Raw | ConvertFrom-Json
    $good = $was.name -eq $Name -and $was.port -eq $Port -and ([datetime]$was.expiresAt) -gt (Get-Date).AddDays(30)
}
if ($good) { Write-Output 'Certificat deja la, encore bon.' }
else {
    Push-Location $root
    try { & node 'node_modules/tsx/dist/cli.mjs' 'src/node/certificate.ts' $Name $Port; if ($LASTEXITCODE) { throw "radar: no certificate was made ($LASTEXITCODE)" } } finally { Pop-Location }
}
if (-not $mine) {
    & $tailscale serve --bg "--tcp=$Port" "tcp://127.0.0.1:$behind"
    if ($LASTEXITCODE) { throw "radar: tailscale refused ($LASTEXITCODE)" }
}
Restart-Radar
Write-Output "Adresse prete : https://${Name}:$Port"
Write-Output 'Ouvre Radar sur ce PC, onglet Digest, partie Sur ton telephone.'
