import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import FORMULA from '../../src/formula-tools.js';
import { createBlankCharacter, normalizeCharacter } from '../src/character-model.mjs';
import { computeDerived, REFERENCE } from '../src/rules.mjs';
import { openStore } from '../src/store.mjs';
import { createApp } from '../src/app.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const snapshotPath = path.resolve(here, '..', 'data', 'official-skills.snapshot.json');
const clone = value => JSON.parse(JSON.stringify(value));

function atPath(obj, bind) {
  return bind.split('.').reduce((acc, key) => acc[key], obj);
}

function charAtLevel(name = '公式测试', cls = '魔法师', level = 1) {
  const c = createBlankCharacter(name);
  c.profile.cls = cls;
  c.profile.level = level;
  // Keep automatic growth out of these arithmetic fixtures without changing the normal new-character path.
  c.talentGrowth = { cls, baseLevel: 50, choices: [] };
  c.attributes.strength.talentItems = [{ id: 't_str', name: '初始力量', value: 10, fixed: true }];
  c.attributes.agility.talentItems = [{ id: 't_agi', name: '初始敏捷', value: 20, fixed: true }];
  c.attributes.constitution.talentItems = [{ id: 't_con', name: '初始体质', value: 4, fixed: true }];
  c.attributes.willpower.talentItems = [{ id: 't_wil', name: '初始意志', value: 5, fixed: true }];
  c.attributes.intelligence.talentItems = [{ id: 't_int', name: '初始智力', value: 30, fixed: true }];
  return c;
}

function setNumber(c, bind, value) {
  const item = atPath(c, bind);
  delete item.formula;
  item.value = value;
}

function addFormula(c, bind, text, expectedOk = true) {
  const before = computeDerived(c);
  const catalog = FORMULA.buildCatalog(c);
  const prepared = FORMULA.prepareFormula(text, catalog, before.referenceValues);
  if (expectedOk) assert.equal(prepared.ok, true, `准备算式「${text}」应成功：${prepared.error || ''}`);
  if (!prepared.ok) return prepared;
  let item = atPath(c, bind);
  if (!item) {
    const parts = bind.split('.');
    const prop = parts.pop();
    const list = atPath(c, parts.join('.'));
    assert.ok(Array.isArray(list), `测试路径应是来源数组：${bind}`);
    item = { id: 'fx_' + parts.join('_'), name: '测试公式项', value: 0 };
    list.push(item);
  }
  item.formula = prepared.formula;
  return prepared;
}

function derivedAfterNormalize(c) {
  return computeDerived(normalizeCharacter(clone(c)));
}

test('算式解析：优先级、括号、小数、全角符号、反斜杠与一元负号；语法错误不执行', () => {
  const catalog = FORMULA.buildCatalog(createBlankCharacter('解析'));
  const run = (text, current = 0, max = 1000) => FORMULA.evaluateCurrentInput(text, { catalog, values: {}, current, max });
  assert.equal(run('1+2*3').value, 7);
  assert.equal(run('(1+2)*3').value, 9);
  assert.equal(run('（１＋２）×３÷２').value, 4.5);
  assert.equal(run('10\\4').value, 2.5);
  assert.equal(run('(0-5)*-2').value, 10);
  assert.equal(run('1.5+2.25*2').value, 6);
  for (const invalid of ['', '1+', '(1+2', '1+2)', '1/0', '1**2', '实时', '未知属性*2', '1+2 3']) {
    const result = run(invalid);
    assert.equal(result.ok, false, `应拒绝「${invalid}」`);
    assert.ok(result.error, `应说明「${invalid}」的错误`);
  }
  const long = '1'.repeat(501);
  assert.equal(run(long).ok, false);
});

test('混合实时/定值：只让“实时”引用跟随；定值冻结且可重算；等级始终实时', () => {
  let c = charAtLevel();
  const prepared = addFormula(c, 'attributes.strength.extraItems.0', '实时敏捷*2 + 敏捷 + 等级*2');
  assert.equal(prepared.ok, true);
  assert.deepEqual(prepared.formula.refs.map(ref => [ref.key, ref.live, ref.value]), [
    ['attr.agility.total', true, undefined],
    ['attr.agility.total', false, 20],
    ['level', true, undefined],
  ]);
  c.attributes.strength.extraItems = [{ id: 'extra_str', name: '公式加值', value: 0, formula: prepared.formula }];
  let d = derivedAfterNormalize(c);
  assert.equal(d.attributes.strength.extra, 20 * 2 + 20 + 1 * 2);
  assert.equal(d.attributes.strength.total, 10 + 62);
  assert.equal(d.formulas.entries[0].status, 'live');
  assert.equal(d.formulas.entries[0].value, 62);
  assert.equal(d.formulas.issues.length, 0);

  c.attributes.agility.talentItems[0].value = 30;
  c.profile.level = 4;
  d = derivedAfterNormalize(c);
  assert.equal(d.attributes.strength.extra, 30 * 2 + 20 + 4 * 2, '实时敏捷与等级更新，未写实时的敏捷仍为20');

  // 按当前值重算：在当前(修改后)状态取 30，同时整行仍是定值。
  const recalculated = FORMULA.prepareFormula('敏捷 + 实时敏捷 + 等级*20', FORMULA.buildCatalog(c), d.referenceValues);
  c.attributes.strength.extraItems[0].formula = FORMULA.prepareFormula('敏捷 + 实时敏捷 + 等级*2', FORMULA.buildCatalog(c), d.referenceValues).formula;
  c.attributes.agility.talentItems[0].value = 40;
  d = derivedAfterNormalize(c);
  assert.equal(d.attributes.strength.extra, 30 + 40 + 8, '定值敏捷留在30，实时敏捷与等级跟随');
  // 直接使用“等级”或“实时等级”均实时；“敏捷*等级”中的敏捷也因写了实时前缀才跟随。
  c = charAtLevel();
  c.attributes.strength.extraItems = [{ id: 'lv', name: '等级加值', value: 0, formula: FORMULA.prepareFormula('敏捷*等级', FORMULA.buildCatalog(c), computeDerived(c).referenceValues).formula }];
  d = derivedAfterNormalize(c);
  assert.equal(d.attributes.strength.extra, 20);
  c.attributes.agility.talentItems[0].value = 30;
  c.profile.level = 2;
  d = derivedAfterNormalize(c);
  assert.equal(d.attributes.strength.extra, 40, '未写实时的敏捷按输入时20定值，等级从1到2实时乘');
  // 写为实时敏捷后，同一表达式会随敏捷总值变化。
  c.attributes.strength.extraItems[0].formula = FORMULA.prepareFormula('实时敏捷*等级', FORMULA.buildCatalog(c), d.referenceValues).formula;
  d = derivedAfterNormalize(c);
  assert.equal(d.attributes.strength.extra, 60);
});

test('引用全表：天赋小计、真正总值、智力上限/当前、上限与特殊/自定义、资源、生效技能数', () => {
  let c = charAtLevel('全引用', '魔法师', 2);
  c.currentHp = 10;
  c.currentSp = null;
  c.currentIntelligence = 18;
  c.special.armor = [{ id: 'armor1', name: '护甲来源', value: 2 }];
  c.customAttrs[0] = { name: '声望值', items: [{ id: 'cu', name: '初始', value: 3 }] };
  c.resources.find(r => r.id === 'coin').entries = [{ id: 'e1', label: '奖励', amount: 12 }, { id: 'e2', label: '花费', amount: -2 }];
  c.resources.find(r => r.id === 'custom1').name = '战利品';
  c.resources.find(r => r.id === 'custom1').entries = [{ id: 'e3', label: '获得', amount: 7 }];
  c.skills = [
    { id: 's1', name: '火箭', professionCode: 'mofa', fields: {}, equipped: true },
    { id: 's2', name: '冰箭', professionCode: 'mofa', fields: {}, equipped: false },
    { id: 's3', name: '非本职武技', professionCode: 'wuzhe', fields: {}, equipped: true },
    { id: 's4', name: '旧自由技能', effect: '保持读取', tags: '' },
    { id: 's5', name: '专属灵术', professionCode: 'yineng', skillCategory: 'exclusive', fields: {}, equipped: false },
  ];
  c.skillSettings.magicBaseSpells = [
    { id: 'g1', source: 'custom', name: '底板赠予', fields: {}, equipped: true },
    { id: 'g2', source: 'custom', name: '取消置顶', fields: {}, equipped: false },
  ];
  c.skillSettings.magicCore = { id: 'core', name: '核心', addedSpells: [{ id: 'gc', source: 'custom', name: '核心赠予', fields: {}, equipped: true }] };
  c.skillSettings.magicMarkers = [
    { id: 'm0', name: '未装载', equipped: false, addedSpells: [{ id: 'gm0', source: 'custom', name: '不可用', fields: {}, equipped: true }] },
    { id: 'm1', name: '已装载', equipped: true, addedSpells: [{ id: 'gm1', source: 'custom', name: '装载赠予', fields: {}, equipped: true }, { id: 'gm2', source: 'custom', name: '不置顶', fields: {}, equipped: false }] },
  ];
  // 旧数组全部迁入 c.skills：g1/g2（底板）、gc（核心）、gm0（未装载标志物）、gm1/gm2（已装载标志物）。
  c = normalizeCharacter(c);
  assert.equal(c.skillSettings.magicBaseSpells.length, 0);
  assert.equal(c.skillSettings.magicCore.addedSpells.length, 0);
  assert.equal(c.skillSettings.magicMarkers[0].addedSpells.length, 0);
  assert.equal(c.skillSettings.magicMarkers[1].addedSpells.length, 0);
  assert.deepEqual(c.skills.find(skill => skill.id === 'g1').grantedBy, { kind: 'base' });
  assert.deepEqual(c.skills.find(skill => skill.id === 'gc').grantedBy, { kind: 'core', markerId: 'core' });
  assert.deepEqual(c.skills.find(skill => skill.id === 'gm0').grantedBy, { kind: 'marker', markerId: 'm0' });
  assert.deepEqual(c.skills.find(skill => skill.id === 'gm1').grantedBy, { kind: 'marker', markerId: 'm1' });
  let d = computeDerived(c);
  // 生效：s1 火箭（普通已装配）、s4 旧自由技能、g1/g2 底板绑定、gc 核心绑定、gm1/gm2 已装载标志物绑定 = 7。
  // s2 未装配、s3 非本职、s5 专属灵术但非异能者、gm0 绑定未装载标志物均不生效。
  assert.equal(d.counts.activeSkills, 7, '底板/核心/已装载标志物绑定法术生效，equipped 只影响置顶');
  assert.equal(d.counts.skills, 11, '原有 5 个技能 + 迁移的 6 条给予法术统一计数');
  assert.equal(d.referenceValues['resource.coin'], 10);
  assert.equal(d.referenceValues['resource.custom1'], 7);
  assert.equal(d.referenceValues['int.max'], 30);
  assert.equal(d.referenceValues['int.current'], 18);
  assert.equal(d.referenceValues['hp.current'], 10);

  addFormula(c, 'attributes.strength.extraItems.0', '实时力量天赋 + 力量 + 智力 + 当前智力 + 智力天赋');
  c.attributes.strength.extraItems = [{ id: 'refs', name: '组合引用', value: 0, formula: FORMULA.prepareFormula('实时力量天赋 + 力量 + 智力 + 当前智力 + 智力天赋', FORMULA.buildCatalog(c), d.referenceValues).formula }];
  d = derivedAfterNormalize(c);
  assert.equal(d.attributes.strength.extra, 10 + 10 + 30 + 18 + 30);
  assert.equal(d.attributes.strength.total, 10 + 98);

  addFormula(c, 'special.armor.0', '实时护甲 + 实时力量 + 实时自定义1 + 实时时空币 + 实时战利品 + 技能数量*10');
  c.special.armor = [{ id: 'a', name: '护甲公式', value: 2, formula: FORMULA.prepareFormula('实时护甲 + 实时力量 + 实时自定义1 + 实时时空币 + 实时战利品 + 技能数量*10', FORMULA.buildCatalog(c), d.referenceValues).formula }];
  // “实时护甲”引用护甲自身的小计，是直接循环，应被拦截且不丢失缓存值。
  d = derivedAfterNormalize(c);
  assert.ok(d.formulas.issues.some(issue => issue.code === 'cycle'), '特殊属性实时引用自身小计必须报循环');
  assert.equal(d.specials.armor.total, 2);
  c.special.armor = [{ id: 'a', name: '护甲公式', value: 0, formula: FORMULA.prepareFormula('实时力量 + 实时自定义1 + 实时时空币 + 实时战利品 + 技能数量*10', FORMULA.buildCatalog(c), d.referenceValues).formula }];
  // 上一轮 d 中 strength 等仍可用；重建未受循环影响的参考值。
  const clean = normalizeCharacter(clone(c));
  d = computeDerived(clean);
  assert.equal(d.formulas.issues.length, 0);
  assert.equal(d.specials.armor.total, 108 + 3 + 10 + 7 + 70);
  assert.equal(d.counts.activeSkills, 7);
});

test('上限/当前值/资源改名、重名歧义、冻结引用不受改名影响与最大有效值兜底', () => {
  let c = charAtLevel('改名与上限', '武者', 3);
  c.resources.find(r => r.id === 'custom1').name = '旧资源名';
  c.resources.find(r => r.id === 'custom1').entries = [{ id: 'e', label: '获得', amount: 9 }];
  c = normalizeCharacter(c);
  let d = computeDerived(c);
  const hpMaxBefore = d.hp.max;

  // 上限的实时来源引用另一数值：上限随之变化。
  c.extraHp = [{ id: 'eh', name: '实时上限', value: 0, formula: FORMULA.prepareFormula('实时敏捷', FORMULA.buildCatalog(c), d.referenceValues).formula }];
  d = derivedAfterNormalize(c);
  assert.equal(d.hp.extra, 20);
  assert.equal(d.hp.max, hpMaxBefore + 20);

  // 定值引用的旧资源名之后改名，仍使用保存的9；实时引用则提示失效并沿用上次值。
  c.special.hit = [{ id: 'hit-live', name: '实时旧名', value: 0, formula: FORMULA.prepareFormula('实时旧资源名', FORMULA.buildCatalog(c), d.referenceValues).formula }];
  c.customAttrs[0].items = [{ id: 'fixed-name', name: '定值旧名', value: 0, formula: FORMULA.prepareFormula('旧资源名', FORMULA.buildCatalog(c), d.referenceValues).formula }];
  c = normalizeCharacter(c);
  d = computeDerived(c);
  assert.equal(d.specials.hit.total, 9);
  assert.equal(d.customAttrs[0].total, 9);
  c.resources.find(r => r.id === 'custom1').name = '新资源名';
  c.resources.find(r => r.id === 'custom1').entries[0].amount = 12;
  c = normalizeCharacter(c);
  d = computeDerived(c);
  const liveEntry = d.formulas.entries.find(entry => entry.path === 'special.hit.0');
  assert.equal(liveEntry.status, 'stale');
  assert.equal(liveEntry.value, 9, '沿用改名前的最后有效结果');
  assert.equal(d.specials.hit.total, 9);
  assert.equal(d.formulas.issues.some(issue => issue.path === 'special.hit.0' && issue.code === 'stale_reference'), true);
  const frozenEntry = d.formulas.entries.find(entry => entry.path === 'customAttrs.0.items.0');
  assert.equal(frozenEntry.status, 'fixed');
  assert.equal(frozenEntry.value, 9);
  assert.equal(d.customAttrs[0].total, 9);

  // 改对实时引用后恢复跟随新余额。
  c.special.hit[0].formula = FORMULA.prepareFormula('实时新资源名', FORMULA.buildCatalog(c), d.referenceValues).formula;
  c = normalizeCharacter(c);
  d = computeDerived(c);
  assert.equal(d.formulas.issues.length, 0);
  assert.equal(d.specials.hit.total, 12);
  assert.equal(d.customAttrs[0].total, 9, '旧定值不因资源重算而改');

  // 资源显示名重名：编译时提示歧义；保存成实时引用后则失效并沿用旧值。
  c.resources.find(r => r.id === 'custom2').name = '新资源名';
  const ambiguous = FORMULA.prepareFormula('实时新资源名', FORMULA.buildCatalog(c), d.referenceValues);
  assert.equal(ambiguous.ok, false);
  assert.equal(ambiguous.code, 'ambiguous_reference');
  d = derivedAfterNormalize(c);
  assert.equal(d.formulas.entries.find(entry => entry.path === 'special.hit.0').status, 'stale');
  assert.equal(d.specials.hit.total, 12);
});

test('循环拦截与无效存储不执行：属性互相循环、当前值反馈循环和除数/语法错误', () => {
  let c = charAtLevel('循环');
  c = normalizeCharacter(c);
  let d = computeDerived(c);
  c.attributes.strength.extraItems = [{ id: 'sx', name: '力量实时敏捷', value: 0, formula: FORMULA.prepareFormula('实时敏捷', FORMULA.buildCatalog(c), d.referenceValues).formula }];
  c.attributes.agility.extraItems = [{ id: 'ax', name: '敏捷实时力量', value: 0, formula: FORMULA.prepareFormula('实时力量', FORMULA.buildCatalog(c), d.referenceValues).formula }];
  d = derivedAfterNormalize(c);
  assert.ok(d.formulas.issues.some(issue => issue.code === 'cycle'));
  assert.equal(d.attributes.strength.total, 30, '循环在一边折断后用该项原值兜底，求值有限且不递归');
  assert.equal(d.formulas.entries.find(entry => entry.path === 'attributes.agility.extraItems.0').status, 'invalid');

  // 生命上限的额外来源实时引用当前生命：当前生命依赖上限、上限依赖来源 → 循环。
  let cur = normalizeCharacter(charAtLevel('当前值循环', '武者', 2));
  cur.currentHp = 10;
  let curD = computeDerived(cur);
  cur.extraHp = [{ id: 'hpx', name: '实时当前生命', value: 0, formula: FORMULA.prepareFormula('实时当前生命', FORMULA.buildCatalog(cur), curD.referenceValues).formula }];
  curD = derivedAfterNormalize(cur);
  assert.ok(curD.formulas.issues.some(issue => issue.code === 'cycle' && issue.path === 'extraHp.0'));
  assert.equal(curD.hp.current, 10, '循环的额外上限回退为0，已有当前生命10仍保留在0…上限范围内');
  assert.equal(curD.hp.extra, 0);
  assert.equal(curD.hp.current <= curD.hp.max, true);

  // 一次性当前值运算只求值，不构成公式依赖；允许直接引用当前。
  const cat = FORMULA.buildCatalog(cur);
  const ok = FORMULA.evaluateCurrentInput('当前-敏捷', { catalog: cat, values: curD.referenceValues, current: 25, max: 60 });
  assert.equal(ok.ok, true);
  assert.equal(ok.value, 5);

  // 错误的公式文字不执行，保留上一次数值。
  let bad = normalizeCharacter(charAtLevel('坏公式'));
  bad.attributes.strength.extraItems = [{ id: 'bad', name: '坏', value: 7, formula: { text: '敏捷 +', refs: [] } }];
  bad = normalizeCharacter(bad);
  let badD = computeDerived(bad);
  assert.equal(badD.attributes.strength.extra, 7);
  assert.ok(badD.formulas.issues.some(issue => issue.path === 'attributes.strength.extraItems.0'));
  // 除以零：编译时语法没错，派生时拒绝并要求使用上次值。
  let zero = normalizeCharacter(charAtLevel('除零'));
  const zeroPrep = FORMULA.prepareFormula('敏捷/(生命上限-生命上限)', FORMULA.buildCatalog(zero), computeDerived(zero).referenceValues);
  zero.attributes.strength.extraItems = [{ id: 'zero', name: '除零', value: 4, formula: zeroPrep.formula }];
  zero = normalizeCharacter(zero);
  zero = clone(zero);
  let zd = computeDerived(zero);
  // 角色没有职业，生命上限仍为0，1/(0-0) 报除零；回退为原值4，不改公式。
  assert.ok(zd.formulas.issues.some(issue => issue.path === 'attributes.strength.extraItems.0' && ['division_by_zero', 'cycle', 'non_finite'].includes(issue.code)));
  assert.equal(zero.attributes.strength.extraItems[0].formula.text, '敏捷/(生命上限-生命上限)');
});

test('当前生命/精神力一次性算式：前导运算符、当前变量、引用、优先级、夹取与满值', () => {
  const c = createBlankCharacter('生命运算');
  c.profile.cls = '武者';
  c.profile.level = 2;
  c.talentGrowth = { cls: '武者', baseLevel: 50, choices: [] };
  c.attributes.constitution.talentItems = [{ id: 'c', name: '体质', value: 4, fixed: true }];
  c.currentHp = 20;
  const d = computeDerived(normalizeCharacter(c));
  const catalog = FORMULA.buildCatalog(c);
  const run = (text, current = 20, max = d.hp.max) => FORMULA.evaluateCurrentInput(text, { catalog, values: d.referenceValues, current, max });
  assert.equal(run('+10').value, 30);
  assert.equal(run('-敏捷', 20).value, 20, '这张卡敏捷为0，前导减法仍应用到当前值');
  assert.equal(run('*2', 20, 200).value, 40);
  assert.equal(run('\\2').value, 10);
  assert.equal(run('(当前+10)*2', 20, 200).value, 60);
  assert.equal(run('*2').value, d.hp.max, '超过当前上限的乘算结果会被夹取到上限');
  assert.equal(run('*2').clampedHigh, true);
  assert.equal(run('当前/2 + 体质', 20).value, 14);
  assert.equal(run('15', 20).value, 15, '纯数字是新的当前绝对值');
  assert.equal(run('100', 20).value, d.hp.max);
  assert.equal(run('100', 20).reachedMax, true);
  assert.equal(run('-10', 5).value, 0);
  assert.equal(run('-10', 5).clampedLow, true);
  assert.equal(run('1+', 20).ok, false);
  assert.equal(run('1/0', 20).ok, false);
  assert.equal(run('实时敏捷+当前').code, 'live_not_allowed');
  assert.equal(run('未知引用').ok, false);

  // 实际写入并规整：20 - 10 → 10；到上限记回 null（满值跟随），再以 null 的显示值工作。
  let live = normalizeCharacter({ ...c, currentHp: 20 });
  assert.equal(live.currentHp, 20);
  const a = FORMULA.evaluateCurrentInput('-10', { catalog, values: d.referenceValues, current: 20, max: d.hp.max });
  live.currentHp = a.reachedMax ? null : a.value;
  assert.equal(live.currentHp, 10);
  const b = FORMULA.evaluateCurrentInput('+999', { catalog, values: d.referenceValues, current: 10, max: d.hp.max });
  assert.equal(b.clampedHigh, true);
  live.currentHp = b.reachedMax ? null : b.value;
  assert.equal(live.currentHp, null);
  assert.equal(computeDerived(live).hp.current, d.hp.max);
  // 精神力当前值同样可以输入算式（不受生命变化影响）。
  const sp = FORMULA.evaluateCurrentInput('(当前+10)/2', { catalog, values: d.referenceValues, current: d.sp.current, max: d.sp.max });
  assert.equal(sp.ok, true);
  assert.ok(sp.value <= d.sp.max);
});

test('API：公式随 PUT/GET 往返、派生实时一致、保存刷新缓存且不改写旧数字来源', async () => {
  const store = openStore({ dbPath: ':memory:', snapshotPath });
  const server = createApp({ store, indexPath: path.resolve(here, '..', '..', 'index.html'), adminToken: '' });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    async function call(method, route, body) {
      const response = await fetch(base + route, { method, headers: body === undefined ? {} : { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
      const payload = await response.json();
      assert.ok(response.ok, `${method} ${route} -> ${response.status} ${JSON.stringify(payload)}`);
      return payload;
    }
    let c = normalizeCharacter(charAtLevel('API 公式', '魔法师', 1));
    const initial = computeDerived(c);
    assert.equal(initial.formulas.entries.length, 0);
    assert.equal(c.attributes.strength.extraItems.length, 0);
    c.attributes.strength.extraItems = [{ id: 'api-fx', name: '实时敏捷翻倍', value: 0, formula: FORMULA.prepareFormula('实时敏捷*2 + 感知 + 等级*2', FORMULA.buildCatalog(c), initial.referenceValues).formula }];
    c.attributes.intelligence.extraItems = [{ id: 'api-fixed', name: '智力天赋定值', value: 0, formula: FORMULA.prepareFormula('智力天赋', FORMULA.buildCatalog(c), initial.referenceValues).formula }];
    c.extraHp = [{ id: 'api-hp', name: '实时生命附加', value: 0, formula: FORMULA.prepareFormula('实时敏捷', FORMULA.buildCatalog(c), initial.referenceValues).formula }];
    const created = await call('POST', '/api/v1/characters', { character: c });
    const id = created.character.id;
    let full = await call('GET', `/api/v1/characters/${encodeURIComponent(id)}`);
    assert.deepEqual(full.character.attributes.strength.extraItems[0].formula.refs.map(ref => ref.key), ['attr.agility.total', 'attr.perception.total', 'level']);
    assert.equal(full.character.attributes.strength.extraItems[0].formula.refs[2].live, true);
    assert.equal(full.character.attributes.intelligence.extraItems[0].formula.refs[0].live, false);
    assert.equal(full.character.attributes.intelligence.extraItems[0].formula.refs[0].value, 30);
    let derived = await call('GET', `/api/v1/characters/${encodeURIComponent(id)}/derived`);
    assert.equal(derived.derived.attributes.strength.extra, 42);
    assert.equal(derived.derived.attributes.intelligence.extra, 30, '智力增减项引用智力天赋为定值30，不回写天赋本身');
    assert.equal(derived.derived.hp.extra, 20);
    assert.equal(derived.derived.formulas.issues.length, 0);
    const revision = full.revision;

    // PUT 修改敏捷：实时项与上限立即变化，定值的智力天赋贡献不变；保存后的缓存值也刷新。
    c.attributes.agility.talentItems[0].value = 25;
    c.attributes.intelligence.talentItems[0].value = 40;
    const put = await call('PUT', `/api/v1/characters/${encodeURIComponent(id)}`, { character: c, baseRevision: revision });
    assert.equal(put.character.attributes.strength.extraItems[0].value, 25 * 2 + 40 * 0 + 1 * 2);
    assert.equal(put.character.attributes.intelligence.extraItems[0].value, 30, '冻结的智力天赋快照仍是30');
    derived = await call('GET', `/api/v1/characters/${encodeURIComponent(id)}/derived`);
    assert.equal(derived.derived.attributes.strength.extra, 52);
    assert.equal(derived.derived.attributes.intelligence.extra, 30);
    assert.equal(derived.derived.hp.extra, 25);
    assert.equal(derived.derived.referenceValues['attr.intelligence.total'], 70);
    // 其他既有 API 形状保留。
    assert.equal(derived.derived.specials.armor.total, 0);
    assert.equal(derived.derived.hp.talentLabel, '体质天赋');
    const original = createBlankCharacter('old');
    assert.equal(original.attributes.strength.extraItems.every(item => !('formula' in item)), true);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test('武者 Lv.4 启用【气】后：算式可引用当前气、气上限与气，并随消耗与额外上限实时变化', () => {
  let c = createBlankCharacter('气公式');
  c.profile.cls = '武者';
  c.profile.level = 4;
  c = normalizeCharacter(c);
  let d = computeDerived(c);
  assert.deepEqual([d.qi.enabled, d.qi.base, d.qi.extra, d.qi.max, d.qi.current], [true, 4, 0, 4, 4], '武者 Lv.4：基础上限 4、回满为 4');

  // 注意：“实时”必须紧贴引用名，间隔空格会被算式解析器拒绝。
  // 武者 Lv.4 已在 special.armor[0] 自动写入明劲护甲 +4，因此手动公式项追加为新条目并与明劲叠加。
  c.special.armor.push({ id: 'qi_armor', name: '归元气护甲', value: 0 });
  const armorIdx = c.special.armor.length - 1;
  const armorPath = `special.armor.${armorIdx}`;
  const armor = addFormula(c, armorPath, '实时当前气*100');
  assert.equal(armor.ok, true);
  c.special.resistance.push({ id: 'qi_res', name: '气上限抗性', value: 0 });
  const maxRef = addFormula(c, 'special.resistance.0', '实时气上限*10');
  assert.equal(maxRef.ok, true);
  c.special.hit.push({ id: 'qi_hit', name: '气命中', value: 0 });
  const aliasRef = addFormula(c, 'special.hit.0', '实时气*10');
  assert.equal(aliasRef.ok, true);
  d = derivedAfterNormalize(c);
  assert.equal(d.formulas.issues.length, 0);
  assert.equal(d.specials.armor.total, 404, '满气 4：明劲护甲 4 + 当前气*100 = 404');
  assert.equal(d.specials.resistance.total, 40, '气上限 4×10 = 40');
  assert.equal(d.specials.hit.total, 40, '「气」与「气上限」指向同一数值');
  const armorEntry = d.formulas.entries.find(entry => entry.path === 'special.armor.0');
  assert.equal(armorEntry.status, 'live');
  assert.equal(armorEntry.value, 400);

  c.currentQi = 2;
  d = derivedAfterNormalize(c);
  assert.deepEqual([d.qi.current, d.qi.max], [2, 4]);
  assert.equal(d.specials.armor.total, 204, '消耗到 2 后，明劲 4 + 当前气*100 = 204');
  assert.equal(d.formulas.entries.find(entry => entry.path === 'special.armor.0').value, 200);
  assert.equal(d.specials.resistance.total, 40, '气上限 40 不受消耗影响');
  assert.equal(d.specials.hit.total, 40);

  c.extraQi = [{ id: 'qi_extra', name: '额外气上限', value: 2 }];
  d = derivedAfterNormalize(c);
  assert.deepEqual([d.qi.current, d.qi.extra, d.qi.max], [2, 2, 6]);
  assert.equal(d.specials.armor.total, 204, '当前气仍为 2，护甲公式不变');
  assert.equal(d.specials.resistance.total, 60, '气上限 4+2=6 → 60');
  assert.equal(d.specials.hit.total, 60, '气别名随额外上限变化为 60');

  c.currentQi = null;
  d = derivedAfterNormalize(c);
  assert.deepEqual([d.qi.current, d.qi.max], [6, 6]);
  assert.equal(d.specials.armor.total, 604, '回满到 6 后，明劲 4 + 当前气*100 = 604');
  assert.equal(d.formulas.issues.length, 0);

  // 带官方技能「练气法」（被动：增加1点气上限）时，实时气上限*10 同步反映技能加成后的气上限。
  const lianqi = JSON.parse(fs.readFileSync(snapshotPath, 'utf8')).skills.find(skill => skill.name === '练气法');
  assert.ok(lianqi, '官方技能快照应包含练气法');
  c.skills = [{ id: 's_lianqi', name: lianqi.name, professionCode: lianqi.professionCode, fields: lianqi.fields, equipped: true }];
  d = derivedAfterNormalize(c);
  assert.equal(d.formulas.issues.length, 0);
  assert.deepEqual([d.qi.base, d.qi.extra, d.qi.skillBonus, d.qi.max, d.qi.current], [4, 2, 1, 7, 7], '基础 4 + 额外 2 + 练气法 1 = 7（回满）');
  assert.equal(d.skillBonuses.qi, 1);
  assert.equal(d.specials.resistance.total, 70, '实时气上限 7 × 10 = 70，已含技能加成');
  assert.equal(d.specials.hit.total, 70, '「气」别名同步为加成后的气上限 70');
  assert.equal(d.specials.armor.total, 704, '满气 7：明劲护甲 4 + 当前气*100 = 704');

  // 关闭技能加成总开关后技能加成撤销，实时算式跟随回落。
  c.skills[0].bonusEnabled = false;
  d = derivedAfterNormalize(c);
  assert.deepEqual([d.qi.skillBonus, d.qi.max, d.qi.current], [0, 6, 6]);
  assert.equal(d.specials.resistance.total, 60);
  assert.equal(d.specials.hit.total, 60);
  assert.equal(d.specials.armor.total, 604);
});
