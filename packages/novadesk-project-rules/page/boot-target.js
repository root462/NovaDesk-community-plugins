globalThis.rulesServiceTarget = function serviceTarget({ host, service, port = 3497 }) {
  if (service) {
    const target = new URL(service);
    if (!['http:', 'https:'].includes(target.protocol) || target.username || target.password) throw new Error('无效的插件服务地址。');
    return target;
  }
  if (!['', 'localhost', 'wails.localhost', '127.0.0.1', '::1', '[::1]'].includes(host)) throw new Error('没有插件服务代理地址，请在 NovaDesk 桌面端打开。');
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('插件端口配置无效。');
  return new URL(`http://127.0.0.1:${port}/`);
};
