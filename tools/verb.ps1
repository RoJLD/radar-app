<#
.SYNOPSIS
  Radar's verbs for a page on the hub kit's runtime adapter: the artifact face installed in the Claude desktop app.

.DESCRIPTION
  The installed artifact's desktop channel (devkit/runtime.js) runs
    powershell.exe -NoProfile -ExecutionPolicy Bypass -File <radar>\tools\verb.ps1 verb <name> -Value <base64 JSON>
  in Radar's folder and reads one line: the base64 of the UTF-8 JSON envelope { ok, code, out, err } (or
  { ok: false, refused }). The verbs (src/node/verbs.ts): info, feed (category), digest, seen (id, seen). Each goes
  to Radar's local API when it answers on 127.0.0.1 (RADAR_PORT, else 8790), else to its store (RADAR_DB, else
  data\radar.db), as the local user.

  snapshot writes artifact\snapshot.js (the feed and the digest, out of git): what the page shows read-only where
  no channel is live, on claude.ai or in a browser.

.PARAMETER Command
  verb or snapshot.

.PARAMETER Name
  The verb's name (verb only).

.PARAMETER Value
  The base64 of the verb's JSON arguments (verb only; none: no arguments).

.PARAMETER Out
  Where snapshot writes (default artifact\snapshot.js).

.EXAMPLE
  .\tools\verb.ps1 verb info
  .\tools\verb.ps1 verb feed -Value ([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes('{"category":"lieu"}')))
  .\tools\verb.ps1 snapshot
#>
param(
    [Parameter(Position = 0)][ValidateSet('verb', 'snapshot', 'help')][string]$Command = 'help',
    [Parameter(Position = 1)][string]$Name = '',
    [string]$Value = '',
    [string]$Out = ''
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot

function Out-Refusal([string]$why) {
    # The envelope of a call that never reached Radar, in the same one base64 line as an answer.
    $json = @{ ok = $false; code = -1; out = ''; err = $why } | ConvertTo-Json -Compress
    Write-Output ([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($json)))
}

if ($Command -eq 'help') { Get-Help $PSCommandPath -Detailed; return }
if ($Command -eq 'verb') {
    # Checked here too: only a verb name and base64 ever reach the command line.
    if ($Name -cnotmatch '^[a-z][a-z.]{0,30}$') { Out-Refusal "not a verb name: $Name"; return }
    if ($Value -cnotmatch '^[A-Za-z0-9+/]*={0,2}$') { Out-Refusal 'the value is not base64'; return }
}

$node = (Get-Command node -ErrorAction SilentlyContinue).Source
$tsx = Join-Path $root 'node_modules\tsx\dist\cli.mjs'
$why = if (-not $node) { 'Node.js is not on the PATH: run .\install.ps1 -Apply' }
elseif (-not (Test-Path -LiteralPath $tsx)) { 'the dependencies are missing: run .\install.ps1 -Apply' }
if ($why) {
    if ($Command -eq 'verb') { Out-Refusal "radar: $why" } else { Write-Output "radar: $why"; exit 1 }
    return
}

$argv = if ($Command -eq 'verb') { @($tsx, 'src/node/verbs.ts', 'verb', $Name, $Value) } else { @($tsx, 'src/node/verbs.ts', 'snapshot') + $(if ($Out) { @('--out', $Out) } else { @() }) }
Push-Location $root
# Windows PowerShell turns a native program's stderr into errors: under Stop, a warning would end the call.
$ErrorActionPreference = 'Continue'
try {
    $lines = & $node @argv 2>$null
    $code = $LASTEXITCODE
} finally { Pop-Location }
# The last line is the answer (a warning of Node's may come first).
$last = @($lines | Where-Object { $_ -and $_.Trim() })[-1]
if ($Command -eq 'verb' -and -not $last) { Out-Refusal "radar: the verb printed nothing (exit $code)"; return }
Write-Output $last
exit $code
