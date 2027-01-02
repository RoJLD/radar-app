// A photo among the user's own publications: its copy bare of what the file says, its limits, and who reads it. No
// network; the JPEG is made here, byte by byte.
import { openSqlite, sqliteDb } from "@hub/web-kit/store/sqlite";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createRadar } from "../src/api/radar.ts";
import { type Creation, publicationOfCreation } from "../src/core/creations.ts";
import { bareJpeg, MAX_BYTES } from "../src/core/photo.ts";
import { MIGRATIONS_DIR } from "../src/store/migrations.ts";
import { Store } from "../src/store/store.ts";
import { ALICE, BOB, memoryDb } from "./helpers.ts";
// @ts-expect-error the page's modules are plain JavaScript, served as they are
import { fitted } from "../web/photo.js";

const segment = (marker: number, data: number[]) => [0xff, marker, (data.length + 2) >> 8, (data.length + 2) & 255, ...data];
const said = (text: string) => [...Buffer.from(text)];
/** A JPEG's frame: a place in Exif, a comment, two scans with a stuffed byte and a restart, and bytes after the end. */
const jpeg = ({ width = 640, height = 480, scan = [1, 0xff, 0, 2, 0xff, 0xd0, 3] } = {}) =>
  Buffer.from([0xff, 0xd8, ...segment(0xe1, said("Exif GPS 48.85")), ...segment(0xee, said("Adobe")), ...segment(0xfe, said("my camera")), ...segment(0xc2, [8, height >> 8, height & 255, width >> 8, width & 255, 1, 1, 17, 0]), 0xff, ...segment(0xda, [1, 1, 0]), ...scan, ...segment(0xc4, [0]), ...segment(0xda, [1, 1, 0]), 9, 0xff, 0xd9, ...said("after the end")]);
const PHOTO = { type: "photo", title: "Un soir", photo: jpeg().toString("base64"), url: "http://immich.home:2283/photos/1", theme: "Voyage" };

async function world() {
  const db = sqliteDb(memoryDb());
  const store = new Store(db);
  await store.ensureUser(ALICE, "Alice");
  await store.ensureUser(BOB, "Bob");
  const as = (userId: string) => {
    const app = createRadar({ db, auth: { mode: "local", userId }, store });
    return async (method: string, path: string, body?: unknown) => app.request(path, { method, headers: { "content-type": "application/json" }, ...(body !== undefined && { body: JSON.stringify(body) }) });
  };
  return { db, alice: as(ALICE), bob: as(BOB) };
}

describe("a photo", () => {
  it("is kept without the place, the camera nor what follows it, its image untouched", () => {
    const { bytes, width, height } = bareJpeg(jpeg());
    expect([width, height]).toEqual([640, 480]);
    const text = Buffer.from(bytes).toString("latin1");
    expect(text).not.toMatch(/GPS|camera|after/);
    expect(text).toContain("Adobe");
    expect(Buffer.from(bytes).includes(Buffer.from([1, 0xff, 0, 2, 0xff, 0xd0, 3, 0xff, 0xc4]))).toBe(true);
    expect([...bytes.slice(-3)]).toEqual([9, 0xff, 0xd9]);
    expect(bareJpeg(bytes).bytes).toEqual(bytes);
  });

  it("is refused broken, cut anywhere, or of another kind", () => {
    const whole = jpeg();
    const end = whole.length - "after the end".length;
    for (let n = 0; n < end; n++) expect(() => bareJpeg(whole.subarray(0, n)), `cut at ${n}`).toThrow(/photo/);
    expect(() => bareJpeg(Buffer.from("<svg onload=alert(1)>"))).toThrow(/JPEG/);
  });

  it("is published, corrected without being sent again, and erased with its publication", async () => {
    const w = await world();
    const made = (await (await w.alice("POST", "/api/creations", PHOTO)).json()) as Creation;
    expect(made).toMatchObject({ type: "photo", url: PHOTO.url, photo: { width: 640, height: 480 } });
    const path = `/api/creations/${made.id}`;
    const shown = await w.alice("GET", `${path}/photo`);
    expect([shown.status, shown.headers.get("content-type"), shown.headers.get("x-content-type-options")]).toEqual([200, "image/jpeg", "nosniff"]);
    expect(Buffer.from(await shown.arrayBuffer()).equals(Buffer.from(bareJpeg(jpeg()).bytes))).toBe(true);
    expect((await w.bob("GET", `${path}/photo`)).status).toBe(404);
    const rest = { ...PHOTO, photo: undefined };
    expect(await (await w.alice("PUT", path, { ...rest, title: "Un matin" })).json()).toMatchObject({ title: "Un matin", photo: { width: 640 } });
    expect(await (await w.alice("PUT", path, { ...PHOTO, photo: jpeg({ width: 800 }).toString("base64") })).json()).toMatchObject({ photo: { width: 800 } });
    expect(((await (await w.alice("GET", "/api/account/export")).json()) as { creations: { photo: { data: string } }[] }).creations[0]!.photo.data).toMatch(/^\/9j|^\/9/);
    expect((await w.alice("DELETE", path)).status).toBe(204);
    expect(await w.db.all("SELECT * FROM creation_photos")).toEqual([]);
    const other = (await (await w.alice("POST", "/api/creations", PHOTO)).json()) as Creation;
    expect(await (await w.alice("PUT", `/api/creations/${other.id}`, { type: "note", title: "x", body: "y" })).json()).toMatchObject({ photo: null });
    expect(await w.db.all("SELECT * FROM creation_photos")).toEqual([]);
  });

  it("needs its image, within its limits, and only its own type takes one", async () => {
    const w = await world();
    const b64 = (b: Buffer) => b.toString("base64");
    for (const bad of [{ photo: undefined }, { photo: "é" }, { photo: 1 }, { photo: b64(Buffer.from("GIF89a")) }, { photo: b64(jpeg({ width: 2049 })) }, { photo: b64(jpeg({ width: 0 })) }, { photo: b64(jpeg({ scan: Array<number>(MAX_BYTES).fill(1) })) }, { url: "ftp://x.example" }, { type: "note", body: "x", url: "" }]) {
      expect((await w.alice("POST", "/api/creations", { ...PHOTO, ...bad })).status, JSON.stringify(bad).slice(0, 80)).toBe(400);
    }
    expect(await w.db.all("SELECT * FROM creations")).toEqual([]);
  });

  it("is read by the user's tools at their own address, its home address kept back", async () => {
    const w = await world();
    const made = (await (await w.alice("POST", "/api/creations", PHOTO)).json()) as Creation;
    const open = async (target: object) => ((await (await w.alice("POST", "/api/accesses", { name: "x", ...target })).json()) as { token: string }).token;
    const token = await open({ creations: true });
    const feed = (await (await w.alice("GET", `/api/flux/${token}/feed.json`)).json()) as { items: { attachments: { url: string }[] }[] };
    const { url } = feed.items[0]!.attachments[0]!;
    expect(feed.items[0]).toMatchObject({ attachments: [{ mime_type: "image/jpeg", title: "Un soir" }] });
    expect(url).toMatch(new RegExp(`/api/flux/${token}/photos/${made.id}\\.jpg$`));
    expect((await w.alice("GET", new URL(url).pathname)).headers.get("content-type")).toBe("image/jpeg");
    const rss = await (await w.alice("GET", `/api/flux/${token}/feed.xml`)).text();
    expect(rss).toContain('type="image/jpeg"');
    expect(JSON.stringify(feed) + rss).not.toContain("immich");
    expect(publicationOfCreation({ ...made, url: "https://immich.example/1" }, "A").url).toBe("https://immich.example/1");
    expect((await w.alice("GET", `/api/flux/${await open({ recipe: "Travail" })}/photos/${made.id}.jpg`)).status).toBe(404);
    expect((await w.alice("GET", `/api/flux/${token}/photos/nope.jpg`)).status).toBe(404);
  });

  it("may be one of an album, whose photos are added, moved and taken out", async () => {
    const w = await world();
    const [a, b, c] = [100, 200, 300].map((width) => jpeg({ width }).toString("base64"));
    const widths = (x: Creation) => x.photos.map((p) => p.width);
    const made = (await (await w.alice("POST", "/api/creations", { ...PHOTO, photo: undefined, photos: [a, b] })).json()) as Creation;
    expect(widths(made)).toEqual([100, 200]);
    expect(made.photo).toEqual({ width: 100, height: 480 });
    const put = async (photos?: unknown) => w.alice("PUT", `/api/creations/${made.id}`, { ...PHOTO, photo: undefined, photos });
    expect(widths((await (await put()).json()) as Creation)).toEqual([100, 200]);
    expect(widths((await (await put([1, c, 0])).json()) as Creation)).toEqual([200, 300, 100]);
    for (const bad of [[], [3], [-1], [0.5], [0, 0], "0", [null], Array(11).fill(a)]) expect((await put(bad)).status, JSON.stringify(bad).slice(0, 40)).toBe(400);
    expect(((await (await w.alice("GET", "/api/creations")).json()) as Creation[]).map(widths)).toEqual([[200, 300, 100]]);
    const exported = (await (await w.alice("GET", "/api/account/export")).json()) as { creations: { photo: { width: number }; otherPhotos: { data: string }[] }[] };
    expect(exported.creations[0]).toMatchObject({ photo: { width: 200 }, otherPhotos: [{ width: 300 }, { width: 100 }] });

    const size = async (path: string) => { const r = await w.alice("GET", path); return r.status === 200 ? bareJpeg(new Uint8Array(await r.arrayBuffer())).width : r.status; };
    expect(await size(`/api/creations/${made.id}/photo?place=1`)).toBe(300);
    expect(await size(`/api/creations/${made.id}/photo?place=3`)).toBe(404);
    const { token } = (await (await w.alice("POST", "/api/accesses", { name: "x", creations: true })).json()) as { token: string };
    const feed = (await (await w.alice("GET", `/api/flux/${token}/feed.json`)).json()) as { items: { attachments: { url: string; title: string }[] }[] };
    const told = feed.items[0]!.attachments;
    expect(told.map((t) => t.title)).toEqual(["Un soir (1/3)", "Un soir (2/3)", "Un soir (3/3)"]);
    expect(await Promise.all(told.map((t) => size(new URL(t.url).pathname)))).toEqual([200, 300, 100]);
    for (const n of ["0", "1", "4"]) expect(await size(`/api/flux/${token}/photos/${made.id}.${n}.jpg`)).toBe(404);
    expect((await w.alice("DELETE", `/api/creations/${made.id}`)).status).toBe(204);
    expect(await w.db.all("SELECT * FROM creation_photos")).toEqual([]);
  });

  it("is made to fit, never larger", () => {
    expect(fitted(4000, 3000, 2048)).toEqual([2048, 1536]);
    expect(fitted(300, 200, 2048)).toEqual([300, 200]);
    expect(fitted(10000, 1, 2048)).toEqual([2048, 1]);
  });
});

it("what was published before stays as it is", () => {
  const db = openSqlite(":memory:");
  for (const f of readdirSync(MIGRATIONS_DIR).sort().filter((f) => f < "0023")) db.exec(readFileSync(join(MIGRATIONS_DIR, f), "utf8"));
  db.exec("INSERT INTO users (id, display_name, created_at) VALUES ('u', 'U', 'x'); INSERT INTO creations (id, user_id, type, title, body, created_at) VALUES ('c', 'u', 'note', 'T', 'B', 'x')");
  const before = db.prepare("SELECT * FROM creations").all();
  db.exec(readFileSync(join(MIGRATIONS_DIR, "0023_photos.sql"), "utf8"));
  expect(db.prepare("SELECT * FROM creations").all()).toEqual(before);
});

it("a photo kept before the albums is the first of its own", () => {
  const db = openSqlite(":memory:");
  for (const f of readdirSync(MIGRATIONS_DIR).sort().filter((f) => f < "0027")) db.exec(readFileSync(join(MIGRATIONS_DIR, f), "utf8"));
  db.exec("INSERT INTO users (id, display_name, created_at) VALUES ('u', 'U', 'x'); INSERT INTO creations (id, user_id, type, title, created_at) VALUES ('c', 'u', 'photo', 'T', 'x'); INSERT INTO creation_photos VALUES ('c', 'QUJD', 3, 2)");
  db.exec(readFileSync(join(MIGRATIONS_DIR, "0027_photo_albums.sql"), "utf8"));
  expect(db.prepare("SELECT * FROM creation_photos").all()).toEqual([{ creation_id: "c", position: 0, data: "QUJD", width: 3, height: 2 }]);
});
