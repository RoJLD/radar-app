// The screens described as files (screens/*.screen.json, `v` 0, the trial shared with Plantes and the theatre apps and
// drawn by the hub's Atlas) and the journeys through them (screens/parcours.json), held to the code: every address
// called is one the server answers, every button and every field of the page belongs to a piece, and back.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createAiChoice, memoryVault } from "@hub/web-kit/ai";
import { sqliteDb } from "@hub/web-kit/store/sqlite";
import { describe, expect, it } from "vitest";
import { type AuthMode, createRadar } from "../src/api/radar.ts";
import { doorOf } from "../src/auth/door.ts";
import { memoryDb } from "./helpers.ts";

const ROOT = join(import.meta.dirname, "..");
const NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** The page's fields, each with its place on the sheet: « panel.field ». */
type Fields = Record<string, string>;
interface Act { calls?: string[]; leads_to: string; on_device?: string; buttons?: string[]; saves?: Record<string, Fields>; unsaved?: Fields; kit?: string }
interface Screen {
  v: number; id: string; app: string; name: string; for: string[]; question: string; status: string; states: string[]; loads: string[];
  page: { v: number; panels: Record<string, { kind: string; schema?: { properties?: Record<string, unknown> } }>; actions: { id: string }[] };
  acts: Record<string, Act>;
}
interface Journey { id: string; for: string[]; goal: string; starts: string; ends: string; steps: { screen: string; by?: string }[] }

const read = (path: string) => readFileSync(join(ROOT, path), "utf8");
const files = readdirSync(join(ROOT, "screens")).filter((f) => f.endsWith(".screen.json")).sort();
const screens = files.map((f) => ({ file: f, ...(JSON.parse(read(`screens/${f}`)) as Screen) }));
const byName = new Map(screens.map((s) => [`${s.app}.${s.id}`, s]));
const journeys = (JSON.parse(read("screens/parcours.json")) as { journeys: Journey[] }).journeys;
const pieces = (s: Screen) => [...Object.keys(s.page.panels), ...s.page.actions.map((a) => a.id)];
const acts = screens.flatMap((s) => Object.entries(s.acts).map(([n, a]) => ({ n, a, where: `${s.file}: ${n}` })));

// --- the server's routes, with and without accounts: « VERB /path », the parameters' names left out ---

const same = (address: string) => address.replace(/:[A-Za-z]+(\{[^}]*\})?/g, ":x");
const db = sqliteDb(memoryDb());
const routes = new Set(
  ([{ mode: "local", userId: "local", door: doorOf(db, { port: 8790, userId: "local" }) }, { mode: "passkey", origin: "http://localhost:8790" }] as AuthMode[])
    .flatMap((auth) => createRadar({ db, auth, aiChoice: createAiChoice({ vault: memoryVault(), mayChange: () => true }).routes }).routes)
    .filter((r) => r.method !== "ALL")
    .map((r) => `${r.method} ${same(r.path)}`),
);

// --- the page's buttons and fields, read in index.html and in the HTML the scripts write. A button is named by its id,
// else by its first data- attribute (« recall=wide », « seen=* » when the data fills it), else, outside a form, by its
// words (« =Relever maintenant »). A form by its id, else « #trial=* » for one per trial, else its script's name
// (« #recall »: one such form per script). A field by its id, else its name, else what the script reads it by. ---

interface Tag { name: string; end: boolean; text: string; after: string }

/** The tags of a source, `${…}` skipped whole: a `>` in there closes nothing. */
function tags(source: string): Tag[] {
  return [...source.matchAll(/<\/?(button|input|select|textarea|form)\b/g)].map((m) => {
    let i = m.index + m[0].length;
    for (let depth = 0, quoted = false; i < source.length; i++) {
      const c = source[i];
      if (source.startsWith("${", i)) { depth++; i++; } else if (depth) depth += c === "{" ? 1 : c === "}" ? -1 : 0;
      else if (c === '"') quoted = !quoted;
      else if (c === ">" && !quoted) break;
    }
    return { name: m[1]!, end: m[0].startsWith("</"), text: source.slice(m.index, i + 1), after: source.slice(i + 1).split("<")[0]! };
  });
}
const star = (s: string) => s.replace(/\$\{[^}]*\}/g, "*").trim();
const attribute = (t: Tag, key: string) => { const v = new RegExp(`\\s${key}="([^"]*)"`).exec(t.text)?.[1]; return v === undefined ? undefined : star(v); };
function mark(t: Tag): string | undefined {
  const m = /\sdata-([a-z-]+)(?:="([^"]*)")?/.exec(t.text);
  return m ? (m[2] ? `${m[1]}=${star(m[2])}` : m[1]) : undefined;
}

const buttons = new Set<string>(), fields = new Set<string>(), forms = new Map<string, Set<string>>();
const addField = (form: string, name: string) => { fields.add(name); forms.get(form)?.add(name); };
for (const file of ["index.html", ...readdirSync(join(ROOT, "web")).filter((f) => f.endsWith(".js") && f !== "sw.js")]) {
  const source = read(`web/${file}`), own = `#${file.replace(/\..*/, "")}`;
  // a form the script makes with createElement, its fields written in it
  let form = /createElement\('form'\)/.test(source) ? own : "";
  if (form) { buttons.add(form); forms.set(form, new Set()); }
  for (const t of tags(source)) {
    if (t.end) { if (t.name === "form") form = ""; continue; }
    if (t.name === "form") {
      form = attribute(t, "id") ? `#${attribute(t, "id")}` : mark(t) ? `#${mark(t)}` : own;
      buttons.add(form);
      forms.set(form, new Set());
    } else if (t.name === "button") {
      const said = attribute(t, "id") ?? mark(t) ?? (form ? undefined : `=${star(t.after)}`);
      if (said) buttons.add(said);
    } else if (!(/\sreadonly\b/.test(t.text))) addField(form, mark(t) ?? attribute(t, "id") ?? (attribute(t, "name") ? `name=${attribute(t, "name")}` : "value=*"));
  }
}
// door.js and services.js make their buttons and fields element by element
const door = read("web/door.js"), services = read("web/services.js");
for (const [, words] of door.matchAll(/element\('button', \{[^}]*type: 'button' \}, '([^']+)'\)/g)) buttons.add(`=${words}`);
for (const [, words] of services.matchAll(/createElement\('button'\), \{[^}]*textContent: '([^']+)'/g)) buttons.add(`=${words}`);
buttons.add(`#${/element\('form', \{ id: '([^']+)'/.exec(door)?.[1]}`);
fields.add(`=${/setAttribute\('aria-label', '(L’adresse[^']+)'\)/.exec(door)?.[1]}`);
fields.add(star(/type: 'checkbox', id: `([^`]+)`/.exec(services)?.[1] ?? ""));

describe("the screens' sheets", () => {
  it("are named as their files, each with whom it is for, its question and its states", () => {
    expect(screens.length).toBeGreaterThan(0);
    for (const s of screens) {
      expect(s.v, s.file).toBe(0);
      expect(`${s.id}.screen.json`).toBe(s.file);
      expect(s.app, s.file).toBe("radar");
      expect(["ok", "redo", "written", "missing"], s.file).toContain(s.status);
      for (const list of [s.for, s.states]) expect(list.length, s.file).toBeGreaterThan(0);
      expect(s.question, s.file).toBeTruthy();
    }
  });

  it("name each piece once, and say what sets off only for a piece that is there", () => {
    for (const s of screens) {
      const names = pieces(s);
      expect(s.page.v, s.file).toBe(1);
      expect(new Set(names).size, `${s.file}: a name twice`).toBe(names.length);
      for (const n of names) expect(n, s.file).toMatch(NAME);
      for (const n of Object.keys(s.acts)) expect(names, `${s.file}: ${n}`).toContain(n);
      for (const a of s.page.actions) expect(Object.keys(s.acts), `${s.file}: ${a.id} sets off nothing`).toContain(a.id);
    }
  });

  it("lead only to screens that are described", () => {
    for (const { a, where } of acts) if (a.leads_to !== "same") expect([...byName.keys()], where).toContain(a.leads_to);
  });

  it("call only addresses the server answers", () => {
    for (const s of screens) for (const call of [...s.loads, ...Object.values(s.acts).flatMap((a) => a.calls ?? [])]) expect([...routes], `${s.file}: ${call}`).toContain(same(call));
  });

  it("hold every button and form of the page, and none it no longer has", () => {
    const itself = (b: string) => fields.has(b) && !buttons.has(b); // a field that sends itself: with the fields below
    const told = new Set(acts.flatMap(({ a }) => [...(a.buttons ?? []), ...Object.keys(a.saves ?? {}).filter((b) => !itself(b))]));
    expect([...told].sort()).toEqual([...buttons].sort());
  });
});

// `saves`: a button (or a field that sends itself) and the page's fields it sends, each with its place on the sheet;
// `unsaved`: what is filled in and never kept; `kit`: the hub kit's panel, which draws and saves its own.
describe("what each button saves", () => {
  it("covers every field of the page, and names none it no longer has", () => {
    const told = new Set(acts.flatMap(({ a }) => [...Object.values(a.saves ?? {}).flatMap((f) => Object.keys(f)), ...Object.keys(a.unsaved ?? {})]));
    expect([...told].sort()).toEqual([...fields].sort());
  });

  it("is, for a form, every field it shows", () => {
    // the sources' dialog is one form whose parts save apart; the question is asked, not kept
    // and boxes that a script draws into a form that is there already
    forms.get("#prj-form")!.add("name=follows");
    for (const [form, names] of forms) if (!["#src-form", "#recall", "#door-form"].includes(form)) {
      expect(acts.map(({ a }) => Object.keys(a.saves?.[form] ?? {}).sort()).filter((f) => f.length), form).toEqual([[...names].sort()]);
    }
  });

  it("goes through a call that writes, or says what it keeps on the device", () => {
    for (const { a, where } of acts) {
      if (a.kit) expect(read("web/app.js"), where).toContain(`'${a.kit}'`);
      if (a.saves) expect(Boolean(a.on_device) || (a.calls ?? []).some((c) => !c.startsWith("GET ")), where).toBe(true);
    }
  });

  it("says what becomes of every field a form shows", () => {
    for (const s of screens) {
      const places = Object.entries(s.page.panels).flatMap(([n, p]) => Object.keys(p.schema?.properties ?? {}).map((f) => `${n}.${f}`));
      const told = new Set(Object.values(s.acts).flatMap((a) => [...Object.values(a.saves ?? {}).flatMap((f) => Object.values(f)), ...Object.values(a.unsaved ?? {})]));
      for (const place of told) expect([...places, ...Object.keys(s.page.panels)], `${s.file}: ${place}`).toContain(place);
      expect(places.filter((x) => !told.has(x)), s.file).toEqual([]);
    }
  });
});

describe("the journeys", () => {
  it("go from piece to piece: each one touched is on its screen and leads to the next", () => {
    expect(new Set(journeys.map((j) => j.id)).size).toBe(journeys.length);
    for (const j of journeys) {
      expect(j.id).toMatch(NAME);
      j.steps.forEach((step, i) => {
        const where = `${j.id}, step ${i + 1}`;
        const screen = byName.get(step.screen);
        expect(screen, where).toBeDefined();
        const next = j.steps[i + 1];
        if (!step.by) return expect(next, `${where}: nothing touched, and not the end`).toBeUndefined();
        const act = screen?.acts[step.by];
        expect(act, `${where}: ${step.by}`).toBeDefined();
        if (next) expect(act?.leads_to === "same" ? step.screen : act?.leads_to, where).toBe(next.screen);
      });
    }
  });

  it("pass through every screen", () => {
    const seen = new Set(journeys.flatMap((j) => j.steps.map((s) => s.screen)));
    expect([...byName.keys()].filter((n) => !seen.has(n))).toEqual([]);
  });
});
