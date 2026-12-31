// The app's https door, for a private network whose own server gives no certificate (Headscale up to 0.29;
// ADR-2026-12-26-kit-phone-by-tailscale). It listens on 127.0.0.1 alone, like the app, and `tailscale serve --tcp` brings
// the private network's connections to it, unread: the https ends here, with the computer's own certificate
// (../alone/certificate.ts). It opens only when that certificate is there.
//
// Whatever comes by this door comes from elsewhere, and is said so to the app: the connection's first line (the PROXY
// protocol, written by Tailscale) gives the client's address, and the headers a visitor may have written in its place go.
// Without that line, or for a name the certificate is not for (127.0.0.1 above all), nothing is answered: another device
// must never pass for this computer.
import { getRequestListener } from "@hono/node-server";
import type { IncomingMessage, ServerResponse } from "node:http";
import { createServer as createHttps } from "node:https";
import { createServer as createNet, isIP, type Server, type Socket } from "node:net";
import { certificateStamp, readCertificate, type Certificate } from "../alone/certificate.ts";

/** The longest first line the protocol allows, its end included. */
const LINE_MAX = 107;
const CLIENT = /^PROXY TCP[46] ([0-9A-Fa-f.:]{2,45}) \S+ \d+ \d+$/;
/** What a proxy says of a request: here the door is the proxy, and nobody else's word counts. */
const SAID = /^(forwarded$|x-forwarded-|x-real-ip$|cf-|tailscale-)/i;

/** Reads the connection's first line and leaves the rest unread; ends a connection that does not begin by it. */
function clientOf(socket: Socket, waitMs: number, then: (address: string) => void): void {
  let held = Buffer.alloc(0);
  const late = setTimeout(() => socket.destroy(), waitMs);
  socket.once("close", () => clearTimeout(late));
  const read = () => {
    let chunk: Buffer | null;
    while ((chunk = socket.read() as Buffer | null)) {
      held = Buffer.concat([held, chunk]);
      const end = held.subarray(0, LINE_MAX).indexOf("\r\n");
      const client = end < 0 ? undefined : CLIENT.exec(held.toString("latin1", 0, end))?.[1];
      if (!client) {
        if (end >= 0 || held.length >= LINE_MAX) return void socket.destroy();
        continue;
      }
      clearTimeout(late);
      socket.off("readable", read);
      if (held.length > end + 2) socket.unshift(held.subarray(end + 2));
      return then(client);
    }
  };
  socket.on("readable", read);
}

export interface DoorOptions {
  fetch: (request: Request) => Response | Promise<Response>;
  /** The door's own port. */
  port: number;
  /** Where the certificate is. */
  folder: string;
  say?: (line: string) => void;
  /** How long a connection has to say who it is. */
  waitMs?: number;
  /** How long it may then stay silent while no answer is under way; a request that keeps coming has five times that. */
  idleMs?: number;
}

/** This computer's own names, which nobody has from elsewhere, whatever the certificate says. */
const ownName = (name: string) => name === "localhost" || name.endsWith(".localhost") || isIP(name.replace(/^\[|\]$/g, "")) !== 0;

/** One connection: who it is, and the time it has left while no answer is under way. */
class Client {
  readonly address: string;
  readonly #socket: Socket;
  readonly #idleMs: number;
  #busy = 0;
  #late: NodeJS.Timeout | undefined;
  constructor(address: string, socket: Socket, idleMs: number) {
    this.address = address;
    this.#socket = socket;
    this.#idleMs = idleMs;
    this.#wait(() => true);
    socket.once("close", () => clearTimeout(this.#late));
  }
  /** Ends the connection when `late` still holds and nothing more came for `idleMs`, unless the app had not read what came (`full`) at one end of that time or the other, or five times that in all. */
  #wait(late: () => boolean, full: () => boolean = () => false, since = Date.now()): void {
    clearTimeout(this.#late);
    const socket = this.#socket, got = socket.bytesRead, held = full();
    if (socket.destroyed) return;
    this.#late = setTimeout(() => {
      if (!late()) return;
      if ((socket.bytesRead === got && !held && !full()) || Date.now() - since >= 5 * this.#idleMs) socket.destroy();
      else this.#wait(late, full, since);
    }, this.#idleMs).unref();
  }
  /** A request came: its body has to keep coming, and the answer takes all the time it needs. */
  serve(req: IncomingMessage, res: ServerResponse): void {
    this.#busy++;
    this.#wait(() => !req.complete, () => req.readableLength >= req.readableHighWaterMark);
    res.once("close", () => { if (--this.#busy === 0) this.#wait(() => true); });
  }
}

/** Opens the door on 127.0.0.1; null when this computer has no certificate, or one that cannot be used (said). */
export function openDoor({ fetch, port, folder, say = console.warn, waitMs = 5000, idleMs = 60_000 }: DoorOptions): Server | null {
  const read = (): Certificate | null => {
    try {
      return readCertificate(folder);
    } catch (e) {
      say(`https door: ${(e as Error).message}`);
      return null;
    }
  };
  let held = read();
  if (!held) return null;
  let seen: string | null = held.stamp;

  // By the port the connection has on this side of Tailscale, its alone while it lasts.
  const clients = new Map<number, Client>();
  const answer = getRequestListener(fetch);
  const https = createHttps({ cert: held.cert, key: held.key }, (req, res) => {
    const name = (req.headers.host ?? "").replace(/:\d+$/, "").toLowerCase();
    const client = clients.get(req.socket.remotePort ?? 0);
    if (!client || !name || ownName(name) || !held!.x509.checkHost(name)) return void res.writeHead(421, { "content-type": "text/plain", "content-length": 16 }).end("not this address");
    // Node keeps the headers twice, as written and by name, and the listener reads one or the other.
    const kept = req.rawHeaders.flatMap((h, i, all) => (i % 2 || SAID.test(h) ? [] : [h, all[i + 1]!]));
    req.rawHeaders = [...kept, "x-forwarded-for", client.address, "x-forwarded-proto", "https"];
    for (const h of Object.keys(req.headers)) if (SAID.test(h)) delete req.headers[h];
    Object.assign(req.headers, { "x-forwarded-for": client.address, "x-forwarded-proto": "https" });
    client.serve(req, res);
    void answer(req, res);
  });

  /** A certificate renewed is taken at the next connection; one that cannot be used leaves the one before. */
  const renew = () => {
    try {
      const stamp = certificateStamp(folder);
      if (!stamp || stamp === seen) return;
      seen = stamp;
      const fresh = read();
      if (!fresh) return;
      https.setSecureContext({ cert: fresh.cert, key: fresh.key });
      held = fresh;
    } catch (e) {
      say(`https door: ${(e as Error).message}`);
    }
  };

  const sockets = new Set<Socket>();
  const door = createNet((socket) => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
    socket.on("error", () => socket.destroy());
    clientOf(socket, waitMs, (client) => {
      const from = socket.remotePort;
      if (from === undefined) return void socket.destroy();
      const held = new Client(client, socket, idleMs);
      clients.set(from, held);
      socket.once("close", () => { if (clients.get(from) === held) clients.delete(from); });
      renew();
      https.emit("connection", socket);
    });
  });
  // The app lives without its door: a port already taken is said, no more.
  door.on("error", (e) => say(`https door: ${e.message}`));
  door.listen(port, "127.0.0.1");
  // Closed, the door lets nobody finish: it closes with the app.
  const close = door.close.bind(door);
  door.close = (then) => {
    close(then);
    for (const socket of sockets) socket.destroy();
    return door;
  };
  return door;
}
