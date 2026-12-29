import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openStore } from '../src/store.mjs';
import { createApp } from '../src/app.mjs';
import { normalizeSkill, skillFromOfficial } from '../src/character-model.mjs';
import { SKILL_PROFESSIONS, getSkillProfession, skillTypeFor } from '../src/skill-schema.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const snapshotPath = path.resolve(here, '..', 'data', 'official-skills.snapshot.json');
const indexPath = path.resolve(here, '..', '..', 'index.html');
const snapshot = JSON.parse(fs.readFileSync(snapshotPath, 'utf8'));
const byName = name => snapshot.skills.find(skill => skill.name === name);
const splitTags = value => String(value || '').split(/[,，、;；]+/).map(x => x.trim()).filter(Boolean);

test('职业格式：六个职业的技能类型名与专属栏目，快照逐列提取（不再用复制文本充当效果）', () => {
  assert.deepEqual(SKILL_PROFESSIONS.map(p => [p.code, p.name, p.skillType]), [
    ['wuzhe', '武者', '武技'], ['keji', '科技战士', '预存序列'], ['qiyue', '契约人', '契约书'],
    ['mofa', '魔法师', '魔法'], ['yineng', '异能者', '灵术'], ['miqi', '秘器师', '魂技'],
  ]);
  assert.equal(getSkillProfession('武者').code, 'wuzhe');
  assert.equal(skillTypeFor('miqi'), '魂技');
  assert.equal(getSkillProfession('不存在'), null);
  assert.equal(snapshot.skillCount, 91);
  assert.equal(snapshot.skills.length, 91);
  assert.equal(snapshot.contentSha256, '9d4cdf3ba782fe96137657bf98deb8902944dcfcd05f7f582d6380ff13f8925c');
  assert.deepEqual(snapshot.professions.map(p => [p.code, p.count, p.skillType]), [
    ['wuzhe', 10, '武技'], ['keji', 8, '预存序列'], ['qiyue', 6, '契约书'],
    ['mofa', 35, '魔法'], ['yineng', 19, '灵术'], ['miqi', 13, '魂技'], ['baiban', 0, ''],
  ]);
  for (const def of SKILL_PROFESSIONS) {
    const info = snapshot.professions.find(p => p.code === def.code);
    assert.deepEqual(info.fields.map(f => [f.key, f.role]), def.fields.map(f => [f.key, f.role]), def.name + ' 快照列格式应与共享配置一致');
  }
  for (const skill of snapshot.skills) {
    const def = getSkillProfession(skill.professionCode);
    assert.ok(def, skill.name + ' 应有职业格式');
    const allowed = new Set(['名称', '原始文本（复制用）', ...def.fields.map(f => f.key)]);
    for (const key of Object.keys(skill.fields)) assert.ok(allowed.has(key), skill.name + ' 出现未声明列: ' + key);
    const tagField = def.fields.find(f => f.role === 'tags');
    assert.deepEqual(skill.tags, tagField ? splitTags(skill.fields[tagField.key]) : [], skill.name + ' 的标签仅来自特征列');
  }
  // Every profession keeps its own original columns.
  const defining = {
    wuzhe: ['描述', '需求', '被动效果', '主动效果'],
    keji: ['等级', '自身需求', '设备需求', '效果', 'ps'],
    qiyue: ['代偿', '约束', '描述'],
    mofa: ['施法时间', '施法距离', '其他条件', '释放难度', '持续时间', '效果'],
    yineng: ['学习条件', '学派', '被动效果', '主动效果', 'ps'],
    miqi: ['品质', '来源', '铸造魂力', '消耗', '冷却', '效果'],
  };
  for (const [code, keys] of Object.entries(defining)) {
    const sample = snapshot.skills.find(skill => skill.professionCode === code && keys.every(key => skill.fields[key]));
    assert.ok(sample, code + ' 应有同时填写上述栏目的样例');
    for (const key of keys) assert.ok(sample.fields[key], `${sample.name} 应包含「${key}」栏目`);
  }
  // Raw copied text includes the name/tags/labels; structured fields and `effect` must not.
  const lianqi = byName('练气法');
  assert.ok(lianqi.fields['描述'].startsWith('除极少数奇门武学外'));
  assert.equal(lianqi.fields['主动效果'].includes('在战斗中恢复1点气'), true);
  assert.ok(!lianqi.effect.includes('〖练气法〗') && !lianqi.effect.includes('内功、基础') && !lianqi.effect.includes('学习条件'));
  assert.ok(lianqi.effect.includes('被动效果') && lianqi.effect.includes('主动效果'));
  const fireball = byName('火球术');
  assert.equal(fireball.fields['释放难度'], '22');
  assert.ok(fireball.fields['效果'].includes('8d6'));
  assert.ok(!fireball.effect.includes('【火球术】') && !fireball.effect.includes('传承、元素') && !fireball.effect.includes('施法时间'));
  // Column discrepancies in the raw copy do not leak into structured fields.
  const ray = byName('X能量射线');
  assert.equal(ray.fields['自身需求'], '生命值上限350');
  assert.ok(ray.fields['效果'].includes('100点热能伤害'));
  assert.ok(!ray.effect.includes('〖'));
  assert.ok(ray.fields['ps'].includes('Biu'));
  const soothe = byName('抚慰');
  assert.equal(soothe.professionCode, 'qiyue');
  assert.ok(!Object.prototype.hasOwnProperty.call(soothe.fields, '效果'), '契约书原列叫「描述」而不是「效果」');
  assert.ok(soothe.fields['描述'].startsWith('利用刻印拉进人与人的距离'));
  const strength = byName('超级力量');
  assert.ok(strength.fields['ps'].includes('专注'));
  assert.ok(strength.effect.includes('被动效果') && strength.effect.includes('主动效果'));
  const edge = byName('锋锐');
  assert.equal(edge.fields['品质'], '绿');
  assert.equal(edge.fields['铸造魂力'], '50');
  assert.equal(edge.fields['冷却'], '无');
});

test('角色技能数据：按职业保存独立栏目，丢弃未知列；官方条目复制为可编辑分栏副本', () => {
  const manual = normalizeSkill({
    id: 'skill_test_manual', name: '手写武技', professionCode: 'wuzhe', favorite: 1, notes: '我的备注',
    fields: { 特征: ' 测试、近战 ', 描述: '描述', 需求: '无', 被动效果: '无', 主动效果: '主动', ps: 'ps文本', 未知: '丢弃', effect: '不应保留' },
    effect: '旧整段', tags: '旧标签',
  });
  assert.deepEqual(Object.keys(manual.fields), ['特征', '描述', '需求', '被动效果', '主动效果', 'ps']);
  assert.equal(manual.name, '手写武技');
  assert.equal(manual.professionCode, 'wuzhe');
  assert.equal(manual.fields['特征'], '测试、近战');
  assert.equal(manual.fields['未知'], undefined);
  assert.equal(manual.notes, '我的备注');
  assert.equal(manual.favorite, true);
  assert.ok(!('effect' in manual) && !('tags' in manual));
  assert.equal('未知' in normalizeSkill({ name: 'x', professionCode: 'mofa', fields: {} }).fields, false);

  const fireball = byName('火球术');
  const copy = skillFromOfficial(fireball, { favorite: true, notes: '只属于我', extraTags: ['测试'] });
  assert.equal(copy.officialSkillId, fireball.id);
  assert.equal(copy.professionCode, 'mofa');
  assert.equal(copy.fields['释放难度'], '22');
  assert.equal(copy.fields['特征'], '传承、元素、信仰、测试');
  assert.ok(copy.fields['效果'].includes('8d6'));
  assert.equal(copy.notes, '只属于我');
  assert.equal(copy.favorite, true);
  assert.ok(!('effect' in copy) && !('tags' in copy) && !('rawText' in copy));
  const withoutTags = skillFromOfficial(byName('生命灌注'), { extraTags: ['添加不进'] });
  assert.equal(withoutTags.fields['ps'].startsWith('备注：使用前'), true);
  assert.ok(!Object.prototype.hasOwnProperty.call(withoutTags.fields, '特征'));
  assert.equal(withoutTags.notes, '');
  // Legacy free-form records remain valid so older saves can still open.
  const legacy = normalizeSkill({ id: 'skill_legacy', name: '旧版手写', effect: '旧样式的效果', tags: '旧、标签', notes: '旧备注' });
  assert.equal(legacy.effect, '旧样式的效果');
  assert.equal(legacy.tags, '旧、标签');
  assert.equal(legacy.professionCode, undefined);
});

async function startServer() {
  const store = openStore({ dbPath: ':memory:', snapshotPath });
  store.seedOfficialFromFile(snapshotPath);
  const server = createApp({ store, indexPath, adminToken: '' });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  return { store, server, base: `http://127.0.0.1:${server.address().port}`, close: () => new Promise(resolve => server.close(resolve)) };
}
async function call(base, method, route, body) {
  const options = { method, headers: {} };
  if (body !== undefined) { options.headers['content-type'] = 'application/json'; options.body = JSON.stringify(body); }
  const response = await fetch(base + route, options);
  const text = await response.text();
  let json = null; try { json = text ? JSON.parse(text) : null; } catch (error) {}
  return { status: response.status, json };
}

test('结构化技能 API：六职业官方加入与手写保存逐列往返，PUT 只改对应列，目录保持只读', async t => {
  const app = await startServer();
  t.after(() => app.close());
  const base = app.base;
  const created = await call(base, 'POST', '/api/v1/characters', { character: {
    profile: { name: '分栏测试员', cls: '魔法师', level: 4 },
    attributes: { willpower: { talentItems: [{ name: '测试灵力', value: 100, fixed: true }], extraItems: [] } },
  } });
  const id = created.json.character.id;
  const meta = (await call(base, 'GET', '/api/v1/official-skills/meta')).json.meta;
  for (const def of SKILL_PROFESSIONS) {
    const info = meta.professions.find(p => p.code === def.code);
    assert.equal(info.skillType, def.skillType);
    assert.deepEqual(info.fields.map(f => [f.key, f.role]), def.fields.map(f => [f.key, f.role]));
  }
  const all = (await call(base, 'GET', '/api/v1/official-skills?limit=200')).json.items;
  assert.equal(all.find(x => x.name === '火球术').skillType, '魔法');
  assert.equal(all.find(x => x.name === '锋锐').skillType, '魂技');
  const byType = await call(base, 'GET', '/api/v1/official-skills?q=' + encodeURIComponent('预存序列'));
  assert.ok(byType.json.total >= 8);
  assert.ok(byType.json.items.some(x => x.name === '生命灌注'));

  const definitions = {
    练气法: 'wuzhe', 生命灌注: 'keji', 抚慰: 'qiyue', 火球术: 'mofa', 超级力量: 'yineng', 锋锐: 'miqi',
  };
  let revision = 1;
  for (const [name, code] of Object.entries(definitions)) {
    const entry = byName(name);
    const res = await call(base, 'POST', `/api/v1/characters/${id}/skills/official`, { officialSkillId: entry.id });
    assert.equal(res.status, 201, name + ' 应成功加入');
    revision += 1;
    assert.equal(res.json.revision, revision);
    const skill = res.json.skill;
    const def = getSkillProfession(code);
    assert.equal(skill.professionCode, code);
    assert.equal(skill.name, name);
    assert.equal(skill.officialSkillId, entry.id);
    assert.deepEqual(Object.keys(skill.fields), def.fields.map(f => f.key));
    assert.deepEqual(skill.fields, Object.fromEntries(def.fields.map(f => [f.key, entry.fields[f.key] ?? ''])));
    assert.ok(!('effect' in skill) && !('tags' in skill) && !('rawText' in skill));
    assert.equal(skill.notes, '');
  }

  // Edit only the release difficulty (and personal notes) through a full-card PUT.
  let character = (await call(base, 'GET', `/api/v1/characters/${id}`)).json.character;
  const copy = character.skills.find(s => s.name === '火球术');
  const originalEffect = copy.fields['效果'];
  const originalCastTime = copy.fields['施法时间'];
  copy.fields['释放难度'] = '99';
  copy.notes = '我的火球术个人备注';
  const put = await call(base, 'PUT', `/api/v1/characters/${id}`, { character, baseRevision: revision });
  assert.equal(put.status, 200);
  revision += 1;
  assert.equal(put.json.revision, revision);
  const changed = put.json.character.skills.find(s => s.name === '火球术');
  assert.equal(changed.fields['释放难度'], '99');
  assert.equal(changed.fields['效果'], originalEffect);
  assert.equal(changed.fields['施法时间'], originalCastTime);
  assert.equal(changed.notes, '我的火球术个人备注');
  assert.equal(changed.officialSkillId, 'mofa-c8a46ad472');
  const catalog = (await call(base, 'GET', '/api/v1/official-skills/mofa-c8a46ad472')).json.skill;
  assert.equal(catalog.fields['释放难度'], '22');
  assert.equal(catalog.fields['效果'], originalEffect);

  // Create a manual structured skill; columns not belonging to the profession are discarded.
  const manual = await call(base, 'POST', `/api/v1/characters/${id}/skills`, { skill: {
    name: '自制灵术', professionCode: 'yineng', notes: '自用连招',
    fields: { 特征: '测试、派生', 学习条件: '无', 学派: '删律灵术', 被动效果: '被动效果', 主动效果: '主动效果', ps: 'ps文本', 效果: '不属于灵术的列', effect: '不应保留' },
    effect: '旧整段不应保留', tags: '不应保留',
  } });
  assert.equal(manual.status, 201);
  revision += 1;
  assert.equal(manual.json.revision, revision);
  assert.deepEqual(Object.keys(manual.json.skill.fields), SKILL_PROFESSIONS.find(p => p.code === 'yineng').fields.map(f => f.key));
  assert.equal(manual.json.skill.fields['学派'], '删律灵术');
  assert.equal(manual.json.skill.fields['效果'], undefined);
  assert.equal(manual.json.skill.fields['effect'], undefined);
  assert.equal(manual.json.skill.notes, '自用连招');
  assert.ok(!('effect' in manual.json.skill) && !('tags' in manual.json.skill));
  const bad = await call(base, 'POST', `/api/v1/characters/${id}/skills`, { skill: { name: '', professionCode: 'wuzhe', fields: { 特征: '   ', 描述: '' } } });
  assert.equal(bad.status, 400);
  assert.equal((await call(base, 'GET', `/api/v1/characters/${id}`)).json.revision, revision);
  // Manual legacy skill still works.
  const legacy = await call(base, 'POST', `/api/v1/characters/${id}/skills`, { skill: { name: '旧版格式', effect: '一个旧式整段效果', tags: '旧标签' } });
  assert.equal(legacy.status, 201);
  assert.equal(legacy.json.skill.effect, '一个旧式整段效果');
  assert.equal(legacy.json.skill.professionCode, undefined);
});
