// An iPhone's photo: known by its first bytes, its colours named, and read by the page's own worker with the library the
// server gives it. No network; the photo is invented (left red, right blue).
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { HEIF_ROOT, WEB_ROOT } from "../src/node/server.ts";
// @ts-expect-error the page's modules are plain JavaScript, served as they are
import { colorsOf, isHeic } from "../web/heic.js";

const PHOTO = Buffer.from(
  "AAAAHGZ0eXBoZWljAAAAAG1pZjFoZWljbWlhZgAAAZdtZXRhAAAAAAAAACFoZGxyAAAAAAAAAABwaWN0AAAAAAAAAAAAAAAAAAAAADRpbG9jAAAAAERAAAIAAQAAAAABuwABAAAAAAAAAEQAAgAAAAAB/wABAAAAAAAAADoAAAA4aWluZgAAAAAAAgAAABVpbmZlAgAAAAABAABodmMxAAAAABVpbmZlAgAAAQACAABFeGlmAAAAAA5waXRtAAAAAAABAAAA1mlwcnAAAAC3aXBjbwAAAHhodmNDAQNwAAAAkAAAAAAAHvAA/P34+AAADwNgAAEAGEABDAH//wNwAAADAJAAAAMAAAMAHroCQGEAAQArQgEBA3AAAAMAkAAAAwAAAwAeoDCBBZbqSSmubgIaDAgAAAMAyAAAAwAIQGIAAQAHRAHBcrAiQAAAABNjb2xybmNseAABAA0ABoAAAAAUaXNwZQAAAAAAAABgAAAAQAAAABBwaXhpAAAAAAMICAgAAAAXaXBtYQAAAAAAAAABAAEEgQIDBAAAABppcmVmAAAAAAAAAA5jZHNjAAIAAQABAAAAhm1kYXQAAABAKAGvWIsyDpJf//Gev/9iUkPmvMOjd/7yJF9/KT/W5hEMSGkmRx4PNltsV0GEpr03srD9MOo17pgZn3wBSpaehgAAAAZFeGlmAABNTQAqAAAACAACAQ8AAgAAAAoAAAAmARIAAwAAAAEABgAAAAAAAFNlY3JldENhbQA=",
  "base64",
);

interface Answer {
  data?: Uint8ClampedArray;
  width?: number;
  height?: number;
  error?: string;
}

/** What web/heic-worker.js answers, run here with the little it asks of a worker. */
async function read(bytes: Uint8Array): Promise<Answer> {
  const asked: string[] = [];
  const answers: Answer[] = [];
  const self = {
    importScripts: (path: string) => void asked.push(path),
    libheif: createRequire(import.meta.url)(join(HEIF_ROOT, "libheif.js")) as unknown,
    postMessage: (m: Answer) => void answers.push(m),
    onmessage: null as ((e: { data: Uint8Array }) => Promise<void>) | null,
  };
  new Function("self", readFileSync(join(WEB_ROOT, "heic-worker.js"), "utf8"))(self);
  expect(asked).toEqual(["/heif/libheif.js"]);
  await self.onmessage!({ data: bytes });
  expect(answers).toHaveLength(1);
  return answers[0]!;
}

describe("an iPhone's photo", () => {
  it("is known by its first bytes, whatever its name", () => {
    expect(isHeic(PHOTO)).toBe(true);
    expect(isHeic(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1]))).toBe(false);
    expect(isHeic(Buffer.from("\0\0\0\x20ftypavif", "latin1"))).toBe(false);
    expect(isHeic(new Uint8Array())).toBe(false);
  });

  it("says its colours, at an even place or an odd one", () => {
    const name = Buffer.from("Display P3", "utf16le").swap16();
    expect(colorsOf(Buffer.concat([Buffer.alloc(4), name]))).toBe("display-p3");
    expect(colorsOf(Buffer.concat([Buffer.alloc(5), name]))).toBe("display-p3");
    expect(colorsOf(PHOTO)).toBe("srgb");
  });

  it("is read by the page's worker", async () => {
    const { data, width, height } = await read(PHOTO);
    expect([width, height]).toEqual([96, 64]);
    const at = (x: number) => [...data!.slice((32 * 96 + x) * 4, (32 * 96 + x) * 4 + 3)];
    const [left, right] = [at(10), at(85)];
    expect(left[0]).toBeGreaterThan(180);
    expect(left[2]).toBeLessThan(80);
    expect(right[2]).toBeGreaterThan(180);
    expect(right[0]).toBeLessThan(80);
  });

  it("is refused when it is broken", async () => {
    expect((await read(PHOTO.subarray(0, 60))).error).toBeTruthy();
  });
});
