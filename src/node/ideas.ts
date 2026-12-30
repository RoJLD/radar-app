// The weekly ideas for the projects that want some (core/ideas.ts), asked of the host's AI. An answer that fails is
// asked again the next day, not at the next turn.
import { ideasIn, ideasPrompt } from "../core/ideas.ts";
import type { IdeaStore } from "../store/ideas.ts";

export type AskIdeas = (userId: string, prompt: string) => Promise<string>;

/** How many ideas were proposed. */
export async function proposeIdeas({ ideas, ask, log }: { ideas: IdeaStore; ask: AskIdeas; log: (line: string) => void }): Promise<number> {
  let proposed = 0;
  for (const { userId, project, items } of await ideas.due()) {
    let found = null;
    try {
      found = ideasIn(await ask(userId, ideasPrompt(project, items)), items);
      if (!found) log("radar: a project's ideas were not understood; asked again tomorrow");
    } catch (e) {
      log(`radar: a project's ideas failed, asked again tomorrow: ${(e as Error).message}`);
    }
    await ideas.keep(userId, project.id, found ?? [], found ? undefined : 1);
    proposed += found?.length ?? 0;
  }
  return proposed;
}
