// The https address an app has on its owner's own devices, carried by Tailscale
// (ADR-2026-12-26-kit-phone-by-tailscale). `tailscale serve` alone, which answers the private network; never `tailscale
// funnel`, which answers the internet: an address Funnel carries is refused, and said wherever it is read.
// Two ways to the same https address: Tailscale ends the https itself where its network gives it certificates; elsewhere
// (Headscale up to 0.29) it brings the connections, unread, to the app's own door (../server/door.ts), which has the
// computer's certificate. The app's plain port is never given by the second way: there, a device could pass for this one.
import { lookup } from "node:dns/promises";
import type { Exec, ExecResult } from "../ai/node.ts";
import { certificateFolder, doorPort, readCertificate } from "./certificate.ts";
import { Refused, type AloneConfig } from "./config.ts";

/** Where the command is when the terminal does not know it: the Windows installer's folder, the Mac app's. */
const PLACES: Record<string, string> = {
  win32: "C:\\Program Files\\Tailscale\\tailscale.exe",
  darwin: "/Applications/Tailscale.app/Contents/MacOS/Tailscale",
};

interface Served {
  TCP?: Record<string, { HTTPS?: boolean; TCPForward?: string; TerminateTLS?: string; ProxyProtocol?: number }>;
  Web?: Record<string, { Handlers?: Record<string, { Proxy?: string }> }>;
  AllowFunnel?: Record<string, boolean>;
  /** What a `serve` or a `funnel` left running in a terminal adds, by session. */
  Foreground?: Record<string, Served>;
}

/** What Tailscale does with the app's port: nothing, the app on the private network, the app on the internet, or another thing. */
export type Carried = "nothing" | "private" | "internet" | "other";

/** The port of this computer a target of Tailscale's leads to ("http://127.0.0.1:8830", "localhost:8830", "8830"); null for another computer. */
const portOf = (to: string | undefined): number | null => {
  const m = /^(?:[a-z][a-z+-]*:\/\/)?(?:(?:127(?:\.\d+){3}|0\.0\.0\.0|localhost|\[::1\]):)?(\d+)(?:\/|$)/i.exec(to ?? "");
  return m ? Number(m[1]) : null;
};

/** By which way: Tailscale's own https, or the app's door. */
type Way = "https" | "tcp";

/** The addresses a name leads to; none when it leads nowhere. */
export type Resolve = (name: string) => Promise<string[]>;
const resolveName: Resolve = (name) => lookup(name, { all: true }).then((all) => all.map((a) => a.address), () => []);

export class Tailscale {
  readonly #exec: Exec;
  readonly #platform: string;
  readonly #cfg: AloneConfig;
  readonly #resolve: Resolve;
  constructor(cfg: AloneConfig, exec: Exec, platform: string, resolve: Resolve = resolveName) {
    this.#resolve = resolve;
    this.#cfg = cfg;
    this.#exec = exec;
    this.#platform = platform;
  }

  /** Runs the command; null when this computer has none. */
  async #run(args: string[], timeoutMs = 30_000): Promise<ExecResult | null> {
    for (const command of ["tailscale", PLACES[this.#platform]]) {
      if (!command) continue;
      const r = await this.#exec(command, args, { timeoutMs });
      if (r.code !== -1 || r.timedOut) return r;
    }
    return null;
  }

  async #read<T>(...args: string[]): Promise<T | null> {
    const r = await this.#run(args, 10_000);
    if (!r) return null;
    try {
      return JSON.parse(r.out) as T;
    } catch {
      throw new Error(`Tailscale did not answer « tailscale ${args.join(" ")} »: ${(r.err || r.out).trim() || "nothing said"}`);
    }
  }

  /** The app's address on the private network and the way to it; refused with the gesture that is missing. */
  async address(): Promise<{ at: string; way: Way; until?: Date }> {
    const s = await this.#read<{ BackendState?: string; MagicDNSSuffix?: string; CertDomains?: string[] | null; Self?: { TailscaleIPs?: string[] | null } }>("status", "--json");
    if (!s) throw new Refused("Tailscale is not on this computer. Install it from https://tailscale.com/download, sign in, then ask again");
    if (s.BackendState !== "Running") throw new Refused(`Tailscale is not connected here (${s.BackendState ?? "unknown"}). Open it, sign in, then ask again`);
    const name = s.CertDomains?.[0];
    if (name) return { at: `https://${name}:${this.#cfg.port}`, way: "https" };
    const mine = s.Self?.TailscaleIPs ?? [];
    const folder = certificateFolder();
    const own = readCertificate(folder);
    if (own) {
      if (own.until.getTime() <= Date.now()) throw new Refused(`the certificate in ${folder} ended on ${own.until.toISOString().slice(0, 10)}: renew it, then ask again`);
      for (const n of own.names) {
        // This computer's private address and no other: a name that also leads elsewhere is not this computer's.
        const to = await this.#resolve(n);
        if (to.length > 0 && to.every((ip) => mine.includes(ip))) return { at: `https://${n}:${this.#cfg.port}`, way: "tcp", until: own.until };
      }
      throw new Refused(`the certificate in ${folder} is for ${own.names.join(", ") || "no whole name"}, which does not lead to this computer's private address (${mine[0] ?? "none"}). Its DNS record must give that address, and the certificate name the computer in full`);
    }
    if (s.MagicDNSSuffix?.endsWith(".ts.net")) throw new Refused("https is off on your private network. Turn it on once, at https://login.tailscale.com/admin/dns, « Enable HTTPS », then ask again");
    throw new Refused(`your private network's own server gives this computer no https certificate, and a passkey needs one. Put in ${folder} the certificate of a name that leads to ${mine[0] ?? "this computer's private address"}, as tls.crt and tls.key, then ask again`);
  }

  /** What the app is given to; whether the entry on its port is its own, and by which way; the ports Funnel has, and what closes them. */
  async #entry(): Promise<{ what: Carried; own: boolean; way: Way; at: string[]; close: string }> {
    const top = await this.#read<Served>("serve", "status", "--json");
    const all = top ? [top, ...Object.values(top.Foreground ?? {})] : [];
    const port = String(this.#cfg.port);
    const tcp = all.flatMap((s) => s.TCP?.[port] ?? []);
    const way: Way = tcp.some((t) => t.TCPForward) ? "tcp" : "https";
    const goes = all.flatMap((s) => Object.entries(s.Web ?? {}).filter(([name]) => name.endsWith(`:${port}`)).flatMap(([, w]) => Object.entries(w.Handlers ?? {})));
    const own =
      way === "tcp"
        ? goes.length === 0 && tcp.every((t) => t.TCPForward === `127.0.0.1:${doorPort(this.#cfg.port)}` && t.ProxyProtocol === 1 && !t.TerminateTLS)
        : goes.length > 0 && tcp.every((t) => t.HTTPS) && goes.every(([path, h]) => path === "/" && h.Proxy === `http://127.0.0.1:${port}`);
    // Funnel on the app's port, or on another one, 443 by default, that leads to the app or to its door.
    const app = [this.#cfg.port, doorPort(this.#cfg.port)];
    const leads = (to: string | undefined) => app.includes(portOf(to) ?? -1);
    const funnels = new Map<string, string>();
    for (const [name, front] of all.flatMap((s) => Object.entries(s.AllowFunnel ?? {}).flatMap(([n, yes]) => (yes ? [[n, s !== top] as const] : [])))) {
      const at = name.slice(name.lastIndexOf(":") + 1);
      const raw = all.flatMap((s) => s.TCP?.[at]?.TCPForward ?? []);
      if (at === port || raw.some(leads) || all.some((s) => Object.values(s.Web?.[name]?.Handlers ?? {}).some((h) => leads(h.Proxy)))) {
        // One that a terminal still runs has no other way to close.
        funnels.set(at, front ? `stop the « tailscale funnel » a terminal still runs for port ${at}` : `tailscale funnel --${raw.length ? "tcp" : "https"}=${at} off`);
      }
    }
    if (funnels.size) return { what: "internet", own, way, at: [...funnels.keys()], close: [...funnels.values()].join(", then ") };
    return { what: !tcp.length && !goes.length ? "nothing" : own ? "private" : "other", own, way, at: [], close: "" };
  }

  /** Read from Tailscale each time; "nothing" when it is not there. */
  async carried(): Promise<Carried> {
    return (await this.#entry()).what;
  }

  /** Refuses a port that Tailscale already gives to the internet, or to something else. */
  async free(): Promise<Carried> {
    const { what: now, at, close } = await this.#entry();
    const port = this.#cfg.port;
    if (now === "internet") throw new Refused(`Tailscale Funnel gives the app to the whole internet, on port ${at.join(" and ")}. Close it first: ${close} (tailscale serve status shows it)`);
    if (now === "other") throw new Refused(`Tailscale already serves something else on port ${port} (tailscale serve status shows it)`);
    return now;
  }

  /** Carries the address to the app, to the private network alone, computer restarted or not. */
  async carry(way: Way): Promise<void> {
    const port = this.#cfg.port;
    if ((await this.free()) === "private") {
      if ((await this.#entry()).way === way) return;
      await this.withdraw();
    }
    const to = way === "tcp" ? [`--tcp=${port}`, "--proxy-protocol=1", `tcp://127.0.0.1:${doorPort(port)}`] : [`--https=${port}`, `http://127.0.0.1:${port}`];
    const r = await this.#run(["serve", "--bg", "--yes", ...to]);
    if (r?.code !== 0) throw new Error(`Tailscale did not carry the address: ${(r?.err || r?.out || "").trim() || "no answer"}`);
    const now = await this.#entry();
    if (now.what === "private" && now.way === way) return;
    await this.withdraw();
    throw new Error(`Tailscale did not do what was asked (${now.what}): taken back`);
  }

  /**
   * Takes the app's own entry back, and touches no other. `kept` is the command to run by hand when it stayed; `funnel`,
   * the one that closes a Funnel leading to the app, which somebody asked for: it is said, never closed here.
   */
  async withdraw(): Promise<{ gone: boolean; kept?: string; funnel?: string }> {
    const { what, own, way, at, close } = await this.#entry();
    const funnel = what === "internet" ? { funnel: close } : {};
    if (!own || (what === "internet" && at.includes(String(this.#cfg.port)))) return { gone: false, ...funnel };
    const off = ["serve", `--${way}=${this.#cfg.port}`, "off"];
    const r = await this.#run(off).catch(() => null);
    return r?.code === 0 ? { gone: true, ...funnel } : { gone: false, kept: `tailscale ${off.join(" ")}`, ...funnel };
  }
}
