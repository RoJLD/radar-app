// Where the hub keeps its own files on this PC. Only the hub's own launch says it (HUB_CACHE): an app started with Windows, by
// its icon or by its own update has the usual folder alone, and must find the same files there. Node only.
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { HUB_FOLDER } from "./folder.ts";

type Env = Record<string, string | undefined>;

/** The usual folder, the same however the app was started. */
export const usualHubFolder = (env: Env = process.env, home: string = homedir()) => join(env.LOCALAPPDATA || join(home, ".local", "share"), HUB_FOLDER);

/** The hub's folder: the one it says, else the usual one. */
export const hubFolder = (env: Env = process.env, home?: string) => (env.HUB_CACHE && isAbsolute(env.HUB_CACHE) ? env.HUB_CACHE : usualHubFolder(env, home));
