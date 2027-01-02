<#
.SYNOPSIS
  Asks for the mailbox that sends Radar's reports, for the one that receives the alerts of leboncoin, Dealabs and idealo, for the key that reads YouTube, and for the AI of their summaries, then starts Radar again with them.

.DESCRIPTION
  Everything is typed here, on this PC. data\settings.xml keeps it, out of git; the passwords and the key in it are encrypted by
  Windows for this user on this PC alone. The server reads it when it starts (src\node\kept-settings.ts). An empty answer changes
  nothing.

.PARAMETER Port
  The loopback port of the Radar to start again (default 8790).

.PARAMETER Brain
  Keep the folder of the notes Radar may read (RADAR_BRAIN) and ask nothing else.

.PARAMETER Common
  Keep the hub's common folder (HUB_DATA), where Radar leaves the releases to come for a calendar that gathers several
  apps, and ask nothing else.

.PARAMETER Forget
  Erase these settings, and start Radar again without them.

.PARAMETER NoRestart
  Keep the settings for the next start only.

.EXAMPLE
  .\tools\settings.ps1
  .\tools\settings.ps1 -Brain C:\src\my-brain
  .\tools\settings.ps1 -Common C:\data\hub
  .\tools\settings.ps1 -Forget
#>
param([int]$Port = 8790, [string]$Brain, [string]$Common, [switch]$Forget, [switch]$NoRestart)
$ErrorActionPreference = 'Stop'
if ($env:OS -ne 'Windows_NT') { throw 'radar: these settings are encrypted by Windows; elsewhere, set the RADAR_* variables' }
$root = Split-Path -Parent $PSScriptRoot
$kept = Join-Path $root 'data\settings.xml'

if ($Forget) {
    if (Test-Path -LiteralPath $kept) { Remove-Item -LiteralPath $kept }
    Write-Output 'Reglages effaces.'
} elseif ($Brain -or $Common) {
    foreach ($folder in @($Brain, $Common | Where-Object { $_ })) { if (-not (Test-Path -LiteralPath $folder -PathType Container)) { throw "Ce dossier n'existe pas : $folder" } }
    $settings = @{}
    if (Test-Path -LiteralPath $kept) { $settings = Import-Clixml -LiteralPath $kept }
    if ($Brain) { $settings['RADAR_BRAIN'] = (Resolve-Path -LiteralPath $Brain).ProviderPath }
    if ($Common) { $settings['HUB_DATA'] = (Resolve-Path -LiteralPath $Common).ProviderPath }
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
    $alerts = (Read-Host "Boite qui recoit tes alertes leboncoin, Dealabs et idealo, de preference une boite qui ne sert qu'a ca (Entree : ne rien changer)").Trim()
    if ($alerts) {
        if ($alerts -notmatch '^[^@\s]+@[^@\s]+\.[^@\s]+$') { throw "Ce n'est pas une adresse e-mail." }
        $imap = 'imap.gmail.com'
        if ($alerts -notmatch '@(gmail|googlemail)\.com$') {
            $imap = (Read-Host "Serveur de lecture (IMAP) de cette boite").Trim()
            if (-not $imap) { throw "Il faut le serveur de lecture de cette boite." }
        }
        $password = Read-Host "Mot de passe d'application de cette boite" -AsSecureString
        $plain = (New-Object Net.NetworkCredential('', $password)).Password -replace '\s', ''
        if (-not $plain) { throw "Il faut le mot de passe d'application." }
        $folder = (Read-Host "Dossier ou libelle a lire (Entree : la boite de reception)").Trim()
        $settings['RADAR_INBOX_HOST'] = $imap
        $settings['RADAR_INBOX_USER'] = $alerts
        $settings['RADAR_INBOX_PASSWORD'] = ConvertTo-SecureString $plain -AsPlainText -Force
        if ($folder) { $settings['RADAR_INBOX_FOLDER'] = $folder } else { $settings.Remove('RADAR_INBOX_FOLDER') }
        $plain = $null
    }
    $youtube = Read-Host "Cle de l'API YouTube, pour suivre des chaines (Entree : ne rien changer)" -AsSecureString
    if ($youtube.Length) { $settings['RADAR_YOUTUBE_KEY'] = $youtube }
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
