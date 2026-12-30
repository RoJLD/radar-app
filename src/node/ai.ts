// The AI of the reports' summaries, off unless RADAR_AI names one: `api`, the Claude API with the host's key
// (ANTHROPIC_API_KEY), or `claude`, the Claude CLI of this PC. The hub kit's entry, at most 20 calls a day and a user.
import { apiRunner, createAi, storeCap, type AiRunner } from "@hub/web-kit/ai";
import { cliRunner } from "@hub/web-kit/ai/node";
import type { SqlDb } from "@hub/web-kit/store";
import type { Answer } from "../core/recall.ts";
import type { ReportContent } from "../core/report.ts";
import { cleanIdea, trialAsk, type TrialIdea } from "../core/trials.ts";
import type { AskIdeas } from "./ideas.ts";
import { cleanSummary, summaryPrompt, type Summarise } from "../core/report-summary.ts";

const TIMEOUT_MS = 90_000;

export function aiRunnerFrom(env: Record<string, string | undefined>): { runner: AiRunner | null; why: string } {
  const which = env.RADAR_AI?.trim() || "off";
  if (which === "claude") return { runner: cliRunner({ timeoutMs: TIMEOUT_MS }), why: "" };
  if (which === "api") {
    const apiKey = env.ANTHROPIC_API_KEY?.trim();
    return apiKey ? { runner: apiRunner({ apiKey }), why: "" } : { runner: null, why: "missing ANTHROPIC_API_KEY" };
  }
  return { runner: null, why: which === "off" ? "RADAR_AI is not set" : "RADAR_AI must be api or claude" };
}

export function summariser(db: SqlDb, runner: AiRunner): Summarise {
  const ai = createAi({ runner, cap: storeCap(db, 20) });
  return async (userId, content) => (content.favourite ? cleanSummary((await ai.sample(summaryPrompt(content), { signal: AbortSignal.timeout(TIMEOUT_MS) }, userId)).text) : null);
}

/** The answers to the user's questions (core/recall.ts), counted apart: asking never takes a report's summary. */
export function answerer(db: SqlDb, runner: AiRunner): Answer {
  const ai = createAi({ runner, cap: storeCap(db, 20, "_ai_questions") });
  return async (userId, prompt) => (await ai.sample(prompt, { signal: AbortSignal.timeout(TIMEOUT_MS) }, userId)).text;
}

/** The weekly ideas for the projects (src/node/ideas.ts), counted apart from the reports' summaries. */
export function ideaAsker(db: SqlDb, runner: AiRunner): AskIdeas {
  const ai = createAi({ runner, cap: storeCap(db, 10, "_ai_ideas") });
  return async (userId, prompt) => (await ai.sample(prompt, { signal: AbortSignal.timeout(TIMEOUT_MS) }, userId)).text;
}

/** Words the thing to try that a report proposes. */
export function trialWriter(db: SqlDb, runner: AiRunner): (userId: string, content: ReportContent) => Promise<TrialIdea | null> {
  const ai = createAi({ runner, cap: storeCap(db, 20) });
  return async (userId, content) => {
    const ask = trialAsk(content);
    const idea = ask && cleanIdea((await ai.sample(ask.prompt, { signal: AbortSignal.timeout(TIMEOUT_MS) }, userId)).text);
    return idea ? { ...ask.from, idea } : null;
  };
}
