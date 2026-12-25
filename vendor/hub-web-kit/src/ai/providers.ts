// The AI providers an app may offer, and how each is spoken to (hub-apps ADR-2026-12-25-kit-alerts-and-ai-choice), from
// Coulisses' web/ia-core.js and src/ia-fournisseurs.ts: Ollama's own way, the one OpenAI made common, and Claude's, which
// stays apiRunner (runner.ts). `settingRunner` makes a setting into a runner, so createAi keeps its checks, its cap and
// its JSON reading whoever answers. By hand with fetch: a library per provider would tie the app to each. No key and no
// text is put in an error or a log made here. No Node import here.
import { AiError, mergeTurns, type Shape } from "./contract.ts";
import { API_IMAGES, apiRunner, type AiRunner, type ImageLimits, type RunnerAnswer, type RunnerRequest } from "./runner.ts";

/**
 * `how`: the way it is spoken to. `here`: the model may run on this very computer. `free`: its address is the person's to
 * write. `key`: it asks for one. `images`: its usual models look at pictures. `first`: the models shown first, when it
 * has them (it is asked for its list: a name that is gone is simply not shown). `site`: where to get it, or a key.
 */
export interface Provider {
  id: string;
  name: string;
  how: "ollama" | "claude" | "openai";
  base: string;
  here?: true;
  free?: true;
  key?: true;
  images?: true;
  first?: string[];
  site?: string;
}

export const PROVIDERS: readonly Provider[] = [
  { id: "ollama", name: "Ollama", how: "ollama", base: "http://127.0.0.1:11434", here: true, first: ["ministral-3:8b", "qwen3.5:9b", "qwen3.5:4b", "ministral-3:3b"], site: "https://ollama.com/download" },
  { id: "lmstudio", name: "LM Studio", how: "openai", base: "http://127.0.0.1:1234/v1", here: true, site: "https://lmstudio.ai" },
  { id: "claude", name: "Claude (Anthropic)", how: "claude", base: "https://api.anthropic.com", key: true, images: true, first: ["claude-opus-5-6", "claude-sonnet-5-6", "claude-haiku-5-5"], site: "https://platform.claude.com" },
  { id: "openai", name: "OpenAI", how: "openai", base: "https://api.openai.com/v1", key: true, images: true, first: ["gpt-6.2-sol", "gpt-6.1-terra", "gpt-6-luna"], site: "https://platform.openai.com" },
  { id: "mistral", name: "Mistral", how: "openai", base: "https://api.mistral.ai/v1", key: true, images: true, first: ["mistral-large-latest", "mistral-small-latest"], site: "https://console.mistral.ai" },
  { id: "gemini", name: "Gemini (Google)", how: "openai", base: "https://generativelanguage.googleapis.com/v1beta/openai", key: true, images: true, first: ["gemini-3.8-flash"], site: "https://aistudio.google.com" },
  { id: "other", name: "", how: "openai", base: "", free: true },
];
export const providerOf = (id: unknown): Provider | undefined => PROVIDERS.find((p) => p.id === id);

/** What was chosen. `limit`: the requests one person may make in a day. */
export interface AiSetting {
  provider: string;
  base: string;
  model: string;
  key: string;
  limit: number;
}

const LOOP = /^(localhost|127(\.\d{1,3}){3}|\[::1\])$/;
/** A model named so by Ollama runs at Ollama's, not on this computer. */
const AWAY = /[:-]cloud$/i;
/**
 * Whether what is asked stays on this computer: Ollama or LM Studio, at this computer's own address, with a model that is
 * there. Another program at the same address may pass it on: it is not taken for granted.
 */
export function staysHere(s: Pick<AiSetting, "provider" | "base" | "model">): boolean {
  let host: string;
  try {
    host = new URL(s.base).hostname;
  } catch {
    return false;
  }
  return !!providerOf(s.provider)?.here && LOOP.test(host) && !AWAY.test(s.model);
}

/** Who receives what is asked, in one stable text: an app that asks its people to agree asks again when it changes. */
export function receiver(s: Pick<AiSetting, "provider" | "base" | "model">): string {
  let host = s.base;
  try {
    host = new URL(s.base).host;
  } catch {
    // as it was written
  }
  return `${s.provider} ${host}${providerOf(s.provider)?.here && AWAY.test(s.model) ? " cloud" : ""}`;
}

export type AiFetch = (url: string, init: RequestInit) => Promise<Response>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

/** An answer longer than this is not one an app asked for. */
const MOST = 200_000;
/** How long a request may take: a model on a computer without a graphics card is slow. */
export const PATIENCE = { here: 15 * 60_000, away: 4 * 60_000 };
/** The most a model on this computer is given to read and write, in tokens: more would not fit in most memories. */
const ROOM = 32_768;
const LOCAL_ANSWER = 3000;

const nameOf = (s: AiSetting) => providerOf(s.provider)?.name || "the provider";
const headersOf = (s: AiSetting): Record<string, string> => ({
  "content-type": "application/json",
  ...(providerOf(s.provider)?.how === "claude" ? { "x-api-key": s.key, "anthropic-version": "2023-06-01" } : s.key ? { authorization: `Bearer ${s.key}` } : {}),
});

/** The provider's « no ». Its own message may quote the key or the text: only its short code is told. */
async function refusal(s: AiSetting, res: Response): Promise<AiError> {
  const body: Json = await res.json().catch(() => null);
  const said = [body?.error?.code, body?.error?.type, body?.code].find((x) => typeof x === "string" && /^[a-z_]{3,40}$/.test(x)) as string | undefined;
  const why = `${nameOf(s)} answered ${res.status}${said ? ` (${said})` : ""}`;
  const no = (reason: string, code: "upstream_error" | "rate_limited" | "prompt_too_large" = "upstream_error") => new AiError(code, why, { reason });
  if (res.status === 401 || res.status === 403) return no("key");
  if (res.status === 402 || said === "insufficient_quota") return no("credit");
  if (res.status === 404) return no("model");
  if (res.status === 413) return no("too_long", "prompt_too_large");
  if (res.status === 429) return no("busy", "rate_limited");
  return no(res.status >= 500 ? "down" : "refused");
}

async function call(ask: AiFetch, s: AiSetting, path: string, init: RequestInit): Promise<Response> {
  try {
    // A redirection would carry the key and the text elsewhere.
    return await ask(`${s.base}${path}`, { ...init, headers: headersOf(s), redirect: "error" });
  } catch {
    if (init.signal?.aborted) throw stopped(init.signal);
    throw new AiError("upstream_error", `${nameOf(s)} does not answer`, { reason: "unreachable" });
  }
}
const stopped = (signal: AbortSignal) =>
  (signal.reason as Error | undefined)?.name === "TimeoutError" ? new AiError("upstream_error", "no answer in time", { reason: "slow" }) : new AiError("cancelled", "the call was cancelled");

/** Sends `body` with `extras`, then once more without them when the model does not know them. */
async function post(ask: AiFetch, s: AiSetting, path: string, body: Json, extras: Json, signal: AbortSignal): Promise<Response> {
  const send = (b: Json) => call(ask, s, path, { method: "POST", body: JSON.stringify(b), signal });
  let res = await send({ ...body, ...extras });
  if ((res.status === 400 || res.status === 422) && Object.keys(extras).length) {
    await res.body?.cancel();
    res = await send(body);
  }
  if (!res.ok) throw await refusal(s, res);
  return res;
}

/** The answer's lines, as they come: a slow model is never taken for a silent one. */
async function* rows(res: Response): AsyncGenerator<string> {
  if (!res.body) return;
  const words = new TextDecoder();
  let rest = "";
  for await (const bytes of res.body as unknown as AsyncIterable<Uint8Array>) {
    rest += words.decode(bytes, { stream: true });
    const all = rest.split("\n");
    rest = all.pop() ?? "";
    yield* all;
    if (rest.length > MOST) throw new AiError("upstream_error", "the answer is too long", { reason: "too_long" });
  }
  if (rest.trim()) yield rest;
}

/** One answer being read: its text, and why it ended ("" when the line was cut). */
class Told {
  text = "";
  ended = "";
  add(more: unknown) {
    if (typeof more !== "string") return;
    this.text += more;
    if (this.text.length > MOST) throw new AiError("upstream_error", "the answer is too long", { reason: "too_long" });
  }
}

const parse = (s: AiSetting, row: string): Json => {
  try {
    return JSON.parse(row);
  } catch {
    throw new AiError("upstream_error", `${nameOf(s)}: an answer that cannot be read`);
  }
};

async function askOllama(ask: AiFetch, s: AiSetting, req: RunnerRequest, signal: AbortSignal): Promise<Told> {
  const turns = mergeTurns(req.messages);
  const need = Math.ceil(turns.reduce((n, t) => n + t.content.length, 0) / 3) + LOCAL_ANSWER;
  if (need > ROOM) throw new AiError("prompt_too_large", "too long for a model on this computer", { reason: "too_long" });
  const told = new Told();
  // Without num_ctx, Ollama reads the first tokens and silently forgets the rest.
  const body = { model: s.model, stream: true, options: { num_ctx: Math.max(8192, Math.ceil(need / 4096) * 4096), num_predict: LOCAL_ANSWER }, messages: turns };
  const extras = { think: false, ...(req.shape ? { format: req.shape } : {}) };
  for await (const row of rows(await post(ask, s, "/api/chat", body, extras, signal))) {
    if (!row.trim()) continue;
    const e = parse(s, row);
    if (e.error) throw new AiError("upstream_error", "Ollama stopped: the model may need more memory than this computer has", { reason: "memory" });
    told.add(e.message?.content);
    if (e.done) told.ended = e.done_reason ?? "stop";
  }
  return told;
}

/** The JSON mode of a provider, for an object only: a list or a word is asked by the prompt alone. */
function jsonMode(s: AiSetting, shape: Shape | undefined): Json {
  if (shape?.type !== "object") return {};
  if (s.provider === "lmstudio") return { response_format: { type: "json_schema", json_schema: { name: "answer", schema: shape } } };
  return { response_format: { type: "json_object" } };
}

async function askOpenAi(ask: AiFetch, s: AiSetting, req: RunnerRequest, signal: AbortSignal): Promise<Told> {
  const turns = mergeTurns(req.messages);
  const messages = turns.map((t, i) => ({
    role: t.role,
    content: i === turns.length - 1 && req.images.length ? [{ type: "text", text: t.content }, ...req.images.map((im) => ({ type: "image_url", image_url: { url: `data:${im.mediaType};base64,${im.data}` } }))] : t.content,
  }));
  const most = s.provider === "openai" ? { max_completion_tokens: 16_000 } : { max_tokens: s.provider === "lmstudio" ? LOCAL_ANSWER : 16_000 };
  const told = new Told();
  for await (const row of rows(await post(ask, s, "/chat/completions", { model: s.model, stream: true, ...most, messages }, jsonMode(s, req.shape), signal))) {
    const data = row.startsWith("data:") ? row.slice(5).trim() : "";
    if (!data || data === "[DONE]") continue;
    const e = parse(s, data);
    if (e.error) throw new AiError("upstream_error", `${nameOf(s)} stopped before the end`, { reason: "down" });
    const one = e.choices?.[0];
    told.add(one?.delta?.content);
    if (one?.finish_reason) told.ended = one.finish_reason;
  }
  return told;
}

/** A setting as a runner: whoever answers, createAi sees the same thing. */
export function settingRunner(s: AiSetting, options: { fetch?: AiFetch } = {}): AiRunner {
  const p = providerOf(s.provider);
  if (!p) throw new Error(`settingRunner: not a provider: ${s.provider}`);
  const ask: AiFetch = options.fetch ?? ((url, init) => fetch(url, init));
  const images: { images?: ImageLimits } = p.images ? { images: API_IMAGES } : {};
  const patience = staysHere(s) ? PATIENCE.here : PATIENCE.away;
  const timed = (signal?: AbortSignal) => (signal ? AbortSignal.any([signal, AbortSignal.timeout(patience)]) : AbortSignal.timeout(patience));
  if (p.how === "claude") {
    // One model for the three tiers: the person chose it.
    const claude = apiRunner({ apiKey: s.key, baseUrl: s.base, models: { quick: s.model, default: s.model, complex: s.model }, maxTokens: 16_000, fetch: ((url: string, init: RequestInit) => ask(url, { ...init, redirect: "error" })) as typeof fetch });
    return { ...claude, name: p.id, run: (req, signal) => claude.run(req, timed(signal)) };
  }
  return {
    name: p.id,
    ...images,
    async run(req, signal): Promise<RunnerAnswer> {
      const all = timed(signal);
      let told: Told;
      try {
        told = await (p.how === "ollama" ? askOllama : askOpenAi)(ask, s, req, all);
      } catch (e) {
        if (e instanceof AiError) throw e;
        throw all.aborted ? stopped(all) : new AiError("upstream_error", `${nameOf(s)}: the line was cut`, { reason: "cut" });
      }
      if (told.ended === "content_filter") throw new AiError("refused", "the model declined to answer");
      // What some models think aloud is not their answer.
      const text = told.text.replace(/<think>[\s\S]*?<\/think>/g, "").trim();
      if (!text) throw new AiError("empty_completion", "the model produced no text");
      return { text, truncated: !told.ended || told.ended === "length", modelTierApplied: req.modelTier, modelApplied: s.model };
    },
  };
}

export interface AiModel {
  id: string;
  name?: string;
}
/** The models one may choose. Asking costs nothing, and shows that the address and the key are right. */
export async function listModels(s: AiSetting, options: { fetch?: AiFetch; signal?: AbortSignal } = {}): Promise<AiModel[]> {
  const p = providerOf(s.provider);
  if (!p) throw new Error(`listModels: not a provider: ${s.provider}`);
  const ask: AiFetch = options.fetch ?? ((url, init) => fetch(url, init));
  const path = p.how === "ollama" ? "/api/tags" : p.how === "claude" ? "/v1/models?limit=100" : "/models";
  const res = await call(ask, s, path, { method: "GET", signal: options.signal ?? AbortSignal.timeout(20_000) });
  if (!res.ok) throw await refusal(s, res);
  const body: Json = await res.json().catch(() => null);
  const found: Json[] = Array.isArray(body?.models) ? body.models : Array.isArray(body?.data) ? body.data : [];
  const all = found
    .slice(0, 500)
    .map((m): AiModel => ({ id: String(m?.model ?? m?.id ?? m?.name ?? "").replace(/^models\//, ""), ...(typeof m?.display_name === "string" ? { name: m.display_name.slice(0, 80) } : {}) }))
    // What draws, listens or measures does not write.
    .filter((m) => /^[\w.:/@+-]{1,120}$/.test(m.id) && !/embed|whisper|tts|image|audio|realtime|moderation|transcri|dall-e|sora|ocr|veo|live/i.test(m.id));
  const first = p.first ?? [];
  const rank = (id: string) => (first.includes(id) ? first.indexOf(id) : first.length);
  return all.sort((a, b) => rank(a.id) - rank(b.id) || a.id.localeCompare(b.id));
}
