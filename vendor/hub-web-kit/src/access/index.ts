// @hub/web-kit/access: who may do what in a space (hub-apps ADR-2026-12-25-kit-access-piece, brain
// spec-brain-app-access). A space is what the app shares between people (a troupe, a household); its row is the app's,
// this piece knows its id alone. Three roles in it: an `organiser` manages it, a `member` reads it and writes what
// concerns them, a `guest` is whoever holds a sharing link. The host's operator is none of them.
//
//   const access = createAccess({ db });
//   await access.found(troupeId, { userId, name: "Alice" });            // the space's first organiser
//   const { token } = await access.drawPersonal(troupeId, memberId);     // shown once, its hash alone is kept
//   app.use("/api/troupes/:id/*", access.guard({ user: signIn.currentUser, space: (c) => c.req.param("id") }));
//
// Who a person is comes from elsewhere (../accounts, or another sign-in): a user id is only a text here. No Node import.
import type { Context, MiddlewareHandler } from "hono";
import { randomToken, sha256 } from "../accounts/random.ts";
import type { SqlDb, Statement } from "../store/db.ts";

/** The access tables: the app's migration, after its own table of spaces. */
export const ACCESS_MIGRATION = `-- Who may do what in a space (@hub/web-kit/access). A membership with no account is a member who comes by their link, or
-- a managed profile: someone else (held_by) acts for them. An organiser always has an account.
CREATE TABLE IF NOT EXISTS memberships (
  id TEXT PRIMARY KEY,
  space TEXT NOT NULL,
  user_id TEXT,
  role TEXT NOT NULL CHECK (role IN ('organiser', 'member')),
  name TEXT NOT NULL,
  held_by TEXT REFERENCES memberships (id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  CHECK (role <> 'organiser' OR user_id IS NOT NULL),
  UNIQUE (space, user_id)
);
CREATE INDEX IF NOT EXISTS memberships_user ON memberships (user_id);

-- A link: a personal one stands for a member and reaches their own lines, a sharing one opens one thing. Its token is
-- never stored, only its SHA-256; no expires_at: it lasts until it is withdrawn. A withdrawn one stays, so that taking
-- over an app's former links again (adoptPersonal) never revives it.
CREATE TABLE IF NOT EXISTS links (
  id TEXT PRIMARY KEY,
  space TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('personal', 'sharing')),
  token_hash TEXT NOT NULL UNIQUE,
  member_id TEXT REFERENCES memberships (id) ON DELETE CASCADE,
  opens TEXT,
  label TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  expires_at TEXT,
  last_used_at TEXT,
  withdrawn_at TEXT,
  CHECK ((kind = 'personal' AND member_id IS NOT NULL AND opens IS NULL) OR (kind = 'sharing' AND member_id IS NULL AND opens IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS links_space ON links (space);
CREATE INDEX IF NOT EXISTS links_member ON links (member_id);
`;

export type Role = "organiser" | "member" | "guest";
export type MemberRole = Exclude<Role, "guest">;

export interface Membership {
  id: string;
  space: string;
  /** The person's account; null for a member who has none. */
  userId: string | null;
  role: MemberRole;
  name: string;
  /** The membership that acts for this one (a managed profile), or null. */
  heldBy: string | null;
  createdAt: string;
}

/** A link as its organisers see it: never its token, which nothing here can give back. */
export interface Link {
  id: string;
  space: string;
  kind: "personal" | "sharing";
  memberId: string | null;
  opens: string | null;
  label: string | null;
  createdBy: string | null;
  createdAt: string;
  /** null: until it is withdrawn, to show as such. */
  expiresAt: string | null;
  lastUsedAt: string | null;
}

/** Who a request comes from, in one space. `own`: their reach stops at that member's own lines. */
export type Caller =
  | { via: "account"; space: string; role: MemberRole; member: string; userId: string }
  | { via: "link"; space: string; role: "member"; member: string; own: true; link: string }
  | { via: "link"; space: string; role: "guest"; opens: string; link: string };

export type RefusalCode = "last-organiser" | "no-account" | "already-member" | "unknown" | "taken";

/** A change the rules refuse; an app words `code` for its page. */
export class AccessRefused extends Error {
  readonly code: RefusalCode;
  constructor(code: RefusalCode, message: string) {
    super(message);
    this.name = "AccessRefused";
    this.code = code;
  }
}

/** A link's token travels in an address and in a header: these characters, 32 at least (128 bits when they are hex). */
const TOKEN = /^[A-Za-z0-9_-]{32,128}$/;

/** How long a link lasts unless the organiser says otherwise. */
export const LINK_DAYS = 30;
/** A link's last use is written at most once in this time: it says which links still serve, it is not a log. */
const USED_EVERY_MS = 5 * 60_000;
const DAY = 86_400_000;

export interface LinkOptions {
  /** 30 by default; null: until it is withdrawn. */
  days?: number | null;
  /** The membership that draws it. */
  by?: string | null;
  label?: string | null;
}

export interface GuardOptions {
  /** The signed-in person of a request (../accounts' currentUser). */
  user: (c: Context) => string | null | Promise<string | null>;
  /** The space the request is about; null when it does not exist. */
  space: (c: Context) => string | null | undefined | Promise<string | null | undefined>;
  /** What the route asks: `member` by default. */
  role?: MemberRole;
  texts?: { signIn?: string; notFound?: string; organiser?: string };
}

export interface Access {
  /** The space's first organiser: at its creation, or for a space that has members and no organiser yet. Refused after. */
  found(space: string, person: { userId: string; name: string; id?: string }): Promise<Membership>;
  /** The writes that found the space, to put in the batch that creates it. */
  foundWrites(space: string, person: { userId: string; name: string; id: string }): Statement[];
  add(space: string, member: { name: string; id?: string; userId?: string | null; role?: MemberRole; heldBy?: string | null }): Promise<Membership>;
  members(space: string): Promise<Membership[]>;
  /** A person's memberships, across the spaces. */
  spacesOf(userId: string): Promise<Membership[]>;
  /** A person's membership of a space, or null. */
  of(space: string, userId: string | null): Promise<Membership | null>;
  rename(space: string, id: string, name: string): Promise<void>;
  /** Refused for a member with no account made organiser, and for the last organiser made member. */
  setRole(space: string, id: string, role: MemberRole): Promise<void>;
  /**
   * Takes the account off a member's place, for a person who lost their devices: they stay in the space with their
   * history, as a member, and a new personal link lets their new account in (`attach`). Refused for the last organiser.
   */
  releaseAccount(space: string, id: string): Promise<void>;
  /** Removes a member and their links. Refused for the last organiser. */
  remove(space: string, id: string): Promise<void>;
  /** The writes that end a space's memberships and links, to put in the batch that ends the space. */
  endWrites(space: string): Statement[];

  /** A new link for a member; it ends the one they had. The token is given here once. */
  drawPersonal(space: string, memberId: string, options?: LinkOptions): Promise<{ token: string; link: Link }>;
  /** A link that opens one thing, named by the app (`callsheet:<id>`), at guest reach. */
  drawSharing(space: string, opens: string, options?: LinkOptions): Promise<{ token: string; link: Link }>;
  /**
   * Takes over the links an app stored in clear before this piece, so that they go on working; answers how many are new.
   * It may run at each start: a link taken once and withdrawn since stays withdrawn.
   */
  adoptPersonal(space: string, links: { memberId: string; token: string }[], options?: LinkOptions): Promise<number>;
  /** The space's links that still open something, newest first. */
  links(space: string): Promise<Link[]>;
  withdraw(space: string, linkId: string): Promise<void>;
  /** Who a link's holder is; null when it is unknown, ended or withdrawn. */
  open(token: string | undefined | null): Promise<Caller | null>;
  /** Signing in with a personal link in hand: the account takes that member's place and history, and the link ends. */
  attach(token: string, userId: string): Promise<Membership>;

  /** Whether a caller may write a member's own lines: theirs, a profile they hold, or any as an organiser. */
  mayActFor(caller: Caller, memberId: string): Promise<boolean>;
  /** 401 signed out, 404 outside the space (as if it did not exist), 403 when the role is not enough. */
  guard(options: GuardOptions): MiddlewareHandler;
}

interface MembershipRow {
  id: string;
  space: string;
  user_id: string | null;
  role: MemberRole;
  name: string;
  held_by: string | null;
  created_at: string;
}
interface LinkRow {
  id: string;
  space: string;
  kind: "personal" | "sharing";
  member_id: string | null;
  opens: string | null;
  label: string | null;
  created_by: string | null;
  created_at: string;
  expires_at: string | null;
  last_used_at: string | null;
}

const toMembership = (r: MembershipRow): Membership => ({ id: r.id, space: r.space, userId: r.user_id, role: r.role, name: r.name, heldBy: r.held_by, createdAt: r.created_at });
const toLink = (r: LinkRow): Link => ({
  id: r.id,
  space: r.space,
  kind: r.kind,
  memberId: r.member_id,
  opens: r.opens,
  label: r.label,
  createdBy: r.created_by,
  createdAt: r.created_at,
  expiresAt: r.expires_at,
  lastUsedAt: r.last_used_at,
});

const LINK_COLUMNS = "id, space, kind, member_id, opens, label, created_by, created_at, expires_at, last_used_at";
// Another organiser stays: checked in the write itself, so two departures at once cannot both pass.
const ANOTHER_ORGANISER = "EXISTS (SELECT 1 FROM memberships o WHERE o.space = memberships.space AND o.role = 'organiser' AND o.id <> memberships.id)";

const callers = new WeakMap<Request, Caller>();
/** The caller a guard let through, for what handles the request after it; null when no guard did. */
export const callerOf = (request: Request): Caller | null => callers.get(request) ?? null;

export interface AccessOptions {
  db: SqlDb;
  now?: () => Date;
  /**
   * How a new link's token is drawn, for an app whose addresses take one form alone (Coulisses: hexadecimal). At random,
   * 128 bits at least; refused when its form is not a link's.
   */
  newToken?: () => string;
}

export function createAccess(options: AccessOptions): Access {
  const { db } = options;
  const now = options.now ?? (() => new Date());
  const iso = (offsetMs = 0) => new Date(now().getTime() + offsetMs).toISOString();
  const newId = () => randomToken(12);
  const drawToken = () => {
    const token = (options.newToken ?? randomToken)();
    if (!TOKEN.test(token)) throw new Error("newToken: 32 to 128 letters, digits, - and _");
    return token;
  };

  const byId = async (space: string, id: string): Promise<Membership> => {
    const r = await db.first<MembershipRow>("SELECT * FROM memberships WHERE space = ? AND id = ?", [space, id]);
    if (!r) throw new AccessRefused("unknown", `no member ${id} in this space`);
    return toMembership(r);
  };
  const of = async (space: string, userId: string | null) => {
    if (!userId) return null;
    const r = await db.first<MembershipRow>("SELECT * FROM memberships WHERE space = ? AND user_id = ?", [space, userId]);
    return r ? toMembership(r) : null;
  };

  const foundWrites: Access["foundWrites"] = (space, p) => [
    {
      sql: "INSERT INTO memberships (id, space, user_id, role, name, held_by, created_at) SELECT ?, ?, ?, 'organiser', ?, NULL, ? WHERE NOT EXISTS (SELECT 1 FROM memberships WHERE space = ? AND role = 'organiser')",
      params: [p.id, space, p.userId, p.name, iso(), space],
    },
  ];

  const endOf = (days: number | null | undefined): string | null => {
    if (days === null) return null;
    const d = days ?? LINK_DAYS;
    if (!(d > 0) || !Number.isFinite(d)) throw new Error("a link lasts more than zero days, or null: until it is withdrawn");
    return iso(d * DAY);
  };
  const insertLink = async (link: Link, token: string): Promise<Statement> => ({
    sql: `INSERT INTO links (${LINK_COLUMNS}, token_hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    params: [link.id, link.space, link.kind, link.memberId, link.opens, link.label, link.createdBy, link.createdAt, link.expiresAt, link.lastUsedAt, await sha256(token)],
  });
  const newLink = (space: string, what: Pick<Link, "kind" | "memberId" | "opens">, o: LinkOptions): Link => ({
    id: newId(),
    space,
    ...what,
    label: o.label ?? null,
    createdBy: o.by ?? null,
    createdAt: iso(),
    expiresAt: endOf(o.days),
    lastUsedAt: null,
  });
  /** The row of a link that still opens something. */
  const live = async (token: string | undefined | null): Promise<LinkRow | null> => {
    if (!token) return null;
    const r = await db.first<LinkRow>(`SELECT ${LINK_COLUMNS} FROM links WHERE token_hash = ? AND withdrawn_at IS NULL`, [await sha256(token)]);
    return r && (r.expires_at === null || r.expires_at > iso()) ? r : null;
  };

  return {
    of,
    foundWrites,

    async found(space, p) {
      const id = p.id ?? newId();
      const [made] = await db.batch(foundWrites(space, { ...p, id }));
      if (made !== 1) throw new AccessRefused("taken", "this space already has an organiser, who invites the others");
      return byId(space, id);
    },

    async add(space, m) {
      const id = m.id ?? newId();
      const role = m.role ?? "member";
      const userId = m.userId ?? null;
      if (role === "organiser" && !userId) throw new AccessRefused("no-account", "an organiser signs in: this member has no account");
      if (m.heldBy) await byId(space, m.heldBy);
      if (await of(space, userId)) throw new AccessRefused("already-member", "this person is already in the space");
      await db.run("INSERT INTO memberships (id, space, user_id, role, name, held_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)", [id, space, userId, role, m.name, m.heldBy ?? null, iso()]);
      return byId(space, id);
    },

    async members(space) {
      return (await db.all<MembershipRow>("SELECT * FROM memberships WHERE space = ? ORDER BY created_at, rowid", [space])).map(toMembership);
    },

    async spacesOf(userId) {
      return (await db.all<MembershipRow>("SELECT * FROM memberships WHERE user_id = ? ORDER BY created_at, rowid", [userId])).map(toMembership);
    },

    async rename(space, id, name) {
      if (!(await db.run("UPDATE memberships SET name = ? WHERE space = ? AND id = ?", [name, space, id])).changes) await byId(space, id);
    },

    async setRole(space, id, role) {
      const sql =
        role === "organiser"
          ? "UPDATE memberships SET role = 'organiser', held_by = NULL WHERE space = ? AND id = ? AND user_id IS NOT NULL"
          : `UPDATE memberships SET role = 'member' WHERE space = ? AND id = ? AND (role = 'member' OR ${ANOTHER_ORGANISER})`;
      if ((await db.run(sql, [space, id])).changes) return;
      await byId(space, id);
      if (role === "organiser") throw new AccessRefused("no-account", "an organiser signs in: this member has no account");
      throw new AccessRefused("last-organiser", "the last organiser names another first, or ends the space");
    },

    async releaseAccount(space, id) {
      if ((await db.run(`UPDATE memberships SET user_id = NULL, role = 'member' WHERE space = ? AND id = ? AND (role = 'member' OR ${ANOTHER_ORGANISER})`, [space, id])).changes) return;
      await byId(space, id);
      throw new AccessRefused("last-organiser", "the last organiser names another first, or ends the space");
    },

    async remove(space, id) {
      const [gone] = await db.batch([
        { sql: `DELETE FROM memberships WHERE space = ? AND id = ? AND (role = 'member' OR ${ANOTHER_ORGANISER})`, params: [space, id] },
        // Said here too, for a store that does not enforce its foreign keys.
        { sql: "DELETE FROM links WHERE member_id = ? AND NOT EXISTS (SELECT 1 FROM memberships WHERE id = ?)", params: [id, id] },
      ]);
      if (gone) return;
      await byId(space, id);
      throw new AccessRefused("last-organiser", "the last organiser names another first, or ends the space");
    },

    endWrites: (space) => [
      { sql: "DELETE FROM links WHERE space = ?", params: [space] },
      { sql: "DELETE FROM memberships WHERE space = ?", params: [space] },
    ],

    async drawPersonal(space, memberId, o = {}) {
      await byId(space, memberId);
      const token = drawToken();
      const link = newLink(space, { kind: "personal", memberId, opens: null }, o);
      await db.batch([{ sql: "UPDATE links SET withdrawn_at = ? WHERE member_id = ? AND withdrawn_at IS NULL", params: [iso(), memberId] }, await insertLink(link, token)]);
      return { token, link };
    },

    async drawSharing(space, opens, o = {}) {
      if (!opens) throw new Error("a sharing link opens one named thing");
      const token = drawToken();
      const link = newLink(space, { kind: "sharing", memberId: null, opens }, o);
      await db.batch([await insertLink(link, token)]);
      return { token, link };
    },

    async adoptPersonal(space, links, o = {}) {
      const writes: Statement[] = [];
      for (const { memberId, token } of links) {
        const { sql, params } = await insertLink(newLink(space, { kind: "personal", memberId, opens: null }, o), token);
        writes.push({ sql: `${sql} ON CONFLICT (token_hash) DO NOTHING`, params: params! });
      }
      return (await db.batch(writes)).reduce((n, changes) => n + changes, 0);
    },

    async links(space) {
      return (await db.all<LinkRow>(`SELECT ${LINK_COLUMNS} FROM links WHERE space = ? AND withdrawn_at IS NULL AND (expires_at IS NULL OR expires_at > ?) ORDER BY created_at DESC, rowid DESC`, [space, iso()])).map(toLink);
    },

    async withdraw(space, linkId) {
      if (!(await db.run("UPDATE links SET withdrawn_at = ? WHERE space = ? AND id = ? AND withdrawn_at IS NULL", [iso(), space, linkId])).changes) throw new AccessRefused("unknown", "no such link in this space");
    },

    async open(token) {
      const r = await live(token);
      if (!r) return null;
      if (r.last_used_at === null || r.last_used_at < iso(-USED_EVERY_MS)) await db.run("UPDATE links SET last_used_at = ? WHERE id = ?", [iso(), r.id]);
      // A personal link is a member's, whatever that person's role: nothing an organiser alone may do is behind a link.
      return r.kind === "personal"
        ? { via: "link", space: r.space, role: "member", member: r.member_id!, own: true, link: r.id }
        : { via: "link", space: r.space, role: "guest", opens: r.opens!, link: r.id };
    },

    async attach(token, userId) {
      const r = await live(token);
      if (!r || r.kind !== "personal") throw new AccessRefused("unknown", "this link has ended, or is not a member's");
      if (await of(r.space, userId)) throw new AccessRefused("already-member", "this account is already in the space");
      const member = r.member_id!;
      const [taken] = await db.batch([
        // The link must still be there: withdrawn a moment ago, it gives nothing.
        { sql: "UPDATE memberships SET user_id = ?, held_by = NULL WHERE id = ? AND user_id IS NULL AND EXISTS (SELECT 1 FROM links WHERE id = ? AND withdrawn_at IS NULL)", params: [userId, member, r.id] },
        { sql: "UPDATE links SET withdrawn_at = ? WHERE member_id = ? AND withdrawn_at IS NULL AND EXISTS (SELECT 1 FROM memberships WHERE id = ? AND user_id = ?)", params: [iso(), member, member, userId] },
      ]);
      if (!taken) throw new AccessRefused("taken", "this member already has an account");
      return byId(r.space, member);
    },

    async mayActFor(caller, memberId) {
      if (caller.role === "guest") return false;
      if (caller.member === memberId) return true;
      if (caller.via === "link") return false;
      const target = await db.first<{ held_by: string | null }>("SELECT held_by FROM memberships WHERE space = ? AND id = ?", [caller.space, memberId]);
      return target !== null && (caller.role === "organiser" || target.held_by === caller.member);
    },

    guard({ user, space, role = "member", texts = {} }) {
      return async (c, next) => {
        const userId = await user(c);
        if (!userId) return c.json({ error: texts.signIn ?? "Connectez-vous." }, 401);
        const id = await space(c);
        const m = id ? await of(id, userId) : null;
        if (!m) return c.json({ error: texts.notFound ?? "Introuvable." }, 404);
        if (role === "organiser" && m.role !== "organiser") return c.json({ error: texts.organiser ?? "Réservé aux organisateurs." }, 403);
        callers.set(c.req.raw, { via: "account", space: m.space, role: m.role, member: m.id, userId });
        return next();
      };
    },
  };
}
