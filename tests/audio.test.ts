import { mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sqliteDb } from "@hub/web-kit/store/sqlite";
import { describe, expect, it } from "vitest";
import { audioRoutes } from "../src/api/audio.ts";
import { monthAudio, sayable } from "../src/core/audio.ts";
import type { ReportContent, ReportEntry } from "../src/core/report.ts";
import { voiceFrom, voiceIn, windowsSpeak, type Speak } from "../src/node/voice.ts";
import { ReportStore } from "../src/store/reports.ts";
import { Store } from "../src/store/store.ts";
import { ALICE, BOB, memoryDb } from "./helpers.ts";
// @ts-expect-error the page's modules are plain JavaScript
import { audioView, deviceVoice, pieces } from "../web/audio.js";

const PERIOD = { start: "2026-11-30T23:00:00.000Z", end: "2026-12-31T23:00:00.000Z" };
const entry = (title: string, extra: Partial<ReportEntry> = {}): ReportEntry => ({ itemId: title, title, url: null, audioUrl: null, detail: "Le Courrier", summary: "", date: PERIOD.start, score: 5, ...extra });
const content = (extra: Partial<ReportContent> = {}): ReportContent => ({ name: "Jardins", found: 3, favourite: entry("Le paillage « facile »"), podcasts: [], articles: [], rising: [], silent: [], ...extra });

describe("the month, told", () => {
  it("is null without anything, and names its month in Paris", () => {
    expect(monthAudio(PERIOD, [])).toBeNull();
    const m = monthAudio(PERIOD, [content()])!;
    expect(m).toMatchObject({ month: "2026-12", title: "décembre 2026", minutes: 1 });
    expect(m.paragraphs).toEqual(["Ta veille, décembre 2026. 3 contenus retenus, dans 1 thème.", "Jardins. 3 contenus retenus.", "À lire en premier : Le paillage facile, dans Le Courrier.", "C’est tout pour décembre 2026. Les liens t’attendent dans Radar."]);
  });

  it("tells the facts, their doubts, what rises and the opposite views", () => {
    const text = monthAudio(PERIOD, [
      content({
        favourite: entry("Un épisode", { audioUrl: "https://a.example/1.mp3", detail: "Le Podcast · 32 min", summary: "Une phrase entière. Une autre coupée en…" }),
        told: [{ title: "Lumen ferme", url: null, publishers: ["A", "B"], disputed: true, figures: ["300\u00a0postes (A, C), 450\u00a0postes (B)"] }],
        emerging: [{ word: "taille douce", count: 3, publishers: 3 }],
        rising: [{ word: "compost", count: 4, before: 1 }],
        debates: [{ subject: "compost", for: { title: "Pour !", url: null, detail: "A" }, against: { title: "Contre", url: null, detail: "B" } }],
        articles: [entry("Un autre")],
        trial: { title: "Un autre", url: null, idea: "Ouvrir la réunion par un tour de table" },
      }),
    ], { running: true })!.paragraphs.join("\n");
    for (const s of ["jusqu’à aujourd’hui", "À écouter en premier : Un épisode, dans Le Podcast. Une phrase entière.\n", "2 médias racontent ceci : Lumen ferme. Un titre évoque un démenti ou un désaccord. Attention, les chiffres diffèrent : 300 postes selon A et C, 450 postes selon B.", "Ce qui monte : taille douce et compost.", "Des avis opposés sur compost. D’un côté : Pour !, dans A. De l’autre : Contre, dans B.", "Et aussi : Un autre, dans Le Courrier.", "À essayer avec ton équipe : Ouvrir la réunion par un tour de table."]) expect(text).toContain(s);
  });

  it("says no address nor sign", () => {
    expect(sayable("Lire 🌱 https://a.example/x?y=1 — « R&D » | 2027")).toBe("Lire, R et D 2027");
  });
});

/** A voice that writes the text itself. */
const echo = (calls: string[] = []): Speak => async (textFile, out) => {
  calls.push(readFileSync(textFile, "utf8"));
  writeFileSync(out, "0123456789");
};

async function world(speak: Speak | null = echo()) {
  const db = sqliteDb(memoryDb());
  const now = () => new Date("2026-12-20T12:00:00.000Z");
  const store = new Store(db, now);
  for (const u of [ALICE, BOB]) await store.ensureUser(u, u);
  const f = await store.createFollow(ALICE, { name: "Jardins", category: "theme", kind: null, progress: null });
  await store.addItem(ALICE, { followId: f.id, source: "rss", externalId: "1", title: "Tailler ses rosiers", detail: "Le Courrier", priority: "week", publishedAt: "2026-12-10T08:00:00.000Z" });
  const dir = mkdtempSync(join(tmpdir(), "radar-voice-"));
  const voice = speak && voiceIn(dir, speak);
  const call = (user: string, path: string, method = "GET", headers: Record<string, string> = {}) => audioRoutes({ signedIn: async () => user, reports: new ReportStore(db, now), voice }).request(path, { method, headers });
  return { dir, call };
}

describe("the month's file", () => {
  it("is made on ask, once, and read by its user only, whole or by parts", async () => {
    const calls: string[] = [];
    const { dir, call } = await world(echo(calls));
    expect(await (await call(ALICE, "/api/audio")).json()).toMatchObject({ voice: true, months: [{ month: "2026-12", file: null }] });
    const [res] = await Promise.all([call(ALICE, "/api/audio/2026-12", "POST"), call(ALICE, "/api/audio/2026-12", "POST")]);
    const { file } = (await res!.json()) as { file: string };
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain("Tailler ses rosiers, dans Le Courrier.");
    expect(readdirSync(dir)).toHaveLength(1);
    expect(await (await call(ALICE, "/api/audio")).json()).toMatchObject({ months: [{ file }] });

    const get = async (range?: string, user = ALICE) => {
      const r = await call(user, file, "GET", range ? { range } : {});
      return [r.status, r.status < 300 ? await r.text() : "", r.headers.get("content-range")];
    };
    expect(await get()).toEqual([200, "0123456789", null]);
    expect(await get("bytes=0-1")).toEqual([206, "01", "bytes 0-1/10"]);
    expect(await get("bytes=7-")).toEqual([206, "789", "bytes 7-9/10"]);
    expect(await get("bytes=-2")).toEqual([206, "89", "bytes 8-9/10"]);
    expect(await get("bytes=10-")).toEqual([416, "", "bytes */10"]);
    expect((await get(undefined, BOB))[0]).toBe(404);
    expect((await call(ALICE, "/api/audio/2026-11", "POST")).status).toBe(404);
  });

  it("says why there is none, and leaves nothing behind", async () => {
    const broken = await world(async () => Promise.reject(new Error("no voice")));
    const res = await broken.call(ALICE, "/api/audio/2026-12", "POST");
    expect([res.status, await res.json()]).toEqual([502, { error: "no voice" }]);
    expect(readdirSync(broken.dir)).toEqual([]);
    const none = await world(null);
    expect((await none.call(ALICE, "/api/audio/2026-12", "POST")).status).toBe(409);
    expect(voiceFrom({}, "x", "linux")).toBeNull();
    expect(voiceFrom({ RADAR_VOICE: "off" }, "x", "win32")).toBeNull();
  });

  it("keeps the last ones only", async () => {
    const dir = mkdtempSync(join(tmpdir(), "radar-voice-"));
    const voice = voiceIn(dir, echo());
    for (let i = 0; i < 6; i++) await voice.make(ALICE, `text ${i}`);
    expect(readdirSync(dir)).toHaveLength(4);
  });

  it.runIf(process.platform === "win32")("is read by a voice of Windows", { timeout: 120_000 }, async () => {
    const dir = mkdtempSync(join(tmpdir(), "radar-voice-"));
    const voice = voiceIn(dir, windowsSpeak("en")); // the voice every Windows of the CI has
    await voice.make(ALICE, "Radar reads the month, é & \"quotes\" $env:PATH included.");
    const [file] = readdirSync(dir);
    expect(readFileSync(join(dir, file!)).subarray(0, 4).toString()).toBe("RIFF");
    expect(statSync(join(dir, file!)).size).toBeGreaterThan(30_000);
    await expect(voiceIn(dir, windowsSpeak("xx")).make(ALICE, "x")).rejects.toThrow("no voice in the language xx");
  });
});

describe("the page", () => {
  const m = { month: "2026-12", title: "<décembre>", minutes: 4, paragraphs: ["Un <b>. Deux ! Trois"], file: null };

  it("offers the file, or the device's own voice", () => {
    expect(audioView({ voice: true, months: [m] })).toContain('data-audio-make="2026-12">Préparer');
    expect(audioView({ voice: false, months: [m] })).not.toContain("data-audio-make");
    expect(audioView({ voice: true, months: [{ ...m, file: "/api/audio/ab.wav" }] })).toContain('src="/api/audio/ab.wav"');
    expect(audioView({ voice: true, months: [m] })).not.toMatch(/<b>|<décembre>/);
    expect(audioView({ voice: true, months: [m] }, { making: "2026-12" })).toContain("disabled>Préparation…");
    expect(audioView(null)).toContain("hors ligne");
  });

  it("reads sentence by sentence, with a voice that stays on the device", () => {
    expect(pieces(["Un. Deux ! Trois", "…"])).toEqual(["Un.", "Deux !", "Trois", "…"]);
    const [far, near, en] = [{ lang: "fr-FR", localService: false }, { lang: "fr-FR", localService: true }, { lang: "en-US", localService: true }];
    expect(deviceVoice([en, far, near])).toBe(near);
    expect(deviceVoice([en, far])).toBeNull();
  });
});
