// A photo made small before it leaves the device: a phone's photo weighs several megabytes and says where it was taken.
// A browser module, plain JavaScript with its types in JSDoc, served as it is by the web template at /kit
// (`import { smallPicture } from "/kit/pictures.js"`).
//
//   const photo = await smallPicture(input.files[0]);        // a JPEG file, 1600 pixels at most on its longest side
//   const scan = await files.add(photo);                     // files: ./files.js
//
// The photo is drawn again, so the new file holds its pixels alone: not its position nor the phone's name.
// It keeps the photo's own name, which often says the date: `files.add(photo, { name })` gives another.
// Upright, as the phone meant it. Drawn without an address of its own: a page whose policy refuses blob: can use it.

/** The size a picture is kept at: its longest side at most `side`, never enlarged. @param {number} width @param {number} height @param {number} side */
export function fitted(width, height, side) {
  const k = Math.min(1, side / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * k)), height: Math.max(1, Math.round(height * k)) };
}

/** Why a photo could not be made small: `unread` (this browser does not open it, a HEIC often), `heavy` (it never went under `most`), `failed`. */
export class PictureError extends Error {
  /** @param {"unread" | "heavy" | "failed"} code @param {string} name */
  constructor(code, name) {
    super({
      unread: `« ${name} » ne s’ouvre pas ici. Un JPEG ou un PNG conviendra.`,
      heavy: `« ${name} » reste trop lourde, même réduite.`,
      failed: `« ${name} » n’a pas pu être préparée.`,
    }[code]);
    this.name = "PictureError";
    this.code = code;
  }
}

/** What is tried in turn to go under `most`: a share of `side`, a share of `quality`. @type {readonly (readonly [number, number])[]} */
const STEPS = [[1, 1], [1, 0.8], [0.75, 0.75], [0.5, 0.6]];

/**
 * A small JPEG of a photo. The file given is never changed, and a small one is drawn again too: that is what takes its position off.
 * @param {Blob} file a File keeps its name, its ending changed to .jpg
 * @param {{ side?: number, quality?: number, most?: number, window?: any }} [options] `side`: the longest side, in pixels.
 *   `quality`: a JPEG's, from 0 to 1. `most`: the bytes it must not pass; smaller and coarser are tried until it does not.
 * @returns {Promise<File>}
 */
export async function smallPicture(file, { side = 1600, quality = 0.82, most = Infinity, window = globalThis } = {}) {
  const name = String(/** @type {any} */ (file).name || "photo.jpg");
  /** @param {...any} how A browser without createImageBitmap is refused like a photo it cannot open. */
  const open = async (...how) => window.createImageBitmap(file, ...how);
  // An older browser refuses the word « from-image » and turns the photo upright by itself, or does not.
  const image = await open({ imageOrientation: "from-image" })
    .catch(() => open())
    .catch(() => { throw new PictureError("unread", name); });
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

/** @param {any} window @param {any} image @param {{ width: number, height: number }} size @param {number} quality @returns {Promise<Blob | null>} */
function drawn(window, image, size, quality) {
  const canvas = Object.assign(window.document.createElement("canvas"), size);
  const pen = canvas.getContext("2d");
  if (!pen) return Promise.resolve(null);
  // A JPEG has no transparency: white, like paper, where it would be black.
  pen.fillStyle = "#fff";
  pen.fillRect(0, 0, size.width, size.height);
  pen.drawImage(image, 0, 0, size.width, size.height);
  return new Promise((done) => canvas.toBlob(done, "image/jpeg", quality));
}
