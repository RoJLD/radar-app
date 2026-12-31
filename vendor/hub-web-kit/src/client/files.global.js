// @ts-nocheck
/* @hub/web-kit, client/files.js (hub kit/web/scripts/page-bundle.mjs): generated, fix the kit instead. */
var HubFiles = (() => {
  var __defProp = Object.defineProperty;
  var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
  var __getOwnPropNames = Object.getOwnPropertyNames;
  var __hasOwnProp = Object.prototype.hasOwnProperty;
  var __export = (target, all) => {
    for (var name in all)
      __defProp(target, name, { get: all[name], enumerable: true });
  };
  var __copyProps = (to, from, except, desc) => {
    if (from && typeof from === "object" || typeof from === "function") {
      for (let key of __getOwnPropNames(from))
        if (!__hasOwnProp.call(to, key) && key !== except)
          __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
    }
    return to;
  };
  var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

  // <stdin>
  var stdin_exports = {};
  __export(stdin_exports, {
    FilesError: () => FilesError,
    PictureError: () => PictureError,
    artifactFiles: () => artifactFiles,
    createFiles: () => createFiles,
    memoryFiles: () => memoryFiles,
    refsIn: () => refsIn,
    smallPicture: () => smallPicture
  });

  // files.js
  var BY_END = {
    csv: "text/csv",
    md: "text/markdown",
    json: "application/json",
    txt: "text/plain",
    gpx: "application/gpx+xml",
    kml: "application/vnd.google-earth.kml+xml",
    pdf: "application/pdf",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    png: "image/png",
    webp: "image/webp",
    gif: "image/gif",
    heic: "image/heic",
    heif: "image/heif",
    mp3: "audio/mpeg",
    m4a: "audio/mp4",
    wav: "audio/wav",
    ogg: "audio/ogg",
    mp4: "video/mp4",
    webm: "video/webm",
    mov: "video/quicktime"
  };
  function typeOf(file, name) {
    const said = String(file.type || "").split(";")[0]?.trim().toLowerCase() ?? "";
    const end = BY_END[/\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? ""];
    if (end && (!said || said === "application/octet-stream" || end.startsWith("text/"))) return end;
    return said || "application/octet-stream";
  }
  function refsIn(value) {
    if (!value || typeof value !== "object") return [];
    const v = (
      /** @type {any} */
      value
    );
    if (typeof v.id === "string" && typeof v.name === "string" && typeof v.type === "string" && v.type.includes("/") && typeof v.bytes === "number") return [v];
    return Object.values(v).flatMap(refsIn);
  }
  var LEFT = "hubkit:files-left";
  var FilesError = class extends Error {
    /** @param {string} why @param {number | string} [code] */
    constructor(why, code = 0) {
      super(why);
      this.name = "FilesError";
      this.code = code;
    }
  };
  function createFiles({ places, records: beside, window = globalThis, fetch = (at, init) => globalThis.fetch(at, init) }) {
    let store = null;
    try {
      store = window.localStorage ?? null;
    } catch {
    }
    const leftBy = () => {
      try {
        return JSON.parse(store?.getItem(LEFT) ?? "{}") ?? {};
      } catch {
        return {};
      }
    };
    let place = null;
    let reader = null;
    const leaving = /* @__PURE__ */ new Map();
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
    const drawn2 = /* @__PURE__ */ new Set();
    const redrawOnce = (redraw) => {
      if (!redraw || drawn2.has(redraw)) return;
      drawn2.add(redraw);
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
      return (
        /** @type {NonNullable<FilesPlace["ask"]>} */
        p.ask
      );
    };
    return {
      /** Known once the places have answered: whether files can be added here. */
      ready: ready.then(() => !!place),
      /** Where the page's files are: "app", "artifact", "memory" (gone with the page), or null. */
      where: () => place?.name ?? null,
      /** Keeps a file; what it answers goes in a record. @param {Blob} file @param {{ name?: string }} [options] @returns {Promise<FileRef>} */
      async add(file, { name = (
        /** @type {any} */
        file.name || "fichier"
      ) } = {}) {
        return (await there()).add(file, name, typeOf(file, name));
      },
      /** Its address, for an image, a sound or a link, also where files can only be read; "" before `ready`. @param {{ id: string }} ref @param {{ download?: boolean }} [options] */
      url: (ref, { download = false } = {}) => reader ? reader.url(ref, { download }) : "",
      /** What it holds, to export or retouch it. @param {{ id: string }} ref @returns {Promise<Blob>} */
      async blob(ref) {
        await ready;
        const p = reader ?? await there();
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
      async remove(ref, { afterMs = 6e4 } = {}) {
        const p = await there();
        if (p.restore) {
          await p.remove(ref);
          return { undo: () => (
            /** @type {NonNullable<FilesPlace["restore"]>} */
            p.restore(ref)
          ) };
        }
        const stay = async () => {
          clearTimeout(leaving.get(ref.id));
          leaving.delete(ref.id);
        };
        await stay();
        leaving.set(ref.id, setTimeout(() => void (leaving.delete(ref.id), p.remove(ref).catch(() => void 0)), afterMs));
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
        let named = null;
        redrawOnce(records.redraw);
        return records.subscribe(() => {
          const { state, replacing } = records.status();
          if (replacing || named === null && state !== "saved" && state !== "saving") return;
          const { lists } = records.dump();
          const now = new Map([...refsIn(lists), ...also?.(lists) ?? []].map((r) => [r.id, r]));
          const before = named ?? now;
          named = now;
          const gone = [...before].filter(([id]) => !now.has(id)).map(([, ref]) => ref);
          const back = [...now].filter(([id]) => !before.has(id)).map(([, ref]) => ref);
          void there().then((p) => {
            if (p.restore) {
              for (const ref of gone) p.remove(ref).catch(() => void 0);
              for (const ref of back) p.restore(ref).catch(() => void 0);
              return;
            }
            const left = leftBy();
            for (const ref of gone) left[ref.id] = Date.now();
            for (const id of Object.keys(left)) {
              if (now.has(id)) delete left[id];
              else if (before === now && Date.now() - (left[id] ?? 0) > 864e5) {
                delete left[id];
                p.remove({ id }).catch(() => void 0);
              }
            }
            try {
              store?.setItem(LEFT, JSON.stringify(left));
            } catch {
            }
          }).catch(() => void 0);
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
        const failed = [];
        for (; ; ) {
          const step = await ask("/move", { skip: failed.map((f) => f.id) });
          moved += step.moved;
          failed.push(...step.failed);
          progress?.(moved + failed.length, moved + failed.length + step.left);
          if (!step.left || !(step.moved + step.failed.length)) return { moved, failed };
        }
      }
    };
  }
  function memoryFiles() {
    const kept = /* @__PURE__ */ new Map();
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
      remove: async () => void 0,
      restore: async () => void 0
    };
  }
  var SAID = {
    too_large: "Ce fichier est trop gros pour un artefact (32 Mo, 2 Mo pour un SVG).",
    quota_or_state: "La place de cet artefact est pleine.",
    rate_limited: "Trop de fichiers d'un coup : réessayez dans un moment.",
    not_uploader: "Seule la personne qui a ajouté ce fichier peut le supprimer."
  };
  function artifactFiles({ claude = (
    /** @type {any} */
    globalThis.claude
  ) } = {}) {
    let assets = null;
    const said = async (work) => {
      try {
        return await work();
      } catch (error) {
        const e = (
          /** @type {any} */
          error
        );
        throw new FilesError(SAID[e?.code] || e?.code === "unsupported_type" && e.message || `L'artefact n'a pas gardé le fichier : ${e?.message ?? e}`, e?.code);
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
      add: (file, name, type) => said(async () => {
        const send = () => assets.upload(file, { type });
        const kept = await send().catch(async (e) => {
          if (e?.code !== "store_unavailable") throw e;
          await new Promise((resolve) => setTimeout(resolve, 500 + Math.random() * 500));
          return send();
        });
        return { id: kept.id, name, type: kept.contentType, bytes: kept.sizeBytes };
      }),
      url: ({ id }) => `/_blob/${encodeURIComponent(id)}`,
      remove: ({ id }) => said(async () => void await assets.delete(id))
    };
  }

  // pictures.js
  function fitted(width, height, side) {
    const k = Math.min(1, side / Math.max(width, height));
    return { width: Math.max(1, Math.round(width * k)), height: Math.max(1, Math.round(height * k)) };
  }
  var PictureError = class extends Error {
    /** @param {"unread" | "heavy" | "failed"} code @param {string} name */
    constructor(code, name) {
      super({
        unread: `« ${name} » ne s’ouvre pas ici. Un JPEG ou un PNG conviendra.`,
        heavy: `« ${name} » reste trop lourde, même réduite.`,
        failed: `« ${name} » n’a pas pu être préparée.`
      }[code]);
      this.name = "PictureError";
      this.code = code;
    }
  };
  var STEPS = [[1, 1], [1, 0.8], [0.75, 0.75], [0.5, 0.6]];
  async function smallPicture(file, { side = 1600, quality = 0.82, most = Infinity, window = globalThis } = {}) {
    const name = String(
      /** @type {any} */
      file.name || "photo.jpg"
    );
    const open = async (...how) => window.createImageBitmap(file, ...how);
    const image = await open({ imageOrientation: "from-image" }).catch(() => open()).catch(() => {
      throw new PictureError("unread", name);
    });
    try {
      for (const [ofSide, ofQuality] of STEPS) {
        const blob = await drawn(window, image, fitted(image.width, image.height, side * ofSide), quality * ofQuality);
        if (!blob) throw new PictureError("failed", name);
        if (blob.size <= most) return new window.File([blob], `${name.replace(/(.)\.[a-z][a-z0-9]{1,4}$/i, "$1")}.jpg`, { type: "image/jpeg" });
      }
      throw new PictureError("heavy", name);
    } finally {
      image.close();
    }
  }
  function drawn(window, image, size, quality) {
    const canvas = Object.assign(window.document.createElement("canvas"), size);
    const pen = canvas.getContext("2d");
    if (!pen) return Promise.resolve(null);
    pen.fillStyle = "#fff";
    pen.fillRect(0, 0, size.width, size.height);
    pen.drawImage(image, 0, 0, size.width, size.height);
    return new Promise((done) => canvas.toBlob(done, "image/jpeg", quality));
  }
  return __toCommonJS(stdin_exports);
})();
