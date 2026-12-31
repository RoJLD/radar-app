// The page's files (ADR-2026-12-25-kit-files): a scan, a plan, a sound, a photo beside a record. A browser module,
// plain JavaScript with its types in JSDoc, served as it is by the web template at /kit
// (`import { appFiles, artifactFiles, createFiles } from "/kit/files.js"`).
//
//   const files = createFiles({ places: [artifactFiles(), appFiles()] });
//   const scan = await files.add(input.files[0]);            // { id, name, type, bytes }: kept in the record
//   records.put("papers", { ...paper, scan }, { label: "Scan ajouté" });
//   image.src = files.url(scan);
//
// Where they go is not the page's business: in the app it is a setting (`files.setting()`), in an artifact its own storage.
// Everything here is in clear: not for what an app keeps in its vault.

/** A file as a record keeps it. @typedef {{ id: string, name: string, type: string, bytes: number }} FileRef */

/**
 * @typedef {{
 *   name: string,
 *   open(): Promise<boolean>,
 *   add(file: Blob, name: string, type: string): Promise<FileRef>,
 *   url(ref: { id: string }, how: { download: boolean }): string,
 *   remove(ref: { id: string }): Promise<void>,
 *   restore?(ref: { id: string }): Promise<void>,
 *   blob?(ref: { id: string }): Promise<Blob>,
 *   reads?(): boolean,
 *   ask?(at: string, body?: object): Promise<any>,
 * }} FilesPlace
 */

/** The types a browser leaves empty, or names after an old habit, by the file's ending. @type {Record<string, string>} */
const BY_END = {
  csv: "text/csv", md: "text/markdown", json: "application/json", txt: "text/plain", gpx: "application/gpx+xml", kml: "application/vnd.google-earth.kml+xml",
  pdf: "application/pdf", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", gif: "image/gif", heic: "image/heic", heif: "image/heif",
  mp3: "audio/mpeg", m4a: "audio/mp4", wav: "audio/wav", ogg: "audio/ogg", mp4: "video/mp4", webm: "video/webm", mov: "video/quicktime",
};

/** A file's type: the browser's word without its parameters, else what its name says. @param {Blob} file @param {string} name */
export function typeOf(file, name) {
  const said = String(file.type || "").split(";")[0]?.trim().toLowerCase() ?? "";
  const end = BY_END[/\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? ""];
  if (end && (!said || said === "application/octet-stream" || end.startsWith("text/"))) return end;
  return said || "application/octet-stream";
}

/** The files a value names, however deep: what `add` answered, kept as it is. @param {unknown} value @returns {FileRef[]} */
export function refsIn(value) {
  if (!value || typeof value !== "object") return [];
  const v = /** @type {any} */ (value);
  if (typeof v.id === "string" && typeof v.name === "string" && typeof v.type === "string" && v.type.includes("/") && typeof v.bytes === "number") return [v];
  return Object.values(v).flatMap(refsIn);
}

const LEFT = "hubkit:files-left";

/** Why a file was not kept, or a place not reached, in the person's words. */
export class FilesError extends Error {
  /** @param {string} why @param {number | string} [code] */
  constructor(why, code = 0) {
    super(why);
    this.name = "FilesError";
    this.code = code;
  }
}

/**
 * The files of a page. The first place this page has is taken; with none, `add` says that nothing can be kept here.
 * With `records`, the files live as long as the records do: in memory when the records are (a preview, a private window),
 * and never in memory beside records that are kept, which would name files that are gone. Their listeners are told again
 * once the files have an address: a page drawn before shows its images without doing anything.
 * @param {{ places: readonly FilesPlace[], records?: { ready: Promise<unknown>, status(): { keeps: boolean }, redraw?: () => void }, window?: any, fetch?: typeof globalThis.fetch }} options
 */
export function createFiles({ places, records: beside, window = globalThis, fetch = (at, init) => globalThis.fetch(at, init) }) {
  /** This browser's storage, where a sandboxed page has none. @type {Storage | null} */
  let store = null;
  try {
    store = window.localStorage ?? null;
  } catch {
    // (it throws as soon as it is named)
  }
  /** The files no record named any more, and when. @returns {Record<string, number>} */
  const leftBy = () => {
    try {
      return JSON.parse(store?.getItem(LEFT) ?? "{}") ?? {};
    } catch {
      return {};
    }
  };
  /** @type {FilesPlace | null} */
  let place = null;
  /** Where the files are read from: `place`, or one that shows them to a person who may not add any. @type {FilesPlace | null} */
  let reader = null;
  /** The removals to come, where nothing brings a file back. @type {Map<string, ReturnType<typeof setTimeout>>} */
  const leaving = new Map();
  const ready = (async () => {
    let fit = places;
    if (beside) {
      const kept = await beside.ready.then(() => beside.status().keeps, () => null);
      if (kept === null) return;
      const memory = places.filter((p) => p.name === "memory");
      fit = kept ? places.filter((p) => p.name !== "memory") : memory.length ? memory : [memoryFiles()];
    }
    for (const candidate of fit) {
      if (await candidate.open().catch(() => false)) {
        place = reader = candidate;
        return;
      }
      if (candidate.reads?.()) reader ??= candidate;
    }
  })();
  // (one word per records, even given here and followed)
  /** @type {Set<() => void>} */
  const drawn = new Set();
  /** @param {(() => void) | undefined} redraw */
  const redrawOnce = (redraw) => {
    if (!redraw || drawn.has(redraw)) return;
    drawn.add(redraw);
    void ready.then(() => reader && redraw());
  };
  redrawOnce(beside?.redraw);
  const there = async () => {
    await ready;
    if (!place) throw new FilesError("Aucun fichier ne peut être gardé dans cette vue.", "nowhere");
    return place;
  };
  const setting = async () => {
    const p = await there();
    if (!p.ask) throw new FilesError("L'emplacement ne se choisit pas dans cette vue.", "nowhere");
    return /** @type {NonNullable<FilesPlace["ask"]>} */ (p.ask);
  };

  return {
    /** Known once the places have answered: whether files can be added here. */
    ready: ready.then(() => !!place),
    /** Where the page's files are: "app", "artifact", "memory" (gone with the page), or null. */
    where: () => place?.name ?? null,

    /** Keeps a file; what it answers goes in a record. @param {Blob} file @param {{ name?: string }} [options] @returns {Promise<FileRef>} */
    async add(file, { name = /** @type {any} */ (file).name || "fichier" } = {}) {
      return (await there()).add(file, name, typeOf(file, name));
    },

    /** Its address, for an image, a sound or a link, also where files can only be read; "" before `ready`. @param {{ id: string }} ref @param {{ download?: boolean }} [options] */
    url: (ref, { download = false } = {}) => (reader ? reader.url(ref, { download }) : ""),

    /** What it holds, to export or retouch it. @param {{ id: string }} ref @returns {Promise<Blob>} */
    async blob(ref) {
      await ready;
      const p = reader ?? (await there());
      if (p.blob) return p.blob(ref);
      const res = await fetch(p.url(ref, { download: false }), { credentials: "same-origin" }).catch(() => null);
      if (!res) throw new FilesError("Ce fichier ne peut pas être lu pour le moment.", "offline");
      if (!res.ok) throw new FilesError(res.status === 404 ? "Ce fichier n'est plus là." : `Ce fichier n'a pas pu être lu (${res.status}).`, res.status);
      return res.blob();
    },

    /**
     * Removes a file whose record no longer names it. `undo` brings it back: for 30 days in the app; in an artifact the
     * file goes only after `afterMs`, since nothing there brings it back.
     * @param {{ id: string }} ref @param {{ afterMs?: number }} [options]
     */
    async remove(ref, { afterMs = 60_000 } = {}) {
      const p = await there();
      if (p.restore) {
        await p.remove(ref);
        return { undo: () => /** @type {NonNullable<FilesPlace["restore"]>} */ (p.restore)(ref) };
      }
      const stay = async () => {
        clearTimeout(leaving.get(ref.id));
        leaving.delete(ref.id);
      };
      await stay();
      leaving.set(ref.id, setTimeout(() => void (leaving.delete(ref.id), p.remove(ref).catch(() => undefined)), afterMs));
      return { undo: stay };
    },

    /**
     * Removes by itself a file that no record names any more, and brings it back when one names it again: an undo, a redo,
     * a whole copy put in place. In an artifact, where nothing brings a file back, it goes at an opening of the page on
     * this device a day later at least, still named by no record.
     * `also`: the files the records name in another way than `add`'s answer (a bare id, from before), so that these
     * are followed too.
     * @param {{ subscribe(listener: () => void): () => void, status(): { state: string, replacing?: unknown }, dump(): { lists: Record<string, readonly any[]> }, redraw?: () => void }} records
     * @param {{ also?: (lists: Record<string, readonly any[]>) => readonly { id: string }[] }} [options]
     * @returns {() => void} stops it
     */
    follow(records, { also } = {}) {
      /** @type {Map<string, { id: string }> | null} */
      let named = null;
      redrawOnce(records.redraw);
      return records.subscribe(() => {
        const { state, replacing } = records.status();
        if (replacing || (named === null && state !== "saved" && state !== "saving")) return;
        const { lists } = records.dump();
        const now = new Map([...refsIn(lists), ...(also?.(lists) ?? [])].map((r) => [r.id, r]));
        const before = named ?? now;
        named = now;
        const gone = [...before].filter(([id]) => !now.has(id)).map(([, ref]) => ref);
        const back = [...now].filter(([id]) => !before.has(id)).map(([, ref]) => ref);
        void there().then((p) => {
          if (p.restore) {
            for (const ref of gone) p.remove(ref).catch(() => undefined);
            for (const ref of back) p.restore(ref).catch(() => undefined);
            return;
          }
          const left = leftBy();
          for (const ref of gone) left[ref.id] = Date.now();
          for (const id of Object.keys(left)) {
            if (now.has(id)) delete left[id];
            else if (before === now && Date.now() - (left[id] ?? 0) > 86400_000) {
              delete left[id];
              p.remove({ id }).catch(() => undefined);
            }
          }
          try {
            store?.setItem(LEFT, JSON.stringify(left));
          } catch {
            // Not kept: the file stays, named by nothing, which loses nothing.
          }
        }).catch(() => undefined);
      });
    },

    /** The setting, in the app: its places, which are ready, what each holds, what was chosen, how many files are elsewhere. */
    setting: async () => (await setting())(""),
    /** Chooses where the next files go; `images` null: with the others; `everywhere`: for the apps of this PC that chose nothing too. @param {{ files: string, images?: string | null, everywhere?: boolean }} choice */
    choose: async ({ files, images = null, everywhere = false }) => (await setting())("/choice", { files, images, everywhere }),
    /** Names the folder common to the apps of this PC. @param {string} folder */
    folder: async (folder) => (await setting())("/folder", { folder }),
    /** Links Immich for the apps of this PC: its address and a key made there, tried before it is kept. @param {string} url @param {string} key */
    linkImmich: async (url, key) => (await setting())("/immich", { url, key }),
    /** Forgets it, once this app has no file left there. */
    unlinkImmich: async () => (await setting())("/immich", { unlink: true }),
    /** Goes back to the hub's general choice. */
    reset: async () => (await setting())("/choice", { reset: true }),

    /**
     * Moves the files kept elsewhere to where the choice says. A failure leaves the file where it was, and is said.
     * @param {(done: number, total: number) => void} [progress]
     * @returns {Promise<{ moved: number, failed: { id: string, name: string, why: string }[] }>}
     */
    async move(progress) {
      const ask = await setting();
      let moved = 0;
      /** @type {{ id: string, name: string, why: string }[]} */
      const failed = [];
      for (;;) {
        const step = await ask("/move", { skip: failed.map((f) => f.id) });
        moved += step.moved;
        failed.push(...step.failed);
        progress?.(moved + failed.length, moved + failed.length + step.left);
        if (!step.left || !(step.moved + step.failed.length)) return { moved, failed };
      }
    },
  };
}

/**
 * The app's server (@hub/web-kit/files' routes).
 * @param {{ path?: string, window?: any, fetch?: typeof globalThis.fetch }} [options]
 * @returns {FilesPlace}
 */
export function appFiles({ path = "/api/files", window = globalThis, fetch = globalThis.fetch.bind(globalThis) } = {}) {
  /** @param {string} at @param {RequestInit} init */
  async function call(at, init) {
    let res;
    try {
      res = await fetch(path + at, { credentials: "same-origin", ...init });
    } catch {
      throw new FilesError("Le serveur de l'app ne répond pas : le fichier n'est pas gardé hors ligne.", "offline");
    }
    const answer = await res.json().catch(() => null);
    if (!res.ok || !answer) throw new FilesError(answer?.why ?? (res.status === 413 ? "Ce fichier est trop gros." : `Le serveur a répondu ${res.status}.`), res.status);
    return answer;
  }
  /** @param {string} at @param {object} [body] */
  const ask = (at, body) => call(at, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {});
  return {
    name: "app",
    open: async () => typeof window.claude?.use !== "function" && /^https?:$/.test(window.location?.protocol ?? ""),
    add: (file, name, type) => call("", { method: "POST", headers: { "content-type": type, "x-file-name": encodeURIComponent(name) }, body: file }),
    url: ({ id }, { download }) => `${path}/${encodeURIComponent(id)}${download ? "?download" : ""}`,
    remove: async ({ id }) => void (await ask(`/${encodeURIComponent(id)}/remove`, {})),
    restore: async ({ id }) => void (await ask(`/${encodeURIComponent(id)}/restore`, {})),
    ask,
  };
}

/**
 * Files that live as long as the page: a preview, a try without storage. The pair of the records' `memoryPlace`; given last,
 * or left to `createFiles({ records })`.
 * @returns {FilesPlace}
 */
export function memoryFiles() {
  /** @type {Map<string, { file: Blob, url: string }>} */
  const kept = new Map();
  return {
    name: "memory",
    open: async () => true,
    async add(file, name, type) {
      const id = `memory-${Date.now().toString(36)}-${kept.size}`, copy = file.slice(0, file.size, type);
      kept.set(id, { file: copy, url: URL.createObjectURL(copy) });
      return { id, name, type, bytes: file.size };
    },
    url: ({ id }) => kept.get(id)?.url ?? "",
    async blob({ id }) {
      const it = kept.get(id);
      if (!it) throw new FilesError("Ce fichier n'est plus là.", 404);
      return it.file;
    },
    // Nothing goes before the page does, so that an undo finds the file.
    remove: async () => undefined,
    restore: async () => undefined,
  };
}

/** What the artifact's storage answers, in the person's words. @type {Record<string, string>} */
const SAID = {
  too_large: "Ce fichier est trop gros pour un artefact (32 Mo, 2 Mo pour un SVG).",
  quota_or_state: "La place de cet artefact est pleine.",
  rate_limited: "Trop de fichiers d'un coup : réessayez dans un moment.",
  not_uploader: "Seule la personne qui a ajouté ce fichier peut le supprimer.",
};

/**
 * The artifact's own storage (capability `assets`): only those who may edit the artifact add files, unless it declares more.
 * It takes no HEIC photo and no sound: the page says so before the person looks for why.
 * @param {{ claude?: { use(name: string): Promise<any> } | undefined }} [options]
 * @returns {FilesPlace}
 */
export function artifactFiles({ claude = /** @type {any} */ (globalThis).claude } = {}) {
  /** @type {any} */
  let assets = null;
  /** @template T @param {() => Promise<T>} work @returns {Promise<T>} */
  const said = async (work) => {
    try {
      return await work();
    } catch (error) {
      const e = /** @type {any} */ (error);
      throw new FilesError(SAID[e?.code] || (e?.code === "unsupported_type" && e.message) || `L'artefact n'a pas gardé le fichier : ${e?.message ?? e}`, e?.code);
    }
  };
  return {
    name: "artifact",
    async open() {
      if (typeof claude?.use !== "function") return false;
      assets = await claude.use("assets");
      return !!assets;
    },
    // Its readers get no `assets`, and see the files all the same.
    reads: () => typeof claude?.use === "function",
    add: (file, name, type) =>
      said(async () => {
        const send = () => assets.upload(file, { type });
        const kept = await send().catch(async (/** @type {any} */ e) => {
          if (e?.code !== "store_unavailable") throw e;
          await new Promise((resolve) => setTimeout(resolve, 500 + Math.random() * 500));
          return send();
        });
        return { id: kept.id, name, type: kept.contentType, bytes: kept.sizeBytes };
      }),
    url: ({ id }) => `/_blob/${encodeURIComponent(id)}`,
    remove: ({ id }) => said(async () => void (await assets.delete(id))),
  };
}
