// The choice of an AI provider as it is kept (hub-apps ADR-2026-12-25-kit-alerts-and-ai-choice): its form and its place.
// No import outside this folder: ./node.ts reads it, and an app without its dependencies installed loads that file.
import { providerOf, type AiSetting } from "./providers.ts";

/** The requests one person may make in a day, until the owner says otherwise; and the most that can be said. */
export const USUAL_LIMIT = 50, MOST_LIMIT = 500;

/** Where the setting is kept, its key with it: read at each call, so it answers from memory. */
export interface AiVault {
  read(): AiSetting | null;
  write(setting: AiSetting | null): void;
}
export const memoryVault = (setting: AiSetting | null = null): AiVault => ({
  read: () => setting,
  write: (next) => {
    setting = next;
  },
});

export const MODEL = /^[\w.:/@+-]{1,120}$/;
export const goodLimit = (n: number) => Number.isInteger(n) && n >= 1 && n <= MOST_LIMIT;

/** A kept setting, or null for anything else (another version's, a file someone wrote). */
export function settingIn(v: unknown): AiSetting | null {
  if (!v || typeof v !== "object") return null;
  const { provider, base, model, key, limit } = v as Record<string, unknown>;
  if (!providerOf(provider) || typeof base !== "string" || typeof model !== "string" || !MODEL.test(model) || typeof key !== "string" || typeof limit !== "number" || !goodLimit(limit)) return null;
  return { provider: provider as string, base, model, key, limit };
}
