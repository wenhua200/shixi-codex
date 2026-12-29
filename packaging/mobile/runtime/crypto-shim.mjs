// Browser replacements for the Node crypto calls used by the character-card core.
import { sha256 } from 'js-sha256';

export function randomUUID() {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  const bytes = new Uint8Array(16);
  if (!c || typeof c.getRandomValues !== 'function') throw new Error('本机 WebView 不支持安全随机数');
  c.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map(value => value.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function toBytes(value) {
  if (value instanceof Uint8Array) return value;
  if (typeof ArrayBuffer !== 'undefined' && value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  return new TextEncoder().encode(String(value));
}

export function createHash(algorithm) {
  if (String(algorithm).toLowerCase().replace('-', '') !== 'sha256') throw new Error('不支持的哈希算法：' + algorithm);
  const chunks = [];
  return {
    update(chunk) { chunks.push(toBytes(chunk)); return this; },
    digest(encoding = 'hex') {
      const size = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
      const joined = new Uint8Array(size);
      let offset = 0;
      for (const chunk of chunks) { joined.set(chunk, offset); offset += chunk.length; }
      const hex = sha256(joined);
      if (!encoding || encoding === 'hex') return hex;
      const bytes = new Uint8Array(hex.length / 2);
      for (let i = 0; i < bytes.length; i += 1) bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
      return encoding === 'base64' ? btoa(String.fromCharCode(...bytes)) : bytes;
    },
  };
}

export function timingSafeEqual(a, b) {
  const aa = toBytes(a);
  const bb = toBytes(b);
  let difference = aa.length ^ bb.length;
  const length = Math.max(aa.length, bb.length);
  for (let i = 0; i < length; i += 1) difference |= (aa[i % (aa.length || 1)] || 0) ^ (bb[i % (bb.length || 1)] || 0);
  return difference === 0;
}

export default { randomUUID, createHash, timingSafeEqual };
