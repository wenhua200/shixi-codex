// Web Crypto helpers for the Cloudflare Worker. No Node.js built-ins or npm packages.
// Every random value comes from crypto.getRandomValues / crypto.randomUUID.

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function bytesToHex(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) out += bytes[i].toString(16).padStart(2, '0');
  return out;
}

function hexToBytes(hex) {
  if (typeof hex !== 'string' || hex.length % 2 !== 0 || !/^[0-9a-f]*$/i.test(hex)) return null;
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i += 1) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function bytesToBase64Url(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToBytes(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]+$/.test(value)) return null;
  let b64 = value.replace(/-/g, '+').replace(/_/g, '/');
  while (b64.length % 4 !== 0) b64 += '=';
  try {
    const binary = atob(b64);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

function hmacKey(secret) {
  return crypto.subtle.importKey(
    'raw',
    encoder.encode(String(secret)),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify'],
  );
}

function pbkdf2Key(password) {
  return crypto.subtle.importKey(
    'raw',
    encoder.encode(String(password)),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
}

/**
 * Constant-time string comparison for arbitrary lengths.
 * Both values are first reduced to SHA-256 digests with Web Crypto, then compared
 * byte by byte with XOR accumulation and no early exit.
 */
export async function timingSafeEqualStr(a, b) {
  const [da, db] = await Promise.all([
    crypto.subtle.digest('SHA-256', encoder.encode(String(a ?? ''))),
    crypto.subtle.digest('SHA-256', encoder.encode(String(b ?? ''))),
  ]);
  const ua = new Uint8Array(da);
  const ub = new Uint8Array(db);
  let diff = 0;
  for (let i = 0; i < ua.length; i += 1) diff |= ua[i] ^ ub[i];
  return diff === 0;
}

export async function sha256Hex(text) {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(String(text ?? '')));
  return bytesToHex(new Uint8Array(digest));
}

const PBKDF2_ITERATIONS = 100000;

/** Returns `pbkdf2$100000$<saltHex>$<hashHex>` using PBKDF2-SHA256. */
export async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations: PBKDF2_ITERATIONS, hash: 'SHA-256' },
    await pbkdf2Key(password),
    256,
  );
  return `pbkdf2$${PBKDF2_ITERATIONS}$${bytesToHex(salt)}$${bytesToHex(new Uint8Array(bits))}`;
}

export async function verifyPassword(password, stored) {
  if (typeof stored !== 'string') return false;
  const parts = stored.split('$');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2') return false;
  const iterations = Number(parts[1]);
  if (!Number.isInteger(iterations) || iterations < 1 || iterations > 1000000) return false;
  const salt = hexToBytes(parts[2]);
  const expected = hexToBytes(parts[3]);
  if (!salt || !expected || salt.length === 0 || expected.length === 0) return false;
  try {
    const bits = await crypto.subtle.deriveBits(
      { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
      await pbkdf2Key(password),
      expected.length * 8,
    );
    return await timingSafeEqualStr(bytesToHex(new Uint8Array(bits)), bytesToHex(expected));
  } catch {
    return false;
  }
}

/**
 * Compact HMAC-SHA256 token: base64url(JSON payload).base64url(signature).
 * `exp` is a Unix timestamp in seconds; `role` must be `user` or `admin`.
 */
export async function signToken(payload, secret, ttlSec) {
  if (!secret) throw new Error('SESSION_SECRET is not configured');
  const ttl = Number(ttlSec);
  if (!Number.isFinite(ttl) || ttl <= 0) throw new Error('ttlSec must be a positive number');
  const now = Math.floor(Date.now() / 1000);
  const body = {
    ...(payload && typeof payload === 'object' ? payload : {}),
    iat: now,
    exp: now + Math.floor(ttl),
  };
  const data = bytesToBase64Url(encoder.encode(JSON.stringify(body)));
  const signature = await crypto.subtle.sign('HMAC', await hmacKey(secret), encoder.encode(data));
  return `${data}.${bytesToBase64Url(new Uint8Array(signature))}`;
}

/** Verifies signature and expiry; returns the payload or null for any invalid token. */
export async function verifyToken(token, secret) {
  if (!secret || typeof token !== 'string') return null;
  const dot = token.indexOf('.');
  if (dot <= 0 || dot !== token.lastIndexOf('.')) return null;
  const data = token.slice(0, dot);
  const sigBytes = base64UrlToBytes(token.slice(dot + 1));
  const payloadBytes = base64UrlToBytes(data);
  if (!sigBytes || !payloadBytes) return null;
  try {
    const valid = await crypto.subtle.verify('HMAC', await hmacKey(secret), sigBytes, encoder.encode(data));
    if (!valid) return null;
    const payload = JSON.parse(decoder.decode(payloadBytes));
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
    if (typeof payload.exp !== 'number' || !Number.isFinite(payload.exp) || payload.exp <= Math.floor(Date.now() / 1000)) return null;
    if (payload.role !== 'user' && payload.role !== 'admin') return null;
    return payload;
  } catch {
    return null;
  }
}

const SHARE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** Human-friendly share code without look-alike characters (0/O, 1/I/L). */
export function generateShareCode(length = 6) {
  const size = Number.isInteger(length) && length > 0 ? length : 6;
  const limit = 256 - (256 % SHARE_ALPHABET.length);
  let out = '';
  while (out.length < size) {
    const bytes = crypto.getRandomValues(new Uint8Array(size * 2));
    for (let i = 0; i < bytes.length && out.length < size; i += 1) {
      if (bytes[i] < limit) out += SHARE_ALPHABET[bytes[i] % SHARE_ALPHABET.length];
    }
  }
  return out;
}
