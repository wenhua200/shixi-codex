import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import skillTools from '../../src/skill-tools.js';
import diceTools from '../../src/dice-formula-tools.js';
import formulaTools from '../../src/formula-tools.js';
import { normalizeCharacter } from '../src/character-model.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const schema = JSON.parse(fs.readFileSync(path.resolve(here, '..', '..', 'src', 'skill-schema.json'), 'utf8').replace(/^\uFEFF/, ''));
const catalog = formulaTools.buildCatalog({ profile: { cls: '', level: 5 }, customAttrs: [], resources: [] });
const values = {};
for (const entry of catalog.entries) values[entry.key] = 0;
values['attr.willpower.total'] = 927;
values['attr.strength.total'] = 10;
values['special.hit'] = 0;
values['special.armor'] = 0;

const purpleEffect = [
  '沿途对半径 5 米内触及的一切单位造成（意志÷12）d100 + 意志 点冰霜与火焰魔法伤害',
  '若核心击中目标时将直接钻入体内深处引爆，造成（意志÷4）d100 + 3×意志 点冰霜与火焰魔法伤害',
  '每回合开始对范围内单位造成（意志÷10）d100 + 意志 点冰霜与火焰魔法伤害',
  '对范围内所有单位造成（意志÷6）d100 + 2×意志 点冰霜与火焰魔法伤害',
  '核心命中目标时无视敌方护甲。',
].join('\n');
const purpleSkill = {
  professionCode: 'mofa',
  fields: {
    特征: '测试', 施法时间: '1动作', 施法距离: '自身', 其他条件: '无',
    释放难度: '10', 持续时间: '立即', 效果: purpleEffect, '相关法术&备注': '',
  },
};

test('《紫罗兰圣诞的永恒》四条完整骰式：不拆碎、向下取整、无命中护甲噪音', () => {
  const scanned = skillTools.scanSkillEffects(purpleSkill, schema.professions, {});
  assert.equal(scanned.calcs.length, 4, '只应产出 4 条完整骰式，不能出现 6 条碎算式');
  assert.deepEqual(scanned.calcs.map(row => row.formula), [
    '(意志/12)d100 + 意志',
    '(意志/4)d100 + 3*意志',
    '(意志/10)d100 + 意志',
    '(意志/6)d100 + 2*意志',
  ]);
  assert.ok(scanned.calcs.every(row => row.isDice === true));
  assert.ok(scanned.calcs.every(row => row.contextLabel && row.contextLabel.length <= 10));
  assert.ok(scanned.calcs.every(row => Number.isInteger(row.start) && Number.isInteger(row.end) && row.end > row.start));

  const resolved = skillTools.resolveSkillEffects(purpleSkill, schema.professions, { catalog });
  assert.equal(resolved.calcs.length, 4);
  assert.ok(resolved.calcs.every(row => row.isDice && row.contextLabel && row.start < row.end));

  const expected = [
    { formula: '(意志/12)d100 + 意志', display: '77d100 + 927', command: '.r 77d100+927', rawCount: 77.25 },
    { formula: '(意志/4)d100 + 3*意志', display: '231d100 + 2781', command: '.r 231d100+2781', rawCount: 231.75 },
    { formula: '(意志/10)d100 + 意志', display: '92d100 + 927', command: '.r 92d100+927', rawCount: 92.7 },
    { formula: '(意志/6)d100 + 2*意志', display: '154d100 + 1854', command: '.r 154d100+1854', rawCount: 154.5 },
  ];
  resolved.calcs.forEach((row, index) => {
    const evaluated = diceTools.evaluateDiceExpression(row.formula, catalog, formulaTools, values);
    assert.equal(evaluated.ok, true, evaluated.error || row.formula);
    assert.equal(evaluated.hasDice, true);
    assert.equal(evaluated.diceTerms[0].rawCount, expected[index].rawCount);
    assert.equal(evaluated.diceTerms[0].count, Math.floor(expected[index].rawCount));
    assert.equal(evaluated.display, expected[index].display);
    assert.equal(evaluated.command, expected[index].command);
    assert.ok(evaluated.roundedNote.some(note => note.includes('骰数')));
    assert.equal(evaluated.refs.includes('attr.willpower.total'), true);
  });

  const labels = scanned.mentions.map(item => item.label);
  assert.ok(labels.includes('意志'), '真正用于骰式的意志必须保留在 mentions');
  assert.equal(labels.includes('命中'), false, '命中目标/核心命中等动作语境不应成为自身数值提及');
  assert.equal(labels.includes('护甲'), false, '无视敌方护甲语境不应成为自身护甲提及');
});

test('标志物强化文本中的骰式也可直接求值', () => {
  const markerText = '装备者意志强化后，每次攻击额外造成（意志+20） d100 + 意志 点冰霜魔法伤害';
  const hits = diceTools.scanTextExpressions(markerText, catalog, formulaTools, values);
  const diceHit = hits.find(item => item.hasDice);
  assert.ok(diceHit, '应扫描到标志物强化中的完整骰式');
  assert.equal(diceHit.formula, '(意志+20)d100 + 意志');
  assert.equal(diceHit.display, '947d100 + 927');
  assert.equal(diceHit.command, '.r 947d100+927');
  assert.ok(diceHit.contextLabel && diceHit.contextLabel.length <= 10);
  assert.ok(diceHit.refs.includes('attr.willpower.total'));
});

test('中文口语、减法、多组骰子、算式骰面与泛指 d100 的边界', () => {
  const oral = diceTools.evaluateDiceExpression('3倍意志 d100 + 意志的一半', catalog, formulaTools, values);
  assert.equal(oral.ok, true, oral.error);
  assert.equal(oral.diceTerms[0].count, 2781);
  assert.equal(oral.modifier, 463);
  assert.equal(oral.rawModifier, 463.5);
  assert.equal(oral.display, '2781d100 + 463');
  assert.equal(oral.command, '.r 2781d100+463');

  const subtract = diceTools.evaluateDiceExpression('2d10 - 5', catalog, formulaTools, {});
  assert.equal(subtract.ok, true, subtract.error);
  assert.equal(subtract.display, '2d10 - 5');
  assert.equal(subtract.command, '.r 2d10-5');
  assert.equal(subtract.expected, 6);
  assert.equal(subtract.min, 2 - 5);
  assert.equal(subtract.max, 20 - 5);

  const multi = diceTools.evaluateDiceExpression('1d100 + 2d6 + 力量', catalog, formulaTools, values);
  assert.equal(multi.ok, true, multi.error);
  assert.equal(multi.diceTerms.length, 2);
  assert.equal(multi.modifier, 10);
  assert.equal(multi.display, '1d100 + 2d6 + 10');
  assert.equal(multi.command, '.r 1d100+2d6+10');
  assert.equal(multi.expected, 50.5 + 7 + 10);

  const sidesValues = { ...values, 'attr.strength.total': 15 };
  const sides = diceTools.evaluateDiceExpression('2d(力量/2)', catalog, formulaTools, sidesValues);
  assert.equal(sides.ok, true, sides.error);
  assert.equal(sides.diceTerms[0].rawSides, 7.5);
  assert.equal(sides.diceTerms[0].sides, 7);
  assert.equal(sides.display, '2d7');
  assert.equal(sides.command, '.r 2d7');

  assert.equal(diceTools.scanDiceExpressionsInText('投掷一个d100进行检定', []).length, 0);
  assert.equal(diceTools.scanDiceExpressionsInText('进行 d100 检定', []).length, 0);
  assert.equal(diceTools.scanDiceExpressionsInText('投掷1d100进行检定', []).length, 1);
  assert.equal(diceTools.scanDiceExpressionsInText('1d100+20', []).length, 1);
  assert.equal(diceTools.scanDiceExpressionsInText('2d100', []).length, 1);

  const pure = diceTools.scanTextExpressions('造成力量×2 - 5点伤害', catalog, formulaTools, values);
  const pureFormula = pure.find(item => item.formula === '力量*2 - 5');
  assert.ok(pureFormula, '纯数值算式应保留');
  assert.equal(pureFormula.hasDice, false);
  assert.equal(pureFormula.isDice, false);
  assert.equal(pureFormula.display, '15');
});

test('玩家手改与手动条目中的骰式保持有效', () => {
  const resolved = skillTools.resolveSkillEffects({
    professionCode: 'mofa', fields: { 效果: '无' },
    manualEffects: [
      { id: 'manual_dice', kind: 'calc', formula: '3d6+力量', label: '手动骰式' },
    ],
  }, schema.professions, { catalog });
  const manual = resolved.calcs.find(row => row.id === 'manual_dice');
  assert.ok(manual);
  assert.equal(manual.valid, true);
  assert.equal(manual.isDice, true);
  assert.equal(diceTools.evaluateDiceExpression(manual.formula, catalog, formulaTools, values).display, '3d6 + 10');

  const scanned = skillTools.scanSkillEffects(purpleSkill, schema.professions, {});
  const first = scanned.calcs[0];
  const edited = skillTools.resolveSkillEffects({
    ...purpleSkill,
    effectOverrides: { [first.key]: { formula: '(意志÷10)d100+意志' } },
  }, schema.professions, { catalog });
  const editedRow = edited.calcs.find(row => row.key === first.key);
  assert.ok(editedRow);
  assert.equal(editedRow.valid, true);
  assert.equal(editedRow.isDice, true);
  assert.equal(editedRow.contextLabel, first.contextLabel);
  assert.equal(diceTools.evaluateDiceExpression(editedRow.formula, catalog, formulaTools, values).command, '.r 92d100+927');
});

test('rollDiceResult 单骰样本、范围与大批量截断', () => {
  const evaluated = diceTools.evaluateDiceExpression('3d6 + 5', catalog, formulaTools, {});
  let cursor = 0;
  const sequence = [0, 0.5, 0.999];
  const rolled = diceTools.rollDiceResult(evaluated, () => sequence[cursor++ % sequence.length]);
  assert.equal(rolled.total, 1 + 4 + 6 + 5);
  assert.equal(rolled.command, evaluated.command);
  assert.equal(rolled.display, evaluated.display);
  assert.deepEqual(rolled.breakdown[0].sampleRolls, [1, 4, 6]);
  assert.equal(rolled.breakdown[0].sum, 1 + 4 + 6);

  for (let i = 0; i < 50; i += 1) {
    const one = diceTools.rollDiceResult(evaluated);
    assert.ok(one.total >= evaluated.min && one.total <= evaluated.max);
  }

  const many = diceTools.evaluateDiceExpression('25d6', catalog, formulaTools, {});
  const rolledMany = diceTools.rollDiceResult(many, () => 0.5);
  assert.equal(rolledMany.breakdown[0].sampleRolls.length, 8, '骰数超过 20 只保留前 8 颗样本');
  assert.equal(rolledMany.breakdown[0].sampleRolls.every(roll => roll === 4), true);
  assert.equal(rolledMany.breakdown[0].sum, 25 * 4);
  assert.equal(rolledMany.total, 100);
});

test('normalizeEffectState 稀疏保存 linkageTargets 与 mutedLinkages', () => {
  assert.deepEqual(skillTools.normalizeEffectState({ linkageTargets: '   ', mutedLinkages: [] }), {});
  assert.deepEqual(skillTools.normalizeEffectState({ linkageTargets: 'x'.repeat(301) }).linkageTargets, undefined);
  const many = Array.from({ length: 100 }, (_, index) => 'm' + index);
  const state = skillTools.normalizeEffectState({
    linkageTargets: '  目标标记  ',
    mutedLinkages: [' a ', 'a', 'b', '', 3, 'x'.repeat(161), ...many],
  });
  assert.equal(state.linkageTargets, '目标标记');
  assert.deepEqual(state.mutedLinkages.slice(0, 2), ['a', 'b']);
  assert.equal(state.mutedLinkages.length, 80);
  assert.equal(new Set(state.mutedLinkages).size, state.mutedLinkages.length);
  assert.deepEqual(skillTools.normalizeEffectState(state), state, '规范化幂等');
});

test('《赤红圣诞的赠礼》击退等级不会被误识别为角色等级', () => {
  const gift = {
    professionCode: 'mofa',
    fields: {
      特征: '测试', 施法时间: '1动作', 施法距离: '自身', 其他条件: '无',
      释放难度: '10', 持续时间: '立即',
      效果: '命中后使目标的击退等级下降一级，并造成等量击退力度。',
      '相关法术&备注': '',
    },
  };
  const scanned = skillTools.scanSkillEffects(gift, schema.professions, {});
  assert.equal(scanned.mentions.some(item => item.key === 'level'), false, '击退等级是效果术语，不应命中角色等级');

  const roleLevel = {
    ...gift,
    fields: { ...gift.fields, 效果: '角色等级提升时，自身等级与当前等级均会提高。' },
  };
  const positive = skillTools.scanSkillEffects(roleLevel, schema.professions, {});
  assert.equal(positive.mentions.some(item => item.key === 'level'), true, '角色等级仍应正常识别');
});

test('击退力度（若有）额外 +2 不会产出纯常数算式芯片', () => {
  const hits = diceTools.scanTextExpressions('击退力度（若有）额外 +2', catalog, formulaTools, values);
  const constantOnly = hits.filter(item => !item.hasDice && (!item.refs || item.refs.length === 0));
  assert.equal(constantOnly.length, 0, '既无骰子也无属性/资源引用的纯常数不应生成算式芯片');
  assert.equal(hits.length, 0);
});

test('旧 addedSpells 迁移到 c.skills：完整保留 grantedBy、bonusEnabled、effectOverrides、manualEffects 且幂等', () => {
  const raw = {
    profile: { name: '额外法术测试', cls: '魔法师', level: 3 },
    skillSettings: {
      magicMarkers: [{
        id: 'm_gift', name: '赤红圣诞的赠礼', equipped: true,
        addedSpells: [{
          id: 'grant_gift', source: 'custom', name: '赤红圣诞的赠礼',
          fields: { '特征': '元素', '效果': '造成 2d6 伤害。' },
          bonusEnabled: false,
          effectOverrides: {
            first: { snippet: '直击伤害', formula: '3d6+力量', bonusEnabled: false },
          },
          manualEffects: [
            { id: 'manual_dice', kind: 'calc', formula: '1d100+意志', label: '自填骰式' },
            { id: 'manual_bonus', kind: 'bonus', target: 'attr.strength', formula: '2', label: '自填加成' },
          ],
        }],
        enhancements: [],
      }],
    },
  };
  const normalized = normalizeCharacter(raw);
  assert.equal(normalized.skillSettings.magicMarkers[0].addedSpells.length, 0, '旧 addedSpells 已迁空');
  const grant = normalized.skills.find(skill => skill.id === 'grant_gift');
  assert.ok(grant, '旧追加法术已迁入标准技能列表');
  assert.equal(grant.professionCode, 'mofa');
  assert.deepEqual(grant.grantedBy, { kind: 'marker', markerId: 'm_gift' });
  assert.equal('source' in grant, false, '不再保留只读 source 标记');
  assert.equal(grant.id, 'grant_gift');
  assert.equal(grant.effectOverrides.first.snippet, '直击伤害');
  assert.equal(grant.effectOverrides.first.formula, '3d6+力量');
  assert.equal(grant.effectOverrides.first.bonusEnabled, undefined, '覆盖项不保存 bonusEnabled');
  assert.equal(grant.bonusEnabled, false, '额外法术与普通技能一致保留 bonusEnabled: false');
  assert.deepEqual(grant.manualEffects.map(row => row.id), ['manual_dice', 'manual_bonus']);
  assert.equal(grant.manualEffects[0].formula, '1d100+意志');
  assert.equal(grant.manualEffects[0].label, '自填骰式');
  assert.equal(grant.manualEffects[1].target, 'attr.strength');
  assert.equal(Object.prototype.hasOwnProperty.call(grant, 'linkageTargets'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(grant, 'mutedLinkages'), false);
  assert.deepEqual(normalizeCharacter(normalized), normalized, '规范化幂等');
});
