// The https side of Radar's private address: a port of 127.0.0.1 that a private network's tool carries, as raw bytes, to
// the owner's devices (`tailscale serve --tcp`). It speaks https with the certificate of ./certificate.ts and hands each
// request to Radar's server, marked as carried, so that it never passes for this computer's own. A plain http request on
// the same port gets one page, which gives the root to install; nothing else of Radar answers there.
import { existsSync, readFileSync } from "node:fs";
import { createServer as createHttp, request, type IncomingMessage, type ServerResponse } from "node:http";
import { createServer as createHttps } from "node:https";
import { createServer, type Server } from "node:net";
import { join } from "node:path";

/** The files of a certificate, in `https/` beside the database. */
export const HTTPS_FILES = { root: "root.crt", chain: "server.crt", key: "server.key", place: "place.json" } as const;

export interface Place {
  /** The name the devices use, such as pc.example.net. */
  name: string;
  /** The port they use. */
  port: number;
  expiresAt: string;
}

const LOOPBACK = "127.0.0.1";
/** What stands for the device's address, which the raw bytes do not say: an address of no real network (RFC 2544). */
const CARRIED = "198.18.0.1";
/** The first byte of a TLS connection: a handshake record. */
const TLS = 0x16;
const FORWARDED = /^(forwarded|x-forwarded-.*|x-real-ip|cf-connecting-ip|tailscale-.*)$/i;
/** A request with no byte within this time is dropped. */
const SILENT_MS = 10_000;

export function readPlace(dir: string): Place | null {
  const at = (name: string) => join(dir, name);
  if (!Object.values(HTTPS_FILES).every((f) => existsSync(at(f)))) return null;
  const place = JSON.parse(readFileSync(at(HTTPS_FILES.place), "utf8")) as Place;
  return place.name && Number.isInteger(place.port) ? place : null;
}

const page = (place: Place) => `<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>Radar : relier ce téléphone</title>
<style>body{font:17px/1.5 system-ui;max-width:34em;margin:2em auto;padding:0 1em;color-scheme:light dark}a.b{display:inline-block;padding:.7em 1.2em;border-radius:12px;background:#ffbe32;color:#111;font-weight:700;text-decoration:none}li{margin:.5em 0}</style>
<h1>Relier ce téléphone</h1>
<p>À faire une seule fois. Ce certificat ne vaut que pour ${place.name}, ton PC.</p>
<ol><li><a class="b" href="/radar.crt">Télécharger le certificat</a></li>
<li>iPhone : ouvre Réglages, touche « Profil téléchargé », puis « Installer ».</li>
<li>Puis Réglages, Général, Informations, tout en bas « Réglages des certificats » : active « Radar sur ${place.name} ».</li>
<li>Android : Paramètres, cherche « certificat CA », puis choisis le fichier téléchargé.</li>
<li>Reviens dans Radar sur ton PC et choisis « Relier un appareil ».</li></ol></html>`;

/** Starts it on `listen`, in front of Radar's own `port`. */
export function startPrivateDoor({ dir, place, port, listen }: { dir: string; place: Place; port: number; listen: number }, onListen?: () => void): Server {
  const file = (name: string) => readFileSync(join(dir, name));

  const carry = (req: IncomingMessage, res: ServerResponse) => {
    const headers = Object.fromEntries(Object.entries(req.headers).filter(([k]) => !FORWARDED.test(k)));
    const up = request({ host: LOOPBACK, port, path: req.url, method: req.method, headers: { ...headers, "x-forwarded-for": CARRIED, "x-forwarded-proto": "https" } }, (answer) => {
      // « https only » holds for a name on every port: it would shut the computer's other apps, in http, on this device.
      const kept = answer.rawHeaders.filter((_, i, all) => all[i - (i % 2)]!.toLowerCase() !== "strict-transport-security");
      res.writeHead(answer.statusCode ?? 502, kept);
      answer.pipe(res);
    });
    up.on("error", () => {
      if (!res.headersSent) res.writeHead(502, { "content-type": "text/plain" });
      res.end();
    });
    res.on("close", () => up.destroy());
    req.pipe(up);
  };
  const secure = createHttps({ key: file(HTTPS_FILES.key), cert: file(HTTPS_FILES.chain) }, carry);

  const plain = createHttp((req, res) => {
    const common = { "cache-control": "no-store", "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'" };
    if (req.method !== "GET") res.writeHead(405, common).end();
    else if (req.url === "/radar.crt") res.writeHead(200, { ...common, "content-type": "application/x-x509-ca-cert", "content-disposition": 'attachment; filename="radar.crt"' }).end(file(HTTPS_FILES.root));
    else res.writeHead(200, { ...common, "content-type": "text/html; charset=utf-8" }).end(page(place));
  });

  const door = createServer((socket) => {
    socket.on("error", () => socket.destroy());
    socket.setTimeout(SILENT_MS, () => socket.destroy());
    socket.once("readable", () => {
      const first = socket.read(1) as Buffer | null;
      if (!first) return void socket.destroy();
      socket.setTimeout(0);
      socket.removeAllListeners("timeout");
      socket.unshift(first);
      (first[0] === TLS ? secure : plain).emit("connection", socket);
    });
  });
  door.on("close", () => {
    secure.close();
    plain.close();
  });
  return door.listen(listen, LOOPBACK, onListen);
}
