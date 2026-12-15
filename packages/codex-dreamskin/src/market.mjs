import { createHash } from 'node:crypto';
import { mkdtemp, open, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const origin = 'https://api.dreamskin.cc';
const versionPattern = /^ver_[a-z0-9]{8,64}$/;
const maxArchiveBytes = 32 * 1024 * 1024;

export function versionId(value) {
  if (typeof value !== 'string' || !versionPattern.test(value)) {
    throw Object.assign(new Error('主题版本 ID 无效。'), { status: 400 });
  }
  return value;
}

async function request(path) {
  const response = await fetch(origin + path, {
    redirect: 'error',
    headers: { 'Accept-Encoding': 'identity' },
    signal: AbortSignal.timeout(60_000),
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw Object.assign(new Error(`DreamSkin 市场请求失败（HTTP ${response.status}）。`), { status: 502 });
  }
  return response;
}

async function bytes(response, limit) {
  const length = Number(response.headers.get('content-length'));
  if (length > limit) {
    await response.body?.cancel();
    throw new Error('市场响应超出大小限制。');
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > limit) throw new Error('市场响应超出大小限制。');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size);
}

async function json(path, limit) {
  return JSON.parse((await bytes(await request(path), limit)).toString('utf8'));
}

export function createMarket(local) {
  const downloads = new Map();
  return {
    async list(params) {
      const sort = params.get('sort') || 'recent';
      const offset = Number(params.get('offset') || 0);
      const query = params.get('q') || '';
      if (!['recent', 'popular', 'favorites'].includes(sort) || !Number.isSafeInteger(offset) || offset < 0 || query.length > 200) {
        throw Object.assign(new Error('市场查询参数无效。'), { status: 400 });
      }
      const search = new URLSearchParams({ sort, offset: String(offset), limit: '18', q: query });
      const result = await json(`/v1/themes?${search}`, 2 * 1024 * 1024);
      if (!Array.isArray(result.items) || !Number.isFinite(result.total)) throw new Error('市场返回了无效的主题列表。');
      return result;
    },
    async thumbnail(id) {
      const response = await request(`/v1/themes/${versionId(id)}/preview/thumbnail`);
      const mime = response.headers.get('content-type')?.split(';')[0];
      if (!['image/png', 'image/jpeg', 'image/webp', 'image/avif'].includes(mime)) {
        await response.body?.cancel();
        throw new Error('市场缩略图格式无效。');
      }
      return { data: await bytes(response, 4 * 1024 * 1024), mime };
    },
    async download(id) {
      versionId(id);
      if (downloads.has(id)) return downloads.get(id);
      const operation = (async () => {
        const metadata = await json(`/v1/themes/${id}`, 64 * 1024);
        if (metadata.id !== id || !Number.isSafeInteger(metadata.packageBytes) || metadata.packageBytes < 1 || metadata.packageBytes > maxArchiveBytes || !/^[a-f0-9]{64}$/.test(metadata.packageSha256)) {
          throw new Error('市场主题的大小或 SHA-256 信息无效。');
        }
        const directory = await mkdtemp(join(tmpdir(), 'novadesk-dreamskin-'));
        try {
          const archive = join(directory, 'theme.zip');
          const response = await request(`/v1/themes/${id}/download`);
          const declared = response.headers.get('content-length');
          if (declared !== null && Number(declared) !== metadata.packageBytes) {
            await response.body?.cancel();
            throw new Error('下载长度与市场元数据不一致。');
          }
          const file = await open(archive, 'wx');
          const hash = createHash('sha256');
          let size = 0;
          try {
            for await (const chunk of response.body) {
              size += chunk.length;
              if (size > metadata.packageBytes) throw new Error('主题下载超过已声明的大小。');
              hash.update(chunk);
              let offset = 0;
              while (offset < chunk.length) {
                const result = await file.write(chunk, offset, chunk.length - offset);
                offset += result.bytesWritten;
              }
            }
          } finally {
            await file.close();
          }
          if (size !== metadata.packageBytes || hash.digest('hex') !== metadata.packageSha256) {
            throw new Error('主题文件完整性校验失败。');
          }
          const imported = await local.importArchive(archive, metadata);
          return { ...imported, versionId: id, message: `已下载并导入「${metadata.name}」，可在本地主题中应用。` };
        } finally {
          await rm(directory, { recursive: true, force: true });
        }
      })();
      downloads.set(id, operation);
      try { return await operation; }
      finally { downloads.delete(id); }
    },
  };
}
