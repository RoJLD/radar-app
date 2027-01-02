// Reads one HEIC photo and answers its pixels (web/heic.js asks, and ends this worker after). libheif is served as its
// package gives it (src/node/server.ts): the build in plain JavaScript, since the page's policy allows no WebAssembly.
self.importScripts('/heif/libheif.js');

self.onmessage = async (event) => {
  try {
    const lib = await self.libheif();
    const images = new lib.HeifDecoder().decode(event.data);
    const image = images.find((i) => i.is_primary()) || images[0];
    if (!image) throw new Error('no image');
    const width = image.get_width();
    const height = image.get_height();
    const data = new Uint8ClampedArray(width * height * 4);
    await new Promise((done, failed) => image.display({ data, width, height }, (shown) => (shown ? done() : failed(new Error('not read')))));
    self.postMessage({ data, width, height }, [data.buffer]);
  } catch (e) {
    self.postMessage({ error: String((e && e.message) || e) });
  }
};
