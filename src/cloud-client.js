/* ==========================================================================
   时隙卡册 · 云端客户端 (Cloudflare Worker API)
   - 独立模块：localStorage 只保存云端登录态（token + user 摘要）以及本机角色 ID → 分享码映射。
   - 挂载到 window.SHIXI_CLOUD；同时兼容 Node / 测试环境的全局挂载与 CommonJS 导出。
   - 本文件由 src/build.mjs 内联进 index.html，请勿使用 ESM import/export 语法。
   ========================================================================== */
(function (root) {
  'use strict';

  const DEFAULT_CLOUD_BASE = 'https://not-don-quixote.kdns.fr';
  const CLIENT_HEADER = 'X-Shixi-Client';
  const CLIENT_ID = 'shixi_app_b1c0cbdf8c0eb52e791e1e6ea5059a0d8237';
  const SESSION_KEY = 'shixi-codex:cloud-session:v1';
  const SHARES_KEY = 'shixi-codex:cloud-shares:v1';
  const API_PREFIX = '/api/cloud/v1';
  const SHARE_CODE_RE = /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/;
  const REQUEST_TIMEOUT_MS = 20000;
  const UPDATE_MANIFEST_PATH = '/updates/manifest.json';
  const UPDATE_TIMEOUT_MS = 10000;
  const INSTALLER_DISMISS_KEY = 'shixi-codex:dismissed-installer:v1';

  function getStorage() {
    try {
      if (typeof window !== 'undefined' && window.localStorage) return window.localStorage;
    } catch (error) { /* ignore storage access errors */ }
    try {
      if (root && root.localStorage) return root.localStorage;
    } catch (error) { /* ignore storage access errors */ }
    return null;
  }

  function getBase() {
    let base = '';
    try {
      if (typeof window !== 'undefined' && window.SHIXI_CLOUD_BASE) base = String(window.SHIXI_CLOUD_BASE);
    } catch (error) { /* ignore */ }
    if (!base && root && root.SHIXI_CLOUD_BASE) base = String(root.SHIXI_CLOUD_BASE);
    base = String(base || DEFAULT_CLOUD_BASE).trim();
    return base.replace(/\/+$/, '');
  }

  function makeError(message, { status = 0, code = '', payload = null } = {}) {
    const error = new Error(message || '云端请求失败');
    error.name = 'CloudError';
    error.isCloudError = true;
    error.status = status;
    error.code = code;
    error.payload = payload;
    return error;
  }

  function statusMessage(status) {
    if (status === 400) return '请求内容不合法，请检查后重试。';
    if (status === 401) return '登录状态已失效，请重新登录。';
    if (status === 403) return '没有权限执行该操作。';
    if (status === 404) return '请求的云端资源不存在或已撤回。';
    if (status === 409) return '该内容已存在，请更换后重试。';
    if (status === 413) return '内容体积超过云端限制，请精简后重试。';
    if (status === 429) return '操作过于频繁，请稍后重试。';
    if (status >= 500) return '云端服务暂时不可用，请稍后重试。';
    return '云端请求失败（HTTP ' + status + '）。';
  }

  async function request(path, { method = 'GET', body, query, auth = true, headers = {}, timeoutMs = REQUEST_TIMEOUT_MS } = {}) {
    const fetchImpl = (typeof window !== 'undefined' && typeof window.fetch === 'function')
      ? window.fetch.bind(window)
      : (root && typeof root.fetch === 'function' ? root.fetch : null);
    if (!fetchImpl) throw makeError('当前环境不支持网络请求，无法访问云端服务。', { code: 'network_error' });
    let url = getBase() + API_PREFIX + path;
    if (query && typeof query === 'object') {
      const params = new URLSearchParams();
      Object.keys(query).forEach(key => {
        const value = query[key];
        if (value === undefined || value === null || value === '' || value === false) return;
        params.set(key, value === true ? '1' : String(value));
      });
      const qs = params.toString();
      if (qs) url += '?' + qs;
    }
    const session = auth ? readSession() : null;
    const requestHeaders = {};
    Object.keys(headers).forEach(key => { requestHeaders[key] = headers[key]; });
    requestHeaders[CLIENT_HEADER] = CLIENT_ID;
    requestHeaders.Accept = 'application/json';
    if (body !== undefined) requestHeaders['Content-Type'] = 'application/json';
    if (session && session.token) requestHeaders.Authorization = 'Bearer ' + session.token;
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => { try { controller.abort(); } catch (error) { /* ignore */ } }, timeoutMs) : null;
    let response;
    try {
      response = await fetchImpl(url, {
        method,
        headers: requestHeaders,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller ? controller.signal : undefined,
      });
    } catch (error) {
      if (timer) clearTimeout(timer);
      const aborted = Boolean(error && (error.name === 'AbortError' || error.code === 20));
      throw makeError(aborted ? '云端服务响应超时，请稍后重试。' : '无法连接云端服务，请检查网络后重试。', {
        code: aborted ? 'timeout' : 'network_error',
      });
    }
    if (timer) clearTimeout(timer);
    let payload = null;
    let text = '';
    try { text = await response.text(); } catch (error) { text = ''; }
    if (text) {
      try { payload = JSON.parse(text); } catch (error) { payload = null; }
    }
    if (!response.ok) {
      if (response.status === 401 && auth && session) clearSession();
      const serverMessage = payload && typeof payload.error === 'string' ? payload.error : '';
      const code = payload && typeof payload.code === 'string' ? payload.code : 'http_error';
      throw makeError(serverMessage || statusMessage(response.status), { status: response.status, code, payload });
    }
    if (payload === null) return { ok: true };
    return payload;
  }

  // ---------- Session (token + user summary) ----------

  function readSession() {
    const store = getStorage();
    if (!store) return null;
    try {
      const raw = store.getItem(SESSION_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || typeof parsed.token !== 'string' || !parsed.token) return null;
      const user = parsed.user && typeof parsed.user === 'object'
        ? {
          id: String(parsed.user.id || ''),
          email: String(parsed.user.email || ''),
          nickname: String(parsed.user.nickname || ''),
        }
        : null;
      return { token: parsed.token, user };
    } catch (error) {
      return null;
    }
  }

  function writeSession(token, user) {
    const store = getStorage();
    if (!store) return;
    const summary = user && typeof user === 'object'
      ? {
        id: String(user.id || ''),
        email: String(user.email || ''),
        nickname: String(user.nickname || ''),
      }
      : null;
    try { store.setItem(SESSION_KEY, JSON.stringify({ token: String(token || ''), user: summary })); } catch (error) { /* ignore */ }
  }

  function getSession() {
    const session = readSession();
    if (!session) return null;
    return { token: session.token, user: session.user ? { ...session.user } : null };
  }

  function clearSession() {
    const store = getStorage();
    if (!store) return;
    try { store.removeItem(SESSION_KEY); } catch (error) { /* ignore */ }
  }

  // ---------- Local character id -> share code map ----------

  function readShareMap() {
    const store = getStorage();
    if (!store) return {};
    try {
      const raw = store.getItem(SHARES_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch (error) {
      return {};
    }
  }

  function writeShareMap(map) {
    const store = getStorage();
    if (!store) return;
    try { store.setItem(SHARES_KEY, JSON.stringify(map || {})); } catch (error) { /* ignore */ }
  }

  function rememberShare(localCharId, code) {
    const charId = String(localCharId || '').trim();
    const shareCode = String(code || '').trim().toUpperCase();
    if (!charId || !SHARE_CODE_RE.test(shareCode)) return;
    const map = readShareMap();
    map[charId] = shareCode;
    writeShareMap(map);
  }

  function getRememberedShare(localCharId) {
    const charId = String(localCharId || '').trim();
    if (!charId) return '';
    const code = readShareMap()[charId];
    return typeof code === 'string' && SHARE_CODE_RE.test(code) ? code : '';
  }

  function forgetShare(localCharId) {
    const charId = String(localCharId || '').trim();
    if (!charId) return;
    const map = readShareMap();
    if (!Object.prototype.hasOwnProperty.call(map, charId)) return;
    delete map[charId];
    writeShareMap(map);
  }

  // ---------- Auth ----------

  async function register({ email, password, nickname } = {}) {
    return request('/auth/register', {
      method: 'POST',
      body: { email: String(email || '').trim(), password: String(password || ''), nickname: String(nickname || '').trim() },
      auth: false,
    });
  }

  async function login({ email, password } = {}) {
    const data = await request('/auth/login', {
      method: 'POST',
      body: { email: String(email || '').trim(), password: String(password || '') },
      auth: false,
    });
    if (data && data.token) {
      const user = data.user && typeof data.user === 'object' ? data.user : { id: data.id || '', email: data.email || '', nickname: data.nickname || '' };
      writeSession(data.token, user);
    }
    return data;
  }

  async function fetchMe() {
    const data = await request('/auth/me', { method: 'GET' });
    if (data && data.user) {
      const session = readSession();
      if (session) writeSession(session.token, data.user);
    }
    return data;
  }

  async function updateProfile({ nickname, currentPassword, newPassword } = {}) {
    const body = {};
    if (nickname !== undefined) body.nickname = String(nickname || '').trim();
    if (currentPassword !== undefined) body.currentPassword = String(currentPassword || '');
    if (newPassword !== undefined) body.newPassword = String(newPassword || '');
    const data = await request('/auth/profile', { method: 'PUT', body });
    if (data && data.user) {
      const session = readSession();
      if (session) writeSession(session.token, data.user);
    }
    return data;
  }

  // ---------- Official catalog ----------

  async function getCatalogMeta() {
    return request('/catalog/meta', { method: 'GET' });
  }

  async function fetchOfficialSkills() {
    return request('/catalog/skills', { method: 'GET' });
  }

  async function fetchOfficialItems() {
    return request('/catalog/items', { method: 'GET' });
  }

  // ---------- Workshop ----------

  async function listWorkshop({ kind, profession, q, mine, limit, offset } = {}) {
    return request('/workshop', {
      method: 'GET',
      query: {
        kind: kind || '',
        profession: profession || '',
        q: q || '',
        mine: mine === true || mine === '1' || mine === 'true' ? '1' : '',
        limit: limit === undefined || limit === null ? '' : limit,
        offset: offset === undefined || offset === null ? '' : offset,
      },
    });
  }

  async function getWorkshopItem(id) {
    return request('/workshop/' + encodeURIComponent(String(id || '')), { method: 'GET' });
  }

  async function downloadWorkshopItem(id) {
    return request('/workshop/' + encodeURIComponent(String(id || '')) + '/download', { method: 'POST' });
  }

  async function createWorkshopItem(data) {
    return request('/workshop', { method: 'POST', body: data || {} });
  }

  async function updateWorkshopItem(id, data) {
    return request('/workshop/' + encodeURIComponent(String(id || '')), { method: 'PUT', body: data || {} });
  }

  async function deleteWorkshopItem(id) {
    return request('/workshop/' + encodeURIComponent(String(id || '')), { method: 'DELETE' });
  }

  // ---------- Shares ----------

  async function listMyShares() {
    return request('/shares/mine', { method: 'GET' });
  }

  async function getSharedCard(code, { noCount = false } = {}) {
    const normalized = extractShareCode(code);
    if (!normalized) throw makeError('请输入 6 位分享码，或粘贴完整的分享链接。', { code: 'invalid_share_code' });
    return request('/shares/' + encodeURIComponent(normalized), {
      method: 'GET',
      query: noCount ? { noCount: '1' } : undefined,
    });
  }

  async function publishShare(payload) {
    return request('/shares', { method: 'POST', body: payload || {} });
  }

  async function updateShare(code, payload) {
    const normalized = extractShareCode(code);
    if (!normalized) throw makeError('分享码格式不正确。', { code: 'invalid_share_code' });
    return request('/shares/' + encodeURIComponent(normalized), { method: 'PUT', body: payload || {} });
  }

  async function deleteShare(code) {
    const normalized = extractShareCode(code);
    if (!normalized) throw makeError('分享码格式不正确。', { code: 'invalid_share_code' });
    return request('/shares/' + encodeURIComponent(normalized), { method: 'DELETE' });
  }

  // ---------- Cloud roster: share plaza ----------

  async function listShares({ q, profession, mine, limit, offset } = {}) {
    return request('/shares', {
      method: 'GET',
      query: {
        q: q || '',
        profession: profession || '',
        mine: mine === true || mine === '1' || mine === 'true' ? '1' : '',
        limit: limit === undefined || limit === null ? '' : limit,
        offset: offset === undefined || offset === null ? '' : offset,
      },
    });
  }

  // ---------- Cloud roster: parties (GM view) ----------

  async function listParties({ q, mine, limit, offset } = {}) {
    return request('/parties', {
      method: 'GET',
      query: {
        q: q || '',
        mine: mine === true || mine === '1' || mine === 'true' ? '1' : '',
        limit: limit === undefined || limit === null ? '' : limit,
        offset: offset === undefined || offset === null ? '' : offset,
      },
    });
  }

  async function getParty(code) {
    const normalized = extractPartyCode(code);
    if (!normalized) throw makeError('请输入 6 位小队码，或粘贴完整的小队链接。', { code: 'invalid_party_code' });
    return request('/parties/' + encodeURIComponent(normalized), { method: 'GET' });
  }

  async function createParty(payload) {
    const body = payload && typeof payload === 'object' ? { ...payload } : {};
    if (Array.isArray(body.cardCodes)) {
      body.cardCodes = body.cardCodes.map(code => extractShareCode(code) || String(code || '').trim().toUpperCase()).filter(Boolean);
    }
    return request('/parties', { method: 'POST', body });
  }

  async function updateParty(code, payload) {
    const normalized = extractPartyCode(code);
    if (!normalized) throw makeError('小队码格式不正确。', { code: 'invalid_party_code' });
    return request('/parties/' + encodeURIComponent(normalized), { method: 'PUT', body: payload && typeof payload === 'object' ? payload : {} });
  }

  async function deleteParty(code) {
    const normalized = extractPartyCode(code);
    if (!normalized) throw makeError('小队码格式不正确。', { code: 'invalid_party_code' });
    return request('/parties/' + encodeURIComponent(normalized), { method: 'DELETE' });
  }

  async function addPartyMember(code, { cardCode, roleNote } = {}) {
    const normalized = extractPartyCode(code);
    if (!normalized) throw makeError('小队码格式不正确。', { code: 'invalid_party_code' });
    const shareCode = extractShareCode(cardCode);
    if (!shareCode) throw makeError('分享码格式不正确。', { code: 'invalid_share_code' });
    const body = { cardCode: shareCode };
    if (roleNote !== undefined) body.roleNote = String(roleNote || '').trim();
    return request('/parties/' + encodeURIComponent(normalized) + '/members', { method: 'POST', body });
  }

  async function removePartyMember(code, cardCode) {
    const normalized = extractPartyCode(code);
    if (!normalized) throw makeError('小队码格式不正确。', { code: 'invalid_party_code' });
    const shareCode = extractShareCode(cardCode);
    if (!shareCode) throw makeError('分享码格式不正确。', { code: 'invalid_share_code' });
    return request('/parties/' + encodeURIComponent(normalized) + '/members/' + encodeURIComponent(shareCode), { method: 'DELETE' });
  }

  function extractShareCode(input) {
    const raw = String(input === undefined || input === null ? '' : input).trim();
    if (!raw) return '';
    let candidate = raw;
    try {
      if (/^https?:\/\//i.test(raw)) {
        const url = new URL(raw);
        const parts = url.pathname.split('/').filter(Boolean);
        candidate = parts.length ? parts[parts.length - 1] : '';
      }
    } catch (error) { /* not a URL; keep raw text */ }
    if (!candidate) candidate = raw;
    candidate = candidate.replace(/^#\/?/, '').replace(/[?#].*$/, '').replace(/\/+$/, '').trim();
    if (/^[A-Za-z0-9]{6}$/.test(candidate)) {
      const upper = candidate.toUpperCase();
      if (SHARE_CODE_RE.test(upper)) return upper;
    }
    const matches = raw.toUpperCase().match(/[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}/g);
    if (matches && matches.length === 1) return matches[0];
    return '';
  }

  function sharePageUrl(code) {
    const normalized = extractShareCode(code) || String(code || '').trim().toUpperCase();
    return getBase() + '/s/' + encodeURIComponent(normalized);
  }

  function extractPartyCode(input) {
    const raw = String(input === undefined || input === null ? '' : input).trim();
    if (!raw) return '';
    let candidate = raw;
    try {
      if (/^https?:\/\//i.test(raw)) {
        const url = new URL(raw);
        const parts = url.pathname.split('/').filter(Boolean);
        candidate = parts.length ? parts[parts.length - 1] : '';
      }
    } catch (error) { /* not a URL; keep raw text */ }
    if (!candidate) candidate = raw;
    candidate = candidate.replace(/^#\/?(?:p|party|parties)?\/?/i, '').replace(/[?#].*$/, '').replace(/\/+$/, '').trim();
    if (/^[A-Za-z0-9]{6}$/.test(candidate)) {
      const upper = candidate.toUpperCase();
      if (SHARE_CODE_RE.test(upper)) return upper;
    }
    const matches = raw.toUpperCase().match(/[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}/g);
    if (matches && matches.length === 1) return matches[0];
    return '';
  }

  function partyPageUrl(code) {
    const normalized = extractPartyCode(code) || String(code || '').trim().toUpperCase();
    return getBase() + '/p/' + encodeURIComponent(normalized);
  }

  // ---------- Frontend updates (hotfix / installer) ----------

  function getFetchImpl() {
    if (typeof window !== 'undefined' && typeof window.fetch === 'function') return window.fetch.bind(window);
    if (root && typeof root.fetch === 'function') return root.fetch.bind(root);
    return null;
  }

  function parseVersionParts(value) {
    const text = String(value === undefined || value === null ? '' : value).trim().replace(/^v/i, '');
    const match = /^(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:\+(\d+))?/.exec(text);
    if (!match) return [0, 0, 0, 0];
    return [Number(match[1]) || 0, Number(match[2]) || 0, Number(match[3]) || 0, Number(match[4]) || 0];
  }

  function compareVersions(a, b) {
    const left = parseVersionParts(a);
    const right = parseVersionParts(b);
    for (let index = 0; index < 4; index += 1) {
      if (left[index] > right[index]) return 1;
      if (left[index] < right[index]) return -1;
    }
    return 0;
  }

  async function fetchWithTimeout(url, options, timeoutMs) {
    const fetchImpl = getFetchImpl();
    if (!fetchImpl) throw makeError('当前环境不支持网络请求，无法检查更新。', { code: 'network_error' });
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => { try { controller.abort(); } catch (error) { /* ignore */ } }, timeoutMs) : null;
    try {
      return await fetchImpl(url, { ...options, signal: controller ? controller.signal : undefined });
    } catch (error) {
      const aborted = Boolean(error && (error.name === 'AbortError' || error.code === 20));
      throw makeError(aborted ? '更新服务响应超时，请稍后重试。' : '无法连接更新服务，请检查网络后重试。', {
        code: aborted ? 'timeout' : 'network_error',
      });
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async function fetchUpdateManifest() {
    const url = getBase() + UPDATE_MANIFEST_PATH;
    const response = await fetchWithTimeout(url, {
      method: 'GET',
      cache: 'no-store',
      headers: { Accept: 'application/json' },
    }, UPDATE_TIMEOUT_MS);
    if (!response.ok) throw makeError('更新清单请求失败（HTTP ' + response.status + '）。', { status: response.status, code: 'update_http_error' });
    let manifest;
    try { manifest = await response.json(); } catch (error) { throw makeError('更新清单格式不正确。', { code: 'update_manifest_invalid' }); }
    if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) throw makeError('更新清单格式不正确。', { code: 'update_manifest_invalid' });
    return manifest;
  }

  function resolveHotfixUrl(url) {
    const raw = String(url === undefined || url === null ? '' : url).trim();
    if (!raw) throw makeError('热更新下载地址为空。', { code: 'update_url_invalid' });
    if (raw.startsWith('/updates/')) return raw;
    let base;
    try { base = new URL(getBase()); } catch (error) { throw makeError('云端基址配置不正确，无法下载热更新。', { code: 'update_url_invalid' }); }
    let target;
    try { target = new URL(raw, getBase() + '/'); } catch (error) { throw makeError('热更新下载地址不正确。', { code: 'update_url_invalid' }); }
    if (target.protocol !== 'https:' && target.protocol !== 'http:') throw makeError('热更新下载地址协议不受支持。', { code: 'update_url_invalid' });
    if (target.origin !== base.origin) throw makeError('热更新下载地址必须与云端清单同源。', { code: 'update_url_invalid' });
    return target.href;
  }

  async function downloadHotfixHtml(url) {
    const targetUrl = resolveHotfixUrl(url);
    const response = await fetchWithTimeout(targetUrl, {
      method: 'GET',
      cache: 'no-store',
      headers: { Accept: 'text/html' },
    }, UPDATE_TIMEOUT_MS);
    if (!response.ok) throw makeError('热更新下载失败（HTTP ' + response.status + '）。', { status: response.status, code: 'update_download_error' });
    const buffer = await response.arrayBuffer();
    const cryptoImpl = (typeof crypto !== 'undefined' && crypto && crypto.subtle && typeof crypto.subtle.digest === 'function')
      ? crypto
      : (root && root.crypto && root.crypto.subtle && typeof root.crypto.subtle.digest === 'function' ? root.crypto : null);
    if (!cryptoImpl) throw makeError('当前环境不支持 SHA-256 校验，无法安装热更新。', { code: 'crypto_unavailable' });
    const digest = await cryptoImpl.subtle.digest('SHA-256', buffer);
    const bytes = new Uint8Array(digest);
    let sha256 = '';
    for (let index = 0; index < bytes.length; index += 1) sha256 += bytes[index].toString(16).padStart(2, '0');
    const TextDecoderImpl = typeof TextDecoder !== 'undefined' ? TextDecoder : (root && root.TextDecoder);
    if (typeof TextDecoderImpl !== 'function') throw makeError('当前环境不支持解码热更新文件。', { code: 'decoder_unavailable' });
    const html = new TextDecoderImpl('utf-8').decode(buffer);
    return { html, sha256, sizeBytes: buffer.byteLength };
  }

  function getDismissedInstallerVersion() {
    const store = getStorage();
    if (!store) return '';
    try {
      const raw = store.getItem(INSTALLER_DISMISS_KEY);
      return typeof raw === 'string' ? raw.trim() : '';
    } catch (error) {
      return '';
    }
  }

  function setDismissedInstallerVersion(version) {
    const store = getStorage();
    if (!store) return;
    const value = String(version === undefined || version === null ? '' : version).trim();
    try {
      if (value) store.setItem(INSTALLER_DISMISS_KEY, value);
      else store.removeItem(INSTALLER_DISMISS_KEY);
    } catch (error) { /* preference is optional */ }
  }

  const api = {
    DEFAULT_CLOUD_BASE,
    CLIENT_HEADER,
    CLIENT_ID,
    getBase,
    getSession,
    clearSession,
    register,
    login,
    fetchMe,
    updateProfile,
    getCatalogMeta,
    fetchOfficialSkills,
    fetchOfficialItems,
    listWorkshop,
    getWorkshopItem,
    downloadWorkshopItem,
    createWorkshopItem,
    updateWorkshopItem,
    deleteWorkshopItem,
    listMyShares,
    getSharedCard,
    publishShare,
    updateShare,
    deleteShare,
    extractShareCode,
    sharePageUrl,
    listShares,
    listParties,
    getParty,
    createParty,
    updateParty,
    deleteParty,
    addPartyMember,
    removePartyMember,
    extractPartyCode,
    partyPageUrl,
    getRememberedShare,
    rememberShare,
    forgetShare,
    compareVersions,
    fetchUpdateManifest,
    downloadHotfixHtml,
    getDismissedInstallerVersion,
    setDismissedInstallerVersion,
  };

  if (typeof window !== 'undefined') window.SHIXI_CLOUD = api;
  if (root && (typeof window === 'undefined' || root !== window)) root.SHIXI_CLOUD = api;
  if (typeof module !== 'undefined' && module && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
