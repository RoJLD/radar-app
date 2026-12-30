// Radar for the user's agents (src/node/mcp.ts): the protocol in its two eras, the tools, and a store never written.
import { sqliteDb, migrate, openSqlite } from "@hub/web-kit/store/sqlite";
import { spawnSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { TOOLS, answerLine, withReader, type Read } from "../src/node/mcp.ts";
import { LOCAL_USER } from "../src/node/verbs.ts";
import { MIGRATIONS_DIR } from "../src/store/migrations.ts";
import { ActionStore } from "../src/store/actions.ts";
import { ReportStore } from "../src/store/reports.ts";
import { Store } from "../src/store/store.ts";

const NOW = new Date("2026-12-26T10:00:00Z");
const META = { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientCapabilities": {} };

async function world() {
  const dbPath = join(mkdtempSync(join(tmpdir(), "radar-mcp-")), "radar.db");
  const sqlite = openSqlite(dbPath);
  migrate(sqlite, MIGRATIONS_DIR);
  const db = sqliteDb(sqlite);
  const store = new Store(db, () => NOW);
  await store.ensureUser(LOCAL_USER, "Local");
  const follow = await store.createFollow(LOCAL_USER, { name: "Management", category: "theme", kind: null, progress: null, report: { every: "monthly", email: false, notify: false, summary: false } });
  const add = (id: string, title: string, publishedAt: string, url: string) => store.addItem(LOCAL_USER, { followId: follow.id, source: "rss", externalId: id, title, detail: "Le Journal", url, publishedAt, priority: "later" });
  await add("1", "Le feedback, mode d’emploi", "2026-12-24T00:00:00.000Z", "https://x.example/1");
  await add("2", "Le budget", "2026-10-01T00:00:00.000Z", "javascript:alert(1)");
  await new ReportStore(db, () => NOW).buildNow(LOCAL_USER, follow.id);
  const read: Read = (work) => withReader(dbPath, work);
  const rpc = async (method: string, params: object = {}) => JSON.parse((await answerLine(JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }), read, () => NOW))!) as { result?: Record<string, unknown>; error?: { code: number; data?: unknown } };
  const tool = async (name: string, args: object = {}) => {
    const r = (await rpc("tools/call", { name, arguments: args })).result as { content: { text: string }[]; isError: boolean };
    return r.isError ? { error: r.content[0]!.text } : JSON.parse(r.content[0]!.text);
  };
  return { dbPath, sqlite, read, rpc, tool };
}

describe("the protocol", () => {
  it("opens with initialize for the clients of before 2026-07-28", async () => {
    const { rpc, read } = await world();
    expect((await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {} })).result).toMatchObject({ protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "radar" } });
    expect((await rpc("initialize", { protocolVersion: "2099-01-01" })).result).toMatchObject({ protocolVersion: "2025-11-25" });
    expect(await answerLine('{"jsonrpc":"2.0","method":"notifications/initialized"}', read)).toBeNull();
    const list = (await rpc("tools/list")).result!;
    expect(Object.keys(list)).toEqual(["tools"]);
    expect((list.tools as { name: string; annotations: object }[]).map((t) => [t.name, t.annotations])).toEqual(Object.keys(TOOLS).map((n) => [n, expect.objectContaining({ readOnlyHint: true })]));
  });

  it("is stateless from 2026-07-28", async () => {
    const { rpc } = await world();
    expect((await rpc("server/discover", { _meta: META })).result).toMatchObject({ resultType: "complete", supportedVersions: ["2026-07-28"], cacheScope: "private" });
    expect((await rpc("tools/list", { _meta: META })).result).toMatchObject({ resultType: "complete", ttlMs: 3_600_000 });
    expect((await rpc("tools/call", { _meta: META, name: "radar_themes" })).result).toMatchObject({ resultType: "complete", isError: false });
    expect((await rpc("tools/list", { _meta: { ...META, "io.modelcontextprotocol/protocolVersion": "1900-01-01" } })).error).toMatchObject({ code: -32022, data: { supported: ["2026-07-28"] } });
    expect((await rpc("tools/list", { _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28" } })).error?.code).toBe(-32602);
    expect((await rpc("server/discover")).error?.code).toBe(-32602);
  });

  it("refuses what it does not know", async () => {
    const { rpc, read } = await world();
    expect((await rpc("resources/list")).error?.code).toBe(-32601);
    expect((await rpc("tools/call", { name: "toString" })).error?.code).toBe(-32602);
    expect(await answerLine("{", read)).toContain("-32700");
    expect(await answerLine("[]", read)).toContain("-32600");
  });
});

describe("the tools", () => {
  it("find, list what is new, and read the reports", async () => {
    const { tool } = await world();
    expect(await tool("radar_search", { question: "feedback ce mois-ci" })).toMatchObject({ scope: "all", total: 1, sources: [{ title: "Le feedback, mode d’emploi", url: "https://x.example/1" }] });
    expect(await tool("radar_search", { question: "budget" })).toMatchObject({ sources: [{ url: null }] });
    expect(await tool("radar_recent")).toMatchObject({ total: 1, items: [{ theme: "Management", kept: false }] });
    expect(await tool("radar_reports", { theme: "Management" })).toMatchObject({ total: 1, reports: [{ finished: false, text: expect.stringContaining("feedback") }] });
    expect(await tool("radar_themes")).toEqual([{ name: "Management", category: "theme", status: "active", reports: "monthly" }]);
  });

  it("tell the agent what to mend", async () => {
    const { tool } = await world();
    expect(await tool("radar_search")).toEqual({ error: expect.stringContaining("q must be") });
    expect(await tool("radar_recent", { days: 0 })).toEqual({ error: "days must be an integer from 1 to 90" });
    expect(await tool("radar_recent", { project: "Other" })).toEqual({ error: expect.stringContaining("no such project") });
    expect(await tool("radar_recent", { theme: "Other" })).toEqual({ error: expect.stringContaining("no such theme") });
    expect(await tool("radar_themes", { drop: true })).toEqual({ error: "unknown argument: drop" });
  });

  it("gives a project's news, by its people and its words", async () => {
    const { sqlite, tool } = await world();
    const actions = new ActionStore(sqliteDb(sqlite), () => NOW);
    await actions.saveProject(LOCAL_USER, { name: "Teams", words: ["feedback"], about: "Better meetings" });
    await actions.saveProject(LOCAL_USER, { name: "Garden", words: ["tomato"] });
    expect(await tool("radar_projects")).toEqual([{ name: "Garden", about: "", words: ["tomato"], follows: [] }, { name: "Teams", about: "Better meetings", words: ["feedback"], follows: [] }]);
    expect(await tool("radar_recent", { project: "Teams" })).toMatchObject({ total: 1, items: [{ url: "https://x.example/1" }] });
    expect(await tool("radar_recent", { project: "Garden" })).toMatchObject({ total: 0 });
  });

  it("cannot write, and say when there is no store", async () => {
    const { dbPath } = await world();
    await expect(withReader(dbPath, (r) => r.store.createFollow(r.userId, { name: "x", category: "theme", kind: null, progress: null }))).rejects.toThrow("readonly");
    await expect(withReader(`${dbPath}.none`, async () => 1)).rejects.toThrow("start it once");
  });
});

it("runs as a program, with nothing but the protocol on its output", async () => {
  const { dbPath } = await world();
  const repo = join(import.meta.dirname, "..");
  const lines = [{ id: 1, method: "initialize", params: { protocolVersion: "2025-11-25" } }, { method: "notifications/initialized" }, { id: "b", method: "tools/call", params: { name: "radar_search", arguments: { question: "feedback" } } }];
  const r = spawnSync(process.execPath, [join(repo, "node_modules", "tsx", "dist", "cli.mjs"), join(repo, "src", "node", "mcp.ts")], {
    input: lines.map((l) => JSON.stringify({ jsonrpc: "2.0", ...l })).join("\n") + "\n", encoding: "utf8", cwd: tmpdir(), env: { ...process.env, RADAR_DB: dbPath }, timeout: 30_000,
  });
  const out = r.stdout.trim().split("\n").map((l) => JSON.parse(l) as { id: unknown; result: { content?: { text: string }[] } });
  expect(out.map((m) => m.id)).toEqual([1, "b"]);
  expect(out[1]!.result.content![0]!.text).toContain("feedback");
  expect(r.status).toBe(0);
}, 40_000);
