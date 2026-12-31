// The real server beside a real broker, three starts over one store: alone, with the hub, and after the hub: started by
// itself with the link it kept, then with the hub gone. Radar's own work never depends on it.
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { PASSWORD, startBroker } from "./broker.ts";

const ROOT = join(import.meta.dirname, "..");
const freePort = () => new Promise<number>((ok) => { const s = createServer().listen(0, "127.0.0.1", () => { const { port } = s.address() as AddressInfo; s.close(() => ok(port)); }); });
let running: ChildProcess | null = null;
const stop = async () => {
  const child = running;
  running = null;
  if (!child || child.exitCode !== null) return;
  const over = new Promise((r) => child.once("exit", r));
  child.kill();
  await over;
};
afterEach(stop);

it("works alone, with the hub, with the link it kept, and once the hub is gone", async () => {
  const [work, port] = [mkdtempSync(join(tmpdir(), "radar-hub-")), await freePort()];
  const page = `http://127.0.0.1:${port}`;
  let said = "";
  /** A start; `hub`: the variables the hub gives. */
  const start = async (hub: Record<string, string> = {}) => {
    await stop();
    said = "";
    const own = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(HUB_|RADAR_)/.test(k)));
    const child = spawn(process.execPath, ["--import", "tsx", join(ROOT, "src", "node", "server.ts"), "--port", String(port)], { cwd: ROOT, env: { ...own, RADAR_DB: join(work, "data", "radar.db"), RADAR_ROUTINE: "off", RADAR_HUB_DIGEST: "off", BRAIN_HOME: join(work, "brain"), ...hub } });
    running = child;
    for (const out of [child.stdout, child.stderr]) out.setEncoding("utf8").on("data", (t: string) => (said += t));
    await expect.poll(() => said, { timeout: 30_000 }).toContain("AI summaries");
  };
  const call = async (method: string, path: string, body?: unknown) => {
    const r = await fetch(page + path, { method, headers: { origin: page, "content-type": "application/json" }, ...(body !== undefined && { body: JSON.stringify(body) }) });
    expect(r.ok, `${method} ${path}: ${r.status}`).toBe(true);
    return (await r.json()) as never;
  };
  const link = async () => (await call("GET", "/api/host-settings") as { hub: object }).hub;
  const works = async (name: string) => {
    await call("POST", "/api/follows", { name, category: "theme" });
    return (await call("GET", "/api/follows") as { name: string }[]).map((f) => f.name).sort();
  };
  const connected = async () => (await call("GET", "/api/reward") as { bridge: { connected?: boolean } }).bridge.connected;
  const broker = await startBroker();
  try {
    await start();
    expect([await link(), await works("a")]).toEqual([{ on: false, kept: false, seen: false }, ["a"]]);
    expect(said).toContain("App Focus bridge off (HUB_BUS_URL is not set)");

    await start({ HUB_BUS_URL: broker.url, HUB_BUS_PASSWORD_RADAR: PASSWORD });
    expect([await link(), await works("b")]).toEqual([{ on: true, kept: false, seen: true }, ["a", "b"]]);
    await call("PUT", "/api/host-settings/hub", {});

    await start();
    expect([await link(), await works("c")]).toEqual([{ on: true, kept: true, seen: false }, ["a", "b", "c"]]);
    expect(said).toContain(`App Focus bridge on (${broker.url})`);
    await expect.poll(connected, { timeout: 10_000 }).toBe(true); // with the password it kept

    await broker.close();
    expect(await works("d")).toEqual(["a", "b", "c", "d"]);
    await start();
    expect([await link(), await works("e")]).toEqual([{ on: true, kept: true, seen: false }, ["a", "b", "c", "d", "e"]]);
  } finally {
    await stop();
    await broker.close().catch(() => undefined);
    rmSync(work, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  }
}, 120_000);
