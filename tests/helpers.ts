import type { DatabaseSync } from "node:sqlite";
import { createApp } from "../src/api/app.ts";
import { migrate, openSqlite, sqliteDb } from "@hub/web-kit/store/sqlite";
import { MIGRATIONS_DIR } from "../src/store/migrations.ts";
import { Store } from "../src/store/store.ts";

// Invented users for the tests (the repo's code and tests name no one).
export const ALICE = "user-alice";
export const BOB = "user-bob";

export function memoryDb(): DatabaseSync {
  const db = openSqlite(":memory:");
  migrate(db, MIGRATIONS_DIR);
  return db;
}

export async function memoryStore(): Promise<Store> {
  let n = 0;
  const store = new Store(sqliteDb(memoryDb()), () => new Date("2026-12-07T10:00:00Z"), () => `id-${++n}`);
  await store.ensureUser(ALICE, "Alice");
  await store.ensureUser(BOB, "Bob");
  return store;
}

/** An app whose caller is the user named by the X-Test-User header (none: signed out). */
export async function testApp() {
  const store = await memoryStore();
  const app = createApp({ store, auth: async (c) => c.req.header("x-test-user") ?? null });
  const call = (method: string, path: string, user: string | null = ALICE, body?: unknown) =>
    app.request(path, {
      method,
      headers: { ...(user ? { "x-test-user": user } : {}), ...(body !== undefined ? { "content-type": "application/json" } : {}) },
      body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
    });
  return { app, store, call };
}

/** D1's prepared statements and its atomic batch over node:sqlite, to run the D1 adapter in the tests: the kit's. */
export { fakeD1 } from "@hub/web-kit/testing";
