// Android in-process runtime. It reuses the original server store and HTTP route handler,
// replacing only the Node runtime, socket, and persistence adapters.
import { Buffer } from 'buffer';
import { registerPlugin } from '@capacitor/core';
import { openStore } from '../../../server/src/store.mjs';
import { createApp } from '../../../server/src/app.mjs';
import { configureSqlEngine, exportSqlDatabase } from './sqlite-shim.mjs';

const appWindow = window;
appWindow.Buffer = Buffer;
appWindow.SHIXI_RUNTIME_MODE = 'android';
// Older Android System WebViews do not expose structuredClone. Character data is plain JSON.
if (typeof appWindow.structuredClone !== 'function') {
  appWindow.structuredClone = value => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
}
const originalFetch = appWindow.fetch.bind(appWindow);
const nativeSync = appWindow.ShixiNativeSync || null;
const Native = appWindow.Capacitor && typeof appWindow.Capacitor.isNativePlatform === 'function' && appWindow.Capacitor.isNativePlatform()
  ? registerPlugin('ShixiNative') : null;

function bytesToBase64(bytes) {
  let binary = '';
  const chunk = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(offset, Math.min(bytes.length, offset + chunk)));
  }
  return appWindow.btoa(binary);
}

function base64ToBytes(text) {
  if (!text) return null;
  const binary = appWindow.atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function jsonError(status, code, message) {
  const body = JSON.stringify({ error: { code, message } });
  return { status, headers: { 'Content-Type': 'application/json; charset=utf-8' }, body };
}

function nativeMessage(title, text) {
  try {
    if (nativeSync && typeof nativeSync.showMessage === 'function') nativeSync.showMessage(String(title), String(text));
  } catch (_error) { /* native dialog is best effort */ }
}

function parseNativeResult(value) {
  if (value && typeof value === 'object') return value;
  if (typeof value !== 'string' || !value) return { ok: false, error: '本机存储没有返回结果' };
  try { return JSON.parse(value); } catch (_error) { return { ok: false, error: '本机存储返回了无法识别的结果' }; }
}

function readStored(kind) {
  if (!nativeSync || typeof nativeSync.readDatabaseBase64 !== 'function') throw new Error('本机存储桥未加载');
  const value = nativeSync.readDatabaseBase64(kind || 'primary');
  return base64ToBytes(value || '');
}

function writeStored(bytes) {
  if (!nativeSync || typeof nativeSync.writeDatabaseBase64 !== 'function') return { ok: false, error: '本机存储桥未加载' };
  const result = parseNativeResult(nativeSync.writeDatabaseBase64(bytesToBase64(bytes)));
  if (!result.ok) return { ok: false, error: result.error || '无法写入角色数据库' };
  return result;
}

function buildEngine(SQL, bytes) {
  configureSqlEngine(SQL, bytes);
  const store = openStore({
    dbPath: '/shixi.db',
    snapshotPath: '/shixi/official-skills.snapshot.json',
    forceSeed: false,
    quiet: true,
  });
  const skills = store.seedOfficialFromFile('/shixi/official-skills.snapshot.json');
  const items = store.seedOfficialItemsFromFile('/shixi/official-items.snapshot.json');
  const server = createApp({ store, indexPath: '/shixi/index.html', adminToken: '' });
  return { store, server, skills, items };
}

let SQL = null;
let engine = null;
let lastDurable = null;

async function initializeSql() {
  if (typeof appWindow.initSqlJs !== 'function') throw new Error('离线数据库引擎未加载（sql-wasm.js 缺失）');
  const wasmResponse = await originalFetch('sql-wasm.wasm');
  if (!wasmResponse.ok) throw new Error('离线数据库引擎文件缺失（sql-wasm.wasm）');
  const wasmBinary = new Uint8Array(await wasmResponse.arrayBuffer());
  return appWindow.initSqlJs({ wasmBinary });
}

async function initializeEngine() {
  if (typeof WebAssembly !== 'object') {
    throw new Error('当前 Android System WebView 过旧，不支持离线数据库所需的 WebAssembly。请先更新 Android System WebView 或系统浏览器组件。');
  }
  SQL = await initializeSql();
  let stored;
  try { stored = readStored('primary'); }
  catch (error) { throw new Error(error && error.message ? error.message : '无法读取本机角色数据库'); }
  try {
    engine = buildEngine(SQL, stored);
    lastDurable = stored && stored.length ? stored : null;
    return;
  } catch (primaryError) {
    // Never replace an unreadable database with a blank one. Only an existing, readable backup may recover it.
    let backup = null;
    try { backup = readStored('backup'); } catch (_error) { backup = null; }
    if (backup && backup.length) {
      try {
        const recovered = buildEngine(SQL, backup);
        engine = recovered;
        lastDurable = backup;
        const restored = writeStored(backup);
        nativeMessage('时隙卡册已从备份恢复', restored.ok ? '主数据库无法读取，已恢复为上一次成功保存的版本。请核对最近一次修改；如与原文件无关，请联系分发者。' : '主数据库无法读取，当前暂用上次备份运行，但写回主文件失败。请先导出角色备份。');
        return;
      } catch (backupError) {
        const error = new Error('主数据库与备份都无法读取。为避免覆盖数据，程序不会自动新建空白卡。原始文件仍保留在本机应用目录中。');
        nativeMessage('角色数据库无法读取', error.message + '\n\n' + String((backupError && backupError.message) || backupError));
        throw error;
      }
    }
    const error = new Error('角色数据库无法读取，且没有可用备份。为避免覆盖数据，程序不会自动新建空白卡。原始文件仍保留在本机应用目录中。');
    nativeMessage('角色数据库无法读取', error.message + '\n\n' + String((primaryError && primaryError.message) || primaryError));
    throw error;
  }
}

const ready = initializeEngine().catch(error => {
  appWindow.__shixiRuntimeError = error && error.message ? error.message : String(error);
  throw error;
});
ready.catch(() => { /* reported through API responses and the native dialog */ });

class FakeResponse {
  constructor() { this.status = 200; this.headers = {}; this.chunks = []; this.headersSent = false; this.writableEnded = false; }
  writeHead(status, headers = {}) {
    this.status = status;
    const normalized = {};
    for (const [name, value] of Object.entries(headers || {})) normalized[String(name).toLowerCase()] = value;
    this.headers = { ...this.headers, ...normalized };
    this.headersSent = true;
    return this;
  }
  setHeader(name, value) { this.headers[String(name).toLowerCase()] = value; }
  getHeader(name) { return this.headers[String(name).toLowerCase()]; }
  write(chunk) {
    if (chunk === undefined || chunk === null) return true;
    if (Buffer.isBuffer(chunk)) this.chunks.push(chunk);
    else if (chunk instanceof Uint8Array) this.chunks.push(Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength));
    else this.chunks.push(Buffer.from(String(chunk), 'utf8'));
    return true;
  }
  end(chunk) {
    if (chunk !== undefined && chunk !== null) this.write(chunk);
    this.writableEnded = true; this.headersSent = true;
  }
  bytes() { return Buffer.concat(this.chunks); }
  text() { return this.bytes().toString('utf8'); }
}

async function invokeHandler(method, pathWithQuery, body) {
  if (pathWithQuery === '/api/v1/admin' || pathWithQuery.startsWith('/api/v1/admin/')) return jsonError(404, 'not_found', '分发版不提供官方目录管理同步入口');
  const payload = body === undefined || body === null ? null : Buffer.from(body);
  const headers = {};
  if (payload && payload.length) {
    headers['content-type'] = 'application/json';
    headers['content-length'] = String(payload.length);
  }
  const req = {
    method, url: pathWithQuery, headers, socket: { remoteAddress: '127.0.0.1' },
    async *[Symbol.asyncIterator]() { if (payload && payload.length) yield payload; },
  };
  const res = new FakeResponse();
  await engine.server.handler(req, res);
  const contentType = String(res.getHeader('content-type') || '').toLowerCase();
  const isBinary = contentType.startsWith('image/') || contentType.startsWith('application/octet-stream');
  if (isBinary) {
    const buf = res.bytes();
    return { status: res.status, headers: res.headers, rawBody: new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength) };
  }
  return { status: res.status, headers: res.headers, body: res.text() };
}

async function rebuildFromDurable() {
  engine = buildEngine(SQL, lastDurable || new Uint8Array());
}

async function dispatch(method, pathWithQuery, body) {
  if (!engine) {
    const reason = appWindow.__shixiRuntimeError || '本机角色数据尚未就绪';
    return jsonError(503, 'local_storage_unavailable', reason);
  }
  let result;
  try {
    result = await invokeHandler(method, pathWithQuery, body);
  } catch (error) {
    return jsonError(500, 'internal_error', '本机处理请求失败：' + (error && error.message ? error.message : String(error)));
  }
  const isWrite = method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS';
  if (isWrite && result.status >= 200 && result.status < 300) {
    const bytes = exportSqlDatabase();
    let saved;
    try { saved = writeStored(bytes); }
    catch (error) { saved = { ok: false, error: error && error.message ? error.message : String(error) }; }
    if (!saved.ok) {
      try { await rebuildFromDurable(); }
      catch (rollbackError) {
        appWindow.__shixiRuntimeError = '本机存储写入失败，且无法恢复到上次成功保存的版本：' + String(rollbackError && rollbackError.message || rollbackError);
      }
      return jsonError(507, 'storage_write_failed', '保存到本机失败，刚才的修改未生效，请检查本机可用空间后重试。' + (saved.error ? '（' + saved.error + '）' : ''));
    }
    lastDurable = bytes;
  }
  return result;
}

let serial = Promise.resolve();
function enqueueApi(method, pathWithQuery, body) {
  const work = serial.then(async () => {
    try { await ready; }
    catch (_error) { return jsonError(503, 'local_storage_unavailable', appWindow.__shixiRuntimeError || '本机角色数据无法读取'); }
    return dispatch(method, pathWithQuery, body);
  });
  serial = work.catch(() => {});
  return work;
}

function responseFromResult(result) {
  const status = result.status;
  const noBody = status === 204 || status === 205 || status === 304;
  const headers = {};
  for (const [name, value] of Object.entries(result.headers || {})) headers[String(name).toLowerCase()] = value;
  if (!Object.prototype.hasOwnProperty.call(headers, 'content-type')) headers['content-type'] = 'application/json; charset=utf-8';
  const payload = result.rawBody !== undefined ? result.rawBody : result.body;
  return new Response(noBody ? null : payload, {
    status,
    headers,
  });
}

appWindow.fetch = function shixiInProcessFetch(input, init = {}) {
  const raw = typeof input === 'string' ? input : input && input.url;
  if (typeof raw !== 'string') return originalFetch(input, init);
  let url;
  try { url = new URL(raw, appWindow.location.href); } catch (_error) { return originalFetch(input, init); }
  if (!(url.pathname === '/api/v1' || url.pathname.startsWith('/api/v1/'))) return originalFetch(input, init);
  const method = String(init.method || (input && input.method) || 'GET').toUpperCase();
  let body;
  if (init.body !== undefined && init.body !== null && method !== 'GET' && method !== 'HEAD') {
    if (typeof init.body === 'string') body = init.body;
    else return Promise.resolve(new Response(JSON.stringify({ error: { code: 'bad_request', message: '本机请求体格式不支持' } }), { status: 400, headers: { 'Content-Type': 'application/json; charset=utf-8' } }));
  }
  return enqueueApi(method, url.pathname + url.search, body).then(responseFromResult);
};

// Native file chooser, printing, and clipboard are supplied by ShixiNativePlugin. They use
// Android's system dialogs (no broad storage permission) and never upload content.
appWindow.ShixiPlatform = {
  async exportJson(suggestedName, text) {
    if (!Native) return { handled: false };
    try { return { handled: true, ...(await Native.exportJson({ suggestedName, text })) }; }
    catch (error) { return { handled: true, ok: false, error: error && error.message ? error.message : '无法打开系统保存对话框' }; }
  },
  async importJson() {
    if (!Native) return { handled: false };
    try { return { handled: true, ...(await Native.importJson()) }; }
    catch (error) { return { handled: true, ok: false, error: error && error.message ? error.message : '无法打开系统文件选择器' }; }
  },
  async printPage() {
    if (!Native) return false;
    try { await Native.printPage(); return true; } catch (_error) { return false; }
  },
  async copyText(text) {
    if (!Native) return false;
    try { await Native.copyText({ text }); return true; } catch (_error) { return false; }
  },
  async getUpdateStatus() {
    const fallback = {
      canHotfix: false,
      platform: 'android',
      coreVersion: '',
      activeHotfixVersion: '',
      hotfixStatus: 'none',
      pendingReload: false,
    };
    if (!Native || typeof Native.getUpdateStatus !== 'function') return fallback;
    try {
      const result = await Native.getUpdateStatus();
      return result && typeof result === 'object' ? result : fallback;
    } catch (_error) {
      return fallback;
    }
  },
  async installHotfix(payload) {
    if (!Native || typeof Native.installHotfix !== 'function') {
      return { ok: false, error: '当前环境不支持热更新' };
    }
    try {
      const result = await Native.installHotfix(payload || {});
      return result && typeof result === 'object' ? result : { ok: false, error: '原生热更接口返回无效结果' };
    } catch (error) {
      return { ok: false, error: error && error.message ? error.message : '安装热更新失败' };
    }
  },
  async ackHotfix() {
    if (!Native || typeof Native.ackHotfix !== 'function') return { ok: false };
    try {
      const result = await Native.ackHotfix();
      if (result && typeof result === 'object') return result;
      return { ok: result !== false };
    } catch (_error) {
      return { ok: false };
    }
  },
  async reloadHotfix() {
    if (!Native || typeof Native.reloadHotfix !== 'function') return false;
    try {
      const result = await Native.reloadHotfix();
      return result === true || Boolean(result && result.ok === true);
    } catch (_error) {
      return false;
    }
  },
  async clearHotfix() {
    if (!Native || typeof Native.clearHotfix !== 'function') {
      return { ok: false, error: '当前环境不支持热更新' };
    }
    try {
      const result = await Native.clearHotfix();
      return result && typeof result === 'object' ? result : { ok: false, error: '原生热更接口返回无效结果' };
    } catch (error) {
      return { ok: false, error: error && error.message ? error.message : '清除热更新失败' };
    }
  },
};

// Exposed only inside the local page for diagnostics; database bytes are never returned here.
appWindow.__shixiRuntime = {
  isReady: () => Boolean(engine),
  flushStatus: () => ({ durable: Boolean(lastDurable), built: Boolean(engine) }),
};
