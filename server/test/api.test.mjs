import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openStore } from '../src/store.mjs';
import { createApp } from '../src/app.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const snapshotPath = path.resolve(here, '..', 'data', 'official-skills.snapshot.json');
const indexPath = path.resolve(here, '..', '..', 'index.html');

async function startTestServer({
  adminToken = '',
  seed = true,
  hotfixIndexPath = '',
  hotfixStatePath = '',
  coreVersion = '',
} = {}) {
  const store = openStore({ dbPath: ':memory:', snapshotPath });
  if (seed) store.seedOfficialFromFile(snapshotPath);
  const server = createApp({ store, indexPath, adminToken, hotfixIndexPath, hotfixStatePath, coreVersion });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const base = `http://127.0.0.1:${server.address().port}`;
  return {
    store, server, base,
    async close() { await new Promise(resolve => server.close(resolve)); },
  };
}

async function call(base, method, route, { body, headers = {} } = {}) {
  const options = { method, headers: { ...headers } };
  if (body !== undefined) {
    options.headers['content-type'] = 'application/json';
    options.body = JSON.stringify(body);
  }
  const response = await fetch(base + route, options);
  const text = await response.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch (error) { /* non-JSON response */ }
  return { status: response.status, headers: response.headers, text, json };
}

test('health、官方技能种子与检索', async t => {
  const app = await startTestServer();
  t.after(() => app.close());
  const health = await call(app.base, 'GET', '/api/v1/health');
  assert.equal(health.status, 200);
  assert.equal(health.json.status, 'ok');
  assert.equal(health.json.officialSkills, 91);
  assert.equal(health.json.characters, 0);

  const meta = await call(app.base, 'GET', '/api/v1/official-skills/meta');
  assert.equal(meta.status, 200);
  assert.equal(meta.json.meta.skillCount, 91);
  assert.equal(meta.json.meta.source.fileId, 'XlHDSkwFZeOc');
  assert.deepEqual(meta.json.meta.professions.map(p => [p.name, p.count]), [['武者', 10], ['科技战士', 8], ['契约人', 6], ['魔法师', 35], ['异能者', 19], ['秘器师', 13], ['白板列表', 0]]);
  assert.ok(meta.json.meta.tags.some(t => t.name === '诅咒' && t.count >= 2));

  const all = await call(app.base, 'GET', '/api/v1/official-skills');
  assert.equal(all.status, 200);
  assert.equal(all.json.total, 91);
  assert.equal(all.json.items.length, 91);
  assert.equal(all.json.items[0].name, '练气法');
  assert.equal(all.json.items.find(s => s.name === '火球术').profession, '魔法师');

  const q = await call(app.base, 'GET', '/api/v1/official-skills?q=' + encodeURIComponent('护盾'));
  assert.equal(q.status, 200);
  assert.equal(q.json.total, 4);
  assert.ok(q.json.items.some(s => s.name === '魔法护盾'));
  const multi = await call(app.base, 'GET', '/api/v1/official-skills?q=' + encodeURIComponent('火焰 伤害'));
  assert.ok(multi.json.items.some(s => s.name === '火球术'));
  const mage = await call(app.base, 'GET', '/api/v1/official-skills?profession=' + encodeURIComponent('魔法师'));
  assert.equal(mage.json.total, 35);
  const tag = await call(app.base, 'GET', '/api/v1/official-skills?tag=' + encodeURIComponent('诅咒'));
  assert.ok(tag.json.total >= 2);
  const page = await call(app.base, 'GET', '/api/v1/official-skills?limit=3&offset=2');
  assert.equal(page.json.items.length, 3);
  assert.equal(page.json.total, 91);
  assert.equal(page.json.items[0].name, all.json.items[2].name);

  const fireball = all.json.items.find(s => s.name === '火球术');
  const one = await call(app.base, 'GET', '/api/v1/official-skills/' + encodeURIComponent(fireball.id));
  assert.equal(one.json.skill.name, '火球术');
  assert.equal(one.json.skill.rawText.includes('8d6'), true);
  assert.equal((await call(app.base, 'GET', '/api/v1/official-skills/not-found')).status, 404);
});

test('角色 CRUD、修订冲突、复制与派生数值', async t => {
  const app = await startTestServer();
  t.after(() => app.close());
  const created = await call(app.base, 'POST', '/api/v1/characters', { body: { profile: { name: '星澜', cls: '魔法师', level: 4, subclass: '信仰学派' }, skills: [{ name: '手写技能', effect: '测试效果', tags: '手写、测试' }] } });
  assert.equal(created.status, 201);
  assert.ok(created.headers.get('location').startsWith('/api/v1/characters/char_'));
  const id = created.json.character.id;
  assert.equal(created.json.revision, 1);
  assert.equal(created.json.character.profile.name, '星澜');
  assert.equal(created.json.character.attributes.strength.talentItems.length, 1);
  assert.equal(created.json.character.special.armor.length, 0);
  assert.equal(created.json.character.resources.length, 10);

  const list = await call(app.base, 'GET', '/api/v1/characters');
  assert.equal(list.json.characters.length, 1);
  assert.equal(list.json.characters[0].skillCount, 1);
  assert.equal(list.json.characters[0].revision, 1);
  const full = await call(app.base, 'GET', '/api/v1/characters?full=1');
  assert.equal(full.json.characters[0].character.profile.name, '星澜');

  const character = structuredClone(created.json.character);
  character.profile.name = '星澜·修订';
  character.attributes.strength.talentItems[0].value = 2;
  character.attributes.strength.extraItems = [{ name: '力量腰带', value: 1 }];
  character.attributes.constitution.talentItems[0].value = 4;
  character.attributes.constitution.extraItems = [{ name: '护符', value: 1 }];
  character.attributes.intelligence.talentItems[0].value = 3;
  character.extraHp = [{ name: '龙心护符', value: 3 }];
  character.special.armor = [{ name: '秘银软甲', value: 6 }, { name: '星辉护盾', value: 2 }];
  character.customAttrs[0].name = '法则抗性';
  character.customAttrs[0].items = [{ name: '基础', value: 4 }];

  const stale = await call(app.base, 'PUT', '/api/v1/characters/' + id, { body: { character, baseRevision: 99 } });
  assert.equal(stale.status, 409);
  assert.equal(stale.json.error.code, 'revision_conflict');
  assert.equal(stale.json.error.currentRevision, 1);
  assert.equal(app.store.getCharacter(id).character.profile.name, '星澜');

  const updated = await call(app.base, 'PUT', '/api/v1/characters/' + id, { body: { character, baseRevision: 1 } });
  assert.equal(updated.status, 200);
  assert.equal(updated.json.revision, 2);
  assert.equal(updated.json.character.profile.name, '星澜·修订');
  assert.equal(updated.json.character.attributes.strength.extraItems[0].name, '力量腰带');

  // If-Match is also accepted.
  const next = structuredClone(updated.json.character);
  next.profile.appearance = '银灰色短发';
  const byHeader = await call(app.base, 'PUT', '/api/v1/characters/' + id, { body: { character: next }, headers: { 'if-match': '"2"' } });
  assert.equal(byHeader.status, 200);
  assert.equal(byHeader.json.revision, 3);

  const derived = await call(app.base, 'GET', '/api/v1/characters/' + id + '/derived');
  assert.equal(derived.status, 200);
  const d = derived.json.derived;
  assert.deepEqual(d.attributes.strength, { label: '力量', talent: 2, extra: 1, total: 3 });
  assert.deepEqual(d.attributes.constitution, { label: '体质', talent: 4, extra: 1, total: 5 });
  assert.equal(d.hp.base, 25);
  assert.equal(d.hp.talentPer, 4);
  assert.equal(d.hp.talentContribution, 16);
  assert.equal(d.hp.extra, 3);
  assert.equal(d.hp.total, 44);
  assert.equal(d.sp.talentPer, 3);
  assert.equal(d.sp.talentContribution, 12);
  assert.equal(d.sp.attrBonus, 3);
  assert.equal(d.sp.total, 15);
  assert.deepEqual(d.specials.armor, { label: '护甲', total: 8 });
  assert.equal(d.customAttrs[0].name, '法则抗性');
  assert.equal(d.customAttrs[0].total, 4);

  const cloned = await call(app.base, 'POST', '/api/v1/characters/' + id + '/clone', { body: { name: '星澜的副本' } });
  assert.equal(cloned.status, 201);
  assert.notEqual(cloned.json.character.id, id);
  assert.equal(cloned.json.character.profile.name, '星澜的副本');
  assert.equal(cloned.json.revision, 1);
  assert.equal(cloned.json.character.profile.appearance, '银灰色短发');
  assert.equal((await call(app.base, 'GET', '/api/v1/characters')).json.characters.length, 2);

  const conflict = await call(app.base, 'POST', '/api/v1/characters', { body: { id, profile: { name: '重复编号' } } });
  assert.equal(conflict.status, 409);

  const deleted = await call(app.base, 'DELETE', '/api/v1/characters/' + cloned.json.character.id);
  assert.equal(deleted.status, 200);
  assert.equal(deleted.json.deleted, true);
  assert.equal((await call(app.base, 'GET', '/api/v1/characters/' + cloned.json.character.id)).status, 404);
  assert.equal((await call(app.base, 'DELETE', '/api/v1/characters/not-there')).status, 404);
});

test('通过 API 向角色原子地加入官方技能与移除技能', async t => {
  const app = await startTestServer();
  t.after(() => app.close());
  const created = await call(app.base, 'POST', '/api/v1/characters', { body: { character: { profile: { name: '技能测试员', cls: '魔法师', level: 4 } } } });
  const id = created.json.character.id;
  const catalog = (await call(app.base, 'GET', '/api/v1/official-skills?limit=200')).json.items;
  const fireball = catalog.find(s => s.name === '火球术');
  assert.ok(fireball);

  const added = await call(app.base, 'POST', `/api/v1/characters/${id}/skills/official`, { body: { officialSkillId: fireball.id, favorite: true, notes: '插件添加' } });
  assert.equal(added.status, 201);
  assert.equal(added.json.alreadyPresent, false);
  assert.equal(added.json.revision, 2);
  assert.equal(added.json.skill.name, '火球术');
  assert.equal(added.json.skill.officialSkillId, fireball.id);
  assert.equal(added.json.skill.favorite, true);
  assert.equal(added.json.skill.professionCode, 'mofa');
  assert.equal(added.json.skill.fields['特征'], '传承、元素、信仰');
  assert.ok(added.json.skill.fields['效果'].includes('8d6'));
  assert.equal(added.json.skill.fields['释放难度'], '22');
  assert.equal(added.json.skill.notes, '插件添加');
  assert.equal(added.json.skill.effect, undefined);
  assert.equal(added.json.character.skills.length, 1);

  // Idempotent: the same QQ bot retry will not duplicate the skill or bump revision.
  const again = await call(app.base, 'POST', `/api/v1/characters/${id}/skills/official`, { body: { officialSkillId: fireball.id, favorite: false } });
  assert.equal(again.status, 200);
  assert.equal(again.json.alreadyPresent, true);
  assert.equal(again.json.revision, 2);
  assert.equal(again.json.skill.favorite, true);
  assert.equal((await call(app.base, 'GET', `/api/v1/characters/${id}`)).json.character.skills.length, 1);

  const manual = await call(app.base, 'POST', `/api/v1/characters/${id}/skills`, { body: { skill: { name: '手写绝技', effect: '自定义效果', tags: '自定、测试' } } });
  assert.equal(manual.status, 201);
  assert.equal(manual.json.revision, 3);
  const manualId = manual.json.skill.id;
  assert.equal(manual.json.character.skills.length, 2);

  const removed = await call(app.base, 'DELETE', `/api/v1/characters/${id}/skills/${manualId}`);
  assert.equal(removed.status, 200);
  assert.equal(removed.json.revision, 4);
  assert.equal(removed.json.character.skills.length, 1);
  assert.equal(removed.json.removed.name, '手写绝技');

  const missingOfficial = await call(app.base, 'POST', `/api/v1/characters/${id}/skills/official`, { body: { officialSkillId: 'no-such-skill' } });
  assert.equal(missingOfficial.status, 404);
  const missingChar = await call(app.base, 'POST', '/api/v1/characters/char_missing/skills/official', { body: { officialSkillId: fireball.id } });
  assert.equal(missingChar.status, 404);
  const badManual = await call(app.base, 'POST', `/api/v1/characters/${id}/skills`, { body: { skill: {} } });
  assert.equal(badManual.status, 400);
});

test('管理同步：版本哈希变更才替换；令牌保护；无效快照不破坏原目录', async t => {
  const app = await startTestServer({ adminToken: 'secret-admin-token' });
  t.after(() => app.close());
  const body = { snapshot: { kind: 'shixi-official-skills', schemaVersion: 1, source: { provider: 'test', fileId: 'test' }, skills: [
    { id: 'test-one', name: '测试技能一', profession: '测试职业', professionCode: 'test', tags: ['甲'], effect: '效果一', rawText: '测试原始文本一', fields: { 名称: '测试技能一' } },
    { id: 'test-two', name: '测试技能二', profession: '测试职业', professionCode: 'test', tags: ['乙'], effect: '效果二', rawText: '测试原始文本二', fields: { 名称: '测试技能二' } },
  ] } };
  assert.equal((await call(app.base, 'POST', '/api/v1/admin/official-skills/sync', { body })).status, 403);
  assert.equal((await call(app.base, 'POST', '/api/v1/admin/official-skills/sync', { body, headers: { 'x-shixi-admin-token': 'wrong' } })).status, 403);
  const unauthorizedState = await call(app.base, 'GET', '/api/v1/official-skills/meta');
  assert.equal(unauthorizedState.json.meta.skillCount, 91);

  const invalid = await call(app.base, 'POST', '/api/v1/admin/official-skills/sync', { body: { snapshot: { kind: 'shixi-official-skills', schemaVersion: 1, skills: [{ id: 'x' }] } }, headers: { 'x-shixi-admin-token': 'secret-admin-token' } });
  assert.equal(invalid.status, 400);
  assert.equal((await call(app.base, 'GET', '/api/v1/health')).json.officialSkills, 91);

  const synced = await call(app.base, 'POST', '/api/v1/admin/official-skills/sync', { body, headers: { 'x-shixi-admin-token': 'secret-admin-token' } });
  assert.equal(synced.status, 200);
  assert.equal(synced.json.ok, true);
  assert.equal(synced.json.changed, true);
  assert.equal(synced.json.skillCount, 2);
  const after = await call(app.base, 'GET', '/api/v1/official-skills?q=' + encodeURIComponent('测试'));
  assert.equal(after.json.total, 2);
  assert.equal(after.json.items[0].id, 'test-one');
  assert.equal((await call(app.base, 'GET', '/api/v1/health')).json.officialSkills, 2);

  const unchanged = await call(app.base, 'POST', '/api/v1/admin/official-skills/sync', { body, headers: { authorization: 'Bearer secret-admin-token' } });
  assert.equal(unchanged.status, 200);
  assert.equal(unchanged.json.changed, false);
  assert.equal((await call(app.base, 'GET', '/api/v1/official-skills/meta')).json.meta.skillCount, 2);
});

test('静态托管、API 错误格式与内容类型', async t => {
  const app = await startTestServer();
  t.after(() => app.close());
  const page = await call(app.base, 'GET', '/');
  assert.equal(page.status, 200);
  assert.ok(page.headers.get('content-type').includes('text/html'));
  assert.ok(page.text.includes('时隙卡册'));
  assert.ok(page.headers.get('content-security-policy').includes("default-src 'self'"));
  const head = await call(app.base, 'HEAD', '/index.html');
  assert.equal(head.status, 200);
  assert.equal(head.text, '');

  const missingApi = await call(app.base, 'GET', '/api/v1/nope');
  assert.equal(missingApi.status, 404);
  assert.equal(missingApi.json.error.code, 'not_found');
  const badVersion = await call(app.base, 'GET', '/api/v2/health');
  assert.equal(badVersion.status, 404);
  const noJson = await fetch(app.base + '/api/v1/characters', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: '{}' });
  assert.equal(noJson.status, 415);
  const badJson = await fetch(app.base + '/api/v1/characters', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{bad' });
  assert.equal(badJson.status, 400);
  assert.equal((await badJson.json()).error.code, 'bad_request');
  const wrongMethod = await call(app.base, 'PATCH', '/api/v1/characters/xxx');
  assert.equal(wrongMethod.status, 405);
  const traversal = await call(app.base, 'GET', '/../server/src/server.mjs');
  assert.equal(traversal.status, 404);
});

test('行囊扩展字段：itemFormats、starterGear、classGear 通过 POST/PUT/GET 往返并剥离非法字段', async t => {
  const app = await startTestServer();
  t.after(() => app.close());

  const initialGear = {
    terminal: {
      name: '绿色个人终端',
      quality: '绿色',
      summary: '终端摘要',
      features: '扫描、通讯',
      notes: '终端备注',
      accessories: [
        { id: 'acc_scan', name: '外接扫描仪', quality: '蓝色', type: '扫描配件', effect: '辅助扫描', equipped: true, notes: '配件备注' },
      ],
    },
    soulVessel: {
      name: '本命秘器',
      quality: '紫色',
      prototype: '原型一',
      form: '长剑',
      durability: '坚固',
      effect: '器灵效果',
      ruleAbility: '规则能力',
      notes: '秘器备注',
      fields: [
        { key: '器灵', value: '沉睡' },
        { key: '成长', value: '可进阶' },
      ],
    },
    spiritCylinder: { name: '铸灵筒', quality: '蓝色', currentFragments: 5, notes: '铸灵备注' },
    powerArmor: {
      name: '专属作战装甲',
      quality: '金色',
      prototype: '原型甲',
      armorBonus: '护甲+10',
      boostedSkills: '力量、体质',
      appearance: '银白色外观',
      notes: '装甲备注',
      fields: [
        { key: '能量', value: '20' },
        { key: '重量', value: '重' },
      ],
    },
  };
  const initialFormats = [
    { id: 'fmt_pill', name: '丹瓶', fields: ['配方', '剂量', '禁忌'] },
    { id: 'fmt_other', name: '记录', fields: ['备注'] },
  ];
  const initialStarterGear = { claimedIds: ['wuzhe-1', 'keji-5'], dismissed: true };

  const created = await call(app.base, 'POST', '/api/v1/characters', {
    body: {
      character: {
        profile: { name: '行囊扩展测试员', cls: '科技战士', level: 3, origin: '星海' },
        itemFormats: [
          { id: 'fmt_pill', name: '  丹瓶  ', fields: [' 配方 ', '', '配方', { key: '剂量' }, { name: '禁忌' }], builtin: false, evil: 'drop' },
          { id: 'fmt_pill', name: '重复编号应丢弃', fields: ['重复'] },
          { id: 'fmt_other', name: '记录', fields: ['备注'] },
          { id: 'fmt_blank', name: '   ', fields: ['空名称应丢弃'] },
        ],
        starterGear: { claimedIds: [' wuzhe-1 ', 'wuzhe-1', '', 'keji-5'], dismissed: 1, evil: 'drop' },
        classGear: {
          terminal: {
            name: ' 绿色个人终端 ',
            quality: '绿色',
            summary: '终端摘要',
            features: ['扫描', ' 通讯 '],
            notes: '终端备注',
            accessories: [
              null,
              { id: 'acc_scan', name: ' 外接扫描仪 ', quality: '蓝色', type: '扫描配件', effect: '辅助扫描', equipped: true, notes: '配件备注', evil: 'drop' },
            ],
            evil: 'drop',
          },
          soulVessel: {
            name: ' 本命秘器 ',
            quality: '紫色',
            prototype: '原型一',
            form: '长剑',
            durability: '坚固',
            effect: '器灵效果',
            ruleAbility: '规则能力',
            notes: '秘器备注',
            fields: [{ key: ' 器灵 ', value: ' 沉睡 ', evil: 'drop' }, { key: '成长', value: '可进阶' }],
            evil: 'drop',
          },
          spiritCylinder: { name: ' 铸灵筒 ', quality: '蓝色', currentFragments: '5', notes: '铸灵备注', evil: 'drop' },
          powerArmor: {
            name: ' 专属作战装甲 ',
            quality: '金色',
            prototype: '原型甲',
            armorBonus: '护甲+10',
            boostedSkills: ['力量', ' 体质 '],
            appearance: '银白色外观',
            notes: '装甲备注',
            fields: { 能量: '20', 重量: ' 重 ' },
            evil: 'drop',
          },
          evil: 'drop',
        },
        evilTop: 'drop',
      },
    },
  });
  assert.equal(created.status, 201);
  assert.equal(created.json.revision, 1);
  const id = created.json.character.id;
  const createdCharacter = created.json.character;
  assert.equal(createdCharacter.profile.cls, '科技战士');
  assert.equal('evilTop' in createdCharacter, false);
  assert.deepEqual(createdCharacter.itemFormats, initialFormats);
  assert.deepEqual(createdCharacter.starterGear, initialStarterGear);
  assert.deepEqual(createdCharacter.classGear, initialGear);
  for (const format of createdCharacter.itemFormats) assert.deepEqual(Object.keys(format).sort(), ['fields', 'id', 'name']);
  assert.deepEqual(Object.keys(createdCharacter.starterGear).sort(), ['claimedIds', 'dismissed']);
  assert.equal('evil' in createdCharacter.starterGear, false);
  assert.deepEqual(Object.keys(createdCharacter.classGear).sort(), ['powerArmor', 'soulVessel', 'spiritCylinder', 'terminal']);
  for (const key of ['terminal', 'soulVessel', 'spiritCylinder', 'powerArmor']) {
    assert.equal('evil' in createdCharacter.classGear[key], false, 'classGear.' + key + ' 不应保留非法字段');
  }
  assert.deepEqual(Object.keys(createdCharacter.classGear.terminal.accessories[0]).sort(), ['effect', 'equipped', 'id', 'name', 'notes', 'quality', 'type']);
  assert.equal('evil' in createdCharacter.classGear.terminal.accessories[0], false);

  const loaded = await call(app.base, 'GET', '/api/v1/characters/' + id);
  assert.equal(loaded.status, 200);
  assert.equal(loaded.json.revision, 1);
  assert.deepEqual(loaded.json.character.itemFormats, initialFormats);
  assert.deepEqual(loaded.json.character.starterGear, initialStarterGear);
  assert.deepEqual(loaded.json.character.classGear, initialGear);

  const updatedFormats = [
    { id: 'fmt_pill', name: '丹瓶·改', fields: ['配方', '火候', '剂量'] },
    { id: 'fmt_new', name: '新格式', fields: ['新栏目'] },
  ];
  const updatedStarterGear = { claimedIds: ['keji-5', 'new-claim'], dismissed: false };
  const updatedGear = {
    terminal: {
      name: '个人终端·升级',
      quality: '蓝色',
      summary: '更新摘要',
      features: '扫描、通讯、防护',
      notes: '更新备注',
      accessories: [
        { id: 'acc_scan', name: '外接扫描仪', quality: '紫色', type: '扫描配件', effect: '辅助扫描并分析', equipped: false, notes: '更新配件备注' },
        { id: 'acc_shield', name: '外接护盾', quality: '蓝色', type: '防护配件', effect: '提供护盾', equipped: true, notes: '新增配件' },
      ],
    },
    soulVessel: {
      name: '本命秘器·改',
      quality: '金色',
      prototype: '原型二',
      form: '长枪',
      durability: '不朽',
      effect: '新器灵效果',
      ruleAbility: '新规则能力',
      notes: '更新秘器备注',
      fields: [
        { key: '器灵', value: '苏醒' },
        { key: '新栏目', value: '已追加' },
      ],
    },
    spiritCylinder: { name: '铸灵筒·改', quality: '紫色', currentFragments: 8.5, notes: '更新铸灵备注' },
    powerArmor: {
      name: '专属作战装甲·改',
      quality: '红色',
      prototype: '原型甲二',
      armorBonus: '护甲+20',
      boostedSkills: '敏捷、体质',
      appearance: '黑金外观',
      notes: '更新装甲备注',
      fields: [
        { key: '能量', value: '30' },
        { key: '附加', value: '飞行' },
      ],
    },
  };

  const payload = structuredClone(loaded.json.character);
  payload.itemFormats = [
    { id: 'fmt_pill', name: ' 丹瓶·改 ', fields: ['配方', '火候', '火候', '', ' 剂量 '], evil: 'drop' },
    { id: 'fmt_new', name: ' 新格式 ', fields: [' 新栏目 ', '新栏目', null], code: 'should_not_survive', evil: 'drop' },
  ];
  payload.starterGear = { claimedIds: ['keji-5', 'keji-5', ' new-claim ', ''], dismissed: false, evil: 'drop' };
  payload.classGear = {
    terminal: {
      name: ' 个人终端·升级 ',
      quality: '蓝色',
      summary: '更新摘要',
      features: ['扫描', '通讯', ' 防护 '],
      notes: '更新备注',
      accessories: [
        { id: 'acc_scan', name: '外接扫描仪', quality: '紫色', type: '扫描配件', effect: '辅助扫描并分析', equipped: false, notes: '更新配件备注', evil: 'drop' },
        { id: 'acc_shield', name: ' 外接护盾 ', quality: '蓝色', type: '防护配件', effect: '提供护盾', equipped: true, notes: '新增配件', evil: 'drop' },
      ],
      evil: 'drop',
    },
    soulVessel: {
      name: ' 本命秘器·改 ',
      quality: '金色',
      prototype: '原型二',
      form: '长枪',
      durability: '不朽',
      effect: '新器灵效果',
      ruleAbility: '新规则能力',
      notes: '更新秘器备注',
      fields: [{ key: ' 器灵 ', value: ' 苏醒 ' }, { key: '新栏目', value: '已追加', evil: 'drop' }],
      evil: 'drop',
    },
    spiritCylinder: { name: ' 铸灵筒·改 ', quality: '紫色', currentFragments: '8.5', notes: '更新铸灵备注', evil: 'drop' },
    powerArmor: {
      name: ' 专属作战装甲·改 ',
      quality: '红色',
      prototype: '原型甲二',
      armorBonus: '护甲+20',
      boostedSkills: ['敏捷', ' 体质 '],
      appearance: '黑金外观',
      notes: '更新装甲备注',
      fields: [{ key: '能量', value: '30' }, { key: '附加', value: '飞行', evil: 'drop' }],
      evil: 'drop',
    },
    evil: 'drop',
  };
  payload.evilTop = 'drop';

  const updated = await call(app.base, 'PUT', '/api/v1/characters/' + id, {
    body: { character: payload, baseRevision: loaded.json.revision },
  });
  assert.equal(updated.status, 200);
  assert.equal(updated.json.revision, 2);
  assert.equal(updated.json.character.profile.name, '行囊扩展测试员');
  assert.deepEqual(updated.json.character.itemFormats, updatedFormats);
  assert.deepEqual(updated.json.character.starterGear, updatedStarterGear);
  assert.deepEqual(updated.json.character.classGear, updatedGear);
  assert.equal('evilTop' in updated.json.character, false);
  assert.equal('evil' in updated.json.character.starterGear, false);
  assert.equal('code' in updated.json.character.itemFormats[1], false);
  assert.equal('evil' in updated.json.character.itemFormats[1], false);
  for (const format of updated.json.character.itemFormats) assert.deepEqual(Object.keys(format).sort(), ['fields', 'id', 'name']);
  assert.deepEqual(Object.keys(updated.json.character.starterGear).sort(), ['claimedIds', 'dismissed']);
  assert.deepEqual(Object.keys(updated.json.character.classGear).sort(), ['powerArmor', 'soulVessel', 'spiritCylinder', 'terminal']);
  for (const key of ['terminal', 'soulVessel', 'spiritCylinder', 'powerArmor']) {
    assert.equal('evil' in updated.json.character.classGear[key], false, 'PUT 后 classGear.' + key + ' 不应保留非法字段');
  }
  for (const accessory of updated.json.character.classGear.terminal.accessories) {
    assert.equal('evil' in accessory, false);
    assert.deepEqual(Object.keys(accessory).sort(), ['effect', 'equipped', 'id', 'name', 'notes', 'quality', 'type']);
  }

  const reread = await call(app.base, 'GET', '/api/v1/characters/' + id);
  assert.equal(reread.status, 200);
  assert.equal(reread.json.revision, 2);
  assert.deepEqual(reread.json.character.itemFormats, updatedFormats);
  assert.deepEqual(reread.json.character.starterGear, updatedStarterGear);
  assert.deepEqual(reread.json.character.classGear, updatedGear);
  assert.deepEqual(reread.json.character.itemFormats, updated.json.character.itemFormats);
  assert.deepEqual(reread.json.character.starterGear, updated.json.character.starterGear);
  assert.deepEqual(reread.json.character.classGear, updated.json.character.classGear);
  assert.equal('evilTop' in reread.json.character, false);
});

test('官方目录云端同步应用接口：非 admin 路径可替换官方技能与物品目录并拒绝非法输入', async t => {
  const app = await startTestServer();
  t.after(() => app.close());
  const skillSnapshot = {
    kind: 'shixi-official-skills',
    schemaVersion: 1,
    source: { fileId: 'cloud-test' },
    generatedAt: '2026-01-01T00:00:00.000Z',
    contentSha256: 'a'.repeat(64),
    skillCount: 1,
    professions: [{ order: 1, name: '测试职业', code: 'testprof', count: 1, skillType: '测试', fields: [] }],
    skills: [{
      id: 'cloud-skill-1',
      name: '云端测试技能',
      nameRaw: '云端测试技能',
      profession: '测试职业',
      professionCode: 'testprof',
      tags: ['云端'],
      effect: '云端效果',
      notes: '',
      rawText: '',
      fields: { 技能效果: '云端效果' },
      source: {},
    }],
  };
  const itemSnapshot = {
    kind: 'shixi-official-items',
    schemaVersion: 1,
    source: { fileId: 'cloud-test' },
    generatedAt: '2026-01-01T00:00:00.000Z',
    contentSha256: 'b'.repeat(64),
    itemCount: 1,
    sheets: [{ order: 1, name: '云端物品', code: 'cloud-items', count: 1 }],
    pricePolicy: {},
    items: [{
      id: 'cloud-item-1',
      name: '云端测试物品',
      nameRaw: '云端测试物品',
      sheetName: '云端物品',
      sheetCode: 'cloud-items',
      kind: 'gear',
      kindLabel: '装备',
      quality: '普通',
      type: '测试',
      summary: '摘要',
      effect: '效果',
      notes: '',
      rawText: '',
      price: { raw: '10 时空币', kind: 'currency', status: 'current', amount: '10', currency: '时空币', per: null },
      fields: {},
      source: {},
    }],
  };

  const applied = await call(app.base, 'POST', '/api/v1/official-catalog/apply', {
    body: { skillsSnapshot: skillSnapshot, itemsSnapshot: itemSnapshot },
  });
  assert.equal(applied.status, 200);
  assert.equal(applied.json.ok, true);
  assert.equal(applied.json.skills.changed, true);
  assert.equal(applied.json.skills.skillCount, 1);
  assert.equal(applied.json.items.changed, true);
  assert.equal(applied.json.items.itemCount, 1);
  assert.equal(applied.json.skillsMeta.skillCount, 1);
  assert.equal(applied.json.itemsMeta.itemCount, 1);

  const skills = await call(app.base, 'GET', '/api/v1/official-skills');
  assert.equal(skills.status, 200);
  assert.equal(skills.json.total, 1);
  assert.equal(skills.json.items[0].id, 'cloud-skill-1');
  const items = await call(app.base, 'GET', '/api/v1/official-items');
  assert.equal(items.status, 200);
  assert.equal(items.json.total, 1);
  assert.equal(items.json.items[0].id, 'cloud-item-1');

  const again = await call(app.base, 'POST', '/api/v1/official-catalog/apply', {
    body: { skillsSnapshot: skillSnapshot, itemsSnapshot: itemSnapshot },
  });
  assert.equal(again.status, 200);
  assert.equal(again.json.skills.changed, false);
  assert.equal(again.json.items.changed, false);

  const forced = await call(app.base, 'POST', '/api/v1/official-catalog/apply', {
    body: { skillsSnapshot: skillSnapshot, itemsSnapshot: itemSnapshot, force: true },
  });
  assert.equal(forced.status, 200);
  assert.equal(forced.json.skills.changed, true);
  assert.equal(forced.json.items.changed, true);

  const empty = await call(app.base, 'POST', '/api/v1/official-catalog/apply', { body: {} });
  assert.equal(empty.status, 400);
  const badSkills = await call(app.base, 'POST', '/api/v1/official-catalog/apply', {
    body: { skillsSnapshot: { kind: 'wrong', schemaVersion: 1, skills: [] } },
  });
  assert.equal(badSkills.status, 400);
  const badItems = await call(app.base, 'POST', '/api/v1/official-catalog/apply', {
    body: { itemsSnapshot: { kind: 'shixi-official-items', schemaVersion: 1, items: [{ id: 'bad', name: '坏物品', price: { raw: '1', kind: 'currency', status: 'invented', amount: '1' } }] } },
  });
  assert.equal(badItems.status, 400);
  const wrongMethod = await call(app.base, 'GET', '/api/v1/official-catalog/apply');
  assert.equal(wrongMethod.status, 405);

  assert.equal(app.store.officialMeta().skillCount, 1);
  assert.equal(app.store.officialItemsMeta().itemCount, 1);
});

test('本地热更托管：verified 生效、pending 两次未确认自动回滚、核心版本不匹配忽略旧热更', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shixi-hotfix-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const hotfixIndexPath = path.join(dir, 'index.html');
  const hotfixStatePath = path.join(dir, 'state.json');
  const hotfixHtml = '<!doctype html><title>hotfix</title><div id="hotfix-marker">HOTFIX</div>';
  const originalHtml = fs.readFileSync(indexPath, 'utf8');
  fs.writeFileSync(hotfixIndexPath, hotfixHtml, 'utf8');

  async function withHotfixServer(state, coreVersion, check) {
    fs.writeFileSync(hotfixStatePath, JSON.stringify(state), 'utf8');
    const app = await startTestServer({ hotfixIndexPath, hotfixStatePath, coreVersion });
    try {
      await check(app);
    } finally {
      await app.close();
    }
    return JSON.parse(fs.readFileSync(hotfixStatePath, 'utf8'));
  }

  await withHotfixServer({
    active: true,
    status: 'verified',
    attempts: 0,
    coreVersion: '0.4.1',
    version: '0.4.2-hotfix',
  }, '0.4.1', async app => {
    const result = await call(app.base, 'GET', '/');
    assert.equal(result.status, 200);
    assert.equal(result.text, hotfixHtml);
    assert.equal(result.headers.get('x-shixi-hotfix'), '0.4.2-hotfix');
  });

  await withHotfixServer({
    active: true,
    status: 'pending',
    attempts: 0,
    coreVersion: '0.4.1',
    version: '0.4.2-hotfix',
  }, '0.4.1', async app => {
    const first = await call(app.base, 'GET', '/');
    assert.equal(first.status, 200);
    assert.equal(first.text, hotfixHtml);
    assert.equal(first.headers.get('x-shixi-hotfix'), '0.4.2-hotfix');
    assert.equal(JSON.parse(fs.readFileSync(hotfixStatePath, 'utf8')).attempts, 1);

    const second = await call(app.base, 'GET', '/');
    assert.equal(second.status, 200);
    assert.equal(second.text, hotfixHtml);
    assert.equal(second.headers.get('x-shixi-hotfix'), '0.4.2-hotfix');
    assert.equal(JSON.parse(fs.readFileSync(hotfixStatePath, 'utf8')).attempts, 2);

    const third = await call(app.base, 'GET', '/');
    assert.equal(third.status, 200);
    assert.equal(third.text, originalHtml);
    assert.equal(third.headers.get('x-shixi-hotfix'), null);
  }).then(state => {
    assert.equal(state.active, false);
    assert.equal(state.status, 'rolled_back');
  });

  const ignoredState = await withHotfixServer({
    active: true,
    status: 'verified',
    attempts: 0,
    coreVersion: '0.4.0',
    version: '0.4.2-hotfix',
  }, '0.4.1', async app => {
    const result = await call(app.base, 'GET', '/');
    assert.equal(result.status, 200);
    assert.equal(result.text, originalHtml);
    assert.equal(result.headers.get('x-shixi-hotfix'), null);
  });
  assert.equal(ignoredState.active, true);
  assert.equal(ignoredState.status, 'verified');
  assert.equal(ignoredState.coreVersion, '0.4.0');
});
