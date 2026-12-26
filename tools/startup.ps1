<#
.SYNOPSIS
  Says whether Radar starts with Windows, and changes it: one scheduled task of this user, hidden, without a window.

.DESCRIPTION
  What Radar's own switch 'Demarrer avec Windows' runs. The task starts tools\launch.ps1 -NoOpen when this user logs
  on, and at 07:30 for a PC left on. It prints one word: on, off (the task is there, disabled), absent, or other (a
  task of that name starts another folder's Radar: it is never touched).

.PARAMETER On
  Enable the task; make it when it is absent.

.PARAMETER Off
  Disable the task. The Radar that runs keeps running.

.PARAMETER Port
  The loopback port of the Radar to start (default 8790).

.EXAMPLE
  .\tools\startup.ps1
  .\tools\startup.ps1 -Off
#>
param([switch]$On, [switch]$Off, [int]$Port = 8790, [string]$TaskPath = '\Radar\', [string]$TaskName = 'Demarrer')
$ErrorActionPreference = 'Stop'
if ($env:OS -ne 'Windows_NT') { throw 'radar: this is a scheduled task of Windows' }
if ($On -and $Off) { throw 'radar: -On or -Off, not both' }
$launch = Join-Path $PSScriptRoot 'launch.ps1'

function Get-Startup {
    $task = Get-ScheduledTask -TaskPath $TaskPath -TaskName $TaskName -ErrorAction SilentlyContinue
    if (-not $task) { return 'absent' }
    if ("$($task.Actions[0].Arguments)".IndexOf("`"$launch`"", [StringComparison]::OrdinalIgnoreCase) -lt 0) { return 'other' }
    if ($task.Settings.Enabled) { 'on' } else { 'off' }
}

$state = Get-Startup
if (($On -or $Off) -and $state -eq 'other') { throw "radar: the task $TaskPath$TaskName starts another Radar" }
if ($On -and $state -eq 'absent') {
    $me = [Security.Principal.WindowsIdentity]::GetCurrent().Name
    $action = New-ScheduledTaskAction -Execute 'powershell.exe' -WorkingDirectory (Split-Path -Parent $PSScriptRoot) `
        -Argument "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$launch`" -NoOpen -Port $Port"
    $triggers = @((New-ScheduledTaskTrigger -AtLogOn -User $me), (New-ScheduledTaskTrigger -Daily -At '07:30'))
    $principal = New-ScheduledTaskPrincipal -UserId $me -LogonType Interactive -RunLevel Limited
    # Priority 4: the default, 7, starts the server so slowly on a busy PC that the launcher gives up.
    $settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
        -MultipleInstances IgnoreNew -ExecutionTimeLimit ([TimeSpan]::Zero) -Priority 4
    Register-ScheduledTask -TaskPath $TaskPath -TaskName $TaskName -Action $action -Trigger $triggers -Principal $principal -Settings $settings | Out-Null
} elseif ($On -and $state -eq 'off') {
    Enable-ScheduledTask -TaskPath $TaskPath -TaskName $TaskName | Out-Null
} elseif ($Off -and $state -eq 'on') {
    Disable-ScheduledTask -TaskPath $TaskPath -TaskName $TaskName | Out-Null
}
Get-Startup
