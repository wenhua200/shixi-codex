// HTTP API + static hosting for the single-file character card.
// Deliberately contains no dice logic and no QQ identity mapping.
import http from 'node:http';
import { readFileSync, writeFileSync, renameSync, unlinkSync, existsSync } from 'node:fs';
import path from 'node:path';
import { timingSafeEqual } from 'node:crypto';
import { HttpError, badRequest, notFound, payloadTooLarge, unsupportedMedia } from './errors.mjs';
import { computeDerived } from './rules.mjs';

export const API_VERSION = 'v1';
const MAX_JSON_BYTES = 2 * 1024 * 1024;
const MAX_SNAPSHOT_BYTES = 12 * 1024 * 1024;
const MAX_IMAGE_JSON_BYTES = 6 * 1024 * 1024;
const MAX_CATALOG_APPLY_BYTES = 4 * 1024 * 1024;

function baseHeaders() {
  return {
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'X-Frame-Options': 'DENY',
  };
}

function sendJson(res, status, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    ...baseHeaders(),
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(body);
}

function sendEmpty(res, status, extraHeaders = {}) {
  res.writeHead(status, { ...baseHeaders(), 'Cache-Control': 'no-store', ...extraHeaders });
  res.end();
}

function sendBinary(res, status, mime, buffer, extraHeaders = {}) {
  const body = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer || '');
  res.writeHead(status, {
    ...baseHeaders(),
    'Content-Type': mime,
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(body);
}

async function readJson(req, { maxBytes = MAX_JSON_BYTES, allowEmpty = false } = {}) {
  const contentType = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  const hasLength = req.headers['content-length'] !== undefined;
  if (!allowEmpty && req.method !== 'GET' && req.method !== 'HEAD' && contentType !== 'application/json') {
    throw unsupportedMedia();
  }
  if (hasLength && Number(req.headers['content-length']) > maxBytes) throw payloadTooLarge();
  const chunks = [];
  let bytes = 0;
  for await (const chunk of req) {
    bytes += chunk.length;
    if (bytes > maxBytes) throw payloadTooLarge();
    chunks.push(chunk);
  }
  if (!bytes) {
    if (allowEmpty) return {};
    throw badRequest('请求体不能为空，需要 JSON 对象');
  }
  if (contentType !== 'application/json') throw unsupportedMedia();
  let parsed;
  try { parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch (error) { throw badRequest('请求体不是合法的 JSON'); }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw badRequest('请求体必须是 JSON 对象');
  return parsed;
}

function isLoopback(address) {
  return address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1';
}

function safeEqual(a, b) {
  const aa = Buffer.from(String(a)); const bb = Buffer.from(String(b));
  if (aa.length !== bb.length) return false;
  return timingSafeEqual(aa, bb);
}

function authorizeAdmin(req, adminToken) {
  if (adminToken) {
    const candidate = String(req.headers['x-shixi-admin-token'] || String(req.headers.authorization || '').replace(/^Bearer\s+/i, ''));
    if (!safeEqual(candidate, adminToken)) throw new HttpError(403, 'forbidden', '缺少或错误的管理令牌');
    return;
  }
  if (!isLoopback(req.socket.remoteAddress)) throw new HttpError(403, 'forbidden', '未配置 SHIXI_ADMIN_TOKEN 时只允许本机同步官方目录');
}

function decodeSegment(segment) {
  try { return decodeURIComponent(segment); } catch (error) { throw badRequest('URL 路径编码无效'); }
}

function writeJsonAtomic(filePath, value) {
  const tempPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  try {
    writeFileSync(tempPath, JSON.stringify(value, null, 2), 'utf8');
    renameSync(tempPath, filePath);
  } catch (error) {
    try { unlinkSync(tempPath); } catch (_cleanupError) { /* nothing to clean up */ }
    throw error;
  }
}

export function createApp({
  store,
  indexPath,
  hotfixIndexPath = '',
  hotfixStatePath = '',
  coreVersion = '',
  adminToken = '',
  disableAdminSync = false,
}) {
  if (!store) throw new Error('createApp requires a store');
  if (!indexPath) throw new Error('createApp requires indexPath');

  async function routeApi(req, res, url) {
    const method = req.method || 'GET';
    const raw = url.pathname.replace(/\/+$/, '') || '/';
    const parts = raw.split('/').filter(Boolean).map(decodeSegment);
    // /api/v1/...
    const segments = parts.slice(2); // after api, v1
    const first = segments[0] || '';
    const second = segments[1] || '';
    const third = segments[2] || '';
    const fourth = segments[3] || '';

    if (first === 'health' && segments.length === 1) {
      if (method !== 'GET') throw new HttpError(405, 'method_not_allowed', '只支持 GET');
      const stats = store.stats();
      return sendJson(res, 200, { status: 'ok', service: 'shixi-codex-backend', apiVersion: API_VERSION, time: new Date().toISOString(), ...stats });
    }

    if (first === 'official-skills') {
      if (segments.length === 1) {
        if (method !== 'GET') throw new HttpError(405, 'method_not_allowed', '只支持 GET');
        const q = url.searchParams.get('q') || '';
        const profession = url.searchParams.get('profession') || '';
        const tag = url.searchParams.get('tag') || '';
        const rawLimit = url.searchParams.get('limit');
        const rawOffset = url.searchParams.get('offset');
        const limit = rawLimit === null ? 200 : Number(rawLimit);
        const offset = rawOffset === null ? 0 : Number(rawOffset);
        if (!Number.isInteger(limit) || limit < 1 || limit > 200) throw badRequest('limit 必须是 1–200 的整数');
        if (!Number.isInteger(offset) || offset < 0) throw badRequest('offset 必须是非负整数');
        const result = store.searchOfficialSkills({ q, profession, tag, limit, offset });
        const meta = store.officialMeta();
        return sendJson(res, 200, { ...result, snapshot: { generatedAt: meta.generatedAt, syncedAt: meta.syncedAt, contentSha256: meta.contentSha256, skillCount: meta.skillCount, source: meta.source } });
      }
      if (segments.length === 2 && second === 'meta') {
        if (method !== 'GET') throw new HttpError(405, 'method_not_allowed', '只支持 GET');
        return sendJson(res, 200, { meta: store.officialMeta() });
      }
      if (segments.length === 2) {
        if (method !== 'GET') throw new HttpError(405, 'method_not_allowed', '只支持 GET');
        const skill = store.getOfficialSkill(second);
        if (!skill) throw notFound('官方技能不存在：' + second);
        return sendJson(res, 200, { skill });
      }
    }

    if (first === 'official-items') {
      if (segments.length === 1) {
        if (method !== 'GET') throw new HttpError(405, 'method_not_allowed', '只支持 GET');
        const q = url.searchParams.get('q') || '';
        const sheet = url.searchParams.get('sheet') || '';
        const quality = url.searchParams.get('quality') || '';
        const priceStatus = url.searchParams.get('priceStatus') || '';
        if (priceStatus && !['current', 'legacy_era', 'non_monetary'].includes(priceStatus)) throw badRequest('priceStatus 只能是 current、legacy_era 或 non_monetary');
        const rawLimit = url.searchParams.get('limit');
        const rawOffset = url.searchParams.get('offset');
        const limit = rawLimit === null ? 200 : Number(rawLimit);
        const offset = rawOffset === null ? 0 : Number(rawOffset);
        if (!Number.isInteger(limit) || limit < 1 || limit > 200) throw badRequest('limit 必须是 1–200 的整数');
        if (!Number.isInteger(offset) || offset < 0) throw badRequest('offset 必须是非负整数');
        const result = store.searchOfficialItems({ q, sheet, quality, priceStatus, limit, offset });
        const meta = store.officialItemsMeta();
        return sendJson(res, 200, { ...result, snapshot: { generatedAt: meta.generatedAt, syncedAt: meta.syncedAt, contentSha256: meta.contentSha256, itemCount: meta.itemCount, source: meta.source, pricePolicy: meta.pricePolicy, priceSummary: meta.priceSummary } });
      }
      if (segments.length === 2 && second === 'meta') {
        if (method !== 'GET') throw new HttpError(405, 'method_not_allowed', '只支持 GET');
        return sendJson(res, 200, { meta: store.officialItemsMeta() });
      }
      if (segments.length === 2) {
        if (method !== 'GET') throw new HttpError(405, 'method_not_allowed', '只支持 GET');
        const item = store.getOfficialItem(second);
        if (!item) throw notFound('官方物品不存在：' + second);
        return sendJson(res, 200, { item });
      }
    }

    if (first === 'official-catalog' && second === 'apply') {
      if (segments.length !== 2) throw notFound('接口不存在：' + method + ' ' + url.pathname);
      if (method !== 'POST') throw new HttpError(405, 'method_not_allowed', '只支持 POST');
      const body = await readJson(req, { maxBytes: MAX_CATALOG_APPLY_BYTES });
      const hasSkills = body.skillsSnapshot !== undefined && body.skillsSnapshot !== null;
      const hasItems = body.itemsSnapshot !== undefined && body.itemsSnapshot !== null;
      if (!hasSkills && !hasItems) throw badRequest('请提供 skillsSnapshot 或 itemsSnapshot');
      const force = body.force === true;
      let skills = null;
      let items = null;
      if (hasSkills) skills = store.replaceOfficialCatalog(body.skillsSnapshot, { force });
      if (hasItems) items = store.replaceOfficialItemsCatalog(body.itemsSnapshot, { force });
      return sendJson(res, 200, {
        ok: true,
        skills,
        items,
        skillsMeta: store.officialMeta(),
        itemsMeta: store.officialItemsMeta(),
      });
    }

    if (first === 'characters') {
      if (segments.length === 1) {
        if (method === 'GET') {
          const full = ['1', 'true', 'full'].includes(String(url.searchParams.get('full') || '').toLowerCase());
          if (full) {
            const characters = store.listCharacters().map(summary => {
              const record = store.getCharacterRecord(summary.id);
              return record ? { character: record.character, revision: record.revision, updatedAt: record.updatedAt } : null;
            }).filter(Boolean);
            return sendJson(res, 200, { characters });
          }
          return sendJson(res, 200, { characters: store.listCharacters() });
        }
        if (method === 'POST') {
          const body = await readJson(req);
          const wrapped = body.character && typeof body.character === 'object' && !Array.isArray(body.character);
          const rawCharacter = wrapped ? body.character : body;
          const idOverride = wrapped && typeof body.id === 'string' ? body.id : null;
          const nameOverride = wrapped && typeof body.name === 'string' ? body.name : null;
          const created = store.createCharacter(rawCharacter, { id: idOverride, name: nameOverride });
          return sendJson(res, 201, created, { Location: `/api/v1/characters/${encodeURIComponent(created.character.id)}` });
        }
        throw new HttpError(405, 'method_not_allowed', '只支持 GET / POST');
      }

      const id = second;
      if (segments.length === 2) {
        if (method === 'GET') return sendJson(res, 200, store.getCharacter(id));
        if (method === 'PUT') {
          const body = await readJson(req);
          const wrapped = body.character && typeof body.character === 'object' && !Array.isArray(body.character);
          const rawCharacter = wrapped ? body.character : body;
          const baseRevision = wrapped && body.baseRevision !== undefined ? body.baseRevision : (req.headers['if-match'] !== undefined ? req.headers['if-match'] : null);
          return sendJson(res, 200, store.updateCharacter(id, rawCharacter, { baseRevision }));
        }
        if (method === 'DELETE') return sendJson(res, 200, store.deleteCharacter(id));
        throw new HttpError(405, 'method_not_allowed', '只支持 GET / PUT / DELETE');
      }

      if (segments.length === 3 && third === 'images') {
        if (method === 'GET') return sendJson(res, 200, store.listCharacterImagesWithData(id));
        if (method === 'POST') {
          const body = await readJson(req, { maxBytes: MAX_IMAGE_JSON_BYTES });
          return sendJson(res, 201, store.addCharacterImage(id, body));
        }
        throw new HttpError(405, 'method_not_allowed', '只支持 GET / POST');
      }

      if (segments.length === 4 && third === 'images') {
        if (method === 'GET') {
          const image = store.getCharacterImage(id, fourth);
          return sendBinary(res, 200, image.mime, image.buffer, { 'Cache-Control': 'public, max-age=31536000, immutable' });
        }
        if (method === 'DELETE') return sendJson(res, 200, store.deleteCharacterImage(id, fourth));
        throw new HttpError(405, 'method_not_allowed', '只支持 GET / DELETE');
      }

      if (segments.length === 3 && third === 'avatar') {
        if (method === 'GET') {
          const avatar = store.getCharacterAvatar(id);
          const versioned = url.searchParams.has('v');
          return sendBinary(res, 200, avatar.mime, avatar.buffer, {
            'Cache-Control': versioned ? 'public, max-age=31536000, immutable' : 'no-cache',
          });
        }
        if (method === 'PUT') {
          const body = await readJson(req, { maxBytes: MAX_IMAGE_JSON_BYTES });
          return sendJson(res, 200, store.setCharacterAvatar(id, body));
        }
        throw new HttpError(405, 'method_not_allowed', '只支持 GET / PUT');
      }

      if (segments.length === 3 && third === 'derived') {
        if (method !== 'GET') throw new HttpError(405, 'method_not_allowed', '只支持 GET');
        const record = store.getCharacter(id);
        return sendJson(res, 200, { characterId: id, revision: record.revision, derived: computeDerived(record.character) });
      }

      if (segments.length === 3 && (third === 'clone' || third === 'duplicate')) {
        if (method !== 'POST') throw new HttpError(405, 'method_not_allowed', '只支持 POST');
        const body = await readJson(req, { allowEmpty: true });
        const created = store.cloneCharacter(id, { name: typeof body.name === 'string' ? body.name : null });
        return sendJson(res, 201, created, { Location: `/api/v1/characters/${encodeURIComponent(created.character.id)}` });
      }

      if (segments.length === 3 && third === 'skills') {
        if (method !== 'POST') throw new HttpError(405, 'method_not_allowed', '只支持 POST');
        const body = await readJson(req);
        const rawSkill = body.skill && typeof body.skill === 'object' && !Array.isArray(body.skill) ? body.skill : body;
        const result = store.addSkill(id, rawSkill);
        return sendJson(res, 201, result);
      }

      if (segments.length === 4 && third === 'skills' && fourth === 'official') {
        if (method !== 'POST') throw new HttpError(405, 'method_not_allowed', '只支持 POST');
        const body = await readJson(req);
        const result = store.addOfficialSkill(id, body.officialSkillId, { favorite: body.favorite === true, notes: typeof body.notes === 'string' ? body.notes : '', extraTags: Array.isArray(body.extraTags) ? body.extraTags : [] });
        return sendJson(res, result.alreadyPresent ? 200 : 201, result);
      }

      if (segments.length === 4 && third === 'skills') {
        if (method !== 'DELETE') throw new HttpError(405, 'method_not_allowed', '只支持 DELETE');
        return sendJson(res, 200, store.removeSkill(id, fourth));
      }

      if (segments.length === 4 && third === 'items' && fourth === 'official') {
        if (method !== 'POST') throw new HttpError(405, 'method_not_allowed', '只支持 POST');
        const body = await readJson(req);
        const result = store.addOfficialItem(id, body.officialItemId, { location: body.location === undefined ? 'backpack' : body.location });
        return sendJson(res, result.alreadyPresent ? 200 : 201, result);
      }
    }

    if (first === 'admin' && (second === 'official-skills' || second === 'official-items') && third === 'sync' && segments.length === 3) {
      if (disableAdminSync) throw notFound('接口不存在：' + method + ' ' + url.pathname);
      if (method !== 'POST') throw new HttpError(405, 'method_not_allowed', '只支持 POST');
      authorizeAdmin(req, adminToken);
      const body = await readJson(req, { maxBytes: MAX_SNAPSHOT_BYTES });
      const snapshot = body.snapshot && typeof body.snapshot === 'object' ? body.snapshot : body;
      const result = second === 'official-items'
        ? store.replaceOfficialItemsCatalog(snapshot, { force: body.force === true })
        : store.replaceOfficialCatalog(snapshot, { force: body.force === true });
      return sendJson(res, 200, { ok: true, ...result });
    }

    throw notFound('接口不存在：' + method + ' ' + url.pathname);
  }

  function serveIndex(req, res) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return sendEmpty(res, 405, { Allow: 'GET, HEAD' });
    let selectedPath = indexPath;
    let hotfixVersion = '';
    try {
      if (hotfixIndexPath && hotfixStatePath && existsSync(hotfixIndexPath) && existsSync(hotfixStatePath)) {
        const state = JSON.parse(readFileSync(hotfixStatePath, 'utf8'));
        const compatible = state && state.active === true
          && (!coreVersion || !state.coreVersion || state.coreVersion === coreVersion);
        if (compatible && state.status === 'verified') {
          selectedPath = hotfixIndexPath;
          hotfixVersion = String(state.version || '');
        } else if (compatible && state.status === 'pending') {
          const attempts = Number(state.attempts) || 0;
          if (attempts < 2) {
            state.attempts = attempts + 1;
            writeJsonAtomic(hotfixStatePath, state);
            selectedPath = hotfixIndexPath;
            hotfixVersion = String(state.version || '');
          } else {
            state.active = false;
            state.status = 'rolled_back';
            writeJsonAtomic(hotfixStatePath, state);
          }
        }
      }
    } catch (_error) {
      selectedPath = indexPath;
      hotfixVersion = '';
    }
    let body = null;
    try {
      body = readFileSync(selectedPath);
    } catch (_error) {
      if (selectedPath !== indexPath) {
        selectedPath = indexPath;
        hotfixVersion = '';
      }
    }
    if (body === null) {
      if (!existsSync(indexPath)) {
        const message = 'index.html not built yet. Run the frontend build first.';
        res.writeHead(503, { ...baseHeaders(), 'Content-Type': 'text/plain; charset=utf-8', 'Content-Length': Buffer.byteLength(message) });
        return res.end(message);
      }
      try {
        body = readFileSync(indexPath);
      } catch (_error) {
        const message = 'index.html is not readable. Run the frontend build first.';
        res.writeHead(503, { ...baseHeaders(), 'Content-Type': 'text/plain; charset=utf-8', 'Content-Length': Buffer.byteLength(message) });
        return res.end(message);
      }
    }
    const headers = {
      ...baseHeaders(),
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Length': body.length,
      'Cache-Control': 'no-cache',
      'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; img-src 'self' https://not-don-quixote.kdns.fr data: blob:; connect-src 'self' https://not-don-quixote.kdns.fr; font-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
    };
    if (selectedPath !== indexPath && hotfixVersion) headers['X-Shixi-Hotfix'] = hotfixVersion;
    res.writeHead(200, headers);
    res.end(req.method === 'HEAD' ? undefined : body);
  }

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || '/', 'http://localhost');
      if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
        if (!url.pathname.startsWith(`/api/${API_VERSION}/`) && url.pathname !== `/api/${API_VERSION}`) throw notFound('API 版本不存在，请使用 /api/v1');
        if (req.method === 'OPTIONS') return sendEmpty(res, 204, { Allow: 'GET, POST, PUT, DELETE, OPTIONS' });
        return await routeApi(req, res, url);
      }
      if (url.pathname === '/' || url.pathname === '/index.html') return serveIndex(req, res);
      if (url.pathname === '/favicon.ico') return sendEmpty(res, 204);
      throw notFound('页面不存在');
    } catch (error) {
      if (res.headersSent) { res.end(); return; }
      if (error instanceof HttpError) {
        const details = error.details && typeof error.details === 'object' ? error.details : {};
        return sendJson(res, error.status, { error: { code: error.code, message: error.message, ...details } });
      }
      console.error('[shixi-backend] unhandled error:', error);
      return sendJson(res, 500, { error: { code: 'internal_error', message: '服务器内部错误' } });
    }
  });
  server.store = store;
  server.once('close', () => { try { store.close(); } catch (error) { /* already closed */ } });
  return server;
}
