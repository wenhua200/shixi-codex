import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { buildRuntime } from '../build-runtime.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const packaging = path.resolve(here, '..', '..');
const require = createRequire(import.meta.url);
const initSqlJs = require('sql.js');
const wasmBinary = fs.readFileSync(path.join(packaging, 'node_modules', 'sql.js', 'dist', 'sql-wasm.wasm'));
const runtimeBundle = path.join(packaging, 'mobile', 'www', 'runtime.js');
await buildRuntime({ quiet: true });
const bundle = fs.readFileSync(runtimeBundle, 'utf8');

function isSqlite(b64) {
  if (!b64) return false;
  return Buffer.from(b64, 'base64').subarray(0, 16).toString('binary') === 'SQLite format 3\0';
}

function createStorage(initial = {}) {
  const state = {
    primary: initial.primary || '',
    backup: initial.backup || '',
    writes: 0,
    failWrites: false,
    messages: [],
  };
  state.bridge = {
    readDatabaseBase64(kind) { return kind === 'backup' ? state.backup : state.primary; },
    writeDatabaseBase64(b64) {
      state.writes += 1;
      if (state.failWrites) return JSON.stringify({ ok: false, error: '模拟磁盘空间不足' });
      if (!isSqlite(b64)) return JSON.stringify({ ok: false, error: '待保存数据不是有效的 SQLite 数据库' });
      if (isSqlite(state.primary)) state.backup = state.primary;
      state.primary = b64;
      return JSON.stringify({ ok: true });
    },
    showMessage(title, message) { state.messages.push({ title, message }); },
  };
  return state;
}

function createRuntime(storage) {
  const context = {
    console: { log() {}, warn() {}, error() {}, info() {}, debug() {} },
    setTimeout, clearTimeout, setInterval, clearInterval, queueMicrotask,
    URL, URLSearchParams, TextEncoder, TextDecoder, Response, Request, Headers, Blob, WebAssembly,
    Uint8Array, ArrayBuffer, DataView, crypto: globalThis.crypto, atob, btoa, performance,
    navigator: { userAgent: 'shixi-runtime-test' },
    document: { addEventListener() {}, visibilityState: 'visible' },
    initSqlJs,
    ShixiNativeSync: storage.bridge,
  };
  context.window = context;
  context.self = context;
  context.globalThis = context;
  context.location = { href: 'https://localhost/', protocol: 'https:', origin: 'https://localhost', hash: '' };
  context.fetch = async url => {
    if (String(url).endsWith('sql-wasm.wasm')) return new Response(wasmBinary);
    throw new Error('unexpected external fetch in offline runtime: ' + url);
  };
  vm.createContext(context);
  vm.runInContext(bundle, context, { filename: 'runtime.js' });
  async function request(method, route, body) {
    const response = await context.fetch(route, {
      method,
      headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch (_error) { /* leave text */ }
    return { status: response.status, data, text };
  }
  async function waitReady() {
    for (let i = 0; i < 120; i += 1) {
      if (context.__shixiRuntimeError) return context.__shixiRuntimeError;
      const health = await request('GET', '/api/v1/health');
      if (health.status === 200) return null;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    throw new Error('runtime did not become ready');
  }
  return { context, request, waitReady };
}

test('Android 运行层：首次空白、官方目录、原子保存、修订冲突与重启持久化', async () => {
  const storage = createStorage();
  let runtime = createRuntime(storage);
  assert.equal(await runtime.waitReady(), null);
  let result = await runtime.request('GET', '/api/v1/characters?full=1');
  assert.equal(result.status, 200);
  assert.equal(result.data.characters.length, 0, '安装包不得自带角色');
  assert.equal(storage.writes, 0, '只读请求不落盘');
  result = await runtime.request('GET', '/api/v1/official-skills?limit=200');
  assert.equal(result.data.total, 91);
  result = await runtime.request('GET', '/api/v1/official-items?limit=200');
  assert.equal(result.data.total, 27);
  assert.equal(storage.writes, 0);

  result = await runtime.request('POST', '/api/v1/characters', { character: { profile: { name: '测试角色' } } });
  assert.equal(result.status, 201);
  assert.equal(result.data.revision, 1);
  const id = result.data.character.id;
  assert.ok(isSqlite(storage.primary), '首次成功写入必须落成有效 SQLite 文件');
  assert.ok(storage.writes >= 1);
  const afterCreateWrites = storage.writes;

  result = await runtime.request('GET', '/api/v1/official-skills?limit=1');
  const skillId = result.data.items[0].id;
  result = await runtime.request('POST', `/api/v1/characters/${id}/skills/official`, { officialSkillId: skillId });
  assert.equal(result.status, 201);
  assert.equal(result.data.revision, 2);
  const revisionAfterSkill = result.data.revision;
  result = await runtime.request('POST', `/api/v1/characters/${id}/skills/official`, { officialSkillId: skillId });
  assert.equal(result.status, 200);
  assert.equal(result.data.alreadyPresent, true);
  assert.equal(result.data.revision, revisionAfterSkill, '幂等加入不能多增修订');

  result = await runtime.request('GET', '/api/v1/official-items?limit=1');
  const itemId = result.data.items[0].id;
  result = await runtime.request('POST', `/api/v1/characters/${id}/items/official`, { officialItemId: itemId, location: 'backpack' });
  assert.equal(result.status, 201);
  assert.equal(result.data.alreadyPresent, false);
  const revision = result.data.revision;
  const characterAfterItem = result.data.character;
  result = await runtime.request('GET', `/api/v1/characters/${id}/derived`);
  assert.equal(result.status, 200);
  assert.ok(result.data.derived && result.data.derived.attributes);

  const beforeConflictWrites = storage.writes;
  result = await runtime.request('PUT', `/api/v1/characters/${id}`, {
    character: { ...characterAfterItem, profile: { ...characterAfterItem.profile, name: '不应写入的名字' } },
    baseRevision: revision - 1,
  });
  assert.equal(result.status, 409);
  assert.equal(result.data.error.code, 'revision_conflict');
  assert.equal(storage.writes, beforeConflictWrites, '冲突请求不得覆盖已保存版本');

  result = await runtime.request('POST', '/api/v1/admin/official-skills/sync', {});
  assert.equal(result.status, 404, '分发版不提供管理同步');

  result = await runtime.request('GET', `/api/v1/characters/${id}`);
  const baseRevision = result.data.revision;
  const character = { ...result.data.character, profile: { ...result.data.character.profile, name: '保存后的名字' } };
  result = await runtime.request('PUT', `/api/v1/characters/${id}`, { character, baseRevision });
  assert.equal(result.status, 200);
  assert.equal(result.data.revision, baseRevision + 1);
  assert.ok(afterCreateWrites >= 1);
  assert.ok(storage.backup, '多次写入后保留上一份可用备份');

  // A completely fresh WebView runtime must read back the exact native-persisted database.
  runtime = createRuntime(storage);
  assert.equal(await runtime.waitReady(), null);
  result = await runtime.request('GET', `/api/v1/characters/${id}`);
  assert.equal(result.status, 200);
  assert.equal(result.data.character.profile.name, '保存后的名字');
  assert.equal(result.data.character.skills.length, 1);
  assert.equal(result.data.character.inventory.backpack.length, 1);
  assert.equal(result.data.revision, baseRevision + 1);
});

test('Android 运行层：本机写入失败返回明确错误并恢复到最后成功保存的状态', async () => {
  const storage = createStorage();
  const runtime = createRuntime(storage);
  assert.equal(await runtime.waitReady(), null);
  let result = await runtime.request('POST', '/api/v1/characters', { character: { profile: { name: '原始名字' } } });
  const id = result.data.character.id;
  result = await runtime.request('PUT', `/api/v1/characters/${id}`, {
    character: { ...result.data.character, profile: { ...result.data.character.profile, name: '已保存名字' } }, baseRevision: 1,
  });
  assert.equal(result.status, 200);
  assert.equal(result.data.revision, 2);
  const durablePrimary = storage.primary;
  const durableBackup = storage.backup;

  storage.failWrites = true;
  result = await runtime.request('PUT', `/api/v1/characters/${id}`, {
    character: { ...result.data.character, profile: { ...result.data.character.profile, name: '不应假装已保存' } }, baseRevision: 2,
  });
  assert.equal(result.status, 507);
  assert.equal(result.data.error.code, 'storage_write_failed');
  assert.equal(storage.primary, durablePrimary, '写盘失败不能替换正式文件');
  assert.equal(storage.backup, durableBackup);

  result = await runtime.request('GET', `/api/v1/characters/${id}`);
  assert.equal(result.status, 200);
  assert.equal(result.data.character.profile.name, '已保存名字', '失败后内存状态必须回滚');
  assert.equal(result.data.revision, 2);

  storage.failWrites = false;
  result = await runtime.request('PUT', `/api/v1/characters/${id}`, {
    character: { ...result.data.character, profile: { ...result.data.character.profile, name: '重试成功' } }, baseRevision: 2,
  });
  assert.equal(result.status, 200);
  assert.equal(result.data.revision, 3);
});

test('Android 运行层：主数据库损坏时只从最后可用备份恢复；两者都坏时不建空白覆盖', async () => {
  const storage = createStorage();
  let runtime = createRuntime(storage);
  assert.equal(await runtime.waitReady(), null);
  let result = await runtime.request('POST', '/api/v1/characters', { character: { profile: { name: '备份中应有的角色' } } });
  const id = result.data.character.id;
  result = await runtime.request('PUT', `/api/v1/characters/${id}`, {
    character: { ...result.data.character, profile: { ...result.data.character.profile, name: '备份中的最后版本' } }, baseRevision: 1,
  });
  assert.equal(result.status, 200);
  result = await runtime.request('PUT', `/api/v1/characters/${id}`, {
    character: { ...result.data.character, profile: { ...result.data.character.profile, name: '比备份更新的版本' } }, baseRevision: 2,
  });
  assert.equal(result.status, 200);
  const goodBackup = storage.backup;
  const goodPrimary = storage.primary;
  assert.ok(isSqlite(goodBackup));
  const corrupt = Buffer.from('this is not a sqlite database, keep it for manual recovery').toString('base64');
  storage.primary = corrupt;
  runtime = createRuntime(storage);
  assert.equal(await runtime.waitReady(), null);
  assert.equal(storage.messages.length, 1);
  assert.match(storage.messages[0].title, /备份恢复/);
  assert.equal(storage.primary, goodBackup, '恢复后写回主文件的是上一次成功保存版本');
  result = await runtime.request('GET', `/api/v1/characters/${id}`);
  assert.equal(result.status, 200);
  assert.equal(result.data.character.profile.name, '备份中的最后版本');
  assert.notEqual(storage.primary, corrupt);
  assert.notEqual(storage.primary, goodPrimary);

  storage.primary = corrupt;
  storage.backup = Buffer.from('also not sqlite').toString('base64');
  const badBackup = storage.backup;
  storage.messages.length = 0;
  runtime = createRuntime(storage);
  const error = await runtime.waitReady();
  assert.match(error, /原始文件仍保留/);
  assert.equal(storage.messages.length, 1);
  assert.match(storage.messages[0].title, /无法读取/);
  assert.equal(storage.primary, corrupt, '不得用空白新数据库覆盖损坏原文件');
  assert.equal(storage.backup, badBackup);
  result = await runtime.request('GET', '/api/v1/health');
  assert.equal(result.status, 503);
  assert.equal(result.data.error.code, 'local_storage_unavailable');
  assert.equal(storage.writes, 4, '初始化失败时没有发起任何数据库写入');
});

test('Android 运行层：上传立绘与设置头像后，二进制图片与头像可完整读回并持久化', async () => {
  // 合法的最小 1×1 透明 PNG（含完整 PNG 魔数与数据块）。
  const pngBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
  const pngBytes = Buffer.from(pngBase64, 'base64');
  const pngDataUrl = 'data:image/png;base64,' + pngBase64;

  async function assertPngResponse(response) {
    assert.equal(response.status, 200);
    assert.equal(String(response.headers.get('content-type') || '').toLowerCase().split(';')[0].trim(), 'image/png');
    const bytes = new Uint8Array(await response.arrayBuffer());
    assert.equal(bytes.length, pngBytes.length, '读回的图片字节长度必须与上传原图一致');
    assert.deepEqual(Array.from(bytes.subarray(0, 4)), [0x89, 0x50, 0x4e, 0x47], 'PNG 魔数必须完整保留');
    assert.ok(Buffer.from(bytes).equals(pngBytes), '读回的图片字节必须与上传原图逐字节一致');
  }

  const storage = createStorage();
  let runtime = createRuntime(storage);
  assert.equal(await runtime.waitReady(), null);

  let result = await runtime.request('POST', '/api/v1/characters', { character: { profile: { name: '图片测试角色' } } });
  assert.equal(result.status, 201);
  const id = result.data.character.id;

  result = await runtime.request('POST', `/api/v1/characters/${id}/images`, {
    dataUrl: pngDataUrl, label: '测试立绘', width: 1, height: 1,
  });
  assert.equal(result.status, 201);
  const imageId = result.data.image.id;
  assert.ok(imageId);
  assert.equal(result.data.character.profile.appearanceImages.length, 1);
  await assertPngResponse(await runtime.context.fetch(`/api/v1/characters/${id}/images/${imageId}`));

  result = await runtime.request('PUT', `/api/v1/characters/${id}/avatar`, {
    imageId, avatarDataUrl: pngDataUrl, avatarCrop: { x: 0, y: 0, zoom: 1 },
  });
  assert.equal(result.status, 200);
  assert.equal(result.data.character.profile.avatarImageId, imageId);
  await assertPngResponse(await runtime.context.fetch(`/api/v1/characters/${id}/avatar`));

  // 全新 runtime 实例只能从原生持久化的 SQLite 字节恢复，图片与头像仍须逐字节无损。
  runtime = createRuntime(storage);
  assert.equal(await runtime.waitReady(), null);
  await assertPngResponse(await runtime.context.fetch(`/api/v1/characters/${id}/images/${imageId}`));
  await assertPngResponse(await runtime.context.fetch(`/api/v1/characters/${id}/avatar`));
});
