import { createHash } from 'node:crypto';
import { ConnectionOfferV2Schema } from '@getpaseo/protocol/connection-offer';

export const version = 1;
export const localRelay = { endpoint: '127.0.0.1:18400', useTls: false };

export function parseRelayUrl(value) {
  if (value === undefined) return localRelay;
  const invalid = () => new Error('Invalid relayUrl: use wss://host[:port][/ws] or ws://127.0.0.1[:port][/ws] or ws://[::1][:port][/ws]');
  // Check the original URL before WHATWG normalization can hide ambiguous paths or hosts.
  const match = typeof value === 'string' && value.length <= 270 && !/\s/.test(value) &&
    /^(wss?):\/\/(\[[0-9a-f:.]+\]|[a-z0-9.-]+)(?::([0-9]{1,5}))?(\/(?:ws)?)?$/i.exec(value);
  if (!match) throw invalid();
  const [, scheme, host, portText, path] = match;
  if (path && path !== '/' && path !== '/ws') throw invalid();
  const useTls = scheme.toLowerCase() === 'wss';
  if (!useTls && host !== '127.0.0.1' && host !== '[::1]') throw invalid();
  const port = portText === undefined ? (useTls ? 443 : 80) : Number(portText);
  if (port < 1 || port > 65535) throw invalid();
  let url;
  try { url = new URL(value); } catch { throw invalid(); }
  if (!host.startsWith('[')) {
    const labels = host.replace(/\.$/, '').split('.');
    if (url.hostname !== host.toLowerCase() || host.length > 253 ||
        labels.some((label) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label))) throw invalid();
  }
  return { endpoint: `${url.hostname}:${port}`, useTls };
}

export function sameRelay(left, right) {
  return left.endpoint === right?.endpoint && left.useTls === right.useTls;
}

export function encodePairing(offer, ticket) {
  const encoded = Buffer.from(JSON.stringify(offer)).toString('base64url');
  return `novadesk-mobile://pair#offer=${encoded}&ticket=${ticket}`;
}

export function parsePairing(link) {
  const url = new URL(link.trim());
  const fragment = new URLSearchParams(url.hash.slice(1));
  const offer = ConnectionOfferV2Schema.parse(
    JSON.parse(Buffer.from(fragment.get('offer') ?? '', 'base64url').toString('utf8')),
  );
  const ticket = fragment.get('ticket');
  if (url.protocol !== 'novadesk-mobile:' || url.hostname !== 'pair' ||
      offer.minimumSecurityMode !== 'protected' || !isBase64url(ticket, 32)) {
    throw new Error('Invalid NovaDesk phone pairing link');
  }
  return { offer, ticket };
}

export function isBase64url(value, bytes) {
  if (typeof value !== 'string' || value.length !== Math.ceil(bytes * 8 / 6)) return false;
  return Buffer.from(value, 'base64url').toString('base64url') === value;
}

export function proofBytes(serverId, nonce, operation, publicKey, ticket = '') {
  return Buffer.from(['novadesk-connect-phone/v1', serverId, nonce, operation, publicKey, ticket].join('\n'));
}

export function deviceId(publicKey) {
  return createHash('sha256').update(Buffer.from(publicKey, 'base64url')).digest('base64url');
}
