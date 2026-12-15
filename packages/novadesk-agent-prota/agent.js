// NovaDesk owns file writes, model IDs, gateway keys and restoration.
// This module runs in moejs: standard JavaScript only, no I/O or Node APIs.
export const agent = {
  id: 'prota',
  name: 'Prota',
  icon: 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCA2NCA2NCI+CiAgPHN0eWxlPgogICAgLnAgeyBmaWxsOiAjMTAxZDQ4OyB9CiAgICAuZmVhdHVyZSB7IGZpbGw6ICMxMDFkNDg7IH0KICAgIEBtZWRpYSAocHJlZmVycy1jb2xvci1zY2hlbWU6IGRhcmspIHsKICAgICAgLnAgeyBmaWxsOiAjNzU2OGY1OyB9CiAgICAgIC5mZWF0dXJlIHsgZmlsbDogIzE3MWE0NTsgfQogICAgfQogIDwvc3R5bGU+CiAgPHBhdGggY2xhc3M9InAiIGQ9Ik04IDU4VjZoMjNjMTcgMCAyNyA5IDI3IDIzIDAgMTUtMTAgMjMtMjcgMjNIMjF2Nkg4WiIvPgogIDxwYXRoIGZpbGw9IiNmZmYiIGQ9Ik0yMCAxOSAyNiAxMWw1IDdjMi0xIDUtMSA3IDBsNi03IDUgOWMzIDMgNSA3IDUgMTIgMCAxMC04IDE3LTE5IDE3cy0xOS03LTE5LTE3YzAtNSAxLTkgNC0xM1oiLz4KICA8Y2lyY2xlIGNsYXNzPSJmZWF0dXJlIiBjeD0iMjkiIGN5PSIzMSIgcj0iMi40Ii8+CiAgPGNpcmNsZSBjbGFzcz0iZmVhdHVyZSIgY3g9IjQyIiBjeT0iMzEiIHI9IjIuNCIvPgogIDxwYXRoIGNsYXNzPSJmZWF0dXJlIiBkPSJNMzEgMzdjMC0yIDItMyA0LTNzNCAxIDQgM2MwIDItMiA0LTQgNHMtNC0yLTQtNFoiLz4KICA8cGF0aCBmaWxsPSIjNDZlMGRjIiBkPSJtNTQgNDUgMS44IDQuMkw2MCA1MWwtNC4yIDEuOEw1NCA1N2wtMS44LTQuMkw0OCA1MWw0LjItMS44TDU0IDQ1WiIvPgo8L3N2Zz4K',
  dir: '~/.config/prota',
  config: '~/.config/prota/novadesk-agent.json',
  format: 'json',
  model: 'model',
  notice: 'Prota 的跟随会话在空闲后同步，固定模型会话保持不变。若尚未显示 NovaDesk，请更新并重启 Prota。',
};

export function connect({ gateway, model } = {}) {
  // Keep this contract local. Never write subscription credentials or invent a key.
  const local = /^http:\/\/(?:127\.0\.0\.1|\[::1\])(?::[0-9]{1,5})?$/;
  if (!gateway || !local.test(gateway.url) || gateway.v1 !== gateway.url + '/v1') {
    throw new Error('Prota requires a loopback HTTP NovaDesk gateway with a matching /v1 URL.');
  }
  if (typeof gateway.key !== 'string' || !gateway.key.trim()) {
    throw new Error('NovaDesk did not supply an agent gateway key.');
  }
  const endpoints = model && model.native_endpoints;
  if (endpoints !== undefined && (!Array.isArray(endpoints) || endpoints.some(e => typeof e !== 'string'))) {
    throw new Error('Invalid NovaDesk native_endpoints metadata.');
  }
  const native = endpoints || [];
  // Groups and unknown native APIs use the gateway's Responses translator.
  const apiType = native.includes('/v1/responses') ? 'openai-responses'
    : native.includes('/v1/messages') ? 'anthropic-messages'
    : native.includes('/v1/chat/completions') ? 'openai-completions'
    : 'openai-responses';
  return {
    managedBy: 'novadesk',
    provider: 'novadesk',
    apiType,
    baseURL: apiType === 'anthropic-messages' ? gateway.url : gateway.v1,
    apiKey: gateway.key,
  };
}
