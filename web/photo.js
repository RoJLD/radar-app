// A photo made smaller on this device before it is sent: drawn again, so nothing of the file but the image is kept.
// The server checks the same limits (src/core/photo.ts).
import { heicPixels, isHeic } from './heic.js';

const MAX_SIDE = 2048;
const MAX_BYTES = 1_400_000;
// A smaller side, then a lower quality, until it fits.
const TRIES = [[MAX_SIDE, 0.85], [MAX_SIDE, 0.7], [1600, 0.7], [1200, 0.6]];

/** The size that fits in `side`, never larger than the photo. */
export function fitted(width, height, side) {
  const k = Math.min(1, side / Math.max(width, height));
  return [Math.max(1, Math.round(width * k)), Math.max(1, Math.round(height * k))];
}

const base64 = (blob) =>
  new Promise((done, failed) => {
    const r = new window.FileReader();
    r.onload = () => done(r.result.slice(r.result.indexOf(',') + 1));
    r.onerror = () => failed(r.error);
    r.readAsDataURL(blob);
  });

/** The photo drawn upright: by the browser when it can, else an iPhone's HEIC by its own reader. */
async function imageOf(file) {
  try {
    return await window.createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch (e) {
    if (!isHeic(new Uint8Array(await file.slice(0, 12).arrayBuffer()))) throw e;
    return window.createImageBitmap(await heicPixels(file));
  }
}

/** The JPEG in base 64; throws when this device cannot read the file. */
export async function smallPhoto(file) {
  const image = await imageOf(file);
  try {
    for (const [side, quality] of TRIES) {
      const canvas = document.createElement('canvas');
      [canvas.width, canvas.height] = fitted(image.width, image.height, side);
      const g = canvas.getContext('2d');
      g.fillStyle = '#fff'; // under what a PNG leaves clear
      g.fillRect(0, 0, canvas.width, canvas.height);
      g.drawImage(image, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise((done) => canvas.toBlob(done, 'image/jpeg', quality));
      if (blob && blob.size <= MAX_BYTES) return await base64(blob);
    }
    throw new Error('too large');
  } finally {
    image.close();
  }
}
