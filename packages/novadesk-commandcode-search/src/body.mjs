export async function boundedText(message, limit, signal) {
  if (!message.body) return "";
  const reader = message.body.getReader();
  const chunks = [];
  let size = 0;
  const abort = () => { reader.cancel().catch(() => {}); };
  signal?.addEventListener("abort", abort, { once: true });
  try {
    while (true) {
      if (signal?.aborted) throw new DOMException("Search cancelled", "AbortError");
      const { done, value } = await reader.read();
      if (signal?.aborted) throw new DOMException("Search cancelled", "AbortError");
      if (done) break;
      size += value.byteLength;
      if (size > limit) throw new Error(`Body exceeds ${limit} bytes`);
      chunks.push(Buffer.from(value));
    }
    return Buffer.concat(chunks).toString();
  } finally {
    reader.cancel().catch(() => {});
    signal?.removeEventListener("abort", abort);
    reader.releaseLock();
  }
}
