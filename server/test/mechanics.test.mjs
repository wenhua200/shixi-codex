import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openStore } from '../src/store.mjs';
import { createApp } from '../src/app.mjs';
import { normalizeSkill, createBlankCharacter } from '../src/character-model.mjs';
import { ATTR_DEFS } from '../src/rules.mjs';
import {
  parseCostText, analyzeSkillCosts, autoEquipForNewSkill, countEquipped,
  equipCapacity, exclusiveCount, magicBaseFor,
} from '../src/skill-mechanics.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const snapshotPath = path.resolve(here, '..', 'data', 'official-skills.snapshot.json');
const indexPath = path.resolve(here, '..', '..', 'index.html');
const snapshot = JSON.parse(fs.readFileSync(snapshotPath, 'utf8'));
const byName = name => snapshot.skills.find(skill => skill.name === name);
const attr = value => Object.fromEntries(ATTR_DEFS.map(def => [def.key, { talentItems: [{ name: '测试属性', value, fixed: true }], extraItems: [] }]));

function richCharacter(name, cls, extra = {}) {
  return {
    profile: { name, cls, level: 4 },
    attributes: attr(100),
    extraHp: [{ name: '测试生命储备', value: 3000 }],
    extraSp: [{ name: '测试精神储备', value: 3000 }],
    ...extra,
  };
}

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
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch (error) { /* non-JSON */ }
  return { status: response.status, json };
}

async function createCharacter(base, character) {
  const response = await call(base, 'POST', '/api/v1/characters', { character });
  assert.equal(response.status, 201, JSON.stringify(response.json));
  return response.json.character;
}

async function stateOf(base, id) {
  const response = await call(base, 'GET', `/api/v1/characters/${id}`);
  assert.equal(response.status, 200);
  return response.json;
}

async function derivedOf(base, id) {
  const response = await call(base, 'GET', `/api/v1/characters/${id}/derived`);
  assert.equal(response.status, 200);
  return response.json.derived;
}

async function addOfficial(base, id, name) {
  const entry = byName(name);
  assert.ok(entry, `官方技能 ${name} 应存在`);
  return call(base, 'POST', `/api/v1/characters/${id}/skills/official`, { officialSkillId: entry.id });
}

async function updateCharacter(base, id, mutate) {
  const state = await stateOf(base, id);
  mutate(state.character);
  const response = await call(base, 'PUT', `/api/v1/characters/${id}`, { character: state.character, baseRevision: state.revision });
  assert.equal(response.status, 200, JSON.stringify(response.json));
  return response.json;
}

test('技能代价解析：按代偿原文区分精神力／生命值（固定或可变）与属性，未知文字不误扣', () => {
  assert.deepEqual(parseCostText('25精神力', { kind: 'contract' }), { sp: 25, hp: 0, spVariableMax: 0, hpVariableMax: 0, attributes: {}, unknown: [] });
  assert.deepEqual(parseCostText('25生命值', { kind: 'contract' }), { sp: 0, hp: 25, spVariableMax: 0, hpVariableMax: 0, attributes: {}, unknown: [] });
  assert.deepEqual(parseCostText('25生命', { kind: 'contract' }), { sp: 0, hp: 25, spVariableMax: 0, hpVariableMax: 0, attributes: {}, unknown: [] });
  assert.deepEqual(parseCostText('30精神力，2意志', { kind: 'contract' }), { sp: 30, hp: 0, spVariableMax: 0, hpVariableMax: 0, attributes: { willpower: 2 }, unknown: [] });
  assert.deepEqual(parseCostText('最多1000点精神力，5点体质', { kind: 'contract' }), { sp: 0, hp: 0, spVariableMax: 1000, hpVariableMax: 0, attributes: { constitution: 5 }, unknown: [] });
  assert.deepEqual(parseCostText('最多1000点生命值，5点体质', { kind: 'contract' }), { sp: 0, hp: 0, spVariableMax: 0, hpVariableMax: 1000, attributes: { constitution: 5 }, unknown: [] });
  assert.deepEqual(parseCostText('50', { kind: 'forge' }), { sp: 50, hp: 0, spVariableMax: 0, hpVariableMax: 0, attributes: {}, unknown: [] });
  assert.deepEqual(parseCostText('魂力：900\n生命：100', { kind: 'forge' }), { sp: 900, hp: 100, spVariableMax: 0, hpVariableMax: 0, attributes: {}, unknown: [] });
  assert.deepEqual(parseCostText('无', { kind: 'forge' }), { sp: 0, hp: 0, spVariableMax: 0, hpVariableMax: 0, attributes: {}, unknown: [] });
  assert.deepEqual(parseCostText('请与旗子商议', { kind: 'contract' }).unknown, ['请与旗子商议']);
});

test('技能规范化与职业栏位：默认装状态、灵术分类、代价选项和底板／终端加值', () => {
  const general = normalizeSkill({ professionCode: 'yineng', name: '通用样本' });
  assert.equal(general.equipped, true);
  assert.equal(general.skillCategory, 'general');
  const exclusive = normalizeSkill({ professionCode: 'yineng', name: '专属样本', skillCategory: 'exclusive', equipped: false });
  assert.equal(exclusive.skillCategory, 'exclusive');
  assert.equal(exclusive.equipped, false);
  assert.equal(Object.prototype.hasOwnProperty.call(normalizeSkill({ professionCode: 'wuzhe', name: '武技样本' }), 'skillCategory'), false);
  assert.equal(normalizeSkill({ professionCode: 'qiyue', name: '可变代偿样本', costChoice: '300' }).costChoice, 300);
  assert.equal(normalizeSkill({ professionCode: 'qiyue', name: '空白代偿样本' }).costChoice, undefined);

  const c = createBlankCharacter('lane-test');
  assert.deepEqual(c.skillSettings, { magicBase: 'other', terminalSlots: null, magicBonus: null, magicBaseSpells: [], magicCore: null, magicMarkers: [] });
  c.profile.cls = '魔法师'; c.profile.level = 4;
  assert.equal(equipCapacity(c, 'mofa'), 4);
  c.skillSettings.magicBase = 'sandbox'; assert.equal(equipCapacity(c, 'mofa'), 9);
  c.skillSettings.magicBase = 'grimoire'; assert.equal(equipCapacity(c, 'mofa'), 7);
  c.skillSettings.magicBase = 'crystal'; assert.equal(equipCapacity(c, 'mofa'), 7);
  c.skillSettings.magicBase = 'staff'; assert.equal(equipCapacity(c, 'mofa'), 7);
  assert.equal(magicBaseFor(c).bonus, 3);
  assert.equal(equipCapacity(c, 'wuzhe'), 0);

  c.profile.cls = '科技战士'; c.profile.level = 1; c.skillSettings.terminalSlots = null;
  assert.equal(equipCapacity(c, 'keji'), 0);
  c.profile.level = 2; assert.equal(equipCapacity(c, 'keji'), 4);
  c.profile.level = 4; assert.equal(equipCapacity(c, 'keji'), 4);
  c.skillSettings.terminalSlots = 6; assert.equal(equipCapacity(c, 'keji'), 6);
  c.profile.level = 1; assert.equal(equipCapacity(c, 'keji'), 0);

  c.profile.cls = '武者'; c.profile.level = 5; assert.equal(equipCapacity(c, 'wuzhe'), 5);
  c.profile.cls = '异能者'; c.profile.level = 2;
  assert.equal(equipCapacity(c, 'yineng', 'general'), 0);
  assert.equal(equipCapacity(c, 'yineng', 'exclusive'), 0);
  c.profile.level = 3;
  assert.equal(equipCapacity(c, 'yineng', 'general'), 0);
  assert.equal(equipCapacity(c, 'yineng', 'exclusive'), 1);
  c.profile.level = 6;
  assert.equal(equipCapacity(c, 'yineng', 'general'), 3);
  assert.equal(equipCapacity(c, 'yineng', 'exclusive'), 3);
  // 代偿文字本身就是支付来源：低等级手改为生命值也照扣，卡不设全局血契开关或等级锁。
  const byText = createBlankCharacter('direct-cost-text');
  byText.profile.cls = '契约人'; byText.profile.level = 2;
  byText.skills = [{ id: 'skill_text_cost', name: '直接改代偿', professionCode: 'qiyue', fields: { 代偿: '25生命值' } }];
  let textCost = analyzeSkillCosts(byText);
  assert.equal(textCost.hp, 25); assert.equal(textCost.sp, 0);
  byText.skills[0].fields['代偿'] = '25精神力';
  textCost = analyzeSkillCosts(byText);
  assert.equal(textCost.hp, 0); assert.equal(textCost.sp, 25);
  byText.skills[0].fields['代偿'] = '最多1000点生命值，5点体质';
  byText.skills[0].costChoice = 400;
  textCost = analyzeSkillCosts(byText);
  assert.equal(textCost.hp, 400); assert.equal(textCost.sp, 0); assert.equal(textCost.attributePenalties.constitution, 5);
  assert.equal('contractPayment' in byText.skillSettings, false);
});

test('技能机制 API：武者、魔法师、科技战士的装配置顶上限，异能者通用与专属双上限', async t => {
  const app = await startServer();
  t.after(() => app.close());
  const base = app.base;

  const wuzhe = await createCharacter(base, { profile: { name: '栏位武者', cls: '武者', level: 2 } });
  assert.deepEqual(wuzhe.skillSettings, { magicBase: 'other', terminalSlots: null, magicBonus: null, magicBaseSpells: [], magicCore: null, magicMarkers: [] });
  for (const [index, name] of ['练气法', '轻功', '硬功'].entries()) {
    const res = await addOfficial(base, wuzhe.id, name);
    assert.equal(res.status, 201, name + ' 应能加入');
    assert.equal(res.json.skill.equipped, index < 2, name + ' 前两项自动装配，超过武者等级的不装配');
  }
  let state = await stateOf(base, wuzhe.id);
  assert.deepEqual(state.character.skills.map(skill => skill.equipped), [true, true, false]);
  const firstEquippedCount = countEquipped(state.character, 'wuzhe');
  assert.equal(firstEquippedCount, 2);
  await updateCharacter(base, wuzhe.id, character => {
    character.skills[0].equipped = false;
    character.skills[2].equipped = true;
  });
  state = await stateOf(base, wuzhe.id);
  assert.deepEqual(state.character.skills.map(skill => skill.equipped), [false, true, true]);
  assert.equal(autoEquipForNewSkill(state.character, { professionCode: 'wuzhe' }), false);

  const mage = await createCharacter(base, { profile: { name: '底板法师', cls: '魔法师', level: 4 } });
  const mageNames = ['咒骂', '祝福', '光亮术', '火球术', '隐形术', '强效隐身术', '漂浮术', '魔法护盾'];
  for (const [index, name] of mageNames.entries()) {
    const res = await addOfficial(base, mage.id, name);
    assert.equal(res.status, 201);
    assert.equal(res.json.skill.equipped, index < 4, name + ' 默认底板（其他）只有4个法术位');
  }
  let mageState = await stateOf(base, mage.id);
  assert.equal(equipCapacity(mageState.character, 'mofa'), 4);
  await updateCharacter(base, mage.id, character => { character.skillSettings.magicBase = 'grimoire'; });
  mageState = await stateOf(base, mage.id);
  assert.equal(mageState.character.skillSettings.magicBase, 'grimoire');
  assert.equal(equipCapacity(mageState.character, 'mofa'), 7);
  const ninth = await addOfficial(base, mage.id, '连锁闪电');
  assert.equal(ninth.status, 201);
  assert.equal(ninth.json.skill.equipped, true, '切换魔导书型到7位后，新法术按剩余法术位自动装配');
  await updateCharacter(base, mage.id, character => { character.skillSettings.magicBase = 'other'; });
  mageState = await stateOf(base, mage.id);
  assert.equal(equipCapacity(mageState.character, 'mofa'), 4);
  assert.equal(mageState.character.skills.length, 9, '降低底板后已学技能不丢失，交由列表取消多余装配');

  const tech = await createCharacter(base, { profile: { name: '终端战士', cls: '科技战士', level: 2 } });
  const techNames = ['生命灌注', '自动瞄准', '自动格挡', 'X能量电击', '戴森签名'];
  for (const [index, name] of techNames.entries()) {
    const res = await addOfficial(base, tech.id, name);
    assert.equal(res.status, 201);
    assert.equal(res.json.skill.equipped, index < 4, name + ' 应遵守默认终端4栏位');
  }
  let techState = await stateOf(base, tech.id);
  assert.equal(equipCapacity(techState.character, 'keji'), 4);
  await updateCharacter(base, tech.id, character => { character.skillSettings.terminalSlots = 6; });
  techState = await stateOf(base, tech.id);
  assert.equal(equipCapacity(techState.character, 'keji'), 6);
  const sixth = await addOfficial(base, tech.id, '究极炸弹');
  assert.equal(sixth.status, 201);
  assert.equal(sixth.json.skill.equipped, true);

  const psion = await createCharacter(base, { profile: { name: '双栏灵能者', cls: '异能者', level: 4 } });
  for (const [index, name] of ['悬浮', '预知', '想象强壮'].entries()) {
    const res = await addOfficial(base, psion.id, name);
    assert.equal(res.status, 201);
    assert.equal(res.json.skill.skillCategory, 'general');
    assert.equal(res.json.skill.equipped, index < 2, name + ' 通用灵术自动装配不超过 half-level');
  }
  let psionState = await stateOf(base, psion.id);
  assert.equal(countEquipped(psionState.character, 'yineng', 'general'), 2);
  for (const index of [1, 2]) {
    const res = await call(base, 'POST', `/api/v1/characters/${psion.id}/skills`, { skill: {
      name: `原创灵术${index}`, professionCode: 'yineng', skillCategory: 'exclusive',
      fields: { 特征: '原创', 学习条件: '自创', 被动效果: `被动${index}`, 主动效果: `主动${index}` },
    } });
    assert.equal(res.status, 201, JSON.stringify(res.json));
    assert.equal(res.json.skill.skillCategory, 'exclusive');
    assert.equal(res.json.skill.equipped, true);
  }
  const overflowExclusive = await call(base, 'POST', `/api/v1/characters/${psion.id}/skills`, { skill: {
    name: '第三项原创', professionCode: 'yineng', skillCategory: 'exclusive',
    fields: { 主动效果: '超限', 被动效果: '超限' },
  } });
  assert.equal(overflowExclusive.status, 409);
  assert.equal(overflowExclusive.json.error.code, 'skill_limit_exceeded');
  psionState = await stateOf(base, psion.id);
  assert.equal(exclusiveCount(psionState.character), 2);
  assert.equal(psionState.character.skills.filter(skill => skill.skillCategory === 'exclusive').length, 2);
  assert.equal(psionState.character.skills.length, 5);
});

test('技能机制 API：契约人按代偿原文直扣，把精神力改成生命值即可视作血契，不设全局选项或等级锁；支付不足仍拦截', async t => {
  const app = await startServer();
  t.after(() => app.close());
  const base = app.base;

  const contractor = await createCharacter(base, richCharacter('契约人甲', '契约人'));
  const before = await derivedOf(base, contractor.id);
  const added = await addOfficial(base, contractor.id, '抚慰');
  assert.equal(added.status, 201, JSON.stringify(added.json));
  assert.equal(added.json.skill.equipped, true);
  let d = await derivedOf(base, contractor.id);
  assert.equal(d.sp.cost, 25);
  assert.equal(d.hp.cost, 0);
  assert.equal(d.sp.total, Math.round((before.sp.total - 25) * 100) / 100);
  assert.equal(d.hp.total, before.hp.total);
  assert.equal(Object.prototype.hasOwnProperty.call(d.skillCosts, 'contractPayment'), false, '派生结果不再有全局支付来源');
  assert.equal(Object.prototype.hasOwnProperty.call((await stateOf(base, contractor.id)).character.skillSettings, 'contractPayment'), false, '角色设置不再保存全局支付来源');
  // 迁移兜底：旧版本可能保存过 contractPayment；新规范化丢弃它，不再影响派生。
  const withOldSetting = await stateOf(base, contractor.id);
  withOldSetting.character.skillSettings.contractPayment = 'hp';
  const oldSettingPut = await call(base, 'PUT', `/api/v1/characters/${contractor.id}`, { character: withOldSetting.character, baseRevision: withOldSetting.revision });
  assert.equal(oldSettingPut.status, 200);
  assert.equal(Object.prototype.hasOwnProperty.call(oldSettingPut.json.character.skillSettings, 'contractPayment'), false);
  d = await derivedOf(base, contractor.id);
  assert.equal(d.sp.cost, 25, '旧全局 hp 偏好不会把精神力代偿转成生命代价');
  assert.equal(d.hp.cost, 0);

  // 不点任何全局开关：直接改「代偿」文本的精神力→生命值，立即改从生命上限扣。
  await updateCharacter(base, contractor.id, character => { character.skills[0].fields['代偿'] = '25生命值'; });
  d = await derivedOf(base, contractor.id);
  assert.equal(d.sp.cost, 0);
  assert.equal(d.hp.cost, 25);
  assert.equal(d.sp.total, before.sp.total);
  assert.equal(d.hp.total, before.hp.total - 25);
  assert.equal(d.skillCosts.groups.contract.hp, 25);
  assert.equal(d.skillCosts.groups.contract.sp, 0);

  // 4级前也完全按手写代偿文字扣，卡不做等级锁或“是否允许血契”的裁定。
  await updateCharacter(base, contractor.id, character => { character.profile.level = 3; });
  d = await derivedOf(base, contractor.id);
  assert.equal(d.hp.cost, 25, '3级手改为生命值也照扣');
  assert.equal(d.sp.cost, 0);
  await updateCharacter(base, contractor.id, character => { character.skills[0].fields['代偿'] = '25精神力'; });
  d = await derivedOf(base, contractor.id);
  assert.equal(d.sp.cost, 25, '改回精神力即改回精神上限扣');
  assert.equal(d.hp.cost, 0);

  const second = await createCharacter(base, richCharacter('契约人乙', '契约人'));
  const beforeSecond = await derivedOf(base, second.id);
  const hum = await addOfficial(base, second.id, '罪恶侦测');
  assert.equal(hum.status, 201, JSON.stringify(hum.json));
  d = await derivedOf(base, second.id);
  assert.equal(d.sp.cost, 30);
  assert.equal(d.skillCosts.attributePenalties.willpower, 2);
  assert.equal(d.attributes.willpower.penalty, 2);
  assert.equal(d.attributes.willpower.total, beforeSecond.attributes.willpower.total - 2);
  assert.equal(d.skillCosts.groups.contract.sp, 30);
  // 复合代偿只把“精神力”二字换成“生命值”，属性部分仍照扣。
  await updateCharacter(base, second.id, character => { character.skills[0].fields['代偿'] = '30生命值，2意志'; });
  d = await derivedOf(base, second.id);
  assert.equal(d.sp.cost, 0);
  assert.equal(d.hp.cost, 30);
  assert.equal(d.skillCosts.attributePenalties.willpower, 2);
  assert.equal(d.attributes.willpower.penalty, 2);

  const variable = await createCharacter(base, richCharacter('契约人丙', '契约人'));
  const beforeVariable = await derivedOf(base, variable.id);
  const chastity = await addOfficial(base, variable.id, '贞洁');
  assert.equal(chastity.status, 201, JSON.stringify(chastity.json));
  d = await derivedOf(base, variable.id);
  assert.equal(d.sp.cost, 0, '「最多1000点」未填写实际投入时不盲扣1000');
  assert.equal(d.attributes.constitution.penalty, 5);
  assert.equal(d.attributes.constitution.total, beforeVariable.attributes.constitution.total - 5);
  let variableState = await stateOf(base, variable.id);
  variableState.character.skills[0].costChoice = 300;
  let put = await call(base, 'PUT', `/api/v1/characters/${variable.id}`, { character: variableState.character, baseRevision: variableState.revision });
  assert.equal(put.status, 200);
  d = await derivedOf(base, variable.id);
  assert.equal(d.sp.cost, 300);
  assert.equal(d.hp.cost, 0);
  // 可变代偿同样可把「精神力」改成「生命值」，实际投入改扣生命上限；体质代价不变。
  variableState = await stateOf(base, variable.id);
  variableState.character.skills[0].fields['代偿'] = '最多1000点生命值，5点体质';
  put = await call(base, 'PUT', `/api/v1/characters/${variable.id}`, { character: variableState.character, baseRevision: variableState.revision });
  assert.equal(put.status, 200);
  d = await derivedOf(base, variable.id);
  assert.equal(d.hp.cost, 300);
  assert.equal(d.sp.cost, 0);
  assert.equal(d.skillCosts.groups.contract.hp, 300);
  assert.equal(d.attributes.constitution.penalty, 5);
  variableState = await stateOf(base, variable.id);
  variableState.character.skills[0].costChoice = 5000;
  put = await call(base, 'PUT', `/api/v1/characters/${variable.id}`, { character: variableState.character, baseRevision: variableState.revision });
  assert.equal(put.status, 200);
  d = await derivedOf(base, variable.id);
  assert.equal(d.hp.cost, 1000, '实际投入是可变上限，超过上限部分不扣');
  assert.equal(d.sp.cost, 0);

  const poor = await createCharacter(base, { profile: { name: '支付失败的契约人', cls: '契约人', level: 4 } });
  const poorBefore = await stateOf(base, poor.id);
  const poorDerived = await derivedOf(base, poor.id);
  assert.equal(poorDerived.sp.beforeCost, 0);
  const rejected = await addOfficial(base, poor.id, '抚慰');
  assert.equal(rejected.status, 409);
  assert.equal(rejected.json.error.code, 'insufficient_payment');
  assert.match(rejected.json.error.message, /无法支付/);
  const poorAfter = await stateOf(base, poor.id);
  assert.equal(poorAfter.character.skills.length, 0);
  assert.equal(poorAfter.revision, poorBefore.revision);
});

test('技能机制 API：秘器师铸造魂力从精神力上限扣除，复合代价含生命，超额会被拦截', async t => {
  const app = await startServer();
  t.after(() => app.close());
  const base = app.base;

  const artisan = await createCharacter(base, richCharacter('秘器师甲', '秘器师'));
  const before = await derivedOf(base, artisan.id);
  for (const [name, expectedSpCost, expectedHpCost] of [['锋锐', 50, 0], ['未来曙光', 150, 0], ['饮血', 1050, 100]]) {
    const res = await addOfficial(base, artisan.id, name);
    assert.equal(res.status, 201, `${name} 应能铸造：${JSON.stringify(res.json)}`);
    const d = await derivedOf(base, artisan.id);
    assert.equal(d.sp.cost, expectedSpCost);
    assert.equal(d.hp.cost, expectedHpCost);
    assert.equal(d.sp.total, before.sp.total - expectedSpCost, name + ' 从精神力上限扣除');
    assert.equal(d.hp.total, before.hp.total - expectedHpCost, name + ' 的生命铸造成分从生命上限扣除');
    assert.equal(d.sp.beforeCost, before.sp.beforeCost);
    assert.equal(d.skillCosts.groups.forge.sp, expectedSpCost);
    assert.equal(d.skillCosts.groups.forge.hp, expectedHpCost);
  }
  const d = await derivedOf(base, artisan.id);
  assert.equal(d.skillCosts.groups.forge.sp, 1050);
  assert.equal(d.skillCosts.groups.forge.hp, 100);

  const poor = await createCharacter(base, { profile: { name: '支付失败的秘器师', cls: '秘器师', level: 4 } });
  const poorBefore = await stateOf(base, poor.id);
  const rejected = await addOfficial(base, poor.id, '崩坏');
  assert.equal(rejected.status, 409);
  assert.equal(rejected.json.error.code, 'insufficient_payment');
  assert.match(rejected.json.error.message, /无法支付/);
  const poorAfter = await stateOf(base, poor.id);
  assert.equal(poorAfter.character.skills.length, 0);
  assert.equal(poorAfter.revision, poorBefore.revision);
});
