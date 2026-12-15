import '../page/shared/icon-colors.js';
import { readFile } from 'node:fs/promises';

// A short-lived worker owns decoded pixels and WebAssembly memory.
globalThis.ImageData ??= class ImageData {
  constructor(data, width, height) { Object.assign(this, { data, width, height }); }
};
const codecs = new Map();
async function decoder(mime) {
  if (!codecs.has(mime)) {
    const kind = mime.split('/')[1];
    const root = new URL(`./vendor/icon-codecs/${kind}/`, import.meta.url);
    const files = { png: 'codec/pkg/squoosh_png_bg.wasm', jpeg: 'codec/dec/mozjpeg_dec.wasm', webp: 'codec/dec/webp_dec.wasm' };
    const codec = await import(new URL('decode.js', root).href);
    const wasm = await readFile(new URL(files[kind], root));
    await codec.init(await WebAssembly.compile(wasm));
    codecs.set(mime, codec.default);
  }
  return codecs.get(mime);
}
self.onmessage = async ({ data: assets }) => {
  const colors = [];
  for (const { mime, bytes } of assets) {
    try {
      const decode = await decoder(mime);
      const pixels = await decode(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
      colors.push(vaneIconColors.dominant(pixels));
    } catch { colors.push(null); }
  }
  self.postMessage(colors);
};
