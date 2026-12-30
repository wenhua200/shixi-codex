import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openStore } from '../src/store.mjs';
import { createApp } from '../src/app.mjs';
import { normalizeCharacter, createBlankCharacter } from '../src/character-model.mjs';
import { computeDerived, reconcileTalentGrowth } from '../src/rules.mjs';
import {
  defaultSkillSettings, equipCapacity, magicBonusFor, magicMarkerCapacity,
  countEquipped, countEquippedMarkers,
} from '../src/skill-mechanics.mjs';
import { activeGrantedSpells, normalizeGrantedBy, normalizeMagicMarker, resolveGrantedOwner } from '../src/magic-kit.mjs';
import magicTools from '../../src/magic-tools.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const snapshotPath = path.resolve(here, '..', 'data', 'official-skills.snapshot.json');
const indexPath = path.resolve(here, '..', '..', 'index.html');
const snapshot = JSON.parse(fs.readFileSync(snapshotPath, 'utf8'));
const mageSkills = snapshot.skills.filter(skill => skill.professionCode === 'mofa');
const byName = name => snapshot.skills.find(skill => skill.name === name);

async function startServer() {
  const store = openStore({ dbPath: ':memory:', snapshotPath });
  store.seedOfficialFromFile(snapshotPath);
  const server = createApp({ store, indexPath, adminToken: '' });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  return { store, server, base: `http://127.0.0.1:${server.address().port}`, close: () => new Promise(resolve => server.close(resolve)) };
}

async function call(base, method, route, body, headers = {}) {
  const options = { method, headers: { ...headers } };
  if (body !== undefined) { options.headers['content-type'] = 'application/json'; options.body = JSON.stringify(body); }
  const response = await fetch(base + route, options);
  const text = await response.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch (error) { /* non-JSON */ }
  return { status: response.status, json };
}

async function createCharacter(base, raw) {
  const response = await call(base, 'POST', '/api/v1/characters', { character: raw });
  assert.equal(response.status, 201, JSON.stringify(response.json));
  return response.json.character;
}

const grantFields = (name, tags, effect, difficulty = '22') => ({
  '特征': tags, '施法时间': '1动作', '施法距离': '30米', '其他条件': '无',
  '释放难度': difficulty, '持续时间': '立即', '效果': effect,
});

test('标志物数据规范化：新增字段有默认值，未知字段剥离，非法类型有安全兜底', () => {
  const blank = createBlankCharacter('默认值');
  assert.equal(blank.currentIntelligence, null);
  assert.deepEqual(blank.skillSettings, { ...defaultSkillSettings() });
  assert.notEqual(blank.skillSettings.magicMarkers, createBlankCharacter('另一个').skillSettings.magicMarkers, '数组必须各自独立');

  const fireball = byName('火球术');
  const raw = {
    profile: { name: '', cls: '魔法师', level: 4, subclass: '信仰学派' },
    currentIntelligence: '38.5',
    skillSettings: {
      magicBase: 'grimoire', terminalSlots: 4, magicBonus: 2,
      magicBaseSpells: [
        { id: 'baseGrant1', name: '底盘法术', fields: { '特征': '传承、测试', '效果': ' 保留  ', '未知栏目': '丢弃' } },
      ],
      magicCore: { id: 'core1', name: '故事笔记本', quality: '紫', equipped: true, addedSpells: [{ name: '身披角色' }] },
      magicMarkers: [
        {
          id: 'marker1', name: '两枚铁球', quality: '蓝', equipped: true,
          addedSpells: [
            { id: 'grantLinked', officialSkillId: fireball.id, name: '火球术', fields: fireball.fields, source: 'official' },
            { id: 'grantParsed', name: '铁球落地', fields: { ...grantFields('铁球落地', '解构、民俗', '落下铁球'), '未知': 'x' }, source: 'custom' },
          ],
          enhancements: [
            { id: 'enh1', kind: 'tag', target: '重力', effect: '难度 -5' },
            { id: 'enh2', kind: 'spell', target: '【铁球落地】', effect: '额外效果' },
            { id: 'enh3', kind: 'casting', target: '', effect: '球体法术生成 10% 小法球' },
            { id: 'enh4', kind: 'not-real', target: '未选择类型保留原文', effect: '保留原文' },
          ],
        },
        { id: 'marker2', name: '未装载铁剑', equipped: false, addedSpells: [{ name: '剑锋僵持' }] },
      ],
    },
  };
  const c = normalizeCharacter(raw, '星澜');
  assert.equal(c.profile.name, '星澜');
  assert.equal(c.currentIntelligence, 38.5);
  assert.equal(c.skillSettings.magicBase, 'grimoire');
  assert.equal(c.skillSettings.magicBonus, 2);
  // 旧数组保留键但恒为空，全部历史给予法术迁入标准可编辑技能
  assert.deepEqual(c.skillSettings.magicBaseSpells, []);
  assert.deepEqual(c.skillSettings.magicCore.addedSpells, []);
  assert.equal(c.skillSettings.magicMarkers.length, 2);
  assert.deepEqual(c.skillSettings.magicMarkers[0].addedSpells, []);
  assert.deepEqual(c.skillSettings.magicMarkers[1].addedSpells, []);
  const baseSpell = c.skills.find(skill => skill.id === 'baseGrant1');
  assert.ok(baseSpell, '底板给予法术迁入 skills');
  assert.equal(baseSpell.professionCode, 'mofa');
  assert.deepEqual(baseSpell.grantedBy, { kind: 'base' });
  assert.deepEqual(Object.keys(baseSpell.fields), magicTools.MAGE_FIELD_KEYS, '只保留魔法师八栏');
  assert.equal(baseSpell.fields['效果'], '保留');
  assert.equal('source' in baseSpell, false, '不再保留只读 source 标记');
  const linked = c.skills.find(skill => skill.id === 'grantLinked');
  assert.ok(linked, '官方库给予法术迁入标准技能');
  assert.deepEqual(linked.grantedBy, { kind: 'marker', markerId: 'marker1' });
  assert.equal(linked.officialSkillId, fireball.id);
  assert.equal(linked.fields['效果'], fireball.fields['效果']);
  assert.equal('source' in linked, false, '官方库给予不再是只读特例');
  const parsed = c.skills.find(skill => skill.id === 'grantParsed');
  assert.ok(parsed);
  assert.equal(parsed.professionCode, 'mofa');
  assert.deepEqual(parsed.grantedBy, { kind: 'marker', markerId: 'marker1' });
  assert.equal(parsed.fields['效果'], '落下铁球');
  assert.equal('未知' in parsed.fields, false);
  assert.equal(parsed.equipped, true, '标志物给予的额外法术默认置顶');
  assert.equal(parsed.favorite, false);
  const coreSpell = c.skills.find(skill => skill.name === '身披角色');
  assert.ok(coreSpell);
  assert.deepEqual(coreSpell.grantedBy, { kind: 'core', markerId: 'core1' });
  const unloadedSpell = c.skills.find(skill => skill.name === '剑锋僵持');
  assert.ok(unloadedSpell);
  assert.deepEqual(unloadedSpell.grantedBy, { kind: 'marker', markerId: 'marker2' }, '未装载标志物仍保留绑定关系');
  assert.deepEqual(c.skillSettings.magicMarkers[0].enhancements.map(item => item.kind), ['feature', 'feature', 'casting', ''], '旧 tag/spell 合并为特征适用检索；未知类型不猜类别，等待玩家选择');
  assert.equal(c.skillSettings.magicMarkers[1].equipped, false);
  // 规范化幂等（反复读取不会改掉 id 或内容）
  assert.deepEqual(normalizeCharacter(c), c);
  // 无效的加值回到 null（再走底板预设）；越界/非整数不被接受
  for (const bad of [100, -1, 1.5, '3', null]) {
    const probe = normalizeCharacter({ ...c, skillSettings: { ...c.skillSettings, magicBonus: bad } });
    assert.equal(probe.skillSettings.magicBonus, null, '非法 magicBonus=' + bad + ' 应回到预设');
  }
  assert.equal(normalizeMagicMarker(null), null);
});

test('法术位加值与标志物容量：旧预设兼容、手填后不随底板变化、解构9级7个', () => {
  const c = createBlankCharacter('数值');
  c.profile.cls = '魔法师'; c.profile.level = 4;
  for (const [base, bonus, cap] of [['other', 0, 4], ['grimoire', 3, 7], ['sandbox', 5, 9], ['crystal', 3, 7], ['staff', 3, 7]]) {
    c.skillSettings.magicBase = base;
    c.skillSettings.magicBonus = null;
    assert.equal(magicBonusFor(c), bonus);
    assert.equal(equipCapacity(c, 'mofa'), cap);
  }
  c.skillSettings.magicBase = 'grimoire';
  c.skillSettings.magicBonus = 2;
  assert.equal(magicBonusFor(c), 2);
  assert.equal(equipCapacity(c, 'mofa'), 6);
  c.skillSettings.magicBase = 'sandbox';
  assert.equal(magicBonusFor(c), 2, '已经手填的加值不随切换底板而改变');
  assert.equal(equipCapacity(c, 'mofa'), 6);
  c.skillSettings.magicBonus = 0;
  assert.equal(equipCapacity(c, 'mofa'), 4);
  c.skillSettings.magicBonus = 99;
  assert.equal(equipCapacity(c, 'mofa'), 103);
  c.skillSettings.magicBonus = null;
  assert.equal(magicBonusFor(c), 5, '清空手填后回到预设');

  c.profile.subclass = '信仰学派'; c.profile.level = 10;
  assert.equal(magicMarkerCapacity(c), 5);
  c.profile.subclass = '解构学派'; c.profile.level = 8;
  assert.equal(magicMarkerCapacity(c), 5);
  c.profile.level = 9;
  assert.equal(magicMarkerCapacity(c), 7);
  c.skillSettings.magicMarkers = Array.from({ length: 7 }, (_, i) => ({ id: 'marker_' + i, name: 'M' + i, equipped: i < 6 }));
  assert.equal(countEquippedMarkers(c), 6, '计数只算已装载的普通标志物，不含核心');
});

test('可消耗智力：2级起当前/上限、短休息与长休数据口径、精神力仍按智力上限', () => {
  const raw = {
    profile: { name: '智力池法师', cls: '魔法师', level: 2 },
    attributes: {
      intelligence: { talentItems: [{ name: '初始智力', value: 20, fixed: true }], extraItems: [] },
      willpower: { talentItems: [{ name: '初始意志', value: 10, fixed: true }], extraItems: [{ name: '护符', value: 5 }] },
    },
  };
  const c = reconcileTalentGrowth(normalizeCharacter(raw));
  let d = computeDerived(c);
  assert.equal(d.attributes.intelligence.total, 20);
  assert.equal(d.attributes.intelligence.consumable, true);
  assert.equal(d.attributes.intelligence.current, 20);
  assert.deepEqual(d.intelligence, { enabled: true, max: 20, current: 20, spent: 0 });
  assert.equal(d.intelligence.max, 20);
  // 精神上限 = 意志属性×5 + 智力天赋×等级 + 智力属性(上限) = 75 + 40 + 20 = 135
  assert.equal(d.sp.talentPer, 20);
  assert.equal(d.sp.attrBonus, 20);
  assert.equal(d.sp.total, 135);
  const spBefore = d.sp.total;
  c.currentIntelligence = 17;
  d = computeDerived(c);
  assert.equal(d.intelligence.current, 17);
  assert.equal(d.intelligence.spent, 3);
  assert.equal(d.sp.total, spBefore, '消耗智力只改智力当前值；精神力上限仍按智力上限');
  assert.equal(d.sp.current, spBefore);
  // 当前智力上限由属性构成决定：上限提高时，已经消耗的数量保留
  c.attributes.intelligence.extraItems = [{ name: '智慧加护', value: 3 }];
  d = computeDerived(c);
  assert.equal(d.intelligence.max, 23);
  assert.equal(d.intelligence.current, 17);
  assert.equal(d.intelligence.spent, 6);
  assert.equal(d.sp.attrBonus, 23, '精神力的额外项取新的智力上限');
  assert.equal(d.sp.total, spBefore + 3);
  // 夹取
  c.currentIntelligence = 999; assert.equal(computeDerived(c).intelligence.current, 23);
  c.currentIntelligence = -5; assert.equal(computeDerived(c).intelligence.current, 0);
  // 非魔法师、魔法师1级：仍为固定值
  const low = createBlankCharacter('1级法师'); low.profile.cls = '魔法师'; low.profile.level = 1; low.currentIntelligence = 1;
  const lowD = computeDerived(low);
  assert.equal(lowD.intelligence.enabled, false); assert.equal(lowD.intelligence.current, lowD.intelligence.max); assert.equal(lowD.intelligence.spent, 0);
  assert.equal(lowD.attributes.intelligence.consumable, false);
  const tech = createBlankCharacter('科技'); tech.profile.cls = '科技战士'; tech.profile.level = 4; tech.currentIntelligence = 1;
  assert.equal(computeDerived(tech).intelligence.enabled, false);
  assert.equal(computeDerived(tech).intelligence.current, computeDerived(tech).intelligence.max);
});

test('标志物额外法术统一迁入 skills 且不占法术位；核心始终计入，普通标志物卸下后不计入', () => {
  const raw = createBlankCharacter('法术来源');
  raw.profile.cls = '魔法师'; raw.profile.level = 2; raw.skillSettings.magicBonus = 0;
  raw.skills = [
    { id: 's1', name: '已装配魔法', professionCode: 'mofa', equipped: true, fields: {} },
    { id: 's2', name: '未装配魔法', professionCode: 'mofa', equipped: false, fields: {} },
  ];
  raw.skillSettings.magicBaseSpells = [{ id: 'g_base', source: 'custom', name: '底盘法术', fields: {} }];
  raw.skillSettings.magicCore = { id: 'core', name: '核心', equipped: true, addedSpells: [{ id: 'g_core', name: '核心法术', fields: {} }], enhancements: [] };
  raw.skillSettings.magicMarkers = [
    { id: 'm_on', name: '已装铁球', equipped: true, addedSpells: [{ id: 'g1', name: '铁球落地', fields: {} }, { id: 'g2', name: '以假乱真', fields: {} }], enhancements: [{ id: 'e1', kind: 'tag', target: '重力', effect: '难度-5' }] },
    { id: 'm_off', name: '未装铁剑', equipped: false, addedSpells: [{ id: 'g3', name: '剑锋僵持', fields: {} }], enhancements: [{ id: 'e2', kind: 'tag', target: '剑', effect: '视同专精' }] },
  ];
  const c = normalizeCharacter(raw);
  assert.deepEqual(c.skillSettings.magicBaseSpells, []);
  assert.deepEqual(c.skillSettings.magicCore.addedSpells, []);
  assert.ok(c.skillSettings.magicMarkers.every(marker => marker.addedSpells.length === 0));
  // 所有给予法术迁入 c.skills 并携带 grantedBy
  assert.deepEqual(
    c.skills.filter(skill => skill.grantedBy).map(skill => [skill.id, skill.grantedBy.kind]),
    [['g_base', 'base'], ['g_core', 'core'], ['g1', 'marker'], ['g2', 'marker'], ['g3', 'marker']],
  );
  assert.equal(equipCapacity(c, 'mofa'), 2);
  assert.equal(countEquipped(c, 'mofa'), 1, '装备能力仍只计普通技能表的已装配魔法，绑定法术不占法术位');
  let active = activeGrantedSpells(c);
  assert.deepEqual(active.map(item => item.name), ['底盘法术', '核心法术', '铁球落地', '以假乱真']);
  assert.deepEqual(active.map(item => item.grantedBy.kind), ['base', 'core', 'marker', 'marker']);
  assert.equal(active.some(item => item.name === '剑锋僵持'), false, '未装载标志物提供的法术不在当前可用列表');
  // equipped 仅控制置顶：绑定到已装载标志物的法术取消置顶后仍然生效
  c.skills.find(skill => skill.id === 'g1').equipped = false;
  active = activeGrantedSpells(c);
  assert.ok(active.some(item => item.id === 'g1'), '已装载标志物的法术不因取消置顶而失效');
  // 卸载普通标志物后其给予法术不再生效（技能仍留在 skills 中）
  c.skillSettings.magicMarkers[0].equipped = false;
  assert.deepEqual(activeGrantedSpells(c).map(item => item.name), ['底盘法术', '核心法术']);
  assert.ok(c.skills.some(skill => skill.id === 'g1'), '卸载标志物不删除技能');
});

test('删除标志物/核心后规范化自动解绑：保留为普通未装配技能且不丢笔记', () => {
  const raw = {
    profile: { cls: '魔法师', level: 3 },
    skillSettings: {
      magicCore: { id: 'core_del', name: '核心', equipped: true, addedSpells: [{ id: 'g_core_del', name: '核心法术', notes: '核心笔记' }], enhancements: [] },
      magicMarkers: [{ id: 'm_del', name: '将被删除的标志物', equipped: true, addedSpells: [{ id: 'g_marker_del', name: '标志物法术', notes: '重要笔记', fields: { '效果': '测试' } }], enhancements: [] }],
    },
  };
  const c = normalizeCharacter(raw);
  assert.deepEqual(c.skills.find(skill => skill.id === 'g_marker_del').grantedBy, { kind: 'marker', markerId: 'm_del' });
  assert.deepEqual(c.skills.find(skill => skill.id === 'g_core_del').grantedBy, { kind: 'core', markerId: 'core_del' });
  const removed = normalizeCharacter({
    ...c,
    skillSettings: { ...c.skillSettings, magicCore: null, magicMarkers: [] },
  });
  const markerSkill = removed.skills.find(skill => skill.id === 'g_marker_del');
  assert.ok(markerSkill, '删除标志物绝不丢失技能');
  assert.equal('grantedBy' in markerSkill, false, '自动解除绑定');
  assert.equal(markerSkill.equipped, false, '自动取消装配');
  assert.equal(markerSkill.notes, '重要笔记', '笔记保留');
  assert.equal(markerSkill.fields['效果'], '测试', '自定义字段保留');
  const coreSkill = removed.skills.find(skill => skill.id === 'g_core_del');
  assert.ok(coreSkill);
  assert.equal('grantedBy' in coreSkill, false);
  assert.equal(coreSkill.equipped, false);
  assert.equal(coreSkill.notes, '核心笔记');
  assert.deepEqual(normalizeCharacter(removed), removed, '解绑后幂等');
});

test('normalizeGrantedBy 与 resolveGrantedOwner：合法形态、归属名称与装载状态', () => {
  assert.deepEqual(normalizeGrantedBy({ kind: 'base' }), { kind: 'base' });
  assert.deepEqual(normalizeGrantedBy({ kind: 'core', markerId: ' c1 ' }), { kind: 'core', markerId: 'c1' });
  assert.deepEqual(normalizeGrantedBy({ kind: 'marker', markerId: 'm1' }), { kind: 'marker', markerId: 'm1' });
  assert.equal(normalizeGrantedBy({ kind: 'marker' }), null);
  assert.equal(normalizeGrantedBy({ kind: 'other' }), null);
  assert.equal(normalizeGrantedBy(null), null);
  const character = {
    skillSettings: {
      magicCore: { id: 'c1', name: '', equipped: true },
      magicMarkers: [
        { id: 'm1', name: '铁球', equipped: true },
        { id: 'm2', name: '', equipped: false },
      ],
    },
  };
  assert.deepEqual(resolveGrantedOwner(character, { grantedBy: { kind: 'base' } }), { kind: 'base', markerId: '', name: '法术基盘底板', active: true });
  assert.deepEqual(resolveGrantedOwner(character, { grantedBy: { kind: 'core', markerId: 'c1' } }), { kind: 'core', markerId: 'c1', name: '核心标志物', active: true });
  assert.deepEqual(resolveGrantedOwner(character, { grantedBy: { kind: 'marker', markerId: 'm1' } }), { kind: 'marker', markerId: 'm1', name: '铁球', active: true });
  assert.deepEqual(resolveGrantedOwner(character, { grantedBy: { kind: 'marker', markerId: 'm2' } }), { kind: 'marker', markerId: 'm2', name: '未命名标志物', active: false });
  assert.equal(resolveGrantedOwner(character, { grantedBy: { kind: 'marker', markerId: 'nope' } }), null);
  assert.equal(resolveGrantedOwner({ skillSettings: {} }, { grantedBy: { kind: 'core', markerId: 'c1' } }), null);
  assert.equal(resolveGrantedOwner(character, {}), null);
});

test('API：智力当前值与标志物数据落库往返，派生与技能装配互不干扰', async t => {
  const app = await startServer();
  t.after(() => app.close());
  const base = app.base;
  const raw = {
    profile: { name: '法术基盘测试师', cls: '魔法师', level: 4, subclass: '信仰学派' },
    attributes: {
      intelligence: { talentItems: [{ name: '初始智力', value: 23, fixed: true }], extraItems: [{ name: '旧卡迁移', value: 20 }] },
      willpower: { talentItems: [{ name: '初始意志', value: 10, fixed: true }], extraItems: [] },
      constitution: { talentItems: [{ name: '初始体质', value: 10, fixed: true }], extraItems: [] },
    },
    skillSettings: {
      magicBase: 'grimoire', magicBonus: 6,
      magicCore: { id: 'core_mage', name: '故事笔记本', equipped: true, addedSpells: [{ name: '身披角色', fields: grantFields('身披角色', '解构、艺术', 'cos术的上位魔法') }] },
      magicMarkers: [
        {
          id: 'marker_iron', name: '两枚铁球', quality: '蓝', equipped: true,
          addedSpells: [
            { id: 'grant_official', source: 'official', officialSkillId: byName('火球术').id, name: '火球术', fields: byName('火球术').fields },
            { id: 'grant_own', source: 'custom', name: '铁球落地', fields: grantFields('铁球落地', '解构、民俗', '落下 1d100 与 1d10 的物理伤害') },
          ],
          enhancements: [
            { id: 'enh_gravity', kind: 'tag', target: '重力', effect: '释放重力相关的魔法时难度 -5' },
            { id: 'enh_ball', kind: 'casting', target: '任意有明确弹道且视觉效果为球体的法术', effect: '额外生成一个 10% 效果的小型法球自动打击同一目标' },
          ],
        },
      ],
    },
  };
  const mage = await createCharacter(base, raw);
  let derived = (await call(base, 'GET', `/api/v1/characters/${mage.id}/derived`)).json.derived;
  assert.equal(derived.intelligence.enabled, true);
  assert.equal(derived.intelligence.current, derived.intelligence.max);
  assert.equal(derived.attributes.intelligence.total, 43);
  assert.equal(equipCapacity(mage, 'mofa'), 10, '等级4 + 手填加值6 = 10 个法术位');

  // 标志物已赋予《火球术》，再通过官方目录接口加入同一官方技能时不重复创建（返回 200）；加入其他两项官方法术正常创建并自动装配，不占标志物外额外槽位。
  const dupFireball = await call(base, 'POST', `/api/v1/characters/${mage.id}/skills/official`, { officialSkillId: byName('火球术').id });
  assert.equal(dupFireball.status, 200, '标志物已赋予的同一官方技能直接去重命中，不再重复创建副本');
  for (const name of ['魔法护盾', '连锁闪电']) {
    const added = await call(base, 'POST', `/api/v1/characters/${mage.id}/skills/official`, { officialSkillId: byName(name).id });
    assert.equal(added.status, 201);
    assert.equal(added.json.skill.equipped, true);
  }
  let state = (await call(base, 'GET', `/api/v1/characters/${mage.id}`)).json;
  assert.equal(state.character.skills.length, 5, '3 条旧给予法术 + 2 条新加官方法术都在同一 skills 列表（火球术不重复）');
  assert.equal(state.character.skillSettings.magicMarkers[0].addedSpells.length, 0, '旧 addedSpells 已迁空');
  assert.equal(state.character.skillSettings.magicCore.addedSpells.length, 0, '核心旧 addedSpells 已迁空');
  const migratedOfficial = state.character.skills.find(skill => skill.id === 'grant_official');
  assert.ok(migratedOfficial);
  assert.equal(migratedOfficial.officialSkillId, byName('火球术').id);
  assert.deepEqual(migratedOfficial.grantedBy, { kind: 'marker', markerId: 'marker_iron' });
  assert.ok(state.character.skills.find(skill => skill.id === 'grant_own'));
  assert.equal(state.character.skills.filter(skill => skill.name === '火球术').length, 1, '同一官方技能在统一 skills 列表中不重复');
  assert.deepEqual(state.character.skills.find(skill => skill.name === '身披角色').grantedBy, { kind: 'core', markerId: 'core_mage' });
  assert.equal(countEquipped(state.character, 'mofa'), 2, '绑定标志物/核心的技能不占法术位，仅计 2 条普通装配法术');
  assert.equal(equipCapacity(state.character, 'mofa'), 10);

  // 消耗 5 点智力：仅智力自身当前值变化；未消耗的精神力仍满值，精神力上限仍看智力上限。
  state.character.currentIntelligence = derived.intelligence.max - 5;
  let saved = await call(base, 'PUT', `/api/v1/characters/${mage.id}`, { character: state.character, baseRevision: state.revision });
  assert.equal(saved.status, 200, JSON.stringify(saved.json));
  derived = (await call(base, 'GET', `/api/v1/characters/${mage.id}/derived`)).json.derived;
  assert.equal(derived.intelligence.current, 38);
  assert.equal(derived.intelligence.max, 43);
  assert.equal(derived.intelligence.spent, 5);
  assert.equal(derived.sp.attrBonus, 43);
  const spTotalWithSpentInt = derived.sp.total;
  assert.equal(derived.sp.current, derived.sp.total);
  state = (await call(base, 'GET', `/api/v1/characters/${mage.id}`)).json;
  assert.equal(state.character.currentIntelligence, 38, '当前智力写入数据库并可在 GET 读回');
  assert.equal(state.character.currentSp, null, '这里只调整了智力，不写回或消耗精神力');

  // 愿意的话可在整卡 PUT 中直接把当前智力改回满（null），精神力上限不因这次操作改变。
  state.character.currentIntelligence = null;
  saved = await call(base, 'PUT', `/api/v1/characters/${mage.id}`, { character: state.character, baseRevision: state.revision });
  assert.equal(saved.status, 200);
  derived = (await call(base, 'GET', `/api/v1/characters/${mage.id}/derived`)).json.derived;
  assert.equal(derived.intelligence.current, 43);
  assert.equal(derived.intelligence.spent, 0);
  assert.equal(derived.sp.total, spTotalWithSpentInt);
  assert.equal(saved.json.character.skillSettings.magicBonus, 6, '手填加值持久化');
  assert.equal(saved.json.character.skillSettings.magicCore.name, '故事笔记本');
  assert.equal(saved.json.character.skillSettings.magicMarkers[0].enhancements.length, 2);
});

test('技能原文解析：官方 35 条魔法与个人记录变体（施法难度/施放难度/PS/相关法术）', () => {
  assert.equal(mageSkills.length, 35);
  for (const skill of mageSkills) {
    const parsed = magicTools.parseMageSpellText(skill.rawText || skill.fields['原始文本（复制用）']);
    assert.equal(parsed.name, skill.name, '官方名称解析：' + skill.name);
    assert.ok(parsed.fields['特征'], skill.name + ' 应识别特征');
    assert.ok(parsed.fields['施法时间'], skill.name + ' 应识别施法时间');
    assert.ok(parsed.fields['释放难度'], skill.name + ' 应识别释放难度（含施法难度/施放难度别名）');
    assert.ok(parsed.fields['持续时间'], skill.name + ' 应识别持续时间');
    assert.ok(parsed.fields['效果'], skill.name + ' 应识别效果正文');
    assert.ok(Object.keys(parsed.fields).every(key => magicTools.MAGE_FIELD_KEYS.includes(key)));
  }
  const sample = magicTools.parseMageSpellText([
    '【苍蓝圣诞的静谧】',
    '信仰、解构、现代、圣诞、静谧、寒冰、静止',
    '施法时间：1 附带动作',
    '施法距离：60米内任意可见空点',
    '其他条件：无',
    '施法难度：195',
    '持续时间：3 回合',
    '效果：你在目标点展开半径 5 米的“苍蓝雪景”。',
    '对抗失败者陷入“凝滞”状态，反应动作数减半。',
    '备注：仅作原文记录。',
  ].join('\n'));
  assert.equal(sample.name, '苍蓝圣诞的静谧');
  assert.equal(sample.fields['特征'], '信仰、解构、现代、圣诞、静谧、寒冰、静止');
  assert.equal(sample.fields['施法时间'], '1 附带动作');
  assert.equal(sample.fields['施法距离'], '60米内任意可见空点');
  assert.equal(sample.fields['释放难度'], '195', '原文「施法难度」归入释放难度');
  assert.equal(sample.fields['持续时间'], '3 回合');
  assert.match(sample.fields['效果'], /苍蓝雪景[\s\S]*凝滞/);
  assert.equal(sample.fields['相关法术&备注'], '仅作原文记录。');
  assert.deepEqual(sample.warnings, []);

  const custom = magicTools.parseMageSpellText([
    '身披角色（变身cos术）',
    '解构、艺术、模仿、表演、幻想',
    '施法时间：1完整回合',
    '施法距离：自身',
    '前提条件：精神力消耗，仪式',
    '施放难度：20',
    '持续时间：不定',
    'cos术的上位魔法，直接使用精神力临时编制衣物装饰，不再需要额外准备。',
    '保持cos状态将每分钟消耗10点精神力。',
    'ps：其实这就是普通的变身cos术。',
  ].join('\n'));
  assert.equal(custom.name, '身披角色（变身cos术）');
  assert.equal(custom.fields['其他条件'], '精神力消耗，仪式', '前提条件兼容为其他条件');
  assert.equal(custom.fields['释放难度'], '20', '施放难度兼容为释放难度');
  assert.match(custom.fields['效果'], /cos术的上位魔法/);
  assert.equal(custom.fields['相关法术&备注'], '其实这就是普通的变身cos术。');

  const related = magicTools.parseMageSpellText('【火球术】\n传承、元素、信仰\n施法时间：1动作\n施法距离：100米\n其他条件：无\n释放难度：22\n持续时间：立即\n从手中凝聚火光，造成8d6火焰伤害。\n〖相关法术〗：\n「水球术」造成同样的伤害并把燃烧改为对应属性。');
  assert.equal(related.fields['释放难度'], '22');
  assert.match(related.fields['效果'], /8d6/);
  assert.match(related.fields['相关法术&备注'], /水球术/);

  const fieldOnly = magicTools.parseMageSpellText('必定消耗自身至少1点智力。\n对敌人造成随机1-10点精神伤害。');
  assert.equal(fieldOnly.name, '');
  assert.match(fieldOnly.fields['效果'], /必定消耗/);
  assert.ok(fieldOnly.warnings.some(text => text.includes('技能名称')));
  const empty = magicTools.parseMageSpellText('   \n ');
  assert.equal(empty.name, '');
  assert.ok(empty.warnings.length);
});

test('标志物原文解析：简介与分条效果分开，兼容无编号旧卡、多标志物与学员自选类型', () => {
  const standard = magicTools.parseMarkerText([
    '【苍蓝雪景球】', '品质：紫', '类型：标志物', '简介： 一只装着冬日小镇的雪景球。摇晃它时雪花悬停。', '放置效果：',
    '1. 向你的法术列表中添加【苍蓝圣诞的静谧】。', '2. 【此地静谧祥和】：位于领域内的单位额外行动时受到冰霜伤害，', '   并使该动作判定出目下降。', '3. 【第二效果】：每回合限一次，可额外展开一层雪景。',
    '', '“真好看啊。”——某人的感想', '',
  ].join('\n'));
  assert.equal(standard.markers.length, 1);
  const m = standard.markers[0];
  assert.equal(m.name, '苍蓝雪景球');
  assert.equal(m.quality, '紫');
  assert.equal(m.description, '一只装着冬日小镇的雪景球。摇晃它时雪花悬停。');
  assert.equal(m.effects.length, 3, '编号分条并保留跨行续写，不带末尾感想');
  assert.equal(m.effects[0].text, '向你的法术列表中添加【苍蓝圣诞的静谧】。');
  assert.match(m.effects[1].text, /并使该动作判定出目下降。$/);
  assert.match(m.effects[2].text, /^【第二效果】/);
  assert.ok(m.effects.every(effect => effect.kind === '' && effect.target === '' && effect.id), '解析后等待玩家自己为每条选择类型');
  assert.ok(m.effects.every(effect => !effect.text.startsWith('1.')));
  assert.deepEqual(m.warnings, []);

  const personal = magicTools.parseMarkerText([
    '《一直在用的故事笔记本》', '类型：标志物', '简介：', '一本写到哪儿算哪儿的普通笔记本。外观已经磨旧了。', '放置后，向你的法术列表里添加【身披角色】。',
    '你施法身披角色的速度加快，不再需要仪式。', '', '', '身披角色（变身cos术）', '解构、艺术、模仿、表演、幻想', '施法时间：1完整回合', '施法距离：自身', '效果：这不是标志物效果，不应混入。', '',
  ].join('\n'));
  const old = personal.markers[0];
  assert.equal(old.name, '一直在用的故事笔记本');
  assert.match(old.description, /普通笔记本/);
  assert.deepEqual(old.effects.map(effect => effect.text), ['放置后，向你的法术列表里添加【身披角色】。', '你施法身披角色的速度加快，不再需要仪式。']);
  assert.ok(old.effects.every(effect => !effect.text.includes('施法时间')));

  const unlabelled = magicTools.parseMarkerText(['【破旧铁剑】', '类型：标志物', '一把破破烂烂的铁剑，曾经陪同勇者冒险。', '经过标志化物处理成为标志物。', '放置后，向你的法术列表里添加【剑锋僵持】。', '你施法带有【剑】词条的法术时，视为拥有【剑】类武器专精。', '', '剑锋僵持', '解构、艺术、戏剧性、剑', '施法时间：1反应动作', '施法难度：45'].join('\n')).markers[0];
  assert.equal(unlabelled.name, '破旧铁剑');
  assert.equal(unlabelled.description.split('\n').length, 2, '无「简介：」标签时仍把放置前的句子放入简介');
  assert.deepEqual(unlabelled.effects.map(effect => effect.text), ['放置后，向你的法术列表里添加【剑锋僵持】。', '你施法带有【剑】词条的法术时，视为拥有【剑】类武器专精。']);
  assert.ok(unlabelled.effects.every(effect => !effect.text.includes('施法难度')));

  const multi = magicTools.parseMarkerText(['品质：紫', '类型：标志物（一名角色的特殊组件）', '简介： 一个系着金丝带的红礼盒。', '放置效果：', '向你的法术列表中添加【赤红赠礼】。', '【盛情难却】：治疗时额外附带护盾。', '', '品质：蓝', '类型：标志物', '简介： 一本十二月挂历。', '放置效果：', '向你的法术列表中添加【圣诞老人没来】。', '【划掉的二十五号】：改变施法形式。'].join('\n'));
  assert.equal(multi.markers.length, 2);
  assert.deepEqual(multi.markers.map(item => item.quality), ['紫', '蓝'], '无标题的多个标志物也各自解析');
  assert.deepEqual(multi.markers.map(item => item.effects.length), [2, 2]);
  assert.ok(multi.markers.every(item => item.name === '' && item.warnings.some(warning => warning.includes('名称'))));
  assert.ok(multi.markers.every(item => item.effects.every(effect => effect.kind === '')));

  const empty = magicTools.parseMarkerText('   \n ');
  assert.equal(empty.markers.length, 0);
  assert.ok(empty.warnings.length);
});

test('标志物三类效果匹配与短休恢复：特征与名称统一检索、施法效果只提醒', () => {
  const tag = { id: 'a', kind: 'feature', target: '圣诞、寒冰', effect: '难度-25' };
  const named = { id: 'b', kind: 'feature', target: '【亿万心愿的平安夜】、身披角色', effect: '施法时间改变' };
  const casting = { id: 'c', kind: 'casting', target: '球体法术', effect: '小型法球' };
  const grant = { id: 'd', kind: 'grant', target: '', effect: '向你的法术列表添加【身披角色】' };
  const christmas = { name: '亿万心愿的平安夜', fields: { '特征': '信仰、解构、现代、圣诞、领域、心灵' } };
  const fire = { name: '火球术', fields: { '特征': '传承、元素、信仰' } };
  const cos = { name: '身披角色（角色降临术）', fields: { '特征': '解构、艺术' } };
  assert.equal(magicTools.enhancementMatchesSpell(tag, christmas), true);
  assert.equal(magicTools.enhancementMatchesSpell(tag, fire), false);
  assert.equal(magicTools.enhancementMatchesSpell(named, christmas), true, '忽略书名/技能括号');
  assert.equal(magicTools.enhancementMatchesSpell(named, cos), true, '带别名括号仍匹配主语');
  assert.equal(magicTools.enhancementMatchesSpell(named, fire), false);
  assert.equal(magicTools.enhancementMatchesSpell(tag, cos), false);
  assert.equal(magicTools.enhancementMatchesSpell(tag, { name: '圣诞雪景球', fields: { '特征': '解构' } }), true, '检索特征时同时检索法术名称');
  assert.equal(magicTools.enhancementMatchesSpell(named, { name: '亿万心愿的平安夜（零点版）', fields: { '特征': '信仰' } }), true, '指定法术只是名称检索的特例');
  assert.equal(magicTools.enhancementMatchesSpell(casting, fire), false, '影响施法本身的效果由界面直接显示在所有法术旁');
  assert.equal(magicTools.enhancementMatchesSpell(grant, cos), false, '给魔法的效果只显示在被给予的法术上，不当作强化匹配');
  assert.equal(magicTools.enhancementMatchesSpell({ kind: 'feature', target: '', effect: 'x' }, christmas), false);
  assert.equal(magicTools.normalizeEnhancementKind('tag'), 'feature', '旧 tag 记录迁移为统一特征类型');
  assert.equal(magicTools.normalizeEnhancementKind('spell'), 'feature', '旧 spell 记录迁移为特征＋名称检索');
  assert.equal(magicTools.normalizeEnhancementKind('casting'), 'casting');
  assert.equal(magicTools.normalizeEnhancementKind('not-real'), '', '未分类不猜类别');
  assert.equal(magicTools.normalizeSpellName('〖铁球落地〗'), '铁球落地');
  assert.equal(magicTools.recoverConsumedHalf(10, 15), 12.5);
  assert.equal(magicTools.recoverConsumedHalf(7, 20), 13.5);
  assert.equal(magicTools.recoverConsumedHalf(20, 20), 20);
  assert.equal(magicTools.recoverConsumedHalf(0, 20), 10);
  assert.equal(magicTools.recoverConsumedHalf(30, 20), 20);
});
