// The server's keys for Web Push, made at its first start beside the store (data/, out of git): the public one in
// push.json, the private one in a file of its own. The push services ask for a contact: this project's page, so that
// no address of the user's leaves the PC.
import { join } from "node:path";
import { existsSync, writeFileSync } from "node:fs";
import { loadPushKeys, nodeSender, writeVapidKeys } from "@hub/web-kit/push/node";
import type { PushSend } from "@hub/web-kit/push";

const CONTACT = "https://github.com/RoJLD/radar-app";

export interface PushSetup {
  publicKey: string | null;
  send: PushSend | null;
  offReason?: string;
}

export function pushSetup(dir: string): PushSetup {
  try {
    const env = { BRAIN_SECRET_HUB_APP_VAPID: join(dir, "push-private-key") };
    const file = join(dir, "push.json");
    if (!existsSync(file)) writeFileSync(file, JSON.stringify({ publicKey: null, subject: CONTACT, secret: "hub-app-vapid" }));
    let keys = loadPushKeys(dir, env);
    if (keys.state === "off") {
      writeVapidKeys(dir, { env });
      keys = loadPushKeys(dir, env);
    }
    return keys.state === "ready" ? { publicKey: keys.publicKey, send: nodeSender(keys.vapid) } : { publicKey: null, send: null, offReason: keys.why };
  } catch (e) {
    return { publicKey: null, send: null, offReason: (e as Error).message };
  }
}
