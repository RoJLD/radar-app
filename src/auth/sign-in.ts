// Radar's sign-in: the kit's accounts by passkey (@hub/web-kit/accounts, web-kit 0.28.0) over the tables Radar already
// has, in its words. A sign-in, a refusal and a session closed are noted (migration 0008): a kind, a time, the family of the
// device, never an address. The page shows them, with the devices signed in (/kit's client/account.js).
import { Accounts, Invitations, passkeyAuth, type PasskeyAuth, type SessionCare, type SignInAlarm, type SignInTexts, type WebAuthnLib } from "@hub/web-kit/accounts";
import type { SqlDb } from "@hub/web-kit/store";
import * as webauthn from "@simplewebauthn/server";

export interface PasskeyConfig {
  /** The page's origin, e.g. https://radar.example.org or http://localhost:8790. */
  origin: string;
  /** The WebAuthn library's calls, replaceable in the tests. */
  lib?: WebAuthnLib;
  newUserId?: () => string;
  /**
   * Who may create an account: `invited` (the default) lets the first person in, then whoever holds a code that person drew
   * in « Compte », for one person, once, seven days; `open`, anyone.
   */
  signup?: "invited" | "open";
  /** The code the first account needs, on an address anybody can reach; the others then need their own all the same. */
  invite?: string;
  /** Without `invite`, nobody makes the first account: for an address on the internet, where the first to come may be anybody. */
  firstNeedsCode?: boolean;
}

export const TEXTS: Partial<SignInTexts> = {
  name: "Donne un nom de 1 à 60 caractères.",
  signUpEnded: "Cette inscription a expiré : recommence.",
  signInEnded: "Cette connexion a expiré : recommence.",
  unchecked: "La passkey n'a pas pu être vérifiée.",
  known: "Cette passkey est déjà enregistrée.",
  unknown: "Passkey inconnue.",
  signedOut: "Connecte-toi.",
  lastPasskey: "C'est ta seule passkey : ajoutes-en une autre avant de la retirer.",
};

/** What a person is told on their own devices, as the app tells them the rest. */
export type Tell = (userId: string, message: { title: string; body: string; url: string; tag: string }) => unknown;

/** What « Compte » says of the app's own data. */
export const KEPT = { copyDays: 14, more: ["Les suivis, leurs nouveautés et les bilans, jusqu’à la fin du compte."] };

/**
 * The care of the sessions, and who is told: a session nobody used for 14 days ends; one more passkey, a way in drawn or the
 * account's end asks the person's passkey again. `tell` says a new device to its person, and unusual refusals to `owner`.
 */
export function told(tell: Tell | undefined, owner: () => Promise<string | null>): { care: SessionCare; alarm?: SignInAlarm } {
  if (!tell) return { care: {} };
  return {
    care: {
      tell: ({ userId, kind, device }) =>
        tell(userId, kind === "sign-in"
          ? { title: "Connexion depuis un nouvel appareil", body: `${device ?? "Un appareil"} vient d’entrer dans ton Radar. Si ce n’est pas toi, déconnecte-le dans « Compte ».`, url: "/", tag: "radar-connexion" }
          : { title: "Une passkey a été ajoutée à ton compte", body: `Depuis : ${device ?? "un appareil inconnu"}. Si ce n’est pas toi, retire-la dans « Compte ».`, url: "/", tag: "radar-connexion" }),
    },
    alarm: {
      tell: async (n) => {
        const person = await owner();
        if (person) await tell(person, { title: "Essais de connexion inhabituels", body: `${n} refus en une heure sur Radar. Les essais répétés sont arrêtés d’eux-mêmes.`, url: "/", tag: "radar-essais" });
      },
    },
  };
}

/**
 * The accounts' rows: the sessions are in `sessions`, the table's name before the kit's. « local » is this computer's own
 * row, from before the accounts: nobody's.
 */
export function accountsOf(db: SqlDb, now?: () => Date, tell?: Tell): Accounts {
  const accounts: Accounts = new Accounts(db, { sessions: "sessions", trace: true, localUser: "local", ...told(tell, () => accounts.firstUser()), ...(now && { now }) });
  return accounts;
}

export const signInBy = (accounts: Accounts, db: SqlDb, cfg: PasskeyConfig, now?: () => Date): PasskeyAuth =>
  passkeyAuth(accounts, { origin: cfg.origin, name: "Radar", cookie: "radar", lib: cfg.lib ?? webauthn, texts: TEXTS, ...(cfg.newUserId && { newUserId: cfg.newUserId }),
    kept: KEPT,
    ...(cfg.invite && { invite: cfg.invite }),
    ...((cfg.signup ?? "invited") === "invited" && { invitations: new Invitations(db, now && { now }), firstFree: !cfg.invite && !cfg.firstNeedsCode }),
  });
