// The month's audio made on this PC by a voice Windows already has: free, and the text never leaves the machine. The
// file (WAV) stays beside the database, so a phone plays it with its screen locked. Elsewhere than on Windows, or
// without a French voice, there is none and the page reads the text itself (web/audio.js).
import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, open, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Voice } from "../api/audio.ts";

const TIMEOUT_MS = 180_000;
/** The files kept, the last made; about 2 MB for each minute. */
const KEPT = 4;
/** The script's exit code when Windows has no voice in the language. */
const NO_VOICE = 3;

// The text, the file and the language come by the environment: nothing of them is ever read as a command.
const SCRIPT = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Speech
$s = New-Object System.Speech.Synthesis.SpeechSynthesizer
$v = $s.GetInstalledVoices() | Where-Object { $_.Enabled -and $_.VoiceInfo.Culture.TwoLetterISOLanguageName -eq $env:RADAR_VOICE_LANG } | Select-Object -First 1
if (-not $v) { exit ${NO_VOICE} }
$s.SelectVoice($v.VoiceInfo.Name)
$f = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(16000, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono)
$s.SetOutputToWaveFile($env:RADAR_VOICE_OUT, $f)
$s.Speak([System.IO.File]::ReadAllText($env:RADAR_VOICE_TEXT, [System.Text.Encoding]::UTF8))
$s.Dispose()
`;

/** Reads the text file aloud into a WAV file. */
export type Speak = (textFile: string, outFile: string) => Promise<void>;

export const windowsSpeak = (lang = "fr"): Speak => (textFile, outFile) =>
  new Promise((resolve, reject) => {
    const child = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(SCRIPT, "utf16le").toString("base64")], {
      windowsHide: true,
      stdio: ["ignore", "ignore", "pipe"],
      timeout: TIMEOUT_MS,
      env: { ...process.env, RADAR_VOICE_TEXT: textFile, RADAR_VOICE_OUT: outFile, RADAR_VOICE_LANG: lang },
    });
    let err = "";
    child.stderr.on("data", (d: Buffer) => (err += d.toString()));
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(code === NO_VOICE ? `Windows has no voice in the language ${lang}` : `the voice stopped (${code ?? "too long"}): ${err.slice(0, 300)}`));
    });
  });

const hash = (s: string): string => createHash("sha256").update(s).digest("hex").slice(0, 32);

/** The files of a folder, each named by its user and its text: another text is another file. */
export function voiceIn(dir: string, speak: Speak): Voice {
  const making = new Map<string, Promise<void>>();
  const pathOf = (userId: string, id: string) => join(dir, `${hash(userId)}-${id}.wav`);
  const sizeOf = async (path: string): Promise<number | null> => (await stat(path).catch(() => null))?.size ?? null;

  async function make(path: string, text: string): Promise<void> {
    await mkdir(dir, { recursive: true });
    const tmp = join(dir, `.${randomUUID()}`);
    try {
      await writeFile(`${tmp}.txt`, text, "utf8");
      await speak(`${tmp}.txt`, `${tmp}.part`);
      await rename(`${tmp}.part`, path);
    } finally {
      await rm(`${tmp}.txt`, { force: true });
      await rm(`${tmp}.part`, { force: true });
    }
    const files = await Promise.all((await readdir(dir)).filter((f) => f.endsWith(".wav")).map(async (f) => ({ f, at: (await stat(join(dir, f))).mtimeMs })));
    for (const { f } of files.sort((a, b) => b.at - a.at).slice(KEPT)) await rm(join(dir, f), { force: true });
  }

  return {
    idOf: hash,
    async make(userId, text) {
      const id = hash(text);
      const path = pathOf(userId, id);
      if ((await sizeOf(path)) !== null) return;
      // asked twice at once, made once
      const job = making.get(path) ?? make(path, text).finally(() => making.delete(path));
      making.set(path, job);
      await job;
    },
    async size(userId, id) {
      return /^[0-9a-f]{32}$/.test(id) ? sizeOf(pathOf(userId, id)) : null;
    },
    async read(userId, id, start, end) {
      const file = await open(pathOf(userId, id));
      try {
        const bytes = new Uint8Array(end - start + 1);
        const { bytesRead } = await file.read(bytes, 0, bytes.length, start);
        return bytes.subarray(0, bytesRead);
      } finally {
        await file.close();
      }
    },
  };
}

/** This machine's voice: Windows', unless RADAR_VOICE=off. */
export const voiceFrom = (env: Record<string, string | undefined>, dir: string, platform: string = process.platform): Voice | null => (platform === "win32" && env.RADAR_VOICE !== "off" ? voiceIn(dir, windowsSpeak()) : null);
