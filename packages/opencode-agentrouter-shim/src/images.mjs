// Inline image compression, ported from agentrouter-responses-shim 2.1.0
// (src/images.mjs, MIT License, Copyright (c) 2026 stevenarai).
//
// Differences from upstream, and why:
//  * sharp is imported lazily and may be injected. novadesk installs plugin dependencies
//    without running install scripts, so a host may not have a working sharp binary.
//    A missing encoder now skips images (skipped_no_encoder) instead of failing the turn.
//  * stats are incremented defensively, so an unexpected skip reason cannot turn a
//    counter into NaN.
// Everything else - formats, pixel limit, 15s encode timeout, LRU budget, "only replace
// when smaller", alpha/EXIF retention - matches upstream 2.1.0.

import { createHash } from 'node:crypto';
import { ShimError } from './sanitize.mjs';

const record = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const MAX_IMAGE_PIXELS = 40_000_000;
const IMAGE_TIMEOUT_SECONDS = 15;
const FORMATS = new Map([['png', 'png'], ['jpeg', 'jpeg'], ['jpg', 'jpeg'], ['webp', 'webp'], ['gif', 'gif']]);

/** Default encoder loader: sharp from node_modules, resolved only when an image shows up. */
export async function defaultSharpLoader() {
  const mod = await import('sharp');
  return mod.default ?? mod;
}

function imageData(url, param) {
  const header = /^data:image\/([^;,]+);base64,/i.exec(url);
  if (!header || !FORMATS.has(header[1].toLowerCase())) return null;
  const encoded = url.slice(header[0].length);
  if (!encoded || !/^[A-Za-z0-9+/]*={0,2}$/.test(encoded) || encoded.length % 4 === 1) {
    throw new ShimError(400, 'invalid_image_data', 'An inline image contains invalid Base64 data.', param);
  }
  const bytes = Buffer.from(encoded, 'base64');
  if (bytes.toString('base64').replace(/=+$/, '') !== encoded.replace(/=+$/, '')) {
    throw new ShimError(400, 'invalid_image_data', 'An inline image contains invalid Base64 data.', param);
  }
  return { bytes, format: FORMATS.get(header[1].toLowerCase()) };
}

/** One processor per plugin instance: sequential work, bounded LRU, no disk or remote URL reads. */
export function createImageCompressor({
  imageMode = 'lossy',
  imageQuality = 90,
  imageCacheBytes = 64 * 1024 * 1024,
  sharpLoader = defaultSharpLoader,
  onEncoderFailure = () => {},
} = {}) {
  if (!['off', 'lossless', 'lossy'].includes(imageMode)) throw new Error('imageMode must be off, lossless or lossy.');
  if (!Number.isInteger(imageQuality) || imageQuality < 1 || imageQuality > 100) throw new Error('imageQuality must be an integer between 1 and 100.');
  if (!Number.isSafeInteger(imageCacheBytes) || imageCacheBytes < 0 || imageCacheBytes > 512 * 1024 * 1024) {
    throw new Error('imageCacheBytes must be an integer between 0 and 536870912.');
  }
  if (typeof sharpLoader !== 'function') throw new Error('sharpLoader must be a function returning the sharp module.');
  const cache = new Map();
  let cacheBytes = 0;
  let pending = Promise.resolve();
  let sharp = null;
  let encoderFailed = false;

  async function encoder() {
    if (sharp) return sharp;
    if (encoderFailed) return null;
    try {
      const loaded = await sharpLoader();
      if (typeof loaded !== 'function') throw new TypeError('sharp module is not callable');
      sharp = loaded;
      return sharp;
    } catch (error) {
      encoderFailed = true;
      try { onEncoderFailure(error); } catch { /* logging must never break a request */ }
      return null;
    }
  }

  function count(stats, key) {
    stats[key] = (stats[key] ?? 0) + 1;
  }

  function remember(key, result) {
    // Include the key and conservative UTF-16 string storage in the cache budget.
    const size = 2 * (key.length + (result.url?.length || 0)) + 256;
    if (size > imageCacheBytes) return;
    while (cacheBytes + size > imageCacheBytes) {
      const oldest = cache.keys().next().value;
      cacheBytes -= cache.get(oldest).size;
      cache.delete(oldest);
    }
    cache.set(key, { ...result, size });
    cacheBytes += size;
  }

  async function encode(url, param) {
    const source = imageData(url, param);
    if (!source) return { skipped: 'unsupported', cached: false };
    // WebP is already compressed: never apply another lossy generation to replayed output.
    if (source.format === 'webp') return { skipped: 'already_webp', cached: false };
    const key = createHash('sha256').update(source.bytes).digest('hex') + ':' + source.format + ':' + url.length;
    const previous = cache.get(key);
    if (previous) {
      cache.delete(key); cache.set(key, previous);
      return { ...previous, cached: true };
    }
    const sharpFn = await encoder();
    if (!sharpFn) return { skipped: 'no_encoder', cached: false };
    let result;
    try {
      const image = sharpFn(source.bytes, { limitInputPixels: MAX_IMAGE_PIXELS, failOn: 'warning' });
      const metadata = await image.metadata();
      if (metadata.format !== source.format) {
        throw new ShimError(400, 'image_format_mismatch', 'An inline image MIME type does not match its encoded format.', param);
      }
      if ((metadata.pages || 1) > 1) result = { skipped: 'animated' };
      // WebP supports 8-bit channels. A lossless conversion must not truncate 16-bit PNG samples.
      else if (imageMode === 'lossless' && metadata.depth !== 'uchar') result = { skipped: 'bit_depth' };
      else {
        // Keep dimensions and alpha. Retain EXIF/ICC so orientation and color interpretation survive.
        const bytes = await image.keepMetadata().webp({ quality: imageQuality, lossless: imageMode === 'lossless',
          effort: 4, alphaQuality: 100, exact: imageMode === 'lossless' })
          .timeout({ seconds: IMAGE_TIMEOUT_SECONDS }).toBuffer();
        const candidate = `data:image/webp;base64,${bytes.toString('base64')}`;
        result = candidate.length < url.length ? { url: candidate, skipped: null } : { skipped: 'not_smaller' };
      }
    } catch (error) {
      if (error instanceof ShimError) throw error;
      // Do not expose decoder messages or image contents, and do not silently drop bad images.
      throw new ShimError(400, 'image_compression_failed',
        'An inline image could not be converted to WebP (invalid image, pixel limit or processing timeout). Use imageMode "off" to forward it unchanged.', param);
    }
    remember(key, result);
    return { ...result, cached: false };
  }

  async function process(request, isCancelled) {
    const stats = { mode: imageMode, quality: imageQuality, images_seen: 0, images_converted: 0,
      cache_hits: 0, skipped_unsupported: 0, skipped_animated: 0, skipped_already_webp: 0,
      skipped_bit_depth: 0, skipped_not_smaller: 0, skipped_no_encoder: 0,
      input_data_url_bytes: 0, output_data_url_bytes: 0 };
    if (imageMode === 'off' || !Array.isArray(request.input)) return { body: request, changed: false, stats };
    let changed = false;

    async function parts(content, path) {
      let result = content;
      for (const [index, part] of content.entries()) {
        if (isCancelled()) throw new ShimError(400, 'request_aborted', 'The client disconnected before image conversion finished.');
        if (!record(part) || part.type !== 'input_image' || typeof part.image_url !== 'string') continue;
        stats.images_seen++;
        stats.input_data_url_bytes += Buffer.byteLength(part.image_url);
        const encoded = await encode(part.image_url, `${path}[${index}].image_url`);
        if (encoded.cached) stats.cache_hits++;
        if (encoded.url) {
          if (result === content) result = [...content];
          result[index] = { ...part, image_url: encoded.url };
          stats.images_converted++;
          changed = true;
        } else count(stats, `skipped_${encoded.skipped}`);
        stats.output_data_url_bytes += Buffer.byteLength(encoded.url || part.image_url);
      }
      return result;
    }

    let input = request.input;
    for (const [index, item] of request.input.entries()) {
      if (!record(item) || item.encrypted_content != null) continue;
      const slot = ((item.type === 'message' || (item.type == null && typeof item.role === 'string')) && Array.isArray(item.content))
        ? 'content' : (['function_call_output', 'custom_tool_call_output'].includes(item.type) && Array.isArray(item.output)) ? 'output' : null;
      if (!slot) continue;
      const content = await parts(item[slot], `input[${index}].${slot}`);
      if (content !== item[slot]) {
        if (input === request.input) input = [...request.input];
        input[index] = { ...item, [slot]: content };
      }
    }
    return { body: changed ? { ...request, input } : request, changed, stats };
  }

  return (request, { isCancelled = () => false } = {}) => {
    const task = pending.then(() => process(request, isCancelled));
    pending = task.catch(() => {});
    return task;
  };
}
