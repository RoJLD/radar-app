<#
.SYNOPSIS
  Runs Radar's private export to GitHub once (pnpm export) and appends what it said to data\export.log.

.DESCRIPTION
  What the evening task runs (install.ps1, step 'export'). The export reads the local store (data\radar.db) and the
  user's variables RADAR_GITHUB_REPO and RADAR_GITHUB_TOKEN; with nothing new since the last export it makes no
  commit. Each run appends its time, its output and its exit code to data\export.log (out of git); the token is never
  printed. Exit code: the export's (0 exported or nothing new, 1 GitHub refused or failed, 2 a missing setting).

.PARAMETER Log
  The log file (default data\export.log; the tests give another).

.EXAMPLE
  .\tools\export.ps1
#>
param([string]$Log = '')
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$log = if ($Log) { $Log } else { Join-Path $root 'data\export.log' }
New-Item -ItemType Directory -Force -Path (Split-Path -Parent $log) | Out-Null

Push-Location $root
try {
    $out = & cmd /c "pnpm --silent export 2>&1"
    $code = $LASTEXITCODE
} finally { Pop-Location }
$lines = @("== $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') exit $code") + @($out | ForEach-Object { "   $_" })
Add-Content -LiteralPath $log -Value $lines -Encoding utf8
$out
exit $code
