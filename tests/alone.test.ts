// Radar without the hub (tools/app.mjs, the kit's commands), tried whole: a git repo of this code and its clone, the real
// server over a real store. Only pnpm is played, the clone borrows
// this folder's dependencies; one update is made with the real one.
import { execFile as kitExec, type Exec } from "@hub/web-kit/ai/node";
import { execFileSync } from "node:child_process";
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startCopies } from "../src/node/copies.ts";
import { keptSettings } from "../src/node/kept-settings.ts";
import { runAlone } from "../vendor/hub-web-kit/src/alone/index.ts";

const REPO = join(import.meta.dirname, "..");
const PATH = process.env.PATH ?? "";
const git = (cwd: string, ...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.test", "-c", "core.autocrlf=false", ...a], { cwd, encoding: "utf8" }).trim();
const freePort = () => new Promise<number>((ok) => { const s = createServer().listen(0, "127.0.0.1", () => { const { port } = s.address() as AddressInfo; s.close(() => ok(port)); }); });
/** This folder's code, as Git would publish it. */
const layCode = (to: string) => {
  for (const file of git(REPO, "ls-files", "-z", "--cached", "--others", "--exclude-standard").split("\0").filter((f) => f && existsSync(join(REPO, f)))) {
    mkdirSync(dirname(join(to, file)), { recursive: true });
    cpSync(join(REPO, file), join(to, file));
  }
};
const publishIn = (dev: string, message: string) => { git(dev, "add", "-A"); git(dev, "commit", "-qm", message); git(dev, "push", "-q", "origin", "main"); return git(dev, "rev-parse", "HEAD"); };

describe("Radar alone", () => {
  let work: string, dev: string, root: string, port: number;
  let lines: string[] = [];
  const exec: Exec = async (command, args, o) => {
    if (command !== "pnpm" && command !== "cmd.exe") return kitExec(command, args, o);
    if (args.at(-1) === "build") execFileSync(process.execPath, [join(root, "tools", "build-server.mjs")]);
    else if (!existsSync(join(root, "node_modules"))) symlinkSync(join(REPO, "node_modules"), join(root, "node_modules"), "junction");
    return { code: 0, out: "", err: "", timedOut: false };
  };
  const run = (...argv: string[]) => {
    lines = [];
    return runAlone(root, argv, { exec, say: (l) => lines.push(l), show: () => {}, waitMs: 60_000 });
  };
  const call = async (method: string, path: string, body?: unknown) => {
    const origin = `http://127.0.0.1:${port}`;
    const r = await fetch(origin + path, { method, headers: { origin, "content-type": "application/json" }, ...(body !== undefined && { body: JSON.stringify(body) }) });
    return (await r.json()) as never;
  };
  const follows = async () => (await call("GET", "/api/follows") as { name: string }[]).map((f) => f.name);
  const follow = (name: string) => call("POST", "/api/follows", { name, category: "oeuvre" });
  const publish = (message: string) => publishIn(dev, message);
  const head = () => git(root, "rev-parse", "HEAD");

  beforeAll(async () => {
    // Whole: Windows may name the temporary folder in short (RUNNER~1), and a server is known by its folder's name.
    [work, port] = [realpathSync.native(mkdtempSync(join(tmpdir(), "radar-alone-"))), await freePort()];
    [dev, root] = [join(work, "dev"), join(work, "radar app")];
    process.env.RADAR_ROUTINE = "off"; // no source is read here
    process.env.BRAIN_HOME = join(work, "brain"); // the copies go there, never in the home of who runs this
    // The update asked from the page runs in a process of its own: it finds this pnpm.
    mkdirSync(join(work, "bin"));
    writeFileSync(join(work, "bin", "pnpm"), '#!/bin/sh\n[ "$1" = build ] && exec node tools/build-server.mjs || exit 0\n', { mode: 0o755 });
    writeFileSync(join(work, "bin", "pnpm.cmd"), '@if "%1"=="build" node tools\\build-server.mjs\r\n');
    process.env.PATH = join(work, "bin") + delimiter + PATH;
    git(work, "init", "-q", "--bare", "-b", "main", "origin.git");
    git(work, "clone", "-q", "origin.git", "dev");
    git(dev, "checkout", "-qB", "main");
    layCode(dev);
    const kit = JSON.parse(readFileSync(join(dev, "kit.json"), "utf8")) as { alone: { port: number } };
    kit.alone.port = port;
    writeFileSync(join(dev, "kit.json"), JSON.stringify(kit, null, 2));
    // As a folder: a link named node_modules is not one for Git.
    writeFileSync(join(dev, ".gitignore"), readFileSync(join(dev, ".gitignore"), "utf8").replace("node_modules/", "node_modules"));
    publish("Radar");
    git(work, "clone", "-q", "origin.git", "radar app");
    await exec("pnpm", ["install"], {});
    await exec("pnpm", ["build"], {});
  }, 60_000);
  afterAll(async () => {
    await run("stop");
    delete process.env.RADAR_ROUTINE;
    delete process.env.BRAIN_HOME;
    process.env.PATH = PATH;
    rmSync(work, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  }, 60_000);

  it("opens, copies its data and keeps it from one start to the next", async () => {
    expect(await run("open", "--no-window"), lines.join("\n")).toBe(0);
    await follow("Dune");
    expect(await run("copy")).toBe(0);
    expect(await run("status")).toBe(0);
    expect(lines.join("\n")).toMatch(/alone[\s\S]*running on[\s\S]*copies of the data/);
    expect(await run("stop")).toBe(0);
    expect(await run("open", "--no-window")).toBe(0);
    expect(await follows()).toEqual(["Dune"]);
  }, 120_000);

  it("comes back, code and data, from an update that fails, then takes a good one", async () => {
    const before = head();
    writeFileSync(join(dev, "migrations", "9999_bad.sql"), "DELETE FROM follows;\n");
    appendFileSync(join(dev, "tools", "serve.mjs"), "process.exit(1);\n");
    publish("A bad version");
    expect(await run("update", "--apply")).toBe(1);
    expect(lines.join("\n")).toContain("the former version and its data are back");
    expect([head(), await follows()]).toEqual([before, ["Dune"]]);

    git(dev, "revert", "--no-commit", "HEAD");
    const good = publish("The bad version taken back");
    expect(await run("update", "--apply"), lines.join("\n")).toBe(0);
    expect([head(), await follows()]).toEqual([good, ["Dune"]]);
  }, 240_000);

  it("offers a version that is out in its page, and takes it on a click", async () => {
    type Said = { offer: { to: string; news: string[] } | null; may: boolean; last: { id: string; state: string; code?: string } | null };
    const said = (headers: Record<string, string> = {}) => fetch(`http://127.0.0.1:${port}/api/app/update`, { headers }).then((r) => r.json() as Promise<Said>);
    const until = async (ok: (s: Said) => unknown) => {
      for (const end = Date.now() + 90_000; Date.now() < end; await new Promise((r) => setTimeout(r, 300))) {
        const s = await said().catch(() => null); // the server is off while it is updated
        if (s && ok(s)) return s;
      }
      throw new Error(`too long: ${readFileSync(join(root, "data", "update.log"), "utf8")}`);
    };
    // Windows starts Radar by its launcher, the desktop's shortcut and the start of the session alike.
    const reopen = async () => {
      expect(await run("stop")).toBe(0);
      if (process.platform === "win32") execFileSync("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(root, "tools", "launch.ps1"), "-Port", String(port), "-NoOpen"], { stdio: "ignore" });
      else expect(await run("open", "--no-window")).toBe(0);
    };

    // The end is written before the update opens Radar again: until its process is over, it still watches that server,
    // and would erase the record of the next one if it saw this one stopped.
    const over = async (id: string) => {
      const { last } = await until((s) => s.last?.id === id && s.last.state !== "running");
      const { pid } = JSON.parse(readFileSync(join(root, "data", "update-asked.json"), "utf8")) as { pid: number };
      for (const end = Date.now() + 60_000; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) {
        try { process.kill(pid, 0); } catch { return last; }
      }
      throw new Error(`the update's process ${pid} does not end`);
    };

    const before = head();
    appendFileSync(join(dev, "tools", "serve.mjs"), "process.exit(1);\n");
    const bad = publish("A version that does not start");
    await reopen();
    const { offer, may } = await until((s) => s.offer);
    expect([offer, may]).toEqual([{ to: bad, news: ["A version that does not start"], more: false }, true]);
    const click = async (to: string) => {
      const said = (await call("POST", "/api/app/update", { to })) as { ok: boolean; id: string };
      expect(said).toMatchObject({ ok: true });
      return said;
    };
    const first = await click(bad);
    expect(await over(first.id)).toMatchObject({ state: "back", code: "start" });
    expect([head(), await follows()]).toEqual([before, ["Dune"]]);

    git(dev, "revert", "--no-commit", "HEAD");
    const good = publish("It starts again");
    await reopen();
    await until((s) => s.offer?.to === good);
    const second = await click(good);
    expect(await over(second.id)).toMatchObject({ state: "done" });
    expect([head(), await follows()]).toEqual([good, ["Dune"]]);
  }, 300_000);
});

describe("an update with the real pnpm", () => {
  it("installs a kit that changed under the same lockfile", async () => {
    const work = realpathSync.native(mkdtempSync(join(tmpdir(), "radar-kit-")));
    const [dev, root, port] = [join(work, "dev"), join(work, "app"), await freePort()];
    const said: string[] = [];
    process.env.BRAIN_HOME = join(work, "brain");
    process.env.RADAR_ROUTINE = "off";
    const pnpm = (...args: string[]) => (process.platform === "win32" ? execFileSync("cmd.exe", ["/d", "/c", "pnpm", ...args], { cwd: root }) : execFileSync("pnpm", args, { cwd: root }));
    try {
      git(work, "init", "-q", "--bare", "-b", "main", "origin.git");
      git(work, "clone", "-q", "origin.git", "dev");
      git(dev, "checkout", "-qB", "main");
      layCode(dev);
      publishIn(dev, "Radar");
      git(work, "clone", "-q", "origin.git", "app");
      pnpm("install", "--frozen-lockfile", "--prefer-offline");
      pnpm("build");

      // A server that needs what the new kit alone has, as when the kit brought ./update/node.
      const kit = join(dev, "vendor", "hub-web-kit");
      const pkg = JSON.parse(readFileSync(join(kit, "package.json"), "utf8")) as { exports: Record<string, string> };
      pkg.exports["./brand-new"] = "./src/brand-new.ts";
      writeFileSync(join(kit, "package.json"), JSON.stringify(pkg, null, 2));
      writeFileSync(join(kit, "src", "brand-new.ts"), "export const brandNew = true;\n");
      const server = join(dev, "src", "node", "server.ts");
      writeFileSync(server, 'import "@hub/web-kit/brand-new";\n' + readFileSync(server, "utf8"));
      const good = publishIn(dev, "A new kit");
      expect(git(dev, "diff", "--name-only", "HEAD~1", "--", "pnpm-lock.yaml")).toBe("");
      expect(await runAlone(root, ["update", "--apply", "--port", String(port)], { say: (l) => said.push(l), show: () => {}, waitMs: 60_000 }), said.join("\n")).toBe(0);
      expect(git(root, "rev-parse", "HEAD")).toBe(good);
    } finally {
      delete process.env.BRAIN_HOME;
      delete process.env.RADAR_ROUTINE;
      rmSync(work, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
    }
  }, 300_000);
});

describe("the day's copy", () => {
  it("is made once a day by the server, of the app's own store only", () => {
    const root = mkdtempSync(join(tmpdir(), "radar-copies-"));
    process.env.HUB_APP_COPIES = join(root, "copies");
    const copies = () => (existsSync(join(root, "copies")) ? readdirSync(join(root, "copies")).filter((n) => n.endsWith(".db")).length : 0);
    const said: string[] = [];
    const start = (dbPath: string) => startCopies({ root, dbPath, log: (l) => said.push(l) })();
    mkdirSync(join(root, "data"));
    writeFileSync(join(root, "kit.json"), readFileSync(join(REPO, "kit.json")));
    const store = join(root, "data", "radar.db");
    start(store);
    expect([copies(), said]).toEqual([0, []]); // no data yet
    writeFileSync(store, "");
    start(join(root, "data", "other.db"));
    expect(copies()).toBe(0);
    start(store);
    start(store);
    expect([copies(), said.length]).toEqual([1, 2]); // made, then proven
    rmSync(join(root, "copies"), { recursive: true });
    writeFileSync(store, "not a database, and longer than nothing".repeat(40));
    start(store);
    expect(said.at(-1)).toContain("NO COPY of the data today");
    delete process.env.HUB_APP_COPIES;
  });
});

describe("the settings kept on this PC", () => {
  it("are none without their file", () => expect(keptSettings(join(tmpdir(), "no-such-settings.xml"))).toEqual({}));

  it.skipIf(process.platform !== "win32")("are read back by Windows, the password too, or said unreadable", () => {
    const file = join(mkdtempSync(join(tmpdir(), "radar-kept-")), "settings.xml");
    execFileSync("powershell.exe", ["-NoProfile", "-Command", "$s = New-Object Security.SecureString; 'p4ss'.ToCharArray() | ForEach-Object { $s.AppendChar($_) }; Export-Clixml -LiteralPath $env:OUT_FILE -InputObject @{ RADAR_AI = 'claude'; RADAR_BRAIN = ('C:\\caf' + [char]0xE9); RADAR_SMTP_PASSWORD = $s }"], { env: { ...process.env, OUT_FILE: file } });
    expect(readFileSync(file, "utf8")).not.toContain("p4ss");
    expect(keptSettings(file)).toEqual({ RADAR_AI: "claude", RADAR_BRAIN: "C:\\café", RADAR_SMTP_PASSWORD: "p4ss" });
    writeFileSync(file, "<half");
    const said: string[] = [];
    expect(keptSettings(file, (l) => said.push(l))).toEqual({});
    expect(said).toHaveLength(1);
  }, 60_000);
});
