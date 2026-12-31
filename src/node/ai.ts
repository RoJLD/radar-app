// The AI of the reports' summaries, of the questions and of the ideas. The owner chooses it in the page (the hub kit's
// choice: a model on this computer, or a provider with a key); until then RADAR_AI may name one: `api`, the Claude API
// with the host's key (ANTHROPIC_API_KEY), or `claude`, the Claude CLI of this PC. None: no AI.
import { apiRunner, createAi, createAiChoice, storeCap, type AiChoice, type AiRunner, type AiVault, type DailyCap } from "@hub/web-kit/ai";
import { aiVault, cliRunner } from "@hub/web-kit/ai/node";
import { hubRequestAllowed } from "@hub/web-kit/hub/node";
import type { SqlDb } from "@hub/web-kit/store";
import type { Answer } from "../core/recall.ts";
import type { ReportContent } from "../core/report.ts";
import { cleanIdea, trialAsk, type TrialIdea } from "../core/trials.ts";
import type { AskIdeas } from "./ideas.ts";
import { cleanSummary, summaryPrompt, type Summarise } from "../core/report-summary.ts";

/** For the host's own runners; the chosen ones have the kit's patience, longer for a model on this computer. */
const TIMEOUT_MS = 90_000;

/** Who answers: fixed, or read at each call so that a choice made in the page holds at once. */
export type Runner = AiRunner | (() => AiRunner | null);
/** The calls a day, by use: each its own count, or the owner's one limit for all once they chose an AI. */
export type Caps = (usual: number, table?: string) => DailyCap;

const timed = (r: AiRunner): AiRunner => ({ ...r, run: (req, signal) => r.run(req, signal ? AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]) : AbortSignal.timeout(TIMEOUT_MS)) });

export function aiRunnerFrom(env: Record<string, string | undefined>): { runner: AiRunner | null; why: string } {
  const which = env.RADAR_AI?.trim() || "off";
  if (which === "claude") return { runner: timed(cliRunner({ timeoutMs: TIMEOUT_MS })), why: "" };
  if (which === "api") {
    const apiKey = env.ANTHROPIC_API_KEY?.trim();
    return apiKey ? { runner: timed(apiRunner({ apiKey })), why: "" } : { runner: null, why: "missing ANTHROPIC_API_KEY" };
  }
  return { runner: null, why: which === "off" ? "no AI is chosen, and RADAR_AI is not set" : "RADAR_AI must be api or claude" };
}

/** The owner's choice, made from this computer's own page and kept among the app's secrets. */
export function aiChoiceFor(db: SqlDb, otherwise: AiRunner | null, vault: AiVault = aiVault("radar")): AiChoice & { caps: Caps } {
  const choice = createAiChoice({ vault, otherwise, mayChange: hubRequestAllowed });
  const shared = choice.cap(db);
  const caps: Caps = (usual, table) => {
    const own = storeCap(db, usual, table);
    const cap = () => (choice.chosen() ? shared : own);
    return {
      get limit() {
        return cap().limit;
      },
      take: (user, day) => cap().take(user, day),
    };
  };
  return { ...choice, caps };
}

const usualCaps = (db: SqlDb): Caps => (usual, table) => storeCap(db, usual, table);

export function summariser(db: SqlDb, runner: Runner, caps: Caps = usualCaps(db)): Summarise {
  const ai = createAi({ runner, cap: caps(20) });
  return async (userId, content) => (content.favourite ? cleanSummary((await ai.sample(summaryPrompt(content), {}, userId)).text) : null);
}

/** The answers to the user's questions (core/recall.ts), counted apart: asking never takes a report's summary. */
export function answerer(db: SqlDb, runner: Runner, caps: Caps = usualCaps(db)): Answer {
  const ai = createAi({ runner, cap: caps(20, "_ai_questions") });
  return async (userId, prompt) => (await ai.sample(prompt, {}, userId)).text;
}

/** The weekly ideas for the projects (src/node/ideas.ts), counted apart from the reports' summaries. */
export function ideaAsker(db: SqlDb, runner: Runner, caps: Caps = usualCaps(db)): AskIdeas {
  const ai = createAi({ runner, cap: caps(10, "_ai_ideas") });
  return async (userId, prompt) => (await ai.sample(prompt, {}, userId)).text;
}

/** Words the thing to try that a report proposes. */
export function trialWriter(db: SqlDb, runner: Runner, caps: Caps = usualCaps(db)): (userId: string, content: ReportContent) => Promise<TrialIdea | null> {
  const ai = createAi({ runner, cap: caps(20) });
  return async (userId, content) => {
    const ask = trialAsk(content);
    const idea = ask && cleanIdea((await ai.sample(ask.prompt, {}, userId)).text);
    return idea ? { ...ask.from, idea } : null;
  };
}
