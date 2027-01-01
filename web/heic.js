// An iPhone's photo (HEIC), for a browser that cannot read it: most of them, Safari apart. libheif reads it on this
// device, in a worker of its own (web/heic-worker.js), so the page does not freeze; its 3 MB are fetched only then.

// The brands of a still image coded in HEVC; `mif1` and `msf1` say HEIF alone, which AVIF files say too.
const BRANDS = ['heic', 'heix', 'heim', 'heis', 'hevc', 'hevx', 'mif1', 'msf1'];
const WAIT_MS = 90_000;

const text = (bytes, from, to) => String.fromCharCode(...bytes.subarray(from, to));

/** Whether a file's first bytes say HEIC, whatever its name or the type the system gives it. */
export function isHeic(bytes) {
  return text(bytes, 4, 8) === 'ftyp' && BRANDS.includes(text(bytes, 8, 12));
}

/** The colours the pixels are in: an iPhone writes Display P3, named in its profile (in UTF-16). */
export function colorsOf(bytes) {
  return new TextDecoder('utf-16be').decode(bytes).includes('Display P3') || new TextDecoder('utf-16be').decode(bytes.subarray(1)).includes('Display P3')
    ? 'display-p3'
    : 'srgb';
}

/** The photo's pixels, turned upright; throws when the file is not a photo libheif reads. */
export async function heicPixels(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const colorSpace = colorsOf(bytes.subarray(0, 65_536));
  const worker = new window.Worker('/heic-worker.js');
  let timer;
  try {
    const { data, width, height } = await new Promise((done, failed) => {
      timer = setTimeout(() => failed(new Error('too long')), WAIT_MS);
      worker.onmessage = (e) => (e.data.error ? failed(new Error(e.data.error)) : done(e.data));
      worker.onerror = () => failed(new Error('no decoder'));
      worker.postMessage(bytes, [bytes.buffer]);
    });
    return new window.ImageData(data, width, height, { colorSpace });
  } finally {
    clearTimeout(timer);
    worker.terminate();
  }
}
