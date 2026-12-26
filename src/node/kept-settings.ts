// The settings tools/settings.ps1 keeps in data/settings.xml (the mailbox, the AI), for the server alone. Windows
// encrypts the password in it for this user on this PC, so Windows reads it back.
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";

const SCRIPT = `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object Text.UTF8Encoding($false)
$kept = Import-Clixml -LiteralPath $env:RADAR_KEPT_SETTINGS
$plain = @{}
foreach ($name in @($kept.Keys)) {
  $value = $kept[$name]
  if ($value -is [Security.SecureString]) { $value = (New-Object Net.NetworkCredential('', $value)).Password }
  $plain[$name] = "$value"
}
ConvertTo-Json -Compress -InputObject $plain
`;

/** The variables kept; none elsewhere than on Windows. Settings that cannot be read are said, and Radar starts without them. */
export function keptSettings(file: string, log: (line: string) => void = console.warn): Record<string, string> {
  if (process.platform !== "win32" || !existsSync(file)) return {};
  try {
    const out = execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(SCRIPT, "utf16le").toString("base64")], {
      encoding: "utf8",
      windowsHide: true,
      timeout: 60_000,
      stdio: ["ignore", "pipe", "ignore"],
      env: { ...process.env, RADAR_KEPT_SETTINGS: file },
    });
    return JSON.parse(out) as Record<string, string>;
  } catch {
    log(`radar: ${file} cannot be read, so the e-mail and the AI it sets are off: run tools\\settings.ps1 again`);
    return {};
  }
}
