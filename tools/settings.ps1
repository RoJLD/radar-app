<#
.SYNOPSIS
  Asks for the mailbox that sends Radar's reports and for the AI of their summaries, then starts Radar again with them.

.DESCRIPTION
  Everything is typed here, on this PC. data\settings.xml keeps it, out of git; the password in it is encrypted by
  Windows for this user on this PC alone. The server reads it when it starts (src\node\kept-settings.ts). An empty answer changes
  nothing.

.PARAMETER Port
  The loopback port of the Radar to start again (default 8790).

.PARAMETER Brain
  Keep the folder of the notes Radar may read (RADAR_BRAIN) and ask nothing else.

.PARAMETER Forget
  Erase these settings, and start Radar again without them.

.PARAMETER NoRestart
  Keep the settings for the next start only.

.EXAMPLE
  .\tools\settings.ps1
  .\tools\settings.ps1 -Brain C:\src\my-brain
  .\tools\settings.ps1 -Forget
#>
param([int]$Port = 8790, [string]$Brain, [switch]$Forget, [switch]$NoRestart)
$ErrorActionPreference = 'Stop'
if ($env:OS -ne 'Windows_NT') { throw 'radar: these settings are encrypted by Windows; elsewhere, set the RADAR_* variables' }
$root = Split-Path -Parent $PSScriptRoot
$kept = Join-Path $root 'data\settings.xml'

if ($Forget) {
    if (Test-Path -LiteralPath $kept) { Remove-Item -LiteralPath $kept }
    Write-Output 'Reglages effaces.'
} elseif ($Brain) {
    if (-not (Test-Path -LiteralPath $Brain -PathType Container)) { throw "Ce dossier n'existe pas : $Brain" }
    $settings = @{}
    if (Test-Path -LiteralPath $kept) { $settings = Import-Clixml -LiteralPath $kept }
    $settings['RADAR_BRAIN'] = (Resolve-Path -LiteralPath $Brain).ProviderPath
    New-Item -ItemType Directory -Force -Path (Split-Path -Parent $kept) | Out-Null
    Export-Clixml -InputObject $settings -LiteralPath $kept
    Write-Output 'Dossier garde sur ce PC.'
} else {
    $settings = @{}
    if (Test-Path -LiteralPath $kept) { $settings = Import-Clixml -LiteralPath $kept }

    $address = (Read-Host "Adresse e-mail qui envoie les rapports (Entree : ne rien changer)").Trim()
    if ($address) {
        if ($address -notmatch '^[^@\s]+@[^@\s]+\.[^@\s]+$') { throw "Ce n'est pas une adresse e-mail." }
        $smtp = 'smtp.gmail.com'
        if ($address -notmatch '@(gmail|googlemail)\.com$') {
            $smtp = (Read-Host "Serveur d'envoi (SMTP) de cette boite").Trim()
            if (-not $smtp) { throw "Il faut le serveur d'envoi de cette boite." }
        }
        $password = Read-Host "Mot de passe d'application (pas celui du compte)" -AsSecureString
        # Google shows it in four groups: the spaces are not part of it.
        $plain = (New-Object Net.NetworkCredential('', $password)).Password -replace '\s', ''
        if (-not $plain) { throw "Il faut le mot de passe d'application." }
        $to = (Read-Host "Adresse qui recoit (Entree : la meme)").Trim()
        $settings['RADAR_SMTP_HOST'] = $smtp
        $settings['RADAR_SMTP_USER'] = $address
        $settings['RADAR_SMTP_PASSWORD'] = ConvertTo-SecureString $plain -AsPlainText -Force
        $settings['RADAR_MAIL_TO'] = $(if ($to) { $to } else { $address })
        $plain = $null
    }
    $ai = (Read-Host "Resumes par Claude, avec la commande claude de ce PC ? (o/n, Entree : ne rien changer)").Trim().ToLowerInvariant()
    if ($ai -like 'o*') { $settings['RADAR_AI'] = 'claude' }
    elseif ($ai -like 'n*') { $settings.Remove('RADAR_AI') }

    New-Item -ItemType Directory -Force -Path (Split-Path -Parent $kept) | Out-Null
    Export-Clixml -InputObject $settings -LiteralPath $kept
    Write-Output 'Reglages gardes sur ce PC.'
}
if ($NoRestart) { return }
& (Join-Path $PSScriptRoot 'launch.ps1') -Port $Port -Stop
& (Join-Path $PSScriptRoot 'launch.ps1') -Port $Port -NoOpen
