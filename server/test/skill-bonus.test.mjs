import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openStore } from '../src/store.mjs';
import { createApp } from '../src/app.mjs';
import { normalizeCharacter, normalizeSkill } from '../src/character-model.mjs';
import { computeDerived, ATTR_DEFS } from '../src/rules.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const snapshotPath = path.resolve(here, '..', 'data', 'official-skills.snapshot.json');
const indexPath = path.resolve(here, '..', '..', 'index.html');
const snapshot = JSON.parse(fs.readFileSync(snapshotPath, 'utf8'));
const byName = name => snapshot.skills.find(skill => skill.name === name);
const attr = value => Object.fromEntries(ATTR_DEFS.map(def => [def.key, { talentItems: [{ name: '测试属性', value, fixed: true }], extraItems: [] }]));

function character(cls, level, skills = [], extra = {}) {
  return normalizeCharacter({ profile: { name: cls + '测试', cls, level }, attributes: attr(10), skills, ...extra });
}

function skillOf(name, id, extra = {}) {
  const official = byName(name);
  return { id, name: official.name, professionCode: official.professionCode, fields: official.fields, equipped: true, ...extra };
}

const bonusKey = (skill, targetLabel, formula) => skillToolsKey(skill, targetLabel, formula);
function skillToolsKey(skill, targetLabel, formula) {
  const row = resolve(skill).bonuses.find(item => item.targetLabel === targetLabel && item.formula === formula);
  assert.ok(row, `${skill.name} 应识别出 ${targetLabel} += ${formula}`);
  return row.key;
}

import skillTools from '../../src/skill-tools.js';
import { SKILL_PROFESSIONS } from '../src/skill-schema.mjs';
function resolve(skill) {
  return skillTools.resolveSkillEffects(skill, SKILL_PROFESSIONS, {});
}

test('属性加成自动应用：被动且无条件的自身提升进入派生，取消装配、非本职或关掉开关后消失', () => {
  const light = skillOf('轻功', 's_light');
  const hard = skillOf('硬功', 's_hard');
  const c = character('武者', 5, [light, hard]);
  let d = computeDerived(c);
  assert.equal(d.attributes.agility.total, 40, '敏捷 10 + 明劲（Lv.5²）25 + 轻功 5');
  assert.equal(d.attributes.agility.skillBonus, 5);
  assert.equal(d.attributes.strength.total, 35, '基础天赋 10 + 明劲（Lv.5²）25');
  assert.deepEqual(d.specials.armor, { label: '护甲', total: 10, skillBonus: 5 }, '明劲护甲 5 + 硬功护甲 5');
  assert.deepEqual(d.skillBonuses.rows.map(row => [row.skillName, row.targetLabel, row.formula]), [['轻功', '敏捷', '等级'], ['硬功', '护甲', '等级']]);
  const entry = d.formulas.entries.find(item => item.path === 'skillBonuses.attr.agility.0');
  assert.equal(entry.status, 'live');
  assert.equal(entry.value, 5);

  c.skills[0].equipped = false;
  d = computeDerived(c);
  assert.equal(d.attributes.agility.total, 35, '未装配的轻功不加成，明劲 25 仍生效');
  assert.equal(d.specials.armor.total, 10, '另一项硬功与明劲护甲仍同时生效');
  c.skills[0].equipped = true;

  c.skills[0].bonusEnabled = false;
  d = computeDerived(c);
  assert.equal(d.attributes.agility.total, 35, '技能总开关关掉后轻功不加成，明劲仍生效');
  c.skills[0].bonusEnabled = true;

  const other = character('异能者', 5, [skillOf('轻功', 's_light')]);
  assert.equal(computeDerived(other).attributes.agility.total, 10, '非本职技能不加成');

  const key = bonusKey(light, '敏捷', '等级');
  c.skills[0].effectOverrides = { [key]: { formula: '等级*2' } };
  d = computeDerived(c);
  assert.equal(d.attributes.agility.total, 45, '明劲 25 + 玩家改的等级*2=10，合计 45');
  c.skills[0].effectOverrides = { [key]: { enabled: false } };
  d = computeDerived(c);
  assert.equal(d.attributes.agility.total, 35, '单条加成可以单独关掉，明劲仍生效');
});

test('气的技能加成：练气法自动识别为气上限 +1 并计入武者气上限，取消装配/关闭开关后失效，气质不被误认', () => {
  const lianqi = skillOf('练气法', 's_lianqi');
  const resolved = resolve(lianqi);
  const qiRow = resolved.bonuses.find(item => item.target === 'qi.max');
  assert.ok(qiRow, '练气法被动「增加1点气上限」应自动识别出气上限加成');
  assert.equal(qiRow.targetLabel, '气上限');
  assert.equal(qiRow.formula, '1');
  assert.equal(qiRow.enabled, true, '被动且无条件的加成默认生效');
  assert.equal(qiRow.confidence, 'high', '高置信度自动识别，无需玩家手动开启');

  const c = character('武者', 3, [lianqi]);
  let d = computeDerived(c);
  assert.equal(d.qi.base, 3, 'Lv.3 武者基础上限等于等级');
  assert.equal(d.qi.skillBonus, 1, '练气法提供 +1 气上限');
  assert.equal(d.qi.max, 4);
  assert.equal(d.qi.current, 4, '未消耗时当前气跟随加成后的上限');
  assert.equal(d.skillBonuses.qi, 1);
  assert.ok(d.skillBonuses.rows.some(row => row.target === 'qi.max' && row.targetLabel === '气上限' && row.skillName === '练气法'), '技能加成行记录气上限来源');

  c.skills[0].equipped = false;
  d = computeDerived(c);
  assert.equal(d.qi.skillBonus, 0, '取消装配后练气法不生效');
  assert.equal(d.qi.max, 3);
  assert.equal(d.qi.current, 3);
  c.skills[0].equipped = true;

  c.skills[0].bonusEnabled = false;
  d = computeDerived(c);
  assert.equal(d.qi.skillBonus, 0, '关闭技能加成总开关后练气法不生效');
  assert.equal(d.qi.max, 3);
  assert.equal(d.qi.current, 3);

  // 「气质+5」含“气”字，但目标是气质属性，绝不误识别成气上限。
  const bianrong = skillOf('变容', 's_bianrong');
  const temperamentResolved = resolve(bianrong);
  assert.equal(temperamentResolved.bonuses.some(item => item.target === 'qi.max'), false, '气质加成不得识别为气上限');
  const temperamentRow = temperamentResolved.bonuses.find(item => item.target === 'attr.temperament');
  assert.ok(temperamentRow, '变容「气质+5」应识别为气质属性加成');
  assert.equal(temperamentRow.targetLabel, '气质');
  assert.equal(temperamentRow.formula, '5');
  assert.equal(temperamentRow.enabled, true);

  const yineng = character('异能者', 3, [bianrong]);
  const yd = computeDerived(yineng);
  assert.equal(yd.qi.skillBonus, 0, '气质加成不影响气上限');
  assert.equal(yd.skillBonuses.qi, 0);
  assert.equal(yd.attributes.temperament.skillBonus, 5, '气质+5 进入气质属性的技能加成');
  assert.equal(yd.skillBonuses.attributes.temperament, 5);
});

test('候选默认不生效，开启后才生效；手动条目可以补上原文没写清的加成', () => {
  const fixed = skillOf('定身术', 's_fixed');
  const c = character('异能者', 6, [fixed, skillOf('屏障', 's_barrier'), skillOf('催眠', 's_hyp')]);
  let d = computeDerived(c);
  assert.equal(d.specials.hit.total, 0, '带限定词的命中 +10 只是候选');
  assert.equal(d.specials.resistance.total, 5, '屏障：获得 5 点抗性');
  assert.equal(d.specials.dr_mental.total, 10, '催眠：精神伤害减伤 +10');
  const key = bonusKey(fixed, '命中', '10');
  c.skills[0].effectOverrides = { [key]: { enabled: true } };
  d = computeDerived(c);
  assert.equal(d.specials.hit.total, 10);

  c.skills[0].manualEffects = [
    { id: 'm_hp', kind: 'bonus', target: 'hp.max', formula: '10', enabled: true, label: '奇遇奖励' },
    { id: 'm_con', kind: 'bonus', target: 'attr.constitution', formula: '2', enabled: true },
  ];
  d = computeDerived(c);
  // 异能者 6 级生命上限 = 体质×5 + 体质天赋×等级 = 50 + 60；体质 +2 再加 10；生命上限直接 +10。
  assert.equal(d.hp.total, 130);
  assert.equal(d.hp.skillBonus, 10);
  assert.equal(d.attributes.constitution.total, 12);
  assert.equal(d.skillBonuses.hp, 10);
  assert.ok(d.skillBonuses.rows.some(row => row.path === 'skillBonuses.hp.0' && row.skillName === '定身术'));
  c.skills[0].manualEffects[0].enabled = false;
  assert.equal(computeDerived(c).hp.total, 120, '手动条目也能单独关掉');
});

test('加成算式出错或循环：该行按 0 计并报告，不阻断角色保存', () => {
  const strong = skillOf('想象强壮', 's_strong');
  const c = character('异能者', 4, [strong]);
  const key = bonusKey(strong, '力量', '等级');
  assert.equal(computeDerived(c).attributes.strength.total, 14);
  c.skills[0].effectOverrides = { [key]: { formula: '力量*2' } };
  let d = computeDerived(c);
  assert.equal(d.attributes.strength.total, 10, '循环引用时这一行按 0 计');
  const cycle = d.formulas.issues.find(issue => issue.path === 'skillBonuses.attr.strength.0');
  assert.ok(cycle && cycle.code === 'cycle', '应报告循环引用');
  c.skills[0].effectOverrides = { [key]: { formula: '不存在的数值+1' } };
  d = computeDerived(c);
  assert.equal(d.attributes.strength.total, 10);
  assert.equal(d.skillBonuses.rows.length, 0, '无法解析的算式不进入派生');
  const normalized = normalizeCharacter(JSON.parse(JSON.stringify(c)));
  assert.equal(normalized.skills[0].effectOverrides[key].formula, '不存在的数值+1', '玩家的输入原样保留');
});

test('没有任何技能加成的角色：派生结果与旧版完全一致', () => {
  const c = character('武者', 3, []);
  const d = computeDerived(c);
  // 武者 Lv.3 起自动获得明劲：力/敏/体 +Lv²=9，护甲 +Lv=3，全能增伤 +Lv=3；这些是职业被动，不计入 skillBonus。
  assert.deepEqual(d.attributes.strength, { label: '力量', talent: 10, extra: 9, total: 19 });
  assert.deepEqual(d.specials.armor, { label: '护甲', total: 3 });
  assert.deepEqual(d.specials.db_all, { label: '全能增伤', total: 3 });
  assert.equal(d.specials.armor.skillBonus, undefined, '明劲护甲不是技能加成');
  assert.equal(d.specials.db_all.skillBonus, undefined, '明劲全能增伤不是技能加成');
  assert.deepEqual(d.skillBonuses.rows, []);
  assert.equal(d.skillBonuses.attributes.agility, 0);
  assert.equal(d.skillBonuses.attributes.strength, 0);
  assert.equal(d.skillBonuses.specials.armor, 0);
  assert.equal(d.skillBonuses.specials.db_all, 0);
  assert.equal(d.hp.skillBonus, 0);
  assert.equal(d.qi.skillBonus, 0);
  assert.equal(d.skillBonuses.qi, 0);
  const normalized = normalizeSkill({ id: 'plain', name: '普通技能', professionCode: 'wuzhe', fields: { '主动效果': '无' }, bonusEnabled: true, effectOverrides: {}, manualEffects: [] });
  assert.equal('bonusEnabled' in normalized, false);
  assert.equal('effectOverrides' in normalized, false);
  assert.equal('manualEffects' in normalized, false);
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
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch (error) { /* non-JSON */ }
  return { status: response.status, json };
}

test('API：官方技能加入后自动识别加成；修改随整卡保存，/derived 与网页口径一致，非法条目被丢弃', async t => {
  const app = await startServer();
  t.after(() => app.close());
  const base = app.base;
  const created = await call(base, 'POST', '/api/v1/characters', { character: { profile: { name: '加成测试', cls: '武者', level: 5 }, attributes: attr(10) } });
  assert.equal(created.status, 201);
  const id = created.json.character.id;
  const added = await call(base, 'POST', `/api/v1/characters/${id}/skills/official`, { officialSkillId: byName('轻功').id });
  assert.equal(added.status, 201);
  let derived = (await call(base, 'GET', `/api/v1/characters/${id}/derived`)).json.derived;
  assert.equal(derived.attributes.agility.total, 40, 'Lv.5 武者：敏捷 10 + 明劲 25 + 轻功 5');
  assert.equal(derived.attributes.agility.skillBonus, 5);
  assert.equal(derived.skillBonuses.rows.length, 1);
  assert.equal(derived.skillBonuses.rows[0].target, 'attr.agility');

  let state = (await call(base, 'GET', `/api/v1/characters/${id}`)).json;
  const key = derived.skillBonuses.rows[0].key;
  state.character.skills[0].effectOverrides = { [key]: { formula: '等级+2', enabled: true } };
  state.character.skills[0].manualEffects = [
    { id: 'm1', kind: 'bonus', target: 'special.armor', formula: '3', enabled: true },
    { id: 'm2', kind: 'bonus', target: 'attr.nope', formula: '3' },
  ];
  const saved = await call(base, 'PUT', `/api/v1/characters/${id}`, { character: state.character, baseRevision: state.revision });
  assert.equal(saved.status, 200, JSON.stringify(saved.json));
  assert.deepEqual(saved.json.character.skills[0].effectOverrides, { [key]: { formula: '等级+2', enabled: true } });
  assert.deepEqual(saved.json.character.skills[0].manualEffects.map(row => row.id), ['m1'], '非法目标的手动条目被丢弃');
  derived = (await call(base, 'GET', `/api/v1/characters/${id}/derived`)).json.derived;
  assert.equal(derived.attributes.agility.total, 42, '明劲 25 + 轻功算式 等级+2（Lv.5 → 7）+ 基础 10');
  assert.equal(derived.specials.armor.total, 8, '明劲护甲 5 + 手动护甲 3');

  state = (await call(base, 'GET', `/api/v1/characters/${id}`)).json;
  state.character.skills[0].bonusEnabled = false;
  const savedOff = await call(base, 'PUT', `/api/v1/characters/${id}`, { character: state.character, baseRevision: state.revision });
  assert.equal(savedOff.json.character.skills[0].bonusEnabled, false);
  derived = (await call(base, 'GET', `/api/v1/characters/${id}/derived`)).json.derived;
  assert.equal(derived.attributes.agility.total, 35, '关闭技能加成只去掉轻功，明劲 25 仍在');
  assert.equal(derived.specials.armor.total, 5, '关闭技能加成只去掉手动护甲 3，明劲护甲 5 仍在');
});

test('标志物给予的法术：旧 addedSpells 迁入 c.skills 后按装载/总开关/删除解绑参与派生', () => {
  const spellPreview = { id: 'grant_str', name: '巨力法术', professionCode: 'mofa', fields: { '特征': '元素', '效果': '你的力量+2。' } };
  const autoKey = skillToolsKey(spellPreview, '力量', '2');
  const raw = {
    profile: { name: '标志物法术加成', cls: '魔法师', level: 3 },
    attributes: attr(10),
    skillSettings: {
      magicMarkers: [{
        id: 'm_power', name: '力量标志物', equipped: true,
        addedSpells: [{
          id: 'grant_str', source: 'custom', name: '巨力法术',
          notes: '旧的施法笔记',
          fields: { '特征': '元素', '效果': '你的力量+2。' },
          effectOverrides: { [autoKey]: { enabled: true } },
          manualEffects: [{ id: 'm_str', kind: 'bonus', target: 'attr.strength', formula: '3', enabled: true }],
        }],
        enhancements: [],
      }],
    },
  };
  const c = normalizeCharacter(raw);
  assert.equal(c.skillSettings.magicMarkers[0].addedSpells.length, 0, '旧 addedSpells 已迁空');
  const grant = c.skills.find(skill => skill.id === 'grant_str');
  assert.ok(grant, '旧 addedSpells 已迁入 c.skills');
  assert.deepEqual(grant.grantedBy, { kind: 'marker', markerId: 'm_power' });
  assert.equal(grant.professionCode, 'mofa');
  assert.equal(grant.notes, '旧的施法笔记');
  assert.equal('source' in grant, false);
  assert.deepEqual(grant.effectOverrides, { [autoKey]: { enabled: true } }, '额外法术保留 effectOverrides');
  assert.deepEqual(grant.manualEffects.map(row => row.id), ['m_str'], '额外法术保留 manualEffects');

  let d = computeDerived(c);
  assert.equal(d.attributes.strength.total, 15, '基础 10 + 法术文本自动识别 2 + 自填 3');
  assert.equal(d.attributes.strength.skillBonus, 5);
  const rows = d.skillBonuses.rows.filter(row => row.skillId === 'grant_str');
  assert.equal(rows.length, 2, '标志物给予法术的加成行进入派生明细');
  assert.ok(rows.every(row => row.skillName === '巨力法术'));
  assert.deepEqual(rows.map(row => row.origin).sort(), ['edited', 'manual']);

  c.skillSettings.magicMarkers[0].equipped = false;
  d = computeDerived(c);
  assert.equal(d.attributes.strength.total, 10, '卸载标志物后加成自动消失');
  assert.equal(d.skillBonuses.rows.some(row => row.skillId === 'grant_str'), false);
  assert.ok(c.skills.some(skill => skill.id === 'grant_str'), '卸载只影响生效，不删除技能');

  c.skillSettings.magicMarkers[0].equipped = true;
  // equipped 只控制置顶：取消置顶不影响已装载标志物绑定法术的生效
  grant.equipped = false;
  d = computeDerived(c);
  assert.equal(d.attributes.strength.total, 15, '绑定法术的生效由标志物装载状态决定，不受 equipped 影响');
  grant.equipped = true;

  grant.bonusEnabled = false;
  d = computeDerived(c);
  assert.equal(d.attributes.strength.total, 10, '关闭额外法术总开关后加成失效');
  assert.equal(d.skillBonuses.rows.some(row => row.skillId === 'grant_str'), false);

  const normalizedOff = normalizeCharacter(c);
  assert.equal(
    normalizedOff.skills.find(skill => skill.id === 'grant_str').bonusEnabled,
    false,
    '额外法术总开关被规范化保留',
  );
  assert.equal(computeDerived(normalizedOff).attributes.strength.total, 10);

  // 删除标志物后规范化自动解绑：技能保留为普通未装配技能，笔记不丢，加成失效
  const removed = normalizeCharacter({
    ...c,
    skillSettings: { ...c.skillSettings, magicMarkers: [] },
  });
  const orphan = removed.skills.find(skill => skill.id === 'grant_str');
  assert.ok(orphan, '删除标志物不丢失技能');
  assert.equal('grantedBy' in orphan, false, '自动解除绑定');
  assert.equal(orphan.equipped, false, '自动取消装配');
  assert.equal(orphan.notes, '旧的施法笔记', '笔记不丢');
  assert.equal(computeDerived(removed).attributes.strength.total, 10);
});

test('统一数据模型：c.skills 中带 grantedBy 的标准技能直接参与派生，按归属装载状态生效', () => {
  const preview = { id: 'grant_direct', name: '核心巨力法术', professionCode: 'mofa', fields: { '特征': '元素', '效果': '你的力量+2。' } };
  const autoKey = skillToolsKey(preview, '力量', '2');
  const raw = {
    profile: { name: '统一模型加成', cls: '魔法师', level: 3 },
    attributes: attr(10),
    skills: [{
      id: 'grant_direct', name: '核心巨力法术', professionCode: 'mofa',
      fields: { '特征': '元素', '效果': '你的力量+2。' },
      equipped: true, grantedBy: { kind: 'core', markerId: 'core_x' },
      effectOverrides: { [autoKey]: { enabled: true } },
    }],
    skillSettings: {
      magicCore: { id: 'core_x', name: '核心', equipped: true, enhancements: [] },
      magicMarkers: [{ id: 'm_power', name: '力量标志物', equipped: true, enhancements: [] }],
    },
  };
  const c = normalizeCharacter(raw);
  const skill = c.skills.find(entry => entry.id === 'grant_direct');
  assert.deepEqual(skill.grantedBy, { kind: 'core', markerId: 'core_x' });
  assert.equal(computeDerived(c).attributes.strength.total, 12, '核心绑定法术标准技能直接参与派生（不占法术位）');
  // 改绑到已装载普通标志物仍生效；卸载该标志物后失效
  skill.grantedBy = { kind: 'marker', markerId: 'm_power' };
  assert.equal(computeDerived(c).attributes.strength.total, 12);
  c.skillSettings.magicMarkers[0].equipped = false;
  assert.equal(computeDerived(c).attributes.strength.total, 10, '未装载标志物绑定法术不生效');
  c.skillSettings.magicMarkers[0].equipped = true;
  // 核心不存在时规范化自动解绑并取消装配
  skill.grantedBy = { kind: 'core', markerId: 'core_x' };
  const orphaned = normalizeCharacter({ ...c, skillSettings: { ...c.skillSettings, magicCore: null } });
  const orphan = orphaned.skills.find(entry => entry.id === 'grant_direct');
  assert.ok(orphan);
  assert.equal('grantedBy' in orphan, false);
  assert.equal(orphan.equipped, false);
  assert.equal(computeDerived(orphaned).attributes.strength.total, 10);
});
