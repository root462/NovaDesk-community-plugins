import { createService } from './service.mjs';
import { profilePath } from './discovery.mjs';
import { startPage } from './http.mjs';
const string = { type: 'string' };
const specs = {
  status: ['查看同步状态', {}, []],
  items_list: ['列出本机同步项与已绑定的路径', {}, []],
  path_set: [
    '修改当前设备已登记的路径',
    { item: string, source: string, path: string },
    ['item', 'source', 'path'],
  ],
  preview: ['预览差异并取得确认计划', { item: string }, []],
  resolve: [
    '决定计划中的一条差异',
    { plan: string, key: string, action: { type: 'string', enum: ['push', 'pull', 'skip', 'auto'] } },
    ['plan', 'key', 'action'],
  ],
  apply: ['执行已确认的同步计划', { plan: string }, ['plan']],
};
let startup;
export default {
  id: 'novadesk-plugin-sync',
  server(input, options) {
    return (startup ??= (async () => {
      const port = options?.controlPort ?? 43697;
      if (!Number.isInteger(port) || port < 1024 || port > 65535) throw Error('Plugin Sync 端口无效');
      const profile = profilePath(input);
      const { service } = await startPage(port, () => createService(profile), undefined, profile);
      const tool = {};
      for (const [name, [description, properties, required]] of Object.entries(specs))
        tool[name] = {
          description,
          args: { type: 'object', properties, required, additionalProperties: false },
          execute: (args) => service.execute(name, args),
        };
      return { tool };
    })().catch((e) => {
      startup = undefined;
      throw e;
    }));
  },
};
