// Radar without the hub (tools/app.mjs, the kit's commands), tried whole: a git repo of this code and its clone, the real
// server over a real store. Only pnpm is played: the clone borrows this folder's dependencies.
import { execFile as kitExec, type Exec } from "@hub/web-kit/ai/node";
import { execFileSync } from "node:child_process";
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startCopies } from "../src/node/copies.ts";
import { keptSettings } from "../src/node/kept-settings.ts";
import { runAlone } from "../vendor/hub-web-kit/src/alone/index.ts";

const REPO = join(import.meta.dirname, "..");
const git = (cwd: string, ...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.test", "-c", "core.autocrlf=false", ...a], { cwd, encoding: "utf8" }).trim();
const freePort = () => new Promise<number>((ok) => { const s = createServer().listen(0, "127.0.0.1", () => { const { port } = s.address() as AddressInfo; s.close(() => ok(port)); }); });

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
    return runAlone(root, [...argv, "--port", String(port)], { exec, say: (l) => lines.push(l), show: () => {}, waitMs: 60_000 });
  };
  const call = async (method: string, path: string, body?: unknown) => {
    const origin = `http://127.0.0.1:${port}`;
    const r = await fetch(origin + path, { method, headers: { origin, "content-type": "application/json" }, ...(body !== undefined && { body: JSON.stringify(body) }) });
    return (await r.json()) as never;
  };
  const follows = async () => (await call("GET", "/api/follows") as { name: string }[]).map((f) => f.name);
  const follow = (name: string) => call("POST", "/api/follows", { name, category: "oeuvre" });
  const publish = (message: string) => { git(dev, "add", "-A"); git(dev, "commit", "-qm", message); git(dev, "push", "-q", "origin", "main"); return git(dev, "rev-parse", "HEAD"); };
  const head = () => git(root, "rev-parse", "HEAD");

  beforeAll(async () => {
    [work, port] = [mkdtempSync(join(tmpdir(), "radar-alone-")), await freePort()];
    [dev, root] = [join(work, "dev"), join(work, "radar app")];
    process.env.RADAR_ROUTINE = "off"; // no source is read here
    git(work, "init", "-q", "--bare", "-b", "main", "origin.git");
    git(work, "clone", "-q", "origin.git", "dev");
    git(dev, "checkout", "-qB", "main");
    for (const file of git(REPO, "ls-files", "-z", "--cached", "--others", "--exclude-standard").split("\0").filter((f) => f && existsSync(join(REPO, f)))) {
      mkdirSync(dirname(join(dev, file)), { recursive: true });
      cpSync(join(REPO, file), join(dev, file));
    }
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
});

describe("the day's copy", () => {
  it("is made once a day by the server, of the app's own store only", () => {
    const root = mkdtempSync(join(tmpdir(), "radar-copies-"));
    const copies = () => (existsSync(join(root, "data", "backups")) ? readdirSync(join(root, "data", "backups")).length : 0);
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
    expect([copies(), said.length]).toEqual([1, 1]);
    rmSync(join(root, "data", "backups"), { recursive: true });
    writeFileSync(store, "not a database, and longer than nothing".repeat(40));
    start(store);
    expect(said.at(-1)).toContain("NO COPY of the data today");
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
