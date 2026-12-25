// @hub/web-kit/secrets/node: an app's own secrets on its machine (hub-apps ADR-2026-12-25-kit-alerts-and-ai-choice): a
// robot's token, a mailbox, an AI provider's key, typed by their owner in the app's settings. One file each where the
// push keys already are (secretPath: `BRAIN_SECRET_<NAME>`, else `<BRAIN_HOME>/secrets/<name>`, `~/.brain` by
// default). It is a plain folder: an app that lives without the hub or the brain has it too. Beside the store and never in
// it, so a copy of the app's data carries no secret. Readable by this user alone (`0600`), not encrypted. Node only.
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

/** A secret's name: lower-case letters, digits and dashes (it names a file and an environment variable). */
const SECRET_NAME = /^[a-z0-9][a-z0-9-]{0,62}$/;
/** The secret's environment variable, the path that overrides the store's: `BRAIN_SECRET_HUB_GARDEN_VAPID`. */
export const secretEnvVar = (name: string) => `BRAIN_SECRET_${name.toUpperCase().replace(/-/g, "_")}`;

/**
 * Where a secret lives (the brain's secrets store, as its Grafana password, brain's sovereign-stack runbook):
 * the path in `BRAIN_SECRET_<NAME>` when set, else `<BRAIN_HOME>/secrets/<name>`, BRAIN_HOME defaulting to `~/.brain`.
 */
export function secretPath(name: string, env: Record<string, string | undefined> = process.env, home: string = homedir()): string {
  if (!SECRET_NAME.test(name)) throw new Error(`not a secret's name: ${name}`);
  return env[secretEnvVar(name)] || join(env.BRAIN_HOME || join(home, ".brain"), "secrets", name);
}

export type Env = Record<string, string | undefined>;
export interface SecretsOptions {
  env?: Env;
  home?: string;
}

/** An app's secrets, by name (`hub-garden-telegram`). */
export interface Secrets {
  /** The secret, without the blanks around it; "" when there is none. */
  read(name: string): string;
  /** Keeps it: written beside, then put in place, so a cut in the middle leaves the one before. */
  keep(name: string, text: string): void;
  forget(name: string): void;
  /** Where it is, for a message: never its content. */
  file(name: string): string;
}

export function fileSecrets({ env = process.env, home }: SecretsOptions = {}): Secrets {
  const file = (name: string) => secretPath(name, env, home);
  return {
    file,
    read: (name) => (existsSync(file(name)) ? readFileSync(file(name), "utf8").trim() : ""),
    keep(name, text) {
      const f = file(name), fresh = `${f}.new`;
      mkdirSync(dirname(f), { recursive: true });
      writeFileSync(fresh, text, { encoding: "utf8", mode: 0o600 });
      // (a file left by a cut keeps the mode it had)
      chmodSync(fresh, 0o600);
      renameSync(fresh, f);
    },
    forget: (name) => rmSync(file(name), { force: true }),
  };
}
