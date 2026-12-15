import { readFileSync, realpathSync, statSync } from 'node:fs';
import { dirname, extname, isAbsolute, relative, resolve, sep } from 'node:path';
import { crc32, inflateSync } from 'node:zlib';
import { runInNewContext } from 'node:vm';
import { exactFields, hash, hex, nodeId, resourceId, roles, validateBinding } from './data.mjs';

const maxImage = 2 * 1024 * 1024;
const maxImport = 16 * 1024 * 1024;
const suffixes = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' };
const catalogSource = readFileSync(new URL('../page/shared/catalog.js', import.meta.url), 'utf8');
const paletteSource = readFileSync(new URL('../page/shared/icon-palette.js', import.meta.url), 'utf8');
const colorSource = readFileSync(new URL('../page/shared/icon-colors.js', import.meta.url), 'utf8');
const commonEntries = JSON.parse(runInNewContext(`${catalogSource}\n${paletteSource}\n${colorSource}\nJSON.stringify(iconEntries.map(entry => ({ ...entry, mainColor: vaneIconColors.builtin(iconFile(entry)) })))`));
export function commonIcons(role) {
  return commonEntries.filter(({ key, group }) => group === role || (group === 'generic' &&
    (role === 'agent' ? !['generic:gateway', 'generic:local'].includes(key) : !['generic:terminal','generic:shared'].includes(key))));
}
export const commonIcon = (role, id) => commonIcons(role).find(row => row.key === id);
export const libraryIcon = (state, role, iconId) => state.iconLibrary.find(icon => icon.role === role && [icon.id, ...icon.aliases].includes(iconId));
const localKey = (value) => value.startsWith('local:') ? value.slice(6) : value;

export function readLimited(file, max) {
  const details = statSync(file);
  if (!details.isFile() || details.size > max) throw Error('文件类型或大小超过上限。');
  const bytes = readFileSync(file);
  if (bytes.length > max) throw Error('文件超过大小上限。');
  return bytes;
}

export function cleanIconPath(file) {
  if (typeof file !== 'string' || file.length > 1000 || /[\\:\x00-\x1f]/.test(file) || file.split('/').some(part => !part || part === '.' || part === '..')) throw Error('图片路径须为清单目录内的相对路径。');
  return file;
}

function sameDirectory(root, file) {
  cleanIconPath(file);
  const target = realpathSync(resolve(root, file));
  const path = relative(root, target);
  if (!path || path === '..' || path.startsWith(`..${sep}`) || isAbsolute(path)) throw Error('图片路径超出清单所在目录。');
  return target;
}

export function raster(bytes, mime) {
  if (!Buffer.isBuffer(bytes)) bytes = Buffer.from(bytes);
  if (bytes.length > maxImage) throw Error('每张图片最大 2 MiB。');
  const at = (index, text) => bytes.toString('latin1', index, index + text.length) === text;
  const png = mime === 'image/png' && bytes.length >= 57 && at(0, '\x89PNG\r\n\x1a\n') && bytes.readUInt32BE(8) === 13 && at(12, 'IHDR');
  if (png) {
    const width = bytes.readUInt32BE(16), height = bytes.readUInt32BE(20);
    if (!width || !height || width > 4096 || height > 4096) throw Error('图标尺寸最大 4096 × 4096。');
    const chunks = [];
    for (let offset = 8; offset + 12 <= bytes.length;) {
      const size = bytes.readUInt32BE(offset), end = offset + 12 + size;
      if (end > bytes.length) break;
      const kind = bytes.toString('ascii', offset + 4, offset + 8);
      if (crc32(bytes.subarray(offset + 4, end - 4)) !== bytes.readUInt32BE(end - 4)) break;
      if (kind === 'IDAT' && size > 0) chunks.push(bytes.subarray(offset + 8, end - 4));
      if (kind === 'IEND' && size === 0 && end === bytes.length && chunks.length) {
        try {
          if (inflateSync(Buffer.concat(chunks), { maxOutputLength: (width * 8 + 8) * (height + 8) }).length) return bytes;
        } catch { break; }
      }
      offset = end;
    }
  }
  if (mime === 'image/jpeg' && bytes.length > 16 && at(0, '\xff\xd8\xff') && at(bytes.length - 2, '\xff\xd9')) {
    for (let offset = 2; offset + 9 < bytes.length && bytes[offset] === 255;) {
      const marker = bytes[offset + 1], size = bytes.readUInt16BE(offset + 2);
      if ([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].includes(marker)) {
        const height = bytes.readUInt16BE(offset + 5), width = bytes.readUInt16BE(offset + 7);
        if (width && height && width <= 4096 && height <= 4096 && bytes.includes(Buffer.from([255, 218]), offset + size + 2)) return bytes;
        break;
      }
      if (size < 2) break;
      offset += size + 2;
    }
  }
  if (mime === 'image/webp' && bytes.length >= 30 && at(0, 'RIFF') && at(8, 'WEBP') && bytes.readUInt32LE(4) + 8 === bytes.length) {
    const size = bytes.readUInt32LE(16);
    if (20 + size <= bytes.length) {
      const width = at(12, 'VP8X') && size === 10 ? 1 + bytes.readUIntLE(24, 3) : at(12, 'VP8L') && size >= 5 && bytes[20] === 47 ? 1 + (bytes.readUInt32LE(21) & 16383) : at(12, 'VP8 ') && size >= 10 && at(23, '\x9d\x01\x2a') ? bytes.readUInt16LE(26) & 16383 : 0;
      const height = at(12, 'VP8X') && size === 10 ? 1 + bytes.readUIntLE(27, 3) : at(12, 'VP8L') && size >= 5 && bytes[20] === 47 ? 1 + ((bytes.readUInt32LE(21) >>> 14) & 16383) : at(12, 'VP8 ') && size >= 10 && at(23, '\x9d\x01\x2a') ? bytes.readUInt16LE(28) & 16383 : 0;
      if (width && height && width <= 4096 && height <= 4096) return bytes;
    }
  }
  throw Error('图片内容与格式不符，请使用有效的 PNG、JPEG 或 WebP。');
}

export function prepareIcons(args) {
  if ((args.manifest === undefined) === (args.file === undefined)) throw Error('请指定 manifest 或 file 中的一项。');
  const root = args.file !== undefined ? dirname(realpathSync(args.file)) : null;
  const doc = root ? JSON.parse(readLimited(args.file, Math.ceil(maxImport * 4 / 3) + 512 * 1024)) : args.manifest;
  exactFields(doc, ['format','version','assets','bindings'], '图标库清单包含未知字段。');
  if (doc.format !== 'vane-icon-library' || doc.version !== 1 || (!Array.isArray(doc.assets) && doc.assets !== undefined) || (!Array.isArray(doc.bindings) && doc.bindings !== undefined)) throw Error('请选择 vane-icon-library v1 清单。');
  const assets = [], bindings = [];
  let total = 0;
  for (const row of doc.assets || []) {
    exactFields(row, ['id','role','name','dataUrl','path','sourcePath'], '图标条目格式有误。');
    if (typeof row.id !== 'string' || !resourceId.test(row.id) || !roles.includes(row.role) || typeof row.name !== 'string' || !row.name.trim() || row.name.length > 160) throw Error('图标身份、分类或名称无效。');
    let bytes, mime;
    if (root && row.path !== undefined && row.dataUrl === undefined) {
      const path = sameDirectory(root, row.path);
      bytes = readLimited(path, maxImage);
      mime = suffixes[extname(path).toLowerCase()];
    } else if (row.path === undefined && typeof row.dataUrl === 'string' && row.dataUrl.length <= Math.ceil(maxImage * 4 / 3) + 32) {
      const parts = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(row.dataUrl);
      if (!parts || parts[2].length % 4 !== 0) throw Error(`图标 ${row.id} 的图像编码无效。`);
      [, mime] = parts;
      bytes = Buffer.from(parts[2], 'base64');
    } else throw Error(`图标 ${row.id} 缺少有效图片。`);
    raster(bytes, mime);
    total += bytes.length;
    if (total > maxImport) throw Error('单次导入最大 16 MiB。');
    const sourcePath = row.sourcePath ?? row.path;
    assets.push({ id: row.id, role: row.role, name: row.name.trim(), mime, bytes, ...(sourcePath !== undefined && { sourcePath: cleanIconPath(sourcePath) }) });
  }
  const seen = new Map();
  for (const row of doc.bindings || []) {
    exactFields(row, ['role','nodeId','iconId'], '节点绑定条目格式有误。');
    if (typeof row.iconId !== 'string' || (!row.iconId.includes(':') && !resourceId.test(row.iconId))) throw Error('节点绑定缺少有效图标 ID。');
    const binding = validateBinding({ ...row, iconId: row.iconId.includes(':') ? row.iconId : `local:${row.iconId}` });
    const key = `${binding.role}:${binding.nodeId}`;
    if (seen.has(key) && seen.get(key) !== binding.iconId) throw Error(`节点 ${binding.nodeId} 有重复且不一致的绑定。`);
    if (!seen.has(key)) bindings.push(binding);
    seen.set(key, binding.iconId);
  }
  return { assets, bindings };
}

export function setBinding(state, role, id, patch) {
  exactFields(patch, ['iconId','url','auto','color'], '绑定补丁包含未知字段。');
  if ([patch.iconId !== undefined, patch.url !== undefined, patch.auto !== undefined].filter(Boolean).length > 1 || (patch.auto !== undefined && patch.auto !== true)) throw Error('请选择图标、HTTPS 地址或还原默认之一。');
  const previous = state.bindings.find(row => row.role === role && row.nodeId === id);
  const next = { ...previous, role, nodeId: id };
  if (patch.iconId !== undefined) {
    if (typeof patch.iconId !== 'string') throw Error('图标 ID 无效。');
    const icon = libraryIcon(state, role, localKey(patch.iconId));
    if (icon) next.iconId = `local:${icon.id}`;
    else if (commonIcon(role, patch.iconId)) next.iconId = patch.iconId;
    else throw Error('找不到同一分类中的图标。');
    delete next.url; delete next.urlColor;
  }
  if (patch.url !== undefined) {
    next.url = patch.url; delete next.iconId;
    const known = state.bindings.find(row => row.url === next.url && Object.hasOwn(row, 'urlColor'));
    if (known) next.urlColor = known.urlColor;
    else if (previous?.url !== next.url) delete next.urlColor;
  }
  if (patch.auto) { delete next.iconId; delete next.url; delete next.urlColor; }
  if (patch.color === null) delete next.color;
  else if (patch.color !== undefined) {
    if (typeof patch.color !== 'string' || !hex.test(patch.color)) throw Error('颜色须为 #RRGGBB。');
    next.color = patch.color;
  }
  validateBinding(next);
  const index = previous ? state.bindings.indexOf(previous) : state.bindings.length;
  if (next.iconId || next.url || next.color) state.bindings.splice(index, previous ? 1 : 0, next);
  else if (previous) state.bindings.splice(index, 1);
  return { previous, binding: next.iconId || next.url || next.color ? next : null };
}

export function applyIcons(state, addBlob, input, knownNodes, overwrite = false) {
  const result = { added: 0, replaced: 0, reused: 0, bound: 0, kept: 0, skipped: 0, assets: [], bindings: [] };
  for (const { id, role, name, mime, bytes, sourcePath, mainColor } of input.assets) {
    const digest = hash(bytes);
    const existing = libraryIcon(state, role, id);
    if (existing && existing.digest !== digest) {
      if (!overwrite) throw Error(`图标 ID ${id} 已被同类图库中的其他图片使用。`);
      Object.assign(existing, { digest: addBlob(bytes), mime, name, mainColor, ...(sourcePath !== undefined && { sourcePath }) });
      result.assets.push({ id, role, name, sourcePath, mainColor, status: 'replaced' });
      result.replaced++;
      continue;
    }
    const image = existing || state.iconLibrary.find(icon => icon.role === role && icon.digest === digest);
    if (image) {
      if (!existing) image.aliases.push(id);
      if (!Object.hasOwn(image, 'mainColor') && mainColor !== undefined) image.mainColor = mainColor;
      result.reused++;
    } else {
      state.iconLibrary.push({ id, role, name, mime, digest: addBlob(bytes), aliases: [], mainColor, ...(sourcePath !== undefined && { sourcePath }) });
      result.added++;
    }
    result.assets.push({ id, role, name, sourcePath, mainColor, status: image ? 'reuse' : 'add' });
  }
  for (const row of input.bindings) {
    const icon = libraryIcon(state, row.role, localKey(row.iconId));
    const iconId = icon ? `local:${icon.id}` : row.iconId;
    const exists = icon || commonIcon(row.role, iconId);
    if (!exists && input.assets.length) throw Error(`图标 ${row.iconId} 在 ${row.role} 图库中不存在。`);
    const previous = state.bindings.find(item => item.role === row.role && item.nodeId === row.nodeId);
    let status;
    if (!exists) { status = 'missing-icon'; result.skipped++; }
    else if (!knownNodes.has(`${row.role}:${row.nodeId}`)) { status = 'unavailable'; result.skipped++; }
    else if (previous?.iconId === iconId) { status = 'same'; result.kept++; }
    else if ((previous?.iconId || previous?.url) && !overwrite) { status = 'conflict'; result.kept++; }
    else { setBinding(state, row.role, row.nodeId, { iconId }); status = 'bound'; result.bound++; }
    result.bindings.push({ ...row, iconId, status });
  }
  return result;
}

export function renameIcon(state, { role, icon_id: id, name }) {
  const icon = libraryIcon(state, role, id);
  if (!icon) throw Error('找不到自定义图标。');
  if (typeof name !== 'string' || !name.trim() || name.length > 160) throw Error('请输入有效名称。');
  icon.name = name.trim();
  return icon;
}

export function removeIcon(state, { role, icon_id: id, unbind = false }) {
  const icon = libraryIcon(state, role, id);
  if (!icon) throw Error('找不到自定义图标。');
  const affected = state.bindings.filter(row => row.role === role && row.iconId === `local:${icon.id}`).map(row => row.nodeId);
  if (affected.length && !unbind) return { removed: false, affected };
  for (const node of affected) setBinding(state, role, node, { auto: true });
  state.iconLibrary.splice(state.iconLibrary.indexOf(icon), 1);
  return { removed: true, affected };
}
