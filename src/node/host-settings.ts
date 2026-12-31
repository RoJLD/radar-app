// The settings typed in the page (src/api/host-settings.ts), kept on this computer as one of the app's secrets: the kit's
// place, a file only this user may read (`~/.brain/secrets/hub-radar-settings`), outside data/ so no copy of the data
// holds it. They are variables, the ones the host's environment would give, and a part set in the page replaces the
// whole of the environment's: a password never goes to another server than the one it was typed for.
import { fileSecrets, type Secrets } from "@hub/web-kit/secrets/node";
import { hubRequestAllowed } from "@hub/web-kit/hub/node";
import type { HostSettings, HostView, Part } from "../api/host-settings.ts";
import { InputError } from "../core/model.ts";

type Env = Record<string, string | undefined>;
type Kept = Partial<Record<Part, Record<string, string>>>;

export const SECRET = "hub-radar-settings";
const VARIABLES: Record<Part, readonly string[]> = {
  youtube: ["RADAR_YOUTUBE_KEY"],
  mail: ["RADAR_SMTP_HOST", "RADAR_SMTP_PORT", "RADAR_SMTP_USER", "RADAR_SMTP_PASSWORD", "RADAR_MAIL_TO"],
  inbox: ["RADAR_INBOX_HOST", "RADAR_INBOX_PORT", "RADAR_INBOX_USER", "RADAR_INBOX_PASSWORD", "RADAR_INBOX_FOLDER"],
  hub: ["HUB_BUS_URL", "HUB_BUS_USER", "HUB_BUS_PASSWORD_RADAR", "HUB_BUS_PASSWORD", "HUB_JOURNAL_URL", "HUB_DATA", "HUB_CACHE"],
};
/** Which Radar the hub's link is for: a trial copy in another folder never takes it. */
const FOLDER = "folder";
const PARTS = Object.keys(VARIABLES) as Part[];

const ADDRESS = /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/;
const SERVER = /^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?$/i;
const GMAIL = /@(gmail|googlemail)\.com$/i;

const isKept = (v: unknown): v is Kept =>
  typeof v === "object" && v !== null && !Array.isArray(v) &&
  Object.values(v).every((part) => typeof part === "object" && part !== null && Object.values(part as object).every((x) => typeof x === "string"));

export interface HostSettingsStore extends HostSettings {
  /** The host's variables with the page's settings in place of theirs. */
  env(): Env;
}

/**
 * `env`: the host's own variables; `root`: this Radar's folder; `changed`: called after each change, to take it at once;
 * `openInbox`: the mailbox as it is now. A file that cannot be read is no setting, and is said.
 */
export function hostSettingsIn({ env, root, secrets = fileSecrets(), changed = () => {}, openInbox = async () => {}, log = console.log }: { env: Env; root: string; secrets?: Secrets; changed?: (part: Part) => void; openInbox?: () => Promise<void>; log?: (line: string) => void }): HostSettingsStore {
  let kept: Kept = {};
  try {
    const v: unknown = JSON.parse(secrets.read(SECRET) || "{}");
    if (!isKept(v)) throw new Error("not Radar's settings");
    kept = v;
  } catch {
    log(`radar: ${secrets.file(SECRET)} cannot be read, so what was set in the page is off: set it again`);
  }
  const own = (part: Part): Record<string, string> | undefined => (part === "hub" && kept.hub?.[FOLDER] !== root ? undefined : kept[part]);
  const given = (part: Part): boolean => VARIABLES[part].some((k) => env[k]?.trim());
  const write = (part: Part, values: Record<string, string> | undefined) => {
    const next = { ...kept };
    if (values) next[part] = values;
    else delete next[part];
    if (Object.keys(next).length) secrets.keep(SECRET, JSON.stringify(next));
    else secrets.forget(SECRET);
    kept = next;
  };
  const fromHub = (): Record<string, string> => ({ ...Object.fromEntries(VARIABLES.hub.flatMap((k) => (env[k]?.trim() ? [[k, env[k]!]] : []))), [FOLDER]: root });

  // The hub started this Radar: what it says today is what is kept for the next start without it.
  if (own("hub") && given("hub") && JSON.stringify(fromHub()) !== JSON.stringify(own("hub"))) {
    try {
      write("hub", fromHub());
    } catch (e) {
      log(`radar: the hub's link is not kept up to date: ${(e as Error).message}`);
    }
  }
  /** The link of this start, whatever is kept or forgotten meanwhile. */
  const hubNow = given("hub") ? {} : (own("hub") ?? {});

  const now = (): Env => {
    const e: Env = { ...env };
    for (const part of PARTS) {
      const values = part === "hub" ? hubNow : own(part);
      if (!values) continue;
      if (part !== "hub") for (const k of VARIABLES[part]) delete e[k];
      for (const k of VARIABLES[part]) if (values[k]) e[k] = values[k];
    }
    return e;
  };

  const text = (b: Record<string, unknown>, field: string, max = 253): string => {
    const v = b[field] ?? "";
    // A line's end or another control character has no place in a server's name, an address or a folder.
    if (typeof v !== "string" || v.length > max || /\p{Cc}/u.test(v.trim())) throw new InputError(field, `${field} n’est pas valable`);
    return v.trim();
  };
  const box = (b: Record<string, unknown>, kind: "SMTP" | "INBOX", gmail: string): Record<string, string> => {
    const user = text(b, "user");
    if (!ADDRESS.test(user)) throw new InputError("user", "Ce n’est pas une adresse e-mail.");
    const host = text(b, "host") || (GMAIL.test(user) ? gmail : "");
    if (!host) throw new InputError("host", "Il faut le serveur de cette boîte.");
    if (!SERVER.test(host)) throw new InputError("host", "Le serveur s’écrit comme smtp.exemple.fr, sans http:// ni espace.");
    const port = text(b, "port", 5);
    if (port && !(/^\d+$/.test(port) && Number(port) >= 1 && Number(port) <= 65535)) throw new InputError("port", "Le port est un nombre de 1 à 65535.");
    // Google shows it in four groups: the spaces are not part of it.
    const typed = text(b, "password", 400).replace(/\s/g, "");
    const e = now();
    const same = e[`RADAR_${kind}_HOST`]?.trim() === host && e[`RADAR_${kind}_USER`]?.trim() === user && (e[`RADAR_${kind}_PORT`]?.trim() ?? "") === port;
    const password = typed || (same ? (e[`RADAR_${kind}_PASSWORD`]?.trim() ?? "") : "");
    if (!password) throw new InputError("password", "Il faut le mot de passe d’application de cette boîte.");
    return { [`RADAR_${kind}_HOST`]: host, ...(port && { [`RADAR_${kind}_PORT`]: port }), [`RADAR_${kind}_USER`]: user, [`RADAR_${kind}_PASSWORD`]: password };
  };
  const valuesOf: Record<Part, (b: Record<string, unknown>) => Record<string, string>> = {
    youtube(b) {
      const key = text(b, "key", 200);
      if (!/^[\x21-\x7e]{20,200}$/.test(key)) throw new InputError("key", "Cette clé est à vérifier : colle-la en entier, sans espace.");
      return { RADAR_YOUTUBE_KEY: key };
    },
    mail(b) {
      const to = text(b, "to");
      if (to && !ADDRESS.test(to)) throw new InputError("to", "Les rapports vont à une seule adresse e-mail.");
      return { ...box(b, "SMTP", "smtp.gmail.com"), ...(to && { RADAR_MAIL_TO: to }) };
    },
    inbox(b) {
      const folder = text(b, "folder", 200);
      return { ...box(b, "INBOX", "imap.gmail.com"), ...(folder && { RADAR_INBOX_FOLDER: folder }) };
    },
    hub() {
      if (!given("hub")) throw new InputError("hub", "Ouvre d’abord Radar depuis le hub : c’est lui qui donne le lien.");
      return fromHub();
    },
  };

  return {
    allowed: hubRequestAllowed,
    env: now,
    read(): HostView {
      const e = now();
      const has = (...names: string[]) => names.every((k) => e[k]?.trim());
      const state = (part: Part, on: boolean) => ({ on, kept: Boolean(own(part)) });
      const place = (kind: "SMTP" | "INBOX") => ({ host: e[`RADAR_${kind}_HOST`]?.trim() ?? "", port: e[`RADAR_${kind}_PORT`]?.trim() ?? "", user: e[`RADAR_${kind}_USER`]?.trim() ?? "" });
      return {
        youtube: state("youtube", has("RADAR_YOUTUBE_KEY")),
        mail: { ...state("mail", has("RADAR_SMTP_HOST", "RADAR_SMTP_USER", "RADAR_SMTP_PASSWORD")), ...place("SMTP"), to: e.RADAR_MAIL_TO?.trim() ?? "" },
        inbox: { ...state("inbox", has("RADAR_INBOX_HOST", "RADAR_INBOX_USER", "RADAR_INBOX_PASSWORD")), ...place("INBOX"), folder: e.RADAR_INBOX_FOLDER?.trim() ?? "" },
        hub: { ...state("hub", VARIABLES.hub.some((k) => e[k]?.trim())), seen: given("hub") },
      };
    },
    save(part, body) {
      write(part, valuesOf[part](body));
      changed(part);
    },
    forget(part) {
      write(part, undefined);
      changed(part);
    },
    tryInbox: openInbox,
  };
}
