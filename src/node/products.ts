// The followed products' files in the hub's common folder (HUB_DATA): Radar's own, written whole when it changes, and
// the one of Erreurs de prix, read only. Without HUB_DATA, Radar goes on alone.
import { dataRoot } from "@hub/web-kit/feeds";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { productsFile, readProducts, sameName, type Product } from "../core/products.ts";

export const OTHER_APP = "erreurs-de-prix";
const MAX_BYTES = 1024 * 1024;
const pathOf = (root: string, app: string) => join(root, app, "shared", "followed-products.json");

export interface SharedProducts {
  /** Writes Radar's own list, when it is not the one written last. */
  publish(): Promise<void>;
  /** The other app's products that Radar does not follow itself. */
  others(): Promise<Product[]>;
}

export function sharedProducts({ env, own, log, now = () => new Date() }: { env: Record<string, string | undefined>; own: () => Promise<Product[]>; log: (line: string) => void; now?: () => Date }): SharedProducts {
  let root: string | null = null;
  try {
    root = dataRoot(env);
  } catch (e) {
    log(`radar: the followed products are not shared: ${(e as Error).message}`);
  }
  let last: string | null = null;
  let said: string | null = null;
  const say = (why: string | null) => {
    if (why && why !== said) log(`radar: the products of ${OTHER_APP} are not read: ${why}`);
    said = why;
  };
  return {
    async publish() {
      if (!root) return;
      const path = pathOf(root, "radar");
      const products = await own();
      const text = JSON.stringify(products);
      if (text === last || (!products.length && last === null && !existsSync(path))) return;
      const draft = `${path}.${randomUUID()}.tmp`;
      try {
        mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
        writeFileSync(draft, JSON.stringify(productsFile(products, now())) + "\n", { mode: 0o600 });
        renameSync(draft, path);
        last = text;
      } catch (e) {
        rmSync(draft, { force: true });
        log(`radar: the followed products are not written: ${(e as Error).message}`);
      }
    },
    async others() {
      if (!root) return [];
      const path = pathOf(root, OTHER_APP);
      if (!existsSync(path)) return [];
      let read: Product[] | null = null;
      try {
        if (statSync(path).size <= MAX_BYTES) read = readProducts(JSON.parse(readFileSync(path, "utf8")));
        say(read ? null : "another version, or too large");
      } catch {
        say("not readable");
      }
      if (!read?.length) return [];
      const mine = await own();
      return read.filter((p) => !mine.some((m) => sameName(m.name, p.name)));
    },
  };
}
