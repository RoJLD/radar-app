// An item's priority, by the simple rule (SPEC §7) recommended in ddr-2026-12-07-radar-priority-method and applied
// provisionally until the owner answers it: a flaw in a tool one uses and the next part of a work you follow are « now », an announcement, a
// programme, a new video or podcast « this week », an article « later ».
import type { Priority } from "./model.ts";
import type { EntryKind } from "./sources.ts";

const RULE: Record<EntryKind, Priority> = {
  episode: "now",
  chapter: "now",
  release: "now",
  video: "week",
  podcast: "week",
  programme: "week",
  announcement: "week",
  article: "later",
  alert: "now",
};

export function priorityOf(kind: EntryKind): Priority {
  return RULE[kind];
}
