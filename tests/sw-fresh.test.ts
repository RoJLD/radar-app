// The service worker asks the server for the page's files, never the browser's own cache (@hub/web-kit 0.29.1): that one
// can still hold files from before an update, and the page would be half old, half new.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createContext, runInContext } from "node:vm";
import { describe, expect, it } from "vitest";

const ORIGIN = "http://127.0.0.1:8800";
type Asked = { url: string; cache: string };
type Handler = (event: { request?: unknown; waitUntil?(p: Promise<unknown>): void; respondWith?(p: Promise<Response>): void }) => void;

/** The app's worker over a network that notes each request and its cache mode. */
function worker() {
  const asked: Asked[] = [];
  const handlers = new Map<string, Handler>();
  class Ask {
    readonly url: string;
    readonly cache: string;
    constructor(url: string, init: { cache?: string } = {}) {
      this.url = url;
      this.cache = init.cache ?? "default";
    }
  }
  const fetch = async (r: Asked, init?: { cache?: string }) => {
    asked.push({ url: new URL(r.url, ORIGIN).pathname, cache: init?.cache ?? r.cache });
    return new Response("x");
  };
  const add = async (r: string | Ask) => void (await fetch(typeof r === "string" ? new Ask(r) : r));
  const cache = { add, addAll: (all: (string | Ask)[]) => Promise.all(all.map(add)), put: async () => undefined };
  const caches = { open: async () => cache, keys: async () => [], delete: async () => true, match: async () => undefined };
  const self = { addEventListener: (type: string, h: Handler) => handlers.set(type, h), location: { origin: ORIGIN }, skipWaiting: async () => undefined, clients: { claim: async () => undefined } };
  runInContext(readFileSync(join(import.meta.dirname, "..", "web", "sw.js"), "utf8"), createContext({ self, caches, fetch, Request: Ask, Response, URL }));
  return {
    asked,
    install: async () => {
      const waits: Promise<unknown>[] = [];
      handlers.get("install")!({ waitUntil: (p) => waits.push(p) });
      await Promise.all(waits);
    },
    browse: async (path: string, headers: Record<string, string> = {}) => {
      let answer: Promise<Response> | undefined;
      handlers.get("fetch")!({ request: { url: ORIGIN + path, method: "GET", mode: "cors", cache: "default", headers: new Headers(headers) }, respondWith: (p) => (answer = p) });
      await answer;
      return asked.at(-1);
    },
  };
}

describe("the service worker and an update", () => {
  it("fills its offline copies from the server", async () => {
    const w = worker();
    await w.install();
    expect(w.asked.length).toBeGreaterThan(5);
    expect(w.asked.filter((a) => a.cache !== "no-cache")).toEqual([]);
  });

  it("asks the server for each file of the page, a request for part of one as it is", async () => {
    const w = worker();
    expect(await w.browse("/app.js")).toEqual({ url: "/app.js", cache: "no-cache" });
    expect(await w.browse("/app.js", { range: "bytes=0-" })).toEqual({ url: "/app.js", cache: "default" });
  });
});
