// Radar's sign-in: the kit's accounts by passkey (@hub/web-kit/accounts, web-kit 0.28.0) over the tables Radar already
// has, in its words. A sign-in, a refusal and a session closed are noted (migration 0008): a kind, a time, the family of the
// device, never an address. The page shows them, with the devices signed in (/kit's client/account.js).
import { Accounts, passkeyAuth, type PasskeyAuth, type SignInTexts, type WebAuthnLib } from "@hub/web-kit/accounts";
import type { SqlDb } from "@hub/web-kit/store";
import * as webauthn from "@simplewebauthn/server";

export interface PasskeyConfig {
  /** The page's origin, e.g. https://radar.example.org or http://localhost:8790. */
  origin: string;
  /** The WebAuthn library's calls, replaceable in the tests. */
  lib?: WebAuthnLib;
  newUserId?: () => string;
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

/** The accounts' rows: the sessions are in `sessions`, the table's name before the kit's. */
export const accountsOf = (db: SqlDb, now?: () => Date) => new Accounts(db, { sessions: "sessions", trace: true, ...(now && { now }) });

export const signInBy = (accounts: Accounts, cfg: PasskeyConfig): PasskeyAuth =>
  passkeyAuth(accounts, { origin: cfg.origin, name: "Radar", cookie: "radar", lib: cfg.lib ?? webauthn, texts: TEXTS, ...(cfg.newUserId && { newUserId: cfg.newUserId }) });
