// A photo the user publishes: a JPEG the page made smaller. Whatever sent it, what is kept here is checked again and
// holds the image alone: where and when it was taken, the camera, a thumbnail, a comment are left out. Pure.
import { InputError } from "./model.ts";

export const MAX_SIDE = 2048;
/** In base 64 it stays under the 2 MB a value may have on D1. */
export const MAX_BYTES = 1_400_000;

export interface Photo {
  /** The JPEG in base 64. */
  data: string;
  width: number;
  height: number;
}

const bad = (why: string): never => {
  throw new InputError("photo", `photo ${why}`);
};

/** The segments that hold the frame's size: every SOFn, which DHT (C4), JPG (C8) and DAC (CC) are not. */
const isFrame = (m: number): boolean => m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc;
/** What tells of the image and is not it: the APPn (Exif, XMP…) but Adobe's, which says how the colours are kept; and the comments. */
const isNote = (m: number): boolean => (m >= 0xe0 && m <= 0xef && m !== 0xee) || m === 0xfe;

/** The JPEG without its notes nor what follows its end, and its size. */
export function bareJpeg(b: Uint8Array): { bytes: Uint8Array; width: number; height: number } {
  if (b[0] !== 0xff || b[1] !== 0xd8) bad("must be a JPEG");
  const kept: Uint8Array[] = [b.subarray(0, 2)];
  let size: { width: number; height: number } | null = null;
  let scanned = false;
  let at = 2;
  for (;;) {
    if (b[at] !== 0xff) bad("is a broken JPEG");
    while (b[at + 1] === 0xff) at++; // fill bytes
    const marker = b[at + 1] ?? bad("is a broken JPEG");
    if (marker === 0xd9) break;
    const length = ((b[at + 2] ?? 0) << 8) | (b[at + 3] ?? 0);
    let end = at + 2 + length;
    if (length < 2 || end > b.length) bad("is a broken JPEG");
    if (isFrame(marker)) {
      if (size || length < 8) bad("is a broken JPEG");
      size = { height: (b[at + 5]! << 8) | b[at + 6]!, width: (b[at + 7]! << 8) | b[at + 8]! };
    }
    if (marker === 0xda) {
      scanned = true;
      // the image's own bytes, up to the next marker: FF00 is a byte of it, FFD0 to FFD7 a restart
      while (end < b.length && !(b[end] === 0xff && b[end + 1] !== 0 && !(b[end + 1]! >= 0xd0 && b[end + 1]! <= 0xd7))) end++;
    }
    if (!isNote(marker)) kept.push(b.subarray(at, end));
    at = end;
  }
  if (!size || !scanned || !size.width || !size.height) return bad("is a broken JPEG");
  kept.push(Uint8Array.of(0xff, 0xd9));
  const bytes = new Uint8Array(kept.reduce((n, k) => n + k.length, 0));
  let to = 0;
  for (const k of kept) {
    bytes.set(k, to);
    to += k.length;
  }
  return { bytes, ...size };
}

export const bytesOf = (base64: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));

function base64Of(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** A photo as the page sends it, in base 64. */
export function parsePhoto(v: unknown): Photo {
  if (typeof v !== "string" || !v || !/^[A-Za-z0-9+/]+={0,2}$/.test(v) || v.length % 4) return bad("must be a JPEG in base 64");
  if (v.length > Math.ceil(MAX_BYTES / 3) * 4) bad(`is larger than ${MAX_BYTES} bytes`);
  const { bytes, width, height } = bareJpeg(bytesOf(v));
  if (Math.max(width, height) > MAX_SIDE) bad(`is larger than ${MAX_SIDE} pixels`);
  return { data: base64Of(bytes), width, height };
}
