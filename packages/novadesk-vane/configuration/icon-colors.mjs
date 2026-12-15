import { hash } from './data.mjs';

async function extract(assets) {
  if (!assets.length) return [];
  const worker = new Worker(new URL('./icon-color-worker.mjs', import.meta.url));
  try {
    return await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error('图标取色超时。')), 20000);
      worker.onmessage = event => { clearTimeout(timer); resolve(event.data); };
      worker.onerror = event => { clearTimeout(timer); reject(event.error || Error('图标取色失败。')); };
      worker.postMessage(assets.map(({ mime, bytes }) => ({ mime, bytes: new Uint8Array(bytes) })));
    });
  } finally { worker.terminate(); }
}

const cache = new Map();
export async function colorAssets(storage, assets) {
  const known = new Map(storage.read().iconLibrary.filter(row => Object.hasOwn(row, 'mainColor')).map(row => [row.digest, row.mainColor]));
  for (const [digest, color] of cache) if (!known.has(digest)) known.set(digest, color);
  const missing = new Map();
  for (const asset of assets) {
    const digest = hash(asset.bytes);
    if (!known.has(digest)) missing.set(digest, asset);
  }
  const colors = await extract([...missing.values()]);
  [...missing.keys()].forEach((digest, index) => {
    known.set(digest, colors[index]); cache.set(digest, colors[index]);
    if (cache.size > 512) cache.delete(cache.keys().next().value);
  });
  for (const asset of assets) asset.mainColor = known.get(hash(asset.bytes));
}

const migrations = new WeakMap();
export function ensureIconColors(storage) {
  if (migrations.has(storage)) return migrations.get(storage);
  const state = storage.read();
  const missing = state.iconLibrary.filter(row => !Object.hasOwn(row, 'mainColor'));
  if (!missing.length) return Promise.resolve();
  const job = (async () => {
    const assets = missing.map(row => ({ ...row, bytes: storage.blob(row.digest) }));
    await colorAssets(storage, assets);
    const colors = new Map(assets.map(row => [row.digest, row.mainColor]));
    storage.update(undefined, current => {
      for (const icon of current.iconLibrary) {
        if (!Object.hasOwn(icon, 'mainColor') && colors.has(icon.digest)) icon.mainColor = colors.get(icon.digest);
      }
    });
  })().finally(() => migrations.delete(storage));
  migrations.set(storage, job);
  return job;
}
