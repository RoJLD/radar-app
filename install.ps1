<#
.SYNOPSIS
  Radar's installer, from the hub's app kit: a plan by default, -Apply to do it. Safe to run again.

.DESCRIPTION
  Each step says what it does, whether it is already done, and how to do it. The kit's steps prepare the data
  bucket Claude reads and writes (kit.json "bucket", out of git); add the app's own steps to $steps.

.PARAMETER Apply
  Run the steps that are not done. Without it, only the plan is printed.

.PARAMETER ExportAt
  The evening time (HH:mm, default 21:00) of the scheduled task 'Radar\Export GitHub' (tools\export.ps1), written
  only once RADAR_GITHUB_REPO is set for this user; 'off' removes the task. Run again with another time to move it.

.EXAMPLE
  .\install.ps1
  .\install.ps1 -Apply
  .\install.ps1 -Apply -ExportAt 22:30
  .\install.ps1 -Apply -ExportAt off
#>
param([switch]$Apply, [ValidatePattern('^(off|([01]\d|2[0-3]):[0-5]\d)$')][string]$ExportAt = '21:00')
$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$kit = Get-Content -LiteralPath (Join-Path $root 'kit.json') -Raw | ConvertFrom-Json
$bucket = Join-Path $root $kit.bucket
# the evening export: only once the user set where it goes (their variable, read from the registry, not this shell)
$exportRepo = [Environment]::GetEnvironmentVariable('RADAR_GITHUB_REPO', 'User')
$exportArgs = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$(Join-Path $root 'tools\export.ps1')`""

$updateName = 'Mettre ' + [char]0xE0 + ' jour'
$updateLnk = Join-Path ([Environment]::GetFolderPath('Programs')) "Radar - $updateName.lnk"

# pnpm copies the kit (vendor\hub-web-kit, a « file: » dependency) into node_modules, and its version is not in the
# lockfile: a new kit under the same lockfile leaves the former copy there, and the server stops at its start.
function Test-KitInstalled {
    $from = Join-Path $root 'vendor\hub-web-kit'
    $to = Join-Path $root 'node_modules\@hub\web-kit'
    foreach ($file in @(Get-Item -LiteralPath (Join-Path $from 'package.json')) + @(Get-ChildItem -LiteralPath (Join-Path $from 'src') -Recurse -File)) {
        $copy = Join-Path $to $file.FullName.Substring($from.Length + 1)
        if (-not (Test-Path -LiteralPath $copy)) { return $false }
        if ((Get-FileHash -LiteralPath $copy).Hash -ne (Get-FileHash -LiteralPath $file.FullName).Hash) { return $false }
    }
    $true
}

$steps = @(
    @{ name = 'bucket'; what = "the data bucket $($kit.bucket): inbox, outbox, done"
       done = { @('inbox', 'outbox', 'done') | ForEach-Object { Test-Path -LiteralPath (Join-Path $bucket $_) } | Where-Object { -not $_ } | Measure-Object | ForEach-Object { $_.Count -eq 0 } }
       run = { foreach ($d in 'inbox', 'outbox', 'done') { New-Item -ItemType Directory -Force -Path (Join-Path $bucket $d) | Out-Null } } },
    @{ name = 'gitignore'; what = 'data/ kept out of git (personal data, the bucket)'
       done = { (Test-Path -LiteralPath (Join-Path $root '.gitignore')) -and (Select-String -LiteralPath (Join-Path $root '.gitignore') -Pattern '^data/\s*$' -Quiet) }
       run = { Add-Content -LiteralPath (Join-Path $root '.gitignore') -Value "`n# the hub kit's data bucket and personal data stay out of git`ndata/" } }
    # The app's own steps go here (dependencies, a build, a shortcut), each with name, what, done and run.
    @{ name = 'node'; what = 'Node.js 24 or later (node:sqlite), on the PATH'
       done = { $v = (Get-Command node -ErrorAction SilentlyContinue); if (-not $v) { $false } else { [int]((& node --version).TrimStart('v').Split('.')[0]) -ge 24 } }
       run = { throw 'install Node.js 24 or later (https://nodejs.org), then run this again' } },
    @{ name = 'deps'; what = 'the dependencies at pnpm-lock.yaml (pnpm install --frozen-lockfile, the shared store of hub-apps ADR-002); again after a pull that changed the lockfile or the kit'
       done = { $stamp = Join-Path $root 'node_modules\.hub-lock.sha256'
                (Test-Path -LiteralPath $stamp) -and ((Get-Content -LiteralPath $stamp -Raw).Trim() -eq (Get-FileHash -LiteralPath (Join-Path $root 'pnpm-lock.yaml') -Algorithm SHA256).Hash) -and (Test-KitInstalled) }
       run = { Push-Location $root
               try {
                   & pnpm install --frozen-lockfile; if ($LASTEXITCODE) { throw "pnpm install failed ($LASTEXITCODE)" }
                   Set-Content -LiteralPath (Join-Path $root 'node_modules\.hub-lock.sha256') -Value (Get-FileHash -LiteralPath (Join-Path $root 'pnpm-lock.yaml') -Algorithm SHA256).Hash -Encoding ascii
               } finally { Pop-Location } } }
    @{ name = 'build'; what = 'dist\server.js, what the launcher and tools\app.mjs start (pnpm build)'
       done = { Test-Path -LiteralPath (Join-Path $root 'dist\server.js') }
       run = { & node (Join-Path $root 'tools\build-server.mjs'); if ($LASTEXITCODE) { throw "the build failed ($LASTEXITCODE)" } } }
    @{ name = 'shortcut'; what = "the desktop shortcut 'Radar' (tools\launch.ps1: the local server if needed, then an app window)"
       done = { $lnk = Join-Path ([Environment]::GetFolderPath('Desktop')) 'Radar.lnk'
                (Test-Path -LiteralPath $lnk) -and ((New-Object -ComObject WScript.Shell).CreateShortcut($lnk).Arguments -like "*$(Join-Path $root 'tools\launch.ps1')*") }
       run = { $sc = (New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path ([Environment]::GetFolderPath('Desktop')) 'Radar.lnk'))
               $sc.TargetPath = "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe"
               $sc.Arguments = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$(Join-Path $root 'tools\launch.ps1')`""
               $sc.WorkingDirectory = $root
               $sc.IconLocation = "$(Join-Path $root 'web\icons\radar.ico'),0"
               $sc.Description = 'Radar : tout ce que tu suis, un seul fil'
               $sc.WindowStyle = 7
               $sc.Save() } }
    @{ name = 'update'; what = "the Start menu's 'Radar - $updateName' (tools\app.mjs update: the data copied, the new version tried, the former one back if it fails)"
       done = { (Test-Path -LiteralPath $updateLnk) -and ((New-Object -ComObject WScript.Shell).CreateShortcut($updateLnk).Arguments -like "*$(Join-Path $root 'tools\app.mjs')*") }
       run = { $sc = (New-Object -ComObject WScript.Shell).CreateShortcut($updateLnk)
               $sc.TargetPath = "$env:SystemRoot\System32\cmd.exe"
               $sc.Arguments = "/d /s /c `"`"$((Get-Command node).Source)`" `"$(Join-Path $root 'tools\app.mjs')`" update --apply & pause`""
               $sc.WorkingDirectory = $root
               $sc.IconLocation = "$(Join-Path $root 'web\icons\radar.ico'),0"
               $sc.Save() } }
    # the owner, 2026-12-08: the export every evening, as a scheduled task (SPEC 8.1).
    @{ name = 'export'; what = $(if ($ExportAt -eq 'off') { "no scheduled task 'Radar\Export GitHub' (-ExportAt off)" }
                                 elseif (-not $exportRepo) { "the evening export task: waits for RADAR_GITHUB_REPO, set for this user (README, 'The GitHub export')" }
                                 else { "the scheduled task 'Radar\Export GitHub': tools\export.ps1 every day at $ExportAt to $exportRepo, a missed evening at the next start; its log data\export.log" })
       done = { $t = Get-ScheduledTask -TaskPath '\Radar\' -TaskName 'Export GitHub' -ErrorAction SilentlyContinue
                if ($ExportAt -eq 'off') { -not $t }
                elseif (-not $exportRepo) { $true }
                elseif (-not $t) { $false }
                else { $a = @($t.Actions); $d = @($t.Triggers)
                       $a.Count -eq 1 -and $a[0].Arguments -eq $exportArgs -and $d.Count -eq 1 -and ([string]$d[0].StartBoundary) -match "T$([regex]::Escape($ExportAt)):" } }
       run = { if ($ExportAt -eq 'off') { Unregister-ScheduledTask -TaskPath '\Radar\' -TaskName 'Export GitHub' -Confirm:$false; return }
               $action = New-ScheduledTaskAction -Execute "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" -Argument $exportArgs -WorkingDirectory $root
               $trigger = New-ScheduledTaskTrigger -Daily -At ([datetime]::ParseExact($ExportAt, 'HH:mm', $null))
               $principal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType Interactive -RunLevel Limited
               $set = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 10) -MultipleInstances IgnoreNew
               Register-ScheduledTask -TaskPath '\Radar\' -TaskName 'Export GitHub' -Action $action -Trigger $trigger -Principal $principal -Settings $set -Description "Radar: the private export of the follows and history to $exportRepo (install.ps1 -ExportAt; tools\export.ps1, log data\export.log)" -Force | Out-Null } }
)

$todo = 0
foreach ($s in $steps) {
    $isDone = [bool](& $s.done)
    Write-Output ("[{0}] {1,-10} {2}" -f $(if ($isDone) { 'done' } else { 'todo' }), $s.name, $s.what)
    if (-not $isDone) {
        $todo++
        if ($Apply) { & $s.run; Write-Output "       -> done" }
    }
}
if (-not $Apply -and $todo -gt 0) { Write-Output "$todo step(s) to do: run .\install.ps1 -Apply" }
