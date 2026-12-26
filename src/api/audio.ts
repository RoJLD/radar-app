// The month told aloud (core/audio.ts): its text, and the file a voice of the host makes of it, on the user's ask only.
import { Hono, type Context } from "hono";
import { monthAudio, type MonthAudio } from "../core/audio.ts";
import type { ReportStore } from "../store/reports.ts";

/** A host's voice, and the files it made (src/node/voice.ts). */
export interface Voice {
  /** What names a text's file. */
  idOf(text: string): string;
  make(userId: string, text: string): Promise<void>;
  /** A file's bytes; null when there is none. */
  size(userId: string, id: string): Promise<number | null>;
  /** From `start` to `end`, both included. */
  read(userId: string, id: string, start: number, end: number): Promise<Uint8Array<ArrayBuffer>>;
}

export interface AudioDeps {
  signedIn: (c: Context) => Promise<string>;
  reports: ReportStore;
  voice: Voice | null;
}

const textOf = (m: MonthAudio): string => m.paragraphs.join("\n\n");

export function audioRoutes({ signedIn, reports, voice }: AudioDeps): Hono {
  const app = new Hono();

  const months = async (userId: string): Promise<MonthAudio[]> => {
    const out: MonthAudio[] = [];
    for (const back of [1, 0] as const) {
      const { period, contents } = await reports.monthOf(userId, back);
      const m = monthAudio(period, contents, { running: back === 0 });
      if (m) out.push(m);
    }
    return out;
  };
  const given = async (userId: string, m: MonthAudio) => {
    const id = voice?.idOf(textOf(m));
    return { ...m, file: id && (await voice!.size(userId, id)) !== null ? `/api/audio/${id}.wav` : null };
  };

  // The last month and the one under way, those that hold something: [{month, title, paragraphs, minutes, file}].
  app.get("/api/audio", async (c) => {
    const userId = await signedIn(c);
    return c.json({ voice: voice !== null, months: await Promise.all((await months(userId)).map((m) => given(userId, m))) });
  });

  app.post("/api/audio/:month", async (c) => {
    const userId = await signedIn(c);
    const m = (await months(userId)).find((x) => x.month === c.req.param("month"));
    if (!m) return c.json({ error: "nothing to tell for that month" }, 404);
    if (!voice) return c.json({ error: "this host has no voice" }, 409);
    try {
      await voice.make(userId, textOf(m));
    } catch (e) {
      return c.json({ error: (e as Error).message }, 502);
    }
    return c.json(await given(userId, m), 201);
  });

  // By parts too: an iPhone plays nothing without them.
  app.get("/api/audio/:file{[0-9a-f]+\\.wav}", async (c) => {
    const userId = await signedIn(c);
    const id = c.req.param("file").slice(0, -4);
    const size = await voice?.size(userId, id);
    if (!voice || !size) return c.json({ error: "no such file" }, 404);
    const headers = { "content-type": "audio/wav", "accept-ranges": "bytes", "cache-control": "private, max-age=86400" };
    const asked = /^bytes=(\d*)-(\d*)$/.exec(c.req.header("range") ?? "");
    if (!asked || (!asked[1] && !asked[2])) return c.body(await voice.read(userId, id, 0, size - 1), 200, headers);
    const start = asked[1] ? Number(asked[1]) : Math.max(0, size - Number(asked[2]));
    const end = asked[1] && asked[2] ? Math.min(Number(asked[2]), size - 1) : size - 1;
    if (start > end) return c.body(null, 416, { "content-range": `bytes */${size}` });
    return c.body(await voice.read(userId, id, start, end), 206, { ...headers, "content-range": `bytes ${start}-${end}/${size}` });
  });

  return app;
}
