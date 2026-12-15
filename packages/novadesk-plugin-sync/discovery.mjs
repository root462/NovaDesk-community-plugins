import os from 'node:os';
import path from 'node:path';
import { promises as fs, constants } from 'node:fs';
import { catalog } from './state.mjs';
import { fileName, readJSON } from './sync/files.mjs';
import { novadeskProfilePath, resolveDevicePath } from './paths.mjs';

const environment = () => ({
  platform: process.platform === 'win32' ? 'windows' : 'posix',
  home: os.homedir(),
  xdgConfigHome: process.env.XDG_CONFIG_HOME,
});
export function profilePath(input) {
  const result = novadeskProfilePath({ ...environment(), profileDirectory: input?.directory });
  if (!result) throw Error('无法识别当前 NovaDesk 配置档');
  return result;
}
export function localPath(input) {
  const result = resolveDevicePath(input, environment());
  if (!result) throw Error('请选择当前设备可用的绝对路径');
  return result;
}
export const bindingKey = (pkg, id) => JSON.stringify([pkg, id]);
export async function discover(profile, state) {
  const registry = await readJSON(path.join(profile, 'plugins.json'), { plugins: [] });
  const installed = new Set(['novadesk-plugin-sync']);
  const packageDirs = new Map();
  for (const entry of registry.plugins) {
    const spec = entry.spec;
    if (typeof spec !== 'string' || entry.off === true) continue;
    let name = spec.replace(/^npm:/, '').replace(/@[^@/]+$/, '');
    if (path.isAbsolute(spec) || spec.startsWith('file:')) {
      try {
        let folder = spec.replace(/^file:(\/\/)?/, '');
        if (!(await fs.stat(folder)).isDirectory()) folder = path.dirname(folder);
        name = (await readJSON(path.join(folder, 'package.json'))).name;
        packageDirs.set(name, folder);
      } catch {
        continue;
      }
    }
    if (typeof name === 'string' && /^(@[\w.-]+\/)?[\w.-]+$/.test(name)) installed.add(name);
  }
  const items = [...installed].map(
    (name) =>
      catalog.find((pkg) => pkg.package === name) || {
        package: name,
        name,
        scope: '尚无预设，请绑定本机目录',
        resources: [{ id: `installed-${encodeURIComponent(name)}`, sourceIds: ['data'] }],
        sources: [{ id: 'data', kind: 'directory', scope: '插件数据目录' }],
      },
  );
  for (const item of state.rules.custom)
    items.push({
      ...item,
      manual: true,
      resources: [{ id: item.package, name: item.name, sourceIds: item.sources.map((s) => s.id) }],
    });
  return Promise.all(
    items.map(async (item) => {
      const sources = await Promise.all(
        item.sources.map(async (source) => {
          const override = state.bindings[bindingKey(item.package, source.id)];
          const localManifest = source.kind === 'manifest';
          const automatic = localManifest ? path.join(profile, 'plugin-sync', 'device.json')
            : source.file && item.root?.type === 'profile' ? path.join(profile, item.root.relative, source.file) : '';
          const location = localManifest ? automatic : override || automatic;
          let reason = '';
          if (!location) reason = '待绑定';
          else {
            try {
              const stat = await fs.lstat(location);
              if (source.kind === 'directory' ? !stat.isDirectory() : !stat.isFile())
                throw Error('路径类型不匹配');
              await fs.access(location, constants.R_OK);
            } catch (error) {
              // These NovaDesk files are created on first restore in a new profile.
              if (!(error.code === 'ENOENT' && !override && item.adapter === 'service-connection'))
                reason = error.code || error.message;
            }
          }
          return {
            ...source,
            automatic,
            override,
            location,
            reason,
            mode: reason
              ? '待绑定'
              : localManifest
                ? '本机配置'
                : override
                  ? item.manual
                    ? '手动绑定'
                    : '手动指定'
                  : '自动识别',
          };
        }),
      );
      const installedDirectory = packageDirs.get(item.package) || path.join(profile, 'plugins', 'node_modules', item.package);
      let installedVersion;
      if (item.minimumVersion) {
        const manifest = await readJSON(path.join(installedDirectory, 'package.json'), {}).catch(() => ({}));
        installedVersion = manifest?.name === item.package && typeof manifest.version === 'string' ? manifest.version : '';
      }
      return {
        ...item,
        sources,
        ...(item.adapter === 'vane-backup' && { installedDirectory }),
        ...(installedVersion !== undefined && { installedVersion }),
        ...(item.minimumVersion && !Bun.semver.satisfies(installedVersion, `>=${item.minimumVersion}`) && {
          unavailable: installedVersion
            ? `本机 ${item.package} ${installedVersion} 未达到同步所需版本。请更新到 ${item.minimumVersion} 及以上。`
            : `尚未确认本机 ${item.package} 的安装版本。安装或更新到 ${item.minimumVersion} 及以上后再同步。`,
        }),
      };
    }),
  );
}
export function customDefinition(input) {
  if (
    typeof input.name !== 'string' ||
    !input.name.trim() ||
    input.name.length > 120 ||
    !Array.isArray(input.sources) ||
    !input.sources.length ||
    input.sources.length > 32
  )
    throw Error('请填写名称和路径');
  if (typeof input.package !== 'string' || !/^custom-[a-f0-9-]{36}$/.test(input.package))
    throw Error('自定义项标识无效');
  const ids = new Set(),
    labels = new Set();
  const sources = input.sources.map((source) => {
    if (
      typeof source.id !== 'string' ||
      !/^p-[a-f0-9-]{36}$/.test(source.id) ||
      ids.has(source.id) ||
      !['file', 'directory'].includes(source.kind)
    )
      throw Error('路径定义无效');
    const label = String(source.label || '').trim();
    if (!label || label.length > 120 || labels.has(label) || label.includes('/'))
      throw Error('路径标识须在本项中唯一');
    fileName(label);
    ids.add(source.id);
    labels.add(label);
    return { id: source.id, label, kind: source.kind, scope: String(source.scope || '').slice(0, 512) };
  });
  return {
    package: input.package,
    name: input.name.trim(),
    scope: String(input.scope || '').slice(0, 512),
    sources,
  };
}
