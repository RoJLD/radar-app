// Radar opened to its owner's other devices while it runs: the kit's opening (@hub/web-kit/opening) for one person. The
// server still listens on 127.0.0.1; `tailscale serve` carries the private address to it. Opened, every device signs in,
// this computer too: tools/launch.ps1 gives its window a key (src/node/door-key.ts).
import { createOpening, type Opening } from "@hub/web-kit/opening";
import type { SqlDb } from "@hub/web-kit/store";
import * as webauthn from "@simplewebauthn/server";
import { KEPT, type Tell, TEXTS, told } from "./sign-in.ts";

export function doorOf(db: SqlDb, { port, userId, now, tell }: { port: number; userId: string; now?: () => Date; /** this user's notifications */ tell?: Tell | undefined }): Opening {
  return createOpening({
    db,
    port,
    name: "Radar",
    cookie: "radar",
    lib: webauthn,
    trace: true,
    kept: KEPT,
    ...told(tell, async () => userId),
    localUser: userId,
    signInTexts: TEXTS,
    texts: {
      signIn: "Connecte-toi.",
      key: "Ce lien n'ouvre plus rien : il a expiré, ou il a déjà servi. Demandes-en un nouveau dans Radar, sur ton PC.",
      noSignUp: "On ne crée pas de compte ici : demande un lien dans Radar, sur ton PC.",
      origin: "Donne l'adresse https de Radar, par exemple https://pc.exemple.ts.net:8790, sans rien après.",
      closed: "Radar ne répond que sur ce PC : ouvre-le d'abord.",
    },
    ...(now && { now }),
  });
}
