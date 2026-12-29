import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openStore } from '../src/store.mjs';
import { createApp } from '../src/app.mjs';
import { createBlankCharacter, normalizeCharacter } from '../src/character-model.mjs';
import {
  ATTR_DEFS, REFERENCE, TALENT_GROWTH_RULES, computeDerived, reconcileTalentGrowth,
  talentGrowthStatus, chooseTalentGrowth, normalizeCurrentVital,
  ATTR_BOOST_SCHEDULE, pendingAttrBoost, chooseAttrBoost, pendingFarewell, chooseFarewell,
} from '../src/rules.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const snapshotPath = path.resolve(here, '..', 'data', 'official-skills.snapshot.json');
const indexPath = path.resolve(here, '..', '..', 'index.html');
const KEYS = ATTR_DEFS.map(def => def.key);
const clone = value => JSON.parse(JSON.stringify(value));

function talentVector(c) {
  return KEYS.map(key => c.attributes[key].talentItems.reduce((total, item) => total + Number(item.value || 0), 0));
}
function autoItems(c) {
  return KEYS.flatMap(key => c.attributes[key].talentItems.filter(item => item.auto === true));
}
function freshAtLevel(cls, level) {
  const c = createBlankCharacter('成长测试');
  c.profile.cls = cls;
  c.profile.level = level;
  return c; // normalizeCharacter/reconcile applies growth from baseLevel 1
}

test('升级成长规则与基准表八个战职一致，每升一级自动计入天赋且不追溯旧角色', () => {
  assert.deepEqual(Object.keys(TALENT_GROWTH_RULES).sort(), Array.from(REFERENCE.classes, cls => cls.name).sort());
  // 固定职业：每级各属性基础 +1，列出的属性再 +1（使该项该级共 +2）。
  const fixed = {
    魔法师: [1, 1, 1, 2, 1, 1, 1],
    科技战士: [1, 1, 1, 2, 1, 1, 1],
    契约人: [1, 1, 1, 1, 2, 1, 1],
    秘器师: [1, 1, 1, 1, 1, 2, 1],
    传承人: [1, 1, 2, 1, 1, 1, 1],
  };
  for (const [cls, expected] of Object.entries(fixed)) {
    let c = normalizeCharacter(freshAtLevel(cls, 1));
    assert.deepEqual(talentVector(c), [0, 0, 0, 0, 0, 0, 0], cls + ' 1级尚无升级成长');
    assert.equal(talentGrowthStatus(c), null);
    c = normalizeCharacter({ ...c, profile: { ...c.profile, level: 2 } });
    assert.deepEqual(talentVector(c), expected, cls + ' 升到2级自动成长一次');
    assert.equal(talentGrowthStatus(c), null, cls + ' 没有自选流程');
    assert.equal(autoItems(c).length, 7, cls + ' 每项属性各一条只读自动成长项');
    for (const item of autoItems(c)) {
      assert.equal(item.value, expected[KEYS.indexOf(item.autoAttr)]);
      assert.equal(item.autoPart, 'base');
      assert.equal(item.autoClass, cls);
      assert.equal(item.autoCount, 1);
      assert.deepEqual([item.autoLevelFrom, item.autoLevelTo], [2, 2]);
      assert.equal(item.fixed, false, '自动项不是初始固定项，但同样不可手改或移除');
    }
    c = normalizeCharacter({ ...c, profile: { ...c.profile, level: 4 } });
    assert.deepEqual(talentVector(c), expected.map(v => v * 3), cls + ' 直升4级按2/3/4三个等级各成长一次');
    assert.ok(autoItems(c).every(item => item.autoCount === 3 && item.autoLevelFrom === 2 && item.autoLevelTo === 4));
    c = normalizeCharacter({ ...c, profile: { ...c.profile, level: 1 } });
    assert.deepEqual(talentVector(c), [0, 0, 0, 0, 0, 0, 0], cls + ' 等级纠正回1级会撤回自动项');
    assert.deepEqual(autoItems(c), []);
  }
  // 旧角色缺少记账字段：以读取时的职业和等级为起点，绝不擅自补发 1→当前等级的成长。
  const legacy = normalizeCharacter({ profile: { name: '旧卡', cls: '超级使用者', level: 4 } });
  assert.deepEqual(legacy.talentGrowth, { cls: '超级使用者', baseLevel: 4, choices: [] });
  assert.deepEqual(talentVector(legacy), [0, 0, 0, 0, 0, 0, 0]);
  assert.equal(talentGrowthStatus(legacy), null);
  // 新建角色（createBlank 带记账状态）从1级起：升到5级会补记2、3、4、5级，共4次。
  const fresh = normalizeCharacter(freshAtLevel('超级使用者', 5));
  assert.deepEqual(talentVector(fresh), [8, 8, 8, 8, 8, 8, 8], '超级使用者每级全属性 +2，4次共 +8');
  assert.deepEqual(talentGrowthStatus(fresh), {
    cls: '超级使用者', pending: 4, nextLevel: 2, totalLevels: 4, options: KEYS, amount: 1,
  });
});

test('自选升级：超级使用者全属性+2并自选一项+1；武者/异能者按各自三选一；多级待选与降级回滚', () => {
  // 超级使用者：每次升级全属性 +2，并且自选一项属性额外 +1。
  let su = normalizeCharacter(freshAtLevel('超级使用者', 3)); // Lv.2、Lv.3 两次
  assert.deepEqual(talentVector(su), [4, 4, 4, 4, 4, 4, 4]);
  let status = talentGrowthStatus(su);
  assert.equal(status.pending, 2);
  assert.equal(status.nextLevel, 2);
  assert.deepEqual(status.options, ['strength', 'agility', 'constitution', 'intelligence', 'temperament', 'willpower', 'perception']);
  assert.equal(status.amount, 1);
  assert.deepEqual(chooseTalentGrowth(su, 'not-an-attr'), { ok: false, reason: 'invalid_attribute' });
  assert.equal(talentGrowthStatus(su).pending, 2, '非法属性不消耗选择次数');
  let chosen = chooseTalentGrowth(su, 'strength');
  assert.equal(chosen.ok, true); assert.equal(chosen.level, 2); assert.equal(chosen.pending.pending, 1); assert.equal(chosen.pending.nextLevel, 3);
  assert.deepEqual(talentVector(su), [5, 4, 4, 4, 4, 4, 4], '选中的力量额外 +1，其他仍为 +2/次');
  assert.deepEqual(su.talentGrowth.choices, [{ level: 2, attr: 'strength' }]);
  chosen = chooseTalentGrowth(su, 'perception');
  assert.equal(chosen.ok, true); assert.equal(chosen.level, 3); assert.equal(chosen.pending, null);
  assert.deepEqual(talentVector(su), [5, 4, 4, 4, 4, 4, 5], '两次自选可不同，累计保留');
  const strengthAuto = su.attributes.strength.talentItems.filter(item => item.auto);
  assert.deepEqual(strengthAuto.map(item => [item.autoPart, item.value, item.autoCount]), [['base', 4, 2], ['choice', 1, 1]]);
  assert.deepEqual(strengthAuto[1].autoLevels, [2]);
  assert.deepEqual(chooseTalentGrowth(su, 'agility'), { ok: false, reason: 'no_pending_choice' });
  // 升到4级：新增一级全属性+2，并出现一个新的自选（Lv.4）。
  su.profile.level = 4; reconcileTalentGrowth(su);
  assert.deepEqual(talentVector(su), [7, 6, 6, 6, 6, 6, 7]);
  assert.deepEqual(talentGrowthStatus(su), { cls: '超级使用者', pending: 1, nextLevel: 4, totalLevels: 3, options: KEYS, amount: 1 });
  // 降回3级：Lv.4的自动成长与其待选/已选一并撤回，Lv.2/3保留。
  su.profile.level = 3; reconcileTalentGrowth(su);
  assert.deepEqual(talentVector(su), [5, 4, 4, 4, 4, 4, 5]);
  assert.equal(talentGrowthStatus(su), null);
  assert.deepEqual(su.talentGrowth.choices, [{ level: 2, attr: 'strength' }, { level: 3, attr: 'perception' }]);
  // 再次降到1级：全部自动项与选择清空；重新升到2级重新等待自选。
  su.profile.level = 1; reconcileTalentGrowth(su);
  assert.deepEqual(talentVector(su), [0, 0, 0, 0, 0, 0, 0]);
  assert.deepEqual(autoItems(su), []);
  assert.deepEqual(su.talentGrowth.choices, []);
  su.profile.level = 2; reconcileTalentGrowth(su);
  assert.equal(talentGrowthStatus(su).pending, 1);
  assert.deepEqual(talentVector(su), [2, 2, 2, 2, 2, 2, 2]);

  // 武者：每级所有属性 +1，再在力量/敏捷/体质自选一项额外 +1（选中项该级共+2）。
  let wuzhe = normalizeCharacter(freshAtLevel('武者', 2));
  status = talentGrowthStatus(wuzhe);
  assert.deepEqual(status.options, ['strength', 'agility', 'constitution']);
  assert.deepEqual(status.options.length, 3);
  assert.deepEqual(talentVector(wuzhe), [1, 1, 1, 1, 1, 1, 1]);
  assert.equal(chooseTalentGrowth(wuzhe, 'intelligence').ok, false, '武者不能选智力');
  assert.equal(chooseTalentGrowth(wuzhe, 'agility').ok, true);
  assert.deepEqual(talentVector(wuzhe), [1, 2, 1, 1, 1, 1, 1]);
  wuzhe.profile.level = 4; reconcileTalentGrowth(wuzhe);
  assert.deepEqual(talentVector(wuzhe), [3, 4, 3, 3, 3, 3, 3], '再加Lv.3/4两级基础后敏捷多1、仍待选自选');
  assert.deepEqual(talentGrowthStatus(wuzhe), { cls: '武者', pending: 2, nextLevel: 3, totalLevels: 3, options: ['strength', 'agility', 'constitution'], amount: 1 });
  chooseTalentGrowth(wuzhe, 'agility'); chooseTalentGrowth(wuzhe, 'strength');
  assert.deepEqual(talentVector(wuzhe), [4, 5, 3, 3, 3, 3, 3]);
  assert.equal(talentGrowthStatus(wuzhe), null);
  const agilityChoice = wuzhe.attributes.agility.talentItems.find(item => item.autoPart === 'choice');
  assert.deepEqual([agilityChoice.value, agilityChoice.autoCount, agilityChoice.autoLevels], [2, 2, [2, 3]]);
  assert.equal(wuzhe.attributes.intelligence.talentItems.some(item => item.autoPart === 'choice'), false);

  // 异能者：每级所有属性 +1，再在智力/意志/气质自选一项额外 +1。
  const yineng = normalizeCharacter(freshAtLevel('异能者', 4));
  status = talentGrowthStatus(yineng);
  assert.deepEqual(status.options, ['intelligence', 'willpower', 'temperament']);
  assert.equal(status.pending, 3);
  assert.deepEqual(talentVector(yineng), [3, 3, 3, 3, 3, 3, 3]);
  assert.equal(chooseTalentGrowth(yineng, 'strength').ok, false);
  assert.equal(chooseTalentGrowth(yineng, 'intelligence').ok, true); // Lv.2
  assert.equal(chooseTalentGrowth(yineng, 'temperament').ok, true); // Lv.3
  assert.equal(chooseTalentGrowth(yineng, 'willpower').ok, true); // Lv.4
  assert.deepEqual(talentVector(yineng), [3, 3, 3, 4, 4, 4, 3]);
  assert.equal(talentGrowthStatus(yineng), null);
});

test('角色规范化：保留旧手填天赋/初始属性，自动项只读聚合、幂等且不重复；当前值字段默认null', () => {
  const legacyRaw = {
    profile: { name: '旧卡', cls: '魔法师', level: 4 },
    attributes: {
      strength: {
        talentItems: [
          { name: '初始力量', value: 5, fixed: true },
          { name: '手填升级', value: 2 },
        ],
        extraItems: [{ name: '作品调整', value: -1 }],
      },
      intelligence: { talentItems: [{ name: '初始智力', value: 3, fixed: true }] },
    },
  };
  const legacy = normalizeCharacter(legacyRaw);
  assert.deepEqual(legacy.talentGrowth, { cls: '魔法师', baseLevel: 4, choices: [] });
  assert.equal(legacy.currentHp, null);
  assert.equal(legacy.currentSp, null);
  assert.deepEqual(legacy.attributes.strength.talentItems.map(item => [item.name, item.value]), [['初始力量', 5], ['手填升级', 2]], '旧手填项与固定项完整保留');
  assert.deepEqual(legacy.attributes.strength.extraItems.map(item => [item.name, item.value]), [['作品调整', -1]]);
  assert.equal(autoItems(legacy).length, 0, '旧角色读取时不追溯生成自动项');
  let d = computeDerived(legacy);
  assert.equal(d.attributes.strength.total, 6, '手填天赋7 + 属性调整−1');
  assert.equal(d.hp.current, 0, '未选职业无上限');
  assert.deepEqual(normalizeCharacter(clone(legacy)), legacy, '规范化幂等');

  // 新建角色走新记账：即使调用方只改职业/等级，normalize 也会自动补齐成长与待选。
  const fresh = createBlankCharacter('新人');
  assert.deepEqual(fresh.talentGrowth, { cls: '', baseLevel: 1, choices: [] });
  assert.equal(fresh.currentHp, null); assert.equal(fresh.currentSp, null);
  fresh.profile.cls = '魔法师'; fresh.profile.level = 4;
  fresh.attributes.intelligence.talentItems.push({ id: 'manual_keep', name: '背景天赋', value: 1, fixed: false });
  const once = normalizeCharacter(clone(fresh));
  const twice = normalizeCharacter(clone(once));
  assert.deepEqual(twice, once, '重复读取/保存幂等，不会重复添加自动项');
  const intAutos = once.attributes.intelligence.talentItems.filter(item => item.auto === true);
  assert.equal(intAutos.length, 1, '同一属性多级自动成长聚合为一条自动项');
  assert.deepEqual(intAutos.map(item => [item.id, item.name, item.value, item.autoPart, item.autoCount, item.autoLevelFrom, item.autoLevelTo]), [
    ['auto_growth_base_intelligence', '升级自动成长 Lv.2–Lv.4（×3）', 6, 'base', 3, 2, 4],
  ]);
  assert.deepEqual(once.attributes.intelligence.talentItems.map(item => [item.name, item.value, Boolean(item.auto)]), [['初始智力', 0, false], ['背景天赋', 1, false], ['升级自动成长 Lv.2–Lv.4（×3）', 6, true]]);
  assert.equal(autoItems(once).length, 7);
  assert.equal(once.attributes.strength.talentItems.find(item => item.auto).value, 3, '力量每级 +1，三级共+3');
  assert.deepEqual(computeDerived(once).attributes.intelligence.total, 7, '背景天赋1 + 自动成长6');
  // 清理旧/伪自动项后仍按跟踪状态重建；无效选择被丢弃。
  const tampered = clone(once);
  tampered.talentGrowth.choices = [{ level: 2, attr: 'strength' }, { level: 2, attr: 'willpower' }, { level: 99, attr: 'intelligence' }];
  tampered.attributes.strength.talentItems.push({ id: 'fake', name: '旧自动项', value: 999, auto: true });
  const cleaned = normalizeCharacter(tampered);
  assert.deepEqual(cleaned.talentGrowth.choices, []);
  assert.equal(cleaned.attributes.strength.talentItems.some(item => item.id === 'fake'), false);
  assert.equal(autoItems(cleaned).length, 7);
  assert.equal(normalizeCurrentVital(0), 0);
  assert.equal(normalizeCurrentVital('12.5'), 12.5);
  assert.equal(normalizeCurrentVital(-3), 0);
  assert.equal(normalizeCurrentVital(undefined), null);
  assert.equal(normalizeCurrentVital(''), null);
});

test('派生的当前/上限与技能代价：生命／精神力可消耗回复，代偿与铸造魂力只扣上限且不可靠回满恢复', () => {
  let c = normalizeCharacter(freshAtLevel('契约人', 4));
  let d = computeDerived(c);
  assert.deepEqual([d.hp.base, d.hp.talentPer, d.hp.talentContribution, d.hp.total, d.hp.max, d.hp.current, d.hp.cost], [15, 3, 12, 27, 27, 27, 0]);
  assert.deepEqual([d.sp.base, d.sp.talentPer, d.sp.talentContribution, d.sp.total, d.sp.max, d.sp.current, d.sp.cost], [15, 9, 36, 51, 51, 51, 0]);
  // 消耗与回复只改当前值；null = 未消耗，跟随上限。
  c.currentHp = 10; c.currentSp = 0; d = computeDerived(c);
  assert.deepEqual([d.hp.current, d.hp.max, d.hp.total, d.sp.current, d.sp.max, d.sp.total], [10, 27, 27, 0, 51, 51]);
  c.currentHp = 100; c.currentSp = -9; d = computeDerived(c);
  assert.deepEqual([d.hp.current, d.sp.current], [27, 0], '派生把当前值夹在 0…上限');
  c.currentHp = 10; c.currentSp = 5; d = computeDerived(c);
  assert.deepEqual([d.hp.current, d.sp.current], [10, 5]);

  // 契约书 25精神力：扣除精神力上限 25（51→26），当前仍是已经消耗后的 5；生命上限完全不受影响。
  c.skills = [{ id: 'contract_1', name: '抚慰', professionCode: 'qiyue', fields: { 代偿: '25精神力' } }];
  d = computeDerived(c);
  assert.deepEqual([d.sp.beforeCost, d.sp.cost, d.sp.max, d.sp.total, d.sp.current, d.hp.max, d.hp.cost, d.hp.current], [51, 25, 26, 26, 5, 27, 0, 10]);
  // 直接改文字为 25生命值：改扣生命值上限（27→2），当前值10被新上限夹到2；精神上限回到51。
  c.skills[0].fields['代偿'] = '25生命值';
  d = computeDerived(c);
  assert.deepEqual([d.hp.beforeCost, d.hp.cost, d.hp.max, d.hp.total, d.hp.current, d.sp.max, d.sp.cost, d.sp.current], [27, 25, 2, 2, 2, 51, 0, 5]);
  assert.equal(c.currentHp, 10, '派生绝不改写角色记录的当前值/上限来源');
  // 超额的代价：上限于0而非负数，当前也0；costExceeded 供 UI/插件警告。
  c.skills[0].fields['代偿'] = '100生命值'; d = computeDerived(c);
  assert.equal(d.hp.cost, 100); assert.equal(d.hp.costExceeded, true); assert.equal(d.hp.total, 0); assert.equal(d.hp.max, 0); assert.equal(d.hp.current, 0);
  // 卸下/删除技能释放上限，不消耗角色记录的当前值：生命回到27，已消耗到10的当前值随之为10/27。
  c.skills = []; d = computeDerived(c);
  assert.deepEqual([d.hp.costExceeded, d.hp.max, d.hp.current], [false, 27, 10]);

  // 秘器师铸造魂力：同样只从精神力上限扣除；当前值不会在代价之外再被减一遍。
  const artisan = normalizeCharacter(freshAtLevel('秘器师', 4));
  const beforeForge = computeDerived(artisan);
  artisan.currentSp = 12;
  artisan.skills = [{ id: 'forge_1', name: '魂技样本', professionCode: 'miqi', fields: { 铸造魂力: '20' } }];
  const forged = computeDerived(artisan);
  assert.equal(forged.sp.cost, 20);
  assert.equal(forged.sp.total, beforeForge.sp.total - 20);
  assert.equal(forged.sp.max, forged.sp.total);
  assert.equal(forged.sp.current, 12, '当前值12独立于上限扣减，不会变成 max(0,12−50)');
  artisan.currentSp = null;
  assert.equal(computeDerived(artisan).sp.current, forged.sp.max, '未消耗时当前值跟随扣除后的可用上限');
  // 卸下魂技后上限恢复，当前值恢复到未消耗的满值（null 跟随）。
  artisan.skills = [];
  const released = computeDerived(artisan);
  assert.equal(released.sp.cost, 0);
  assert.equal(released.sp.max, beforeForge.sp.total);
  assert.equal(released.sp.current, beforeForge.sp.total);
});

test('角色 API 持久化升级自动成长、待选自选与当前生命/精神力', async t => {
  const store = openStore({ dbPath: ':memory:', snapshotPath });
  store.seedOfficialFromFile(snapshotPath);
  const server = createApp({ store, indexPath });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  async function call(method, route, body) {
    const init = { method, headers: {} };
    if (body !== undefined) { init.headers['content-type'] = 'application/json'; init.body = JSON.stringify(body); }
    const response = await fetch(base + route, init);
    const text = await response.text(); let json = null; try { json = text ? JSON.parse(text) : null; } catch {}
    return { status: response.status, json };
  }
  const state = async id => (await call('GET', `/api/v1/characters/${id}`)).json;
  const derived = async id => (await call('GET', `/api/v1/characters/${id}/derived`)).json.derived;

  // 新角色（frontend createBlank 带 talentGrowth）选超级使用者、直接填2级：后端自动生成全属性+2并留下一次自选提醒。
  const fresh = createBlankCharacter('升级接口');
  fresh.profile.cls = '超级使用者'; fresh.profile.level = 2;
  const created = await call('POST', '/api/v1/characters', { character: fresh });
  assert.equal(created.status, 201, JSON.stringify(created.json));
  const id = created.json.character.id;
  assert.deepEqual(talentVector(created.json.character), [2, 2, 2, 2, 2, 2, 2]);
  assert.equal(created.json.character.talentGrowth.choices.length, 0);
  assert.equal(talentGrowthStatus(created.json.character).pending, 1);
  assert.equal(created.json.character.currentHp, null);
  let d = await derived(id);
  assert.deepEqual([d.hp.total, d.hp.max, d.hp.current, d.sp.total, d.sp.max, d.sp.current], [14, 14, 14, 14, 14, 14]);

  // 原样回传（带自动项）不会重复叠加；改写当前值并保存后，接口往返与派生一致。
  let current = await state(id);
  current.character.currentHp = 5; current.character.currentSp = 0;
  let put = await call('PUT', `/api/v1/characters/${id}`, { character: current.character, baseRevision: current.revision });
  assert.equal(put.status, 200, JSON.stringify(put.json));
  assert.equal(put.json.revision, 2);
  assert.deepEqual(talentVector(put.json.character), [2, 2, 2, 2, 2, 2, 2], 'PUT 往返后自动成长不翻倍');
  assert.deepEqual([put.json.character.currentHp, put.json.character.currentSp], [5, 0]);
  d = await derived(id);
  assert.deepEqual([d.hp.current, d.hp.max, d.hp.total, d.sp.current, d.sp.max, d.sp.total], [5, 14, 14, 0, 14, 14]);

  // 等级2→3：后端 PUT 规范化自动追加一级，全属性再+2，并多出一次待选自选；当前值保留。
  let next = clone(put.json.character);
  next.profile.level = 3;
  put = await call('PUT', `/api/v1/characters/${id}`, { character: next, baseRevision: 2 });
  assert.equal(put.status, 200, JSON.stringify(put.json));
  assert.equal(put.json.revision, 3);
  assert.deepEqual(talentVector(put.json.character), [4, 4, 4, 4, 4, 4, 4]);
  assert.deepEqual(talentGrowthStatus(put.json.character), { cls: '超级使用者', pending: 2, nextLevel: 2, totalLevels: 2, options: KEYS, amount: 1 });
  assert.deepEqual([put.json.character.currentHp, put.json.character.currentSp], [5, 0]);
  d = await derived(id);
  assert.deepEqual([d.hp.max, d.hp.current, d.sp.max, d.sp.current], [32, 5, 32, 0]);

  // 记录一次自选（如网页点击力量给最早待选的Lv.2）后回传：力量额外+1并持久化；重读幂等。
  next = clone(put.json.character);
  next.talentGrowth.choices.push({ level: 2, attr: 'strength' });
  put = await call('PUT', `/api/v1/characters/${id}`, { character: next, baseRevision: 3 });
  assert.equal(put.status, 200, JSON.stringify(put.json));
  assert.deepEqual(talentVector(put.json.character), [5, 4, 4, 4, 4, 4, 4]);
  assert.deepEqual(put.json.character.talentGrowth, { cls: '超级使用者', baseLevel: 1, choices: [{ level: 2, attr: 'strength' }] });
  assert.equal(talentGrowthStatus(put.json.character).pending, 1);
  const reread = await state(id);
  assert.deepEqual(reread.character, put.json.character, '再次读取不会重复生成自动项或改变选择');
  d = await derived(id);
  assert.deepEqual([d.attributes.strength.talent, d.attributes.strength.total, d.hp.total, d.hp.current], [5, 5, 32, 5]);
  // 原命令 API 的派生结果仍以 total 表示扣除技能代价后的可用上限（兼容旧插件），max 为同值别名，current 才是可消耗的当前值。
  assert.equal(d.hp.total, d.hp.max);
  assert.equal(d.hp.current, 5);
});

test('属性提升里程碑表：八职业节点与点数完整覆盖', () => {
  assert.deepEqual(Object.keys(ATTR_BOOST_SCHEDULE).sort(), Array.from(REFERENCE.classes, cls => cls.name).sort());
  assert.deepEqual(ATTR_BOOST_SCHEDULE['武者'], [{ level: 6, bonus: 2 }, { level: 12, bonus: 5 }]);
  assert.deepEqual(ATTR_BOOST_SCHEDULE['异能者'], [{ level: 6, bonus: 2 }, { level: 12, bonus: 5 }]);
  assert.deepEqual(ATTR_BOOST_SCHEDULE['魔法师'], [{ level: 4, bonus: 2 }, { level: 7, bonus: 2 }, { level: 12, bonus: 5 }]);
  assert.deepEqual(ATTR_BOOST_SCHEDULE['科技战士'], [{ level: 1, bonus: 2 }, { level: 6, bonus: 5 }, { level: 11, bonus: 10 }]);
  assert.deepEqual(ATTR_BOOST_SCHEDULE['契约人'], [{ level: 4, bonus: 2 }, { level: 8, bonus: 2 }, { level: 12, bonus: 5 }]);
  assert.deepEqual(ATTR_BOOST_SCHEDULE['秘器师'], [{ level: 4, bonus: 2 }, { level: 6, bonus: 2 }, { level: 12, bonus: 5 }]);
  assert.equal(ATTR_BOOST_SCHEDULE['传承人'].length, 13, '传承人 Lv.2 至 Lv.14 每级一个里程碑');
  assert.deepEqual(ATTR_BOOST_SCHEDULE['传承人'].map(item => item.level), Array.from({ length: 13 }, (_, index) => index + 2));
  assert.ok(ATTR_BOOST_SCHEDULE['传承人'].every(item => item.bonus === 2));
  assert.deepEqual(ATTR_BOOST_SCHEDULE['超级使用者'], [], '超级使用者没有属性提升里程碑');
});

test('属性提升快照：魔法师 Lv.4 按当级天赋快照结算，自选两项必须不同，升级不回头改写快照', () => {
  let c = normalizeCharacter(freshAtLevel('魔法师', 4)); // 新建角色从 Lv.1 起步，计入 Lv.2/3/4 常规成长
  let pending = pendingAttrBoost(c);
  assert.ok(pending, '魔法师 Lv.4 应触发属性提升');
  assert.deepEqual([pending.cls, pending.level, pending.bonus], ['魔法师', 4, 2]);
  assert.equal(pending.pending, 1);
  assert.equal(pending.totalMilestones, 1);
  assert.equal(pending.blockedByTalentChoice, false, '魔法师没有常规自选天赋');
  assert.deepEqual(pending.snapshot, {
    strength: 3, agility: 3, constitution: 3, intelligence: 6, temperament: 3, willpower: 3, perception: 3,
  }, 'Lv.4 快照：全属性 +3，智力因固定 +1 共 +6');

  assert.deepEqual(chooseAttrBoost(c, ['intelligence', 'intelligence']), { ok: false, reason: 'invalid_attribute' }, '不能选两项相同属性');
  assert.deepEqual(chooseAttrBoost(c, ['intelligence']), { ok: false, reason: 'invalid_attribute' }, '必须选满两项');
  assert.deepEqual(chooseAttrBoost(c, ['intelligence', 'not-an-attr']), { ok: false, reason: 'invalid_attribute' });
  assert.equal(pendingAttrBoost(c).level, 4, '非法选择不消耗里程碑');

  const chosen = chooseAttrBoost(c, ['intelligence', 'willpower']);
  assert.equal(chosen.ok, true);
  assert.deepEqual([chosen.level, chosen.bonus], [4, 2]);
  assert.deepEqual(chosen.attrs, ['intelligence', 'willpower']);
  assert.deepEqual(chosen.snapshot, pending.snapshot);
  assert.equal(chosen.pending, null, 'Lv.4 之后下一个里程碑 Lv.7 尚未触发');
  let d = computeDerived(c);
  assert.equal(d.attributes.intelligence.talent, 8, 'Lv.4 智力天赋 6 + 自选 2');
  assert.equal(d.attributes.intelligence.extra, 14, 'Lv.4 智力快照 6×2 + 2');
  assert.equal(d.attributes.intelligence.total, 22);
  assert.equal(d.attributes.willpower.talent, 5, '意志天赋 3 + 2');
  assert.equal(d.attributes.willpower.extra, 8, '意志快照 3×2 + 2');
  assert.equal(d.attributes.willpower.total, 13);
  for (const key of ['strength', 'agility', 'constitution', 'temperament', 'perception']) {
    assert.deepEqual([d.attributes[key].talent, d.attributes[key].extra, d.attributes[key].total], [3, 3, 6], key + ' 未选中：天赋仍为 3，额外为快照 3');
  }

  // 升到 Lv.5：常规成长继续推进，但 Lv.4 已确认的快照定值不随等级回头改写。
  c.profile.level = 5;
  reconcileTalentGrowth(c);
  d = computeDerived(c);
  assert.deepEqual(c.talentGrowth.boosts.map(boost => [boost.level, boost.bonus, boost.attrs]), [[4, 2, ['intelligence', 'willpower']]]);
  assert.deepEqual(c.talentGrowth.farewell, { attr: 'intelligence' }, 'Lv.5 智力唯一最高，自动选定告别平凡');
  assert.equal(c.talentGrowth.boosts[0].snapshot.intelligence, 6, 'Lv.4 快照智力仍为 6');
  assert.equal(c.attributes.intelligence.extraItems.find(item => item.id === 'auto_boost_attr_4_intelligence').value, 14, 'Lv.4 智力额外项保持 14');
  assert.equal(c.attributes.intelligence.extraItems.some(item => item.id === 'auto_boost_attr_4_willpower'), false, '智力的额外项列表不混入意志的自动项');
  assert.equal(c.attributes.willpower.extraItems.find(item => item.id === 'auto_boost_attr_4_willpower').value, 8, 'Lv.4 意志额外项保持 8');
  assert.equal(c.attributes.strength.extraItems.find(item => item.id === 'auto_boost_attr_4_strength').value, 3, 'Lv.4 力量额外项保持快照 3');
  assert.equal(c.attributes.intelligence.talentItems.find(item => item.id === 'auto_growth_base_intelligence').value, 8, 'Lv.5 常规成长：智力 2×4=8');
  assert.equal(c.attributes.intelligence.talentItems.find(item => item.id === 'auto_boost_talent_4_intelligence').value, 2, 'Lv.4 自选天赋项固定为 2');
  assert.equal(d.attributes.intelligence.talent, 10, 'Lv.5：常规成长 8 + Lv.4 自选 2');
  assert.equal(d.attributes.intelligence.extra, 34, 'Lv.4 快照额外 14 + 自动告别平凡 20');
  assert.equal(d.attributes.intelligence.total, 44);
  assert.equal(d.attributes.strength.talent, 4);
  assert.equal(d.attributes.strength.extra, 3);
  assert.equal(d.attributes.strength.total, 7);
  assert.deepEqual(normalizeCharacter(clone(c)), normalizeCharacter(clone(normalizeCharacter(clone(c)))), '规范化往返幂次稳定');
});

test('属性提升顺序：武者 Lv.6 先完成截至本级的常规自选，才允许结算 Lv.6 里程碑', () => {
  let c = normalizeCharacter(freshAtLevel('武者', 6));
  let pending = pendingAttrBoost(c);
  assert.ok(pending);
  assert.deepEqual([pending.cls, pending.level, pending.bonus], ['武者', 6, 2]);
  assert.equal(pending.blockedByTalentChoice, true, 'Lv.2–Lv.6 共 5 次常规自选尚未选择');
  assert.deepEqual(pending.snapshot, { strength: 5, agility: 5, constitution: 5, intelligence: 5, temperament: 5, willpower: 5, perception: 5 });
  assert.deepEqual(chooseAttrBoost(c, ['strength', 'agility']), { ok: false, reason: 'blocked_by_talent_choice' });
  assert.equal(pendingAttrBoost(c).level, 6, '被阻塞时仍停留在同一个待选里程碑');

  let status = talentGrowthStatus(c);
  assert.equal(status.pending, 5);
  for (let level = 2; level <= 6; level += 1) {
    const result = chooseTalentGrowth(c, 'strength');
    assert.equal(result.ok, true);
    assert.equal(result.level, level, '依次结算 Lv.' + level + ' 的常规自选');
  }
  assert.equal(talentGrowthStatus(c), null);
  assert.deepEqual(c.talentGrowth.farewell, { attr: 'strength' }, '完成 Lv.2–6 自选后力量唯一最高，自动选定告别平凡');
  pending = pendingAttrBoost(c);
  assert.equal(pending.blockedByTalentChoice, false);
  assert.deepEqual(pending.snapshot, { strength: 10, agility: 5, constitution: 5, intelligence: 5, temperament: 5, willpower: 5, perception: 5 }, '快照含 5 级常规成长与 5 次力量自选');

  const chosen = chooseAttrBoost(c, ['strength', 'agility']);
  assert.equal(chosen.ok, true);
  assert.deepEqual([chosen.level, chosen.bonus], [6, 2]);
  assert.equal(chosen.pending, null, '下一个里程碑 Lv.12 尚未触发');
  const d = computeDerived(c);
  assert.deepEqual([d.attributes.strength.talent, d.attributes.strength.extra, d.attributes.strength.total], [12, 78, 90], '力量：基础 5 + 自选 5 + 提升 2；额外 = 明劲 36 + 快照 10×2+2 + 告别平凡 20');
  assert.deepEqual([d.attributes.agility.talent, d.attributes.agility.extra, d.attributes.agility.total], [7, 48, 55], '敏捷：基础 5 + 提升 2；额外 = 明劲 36 + 快照 5×2+2');
  assert.deepEqual([d.attributes.constitution.talent, d.attributes.constitution.extra, d.attributes.constitution.total], [5, 41, 46], '体质未选中：额外 = 明劲 36 + 快照 5');
  assert.deepEqual([d.attributes.intelligence.talent, d.attributes.intelligence.extra, d.attributes.intelligence.total], [5, 5, 10], '智力：基础成长 5 + 快照定值 5，明劲不影响智力');
  assert.equal(c.attributes.strength.extraItems.find(item => item.id === 'auto_boost_attr_6_strength').value, 22);
  assert.equal(c.attributes.strength.talentItems.find(item => item.id === 'auto_boost_talent_6_strength').value, 2);
});

test('属性提升起点与降级：科技战士 Lv.1 即可触发；降到里程碑以下自动撤回与幂等', () => {
  let tech = normalizeCharacter(freshAtLevel('科技战士', 1));
  assert.deepEqual(tech.talentGrowth, { cls: '科技战士', baseLevel: 1, choices: [] });
  let pending = pendingAttrBoost(tech);
  assert.ok(pending, '科技战士 Lv.1（baseLevel=1）就能触发 Lv.1 里程碑');
  assert.deepEqual([pending.cls, pending.level, pending.bonus, pending.pending, pending.totalMilestones], ['科技战士', 1, 2, 1, 1]);
  assert.equal(pending.blockedByTalentChoice, false);
  assert.deepEqual(pending.snapshot, { strength: 0, agility: 0, constitution: 0, intelligence: 0, temperament: 0, willpower: 0, perception: 0 });
  const techChosen = chooseAttrBoost(tech, ['strength', 'agility']);
  assert.equal(techChosen.ok, true);
  assert.equal(techChosen.level, 1);
  assert.equal(pendingAttrBoost(tech), null);
  let td = computeDerived(tech);
  assert.deepEqual([td.attributes.strength.talent, td.attributes.strength.extra, td.attributes.strength.total], [2, 2, 4], 'Lv.1 快照全 0：自选天赋 +2，额外 0×2+2');
  assert.deepEqual([td.attributes.agility.talent, td.attributes.agility.extra, td.attributes.agility.total], [2, 2, 4]);
  assert.deepEqual([td.attributes.constitution.talent, td.attributes.constitution.extra, td.attributes.constitution.total], [0, 0, 0]);
  assert.equal(normalizeCharacter(clone(tech)).profile.cls, '科技战士');
  assert.deepEqual(talentVector(normalizeCharacter(clone(tech))), [2, 2, 0, 0, 0, 0, 0]);
  const techRound = normalizeCharacter(clone(tech));
  assert.deepEqual(normalizeCharacter(clone(techRound)), techRound, '含 Lv.1 提升的卡片规范化往返幂等');

  // 魔法师 Lv.4 已确认提升后降回 Lv.3：Lv.4 的自动天赋、自动额外项与快照全部撤回。
  let mage = normalizeCharacter(freshAtLevel('魔法师', 4));
  assert.equal(chooseAttrBoost(mage, ['intelligence', 'willpower']).ok, true);
  assert.equal(computeDerived(mage).attributes.intelligence.total, 22);
  mage.profile.level = 3;
  const lowered = normalizeCharacter(clone(mage));
  assert.equal('boosts' in lowered.talentGrowth, false, '降级后移除已失效的 boosts 记录');
  let d = computeDerived(lowered);
  assert.deepEqual([d.attributes.intelligence.talent, d.attributes.intelligence.extra, d.attributes.intelligence.total], [4, 0, 4], 'Lv.3 常规成长：智力 2×2=4，提升已撤回');
  assert.deepEqual([d.attributes.willpower.talent, d.attributes.willpower.extra, d.attributes.willpower.total], [2, 0, 2]);
  assert.deepEqual([d.attributes.strength.talent, d.attributes.strength.extra, d.attributes.strength.total], [2, 0, 2]);
  assert.equal(pendingAttrBoost(lowered), null, 'Lv.3 低于 Lv.4 里程碑，不再有待选');
  for (const key of KEYS) {
    assert.equal(lowered.attributes[key].extraItems.some(item => item.auto && item.autoPart === 'boost_attr'), false, key + ' 的 Lv.4 提升额外项应撤回');
    assert.equal(lowered.attributes[key].talentItems.some(item => item.auto && item.autoPart === 'boost_talent'), false, key + ' 的 Lv.4 提升自选天赋项应撤回');
  }
  assert.deepEqual(normalizeCharacter(clone(lowered)), lowered, '降级后的卡片规范化幂等');
});

test('告别平凡与超凡属性：唯一最高自动选定，并列最高才待选，可改选，降级撤回', () => {
  let c = normalizeCharacter(freshAtLevel('魔法师', 4));
  assert.equal(chooseAttrBoost(c, ['intelligence', 'willpower']).ok, true, '先确认 Lv.4 属性提升');
  c.profile.level = 5;
  c = normalizeCharacter(clone(c));
  assert.deepEqual(c.talentGrowth.farewell, { attr: 'intelligence' }, 'Lv.5 智力唯一最高，自动选定为超凡属性');
  assert.equal(pendingFarewell(c), null, '唯一最高自动选定后不再返回待选');
  let d = computeDerived(c);
  assert.equal(d.transcendentAttr, 'intelligence');
  assert.equal(d.attributes.intelligence.transcendent, true);
  assert.equal(d.attributes.intelligence.dice, 'D100');
  assert.equal(d.attributes.intelligence.extra, 34, 'Lv.4 快照额外 14 + 告别平凡 20');
  assert.equal(d.attributes.intelligence.total, 44);
  assert.equal(d.attributes.intelligence.talent, 10);
  const autoFarewellItems = c.attributes.intelligence.extraItems.filter(item => item.auto && item.autoPart === 'farewell');
  assert.equal(autoFarewellItems.length, 1);
  assert.equal(autoFarewellItems[0].value, 20);
  assert.equal(autoFarewellItems[0].name, '告别平凡（超凡属性 +20）');
  for (const key of KEYS.filter(key => key !== 'intelligence')) {
    assert.equal(d.attributes[key].transcendent === undefined, true, key + ' 不带 transcendent 字段');
    assert.equal(d.attributes[key].dice === undefined, true, key + ' 不带 dice 字段');
  }

  // 5 级及以上仍可手动改选：旧的 +20 自动项与超凡标记完整迁移。
  const switched = chooseFarewell(c, 'strength');
  assert.equal(switched.ok, true);
  d = computeDerived(c);
  assert.equal(d.transcendentAttr, 'strength');
  assert.equal(d.attributes.strength.transcendent, true);
  assert.equal(d.attributes.strength.dice, 'D100');
  assert.equal(d.attributes.strength.talent, 4);
  assert.equal(d.attributes.strength.extra, 23, '原额外 3 + 告别平凡 20');
  assert.equal(d.attributes.strength.total, 27);
  assert.equal(d.attributes.intelligence.transcendent === undefined, true, '改选后旧属性不再带 transcendent 标记');
  assert.equal(d.attributes.intelligence.dice === undefined, true);
  assert.equal(d.attributes.intelligence.extra, 14, '旧属性的 +20 自动项已撤回');
  assert.equal(d.attributes.intelligence.total, 24);
  assert.equal(c.attributes.strength.extraItems.filter(item => item.auto && item.autoPart === 'farewell').length, 1);
  assert.equal(c.attributes.intelligence.extraItems.some(item => item.auto && item.autoPart === 'farewell'), false);
  assert.equal(pendingFarewell(c), null, '已选定后不再待选');

  // 降回 Lv.4：+20 与超凡标记一并撤回。
  c.profile.level = 4;
  c = normalizeCharacter(clone(c));
  d = computeDerived(c);
  assert.equal(d.transcendentAttr, null);
  assert.equal('farewell' in c.talentGrowth, false, '低于 Lv.5 时移除告别平凡记录');
  assert.equal(d.attributes.strength.transcendent === undefined, true);
  assert.equal(d.attributes.strength.dice === undefined, true);
  assert.deepEqual([d.attributes.strength.talent, d.attributes.strength.extra, d.attributes.strength.total], [3, 3, 6], 'Lv.4 常规成长 3 + Lv.4 快照额外 3，无 +20');
  assert.equal(d.attributes.intelligence.total, 22);
  assert.equal(KEYS.some(key => c.attributes[key].extraItems.some(item => item.auto && item.autoPart === 'farewell')), false);
  assert.equal(pendingFarewell(c), null, 'Lv.4 不再触发告别平凡');

  // 并列最高：升到 Lv.5 且无前置阻塞时不自动选定，待选包含全部并列最高属性，玩家选择后生效。
  let tie = normalizeCharacter(freshAtLevel('魔法师', 4));
  assert.equal(chooseAttrBoost(tie, ['intelligence', 'willpower']).ok, true);
  tie.attributes.strength.extraItems.push({ id: 'tie_bonus', name: '并列补差', value: 17 });
  tie.profile.level = 5;
  tie = normalizeCharacter(clone(tie));
  assert.equal('farewell' in tie.talentGrowth, false, '并列最高不自动选定');
  const tiePending = pendingFarewell(tie);
  assert.ok(tiePending, '并列最高时返回待选对象');
  assert.equal(tiePending.blockedByEarlier, false, '无前置阻塞');
  assert.equal(tiePending.totals.strength, 24);
  assert.equal(tiePending.totals.intelligence, 24);
  assert.deepEqual(tiePending.highestAttrs, ['strength', 'intelligence'], '力量与智力并列最高时都列入');
  assert.equal(tiePending.suggestedAttr, 'strength');
  const tieChosen = chooseFarewell(tie, 'strength');
  assert.equal(tieChosen.ok, true);
  assert.equal(tieChosen.attr, 'strength');
  d = computeDerived(tie);
  assert.equal(d.transcendentAttr, 'strength');
  assert.equal(d.attributes.strength.transcendent, true);
  assert.equal(d.attributes.strength.dice, 'D100');
  assert.equal(d.attributes.strength.extra, 40, '快照额外 3 + 并列补差 17 + 告别平凡 20');
  assert.equal(d.attributes.strength.total, 44);
  assert.equal(d.attributes.intelligence.transcendent === undefined, true, '未选中的并列最高项不带超凡标记');
  assert.equal(d.attributes.intelligence.total, 24);
  assert.equal(pendingFarewell(tie), null, '玩家选择后不再待选');

  // 前置成长未完成时即使唯一最高也不自动选定（阻塞状态）；完成前置提升后自动选定。
  let blocked = normalizeCharacter(freshAtLevel('魔法师', 5));
  assert.equal('farewell' in blocked.talentGrowth, false, 'Lv.4 属性提升未完成时不自动选定');
  const blockedPending = pendingFarewell(blocked);
  assert.ok(blockedPending, '被前置成长阻塞时仍返回待选对象');
  assert.equal(blockedPending.blockedByEarlier, true);
  assert.deepEqual(blockedPending.highestAttrs, ['intelligence'], '阻塞时仍报告当前唯一最高属性');
  assert.equal(chooseAttrBoost(blocked, ['intelligence', 'willpower']).ok, true, '完成 Lv.4 属性提升');
  assert.deepEqual(blocked.talentGrowth.farewell, { attr: 'intelligence' }, '前置完成后自动选定唯一最高属性');
  assert.equal(pendingFarewell(blocked), null);
  d = computeDerived(blocked);
  assert.equal(d.transcendentAttr, 'intelligence');
  assert.equal(d.attributes.intelligence.extra, 34);

  // 武者手动补高力量使其唯一最高：完成 Lv.2–5 常规自选后同样自动选定力量。
  let w = normalizeCharacter(freshAtLevel('武者', 5));
  assert.equal(chooseTalentGrowth(w, 'agility').ok, true);
  assert.equal(chooseTalentGrowth(w, 'agility').ok, true);
  assert.equal(chooseTalentGrowth(w, 'agility').ok, true);
  assert.equal('farewell' in w.talentGrowth, false, '仍有 Lv.5 常规自选待选时不自动选定');
  assert.equal(pendingFarewell(w).blockedByEarlier, true);
  w.attributes.strength.extraItems.push({ id: 'wuzhe_str_push', name: '额外力量', value: 10 });
  assert.equal(chooseTalentGrowth(w, 'agility').ok, true);
  assert.deepEqual(w.talentGrowth.farewell, { attr: 'strength' }, '力量 39 超过敏捷 33 成为唯一最高，自动选定');
  assert.equal(pendingFarewell(w), null);
  d = computeDerived(w);
  assert.equal(d.transcendentAttr, 'strength');
  assert.equal(d.attributes.strength.transcendent, true);
  assert.equal(d.attributes.strength.dice, 'D100');
  assert.equal(d.attributes.strength.extra, 55, '明劲 25 + 额外力量 10 + 告别平凡 20');
  assert.equal(d.attributes.strength.total, 59, '天赋 4 + 额外 55');
});

test('明劲与修行：1 级起按职业等级平方与等级自动生效，转职彻底清理且规范化幂等', () => {
  // 武者【明劲】：力量、敏捷、体质 +Lv²；护甲、全能增伤 +Lv。
  let w = normalizeCharacter(freshAtLevel('武者', 1));
  let d = computeDerived(w);
  for (const key of ['strength', 'agility', 'constitution']) {
    assert.deepEqual([d.attributes[key].extra, d.attributes[key].total], [1, 1], 'Lv.1 明劲：' + key + ' +1');
    const passive = w.attributes[key].extraItems.filter(item => item.auto && item.autoPart === 'class_passive');
    assert.equal(passive.length, 1);
    assert.equal(passive[0].value, 1);
    assert.equal(passive[0].autoClass, '武者');
    assert.equal(passive[0].id, 'auto_passive_' + key);
  }
  assert.deepEqual([d.specials.armor.total, d.specials.db_all.total], [1, 1], 'Lv.1 明劲：护甲 +1、全能增伤 +1');
  for (const key of ['intelligence', 'temperament', 'willpower', 'perception']) {
    assert.deepEqual([d.attributes[key].extra, d.attributes[key].total], [0, 0], '明劲不影响：' + key);
  }
  w.profile.level = 4;
  reconcileTalentGrowth(w);
  d = computeDerived(w);
  for (const key of ['strength', 'agility', 'constitution']) {
    assert.equal(d.attributes[key].extra, 16, 'Lv.4 明劲：' + key + ' +4²=16');
    const passive = w.attributes[key].extraItems.filter(item => item.auto && item.autoPart === 'class_passive');
    assert.equal(passive.length, 1, '升级后仍只有一条明劲自动项');
    assert.equal(passive[0].value, 16);
  }
  assert.deepEqual([d.specials.armor.total, d.specials.db_all.total], [4, 4], 'Lv.4 明劲：护甲 +4、全能增伤 +4');
  assert.deepEqual([d.attributes.strength.talent, d.attributes.strength.extra, d.attributes.strength.total], [3, 16, 19], 'Lv.4 力量：Lv.2–4 常规成长 3 + 明劲 16');
  assert.equal(d.attributes.intelligence.talent, 3, '武者常规成长仍每级全属性 +1');
  assert.equal(d.attributes.intelligence.extra, 0);

  // 异能者【修行】：智力、意志、气质 +Lv²；全能减伤、精神增伤 +Lv。
  let y = normalizeCharacter(freshAtLevel('异能者', 1));
  d = computeDerived(y);
  for (const key of ['intelligence', 'willpower', 'temperament']) {
    assert.deepEqual([d.attributes[key].extra, d.attributes[key].total], [1, 1], 'Lv.1 修行：' + key + ' +1');
    const passive = y.attributes[key].extraItems.filter(item => item.auto && item.autoPart === 'class_passive');
    assert.equal(passive.length, 1);
    assert.equal(passive[0].value, 1);
    assert.equal(passive[0].autoClass, '异能者');
    assert.equal(passive[0].id, 'auto_passive_' + key);
  }
  assert.deepEqual([d.specials.dr_all.total, d.specials.db_mental.total], [1, 1], 'Lv.1 修行：全能减伤 +1、精神增伤 +1');
  assert.deepEqual([d.attributes.strength.extra, d.attributes.strength.total], [0, 0], '修行不影响力量');
  y.profile.level = 3;
  reconcileTalentGrowth(y);
  d = computeDerived(y);
  for (const key of ['intelligence', 'willpower', 'temperament']) {
    assert.equal(d.attributes[key].extra, 9, 'Lv.3 修行：' + key + ' +3²=9');
    const passive = y.attributes[key].extraItems.filter(item => item.auto && item.autoPart === 'class_passive');
    assert.equal(passive.length, 1, '升级后仍只有一条修行自动项');
    assert.equal(passive[0].value, 9);
  }
  assert.deepEqual([d.specials.dr_all.total, d.specials.db_mental.total], [3, 3], 'Lv.3 修行：全能减伤 +3、精神增伤 +3');
  assert.deepEqual([d.attributes.intelligence.talent, d.attributes.intelligence.extra, d.attributes.intelligence.total], [2, 9, 11], 'Lv.3 智力：常规成长 2 + 修行 9');
  assert.equal(d.attributes.strength.extra, 0);

  // 转职：武者 -> 魔法师，明劲的所有基础属性额外项与特殊属性自动项全部清空。
  let w2 = normalizeCharacter(freshAtLevel('武者', 4));
  assert.equal(w2.attributes.strength.extraItems.some(item => item.auto && item.autoPart === 'class_passive'), true);
  assert.equal(w2.special.armor.some(item => item.auto && item.autoPart === 'class_passive'), true);
  assert.equal(w2.special.db_all.some(item => item.auto && item.autoPart === 'class_passive'), true);
  w2.profile.cls = '魔法师';
  const once = normalizeCharacter(clone(w2));
  const twice = normalizeCharacter(clone(once));
  assert.deepEqual(twice, once, '多次 normalizeCharacter 幂等，不叠加任何自动项');
  for (const key of KEYS) {
    assert.equal(once.attributes[key].extraItems.some(item => (item.auto === true) && (item.autoPart === 'class_passive' || String(item.id || '').startsWith('auto_passive_'))), false, key + ' 不应残留明劲额外项');
    assert.equal(once.attributes[key].extraItems.some(item => item.auto && item.autoPart === 'class_passive'), false);
  }
  for (const key of ['armor', 'db_all']) {
    assert.deepEqual(once.special[key], [], '转职后特殊属性自动项清空：' + key);
  }
  const turned = computeDerived(once);
  for (const key of ['strength', 'agility', 'constitution']) {
    assert.deepEqual([turned.attributes[key].talent, turned.attributes[key].extra, turned.attributes[key].total], [3, 0, 3], '魔法师 Lv.4：每级全属性 +1，共 3 点；明劲已清除');
  }
  assert.deepEqual([turned.attributes.intelligence.talent, turned.attributes.intelligence.extra, turned.attributes.intelligence.total], [6, 0, 6], '魔法师智力固定额外 +1：2×3=6');
  assert.deepEqual([turned.specials.armor.total, turned.specials.db_all.total], [0, 0]);
  assert.equal(once.attributes.strength.talentItems.filter(item => item.auto).length, 1, '只保留一条魔法师常规成长自动项');
  assert.equal(once.attributes.intelligence.talentItems.filter(item => item.auto).length, 1);
});

test('武者 Lv.3 起启用可消耗【气】：基础上限等于等级，支持消耗、夹取、回满与额外上限', () => {
  for (const level of [1, 2]) {
    const c = normalizeCharacter(freshAtLevel('武者', level));
    assert.equal(computeDerived(c).qi.enabled, false, '武者 Lv.' + level + ' 尚未启用气');
  }
  const w = normalizeCharacter(freshAtLevel('武者', 3));
  let d = computeDerived(w);
  assert.deepEqual(d.qi, { enabled: true, base: 3, extra: 0, skillBonus: 0, max: 3, total: 3, current: 3, spent: 0 }, '武者 Lv.3：基础上限 3，未消耗时当前 3');
  w.currentQi = 1;
  d = computeDerived(w);
  assert.deepEqual([d.qi.current, d.qi.spent], [1, 2], '消耗到 1 后已用 2');
  w.currentQi = 99;
  d = computeDerived(w);
  assert.deepEqual([d.qi.current, d.qi.spent], [3, 0], '当前气超过上限时夹到上限');
  w.currentQi = -2;
  d = computeDerived(w);
  assert.deepEqual([d.qi.current, d.qi.spent], [0, 3], '当前气为负时夹到 0');
  w.currentQi = null;
  d = computeDerived(w);
  assert.deepEqual([d.qi.current, d.qi.spent], [3, 0], 'null 表示回满并跟随上限');
  const refilled = normalizeCharacter(clone(w));
  assert.equal(refilled.currentQi, null, '回满状态（null）经规范化后保留');
  assert.deepEqual([computeDerived(refilled).qi.current, computeDerived(refilled).qi.spent], [3, 0]);

  w.extraQi = [{ id: 'qi_extra', name: '额外气上限', value: 2 }];
  d = computeDerived(w);
  assert.deepEqual(d.qi, { enabled: true, base: 3, extra: 2, skillBonus: 0, max: 5, total: 5, current: 5, spent: 0 }, '额外气上限 +2：max 3+2=5，回满时当前 5');
  w.currentQi = 1;
  d = computeDerived(w);
  assert.deepEqual([d.qi.current, d.qi.max, d.qi.spent], [1, 5, 4], '额外上限下消耗到 1：max 5、已用 4');
  w.currentQi = 99;
  d = computeDerived(w);
  assert.deepEqual([d.qi.current, d.qi.spent], [5, 0], '额外上限同样参与夹取');
  const normalized = normalizeCharacter(clone(w));
  assert.equal(computeDerived(normalized).qi.max, 5, '额外气上限来源经规范化保留');
  assert.deepEqual(computeDerived(normalized).qi, d.qi, '规范化后气的结果一致');

  const mage = normalizeCharacter(freshAtLevel('魔法师', 5));
  assert.equal(computeDerived(mage).qi.enabled, false, '非武者 Lv.5 不启用气');
  const mageRound = normalizeCharacter(clone(mage));
  assert.equal(computeDerived(mageRound).qi.enabled, false, '往返后仍不启用气');
});
