import { readFile, stat } from 'node:fs/promises';
// Bounded byte cache preserves the existing bundle digest and ownership format.
const cache = new Map(), flights = new Map(); let size = 0, generation = 0;
const LIMIT = 16 * 1024 * 1024;
const MAX_ENTRIES = 2048;
const abortError = () => Object.assign(new Error('request cancelled'), { name: 'AbortError' });
export const fileMetrics = { reads: 0, bytes: 0, hits: 0 };
export function clearFileCache() { generation++; cache.clear(); flights.clear(); size = 0; }
export function readCachedFile(path, {signal} = {}) {
  if (signal?.aborted) return Promise.reject(signal.reason || abortError());
  const key = `${generation}:${path}`;
  let flight = flights.get(key);
  if (!flight) {
    const startedGeneration = generation;
    const controller = new AbortController();
    flight = { controller, subscribers: 0 };
    flights.set(key, flight);
    const active = flight;
    active.pending = readFileBytes(path, startedGeneration, controller.signal).finally(() => {
      if (flights.get(key) === active) flights.delete(key);
    });
  }
  const active = flight;
  active.subscribers++;
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener('abort', cancel);
      if (--active.subscribers === 0) {
        if (flights.get(key) === active) flights.delete(key);
        active.controller.abort(signal?.reason || abortError());
      }
      if (error) reject(error);
      else resolve(Buffer.isBuffer(value) ? Buffer.from(value) : value);
    };
    const cancel = () => finish(signal?.reason || abortError());
    active.pending.then(value => finish(null, value), error => finish(error));
    signal?.addEventListener('abort', cancel, { once: true });
    if (signal?.aborted) cancel();
  });
}
async function readFileBytes(path, startedGeneration, signal) {
  const info = await stat(path, { bigint: true });
  if (info.size > BigInt(LIMIT)) throw Object.assign(Error('File exceeds maximum readable size'), { code: 'EFBIG' });
  const stamp = [info.dev, info.ino, info.size, info.mtimeNs, info.ctimeNs, info.mode].join(':');
  const old = cache.get(path);
  if (old?.stamp === stamp) { fileMetrics.hits++; cache.delete(path); cache.set(path,old); return old.bytes; }
  signal?.throwIfAborted();
  const bytes = await readFile(path, {signal}); fileMetrics.reads++; fileMetrics.bytes += bytes.length;
  const after = await stat(path,{bigint:true});
  if (stamp !== [after.dev,after.ino,after.size,after.mtimeNs,after.ctimeNs,after.mode].join(':')) throw Error('Skill changed during reading');
  // Invalidated reads may finish, but must not repopulate the next generation.
  if (startedGeneration !== generation) return bytes;
  const current = cache.get(path);
  if (current) { size -= current.bytes.length; cache.delete(path); }
  if (bytes.length <= LIMIT) {
    while ((size + bytes.length > LIMIT || cache.size >= MAX_ENTRIES) && cache.size) { const key = cache.keys().next().value; size -= cache.get(key).bytes.length; cache.delete(key); }
    cache.set(path,{stamp,bytes}); size += bytes.length;
  }
  return bytes;
}
