// A read never writes: a page of another site cannot send Radar a write, but it can make a browser send a read.
import { sqliteDb } from "@hub/web-kit/store/sqlite";
import { readsThatWrite, watchWrites } from "@hub/web-kit/testing";
import { expect, it } from "vitest";
import { createRadar } from "../src/api/radar.ts";
import { Store } from "../src/store/store.ts";
import { memoryDb } from "./helpers.ts";

it("no read of the API writes in the store, but the digest kept on its first read", async () => {
  const watch = watchWrites(sqliteDb(memoryDb()));
  const app = createRadar({ db: watch.db, auth: { mode: "local", userId: "local" } });
  await new Store(watch.db).ensureUser("local", "Local");
  const found = await readsThatWrite(app, watch, (path) => app.request(path.replace(/:\w+/g, "1")));
  // The last finished period's digest is stored on its first read, once and the same whoever asks (SPEC §7).
  expect(Object.keys(found)).toEqual(["/api/digest"]);
  expect(found["/api/digest"]!.join()).toMatch(/^INSERT INTO digests [^;]*$/);
});
