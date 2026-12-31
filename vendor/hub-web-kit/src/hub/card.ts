// @hub/web-kit/hub/card: a hub's card, hub-card-1 (ADR-2026-12-26-hub-card, contracts/schemas/hub-card-1).
// One small document at a fixed route, GET /api/hub/card: who the hub is, how it is in words, and how many entries of
// the owner's wait in it. The menu of hubs reads it, through the server of the page that shows the menu (hub/switch), and
// says « À jour » or « Lecture en retard » where it could only say « en ligne ». A tool without a card
// keeps its up or down.
//
// It answers this PC only, as the switch does. It holds words and counts, never a title or a name of what waits. A reader
// ignores a key it does not know. `places` is a name kept for later: no hub writes it yet.
import { Hono } from "hono";
import { hubRequestAllowed, record } from "./node.ts";

export const CARD_PATH = "/api/hub/card";
export const CARD_V = "hub-card-1";
/** The longest state, in characters: it stands on one line of a menu. */
export const STATE_MAX = 60;
/** The largest card a reader takes, in characters. */
export const CARD_MAX = 4096;

const TONES = ["ok", "busy", "bad"] as const;
export type Tone = (typeof TONES)[number];

export interface HubState {
  /** ok: what it shows is current; busy: it is reading; bad: old data, or none. */
  tone: Tone;
  /** In words, on one line: « À jour », « Lecture en retard ». */
  text: string;
}

export interface HubCard {
  v: typeof CARD_V;
  /** The app's id in Hub d'apps. */
  id: string;
  label: string;
  /** Its line in its owner's own list of modules; null while it has none. */
  module: string | null;
  version: string;
  kit_version: string;
  state: HubState;
  /** How many entries wait for the owner in this hub; null when it does not know, never 0. */
  waiting: number | null;
  /** Whether the hub has a search. */
  search: boolean;
}

export interface CardOptions {
  id: string;
  label: string;
  module?: string | null;
  version: string;
  kitVersion: string;
  search?: boolean;
  /** Asked at each read, from what the hub keeps already: a card never starts a read nor waits for one. */
  now: () => { state: HubState; waiting?: number | null } | Promise<{ state: HubState; waiting?: number | null }>;
}

const line = (v: unknown): string => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "");
const short = (text: string): string => ([...text].length > STATE_MAX ? `${[...text].slice(0, STATE_MAX - 1).join("")}…` : text);
const countOf = (v: unknown): number | null => (Number.isSafeInteger(v) && Number(v) >= 0 ? Number(v) : null);

/** The route: a Hono app to mount beside the hub's own routes. */
export function cardRoutes(options: CardOptions): Hono {
  const { id, label, module = null, version, kitVersion, search = false, now } = options;
  const routes = new Hono();
  routes.get(CARD_PATH, async (c) => {
    c.header("Cache-Control", "no-store");
    if (!hubRequestAllowed(c.req.raw)) return c.json({ ok: false, why: "this PC only (127.0.0.1)" }, 403);
    let state: HubState = { tone: "bad", text: "État inconnu" };
    let waiting: number | null = null;
    try {
      const said = await now();
      state = { tone: said.state.tone, text: short(line(said.state.text)) || state.text };
      waiting = countOf(said.waiting);
    } catch {
      // the hub runs and cannot say how it is: that is its state
    }
    const card: HubCard = { v: CARD_V, id, label, module, version, kit_version: kitVersion, state, waiting, search };
    return c.json(card);
  });
  return routes;
}

/** What a menu says of a hub from its card: « À jour · 3 en attente »; "" when the document is not a card it reads. */
export function cardWords(doc: unknown): string {
  const card = record(doc);
  const state = record(card.state);
  const text = short(line(state.text));
  if (card.v !== CARD_V || !text || !TONES.includes(state.tone as Tone)) return "";
  const waiting = countOf(card.waiting);
  return waiting ? `${text} · ${waiting} en attente` : text;
}
