// 《时隙卡册》独立 Cloudflare Workers + D1 云端服务。
// 零第三方依赖；导出 default.fetch 与 handleRequest 供单元测试直接调用。

import {
  timingSafeEqualStr, hashPassword, verifyPassword, signToken, verifyToken, generateShareCode,
} from './crypto.mjs';
import {
  normalizeKind, importCatalogSnapshot, getCatalogSnapshot, getCatalogMeta, recomputeCatalogMeta,
  listOfficialSkills, getOfficialSkill, listOfficialItems, getOfficialItem,
  normalizeSkillRecord, normalizeItemRecord, CatalogError,
} from './catalog.mjs';
import {
  renderHomePage, renderSharePage, renderPartyPage, renderShareNotFound, renderErrorPage,
} from './share-page.mjs';
import { renderAdminPage } from './admin-page.mjs';

const API = '/api/cloud/v1';
const JSON_LIMIT = 256 * 1024;
const IMPORT_LIMIT = 4 * 1024 * 1024;
const SHARE_LIMIT = Math.floor(2.5 * 1024 * 1024);
const AVATAR_LIMIT = 150 * 1024;
const GALLERY_IMAGE_LIMIT = 650 * 1024;
const MAX_GALLERY = 3;
const MAX_PARTY_MEMBERS = 16;
const MAX_PARTY_INITIAL_CARDS = 12;
const PARTY_PREVIEW_LIMIT = 4;
const USER_TOKEN_TTL = 30 * 24 * 60 * 60;
const ADMIN_TOKEN_TTL = 7 * 24 * 60 * 60;
const ADMIN_COOKIE = 'shixi_admin';
const SHARE_CODE_RE = /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const encoder = new TextEncoder();

export class HttpError extends Error {
  constructor(status, code, message) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.code = code;
  }
}

function fail(status, code, message) {
  throw new HttpError(status, code, message);
}

function nowIso() {
  return new Date().toISOString();
}

function hasOwn(object, key) {
  return Boolean(object) && Object.prototype.hasOwnProperty.call(object, key);
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function parseJson(value, fallback) {
  if (typeof value !== 'string' || !value) return fallback;
  try {
    const parsed = JSON.parse(value);
    return parsed === undefined ? fallback : parsed;
  } catch {
    return fallback;
  }
}

function normalizePath(pathname) {
  let p = String(pathname || '/');
  if (!p.startsWith('/')) p = '/' + p;
  if (p.length > 1) p = p.replace(/\/+$/, '');
  return p || '/';
}

function safeDecode(segment) {
  try {
    return decodeURIComponent(segment);
  } catch {
    fail(400, 'bad_request', '路径参数编码无效');
  }
}

function byteLength(text) {
  return encoder.encode(String(text)).byteLength;
}

function json(data, status = 200, extraHeaders = {}) {
  const headers = new Headers(extraHeaders);
  headers.set('Content-Type', 'application/json; charset=utf-8');
  if (!headers.has('Cache-Control')) headers.set('Cache-Control', 'no-store');
  return new Response(JSON.stringify(data), { status, headers });
}

function html(body, status = 200, extraHeaders = {}) {
  const headers = new Headers(extraHeaders);
  headers.set('Content-Type', 'text/html; charset=utf-8');
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('Referrer-Policy', 'no-referrer');
  if (!headers.has('Cache-Control')) headers.set('Cache-Control', 'no-store');
  return new Response(body, { status, headers });
}

function applyCors(response) {
  const headers = new Headers(response.headers);
  headers.set('Access-Control-Allow-Origin', '*');
  headers.set('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  headers.set('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Shixi-Client, X-Admin-Token');
  headers.set('Access-Control-Max-Age', '86400');
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

function errorResponse(error, isApi) {
  let status = 500;
  let code = 'internal_error';
  let message = '服务器内部错误';
  if (error instanceof HttpError) {
    status = error.status;
    code = error.code || 'error';
    message = error.message;
  } else if (error && Number.isInteger(error.status) && error.status >= 400 && error.status < 500) {
    status = error.status;
    code = error.code || 'bad_request';
    message = error.message || '请求无效';
  } else {
    console.error('Unhandled cloud error:', error && error.stack ? error.stack : error);
  }
  if (isApi) return json({ ok: false, error: message, code }, status);
  if (status === 404) return html(renderErrorPage('页面不存在', '你访问的页面不存在，或者已经被移动。'), 404);
  return html(renderErrorPage('页面暂时无法打开', '云端服务暂时繁忙，请稍后再试。'), status);
}

async function readJsonBody(request, maxBytes) {
  const declared = request.headers.get('content-length');
  if (declared && Number(declared) > maxBytes) {
    fail(413, 'payload_too_large', `请求体不能超过 ${Math.floor(maxBytes / 1024)} KB`);
  }
  let raw;
  try {
    raw = await request.text();
  } catch {
    fail(400, 'invalid_body', '无法读取请求体');
  }
  if (byteLength(raw) > maxBytes) {
    fail(413, 'payload_too_large', `请求体不能超过 ${Math.floor(maxBytes / 1024)} KB`);
  }
  if (!raw.trim()) fail(400, 'invalid_json', '请求体不能为空');
  try {
    return JSON.parse(raw);
  } catch {
    fail(400, 'invalid_json', '请求体不是合法的 JSON');
  }
}

function requireBodyObject(body, message = '请求体必须是 JSON 对象') {
  if (!isPlainObject(body)) fail(400, 'bad_request', message);
  return body;
}

async function appClientFailure(request, env) {
  const configured = env && typeof env.APP_CLIENT_KEY === 'string' ? env.APP_CLIENT_KEY : '';
  if (!configured) {
    return { status: 503, code: 'app_key_not_configured', message: '云端未配置 APP_CLIENT_KEY，客户端写入已停用' };
  }
  const provided = request.headers.get('x-shixi-client') || '';
  if (!provided || !(await timingSafeEqualStr(provided, configured))) {
    return { status: 403, code: 'client_forbidden', message: '仅允许《时隙卡册》客户端执行此操作' };
  }
  return null;
}

/** Returns a JSON error Response (503/403) or null. Also exported for tests. */
export async function requireAppClient(request, env) {
  const denied = await appClientFailure(request, env);
  return denied ? json({ ok: false, error: denied.message, code: denied.code }, denied.status) : null;
}

async function assertAppClient(request, env) {
  const denied = await appClientFailure(request, env);
  if (denied) fail(denied.status, denied.code, denied.message);
}

function sessionSecret(env) {
  const secret = env && typeof env.SESSION_SECRET === 'string' ? env.SESSION_SECRET : '';
  if (!secret) fail(503, 'session_not_configured', '服务端未配置 SESSION_SECRET');
  return secret;
}

function publicUser(row) {
  return { id: row.id, email: row.email, nickname: row.nickname };
}

async function requireUser(request, env) {
  const header = request.headers.get('authorization') || '';
  const match = /^Bearer\s+(.+)$/i.exec(header);
  if (!match) fail(401, 'unauthorized', '请先登录');
  const payload = await verifyToken(match[1].trim(), (env && env.SESSION_SECRET) || '');
  if (!payload || payload.role !== 'user' || typeof payload.sub !== 'string' || !payload.sub) {
    fail(401, 'unauthorized', '登录状态已失效，请重新登录');
  }
  const row = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(payload.sub).first();
  if (!row) fail(401, 'unauthorized', '账号不存在或登录已失效');
  if (Number(row.disabled) === 1) fail(403, 'account_disabled', '账号已被禁用，请联系管理员');
  return row;
}

async function optionalUser(request, env) {
  if (!/^Bearer\s+\S+/i.test(request.headers.get('authorization') || '')) return null;
  try {
    return await requireUser(request, env);
  } catch {
    return null;
  }
}

function readCookie(request, name) {
  const header = request.headers.get('cookie') || '';
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index < 0) continue;
    if (part.slice(0, index).trim() !== name) continue;
    return part.slice(index + 1).trim();
  }
  return '';
}

async function requireAdmin(request, env) {
  let token = (request.headers.get('x-admin-token') || '').trim();
  if (!token) token = readCookie(request, ADMIN_COOKIE);
  if (!token) fail(401, 'admin_unauthorized', '请先登录管理后台');
  const payload = await verifyToken(token, (env && env.SESSION_SECRET) || '');
  if (!payload || payload.role !== 'admin') fail(401, 'admin_unauthorized', '管理员登录已失效，请重新登录');
  return payload;
}

function adminCookie(token, request, maxAge) {
  let secure = '';
  try {
    if (new URL(request.url).protocol === 'https:') secure = '; Secure';
  } catch {
    secure = '';
  }
  return `${ADMIN_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`;
}

function readPagination(url, { defaultLimit = 20, maxLimit = 100 } = {}) {
  const rawLimit = Number(url.searchParams.get('limit'));
  const rawOffset = Number(url.searchParams.get('offset'));
  const limit = Number.isFinite(rawLimit) && rawLimit >= 1 ? Math.min(maxLimit, Math.floor(rawLimit)) : defaultLimit;
  const offset = Number.isFinite(rawOffset) && rawOffset >= 0 ? Math.floor(rawOffset) : 0;
  return { limit, offset };
}

function normalizeEmail(value) {
  if (typeof value !== 'string') return '';
  return value.trim().toLowerCase();
}

function validateNickname(value) {
  if (typeof value !== 'string') return null;
  const nickname = value.trim();
  const length = Array.from(nickname).length;
  if (length < 1 || length > 24) return null;
  return nickname;
}

function validatePassword(value) {
  if (typeof value !== 'string') return false;
  const length = Array.from(value).length;
  return length >= 6 && length <= 256;
}

function splitTagsInput(value) {
  if (Array.isArray(value)) {
    const seen = new Set();
    const out = [];
    for (const item of value) {
      const tag = String(item ?? '').trim().slice(0, 40);
      if (!tag || seen.has(tag)) continue;
      seen.add(tag);
      out.push(tag);
      if (out.length >= 30) break;
    }
    return out;
  }
  if (typeof value === 'string') {
    const seen = new Set();
    const out = [];
    for (const item of value.split(/[,，、;；]+/)) {
      const tag = item.trim().slice(0, 40);
      if (!tag || seen.has(tag)) continue;
      seen.add(tag);
      out.push(tag);
      if (out.length >= 30) break;
    }
    return out;
  }
  if (value === undefined || value === null) return [];
  fail(400, 'bad_request', 'tags 必须是字符串或字符串数组');
}

function matchesQuery(haystack, q) {
  const terms = String(q || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return true;
  const lower = haystack.toLowerCase();
  return terms.every(term => lower.includes(term));
}

function accountResponse(row) {
  const user = publicUser(row);
  return { ...user, user };
}

function normalizeShareCode(value) {
  if (typeof value !== 'string') return null;
  const code = value.trim().toUpperCase();
  return SHARE_CODE_RE.test(code) ? code : null;
}

function normalizePartyCode(value) {
  if (typeof value !== 'string') return null;
  const code = value.trim().toUpperCase();
  return SHARE_CODE_RE.test(code) ? code : null;
}

async function generateUniqueShareCode(db) {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const code = generateShareCode(6);
    const exists = await db.prepare('SELECT 1 AS found FROM shared_cards WHERE code = ?').bind(code).first();
    if (!exists) return code;
  }
  fail(500, 'share_code_exhausted', '暂时无法生成分享码，请重试');
}

async function generateUniquePartyCode(db) {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const code = generateShareCode(6);
    const exists = await db.prepare('SELECT 1 AS found FROM parties WHERE code = ?').bind(code).first();
    if (!exists) return code;
  }
  fail(500, 'party_code_exhausted', '暂时无法生成小队码，请重试');
}

function imageDataUrl(value, label, maxBytes, { allowEmpty = false } = {}) {
  if (value === undefined || value === null || value === '') {
    if (allowEmpty) return '';
    fail(400, 'invalid_image', `${label} 不能为空`);
  }
  if (typeof value !== 'string') fail(400, 'invalid_image', `${label} 必须是图片 Data URL`);
  if (byteLength(value) > maxBytes) {
    fail(413, 'payload_too_large', `${label} 不能超过 ${Math.floor(maxBytes / 1024)} KB`);
  }
  if (!/^data:image\/(?:png|jpe?g|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/i.test(value)) {
    fail(400, 'invalid_image', `${label} 必须是 PNG / JPEG / WebP / GIF 的 base64 Data URL`);
  }
  const payload = value.slice(value.indexOf(',') + 1);
  if (payload.length % 4 === 1) fail(400, 'invalid_image', `${label} 的 base64 数据不合法`);
  return value;
}

function validateShareInput(body, existingRow) {
  const name = hasOwn(body, 'name') ? String(body.name ?? '').trim() : (existingRow ? existingRow.name : '');
  if (!name || Array.from(name).length > 80) fail(400, 'bad_request', '角色名不能为空，且不能超过 80 字');
  const profession = hasOwn(body, 'profession') ? String(body.profession ?? '').trim() : (existingRow ? existingRow.profession || '' : '');
  if (Array.from(profession).length > 100) fail(400, 'bad_request', '职业名称不能超过 100 字');
  let level;
  if (hasOwn(body, 'level') && body.level !== null && body.level !== '') {
    const n = Number(body.level);
    if (!Number.isInteger(n) || n < 0 || n > 9999) fail(400, 'bad_request', '等级必须是 0 到 9999 的整数');
    level = n;
  } else if (existingRow && !hasOwn(body, 'level')) {
    level = Number(existingRow.level) || 1;
  } else {
    level = 1;
  }
  let summary;
  if (hasOwn(body, 'summary')) {
    if (!isPlainObject(body.summary)) fail(400, 'bad_request', 'summary 必须是 JSON 对象');
    summary = body.summary;
  } else {
    summary = existingRow ? parseJson(existingRow.summary_json, {}) : {};
    if (!isPlainObject(summary)) summary = {};
  }
  let card;
  if (hasOwn(body, 'card')) {
    if (!isPlainObject(body.card)) fail(400, 'bad_request', 'card 必须是 JSON 对象');
    card = body.card;
  } else if (existingRow) {
    card = parseJson(existingRow.card_json, null);
    if (!isPlainObject(card)) fail(500, 'corrupt_share', '已有分享卡数据损坏，无法更新');
  } else {
    fail(400, 'bad_request', 'card 不能为空');
  }
  const avatar = hasOwn(body, 'avatarDataUrl')
    ? imageDataUrl(body.avatarDataUrl, '头像', AVATAR_LIMIT, { allowEmpty: true })
    : (existingRow ? existingRow.avatar_data_url || '' : '');
  let gallery;
  if (hasOwn(body, 'gallery')) {
    if (!Array.isArray(body.gallery)) fail(400, 'bad_request', 'gallery 必须是数组');
    if (body.gallery.length > MAX_GALLERY) fail(400, 'bad_request', `gallery 最多 ${MAX_GALLERY} 张`);
    gallery = [];
    for (let i = 0; i < body.gallery.length; i += 1) {
      const item = body.gallery[i];
      if (item === '' || item === null || item === undefined) continue;
      gallery.push(imageDataUrl(item, `第 ${i + 1} 张立绘`, GALLERY_IMAGE_LIMIT));
    }
  } else {
    gallery = existingRow ? parseJson(existingRow.gallery_json, []) : [];
    if (!Array.isArray(gallery)) gallery = [];
  }
  return {
    name,
    profession,
    level,
    summary_json: JSON.stringify(summary),
    card_json: JSON.stringify(card),
    avatar_data_url: avatar,
    gallery_json: JSON.stringify(gallery),
  };
}

function shareFromRow(row, { includeUserId = false, isOwner = false } = {}) {
  let summary = parseJson(row.summary_json, {});
  if (!isPlainObject(summary)) summary = {};
  let card = parseJson(row.card_json, {});
  if (!isPlainObject(card)) card = {};
  let gallery = parseJson(row.gallery_json, []);
  if (!Array.isArray(gallery)) gallery = [];
  return {
    code: row.code,
    ...(includeUserId ? { userId: row.user_id } : {}),
    authorName: row.author_name || '',
    name: row.name || '',
    profession: row.profession || '',
    level: Number(row.level) || 1,
    isOwner: Boolean(isOwner),
    summary,
    card,
    avatarDataUrl: row.avatar_data_url || '',
    gallery,
    views: Number(row.views) || 0,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function shareAdminFromRow(row) {
  return {
    code: row.code,
    userId: row.user_id,
    authorName: row.author_name || '',
    name: row.name || '',
    profession: row.profession || '',
    level: Number(row.level) || 1,
    views: Number(row.views) || 0,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function readPartyFields(body, existingRow) {
  const name = hasOwn(body, 'name') ? String(body.name ?? '').trim() : (existingRow ? existingRow.name : '');
  if (!name || Array.from(name).length > 40) fail(400, 'bad_request', '小队名称不能为空，且不能超过 40 字');
  const description = hasOwn(body, 'description')
    ? String(body.description ?? '').trim()
    : (existingRow ? existingRow.description || '' : '');
  if (Array.from(description).length > 500) fail(400, 'bad_request', '小队简介不能超过 500 字');
  const gmName = hasOwn(body, 'gmName')
    ? String(body.gmName ?? '').trim()
    : (existingRow ? existingRow.gm_name || '' : '');
  if (Array.from(gmName).length > 30) fail(400, 'bad_request', 'GM 署名不能超过 30 字');
  return { name, description, gmName };
}

function readPartyInitialCards(value) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) fail(400, 'bad_request', 'cardCodes 必须是分享码数组');
  const seen = new Set();
  const codes = [];
  for (const item of value) {
    const code = normalizeShareCode(item);
    if (!code || seen.has(code)) continue;
    seen.add(code);
    codes.push(code);
  }
  if (codes.length > MAX_PARTY_INITIAL_CARDS) {
    fail(400, 'bad_request', `初始小队成员最多 ${MAX_PARTY_INITIAL_CARDS} 名`);
  }
  return codes;
}

function readPartyRoleNote(value) {
  const note = String(value ?? '').trim();
  if (Array.from(note).length > 500) fail(400, 'bad_request', '小队定位备注不能超过 500 字');
  return note;
}

async function loadPartyDetail(db, code, viewer) {
  const party = await db.prepare('SELECT * FROM parties WHERE code = ?').bind(code).first();
  if (!party) return null;
  const result = await db.prepare(
    `SELECT pm.card_code, pm.added_by, pm.role_note, pm.sort_order, pm.added_at,
            sc.code AS share_code, sc.user_id, sc.author_name, sc.name, sc.profession, sc.level,
            sc.summary_json, sc.card_json, sc.avatar_data_url, sc.gallery_json, sc.views,
            sc.created_at AS share_created_at, sc.updated_at AS share_updated_at
       FROM party_members pm
       LEFT JOIN shared_cards sc ON sc.code = pm.card_code
      WHERE pm.party_code = ?
      ORDER BY pm.sort_order ASC, pm.added_at ASC`,
  ).bind(code).all();
  const members = [];
  for (const row of result.results || []) {
    if (!row.share_code) continue;
    const cardRow = {
      code: row.share_code,
      user_id: row.user_id,
      author_name: row.author_name,
      name: row.name,
      profession: row.profession,
      level: row.level,
      summary_json: row.summary_json,
      card_json: row.card_json,
      avatar_data_url: row.avatar_data_url,
      gallery_json: row.gallery_json,
      views: row.views,
      created_at: row.share_created_at,
      updated_at: row.share_updated_at,
    };
    members.push({
      cardCode: row.card_code,
      roleNote: row.role_note || '',
      sortOrder: Number(row.sort_order) || 0,
      addedAt: row.added_at,
      canRemove: Boolean(viewer && (viewer.id === party.user_id || viewer.id === row.user_id)),
      share: shareFromRow(cardRow, {
        includeUserId: false,
        isOwner: Boolean(viewer && viewer.id === row.user_id),
      }),
    });
  }
  return {
    code: party.code,
    creatorName: party.creator_name || '',
    name: party.name || '',
    description: party.description || '',
    gmName: party.gm_name || '',
    createdAt: party.created_at,
    updatedAt: party.updated_at,
    isOwner: Boolean(viewer && viewer.id === party.user_id),
    members,
  };
}

async function listPartySummaries(db, { viewer = null, mine = false, q = '' } = {}) {
  const [partyResult, memberResult] = await Promise.all([
    db.prepare('SELECT * FROM parties ORDER BY updated_at DESC, code ASC').all(),
    db.prepare(
      `SELECT pm.party_code, pm.card_code, pm.role_note, pm.sort_order, pm.added_at,
              sc.code AS card_found, sc.name, sc.profession, sc.level, sc.avatar_data_url
         FROM party_members pm
         LEFT JOIN shared_cards sc ON sc.code = pm.card_code
        ORDER BY pm.party_code ASC, pm.sort_order ASC, pm.added_at ASC`,
    ).all(),
  ]);
  const membersByParty = new Map();
  for (const row of memberResult.results || []) {
    if (!row.card_found) continue;
    const list = membersByParty.get(row.party_code) || [];
    list.push({
      cardCode: row.card_code,
      name: row.name || '',
      profession: row.profession || '',
      level: Number(row.level) || 1,
      avatarDataUrl: row.avatar_data_url || '',
      roleNote: row.role_note || '',
    });
    membersByParty.set(row.party_code, list);
  }
  const items = [];
  for (const row of partyResult.results || []) {
    if (mine && (!viewer || row.user_id !== viewer.id)) continue;
    const haystack = [
      row.code, row.name, row.description || '', row.gm_name || '', row.creator_name || '',
    ].join('\n');
    if (!matchesQuery(haystack, q)) continue;
    const members = membersByParty.get(row.code) || [];
    items.push({
      code: row.code,
      creatorName: row.creator_name || '',
      name: row.name || '',
      description: row.description || '',
      gmName: row.gm_name || '',
      memberCount: members.length,
      membersPreview: members.slice(0, PARTY_PREVIEW_LIMIT),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      isOwner: Boolean(viewer && viewer.id === row.user_id),
    });
  }
  return items;
}

function workshopFromRow(row, { includeUserId = true } = {}) {
  let tags = parseJson(row.tags_json, []);
  if (!Array.isArray(tags)) tags = [];
  let payload = parseJson(row.payload_json, null);
  return {
    id: row.id,
    ...(includeUserId ? { userId: row.user_id } : {}),
    kind: row.kind,
    title: row.title,
    authorName: row.author_name || '',
    professionCode: row.profession_code || '',
    tags,
    summary: row.summary || '',
    payload,
    downloads: Number(row.downloads) || 0,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function readWorkshopInput(body, existingRow) {
  const row = existingRow || null;
  let kind;
  if (hasOwn(body, 'kind')) kind = String(body.kind ?? '').trim().toLowerCase();
  else kind = row ? row.kind : 'skill';
  if (!/^[a-z][a-z0-9_-]{0,31}$/.test(kind)) fail(400, 'bad_request', '作品类型 kind 不合法');
  const title = hasOwn(body, 'title') ? String(body.title ?? '').trim() : (row ? row.title : '');
  if (!title || Array.from(title).length > 100) fail(400, 'bad_request', '标题不能为空，且不能超过 100 字');
  let professionCode;
  if (hasOwn(body, 'professionCode')) professionCode = String(body.professionCode ?? '').trim();
  else if (hasOwn(body, 'profession')) professionCode = String(body.profession ?? '').trim();
  else professionCode = row ? row.profession_code || '' : '';
  if (Array.from(professionCode).length > 64) fail(400, 'bad_request', 'professionCode 不能超过 64 字');
  let tags;
  if (hasOwn(body, 'tags')) tags = splitTagsInput(body.tags);
  else {
    tags = row ? parseJson(row.tags_json, []) : [];
    if (!Array.isArray(tags)) tags = [];
  }
  const summary = hasOwn(body, 'summary') ? String(body.summary ?? '') : (row ? row.summary || '' : '');
  if (Array.from(summary).length > 5000) fail(400, 'bad_request', '摘要不能超过 5000 字');
  let payloadJson;
  if (hasOwn(body, 'payload')) {
    if (body.payload === null || body.payload === undefined) fail(400, 'bad_request', 'payload 不能为空');
    payloadJson = JSON.stringify(body.payload);
  } else if (hasOwn(body, 'payload_json')) {
    let parsedPayload;
    if (typeof body.payload_json === 'string') {
      try {
        parsedPayload = JSON.parse(body.payload_json);
      } catch {
        fail(400, 'bad_request', 'payload_json 不是合法 JSON');
      }
    } else {
      parsedPayload = body.payload_json;
    }
    if (parsedPayload === null || parsedPayload === undefined) fail(400, 'bad_request', 'payload 不能为空');
    payloadJson = JSON.stringify(parsedPayload);
  } else {
    payloadJson = row ? row.payload_json : null;
    if (!payloadJson) fail(400, 'bad_request', 'payload 不能为空');
  }
  if (payloadJson === 'null' || payloadJson === 'undefined') fail(400, 'bad_request', 'payload 不能为空');
  if (byteLength(payloadJson) > 200 * 1024) fail(413, 'payload_too_large', 'payload 不能超过 200 KB');
  return {
    kind,
    title,
    profession_code: professionCode,
    tags_json: JSON.stringify(tags),
    summary,
    payload_json: payloadJson,
  };
}

// ---------- SQL helpers for official catalog edits ----------

async function insertOfficialSkill(db, item, sortOrder, now) {
  await db.prepare(
    `INSERT INTO official_skills
     (id, name, name_raw, profession, profession_code, tags_json, effect, notes, raw_text, fields_json, source_json, sort_order, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(
    item.id, item.name, item.nameRaw, item.profession, item.professionCode, JSON.stringify(item.tags),
    item.effect, item.notes, item.rawText, JSON.stringify(item.fields), JSON.stringify(item.source), sortOrder, now,
  ).run();
}

async function updateOfficialSkill(db, item, now) {
  await db.prepare(
    `UPDATE official_skills SET
       name = ?, name_raw = ?, profession = ?, profession_code = ?, tags_json = ?, effect = ?, notes = ?,
       raw_text = ?, fields_json = ?, source_json = ?, updated_at = ?
     WHERE id = ?`,
  ).bind(
    item.name, item.nameRaw, item.profession, item.professionCode, JSON.stringify(item.tags),
    item.effect, item.notes, item.rawText, JSON.stringify(item.fields), JSON.stringify(item.source), now, item.id,
  ).run();
}

async function insertOfficialItem(db, item, sortOrder, now) {
  await db.prepare(
    `INSERT INTO official_items
     (id, name, name_raw, sheet_name, sheet_code, kind, kind_label, quality, type, summary, effect, notes, raw_text, price_json, fields_json, source_json, sort_order, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(
    item.id, item.name, item.nameRaw, item.sheetName, item.sheetCode, item.kind, item.kindLabel,
    item.quality, item.type, item.summary, item.effect, item.notes, item.rawText,
    JSON.stringify(item.price), JSON.stringify(item.fields), JSON.stringify(item.source), sortOrder, now,
  ).run();
}

async function updateOfficialItem(db, item, now) {
  await db.prepare(
    `UPDATE official_items SET
       name = ?, name_raw = ?, sheet_name = ?, sheet_code = ?, kind = ?, kind_label = ?, quality = ?, type = ?,
       summary = ?, effect = ?, notes = ?, raw_text = ?, price_json = ?, fields_json = ?, source_json = ?, updated_at = ?
     WHERE id = ?`,
  ).bind(
    item.name, item.nameRaw, item.sheetName, item.sheetCode, item.kind, item.kindLabel, item.quality, item.type,
    item.summary, item.effect, item.notes, item.rawText, JSON.stringify(item.price),
    JSON.stringify(item.fields), JSON.stringify(item.source), now, item.id,
  ).run();
}

// ---------- Home / share page ----------

async function handleHome(db) {
  const [skills, items, workshop, shares, parties] = await Promise.all([
    db.prepare('SELECT COUNT(*) AS n FROM official_skills').first(),
    db.prepare('SELECT COUNT(*) AS n FROM official_items').first(),
    db.prepare("SELECT COUNT(*) AS n FROM workshop_items WHERE status = 'published'").first(),
    db.prepare('SELECT COUNT(*) AS n FROM shared_cards').first(),
    db.prepare('SELECT COUNT(*) AS n FROM parties').first(),
  ]);
  return html(renderHomePage({
    stats: {
      skillCount: Number(skills && skills.n) || 0,
      itemCount: Number(items && items.n) || 0,
      workshopCount: Number(workshop && workshop.n) || 0,
      shareCount: Number(shares && shares.n) || 0,
      partyCount: Number(parties && parties.n) || 0,
    },
  }));
}

async function handleSharePage(db, url, rawCode) {
  const code = normalizeShareCode(rawCode);
  if (!code) return html(renderShareNotFound(), 404);
  let row = await db.prepare('SELECT * FROM shared_cards WHERE code = ?').bind(code).first();
  if (!row) return html(renderShareNotFound(), 404);
  if (url.searchParams.get('noCount') !== '1') {
    await db.prepare('UPDATE shared_cards SET views = views + 1 WHERE code = ?').bind(code).run();
    row = { ...row, views: Number(row.views || 0) + 1 };
  }
  const share = shareFromRow(row, { includeUserId: false });
  return html(renderSharePage(share, { shareUrl: url.origin + '/s/' + encodeURIComponent(code) }));
}

async function handlePartyPage(db, url, rawCode) {
  const code = normalizePartyCode(rawCode);
  if (!code) return html(renderErrorPage('没有找到这支小队', '小队码可能输入有误，或者队长已经解散了小队。'), 404);
  const party = await loadPartyDetail(db, code, null);
  if (!party) return html(renderErrorPage('没有找到这支小队', '小队码可能输入有误，或者队长已经解散了小队。'), 404);
  return html(renderPartyPage(party, { partyUrl: url.origin + '/p/' + encodeURIComponent(code) }));
}

// ---------- Auth handlers ----------

async function handleRegister(request, env) {
  await assertAppClient(request, env);
  const body = requireBodyObject(await readJsonBody(request, JSON_LIMIT));
  const email = normalizeEmail(body.email);
  if (!email || email.length > 254 || !EMAIL_RE.test(email)) fail(400, 'bad_request', '邮箱格式不正确');
  const nickname = validateNickname(body.nickname);
  if (!nickname) fail(400, 'bad_request', '昵称不能为空，且不能超过 24 字');
  if (!validatePassword(body.password)) fail(400, 'bad_request', '密码至少 6 位，且不能超过 256 位');
  const existing = await env.DB.prepare('SELECT id FROM users WHERE email = ?').bind(email).first();
  if (existing) fail(409, 'email_taken', '该邮箱已经注册');
  const now = nowIso();
  const id = `usr_${crypto.randomUUID()}`;
  const passwordHash = await hashPassword(body.password);
  try {
    await env.DB.prepare(
      'INSERT INTO users (id, email, nickname, password_hash, disabled, created_at, updated_at) VALUES (?, ?, ?, ?, 0, ?, ?)',
    ).bind(id, email, nickname, passwordHash, now, now).run();
  } catch (error) {
    if (/unique|constraint/i.test(String(error && error.message))) fail(409, 'email_taken', '该邮箱已经注册');
    throw error;
  }
  return json({ ok: true, user: publicUser({ id, email, nickname }) }, 201);
}

async function handleLogin(request, env) {
  const secret = sessionSecret(env);
  const body = requireBodyObject(await readJsonBody(request, JSON_LIMIT));
  const email = normalizeEmail(body.email);
  const password = typeof body.password === 'string' ? body.password : '';
  if (!email || !password) fail(400, 'bad_request', '请输入邮箱和密码');
  const row = await env.DB.prepare('SELECT * FROM users WHERE email = ?').bind(email).first();
  if (!row || !(await verifyPassword(password, row.password_hash))) fail(401, 'invalid_credentials', '邮箱或密码错误');
  if (Number(row.disabled) === 1) fail(403, 'account_disabled', '账号已被禁用，请联系管理员');
  const token = await signToken({ role: 'user', sub: row.id, email: row.email }, secret, USER_TOKEN_TTL);
  return json({
    ok: true,
    token,
    tokenType: 'Bearer',
    expiresIn: USER_TOKEN_TTL,
    ...accountResponse(row),
  });
}

async function handleMe(request, env) {
  const user = await requireUser(request, env);
  return json({ ok: true, user: publicUser(user) });
}

async function handleProfile(request, env) {
  const user = await requireUser(request, env);
  const body = requireBodyObject(await readJsonBody(request, JSON_LIMIT));
  let nickname = user.nickname;
  if (hasOwn(body, 'nickname')) {
    const next = validateNickname(body.nickname);
    if (!next) fail(400, 'bad_request', '昵称不能为空，且不能超过 24 字');
    nickname = next;
  }
  let passwordHash = user.password_hash;
  const newPassword = hasOwn(body, 'newPassword') ? body.newPassword : (hasOwn(body, 'password') ? body.password : undefined);
  if (newPassword !== undefined) {
    if (!validatePassword(newPassword)) fail(400, 'bad_request', '新密码至少 6 位，且不能超过 256 位');
    const current = hasOwn(body, 'currentPassword') ? body.currentPassword : (hasOwn(body, 'oldPassword') ? body.oldPassword : undefined);
    if (current !== undefined) {
      if (typeof current !== 'string' || !(await verifyPassword(current, user.password_hash))) {
        fail(403, 'invalid_current_password', '当前密码不正确');
      }
    }
    passwordHash = await hashPassword(newPassword);
  }
  await env.DB.prepare('UPDATE users SET nickname = ?, password_hash = ?, updated_at = ? WHERE id = ?')
    .bind(nickname, passwordHash, nowIso(), user.id).run();
  return json({ ok: true, user: publicUser({ id: user.id, email: user.email, nickname }) });
}

// ---------- Workshop handlers ----------

async function handleWorkshopList(request, env, url) {
  const mine = ['1', 'true'].includes(url.searchParams.get('mine') || '');
  let viewer = null;
  if (mine) viewer = await requireUser(request, env);
  const kind = (url.searchParams.get('kind') || '').trim();
  const profession = (url.searchParams.get('profession') || '').trim();
  const q = (url.searchParams.get('q') || '').trim();
  const { limit, offset } = readPagination(url, { defaultLimit: 20, maxLimit: 100 });
  let sql = 'SELECT * FROM workshop_items WHERE 1 = 1';
  const params = [];
  if (mine) {
    sql += ' AND user_id = ?';
    params.push(viewer.id);
  } else {
    sql += " AND status = 'published'";
  }
  if (kind) {
    sql += ' AND kind = ?';
    params.push(kind);
  }
  if (profession) {
    sql += ' AND profession_code = ?';
    params.push(profession);
  }
  sql += ' ORDER BY updated_at DESC, id DESC';
  const result = await env.DB.prepare(sql).bind(...params).all();
  let items = (result.results || []).map(row => workshopFromRow(row, { includeUserId: mine }));
  if (q) {
    items = items.filter(item => matchesQuery([
      item.title, item.summary, item.authorName, item.professionCode, item.kind,
      item.tags.join(' '), JSON.stringify(item.payload),
    ].join('\n'), q));
  }
  const total = items.length;
  return json({ ok: true, items: items.slice(offset, offset + limit), total, limit, offset });
}

async function handleWorkshopCreate(request, env) {
  await assertAppClient(request, env);
  const user = await requireUser(request, env);
  const body = requireBodyObject(await readJsonBody(request, JSON_LIMIT));
  const input = readWorkshopInput(body, null);
  const id = `ws_${crypto.randomUUID()}`;
  const now = nowIso();
  await env.DB.prepare(
    `INSERT INTO workshop_items
     (id, user_id, kind, title, author_name, profession_code, tags_json, summary, payload_json, downloads, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'published', ?, ?)`,
  ).bind(id, user.id, input.kind, input.title, user.nickname, input.profession_code, input.tags_json, input.summary, input.payload_json, now, now).run();
  const row = await env.DB.prepare('SELECT * FROM workshop_items WHERE id = ?').bind(id).first();
  return json({ ok: true, item: workshopFromRow(row, { includeUserId: true }) }, 201);
}

async function handleWorkshopUpdate(request, env, id) {
  await assertAppClient(request, env);
  const user = await requireUser(request, env);
  const row = await env.DB.prepare('SELECT * FROM workshop_items WHERE id = ?').bind(id).first();
  if (!row) fail(404, 'workshop_not_found', '工坊作品不存在');
  if (row.user_id !== user.id) fail(403, 'forbidden', '只能编辑自己发布的作品');
  const body = requireBodyObject(await readJsonBody(request, JSON_LIMIT));
  const input = readWorkshopInput(body, row);
  const now = nowIso();
  await env.DB.prepare(
    `UPDATE workshop_items SET kind = ?, title = ?, author_name = ?, profession_code = ?, tags_json = ?, summary = ?, payload_json = ?, updated_at = ?
     WHERE id = ?`,
  ).bind(input.kind, input.title, user.nickname, input.profession_code, input.tags_json, input.summary, input.payload_json, now, id).run();
  const updated = await env.DB.prepare('SELECT * FROM workshop_items WHERE id = ?').bind(id).first();
  return json({ ok: true, item: workshopFromRow(updated, { includeUserId: true }) });
}

async function handleWorkshopDelete(request, env, id) {
  await assertAppClient(request, env);
  const user = await requireUser(request, env);
  const row = await env.DB.prepare('SELECT * FROM workshop_items WHERE id = ?').bind(id).first();
  if (!row) fail(404, 'workshop_not_found', '工坊作品不存在');
  if (row.user_id !== user.id) fail(403, 'forbidden', '只能撤回自己发布的作品');
  await env.DB.prepare('DELETE FROM workshop_items WHERE id = ?').bind(id).run();
  return json({ ok: true, id });
}

async function handleWorkshopGet(request, env, id) {
  const row = await env.DB.prepare('SELECT * FROM workshop_items WHERE id = ?').bind(id).first();
  if (!row) fail(404, 'workshop_not_found', '工坊作品不存在');
  if (row.status !== 'published') {
    const viewer = await optionalUser(request, env);
    if (!viewer || viewer.id !== row.user_id) fail(404, 'workshop_not_found', '工坊作品不存在');
    return json({ ok: true, item: workshopFromRow(row, { includeUserId: true }) });
  }
  return json({ ok: true, item: workshopFromRow(row, { includeUserId: false }) });
}

async function handleWorkshopDownload(env, id) {
  const row = await env.DB.prepare('SELECT * FROM workshop_items WHERE id = ?').bind(id).first();
  if (!row || row.status !== 'published') fail(404, 'workshop_not_found', '工坊作品不存在或已下架');
  await env.DB.prepare("UPDATE workshop_items SET downloads = downloads + 1 WHERE id = ? AND status = 'published'").bind(id).run();
  const updated = await env.DB.prepare('SELECT downloads FROM workshop_items WHERE id = ?').bind(id).first();
  return json({ ok: true, id, downloads: Number(updated && updated.downloads) || 0 });
}

// ---------- Share handlers ----------

async function handleSharesList(request, env, url) {
  const mine = ['1', 'true'].includes(url.searchParams.get('mine') || '');
  let viewer = await optionalUser(request, env);
  if (mine && !viewer) viewer = await requireUser(request, env);
  const q = (url.searchParams.get('q') || '').trim();
  const profession = (url.searchParams.get('profession') || '').trim().toLowerCase();
  const { limit, offset } = readPagination(url, { defaultLimit: 50, maxLimit: 100 });
  const result = await env.DB.prepare(
    `SELECT code, user_id, author_name, name, profession, level, summary_json, avatar_data_url, views, created_at, updated_at
       FROM shared_cards
      ORDER BY updated_at DESC, code ASC`,
  ).all();
  const rows = (result.results || []).filter(row => {
    if (mine && row.user_id !== viewer.id) return false;
    if (profession && !String(row.profession || '').toLowerCase().includes(profession)) return false;
    if (q && !matchesQuery([row.code, row.name, row.profession, row.author_name].join('\n'), q)) return false;
    return true;
  });
  const items = rows.slice(offset, offset + limit).map(row => {
    let summary = parseJson(row.summary_json, {});
    if (!isPlainObject(summary)) summary = {};
    return {
      code: row.code,
      authorName: row.author_name || '',
      name: row.name || '',
      profession: row.profession || '',
      level: Number(row.level) || 1,
      summary,
      avatarDataUrl: row.avatar_data_url || '',
      views: Number(row.views) || 0,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      isOwner: Boolean(viewer && viewer.id === row.user_id),
    };
  });
  return json({ ok: true, items, total: rows.length });
}

async function handleShareMine(request, env) {
  const user = await requireUser(request, env);
  const result = await env.DB.prepare('SELECT * FROM shared_cards WHERE user_id = ? ORDER BY updated_at DESC, code ASC').bind(user.id).all();
  return json({ ok: true, items: (result.results || []).map(row => shareFromRow(row, { includeUserId: false, isOwner: true })) });
}

async function handleShareGet(request, env, url, rawCode) {
  const code = normalizeShareCode(rawCode);
  if (!code) fail(404, 'share_not_found', '分享卡不存在或已撤回');
  let row = await env.DB.prepare('SELECT * FROM shared_cards WHERE code = ?').bind(code).first();
  if (!row) fail(404, 'share_not_found', '分享卡不存在或已撤回');
  if (url.searchParams.get('noCount') !== '1') {
    await env.DB.prepare('UPDATE shared_cards SET views = views + 1 WHERE code = ?').bind(code).run();
    row = { ...row, views: Number(row.views || 0) + 1 };
  }
  const viewer = await optionalUser(request, env);
  return json({
    ok: true,
    share: shareFromRow(row, { includeUserId: false, isOwner: Boolean(viewer && viewer.id === row.user_id) }),
  });
}

async function handleShareCreate(request, env) {
  await assertAppClient(request, env);
  const user = await requireUser(request, env);
  const body = requireBodyObject(await readJsonBody(request, SHARE_LIMIT));
  let existing = null;
  if (typeof body.code === 'string' && body.code.trim()) {
    const requested = normalizeShareCode(body.code);
    if (requested) {
      const row = await env.DB.prepare('SELECT * FROM shared_cards WHERE code = ?').bind(requested).first();
      if (row && row.user_id === user.id) existing = row;
    }
  }
  const values = validateShareInput(body, existing);
  const now = nowIso();
  if (existing) {
    await env.DB.prepare(
      `UPDATE shared_cards SET author_name = ?, name = ?, profession = ?, level = ?, summary_json = ?, card_json = ?, avatar_data_url = ?, gallery_json = ?, updated_at = ?
       WHERE code = ?`,
    ).bind(user.nickname, values.name, values.profession, values.level, values.summary_json, values.card_json, values.avatar_data_url, values.gallery_json, now, existing.code).run();
    const updated = await env.DB.prepare('SELECT * FROM shared_cards WHERE code = ?').bind(existing.code).first();
    return json({ ok: true, created: false, share: shareFromRow(updated, { includeUserId: true, isOwner: true }) });
  }
  const code = await generateUniqueShareCode(env.DB);
  await env.DB.prepare(
    `INSERT INTO shared_cards
     (code, user_id, author_name, name, profession, level, summary_json, card_json, avatar_data_url, gallery_json, views, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
  ).bind(code, user.id, user.nickname, values.name, values.profession, values.level, values.summary_json, values.card_json, values.avatar_data_url, values.gallery_json, now, now).run();
  const row = await env.DB.prepare('SELECT * FROM shared_cards WHERE code = ?').bind(code).first();
  return json({ ok: true, created: true, share: shareFromRow(row, { includeUserId: true, isOwner: true }) }, 201);
}

async function handleShareUpdate(request, env, rawCode) {
  await assertAppClient(request, env);
  const user = await requireUser(request, env);
  const code = normalizeShareCode(rawCode);
  if (!code) fail(404, 'share_not_found', '分享卡不存在或已撤回');
  const row = await env.DB.prepare('SELECT * FROM shared_cards WHERE code = ?').bind(code).first();
  if (!row) fail(404, 'share_not_found', '分享卡不存在或已撤回');
  if (row.user_id !== user.id) fail(403, 'forbidden', '只能修改自己发布的分享卡');
  const body = requireBodyObject(await readJsonBody(request, SHARE_LIMIT));
  const values = validateShareInput(body, row);
  const now = nowIso();
  await env.DB.prepare(
    `UPDATE shared_cards SET author_name = ?, name = ?, profession = ?, level = ?, summary_json = ?, card_json = ?, avatar_data_url = ?, gallery_json = ?, updated_at = ?
     WHERE code = ?`,
  ).bind(user.nickname, values.name, values.profession, values.level, values.summary_json, values.card_json, values.avatar_data_url, values.gallery_json, now, code).run();
  const updated = await env.DB.prepare('SELECT * FROM shared_cards WHERE code = ?').bind(code).first();
  return json({ ok: true, share: shareFromRow(updated, { includeUserId: true, isOwner: true }) });
}

async function handleShareDelete(request, env, rawCode) {
  await assertAppClient(request, env);
  const user = await requireUser(request, env);
  const code = normalizeShareCode(rawCode);
  if (!code) fail(404, 'share_not_found', '分享卡不存在或已撤回');
  const row = await env.DB.prepare('SELECT * FROM shared_cards WHERE code = ?').bind(code).first();
  if (!row) fail(404, 'share_not_found', '分享卡不存在或已撤回');
  if (row.user_id !== user.id) fail(403, 'forbidden', '只能删除自己发布的分享卡');
  await env.DB.prepare('DELETE FROM shared_cards WHERE code = ?').bind(code).run();
  return json({ ok: true, code });
}

// ---------- Party handlers ----------

async function handlePartiesList(request, env, url) {
  const mine = ['1', 'true'].includes(url.searchParams.get('mine') || '');
  let viewer = await optionalUser(request, env);
  if (mine && !viewer) viewer = await requireUser(request, env);
  const q = (url.searchParams.get('q') || '').trim();
  const { limit, offset } = readPagination(url, { defaultLimit: 50, maxLimit: 100 });
  const items = await listPartySummaries(env.DB, { viewer, mine: mine && Boolean(viewer), q });
  return json({ ok: true, items: items.slice(offset, offset + limit), total: items.length });
}

async function handlePartyGet(request, env, rawCode) {
  const code = normalizePartyCode(rawCode);
  if (!code) fail(404, 'party_not_found', '小队不存在或已解散');
  const viewer = await optionalUser(request, env);
  const party = await loadPartyDetail(env.DB, code, viewer);
  if (!party) fail(404, 'party_not_found', '小队不存在或已解散');
  return json({ ok: true, party });
}

async function handlePartyCreate(request, env) {
  await assertAppClient(request, env);
  const user = await requireUser(request, env);
  const body = requireBodyObject(await readJsonBody(request, JSON_LIMIT));
  const fields = readPartyFields(body, null);
  const requestedCodes = readPartyInitialCards(body.cardCodes);
  const cardCodes = [];
  for (const cardCode of requestedCodes) {
    const card = await env.DB.prepare('SELECT code FROM shared_cards WHERE code = ?').bind(cardCode).first();
    if (card) cardCodes.push(cardCode);
  }
  const code = await generateUniquePartyCode(env.DB);
  const now = nowIso();
  await env.DB.prepare(
    `INSERT INTO parties (code, user_id, creator_name, name, description, gm_name, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(code, user.id, user.nickname, fields.name, fields.description, fields.gmName, now, now).run();
  for (let index = 0; index < cardCodes.length; index += 1) {
    await env.DB.prepare(
      `INSERT INTO party_members (party_code, card_code, added_by, role_note, sort_order, added_at)
       VALUES (?, ?, ?, '', ?, ?)`,
    ).bind(code, cardCodes[index], user.id, index, now).run();
  }
  const party = await loadPartyDetail(env.DB, code, user);
  return json({ ok: true, party }, 201);
}

async function handlePartyUpdate(request, env, rawCode) {
  await assertAppClient(request, env);
  const user = await requireUser(request, env);
  const code = normalizePartyCode(rawCode);
  if (!code) fail(404, 'party_not_found', '小队不存在或已解散');
  const row = await env.DB.prepare('SELECT * FROM parties WHERE code = ?').bind(code).first();
  if (!row) fail(404, 'party_not_found', '小队不存在或已解散');
  if (row.user_id !== user.id) fail(403, 'forbidden', '只有小队创建者可以编辑小队');
  const body = requireBodyObject(await readJsonBody(request, JSON_LIMIT));
  const fields = readPartyFields(body, row);
  const now = nowIso();
  await env.DB.prepare(
    'UPDATE parties SET name = ?, description = ?, gm_name = ?, updated_at = ? WHERE code = ?',
  ).bind(fields.name, fields.description, fields.gmName, now, code).run();
  const party = await loadPartyDetail(env.DB, code, user);
  return json({ ok: true, party });
}

async function handlePartyDelete(request, env, rawCode) {
  await assertAppClient(request, env);
  const user = await requireUser(request, env);
  const code = normalizePartyCode(rawCode);
  if (!code) fail(404, 'party_not_found', '小队不存在或已解散');
  const row = await env.DB.prepare('SELECT * FROM parties WHERE code = ?').bind(code).first();
  if (!row) fail(404, 'party_not_found', '小队不存在或已解散');
  if (row.user_id !== user.id) fail(403, 'forbidden', '只有小队创建者可以解散小队');
  await env.DB.prepare('DELETE FROM party_members WHERE party_code = ?').bind(code).run();
  await env.DB.prepare('DELETE FROM parties WHERE code = ?').bind(code).run();
  return json({ ok: true, code });
}

async function handlePartyAddMember(request, env, rawCode) {
  await assertAppClient(request, env);
  const user = await requireUser(request, env);
  const code = normalizePartyCode(rawCode);
  if (!code) fail(404, 'party_not_found', '小队不存在或已解散');
  const party = await env.DB.prepare('SELECT * FROM parties WHERE code = ?').bind(code).first();
  if (!party) fail(404, 'party_not_found', '小队不存在或已解散');
  const body = requireBodyObject(await readJsonBody(request, JSON_LIMIT));
  const cardCode = normalizeShareCode(body.cardCode);
  if (!cardCode) fail(400, 'bad_request', '请提供有效的角色分享码');
  const card = await env.DB.prepare('SELECT * FROM shared_cards WHERE code = ?').bind(cardCode).first();
  if (!card) fail(404, 'share_not_found', '分享卡不存在或已撤回');
  if (party.user_id !== user.id && card.user_id !== user.id) {
    fail(403, 'forbidden', '只有小队创建者或该角色卡的上传者可以加入成员');
  }
  const existing = await env.DB.prepare(
    'SELECT * FROM party_members WHERE party_code = ? AND card_code = ?',
  ).bind(code, cardCode).first();
  const now = nowIso();
  if (existing) {
    if (hasOwn(body, 'roleNote')) {
      const roleNote = readPartyRoleNote(body.roleNote);
      await env.DB.prepare(
        'UPDATE party_members SET role_note = ? WHERE party_code = ? AND card_code = ?',
      ).bind(roleNote, code, cardCode).run();
    }
    await env.DB.prepare('UPDATE parties SET updated_at = ? WHERE code = ?').bind(now, code).run();
    const updated = await loadPartyDetail(env.DB, code, user);
    return json({ ok: true, party: updated });
  }
  await env.DB.prepare(
    'DELETE FROM party_members WHERE party_code = ? AND NOT EXISTS (SELECT 1 FROM shared_cards sc WHERE sc.code = party_members.card_code)',
  ).bind(code).run();
  const countRow = await env.DB.prepare('SELECT COUNT(*) AS n FROM party_members WHERE party_code = ?').bind(code).first();
  if ((Number(countRow && countRow.n) || 0) >= MAX_PARTY_MEMBERS) {
    fail(400, 'party_full', `小队成员已满（最多 ${MAX_PARTY_MEMBERS} 名）`);
  }
  const maxRow = await env.DB.prepare(
    'SELECT COALESCE(MAX(sort_order), -1) AS max_order FROM party_members WHERE party_code = ?',
  ).bind(code).first();
  const roleNote = hasOwn(body, 'roleNote') ? readPartyRoleNote(body.roleNote) : '';
  const maxOrder = maxRow && maxRow.max_order !== null && maxRow.max_order !== undefined && Number.isFinite(Number(maxRow.max_order))
    ? Number(maxRow.max_order)
    : -1;
  const sortOrder = maxOrder + 1;
  await env.DB.prepare(
    `INSERT INTO party_members (party_code, card_code, added_by, role_note, sort_order, added_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).bind(code, cardCode, user.id, roleNote, sortOrder, now).run();
  await env.DB.prepare('UPDATE parties SET updated_at = ? WHERE code = ?').bind(now, code).run();
  const updated = await loadPartyDetail(env.DB, code, user);
  return json({ ok: true, party: updated });
}

async function handlePartyRemoveMember(request, env, rawCode, rawCardCode) {
  await assertAppClient(request, env);
  const user = await requireUser(request, env);
  const code = normalizePartyCode(rawCode);
  if (!code) fail(404, 'party_not_found', '小队不存在或已解散');
  const party = await env.DB.prepare('SELECT * FROM parties WHERE code = ?').bind(code).first();
  if (!party) fail(404, 'party_not_found', '小队不存在或已解散');
  const cardCode = normalizeShareCode(rawCardCode);
  if (!cardCode) fail(404, 'party_member_not_found', '该成员不在小队中');
  const member = await env.DB.prepare(
    'SELECT * FROM party_members WHERE party_code = ? AND card_code = ?',
  ).bind(code, cardCode).first();
  if (!member) fail(404, 'party_member_not_found', '该成员不在小队中');
  const card = await env.DB.prepare('SELECT user_id FROM shared_cards WHERE code = ?').bind(cardCode).first();
  if (party.user_id !== user.id && !(card && card.user_id === user.id)) {
    fail(403, 'forbidden', '只有小队创建者或该角色卡的上传者可以移出成员');
  }
  const now = nowIso();
  await env.DB.prepare(
    'DELETE FROM party_members WHERE party_code = ? AND card_code = ?',
  ).bind(code, cardCode).run();
  await env.DB.prepare('UPDATE parties SET updated_at = ? WHERE code = ?').bind(now, code).run();
  const updated = await loadPartyDetail(env.DB, code, user);
  return json({ ok: true, party: updated });
}

// ---------- Admin handlers ----------

async function handleAdminLogin(request, env) {
  const configured = env && typeof env.ADMIN_PASSWORD === 'string' ? env.ADMIN_PASSWORD : '';
  if (!configured) fail(503, 'admin_password_not_configured', '服务端未配置 ADMIN_PASSWORD');
  const secret = sessionSecret(env);
  const body = requireBodyObject(await readJsonBody(request, JSON_LIMIT));
  if (typeof body.password !== 'string' || !(await timingSafeEqualStr(body.password, configured))) {
    fail(401, 'admin_invalid_password', '管理员口令不正确');
  }
  const token = await signToken({ role: 'admin' }, secret, ADMIN_TOKEN_TTL);
  return json({ ok: true, token, tokenType: 'Bearer', expiresIn: ADMIN_TOKEN_TTL, role: 'admin' }, 200, {
    'Set-Cookie': adminCookie(token, request, ADMIN_TOKEN_TTL),
  });
}

async function handleAdminSkills(request, env, url, method, id) {
  const db = env.DB;
  if (method === 'GET' && !id) {
    const meta = await getCatalogMeta(db, 'skills');
    let items = await listOfficialSkills(db);
    const profession = (url.searchParams.get('profession') || '').trim();
    if (profession) items = items.filter(item => item.professionCode === profession || item.profession === profession);
    const q = (url.searchParams.get('q') || '').trim();
    if (q) items = items.filter(item => matchesQuery([
      item.id, item.name, item.nameRaw, item.profession, item.professionCode, item.tags.join(' '),
      item.effect, item.notes, item.rawText, JSON.stringify(item.fields),
    ].join('\n'), q));
    const { limit, offset } = readPagination(url, { defaultLimit: 200, maxLimit: 500 });
    return json({
      ok: true, items: items.slice(offset, offset + limit), total: items.length, limit, offset,
      professions: meta.professions || [],
    });
  }
  if (method === 'POST' && !id) {
    const body = requireBodyObject(await readJsonBody(request, JSON_LIMIT));
    const raw = { ...body };
    raw.id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : `skill-${crypto.randomUUID()}`;
    if (raw.id.length > 160) fail(400, 'bad_request', '技能 ID 不能超过 160 字符');
    if (typeof raw.name !== 'string' || !raw.name.trim()) fail(400, 'bad_request', '技能名称不能为空');
    if (typeof raw.profession !== 'string' || !raw.profession.trim()) raw.profession = '未分类';
    if (typeof raw.tags === 'string' || raw.tags === undefined || raw.tags === null) raw.tags = splitTagsInput(raw.tags);
    const existing = await getOfficialSkill(db, raw.id);
    if (existing) fail(409, 'duplicate_id', '已存在相同 ID 的官方技能');
    if (!raw.professionCode) {
      const meta = await getCatalogMeta(db, 'skills');
      const found = (meta.professions || []).find(p => p.name === raw.profession);
      raw.professionCode = found ? String(found.code) : 'custom';
    }
    const sortRow = await db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS max_order FROM official_skills').first();
    const sortOrder = (Number(sortRow && sortRow.max_order) || 0) + 1;
    const item = normalizeSkillRecord(raw, { ordinal: sortOrder, requireProfession: true });
    const now = nowIso();
    await insertOfficialSkill(db, item, sortOrder, now);
    const rec = await recomputeCatalogMeta(db, 'skills', { generatedAt: now });
    return json({ ok: true, item, versionHash: rec.versionHash }, 201);
  }
  if (!id) fail(404, 'not_found', '接口不存在');
  if (method === 'PUT') {
    const existing = await getOfficialSkill(db, id);
    if (!existing) fail(404, 'skill_not_found', '官方技能不存在');
    const body = requireBodyObject(await readJsonBody(request, JSON_LIMIT));
    const raw = { ...existing, ...body, id: existing.id };
    if (typeof raw.tags === 'string' || raw.tags === undefined || raw.tags === null) raw.tags = splitTagsInput(raw.tags);
    if (typeof raw.name !== 'string' || !raw.name.trim()) fail(400, 'bad_request', '技能名称不能为空');
    if (typeof raw.profession !== 'string' || !raw.profession.trim()) fail(400, 'bad_request', '技能职业不能为空');
    if (!raw.professionCode) {
      const meta = await getCatalogMeta(db, 'skills');
      const found = (meta.professions || []).find(p => p.name === raw.profession);
      raw.professionCode = found ? String(found.code) : (existing.professionCode || 'custom');
    }
    const item = normalizeSkillRecord(raw, { ordinal: 1, requireProfession: true });
    const now = nowIso();
    await updateOfficialSkill(db, item, now);
    const rec = await recomputeCatalogMeta(db, 'skills', { generatedAt: now });
    return json({ ok: true, item, versionHash: rec.versionHash });
  }
  if (method === 'DELETE') {
    const existing = await getOfficialSkill(db, id);
    if (!existing) fail(404, 'skill_not_found', '官方技能不存在');
    await db.prepare('DELETE FROM official_skills WHERE id = ?').bind(id).run();
    const rec = await recomputeCatalogMeta(db, 'skills', { generatedAt: nowIso() });
    return json({ ok: true, id, versionHash: rec.versionHash });
  }
  fail(404, 'not_found', '接口不存在');
}

async function handleAdminItems(request, env, url, method, id) {
  const db = env.DB;
  if (method === 'GET' && !id) {
    const meta = await getCatalogMeta(db, 'items');
    let items = await listOfficialItems(db);
    const sheet = (url.searchParams.get('sheet') || '').trim();
    if (sheet) items = items.filter(item => item.sheetName === sheet || item.sheetCode === sheet);
    const kind = (url.searchParams.get('kind') || '').trim();
    if (kind) items = items.filter(item => item.kind === kind);
    const q = (url.searchParams.get('q') || '').trim();
    if (q) items = items.filter(item => matchesQuery([
      item.id, item.name, item.nameRaw, item.sheetName, item.sheetCode, item.kind, item.kindLabel,
      item.quality, item.type, item.summary, item.effect, item.notes, item.rawText,
      item.price && item.price.raw, item.price && item.price.status, JSON.stringify(item.fields),
    ].join('\n'), q));
    const { limit, offset } = readPagination(url, { defaultLimit: 200, maxLimit: 500 });
    return json({
      ok: true, items: items.slice(offset, offset + limit), total: items.length, limit, offset,
      sheets: meta.sheets || [], pricePolicy: meta.pricePolicy || {},
    });
  }
  if (method === 'POST' && !id) {
    const body = requireBodyObject(await readJsonBody(request, JSON_LIMIT));
    const raw = { ...body };
    raw.id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : `item-${crypto.randomUUID()}`;
    if (raw.id.length > 160) fail(400, 'bad_request', '物品 ID 不能超过 160 字符');
    if (typeof raw.name !== 'string' || !raw.name.trim()) fail(400, 'bad_request', '物品名称不能为空');
    if (typeof raw.sheetName !== 'string') raw.sheetName = '';
    if (typeof raw.sheetCode !== 'string') raw.sheetCode = '';
    if (!raw.sheetCode && raw.sheetName) {
      const meta = await getCatalogMeta(db, 'items');
      const found = (meta.sheets || []).find(s => s.name === raw.sheetName || s.code === raw.sheetName);
      raw.sheetCode = found ? String(found.code) : '';
    }
    const existing = await getOfficialItem(db, raw.id);
    if (existing) fail(409, 'duplicate_id', '已存在相同 ID 的官方物品');
    const sortRow = await db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS max_order FROM official_items').first();
    const sortOrder = (Number(sortRow && sortRow.max_order) || 0) + 1;
    const item = normalizeItemRecord(raw, { allowMissingPrice: true });
    const now = nowIso();
    await insertOfficialItem(db, item, sortOrder, now);
    const rec = await recomputeCatalogMeta(db, 'items', { generatedAt: now });
    return json({ ok: true, item, versionHash: rec.versionHash }, 201);
  }
  if (!id) fail(404, 'not_found', '接口不存在');
  if (method === 'PUT') {
    const existing = await getOfficialItem(db, id);
    if (!existing) fail(404, 'item_not_found', '官方物品不存在');
    const body = requireBodyObject(await readJsonBody(request, JSON_LIMIT));
    const raw = { ...existing, ...body, id: existing.id };
    if (typeof raw.name !== 'string' || !raw.name.trim()) fail(400, 'bad_request', '物品名称不能为空');
    if (!raw.sheetCode) {
      const meta = await getCatalogMeta(db, 'items');
      const found = (meta.sheets || []).find(s => s.name === raw.sheetName || s.code === raw.sheetName);
      if (found) raw.sheetCode = String(found.code);
    }
    const item = normalizeItemRecord(raw, { allowMissingPrice: true });
    const now = nowIso();
    await updateOfficialItem(db, item, now);
    const rec = await recomputeCatalogMeta(db, 'items', { generatedAt: now });
    return json({ ok: true, item, versionHash: rec.versionHash });
  }
  if (method === 'DELETE') {
    const existing = await getOfficialItem(db, id);
    if (!existing) fail(404, 'item_not_found', '官方物品不存在');
    await db.prepare('DELETE FROM official_items WHERE id = ?').bind(id).run();
    const rec = await recomputeCatalogMeta(db, 'items', { generatedAt: nowIso() });
    return json({ ok: true, id, versionHash: rec.versionHash });
  }
  fail(404, 'not_found', '接口不存在');
}

async function handleAdminWorkshop(request, env, url, method, id, action) {
  const db = env.DB;
  if (method === 'GET' && !id) {
    let items = (await db.prepare('SELECT * FROM workshop_items ORDER BY updated_at DESC, id DESC').all()).results || [];
    items = items.map(row => workshopFromRow(row, { includeUserId: true }));
    const kind = (url.searchParams.get('kind') || '').trim();
    if (kind) items = items.filter(item => item.kind === kind);
    const status = (url.searchParams.get('status') || '').trim();
    if (status) items = items.filter(item => item.status === status);
    const q = (url.searchParams.get('q') || '').trim();
    if (q) {
      items = items.filter(item => matchesQuery([
        item.id, item.title, item.summary, item.authorName, item.professionCode, item.kind,
        item.tags.join(' '), JSON.stringify(item.payload),
      ].join('\n'), q));
    }
    const { limit, offset } = readPagination(url, { defaultLimit: 200, maxLimit: 500 });
    return json({ ok: true, items: items.slice(offset, offset + limit), total: items.length, limit, offset });
  }
  if (!id) fail(404, 'not_found', '接口不存在');
  const row = await db.prepare('SELECT * FROM workshop_items WHERE id = ?').bind(id).first();
  if (!row) fail(404, 'workshop_not_found', '工坊作品不存在');
  if (method === 'PATCH' && !action) {
    const body = requireBodyObject(await readJsonBody(request, JSON_LIMIT));
    let status = '';
    if (typeof body.status === 'string') status = body.status;
    else if (body.action === 'hide') status = 'hidden';
    else if (body.action === 'restore') status = 'published';
    if (status !== 'published' && status !== 'hidden') fail(400, 'bad_request', 'status 只能是 published 或 hidden');
    const now = nowIso();
    await db.prepare('UPDATE workshop_items SET status = ?, updated_at = ? WHERE id = ?').bind(status, now, id).run();
    const updated = await db.prepare('SELECT * FROM workshop_items WHERE id = ?').bind(id).first();
    return json({ ok: true, item: workshopFromRow(updated, { includeUserId: true }) });
  }
  if (method === 'DELETE' && !action) {
    await db.prepare('DELETE FROM workshop_items WHERE id = ?').bind(id).run();
    return json({ ok: true, id });
  }
  if (method === 'POST' && action === 'promote') {
    if (row.kind !== 'skill' && row.kind !== 'item') fail(400, 'bad_request', '只有技能或物品作品可以收录进官方库');
    const payload = parseJson(row.payload_json, null);
    if (!isPlainObject(payload)) fail(400, 'bad_request', '工坊作品 payload 不是 JSON 对象，无法收录');
    const base = isPlainObject(payload.skill) ? payload.skill : (isPlainObject(payload.item) ? payload.item : (isPlainObject(payload.data) ? payload.data : payload));
    if (!isPlainObject(base)) fail(400, 'bad_request', '工坊作品 payload 结构无法识别');
    const now = nowIso();
    if (row.kind === 'skill') {
      let newId = typeof base.id === 'string' && base.id.trim() ? base.id.trim().slice(0, 160) : `ws-${row.id}`;
      if (!newId || newId.length > 160) newId = `ws-${row.id}`;
      if (await getOfficialSkill(db, newId)) {
        newId = `ws-${row.id}`.slice(0, 160);
        if (await getOfficialSkill(db, newId)) newId = `ws-${row.id}-${crypto.randomUUID().slice(0, 8)}`.slice(0, 160);
      }
      const meta = await getCatalogMeta(db, 'skills');
      const profession = typeof base.profession === 'string' && base.profession.trim()
        ? base.profession.trim()
        : (typeof base.professionCode === 'string' && base.professionCode.trim() ? base.professionCode.trim() : (row.profession_code || '玩家工坊'));
      const professionCode = typeof base.professionCode === 'string' && base.professionCode.trim()
        ? base.professionCode.trim()
        : (row.profession_code || ((meta.professions || []).find(p => p.name === profession) || {}).code || 'workshop');
      const raw = {
        ...base,
        id: newId,
        name: base.name || row.title,
        profession,
        professionCode,
        tags: Array.isArray(base.tags) ? base.tags : splitTagsInput(base.tags ?? parseJson(row.tags_json, [])),
        fields: isPlainObject(base.fields) ? base.fields : {},
        source: isPlainObject(base.source) ? base.source : {},
      };
      const sortRow = await db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS max_order FROM official_skills').first();
      const sortOrder = (Number(sortRow && sortRow.max_order) || 0) + 1;
      const item = normalizeSkillRecord(raw, { ordinal: sortOrder, requireProfession: false });
      await insertOfficialSkill(db, item, sortOrder, now);
      const rec = await recomputeCatalogMeta(db, 'skills', { generatedAt: now });
      return json({ ok: true, kind: 'skill', officialId: item.id, versionHash: rec.versionHash, count: rec.count });
    }
    let newId = typeof base.id === 'string' && base.id.trim() ? base.id.trim().slice(0, 160) : `ws-${row.id}`;
    if (!newId || newId.length > 160) newId = `ws-${row.id}`;
    if (await getOfficialItem(db, newId)) {
      newId = `ws-${row.id}`.slice(0, 160);
      if (await getOfficialItem(db, newId)) newId = `ws-${row.id}-${crypto.randomUUID().slice(0, 8)}`.slice(0, 160);
    }
    const raw = {
      ...base,
      id: newId,
      name: base.name || row.title,
      sheetName: typeof base.sheetName === 'string' && base.sheetName.trim() ? base.sheetName.trim() : '玩家工坊',
      sheetCode: typeof base.sheetCode === 'string' && base.sheetCode.trim() ? base.sheetCode.trim() : 'workshop',
      kind: typeof base.kind === 'string' && base.kind.trim() ? base.kind.trim() : 'workshop',
      kindLabel: typeof base.kindLabel === 'string' && base.kindLabel.trim() ? base.kindLabel.trim() : '玩家工坊',
      fields: isPlainObject(base.fields) ? base.fields : {},
      source: isPlainObject(base.source) ? base.source : {},
    };
    if (!isPlainObject(raw.price)) delete raw.price;
    const sortRow = await db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS max_order FROM official_items').first();
    const sortOrder = (Number(sortRow && sortRow.max_order) || 0) + 1;
    const item = normalizeItemRecord(raw, { allowMissingPrice: true });
    await insertOfficialItem(db, item, sortOrder, now);
    const rec = await recomputeCatalogMeta(db, 'items', { generatedAt: now });
    return json({ ok: true, kind: 'item', officialId: item.id, versionHash: rec.versionHash, count: rec.count });
  }
  fail(404, 'not_found', '接口不存在');
}

async function handleAdminShares(request, env, method, rawCode) {
  const db = env.DB;
  if (method === 'GET' && !rawCode) {
    const result = await db.prepare(
      'SELECT code, user_id, author_name, name, profession, level, views, created_at, updated_at FROM shared_cards ORDER BY updated_at DESC, code ASC',
    ).all();
    const items = (result.results || []).map(shareAdminFromRow);
    return json({ ok: true, items, total: items.length });
  }
  if (method === 'DELETE' && rawCode) {
    const code = normalizeShareCode(rawCode);
    if (!code) fail(404, 'share_not_found', '分享卡不存在');
    const row = await db.prepare('SELECT code FROM shared_cards WHERE code = ?').bind(code).first();
    if (!row) fail(404, 'share_not_found', '分享卡不存在');
    await db.prepare('DELETE FROM shared_cards WHERE code = ?').bind(code).run();
    return json({ ok: true, code });
  }
  fail(404, 'not_found', '接口不存在');
}

async function handleAdminParties(request, env, method, rawCode) {
  const db = env.DB;
  if (method === 'GET' && !rawCode) {
    const result = await db.prepare(
      `SELECT p.*,
              (SELECT COUNT(*)
                 FROM party_members pm
                 INNER JOIN shared_cards sc ON sc.code = pm.card_code
                WHERE pm.party_code = p.code) AS member_count
         FROM parties p
        ORDER BY p.updated_at DESC, p.code ASC`,
    ).all();
    const items = (result.results || []).map(row => ({
      code: row.code,
      userId: row.user_id,
      creatorName: row.creator_name || '',
      name: row.name || '',
      description: row.description || '',
      gmName: row.gm_name || '',
      memberCount: Number(row.member_count) || 0,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }));
    return json({ ok: true, items, total: items.length });
  }
  if (method === 'DELETE' && rawCode) {
    const code = normalizePartyCode(rawCode);
    if (!code) fail(404, 'party_not_found', '小队不存在');
    const row = await db.prepare('SELECT code FROM parties WHERE code = ?').bind(code).first();
    if (!row) fail(404, 'party_not_found', '小队不存在');
    await db.prepare('DELETE FROM party_members WHERE party_code = ?').bind(code).run();
    await db.prepare('DELETE FROM parties WHERE code = ?').bind(code).run();
    return json({ ok: true, code });
  }
  fail(404, 'not_found', '接口不存在');
}

function adminUserFromRow(row) {
  return {
    id: row.id,
    email: row.email,
    nickname: row.nickname,
    disabled: Number(row.disabled) === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function handleAdminUsers(request, env, method, id) {
  const db = env.DB;
  if (method === 'GET' && !id) {
    const result = await db.prepare(
      'SELECT id, email, nickname, disabled, created_at, updated_at FROM users ORDER BY created_at DESC, id ASC',
    ).all();
    const items = (result.results || []).map(adminUserFromRow);
    return json({ ok: true, items, total: items.length });
  }
  if (!id) fail(404, 'not_found', '接口不存在');
  if (method === 'PATCH') {
    const row = await db.prepare('SELECT * FROM users WHERE id = ?').bind(id).first();
    if (!row) fail(404, 'user_not_found', '用户不存在');
    const body = requireBodyObject(await readJsonBody(request, JSON_LIMIT));
    let disabled;
    if (hasOwn(body, 'disabled')) {
      if (typeof body.disabled === 'boolean') disabled = body.disabled;
      else if (body.disabled === 0 || body.disabled === 1 || body.disabled === '0' || body.disabled === '1') disabled = Number(body.disabled) === 1;
      else fail(400, 'bad_request', 'disabled 必须是布尔值');
    }
    let newPassword = null;
    let temporaryPassword = null;
    const explicitPassword = hasOwn(body, 'password') ? body.password : (hasOwn(body, 'newPassword') ? body.newPassword : undefined);
    if (explicitPassword !== undefined) {
      if (!validatePassword(explicitPassword)) fail(400, 'bad_request', '密码至少 6 位，且不能超过 256 位');
      newPassword = explicitPassword;
    } else if (body.resetPassword === true) {
      temporaryPassword = generateShareCode(12);
      newPassword = temporaryPassword;
    }
    if (disabled === undefined && newPassword === null) {
      fail(400, 'bad_request', '请提供 disabled、password 或 resetPassword');
    }
    const sets = [];
    const params = [];
    if (disabled !== undefined) {
      sets.push('disabled = ?');
      params.push(disabled ? 1 : 0);
    }
    if (newPassword !== null) {
      sets.push('password_hash = ?');
      params.push(await hashPassword(newPassword));
    }
    sets.push('updated_at = ?');
    params.push(nowIso());
    params.push(id);
    await db.prepare(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`).bind(...params).run();
    const updated = await db.prepare('SELECT * FROM users WHERE id = ?').bind(id).first();
    return json({
      ok: true,
      user: adminUserFromRow(updated),
      ...(temporaryPassword ? { temporaryPassword } : {}),
    });
  }
  fail(404, 'not_found', '接口不存在');
}

async function routeAdmin(request, env, url, method, sub) {
  const p = sub.slice('/admin'.length);
  if (p === '/login' && method === 'POST') return handleAdminLogin(request, env);
  if (p === '/logout' && method === 'POST') {
    return json({ ok: true }, 200, { 'Set-Cookie': adminCookie('', request, 0) });
  }
  await requireAdmin(request, env);
  if (p === '/me' && method === 'GET') return json({ ok: true, role: 'admin', admin: true });
  if (p === '/backup' && method === 'GET') {
    const tableNames = ['official_skills', 'official_items', 'catalog_meta', 'workshop_items', 'shared_cards', 'parties', 'party_members', 'users'];
    const tables = {};
    const counts = {};
    for (const name of tableNames) {
      const res = await env.DB.prepare(`SELECT * FROM ${name}`).all();
      const rows = Array.isArray(res && res.results) ? res.results : [];
      tables[name] = rows;
      counts[name] = rows.length;
    }
    return json({ ok: true, schemaVersion: 1, service: 'shixi-codex-cloud', exportedAt: nowIso(), counts, tables });
  }
  if (p === '/skills/import' && method === 'POST') {
    const body = await readJsonBody(request, IMPORT_LIMIT);
    const result = await importCatalogSnapshot(env.DB, 'skills', body);
    return json({ ok: true, ...result });
  }
  if (p === '/items/import' && method === 'POST') {
    const body = await readJsonBody(request, IMPORT_LIMIT);
    const result = await importCatalogSnapshot(env.DB, 'items', body);
    return json({ ok: true, ...result });
  }
  if (p === '/skills' || p === '/skills/') return handleAdminSkills(request, env, url, method, null);
  if (p === '/items' || p === '/items/') return handleAdminItems(request, env, url, method, null);
  if (p === '/workshop' && method === 'GET') return handleAdminWorkshop(request, env, url, method, null, null);
  if (p === '/shares' && method === 'GET') return handleAdminShares(request, env, method, null);
  if (p === '/parties' && method === 'GET') return handleAdminParties(request, env, method, null);
  if (p === '/users' && method === 'GET') return handleAdminUsers(request, env, method, null);
  let match;
  if ((match = /^\/skills\/([^/]+)$/.exec(p))) {
    return handleAdminSkills(request, env, url, method, safeDecode(match[1]));
  }
  if ((match = /^\/items\/([^/]+)$/.exec(p))) {
    return handleAdminItems(request, env, url, method, safeDecode(match[1]));
  }
  if ((match = /^\/workshop\/([^/]+)\/promote$/.exec(p))) {
    return handleAdminWorkshop(request, env, url, method, safeDecode(match[1]), 'promote');
  }
  if ((match = /^\/workshop\/([^/]+)$/.exec(p))) {
    return handleAdminWorkshop(request, env, url, method, safeDecode(match[1]), null);
  }
  if ((match = /^\/shares\/([^/]+)$/.exec(p))) {
    return handleAdminShares(request, env, method, safeDecode(match[1]));
  }
  if ((match = /^\/parties\/([^/]+)$/.exec(p))) {
    return handleAdminParties(request, env, method, safeDecode(match[1]));
  }
  if ((match = /^\/users\/([^/]+)$/.exec(p))) {
    return handleAdminUsers(request, env, method, safeDecode(match[1]));
  }
  fail(404, 'not_found', '接口不存在');
}

// ---------- API router ----------

async function routeApi(request, env, url, method, sub) {
  const db = env.DB;
  if (sub === '/health' && method === 'GET') {
    const ping = await db.prepare('SELECT 1 AS ok').first();
    return json({
      ok: true,
      service: 'shixi-codex-cloud',
      version: '1.0.0',
      time: nowIso(),
      database: ping && Number(ping.ok) === 1 ? 'ok' : 'error',
    });
  }
  if (sub.startsWith('/admin/') || sub === '/admin') return routeAdmin(request, env, url, method, sub);
  if (sub === '/catalog/meta' && method === 'GET') {
    const [skills, items] = await Promise.all([getCatalogMeta(db, 'skills'), getCatalogMeta(db, 'items')]);
    return json({ ok: true, generatedAt: nowIso(), skills, items });
  }
  if (sub === '/catalog/skills' && method === 'GET') return json(await getCatalogSnapshot(db, 'skills'));
  if (sub === '/catalog/items' && method === 'GET') return json(await getCatalogSnapshot(db, 'items'));
  if (sub === '/auth/register' && method === 'POST') return handleRegister(request, env);
  if (sub === '/auth/login' && method === 'POST') return handleLogin(request, env);
  if (sub === '/auth/me' && method === 'GET') return handleMe(request, env);
  if (sub === '/auth/profile' && method === 'PUT') return handleProfile(request, env);

  if (sub === '/workshop' && method === 'GET') return handleWorkshopList(request, env, url);
  if (sub === '/workshop' && method === 'POST') return handleWorkshopCreate(request, env);
  let match;
  if ((match = /^\/workshop\/([^/]+)\/download$/.exec(sub)) && method === 'POST') {
    return handleWorkshopDownload(env, safeDecode(match[1]));
  }
  if ((match = /^\/workshop\/([^/]+)$/.exec(sub))) {
    const id = safeDecode(match[1]);
    if (method === 'GET') return handleWorkshopGet(request, env, id);
    if (method === 'PUT') return handleWorkshopUpdate(request, env, id);
    if (method === 'DELETE') return handleWorkshopDelete(request, env, id);
  }

  if (sub === '/shares' && method === 'GET') return handleSharesList(request, env, url);
  if (sub === '/shares/mine' && method === 'GET') return handleShareMine(request, env);
  if (sub === '/shares' && method === 'POST') return handleShareCreate(request, env);
  if ((match = /^\/shares\/([^/]+)$/.exec(sub))) {
    const code = safeDecode(match[1]);
    if (method === 'GET') return handleShareGet(request, env, url, code);
    if (method === 'PUT') return handleShareUpdate(request, env, code);
    if (method === 'DELETE') return handleShareDelete(request, env, code);
  }

  if (sub === '/parties' && method === 'GET') return handlePartiesList(request, env, url);
  if (sub === '/parties' && method === 'POST') return handlePartyCreate(request, env);
  if ((match = /^\/parties\/([^/]+)\/members$/.exec(sub)) && method === 'POST') {
    return handlePartyAddMember(request, env, safeDecode(match[1]));
  }
  if ((match = /^\/parties\/([^/]+)\/members\/([^/]+)$/.exec(sub)) && method === 'DELETE') {
    return handlePartyRemoveMember(request, env, safeDecode(match[1]), safeDecode(match[2]));
  }
  if ((match = /^\/parties\/([^/]+)$/.exec(sub))) {
    const code = safeDecode(match[1]);
    if (method === 'GET') return handlePartyGet(request, env, code);
    if (method === 'PUT') return handlePartyUpdate(request, env, code);
    if (method === 'DELETE') return handlePartyDelete(request, env, code);
  }
  fail(404, 'not_found', '接口不存在');
}

async function route(request, env, ctx, url, path) {
  const method = request.method.toUpperCase();
  const isApi = path === API || path.startsWith(API + '/');
  if (isApi && method === 'OPTIONS') return new Response(null, { status: 204 });

  if (method === 'GET' && path === '/admin') return html(renderAdminPage());
  const db = env && env.DB;
  if (!db) fail(503, 'database_not_configured', '云端数据库未绑定 DB');
  if (method === 'GET' && path === '/') return handleHome(db);
  let match;
  if (method === 'GET' && (match = /^\/s\/([^/]+)$/.exec(path))) {
    return handleSharePage(db, url, safeDecode(match[1]));
  }
  if (method === 'GET' && (match = /^\/p\/([^/]+)$/.exec(path))) {
    return handlePartyPage(db, url, safeDecode(match[1]));
  }
  if (path === API || path.startsWith(API + '/')) {
    const sub = path.slice(API.length) || '/';
    return routeApi(request, env, url, method, sub);
  }
  fail(404, 'not_found', '页面不存在');
}

const UPDATE_CACHE_CONTROL = new Map([
  ['/updates/manifest.json', 'no-cache'],
  ['/updates/index.html', 'no-cache'],
]);

async function handleUpdateRequest(request, env, path, method) {
  if (method === 'OPTIONS') return applyCors(new Response(null, { status: 204 }));
  const cacheControl = UPDATE_CACHE_CONTROL.get(path);
  if (method !== 'GET' || !cacheControl) {
    return applyCors(json({ ok: false, error: '更新资源不存在' }, 404));
  }
  if (!env || !env.ASSETS || typeof env.ASSETS.fetch !== 'function') {
    return applyCors(json({ ok: false, error: '更新资源不存在' }, 404));
  }
  try {
    const assetResponse = await env.ASSETS.fetch(request);
    if (!assetResponse || assetResponse.status === 404) {
      return applyCors(json({ ok: false, error: '更新资源不存在' }, 404));
    }
    if (!assetResponse.ok) {
      return applyCors(json({ ok: false, error: '更新资源暂时不可用' }, assetResponse.status));
    }
    const headers = new Headers(assetResponse.headers);
    headers.set('Cache-Control', cacheControl);
    if (path === '/updates/index.html') {
      // Serve raw bytes as octet-stream so Cloudflare HTML rewriters (e.g. Web Analytics beacon)
      // never inject scripts into the hotfix payload and break SHA-256 verification.
      headers.set('Content-Type', 'application/octet-stream');
      headers.set('X-Content-Type-Options', 'nosniff');
    }
    return applyCors(new Response(assetResponse.body, {
      status: assetResponse.status,
      statusText: assetResponse.statusText,
      headers,
    }));
  } catch (_error) {
    return applyCors(json({ ok: false, error: '更新资源暂时不可用' }, 502));
  }
}

export async function handleRequest(request, env, ctx) {
  const url = new URL(request.url);
  const path = normalizePath(url.pathname);
  const method = request.method.toUpperCase();
  if (path === '/updates' || path.startsWith('/updates/')) {
    return handleUpdateRequest(request, env, path, method);
  }
  const isApi = path === API || path.startsWith(API + '/');
  if (isApi && method === 'OPTIONS') {
    return applyCors(new Response(null, { status: 204 }));
  }
  try {
    const response = await route(request, env, ctx, url, path);
    return isApi ? applyCors(response) : response;
  } catch (error) {
    const response = errorResponse(error, isApi);
    return isApi ? applyCors(response) : response;
  }
}

export default {
  async fetch(request, env, ctx) {
    return handleRequest(request, env, ctx);
  },
};
