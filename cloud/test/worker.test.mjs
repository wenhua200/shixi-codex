import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { handleRequest } from '../src/worker.mjs';

const schemaSql = readFileSync(new URL('../schema.sql', import.meta.url), 'utf8');
const skillsSnapshot = JSON.parse(readFileSync(new URL('../../server/data/official-skills.snapshot.json', import.meta.url), 'utf8'));
const itemsSnapshot = JSON.parse(readFileSync(new URL('../../server/data/official-items.snapshot.json', import.meta.url), 'utf8'));

// Minimal D1-compatible wrapper over Node 24's built-in node:sqlite.
class D1Statement {
  constructor(raw, sql, params = []) { this.raw = raw; this.sql = sql; this.params = params; }
  bind(...params) { return new D1Statement(this.raw, this.sql, params); }
  first(column) {
    const row = this.raw.prepare(this.sql).get(...this.params);
    if (!row) return null;
    return column ? row[column] : { ...row };
  }
  all() {
    return { results: this.raw.prepare(this.sql).all(...this.params).map(row => ({ ...row })), success: true, meta: {} };
  }
  run() {
    const info = this.raw.prepare(this.sql).run(...this.params);
    return { success: true, meta: { changes: Number(info.changes), last_row_id: Number(info.lastInsertRowid) } };
  }
}
function createD1() {
  const raw = new DatabaseSync(':memory:');
  raw.exec(schemaSql);
  return {
    raw,
    prepare(sql) { return new D1Statement(raw, sql); },
    async batch(statements) {
      raw.exec('BEGIN');
      try {
        const results = statements.map(statement => statement.run());
        raw.exec('COMMIT');
        return results;
      } catch (error) {
        raw.exec('ROLLBACK');
        throw error;
      }
    },
  };
}

const env = {
  DB: createD1(),
  ADMIN_PASSWORD: 'test-only-admin-pass',
  APP_CLIENT_KEY: 'test-only-client-key',
  SESSION_SECRET: 'test-only-session-secret',
};
after(() => { try { env.DB.raw.close(); } catch { /* already closed */ } });

async function call(path, options = {}) {
  const headers = new Headers(options.headers || {});
  if (options.token) headers.set('Authorization', 'Bearer ' + options.token);
  if (options.cookie) headers.set('Cookie', options.cookie);
  if (options.client !== false) headers.set('X-Shixi-Client', env.APP_CLIENT_KEY);
  if (options.adminToken) headers.set('X-Admin-Token', options.adminToken);
  let body;
  if (options.body !== undefined) {
    body = typeof options.body === 'string' ? options.body : JSON.stringify(options.body);
    if (!headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  }
  const request = new Request('https://cloud.test' + path, { method: options.method || 'GET', headers, body });
  const response = await handleRequest(request, options.env || env, {});
  const text = await response.text();
  let data;
  try { data = JSON.parse(text); } catch { data = undefined; }
  return { response, status: response.status, headers: response.headers, text, data };
}

function admin(method, path, body) {
  return call('/api/cloud/v1' + path, {
    method, body, client: false,
    cookie: adminCookie, adminToken: adminToken || undefined,
  });
}

let adminCookie = '';
let adminToken = '';

test('时隙卡册云端服务端到端', async (t) => {
  const user1 = { email: 'player1@example.com', password: 'secret123', nickname: '旅人甲' };
  const user2 = { email: 'player2@example.com', password: 'other456', nickname: '旅人乙' };
  let user1Token = '';
  let user1Id = '';
  let user2Token = '';
  let user2Id = '';

  await t.test('健康检查与 CORS 预检', async () => {
    const health = await call('/api/cloud/v1/health', { client: false });
    assert.equal(health.status, 200);
    assert.equal(health.data.ok, true);
    assert.equal(health.data.service, 'shixi-codex-cloud');
    assert.equal(health.headers.get('access-control-allow-origin'), '*');

    const preflight = await call('/api/cloud/v1/auth/register', {
      method: 'OPTIONS', client: false,
      headers: { Origin: 'https://client.example', 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type, x-shixi-client' },
    });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get('access-control-allow-origin'), '*');
    assert.match(preflight.headers.get('access-control-allow-methods'), /PATCH/);
    assert.match(preflight.headers.get('access-control-allow-methods'), /DELETE/);
    assert.match(preflight.headers.get('access-control-allow-headers'), /Content-Type/i);
    assert.match(preflight.headers.get('access-control-allow-headers'), /X-Shixi-Client/i);
    assert.match(preflight.headers.get('access-control-allow-headers'), /X-Admin-Token/i);

    const missing = await call('/api/cloud/v1/does-not-exist', { client: false });
    assert.equal(missing.status, 404);
    assert.equal(missing.headers.get('access-control-allow-origin'), '*');
  });

  await t.test('管理员登录、导入真实快照、目录读取与版本哈希变更', async () => {
    const unauthorized = await call('/api/cloud/v1/admin/skills', { client: false });
    assert.equal(unauthorized.status, 401);

    const wrong = await call('/api/cloud/v1/admin/login', { method: 'POST', body: { password: 'wrong-password' }, client: false });
    assert.equal(wrong.status, 401);

    const login = await call('/api/cloud/v1/admin/login', { method: 'POST', body: { password: env.ADMIN_PASSWORD }, client: false });
    assert.equal(login.status, 200);
    assert.ok(login.data.token);
    adminToken = login.data.token;
    const setCookie = login.headers.get('set-cookie') || '';
    assert.match(setCookie, /HttpOnly/i);
    assert.match(setCookie, /SameSite=Lax/i);
    adminCookie = setCookie.split(';')[0];
    assert.match(adminCookie, /^shixi_admin=/);

    const meByToken = await call('/api/cloud/v1/admin/me', { client: false, adminToken });
    assert.equal(meByToken.status, 200);
    assert.equal(meByToken.data.role, 'admin');
    const meByCookie = await call('/api/cloud/v1/admin/me', { client: false, cookie: adminCookie });
    assert.equal(meByCookie.status, 200);

    assert.equal(skillsSnapshot.skillCount, 91);
    assert.equal(itemsSnapshot.itemCount, 27);

    const importedSkills = await admin('POST', '/admin/skills/import', skillsSnapshot);
    assert.equal(importedSkills.status, 200);
    assert.equal(importedSkills.data.count, 91);
    const importedItems = await admin('POST', '/admin/items/import', itemsSnapshot);
    assert.equal(importedItems.status, 200);
    assert.equal(importedItems.data.count, 27);

    const skillsSnap = await call('/api/cloud/v1/catalog/skills', { client: false });
    assert.equal(skillsSnap.status, 200);
    assert.equal(skillsSnap.data.kind, 'shixi-official-skills');
    assert.equal(skillsSnap.data.schemaVersion, 1);
    assert.equal(skillsSnap.data.skillCount, 91);
    assert.equal(skillsSnap.data.skills.length, 91);
    assert.ok(Array.isArray(skillsSnap.data.professions) && skillsSnap.data.professions.length > 0);
    assert.equal(skillsSnap.data.contentSha256, skillsSnapshot.contentSha256);

    const itemsSnap = await call('/api/cloud/v1/catalog/items', { client: false });
    assert.equal(itemsSnap.status, 200);
    assert.equal(itemsSnap.data.kind, 'shixi-official-items');
    assert.equal(itemsSnap.data.schemaVersion, 1);
    assert.equal(itemsSnap.data.itemCount, 27);
    assert.equal(itemsSnap.data.items.length, 27);
    assert.ok(itemsSnap.data.pricePolicy && typeof itemsSnap.data.pricePolicy === 'object');
    assert.ok(Array.isArray(itemsSnap.data.sheets));
    assert.equal(itemsSnap.data.contentSha256, itemsSnapshot.contentSha256);

    let meta = await call('/api/cloud/v1/catalog/meta', { client: false });
    assert.equal(meta.status, 200);
    assert.equal(meta.data.skills.itemCount, 91);
    assert.equal(meta.data.items.itemCount, 27);
    assert.equal(meta.data.skills.version_hash, skillsSnapshot.contentSha256);
    assert.equal(meta.data.items.version_hash, itemsSnapshot.contentSha256);

    const hashBeforeSkill = meta.data.skills.version_hash;
    const createdSkill = await admin('POST', '/admin/skills', {
      name: '测试·星火', profession: '武者', professionCode: 'wuzhe', tags: ['测试', '星火'],
      effect: '用于端到端测试。', fields: { 类型: '测试' },
    });
    assert.equal(createdSkill.status, 201);
    const testSkillId = createdSkill.data.item.id;
    assert.ok(testSkillId);
    assert.notEqual(createdSkill.data.versionHash, hashBeforeSkill);
    meta = await call('/api/cloud/v1/catalog/meta', { client: false });
    assert.equal(meta.data.skills.itemCount, 92);
    assert.notEqual(meta.data.skills.version_hash, hashBeforeSkill);
    const snapAfterSkill = await call('/api/cloud/v1/catalog/skills', { client: false });
    assert.equal(snapAfterSkill.data.skillCount, 92);
    assert.ok(snapAfterSkill.data.skills.some(row => row.id === testSkillId && row.name === '测试·星火'));

    const updatedSkill = await admin('PUT', '/admin/skills/' + encodeURIComponent(testSkillId), { effect: '更新后的效果。' });
    assert.equal(updatedSkill.status, 200);
    assert.equal(updatedSkill.data.item.effect, '更新后的效果。');
    assert.notEqual(updatedSkill.data.versionHash, createdSkill.data.versionHash);
    const deletedSkill = await admin('DELETE', '/admin/skills/' + encodeURIComponent(testSkillId));
    assert.equal(deletedSkill.status, 200);
    assert.notEqual(deletedSkill.data.versionHash, updatedSkill.data.versionHash);
    meta = await call('/api/cloud/v1/catalog/meta', { client: false });
    assert.equal(meta.data.skills.itemCount, 91);
    assert.equal(meta.data.skills.version_hash, hashBeforeSkill);

    const hashBeforeItem = meta.data.items.version_hash;
    const createdItem = await admin('POST', '/admin/items', {
      name: '测试·时砂', sheetName: '消耗品', sheetCode: 'consumables', kind: 'consumable', kindLabel: '消耗品',
      quality: '普通', type: '消耗品', summary: '测试物品', effect: '恢复少量生命。',
      price: { raw: '10 时空币', kind: 'currency', status: 'current', amount: '10', currency: '时空币', per: null },
      fields: { 效果: '测试' },
    });
    assert.equal(createdItem.status, 201);
    const testItemId = createdItem.data.item.id;
    assert.notEqual(createdItem.data.versionHash, hashBeforeItem);
    meta = await call('/api/cloud/v1/catalog/meta', { client: false });
    assert.equal(meta.data.items.itemCount, 28);
    assert.notEqual(meta.data.items.version_hash, hashBeforeItem);

    const updatedItem = await admin('PUT', '/admin/items/' + encodeURIComponent(testItemId), { summary: '更新后的简介。' });
    assert.equal(updatedItem.status, 200);
    assert.equal(updatedItem.data.item.summary, '更新后的简介。');
    assert.notEqual(updatedItem.data.versionHash, createdItem.data.versionHash);
    const deletedItem = await admin('DELETE', '/admin/items/' + encodeURIComponent(testItemId));
    assert.equal(deletedItem.status, 200);
    assert.notEqual(deletedItem.data.versionHash, updatedItem.data.versionHash);
    meta = await call('/api/cloud/v1/catalog/meta', { client: false });
    assert.equal(meta.data.items.itemCount, 27);
    assert.equal(meta.data.items.version_hash, hashBeforeItem);

    // Admin list filters.
    const listSkills = await admin('GET', '/admin/skills?q=' + encodeURIComponent('武者') + '&profession=wuzhe&limit=5');
    assert.equal(listSkills.status, 200);
    assert.ok(listSkills.data.items.length > 0 && listSkills.data.items.length <= 5);
    assert.ok(Array.isArray(listSkills.data.professions));
    const listItems = await admin('GET', '/admin/items?sheet=consumables&limit=5');
    assert.equal(listItems.status, 200);
    assert.ok(listItems.data.items.length > 0 && listItems.data.items.length <= 5);
    assert.ok(Array.isArray(listItems.data.sheets));
  });

  await t.test('邮箱密码注册、客户端校验、登录与资料修改', async () => {
    const noClient = await call('/api/cloud/v1/auth/register', {
      method: 'POST', client: false, body: { email: user1.email, nickname: user1.nickname, password: user1.password },
    });
    assert.equal(noClient.status, 403);

    const badEmail = await call('/api/cloud/v1/auth/register', {
      method: 'POST', body: { email: 'not-an-email', nickname: '坏邮箱', password: user1.password },
    });
    assert.equal(badEmail.status, 400);

    const registered = await call('/api/cloud/v1/auth/register', {
      method: 'POST', body: { email: user1.email, nickname: user1.nickname, password: user1.password },
    });
    assert.equal(registered.status, 201);
    assert.equal(registered.data.user.email, user1.email);
    assert.equal(registered.data.user.nickname, user1.nickname);
    user1Id = registered.data.user.id;

    const duplicate = await call('/api/cloud/v1/auth/register', {
      method: 'POST', body: { email: 'PLAYER1@example.com', nickname: '重复', password: 'another789' },
    });
    assert.equal(duplicate.status, 409);

    const registered2 = await call('/api/cloud/v1/auth/register', {
      method: 'POST', body: { email: user2.email, nickname: user2.nickname, password: user2.password },
    });
    assert.equal(registered2.status, 201);
    user2Id = registered2.data.user.id;

    const login = await call('/api/cloud/v1/auth/login', {
      method: 'POST', body: { email: user1.email, password: user1.password },
    });
    assert.equal(login.status, 200);
    assert.ok(login.data.token);
    assert.equal(login.data.user.email, user1.email);
    assert.equal(login.data.email, user1.email);
    assert.equal(login.data.id, user1Id);
    user1Token = login.data.token;

    const wrongPassword = await call('/api/cloud/v1/auth/login', {
      method: 'POST', body: { email: user1.email, password: 'wrong-password' },
    });
    assert.equal(wrongPassword.status, 401);

    const me = await call('/api/cloud/v1/auth/me', { token: user1Token });
    assert.equal(me.status, 200);
    assert.equal(me.data.user.id, user1Id);

    const profile = await call('/api/cloud/v1/auth/profile', {
      method: 'PUT', token: user1Token, body: { nickname: '风旅人' },
    });
    assert.equal(profile.status, 200);
    assert.equal(profile.data.user.nickname, '风旅人');

    const changedPassword = await call('/api/cloud/v1/auth/profile', {
      method: 'PUT', token: user1Token, body: { newPassword: 'newpass456', currentPassword: user1.password },
    });
    assert.equal(changedPassword.status, 200);

    const oldLogin = await call('/api/cloud/v1/auth/login', {
      method: 'POST', body: { email: user1.email, password: user1.password },
    });
    assert.equal(oldLogin.status, 401);
    const newLogin = await call('/api/cloud/v1/auth/login', {
      method: 'POST', body: { email: user1.email, password: 'newpass456' },
    });
    assert.equal(newLogin.status, 200);
    user1.password = 'newpass456';
    user1Token = newLogin.data.token;

    const meAfter = await call('/api/cloud/v1/auth/me', { token: user1Token });
    assert.equal(meAfter.data.user.nickname, '风旅人');

    const login2 = await call('/api/cloud/v1/auth/login', {
      method: 'POST', body: { email: user2.email, password: user2.password },
    });
    assert.equal(login2.status, 200);
    user2Token = login2.data.token;
  });

  await t.test('创意工坊：发布、检索、下载、编辑、越权、隐藏与收录官方库', async () => {
    const payload = {
      name: '流火斩', nameRaw: '流火斩', profession: '武者', professionCode: 'wuzhe', tags: ['自创', '火'],
      effect: '造成火焰伤害。', notes: '', rawText: '', fields: { 类型: '近战' }, source: { provider: 'workshop' },
    };
    const noClient = await call('/api/cloud/v1/workshop', {
      method: 'POST', token: user1Token, client: false,
      body: { kind: 'skill', title: '流火斩', professionCode: 'wuzhe', payload },
    });
    assert.equal(noClient.status, 403);

    const publish = await call('/api/cloud/v1/workshop', {
      method: 'POST', token: user1Token,
      body: { kind: 'skill', title: '流火斩', professionCode: 'wuzhe', tags: ['自创', '火'], summary: '玩家自创技能', payload },
    });
    assert.equal(publish.status, 201);
    const workshopId = publish.data.item.id;
    assert.equal(publish.data.item.status, 'published');
    assert.equal(publish.data.item.authorName, '风旅人');
    assert.equal(publish.data.item.downloads, 0);

    const search = await call('/api/cloud/v1/workshop?kind=skill&profession=wuzhe&q=' + encodeURIComponent('流火'));
    assert.equal(search.status, 200);
    assert.ok(search.data.items.some(item => item.id === workshopId));
    assert.ok(search.data.total >= 1);

    const download1 = await call('/api/cloud/v1/workshop/' + encodeURIComponent(workshopId) + '/download', { method: 'POST' });
    assert.equal(download1.status, 200);
    assert.equal(download1.data.downloads, 1);
    const download2 = await call('/api/cloud/v1/workshop/' + encodeURIComponent(workshopId) + '/download', { method: 'POST' });
    assert.equal(download2.data.downloads, 2);
    const got = await call('/api/cloud/v1/workshop/' + encodeURIComponent(workshopId));
    assert.equal(got.status, 200);
    assert.equal(got.data.item.downloads, 2);

    const otherEdit = await call('/api/cloud/v1/workshop/' + encodeURIComponent(workshopId), {
      method: 'PUT', token: user2Token, body: { title: '越权修改' },
    });
    assert.equal(otherEdit.status, 403);
    const otherDelete = await call('/api/cloud/v1/workshop/' + encodeURIComponent(workshopId), {
      method: 'DELETE', token: user2Token,
    });
    assert.equal(otherDelete.status, 403);

    const edited = await call('/api/cloud/v1/workshop/' + encodeURIComponent(workshopId), {
      method: 'PUT', token: user1Token, body: { title: '流火斩·改', summary: '更新后的摘要' },
    });
    assert.equal(edited.status, 200);
    assert.equal(edited.data.item.title, '流火斩·改');
    assert.equal(edited.data.item.authorName, '风旅人');

    const hidden = await admin('PATCH', '/admin/workshop/' + encodeURIComponent(workshopId), { status: 'hidden' });
    assert.equal(hidden.status, 200);
    assert.equal(hidden.data.item.status, 'hidden');
    const publicAfterHide = await call('/api/cloud/v1/workshop?q=' + encodeURIComponent('流火'));
    assert.ok(!publicAfterHide.data.items.some(item => item.id === workshopId));
    const publicGetHidden = await call('/api/cloud/v1/workshop/' + encodeURIComponent(workshopId));
    assert.equal(publicGetHidden.status, 404);
    const adminHiddenList = await admin('GET', '/admin/workshop?kind=skill&q=' + encodeURIComponent('流火'));
    assert.equal(adminHiddenList.status, 200);
    assert.ok(adminHiddenList.data.items.some(item => item.id === workshopId && item.status === 'hidden'));

    const restored = await admin('PATCH', '/admin/workshop/' + encodeURIComponent(workshopId), { status: 'published' });
    assert.equal(restored.status, 200);
    assert.equal(restored.data.item.status, 'published');

    const beforePromote = await call('/api/cloud/v1/catalog/meta', { client: false });
    const promoted = await admin('POST', '/admin/workshop/' + encodeURIComponent(workshopId) + '/promote', {});
    assert.equal(promoted.status, 200);
    assert.equal(promoted.data.kind, 'skill');
    assert.ok(promoted.data.officialId);
    const afterPromote = await call('/api/cloud/v1/catalog/meta', { client: false });
    assert.equal(afterPromote.data.skills.itemCount, beforePromote.data.skills.itemCount + 1);
    assert.notEqual(afterPromote.data.skills.version_hash, beforePromote.data.skills.version_hash);
    const skillsSnap = await call('/api/cloud/v1/catalog/skills', { client: false });
    assert.ok(skillsSnap.data.skills.some(row => row.id === promoted.data.officialId && row.name === '流火斩'));

    // A second kind (item) also promotes into the official item catalog.
    const itemPayload = {
      name: '时砂瓶', sheetName: '玩家工坊', sheetCode: 'workshop', kind: 'consumable', kindLabel: '消耗品',
      quality: '普通', type: '消耗品', summary: '玩家自创物品', effect: '恢复少量生命。',
      price: { raw: '20 时空币', kind: 'currency', status: 'current', amount: '20', currency: '时空币', per: null },
      fields: { 效果: '恢复少量生命' }, source: { provider: 'workshop' },
    };
    const itemWorkshop = await call('/api/cloud/v1/workshop', {
      method: 'POST', token: user1Token,
      body: { kind: 'item', title: '时砂瓶', payload: itemPayload },
    });
    assert.equal(itemWorkshop.status, 201);
    const itemWsId = itemWorkshop.data.item.id;
    const itemsBefore = await call('/api/cloud/v1/catalog/meta', { client: false });
    const promotedItem = await admin('POST', '/admin/workshop/' + encodeURIComponent(itemWsId) + '/promote', {});
    assert.equal(promotedItem.status, 200);
    assert.equal(promotedItem.data.kind, 'item');
    const itemsAfter = await call('/api/cloud/v1/catalog/meta', { client: false });
    assert.equal(itemsAfter.data.items.itemCount, itemsBefore.data.items.itemCount + 1);
    assert.notEqual(itemsAfter.data.items.version_hash, itemsBefore.data.items.version_hash);

    const removePromotedItem = await admin('DELETE', '/admin/items/' + encodeURIComponent(promotedItem.data.officialId));
    assert.equal(removePromotedItem.status, 200);
    const itemsBack = await call('/api/cloud/v1/catalog/meta', { client: false });
    assert.equal(itemsBack.data.items.itemCount, itemsBefore.data.items.itemCount);

    // Admin permanent delete of the item workshop entry.
    const adminDeleteWorkshop = await admin('DELETE', '/admin/workshop/' + encodeURIComponent(itemWsId));
    assert.equal(adminDeleteWorkshop.status, 200);
    assert.equal((await call('/api/cloud/v1/workshop/' + encodeURIComponent(itemWsId))).status, 404);

    // Owner can withdraw (delete) their own workshop entry.
    const tempWs = await call('/api/cloud/v1/workshop', {
      method: 'POST', token: user1Token,
      body: { kind: 'skill', title: '待撤回作品', payload: { name: '待撤回作品', profession: '武者', professionCode: 'wuzhe' } },
    });
    assert.equal(tempWs.status, 201);
    const withdrawn = await call('/api/cloud/v1/workshop/' + encodeURIComponent(tempWs.data.item.id), {
      method: 'DELETE', token: user1Token,
    });
    assert.equal(withdrawn.status, 200);
    assert.equal((await call('/api/cloud/v1/workshop/' + encodeURIComponent(tempWs.data.item.id))).status, 404);
  });

  await t.test('云端角色卡：发布、跨设备列表、原码覆盖、只读页转义、越权与管理员删除', async () => {
    const maliciousName = '测试卡<script>alert("x")</script>';
    const longTraitText = '特性长文·' + '星夜潜行 '.repeat(36) + '·特性长文结束';
    const longItemSummary = '简介长文·' + '古老火把的来历 '.repeat(28) + '·简介长文结束';
    const longItemEffect = '效果长文·' + '照亮周围并驱散迷雾 '.repeat(28) + '·效果长文结束';
    const longItemNotes = '备注长文·' + '不可浸水也不可拆解 '.repeat(28) + '·备注长文结束';
    const longItemDescription = '描述长文·' + '来自旧时代的遗物 '.repeat(28) + '·描述长文结束';
    const longItemField = '栏目长文·' + '来源可靠的旧物 '.repeat(28) + '·栏目长文结束';
    const card = {
      app: 'shixi-codex', schema: 1,
      profile: {
        name: maliciousName, cls: '魔法师', level: 7, origin: '雾港', faction: '星环议会',
        background: '来自时隙深处的旅人。',
      },
      attributes: {
        strength: { talentItems: [{ id: 't1', name: '力量天赋', value: 3 }], extraItems: [{ id: 'e1', name: '锻炼', value: 2 }] },
        agility: { talentItems: [{ id: 't2', value: 4 }], extraItems: [] },
        constitution: { talentItems: [{ id: 't3', value: 5 }], extraItems: [] },
        intelligence: { talentItems: [{ id: 't4', value: 6 }], extraItems: [{ id: 'e2', value: 1 }] },
        temperament: { talentItems: [{ id: 't5', value: 4 }], extraItems: [] },
        willpower: { talentItems: [{ id: 't6', value: 5 }], extraItems: [] },
        perception: { talentItems: [{ id: 't7', value: 3 }], extraItems: [] },
      },
      skills: [{
        id: 'skill_1', name: '星火<svg onload=alert(1)>', professionCode: 'mofashi', equipped: true,
        fields: { 类型: '法术', 说明: '<img src=x onerror="alert(2)">' }, notes: '备注<script>alert(3)</script>',
      }, {
        id: 'skill_2', name: '旧约回响', professionCode: 'qiyue', equipped: true,
        fields: { 特征: '契约、回响', 描述: '验证真实职业代码映射。' },
      }],
      skillSettings: {
        magicBaseSpells: [{
          id: 'grant_base', name: '底板·星轨回响', equipped: true,
          fields: { 特征: '星轨、护盾', 效果: '底板法术效果', 空白栏: '' },
          notes: '底板备注',
        }],
        magicCore: {
          id: 'core_1', name: '星核法印', equipped: true,
          addedSpells: [{
            id: 'grant_core', name: '核心·霜月封存', equipped: true,
            fields: { 效果: '核心法术效果' },
          }],
          enhancements: [
            { id: 'enh_core_grant', kind: 'grant', target: '', effect: '核心强化：法术范围扩大 <img src=x onerror="alert(6)">' },
            { id: 'enh_core_feature', kind: 'feature', target: '冰', effect: '特征强化不应出现在给予法术强化列表' },
          ],
        },
        magicMarkers: [{
          id: 'marker_1', name: '月蚀透镜', equipped: true,
          addedSpells: [{
            id: 'grant_marker', name: '标志物·月蚀射线', equipped: true,
            fields: { 特征: '月蚀、射线', 效果: '标志物法术效果', 空白栏: '' },
          }],
          enhancements: [
            { id: 'enh_marker_grant', kind: 'grant', target: '', effect: '月蚀强化：穿透提升' },
            { id: 'enh_marker_feature', kind: 'feature', target: '月蚀', effect: '特征强化不应出现在给予法术强化列表' },
          ],
        }, {
          id: 'marker_2', name: '沉睡沙漏', equipped: false,
          addedSpells: [{
            id: 'grant_marker_sleep', name: '标志物·流砂停滞', equipped: true,
            fields: { 效果: '未装载标志物法术效果' },
          }],
          enhancements: [
            { id: 'enh_marker_sleep', kind: 'grant', target: '', effect: '沙漏强化：时间延长' },
          ],
        }],
      },
      customTraits: [{ id: 'trait_1', name: '夜行者', effect: '在黑暗中视物 <b>测试</b>' + longTraitText, note: '注' }],
      inventory: {
        backpack: [{
          id: 'item_1', name: '火把<script>', quantity: 2, unit: '支', quality: '普通', type: '工具',
          summary: longItemSummary, effect: longItemEffect, notes: longItemNotes,
          description: longItemDescription, price: '旧币 12', priceStatus: 'legacy_era',
          priceNote: '旧时代遗物标价，仅作叙事参考。',
          fields: [
            { key: '来源', value: '初始装备' },
            { key: '空白栏目', value: '' },
            { key: '自定义长栏', value: longItemField },
          ],
        }],
        warehouse: [],
      },
      resources: [{ id: 'coin', name: '时空币', entries: [{ id: 'coin_1', label: '旅费', amount: 75 }] }],
      featureNotes: { __knowledgeGrowth: '{"cls":"魔法师","baseLevel":1,"applied":[]}' },
    };
    const summary = {
      attributes: {
        strength: { talent: 3, extra: 2, total: 5 },
        agility: { talent: 4, extra: 0, total: 4 },
        constitution: { talent: 5, extra: 0, total: 5 },
        intelligence: { talent: 6, extra: 1, total: 7, transcendent: true, dice: 'D100' },
        temperament: { talent: 4, extra: 0, total: 4 },
        willpower: { talent: 5, extra: 0, total: 5 },
        perception: { talent: 3, extra: 0, total: 3 },
      },
      hp: { max: 30, current: 30 },
      sp: { max: 20, current: 18 },
      qi: { max: 10, current: 10 },
      specials: { armor: { total: 3 } },
      dodge: 2,
      resources: { coin: { balance: 75 } },
    };
    const avatarDataUrl = 'data:image/png;base64,AAAA';
    const gallery = ['data:image/png;base64,AAAA', 'data:image/jpeg;base64,BBBB'];
    const shareBody = { name: maliciousName, profession: '魔法师', level: 7, summary, card, avatarDataUrl, gallery };

    const noClient = await call('/api/cloud/v1/shares', { method: 'POST', token: user1Token, client: false, body: shareBody });
    assert.equal(noClient.status, 403);

    const tooManyImages = await call('/api/cloud/v1/shares', {
      method: 'POST', token: user1Token,
      body: { ...shareBody, gallery: [avatarDataUrl, avatarDataUrl, avatarDataUrl, avatarDataUrl] },
    });
    assert.equal(tooManyImages.status, 400);

    const created = await call('/api/cloud/v1/shares', { method: 'POST', token: user1Token, body: shareBody });
    assert.equal(created.status, 201);
    assert.equal(created.data.created, true);
    const shareCode = created.data.share.code;
    assert.match(shareCode, /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/);
    assert.equal(created.data.share.views, 0);
    assert.equal(created.data.share.avatarDataUrl, avatarDataUrl);
    assert.equal(created.data.share.gallery.length, 2);
    assert.equal(created.data.share.authorName, '风旅人');

    const publicOne = await call('/api/cloud/v1/shares/' + encodeURIComponent(shareCode), { client: false });
    assert.equal(publicOne.status, 200);
    assert.equal(publicOne.data.share.views, 1);
    const publicNoCount = await call('/api/cloud/v1/shares/' + encodeURIComponent(shareCode) + '?noCount=1', { client: false });
    assert.equal(publicNoCount.data.share.views, 1);

    // A fresh login represents a different device and sees the same shared card.
    const freshLogin = await call('/api/cloud/v1/auth/login', {
      method: 'POST', body: { email: user1.email, password: user1.password },
    });
    assert.equal(freshLogin.status, 200);
    const crossDeviceToken = freshLogin.data.token;
    const mine = await call('/api/cloud/v1/shares/mine', { token: crossDeviceToken });
    assert.equal(mine.status, 200);
    assert.equal(mine.data.items.length, 1);
    assert.equal(mine.data.items[0].code, shareCode);
    assert.equal(mine.data.items[0].card.profile.name, maliciousName);

    const otherUpdate = await call('/api/cloud/v1/shares/' + encodeURIComponent(shareCode), {
      method: 'PUT', token: user2Token, body: { name: '越权修改' },
    });
    assert.equal(otherUpdate.status, 403);

    // Other user's attempt to reuse the code creates a new code rather than overwriting.
    const otherCreate = await call('/api/cloud/v1/shares', {
      method: 'POST', token: user2Token,
      body: { code: shareCode, name: '旅人乙的卡', profession: '武者', level: 3, summary: {}, card: { profile: { name: '旅人乙的卡' } } },
    });
    assert.equal(otherCreate.status, 201);
    assert.notEqual(otherCreate.data.share.code, shareCode);
    const secondCode = otherCreate.data.share.code;
    const mine1AfterOther = await call('/api/cloud/v1/shares/mine', { token: crossDeviceToken });
    assert.equal(mine1AfterOther.data.items.length, 1);
    assert.equal(mine1AfterOther.data.items[0].name, maliciousName);

    // Same owner + same code overwrites in place, keeping images and code.
    const updated = await call('/api/cloud/v1/shares', {
      method: 'POST', token: crossDeviceToken,
      body: {
        code: shareCode, name: maliciousName + '·改', profession: '魔法师', level: 8, summary,
        card: { ...card, profile: { ...card.profile, name: maliciousName + '·改' } },
      },
    });
    assert.equal(updated.status, 200);
    assert.equal(updated.data.created, false);
    assert.equal(updated.data.share.code, shareCode);
    assert.equal(updated.data.share.name, maliciousName + '·改');
    assert.equal(updated.data.share.level, 8);
    assert.equal(updated.data.share.avatarDataUrl, avatarDataUrl);
    assert.equal(updated.data.share.gallery.length, 2);
    const mineAgain = await call('/api/cloud/v1/shares/mine', { token: crossDeviceToken });
    assert.equal(mineAgain.data.items.length, 1);

    // Server-rendered read-only page: XSS payloads must be escaped, and views increment.
    const page = await call('/s/' + encodeURIComponent(shareCode), { client: false });
    assert.equal(page.status, 200);
    assert.match(page.headers.get('content-type'), /text\/html/);
    assert.ok(page.text.includes('测试卡&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;'));
    assert.ok(!page.text.includes('测试卡<script>alert'));
    assert.ok(page.text.includes('星火&lt;svg onload=alert(1)&gt;'));
    assert.ok(!page.text.includes('<svg onload=alert(1)>'));
    assert.ok(!page.text.includes('<img src=x onerror="alert(2)">'));
    assert.ok(!page.text.includes('<script>alert(3)</script>'));
    assert.ok(page.text.includes('&lt;b&gt;测试&lt;/b&gt;'));
    assert.ok(page.text.includes('超凡 · D100'));
    assert.ok(!page.text.includes('__knowledgeGrowth'));
    assert.ok(page.text.includes('时空币') && page.text.includes('75'));
    assert.ok(page.text.includes('火把&lt;script&gt;'));
    assert.ok(page.text.includes(avatarDataUrl));
    assert.ok(page.text.includes('/s/' + shareCode));

    // Read-only page: granted spells, their source labels and enhancements, plus long-form trait/item details.
    assert.ok(page.text.includes('<details'));
    assert.match(page.text, /<details class="skill"/);
    assert.match(page.text, /<details class="trait-card"/);
    assert.match(page.text, /<details class="item-card"/);
    for (const expected of [
      '旧约回响', '契约人',
      '底板·星轨回响', '法术基盘底板',
      '核心·霜月封存', '核心标志物 · 星核法印', '核心强化：法术范围扩大',
      '标志物·月蚀射线', '标志物 · 月蚀透镜', '月蚀强化：穿透提升',
      '标志物·流砂停滞', '标志物 · 沉睡沙漏', '沙漏强化：时间延长',
    ]) {
      assert.ok(page.text.includes(expected), '分享页应完整包含：' + expected);
    }
    assert.ok(page.text.includes('未装载'));
    assert.ok(page.text.includes(longTraitText));
    assert.ok(page.text.includes(longItemSummary));
    assert.ok(page.text.includes(longItemEffect));
    assert.ok(page.text.includes(longItemNotes));
    assert.ok(page.text.includes(longItemDescription));
    assert.ok(page.text.includes(longItemField));
    assert.ok(page.text.includes('旧时代标价'));
    assert.ok(page.text.includes('旧时代遗物标价，仅作叙事参考。'));
    assert.ok(page.text.includes('核心强化：法术范围扩大 &lt;img src=x onerror=&quot;alert(6)&quot;&gt;'));
    assert.ok(!page.text.includes('<img src=x onerror="alert(6)">'));
    assert.ok(!page.text.includes('空白栏目'));
    assert.ok(!page.text.includes('特征强化不应出现在给予法术强化列表'));

    const afterPage = await call('/api/cloud/v1/shares/' + encodeURIComponent(shareCode) + '?noCount=1', { client: false });
    assert.equal(afterPage.data.share.views, 2);

    const adminShares = await admin('GET', '/admin/shares');
    assert.equal(adminShares.status, 200);
    assert.ok(adminShares.data.items.some(item => item.code === shareCode && item.views === 2 && item.authorName === '风旅人'));
    const adminDeleteShare = await admin('DELETE', '/admin/shares/' + encodeURIComponent(shareCode));
    assert.equal(adminDeleteShare.status, 200);
    assert.equal((await call('/api/cloud/v1/shares/' + encodeURIComponent(shareCode), { client: false })).status, 404);
    assert.equal((await call('/s/' + encodeURIComponent(shareCode), { client: false })).status, 404);

    // User-owned PUT and DELETE are also covered on the second user's card.
    const putSecond = await call('/api/cloud/v1/shares/' + encodeURIComponent(secondCode), {
      method: 'PUT', token: user2Token, body: { name: '旅人乙的卡·改', level: 4 },
    });
    assert.equal(putSecond.status, 200);
    assert.equal(putSecond.data.share.name, '旅人乙的卡·改');
    const deleteSecond = await call('/api/cloud/v1/shares/' + encodeURIComponent(secondCode), {
      method: 'DELETE', token: user2Token, client: true,
    });
    assert.equal(deleteSecond.status, 200);
    const missingClientDelete = await call('/api/cloud/v1/shares/' + encodeURIComponent(secondCode), {
      method: 'DELETE', token: user2Token, client: false,
    });
    assert.equal(missingClientDelete.status, 403);
  });

  await t.test('云端角色一览、跑团小队、GM 总览页与管理员小队管理', async () => {
    const partyXss = '<script>alert(1)</script>';
    const roleXss = '<img src=x onerror="alert(1)">';
    const cardXss = '<script>alert("card")</script>';

    const ownerSkills = [];
    for (let index = 1; index <= 10; index += 1) {
      ownerSkills.push({
        id: 'skill_' + index, name: '技能' + index, professionCode: 'wuzhe', equipped: true,
        fields: { 说明: '技能' + index }, notes: '',
      });
    }
    const ownerSummary = {
      attributes: {
        strength: { talent: 3, extra: 1, total: 4 },
        agility: { talent: 2, extra: 1, total: 3 },
        constitution: { talent: 3, extra: 0, total: 3 },
        intelligence: { talent: 6, extra: 2, total: 8, transcendent: true, dice: 'D100' },
        temperament: { talent: 2, extra: 0, total: 2 },
        willpower: { talent: 3, extra: 0, total: 3 },
        perception: { talent: 2, extra: 0, total: 2 },
      },
      hp: { max: 30, current: 24 },
      sp: { max: 20, current: 16 },
      qi: { max: 10, current: 7 },
      specials: { armor: { total: 3 } },
      dodge: 2,
      resources: { coin: { balance: 60 } },
    };
    const ownerCard = {
      profile: { name: '甲·星图' + cardXss, cls: '武者', level: 3, origin: '雾港', faction: '星环议会' },
      skills: ownerSkills,
      inventory: { backpack: [], warehouse: [] },
      resources: [{ id: 'coin', name: '时空币', entries: [{ id: 'coin_1', label: '旅费', amount: 60 }] }],
    };
    const createdOwner = await call('/api/cloud/v1/shares', {
      method: 'POST', token: user1Token,
      body: {
        name: '甲·星图' + cardXss, profession: '武者', level: 3, summary: ownerSummary, card: ownerCard,
        avatarDataUrl: 'data:image/png;base64,AAAA',
      },
    });
    assert.equal(createdOwner.status, 201);
    const ownerCode = createdOwner.data.share.code;

    const createdOwner2 = await call('/api/cloud/v1/shares', {
      method: 'POST', token: user1Token,
      body: {
        name: '甲·备选', profession: '魔法师', level: 2,
        summary: { hp: { max: 18, current: 18 } },
        card: { profile: { name: '甲·备选', cls: '魔法师', level: 2 } },
      },
    });
    assert.equal(createdOwner2.status, 201);
    const ownerCode2 = createdOwner2.data.share.code;

    const createdOther = await call('/api/cloud/v1/shares', {
      method: 'POST', token: user2Token,
      body: {
        name: '乙·铁壁', profession: '科技战士', level: 4,
        summary: { hp: { max: 36, current: 36 }, sp: { max: 12, current: 12 }, specials: { armor: { total: 6 } }, dodge: 1 },
        card: {
          profile: { name: '乙·铁壁', cls: '科技战士', level: 4 },
          skills: [{ id: 's_other', name: '护盾展开', professionCode: 'keji', equipped: true }],
        },
        avatarDataUrl: 'data:image/png;base64,BBBB',
      },
    });
    assert.equal(createdOther.status, 201);
    const otherCode = createdOther.data.share.code;

    const createdOther2 = await call('/api/cloud/v1/shares', {
      method: 'POST', token: user2Token,
      body: {
        name: '乙·疾风', profession: '异能者', level: 3,
        summary: { hp: { max: 20, current: 20 } },
        card: { profile: { name: '乙·疾风', cls: '异能者', level: 3 } },
      },
    });
    assert.equal(createdOther2.status, 201);
    const otherCode2 = createdOther2.data.share.code;

    // 公开角色一览：轻量字段、搜索、职业筛选、mine 与 isOwner。
    const publicShares = await call('/api/cloud/v1/shares?limit=100', { client: false });
    assert.equal(publicShares.status, 200);
    const publicOwner = publicShares.data.items.find(item => item.code === ownerCode);
    assert.ok(publicOwner);
    assert.equal(publicOwner.isOwner, false);
    assert.equal(publicOwner.avatarDataUrl, 'data:image/png;base64,AAAA');
    assert.equal(typeof publicOwner.summary, 'object');
    assert.ok(!('card' in publicOwner) && !('gallery' in publicOwner));

    const ownerViewedShares = await call('/api/cloud/v1/shares?limit=100', { token: user1Token });
    assert.equal(ownerViewedShares.data.items.find(item => item.code === ownerCode).isOwner, true);
    assert.equal(ownerViewedShares.data.items.find(item => item.code === otherCode).isOwner, false);

    const searchedShares = await call('/api/cloud/v1/shares?q=' + encodeURIComponent('星图'));
    assert.ok(searchedShares.data.items.some(item => item.code === ownerCode));
    assert.ok(!searchedShares.data.items.some(item => item.code === otherCode));
    const professionShares = await call('/api/cloud/v1/shares?profession=' + encodeURIComponent('科技战士'));
    assert.ok(professionShares.data.items.some(item => item.code === otherCode));
    assert.ok(!professionShares.data.items.some(item => item.code === ownerCode));
    const anonymousMineShares = await call('/api/cloud/v1/shares?mine=1', { client: false });
    assert.equal(anonymousMineShares.status, 401);
    const mineShares = await call('/api/cloud/v1/shares?mine=1&limit=100', { token: user1Token });
    assert.ok(mineShares.data.items.some(item => item.code === ownerCode));
    assert.ok(!mineShares.data.items.some(item => item.code === otherCode));
    assert.ok(mineShares.data.items.every(item => item.isOwner === true));
    const limitedShares = await call('/api/cloud/v1/shares?limit=1');
    assert.equal(limitedShares.data.items.length, 1);
    assert.ok(limitedShares.data.total >= 4);

    const shareDetailAnon = await call('/api/cloud/v1/shares/' + encodeURIComponent(ownerCode), { client: false });
    assert.equal(shareDetailAnon.status, 200);
    assert.equal(shareDetailAnon.data.share.isOwner, false);
    const shareDetailOwner = await call('/api/cloud/v1/shares/' + encodeURIComponent(ownerCode), { token: user1Token });
    assert.equal(shareDetailOwner.data.share.isOwner, true);
    const shareMine = await call('/api/cloud/v1/shares/mine', { token: user1Token });
    assert.ok(shareMine.data.items.length >= 2);
    assert.ok(shareMine.data.items.every(item => item.isOwner === true));

    // 小队创建：缺少客户端凭证被拒；初始只接纳有效存在的角色卡。
    const deniedPartyCreate = await call('/api/cloud/v1/parties', {
      method: 'POST', token: user1Token, client: false, body: { name: '缺客户端凭证' },
    });
    assert.equal(deniedPartyCreate.status, 403);
    const createdParty = await call('/api/cloud/v1/parties', {
      method: 'POST', token: user1Token,
      body: {
        name: '星海小队' + partyXss,
        description: '探索时隙的小队' + partyXss,
        gmName: 'GM' + partyXss,
        cardCodes: [ownerCode, 'ZZZZZZ'],
      },
    });
    assert.equal(createdParty.status, 201);
    const partyCode = createdParty.data.party.code;
    assert.match(partyCode, /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/);
    assert.equal(createdParty.data.party.isOwner, true);
    assert.equal(createdParty.data.party.members.length, 1);
    assert.equal(createdParty.data.party.members[0].cardCode, ownerCode);
    assert.equal(createdParty.data.party.members[0].roleNote, '');
    assert.equal(createdParty.data.party.members[0].sortOrder, 0);
    assert.equal(createdParty.data.party.members[0].canRemove, true);
    assert.equal(createdParty.data.party.members[0].share.isOwner, true);

    const partyListAnon = await call('/api/cloud/v1/parties?limit=100', { client: false });
    assert.equal(partyListAnon.status, 200);
    const listedParty = partyListAnon.data.items.find(item => item.code === partyCode);
    assert.ok(listedParty);
    assert.equal(listedParty.isOwner, false);
    assert.equal(listedParty.memberCount, 1);
    assert.equal(listedParty.membersPreview.length, 1);
    assert.equal(listedParty.membersPreview[0].cardCode, ownerCode);
    assert.equal(listedParty.membersPreview[0].profession, '武者');
    assert.equal(listedParty.membersPreview[0].level, 3);
    assert.ok(listedParty.membersPreview[0].avatarDataUrl.startsWith('data:image/png;base64,'));
    const partyListOwner = await call('/api/cloud/v1/parties?limit=100', { token: user1Token });
    assert.equal(partyListOwner.data.items.find(item => item.code === partyCode).isOwner, true);
    const partyListMine = await call('/api/cloud/v1/parties?mine=1&limit=100', { token: user1Token });
    assert.ok(partyListMine.data.items.some(item => item.code === partyCode));
    const partyListMine2 = await call('/api/cloud/v1/parties?mine=1&limit=100', { token: user2Token });
    assert.ok(!partyListMine2.data.items.some(item => item.code === partyCode));
    const anonymousMineParties = await call('/api/cloud/v1/parties?mine=1', { client: false });
    assert.equal(anonymousMineParties.status, 401);
    const searchedParties = await call('/api/cloud/v1/parties?q=' + encodeURIComponent('星海'));
    assert.ok(searchedParties.data.items.some(item => item.code === partyCode));

    // 详情：匿名视角、创建者视角与大小写归一化。
    const partyDetailAnon = await call('/api/cloud/v1/parties/' + partyCode.toLowerCase(), { client: false });
    assert.equal(partyDetailAnon.status, 200);
    assert.equal(partyDetailAnon.data.party.isOwner, false);
    assert.equal(partyDetailAnon.data.party.name, '星海小队' + partyXss);
    assert.equal(partyDetailAnon.data.party.members[0].canRemove, false);
    assert.equal(partyDetailAnon.data.party.members[0].share.isOwner, false);
    assert.equal(partyDetailAnon.data.party.members[0].share.avatarDataUrl, 'data:image/png;base64,AAAA');
    const partyDetailOwner = await call('/api/cloud/v1/parties/' + partyCode, { token: user1Token });
    assert.equal(partyDetailOwner.data.party.isOwner, true);
    assert.equal(partyDetailOwner.data.party.members[0].canRemove, true);
    assert.equal(partyDetailOwner.data.party.members[0].share.isOwner, true);

    // GM 可拉任意云端角色卡入队；重复加入只更新 roleNote。
    const gmAdd = await call('/api/cloud/v1/parties/' + partyCode + '/members', {
      method: 'POST', token: user1Token, body: { cardCode: otherCode, roleNote: '突击手' + roleXss },
    });
    assert.equal(gmAdd.status, 200);
    assert.equal(gmAdd.data.party.members.length, 2);
    const gmAddedMember = gmAdd.data.party.members.find(member => member.cardCode === otherCode);
    assert.equal(gmAddedMember.roleNote, '突击手' + roleXss);
    assert.equal(gmAddedMember.sortOrder, 1);
    assert.equal(gmAddedMember.share.isOwner, false);
    const gmAddAgain = await call('/api/cloud/v1/parties/' + partyCode + '/members', {
      method: 'POST', token: user1Token, body: { cardCode: otherCode, roleNote: '突击手' + roleXss },
    });
    assert.equal(gmAddAgain.data.party.members.length, 2);

    // 普通玩家可加入自己上传的角色卡，但不能替别人加入。
    const selfAdd = await call('/api/cloud/v1/parties/' + partyCode + '/members', {
      method: 'POST', token: user2Token, body: { cardCode: otherCode2, roleNote: '游侠' },
    });
    assert.equal(selfAdd.status, 200);
    assert.equal(selfAdd.data.party.members.length, 3);
    assert.equal(selfAdd.data.party.members.find(member => member.cardCode === otherCode2).roleNote, '游侠');
    const forbiddenAdd = await call('/api/cloud/v1/parties/' + partyCode + '/members', {
      method: 'POST', token: user2Token, body: { cardCode: ownerCode2, roleNote: '越权加入' },
    });
    assert.equal(forbiddenAdd.status, 403);

    // 角色卡主在查看详情时拥有对自身成员的移除标记。
    const partyDetailUser2 = await call('/api/cloud/v1/parties/' + partyCode, { token: user2Token });
    assert.equal(partyDetailUser2.data.party.members.find(member => member.cardCode === otherCode2).canRemove, true);
    assert.equal(partyDetailUser2.data.party.members.find(member => member.cardCode === ownerCode).canRemove, false);

    // 第三方用户：既不是队长也不是角色卡主，不能移除成员。
    const thirdUser = { email: 'player3@example.com', password: 'third789', nickname: '旅人丙' };
    assert.equal((await call('/api/cloud/v1/auth/register', { method: 'POST', body: thirdUser })).status, 201);
    const thirdLogin = await call('/api/cloud/v1/auth/login', {
      method: 'POST', body: { email: thirdUser.email, password: thirdUser.password },
    });
    assert.equal(thirdLogin.status, 200);
    const user3Token = thirdLogin.data.token;
    const thirdRemove = await call('/api/cloud/v1/parties/' + partyCode + '/members/' + otherCode, {
      method: 'DELETE', token: user3Token,
    });
    assert.equal(thirdRemove.status, 403);

    // 角色卡上传者可以移出自己的卡；随后可重新加入。
    const ownerRemove = await call('/api/cloud/v1/parties/' + partyCode + '/members/' + otherCode2, {
      method: 'DELETE', token: user2Token,
    });
    assert.equal(ownerRemove.status, 200);
    assert.ok(!ownerRemove.data.party.members.some(member => member.cardCode === otherCode2));
    const ownerReadd = await call('/api/cloud/v1/parties/' + partyCode + '/members', {
      method: 'POST', token: user2Token, body: { cardCode: otherCode2, roleNote: '游侠' },
    });
    assert.equal(ownerReadd.status, 200);
    assert.ok(ownerReadd.data.party.members.some(member => member.cardCode === otherCode2));

    // 小队创建者（GM）可以移出任意成员；随后可重新拉入。
    const gmRemove = await call('/api/cloud/v1/parties/' + partyCode + '/members/' + otherCode, {
      method: 'DELETE', token: user1Token,
    });
    assert.equal(gmRemove.status, 200);
    assert.ok(!gmRemove.data.party.members.some(member => member.cardCode === otherCode));
    const gmReadd = await call('/api/cloud/v1/parties/' + partyCode + '/members', {
      method: 'POST', token: user1Token, body: { cardCode: otherCode, roleNote: '突击手' + roleXss },
    });
    assert.equal(gmReadd.status, 200);
    assert.equal(gmReadd.data.party.members.length, 3);

    // 仅创建者可编辑 / 解散小队；普通成员 PUT 返回 403。
    const forbiddenEdit = await call('/api/cloud/v1/parties/' + partyCode, {
      method: 'PUT', token: user2Token, body: { name: '越权编辑' },
    });
    assert.equal(forbiddenEdit.status, 403);
    const editedParty = await call('/api/cloud/v1/parties/' + partyCode, {
      method: 'PUT', token: user1Token,
      body: {
        name: '星海小队·改' + partyXss,
        description: '更新后的时隙探索队' + partyXss,
        gmName: 'GM·改' + partyXss,
      },
    });
    assert.equal(editedParty.status, 200);
    assert.equal(editedParty.data.party.name, '星海小队·改' + partyXss);
    assert.equal(editedParty.data.party.gmName, 'GM·改' + partyXss);
    assert.equal(editedParty.data.party.description, '更新后的时隙探索队' + partyXss);
    assert.equal(editedParty.data.party.members.length, 3);

    const forbiddenDelete = await call('/api/cloud/v1/parties/' + partyCode, {
      method: 'DELETE', token: user2Token,
    });
    assert.equal(forbiddenDelete.status, 403);

    // GM 视角总览页：完整渲染、关键状态与严格 XSS 转义。
    const partyPage = await call('/p/' + partyCode, { client: false });
    assert.equal(partyPage.status, 200);
    assert.match(partyPage.headers.get('content-type'), /text\/html/);
    assert.ok(partyPage.text.includes('星海小队·改&lt;script&gt;alert(1)&lt;/script&gt;'));
    assert.ok(partyPage.text.includes('GM·改&lt;script&gt;alert(1)&lt;/script&gt;'));
    assert.ok(partyPage.text.includes('更新后的时隙探索队&lt;script&gt;alert(1)&lt;/script&gt;'));
    assert.ok(partyPage.text.includes('甲·星图&lt;script&gt;alert(&quot;card&quot;)&lt;/script&gt;'));
    assert.ok(partyPage.text.includes('突击手&lt;img src=x onerror=&quot;alert(1)&quot;&gt;'));
    assert.ok(!partyPage.text.includes(partyXss));
    assert.ok(!partyPage.text.includes(roleXss));
    assert.ok(!partyPage.text.includes(cardXss));
    assert.ok(partyPage.text.includes('超凡 · D100'));
    assert.ok(partyPage.text.includes('生命'));
    assert.ok(partyPage.text.includes('精神'));
    assert.ok(partyPage.text.includes('气'));
    assert.ok(partyPage.text.includes('护甲'));
    assert.ok(partyPage.text.includes('闪避'));
    assert.ok(partyPage.text.includes('技能8'));
    assert.ok(!partyPage.text.includes('技能9'));
    assert.ok(partyPage.text.includes('查看完整角色卡'));
    assert.ok(partyPage.text.includes('href="/s/' + ownerCode + '"'));
    assert.ok(partyPage.text.includes('data:image/png;base64,AAAA'));
    assert.ok(partyPage.text.includes('一键复制小队链接'));

    // 管理员小队列表包含成员数与创建者；管理员可强制解散并清理成员关系。
    const adminPartyList = await admin('GET', '/admin/parties');
    assert.equal(adminPartyList.status, 200);
    const adminListedParty = adminPartyList.data.items.find(item => item.code === partyCode);
    assert.ok(adminListedParty);
    assert.equal(adminListedParty.memberCount, 3);
    assert.equal(adminListedParty.creatorName, '风旅人');
    assert.ok(adminListedParty.gmName.startsWith('GM·改'));

    const ownerDissolve = await call('/api/cloud/v1/parties/' + partyCode, {
      method: 'DELETE', token: user1Token,
    });
    assert.equal(ownerDissolve.status, 200);
    assert.equal(ownerDissolve.data.code, partyCode);
    assert.equal((await call('/api/cloud/v1/parties/' + partyCode, { client: false })).status, 404);
    assert.equal((await call('/p/' + partyCode, { client: false })).status, 404);
    assert.equal((await call('/api/cloud/v1/shares/' + ownerCode, { client: false })).status, 200);

    const adminTargetParty = await call('/api/cloud/v1/parties', {
      method: 'POST', token: user2Token,
      body: { name: '管理员待清理小队', cardCodes: [otherCode] },
    });
    assert.equal(adminTargetParty.status, 201);
    const adminTargetCode = adminTargetParty.data.party.code;
    const adminPartyList2 = await admin('GET', '/admin/parties');
    assert.ok(adminPartyList2.data.items.some(item => item.code === adminTargetCode && item.memberCount === 1));
    const adminDeleteParty = await admin('DELETE', '/admin/parties/' + adminTargetCode);
    assert.equal(adminDeleteParty.status, 200);
    assert.equal(adminDeleteParty.data.code, adminTargetCode);
    assert.equal((await call('/api/cloud/v1/parties/' + adminTargetCode, { client: false })).status, 404);
    assert.equal((await call('/api/cloud/v1/shares/' + otherCode, { client: false })).status, 200);
  });

  await t.test('管理员用户管理：重置密码与禁用/启用校验', async () => {
    const users = await admin('GET', '/admin/users');
    assert.equal(users.status, 200);
    assert.ok(users.data.items.some(item => item.id === user1Id && item.email === user1.email));
    assert.ok(users.data.items.some(item => item.id === user2Id && item.email === user2.email));
    assert.ok(users.data.items.every(item => !('password_hash' in item)));

    const reset = await admin('PATCH', '/admin/users/' + encodeURIComponent(user2Id), { resetPassword: true });
    assert.equal(reset.status, 200);
    assert.ok(reset.data.temporaryPassword && reset.data.temporaryPassword.length >= 8);
    const tempPassword = reset.data.temporaryPassword;

    const oldLogin = await call('/api/cloud/v1/auth/login', {
      method: 'POST', body: { email: user2.email, password: user2.password },
    });
    assert.equal(oldLogin.status, 401);
    const tempLogin = await call('/api/cloud/v1/auth/login', {
      method: 'POST', body: { email: user2.email, password: tempPassword },
    });
    assert.equal(tempLogin.status, 200);
    const tempToken = tempLogin.data.token;

    const disabled = await admin('PATCH', '/admin/users/' + encodeURIComponent(user2Id), { disabled: true });
    assert.equal(disabled.status, 200);
    assert.equal(disabled.data.user.disabled, true);

    const disabledLogin = await call('/api/cloud/v1/auth/login', {
      method: 'POST', body: { email: user2.email, password: tempPassword },
    });
    assert.equal(disabledLogin.status, 403);
    const disabledMe = await call('/api/cloud/v1/auth/me', { token: tempToken });
    assert.equal(disabledMe.status, 403);
    const disabledRegister = await call('/api/cloud/v1/auth/register', {
      method: 'POST', body: { email: user2.email, nickname: '重复', password: 'whatever789' },
    });
    assert.equal(disabledRegister.status, 409);

    const enabled = await admin('PATCH', '/admin/users/' + encodeURIComponent(user2Id), { disabled: false });
    assert.equal(enabled.status, 200);
    assert.equal(enabled.data.user.disabled, false);
    const enabledLogin = await call('/api/cloud/v1/auth/login', {
      method: 'POST', body: { email: user2.email, password: tempPassword },
    });
    assert.equal(enabledLogin.status, 200);
    const enabledMe = await call('/api/cloud/v1/auth/me', { token: enabledLogin.data.token });
    assert.equal(enabledMe.status, 200);
  });

  await t.test('首页统计、管理员退出与缺失 APP_CLIENT_KEY 返回 503', async () => {
    const home = await call('/', { client: false });
    assert.equal(home.status, 200);
    assert.match(home.headers.get('content-type'), /text\/html/);
    assert.ok(home.text.includes('时隙卡册'));
    assert.ok(home.text.includes('官方技能'));
    assert.ok(home.text.includes('跑团小队'));
    assert.ok(home.text.includes('查小队'));
    assert.ok(home.text.includes('小队码'));
    assert.ok(home.text.includes('/admin'));

    const adminPage = await call('/admin', { client: false });
    assert.equal(adminPage.status, 200);
    assert.match(adminPage.headers.get('content-type'), /text\/html/);
    assert.ok(adminPage.text.includes('管理员登录'));
    assert.ok(adminPage.text.includes('官方技能库'));
    assert.ok(adminPage.text.includes('官方物品库'));
    assert.ok(adminPage.text.includes('创意工坊管理'));
    assert.ok(adminPage.text.includes('跑团小队'));
    assert.ok(adminPage.text.includes('data-tab="parties"'));
    assert.ok(adminPage.text.includes('粘贴技能原文自动解析'));
    assert.ok(adminPage.text.includes('粘贴物品原文自动解析'));
    assert.ok(adminPage.text.includes('解析并填入表单'));
    assert.ok(adminPage.text.includes('parseSkillTextClient'));
    assert.ok(adminPage.text.includes('parseItemTextClient'));
    assert.ok(!/cdn\.|unpkg|jsdelivr|cdnjs/i.test(adminPage.text));

    const logout = await admin('POST', '/admin/logout', {});
    assert.equal(logout.status, 200);
    assert.match(logout.headers.get('set-cookie') || '', /Max-Age=0/i);
    const meAfterLogout = await call('/api/cloud/v1/admin/me', { client: false, cookie: adminCookie });
    assert.equal(meAfterLogout.status, 200, 'stateless cookie value is still valid until expiry; logout clears the browser cookie');

    const missingEnv = { ...env, APP_CLIENT_KEY: '' };
    const denied = await call('/api/cloud/v1/auth/register', {
      method: 'POST', env: missingEnv, client: false,
      body: { email: 'new@example.com', nickname: '新旅人', password: 'secret123' },
    });
    assert.equal(denied.status, 503);
    assert.equal(denied.headers.get('access-control-allow-origin'), '*');
  });
});

test('热更静态资源：ASSETS 转发、CORS 与缓存头', async () => {
  const seen = [];
  const assetEnv = {
    ASSETS: {
      async fetch(request) {
        const pathname = new URL(request.url).pathname;
        seen.push(pathname);
        if (pathname === '/updates/manifest.json') {
          return new Response(JSON.stringify({ schemaVersion: 1, hotfix: { version: '0.4.1' } }), {
            status: 200,
            headers: { 'Content-Type': 'application/json; charset=utf-8' },
          });
        }
        if (pathname === '/updates/index.html') {
          return new Response('<!doctype html><title>时隙卡册</title>', {
            status: 200,
            headers: { 'Content-Type': 'text/html; charset=utf-8' },
          });
        }
        return new Response('not found', { status: 404 });
      },
    },
  };

  const manifest = await call('/updates/manifest.json', { env: assetEnv, client: false });
  assert.equal(manifest.status, 200);
  assert.equal(manifest.headers.get('access-control-allow-origin'), '*');
  assert.equal(manifest.headers.get('cache-control'), 'no-cache');
  assert.equal(manifest.data.schemaVersion, 1);
  assert.equal(manifest.data.hotfix.version, '0.4.1');

  const index = await call('/updates/index.html', { env: assetEnv, client: false });
  assert.equal(index.status, 200);
  assert.equal(index.headers.get('content-type'), 'application/octet-stream');
  assert.equal(index.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(index.headers.get('access-control-allow-origin'), '*');
  assert.equal(index.headers.get('cache-control'), 'no-cache');
  assert.match(index.text, /时隙卡册/);

  const preflight = await call('/updates/manifest.json', {
    env: assetEnv,
    method: 'OPTIONS',
    client: false,
    headers: {
      Origin: 'https://client.example',
      'Access-Control-Request-Method': 'GET',
      'Access-Control-Request-Headers': 'content-type',
    },
  });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('access-control-allow-origin'), '*');
  assert.match(preflight.headers.get('access-control-allow-methods'), /GET/);
  assert.match(preflight.headers.get('access-control-allow-headers'), /Content-Type/i);

  const missing = await call('/updates/not-found.json', { env: assetEnv, client: false });
  assert.equal(missing.status, 404);
  assert.equal(missing.headers.get('access-control-allow-origin'), '*');
  assert.deepEqual(seen, ['/updates/manifest.json', '/updates/index.html']);
});
