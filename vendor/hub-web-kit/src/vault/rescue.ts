// The way back into a vault from its file alone, the app gone or the phrase forgotten (ADR-2026-12-25-kit-vault).
// Run by the person, in their own terminal, from the app's folder (it takes the app's age-encryption):
//   node vendor/hub-web-kit/src/vault/rescue.ts check  data/app.db                      does it open, and how many records
//   node vendor/hub-web-kit/src/vault/rescue.ts phrase data/app.db --recovery           a new phrase, by the recovery key
//   node vendor/hub-web-kit/src/vault/rescue.ts export data/app.db --out copy.json      everything, IN CLEAR
// The phrase is asked for, or with --recovery the recovery key's AGE-SECRET-KEY-... line; neither is shown nor kept,
// and neither is taken from the command line. --owner names another vault than "local".
// `check` and `export` only read. Stop the app before `phrase`.

import { existsSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
// @ts-ignore: an app's type check reads no .js of its packages; the kit's own (tsconfig.json) does.
import { DUMP_FORMAT } from "../client/records.js";
import { drawSecret, foldPhrase, openRecord, openText, packSecret, phraseProblem, readSecret, rekey, sealText, sweep, type SealedRow, type AgeLib, type VaultDoc, type VaultSecret } from "./index.ts";

export interface Rescued {
  secret: VaultSecret;
  lists: Record<string, VaultDoc[]>;
  /** What did not open, « list/id ». */
  unreadable: string[];
}

/** Opens a vault's file by the phrase or the recovery key's secret, and reads all of it. Writes nothing. */
export async function rescue(db: DatabaseSync, age: AgeLib, by: { phrase: string } | { identity: string }, owner = "local"): Promise<Rescued> {
  const row = db.prepare("SELECT by_phrase, by_recovery FROM vault WHERE owner = ?").get(owner) as { by_phrase: string; by_recovery: string } | undefined;
  if (!row) throw new Error(`no vault of ${JSON.stringify(owner)} in this file`);
  let text: string;
  try {
    text = await openText(age, "identity" in by ? row.by_recovery : row.by_phrase, by);
  } catch {
    throw new Error("identity" in by ? "this key does not open this vault" : "this phrase does not open this vault");
  }
  const secret = readSecret(text);
  const lists: Record<string, VaultDoc[]> = {};
  const unreadable: string[] = [];
  const known = new Set<string>();
  for (const r of db.prepare("SELECT list, id, sealed FROM vault_records WHERE owner = ? ORDER BY list, id").all(owner) as { list: string; id: string; sealed: string }[]) {
    known.add(`${r.list}/${r.id}`);
    try {
      (lists[r.list] ??= []).push(openRecord(secret.key, owner, r.list, r.id, r.sealed));
    } catch {
      unreadable.push(`${r.list}/${r.id}`);
    }
  }
  // What arrived closed and was not taken in yet is part of it.
  for (const r of db.prepare("SELECT list, id, sealed FROM vault_inbox WHERE owner = ? ORDER BY at, list, id").all(owner) as { list: string; id: string; sealed: string }[]) {
    if (known.has(`${r.list}/${r.id}`)) continue;
    try {
      const m = JSON.parse(await openText(age, r.sealed, { identity: secret.identity })) as { owner: string; list: string; id: string; doc: VaultDoc };
      if (m.owner !== owner || m.list !== r.list || m.id !== r.id) throw new Error("moved");
      (lists[r.list] ??= []).push(m.doc);
    } catch {
      unreadable.push(`${r.list}/${r.id}`);
    }
  }
  return { secret, lists, unreadable };
}

/** Seals the vault by a new phrase, everything in it to a new key: a former phrase then opens the old copies only. False when the file could not be swept (sweep). */
export async function newPhrase(db: DatabaseSync, age: AgeLib, old: VaultSecret, phrase: string, owner = "local", workFactor?: number): Promise<boolean> {
  const weak = phraseProblem(phrase);
  if (weak) throw new Error(weak);
  const next = await drawSecret(age);
  const secretText = packSecret(next);
  const sealed = await sealText(age, secretText, workFactor === undefined ? { phrase } : { phrase, workFactor });
  if ((await openText(age, sealed, { phrase })) !== secretText) throw new Error("the vault sealed by the new phrase does not open: nothing was changed");
  const { recovery } = db.prepare("SELECT recovery FROM vault WHERE owner = ?").get(owner) as { recovery: string };
  const rows = (table: string) => db.prepare(`SELECT list, id, sealed FROM ${table} WHERE owner = ?`).all(owner) as unknown as SealedRow[];
  const writes = await rekey(age, owner, old, next, rows("vault_records"), rows("vault_inbox"));
  const vault = [await age.identityToRecipient(next.identity), sealed, await sealText(age, secretText, { recipient: recovery }), new Date().toISOString(), owner];
  db.exec("BEGIN IMMEDIATE");
  try {
    db.prepare("UPDATE vault SET recipient = ?, by_phrase = ?, by_recovery = ?, changed_at = ? WHERE owner = ?").run(...vault);
    for (const w of writes) db.prepare(w.sql).run(...w.params);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  return sweep((sql) => db.prepare(sql).all());
}

export interface RescueIo {
  age: AgeLib;
  /** Asks for a secret, without showing it. */
  ask(question: string): Promise<string>;
  say(line: string): void;
  workFactor?: number;
}

/** The command. Answers its exit code. */
export async function main(argv: readonly string[], io: RescueIo): Promise<number> {
  const args = [...argv];
  const option = (name: string) => {
    const i = args.indexOf(name);
    return i < 0 ? undefined : args.splice(i, 2)[1];
  };
  const owner = option("--owner") ?? "local";
  const out = option("--out");
  const flag = args.indexOf("--recovery");
  if (flag >= 0) args.splice(flag, 1);
  const [verb, file, ...rest] = args;
  if (!verb || !["check", "phrase", "export"].includes(verb) || !file || rest.length || (verb === "export") !== !!out) {
    io.say("rescue.ts check|phrase|export <app.db> [--recovery] [--owner <id>] [--out <file>, for export]");
    return 2;
  }
  if (!existsSync(file)) {
    io.say(`no file ${file}`);
    return 2;
  }
  const db = new DatabaseSync(file, { readOnly: verb !== "phrase" });
  try {
    const by = flag >= 0 ? { identity: (await io.ask("Recovery key (AGE-SECRET-KEY-...): ")).trim() } : { phrase: await io.ask("Phrase: ") };
    const { secret, lists, unreadable } = await rescue(db, io.age, by, owner);
    const count = Object.values(lists).reduce((n, l) => n + l.length, 0);
    io.say(`The vault opens. ${count} records read${unreadable.length ? `, ${unreadable.length} NOT readable: ${unreadable.join(", ")}` : ", all of them"}.`);
    if (verb === "phrase") {
      const next = await io.ask("New phrase: ");
      if (foldPhrase(await io.ask("The same again: ")) !== foldPhrase(next)) throw new Error("the two are not the same: nothing was changed");
      const swept = await newPhrase(db, io.age, secret, next, owner, io.workFactor);
      io.say("The new phrase opens the vault. Copies made before still open with the old one.");
      if (!swept) io.say("Another program was reading the file: traces of the former key may still be in it. Stop the app and give a new phrase again.");
    }
    if (verb === "export") {
      // Never over a file that is there.
      writeFileSync(out as string, JSON.stringify({ format: DUMP_FORMAT, at: new Date().toISOString(), lists }, null, 1), { flag: "wx", mode: 0o600 });
      io.say(`${out}: everything is in it, IN CLEAR. Delete it once it has served.`);
    }
    return unreadable.length ? 1 : 0;
  } catch (error) {
    io.say(error instanceof Error ? error.message : String(error));
    return 1;
  } finally {
    db.close();
  }
}

/** Asks on the terminal, nothing shown; from a pipe, one line for each question. */
export function terminalAsk(input: NodeJS.ReadStream = process.stdin, output: NodeJS.WritableStream = process.stderr): (question: string) => Promise<string> {
  let rest = "";
  return (question) =>
    new Promise((resolve) => {
      output.write(question);
      const raw = input.isTTY === true;
      if (raw) input.setRawMode(true);
      input.setEncoding("utf8");
      const done = (line: string) => {
        input.off("data", onData);
        input.off("end", onEnd);
        if (raw) input.setRawMode(false);
        input.pause();
        output.write("\n");
        resolve(line);
      };
      const onEnd = () => done(rest.replace(/\r?\n$/, ""));
      const take = () => {
        const end = rest.search(/[\r\n]/);
        if (end < 0) return false;
        const line = rest.slice(0, end);
        rest = rest.slice(end + (rest.startsWith("\r\n", end) ? 2 : 1));
        done(line);
        return true;
      };
      const onData = (chunk: string) => {
        for (const ch of chunk) {
          if (raw && ch === "\u0003") {
            input.setRawMode(false);
            process.exit(130);
          }
          if (raw && (ch === "\u007f" || ch === "\b")) rest = rest.slice(0, -1);
          else rest += ch;
        }
        take();
      };
      if (take()) return;
      input.on("data", onData);
      input.on("end", onEnd);
      input.resume();
    });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const age = (await import("age-encryption")) as unknown as AgeLib;
  process.exitCode = await main(process.argv.slice(2), { age, ask: terminalAsk(), say: (line) => console.log(line) });
}
