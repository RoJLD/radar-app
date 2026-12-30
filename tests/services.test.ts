import { sqliteDb } from "@hub/web-kit/store/sqlite";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { Services, Startup, StartupState } from "../src/api/services.ts";
import { buildServer } from "../src/node/server.ts";
import { servicesIn, startupOf } from "../src/node/services.ts";
import { Store } from "../src/store/store.ts";
import { ALICE, memoryDb } from "./helpers.ts";
// @ts-expect-error the page's modules are plain JavaScript, served as they are
import { serviceRows } from "../web/services.js";

const ROOT = join(import.meta.dirname, "..");
const folder = () => mkdtempSync(join(tmpdir(), "radar-services-"));

describe("what Radar does by itself", () => {
  it("works until it is turned off, and a change holds for the next start", () => {
    const dir = folder();
    const s = servicesIn(dir, ["sources", "reports"], () => {});
    expect(s.read()).toEqual({ sources: true, reports: true });
    s.set("sources", false);
    expect([s.on("sources"), s.on("reports"), s.on("ai")]).toEqual([false, true, false]);
    expect(servicesIn(dir, ["sources", "reports", "ai"], () => {}).read()).toEqual({ sources: false, reports: true, ai: true });
    expect(JSON.parse(readFileSync(join(dir, "services.json"), "utf8"))).toEqual({ sources: false });
  });

  it.each(["{half", "", "null", "[]", '{"ai":"false"}'])("sends nothing and pays nothing when its file says %j, and a change moves no other switch", (damaged) => {
    const dir = folder();
    const s = servicesIn(dir, ["sources", "reports", "ai"], () => {});
    s.set("ai", false);
    writeFileSync(join(dir, "services.json"), damaged);
    expect(s.read()).toEqual({ sources: true, reports: false, ai: false, unsure: true });
    expect([s.on("reports"), s.on("ai")]).toEqual([false, false]);
    s.set("reports", true);
    expect(s.read()).toEqual({ sources: true, reports: true, ai: false });
    expect(readFileSync(join(dir, "services.json.damaged"), "utf8")).toBe(damaged);
  });

  it("keeps the choice of a service this start does not offer", () => {
    const dir = folder();
    servicesIn(dir, ["sources", "reports", "ai"], () => {}).set("ai", false);
    servicesIn(dir, ["sources", "reports"], () => {}).set("sources", false);
    expect(servicesIn(dir, ["sources", "reports", "ai"], () => {}).read()).toEqual({ sources: false, reports: true, ai: false });
  });
});

describe("the switches' API", () => {
  const PAGE = { host: "127.0.0.1:8790", origin: "http://127.0.0.1:8790", "sec-fetch-site": "same-origin", "content-type": "application/json" };
  const serve = async ({ startup, services }: { startup?: Startup; services?: Services | null } = {}) => {
    const db = sqliteDb(memoryDb());
    await new Store(db).ensureUser(ALICE, "Alice");
    const app = buildServer({ db, auth: { mode: "local", userId: ALICE }, port: 8790, services: services ?? null, startup: startup ?? null });
    return async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
      const r = await app.request(`http://127.0.0.1:8790${path}`, { method, headers: { ...PAGE, ...headers }, ...(body !== undefined && { body: JSON.stringify(body) }) });
      return [r.status, await r.json()] as [number, unknown];
    };
  };

  it("turns a service off and on, and reads the sources once on ask", async () => {
    let asked = 0;
    const ask = await serve({ services: servicesIn(folder(), ["sources", "reports"], () => void asked++) });
    expect(await ask("PATCH", "/api/services/sources", { on: false })).toEqual([200, { sources: false, reports: true }]);
    expect(await ask("GET", "/api/services")).toEqual([200, { sources: false, reports: true }]);
    expect((await ask("PATCH", "/api/services/sources", { on: "no" }))[0]).toBe(400);
    expect((await ask("PATCH", "/api/services/ai", { on: false }))[0]).toBe(404); // this host has none
    expect((await ask("POST", "/api/services/sources/read", {}))[0]).toBe(202);
    expect(asked).toBe(1);
  });

  it("says nothing where the host decides", async () => {
    const ask = await serve();
    expect(await ask("GET", "/api/services")).toEqual([200, null]);
    expect((await ask("PATCH", "/api/services/sources", { on: false }))[0]).toBe(404);
    expect(await ask("GET", "/api/startup")).toEqual([200, { state: null }]);
  });

  it("changes the start with Windows from this PC's page only", async () => {
    let state: StartupState = "absent";
    const startup = startupOf({ root: ROOT, port: 8790, platform: "win32", exec: async (_, args) => {
      if (args.includes("-On")) state = "on";
      if (args.includes("-Off")) state = "off";
      return { code: 0, out: `${state}\r\n`, err: "", timedOut: false };
    } })!;
    const ask = await serve({ startup });
    expect(await ask("GET", "/api/startup")).toEqual([200, { state: "absent" }]);
    expect(await ask("PUT", "/api/startup", { on: true })).toEqual([200, { state: "on" }]);
    const phone = { "x-forwarded-for": "198.18.0.1" };
    expect(await ask("GET", "/api/startup", undefined, phone)).toEqual([200, { state: null }]);
    expect((await ask("PUT", "/api/startup", { on: false }, phone))[0]).toBe(403);
    expect(state).toBe("on");
  });

  it("is not offered elsewhere than on Windows", () => {
    expect(startupOf({ root: ROOT, port: 8790, platform: "linux" })).toBe(null);
  });
});

it("shows a row for each thing that can be changed here", () => {
  const ids = (services: unknown, startup: unknown) => serviceRows(services, startup).map((r: { id: string; on: boolean }) => `${r.id}:${r.on}`);
  expect(ids({ sources: true, reports: false }, "absent")).toEqual(["startup:false", "sources:true", "reports:false"]);
  expect(ids({ sources: true, reports: true, ai: true }, "other")).toEqual(["sources:true", "reports:true", "ai:true"]);
  expect(ids(null, null)).toEqual([]);
});

// This test makes a real scheduled task of the user. Killed halfway, it cannot remove it: so it runs on the CI's Windows,
// thrown away after, and on one's own PC only when asked (RADAR_TEST_STARTUP=1), where it first clears a former one.
const maySchedule = process.platform === "win32" && Boolean(process.env.CI || process.env.RADAR_TEST_STARTUP);
describe.skipIf(!maySchedule)("the start with Windows (tools/startup.ps1)", () => {
  const NAME = "Radar-test";
  const task = ["-TaskPath", "\\Radar-test\\", "-TaskName", NAME];
  const powershell = (command: string) => spawnSync("powershell.exe", ["-NoProfile", "-Command", command], { encoding: "utf8" }).stdout.trim();

  const remove = () => powershell(`Unregister-ScheduledTask -TaskPath '\\Radar-test\\' -TaskName ${NAME} -Confirm:$false -ErrorAction SilentlyContinue`);

  it("is made once, then enabled and disabled, and another folder's is left alone", async () => {
    const startup = startupOf({ root: ROOT, port: 8797, task })!;
    remove();
    try {
      expect(await startup.read()).toBe("absent");
      expect(await startup.set(false)).toBe("absent");
      expect(await startup.set(true)).toBe("on");
      expect(powershell(`$t = Get-ScheduledTask -TaskName ${NAME}; "$($t.Settings.Priority) $($t.Triggers.Count) $($t.Principal.RunLevel)"`)).toBe("4 2 Limited");
      expect(await startup.set(false)).toBe("off");
      expect(await startup.set(true)).toBe("on");
      powershell(`Set-ScheduledTask -TaskPath '\\Radar-test\\' -TaskName ${NAME} -Action (New-ScheduledTaskAction -Execute 'powershell.exe' -Argument '-File "C:\\elsewhere\\tools\\launch.ps1"')`);
      expect(await startup.read()).toBe("other");
      await expect(startup.set(false)).rejects.toThrow("another Radar");
    } finally {
      remove();
    }
  }, 120_000);
});
