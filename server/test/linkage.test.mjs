import test from 'node:test';
import assert from 'node:assert/strict';
import magicTools from '../../src/magic-tools.js';
import linkageTools from '../../src/linkage-tools.js';
import itemTools from '../../src/item-tools.js';
import { normalizeCharacter, createBlankCharacter } from '../src/character-model.mjs';

const violetTarget = {
  id: 'spell_violet',
  name: '紫罗兰圣诞的永恒',
  professionCode: 'mofa',
  fields: { '特征': '信仰、解构、现代、圣诞、冰霜、火焰、永恒' },
};
const fireTarget = {
  id: 'spell_fire',
  name: '火球术',
  professionCode: 'mofa',
  fields: { '特征': '传承、元素、信仰' },
};
const iceTarget = {
  id: 'spell_ice',
  name: '冰锥术',
  professionCode: 'mofa',
  fields: { '特征': '元素、冰霜' },
};
const wuTarget = {
  id: 'wu_quake',
  name: '崩拳',
  professionCode: 'wuzhe',
  fields: { '特征': '拳脚、基础' },
  tags: ['拳脚'],
};
const yinTarget = {
  id: 'yin_break',
  name: '碎律·裂解',
  professionCode: 'yineng',
  fields: { '特征': '通用、基础', '学派': '碎律灵术' },
};
const powerTarget = {
  id: 'su_heavy',
  name: '重击',
  professionCode: 'wuzhe',
  fields: { '特征': '力量、近战' },
};

const autoFeatureGroups = [
  {
    key: 'class', kind: 'class', title: '职业特性',
    features: [
      { id: 'feat_quan', name: '拳意通明', effect: '所有“拳脚”特征武技获得额外伤害。', description: '' },
      { id: 'feat_fire', name: '火焰共鸣', effect: '', description: '施放【火球术】时释放难度降低25。' },
      { id: 'feat_ice', name: '冰晶共鸣', effect: '【冰锥术】获得额外效果。', description: '' },
      { id: 'feat_noise', name: '铁胃', effect: '你吃什么都消化得很好。', description: '' },
    ],
  },
  {
    key: 'subclass', kind: 'subclass', title: '子职业特性',
    features: [
      { id: 'feat_quan_sub', name: '拳脚精研', description: '具有“拳脚”特征武技的伤害提高。' },
    ],
  },
];

function makeCharacter() {
  return {
    skillSettings: {
      magicCore: {
        id: 'core_moon', name: '月蚀核心', equipped: true,
        enhancements: [
          { id: 'e_global', kind: 'casting', target: '球体法术', effect: '施放球体法术时释放难度-5。' },
          { id: 'e_core_specific', kind: 'feature', target: '圣诞', effect: '强化圣诞特征法术：释放难度降低25，并获得护盾。' },
          { id: 'e_core_grant', kind: 'grant', target: '', effect: '向法术列表给予火球术。' },
        ],
      },
      magicMarkers: [
        {
          id: 'm_santa', name: '冬日挂饰', equipped: true,
          enhancements: [
            { id: 'e_specific', kind: 'feature', target: '圣诞', effect: '释放难度降低25，获得1个奖励骰。' },
            { id: 'e_grant', kind: 'grant', target: '', effect: '施放火球术时额外造成1d6伤害。' },
            { id: 'e_casting', kind: 'casting', target: '任意法术', effect: '施法后可额外移动1格。' },
          ],
        },
        {
          id: 'm_winter', name: '冬至铃', equipped: true,
          enhancements: [
            { id: 'e_winter', kind: 'feature', target: '圣诞', effect: '所有圣诞特征法术获得额外伤害。' },
          ],
        },
        {
          id: 'm_bad', name: '误配测试标志物', equipped: true,
          enhancements: [
            { id: 'e_bad_blue', kind: 'feature', target: '苍蓝圣诞的静谧', effect: '不应误匹配紫罗兰圣诞的永恒。' },
            { id: 'e_bad_santa', kind: 'feature', target: '圣诞老人今年没来', effect: '不应误匹配紫罗兰圣诞的永恒。' },
          ],
        },
        {
          id: 'm_off', name: '未装载圣诞铃', equipped: false,
          enhancements: [
            { id: 'e_off', kind: 'feature', target: '圣诞', effect: '未装载，不应出现。' },
          ],
        },
      ],
    },
    classGear: {
      powerArmor: {
        name: '赤霄装甲', boostedSkills: '重击、格挡',
        armorBonus: '重击伤害 +2d6，并获得护盾。', notes: '仅重击联动。',
      },
      terminal: {
        name: '鹰眼终端',
        notes: '扫描目标，施放【火球术】时追加标记。',
        accessories: [
          { id: 'acc_flame', name: '炽焰芯片', equipped: true, effect: '施放【火球术】时增加1个奖励骰。', linkageTargets: '' },
          { id: 'acc_ice', name: '寒冰芯片', equipped: true, effect: '普通说明。', linkageTargets: '冰锥术' },
          { id: 'acc_off', name: '停用芯片', equipped: false, effect: '施放【火球术】时不应出现。' },
        ],
      },
      soulVessel: {
        name: '碎律之器', fields: [],
        effect: '强化碎律灵术的施法，使碎律灵术造成额外伤害。', notes: '',
      },
      spiritCylinder: { name: '铸灵筒', notes: '', linkageTargets: '碎律灵术' },
    },
    inventory: {
      backpack: [
        { id: 'item_fire_manual', name: '余烬吊坠', linkageTargets: '火球术', effect: '佩戴后施放火球术时获得护盾。' },
        { id: 'item_auto', name: '雪景球', effect: '施放【冰锥术】时，获得1个奖励骰。' },
        { id: 'item_manual_miss', name: '无关物品', linkageTargets: '风刃术', effect: '强化火球术特征的描述，但显式目标不匹配时不应自动收录。' },
        { id: 'item_noise', name: '普通石头', description: '这是一块普通石头，没有联动。' },
      ],
      warehouse: [{ id: 'item_wh', name: '仓库物品', linkageTargets: '火球术' }],
    },
    customTraits: [
      { id: 'trait_school', name: '碎律亲和', effect: '强化碎律灵术的施法，使其伤害提高。', note: '' },
      { id: 'trait_manual', name: '火焰亲和', linkageTargets: '火球术', effect: '火球术伤害+1。', note: '' },
      { id: 'trait_noise', name: '旅行者', effect: '你在旅途中很受欢迎。', note: '' },
    ],
    skills: [
      {
        id: 'skill_quan', name: '内功心法', professionCode: 'wuzhe', equipped: true,
        fields: { '被动效果': '所有「拳脚」特征武技伤害+1d6。', '效果': '', '描述': '内功基础。' },
      },
      {
        id: 'skill_fire_link', name: '火焰导引', professionCode: 'mofa', equipped: true,
        fields: { '被动效果': '施放【火球术】时释放难度降低5。', '效果': '', '描述': '' },
      },
      {
        id: 'skill_ice_link', name: '寒冰导引', professionCode: 'mofa', equipped: true,
        fields: { '被动效果': '施放【冰锥术】时获得护盾。', '效果': '', '描述': '' },
      },
      {
        id: 'skill_off', name: '未装配导引', professionCode: 'mofa', equipped: false,
        fields: { '被动效果': '施放【火球术】时不应出现。' },
      },
      {
        id: 'skill_manual', name: '直指冰锥', professionCode: 'mofa', equipped: true,
        linkageTargets: '冰锥术', fields: { '被动效果': '使冰锥术获得额外效果。' },
      },
      {
        id: 'skill_self_fire', name: '火球术', professionCode: 'mofa', equipped: true,
        fields: { '被动效果': '施放【火球术】时获得护盾。' },
      },
      {
        id: 'skill_self_wu', name: '崩拳', professionCode: 'wuzhe', equipped: true,
        fields: { '被动效果': '施放【崩拳】时获得护盾。' },
      },
    ],
  };
}

const diceStub = {
  scanTextExpressions(text) {
    return text.includes('1d6') ? ['1d6'] : [];
  },
};

const sharedOptions = {
  autoFeatureGroups,
  magicTools,
  diceTools: diceStub,
  catalog: {
    skills: [
      { name: '火球术' }, { name: '冰锥术' }, { name: '重击' }, { name: '崩拳' },
      { name: '紫罗兰圣诞的永恒' }, { name: '苍蓝圣诞的静谧' }, { name: '圣诞老人今年没来' },
    ],
  },
};

test('标志物回归：紫罗兰圣诞的永恒只命中圣诞检索，不误匹配其他圣诞法术', () => {
  const enhancement = target => ({ kind: 'feature', target, effect: '测试效果' });
  const violet = violetTarget;
  assert.equal(magicTools.enhancementMatchesSpell(enhancement('圣诞'), violet), true);
  assert.equal(magicTools.enhancementMatchesSpell(enhancement('苍蓝圣诞的静谧'), violet), false, '短名/特征词不得反向包含整条适用检索');
  assert.equal(magicTools.enhancementMatchesSpell(enhancement('圣诞老人今年没来'), violet), false, '不能仅因目标串含“圣诞”就误匹配');
  assert.equal(magicTools.enhancementMatchesSpell(enhancement('紫罗兰圣诞的永恒'), violet), true);

  const threeMarkers = ['marker_a', 'marker_b', 'marker_c'].map((id, index) => ({
    id,
    kind: 'feature',
    target: '圣诞',
    effect: '标志物' + (index + 1),
  }));
  assert.deepEqual(
    threeMarkers.filter(marker => magicTools.enhancementMatchesSpell(marker, violet)).map(marker => marker.id),
    ['marker_a', 'marker_b', 'marker_c'],
    '三条适用检索为圣诞的标志物全部命中',
  );

  assert.equal(
    magicTools.enhancementMatchesSpell({ kind: 'feature', target: '圣诞、寒冰' }, { name: '圣诞雪景球', fields: { '特征': '解构' } }),
    true,
    '短特征词圣诞仍可命中名称中带圣诞的法术',
  );
  assert.equal(
    magicTools.enhancementMatchesSpell(
      { kind: 'feature', target: '【亿万心愿的平安夜】、身披角色' },
      { name: '亿万心愿的平安夜（零点版）', fields: { '特征': '信仰' } },
    ),
    true,
    '指定法术名仍兼容带版本括号的名称',
  );
  assert.equal(
    magicTools.enhancementMatchesSpell({ kind: 'feature', target: '【亿万心愿的平安夜】' }, { name: '身披角色（角色降临术）', fields: { '特征': '信仰' } }),
    false,
  );
});

test('基础提取：拆分目标、自动识别联动、徽标与单行摘要', () => {
  assert.deepEqual(
    linkageTools.splitTargets('【火球术】、《冰锥术》/ 火焰、寒冰;火球术\n“剑”'),
    ['火球术', '冰锥术', '火焰', '寒冰', '剑'],
  );
  assert.deepEqual(
    linkageTools.extractAutoTargets('施放【火球术】时，额外造成1d6伤害；【冰锥术】获得额外效果。'),
    ['火球术', '冰锥术'],
  );
  assert.deepEqual(
    linkageTools.extractAutoTargets('所有“火焰”特征的法术伤害提高；强化碎律灵术的施法。'),
    ['火焰', '碎律灵术'],
  );
  assert.deepEqual(
    linkageTools.extractAutoTargets('强化【铁球】的“火焰”特征法术。', '铁球'),
    ['火焰'],
    '自动目标排除来源自身',
  );
  assert.deepEqual(linkageTools.extractAutoTargets('这是一段普通描述，没有任何联动。'), []);

  assert.deepEqual(
    linkageTools.extractHighlightBadges('释放难度降低25，获得护盾并额外获得1个奖励骰。'),
    ['释放难度 -25', '护盾', '奖励骰'],
  );
  assert.deepEqual(
    linkageTools.extractHighlightBadges('施法难度-15，额外造成1d6伤害，冷却缩短1回合，消耗降低2点。'),
    ['施法难度 -15', '额外伤害', '冷却缩短'],
    '徽标最多保留三个',
  );
  assert.deepEqual(linkageTools.extractHighlightBadges('获得护盾与免伤。'), ['护盾', '免伤']);
  assert.deepEqual(linkageTools.extractHighlightBadges('没有关键修正。'), []);

  assert.equal(
    linkageTools.makeLinkageSummary('【炽焰共鸣】：施放【火球术】时释放难度降低25。随后造成额外伤害。'),
    '施放【火球术】时释放难度降低25',
  );
  assert.equal(linkageTools.makeLinkageSummary('一二三四五六七八九十', 5), '一二三四…');
  assert.equal(linkageTools.makeLinkageSummary('第一行\n第二行继续说明。'), '第一行 第二行继续说明');
  assert.equal(linkageTools.makeLinkageSummary('   '), '');
});

test('目标匹配：短特征词正向包含、别名括号、特征与职业分类栏', () => {
  const violet = violetTarget;
  assert.equal(linkageTools.matchesTargetSkill(['圣诞'], violet, { catalog: { skills: [{ name: '紫罗兰圣诞的永恒' }, { name: '苍蓝圣诞的静谧' }] } }), true);
  assert.equal(linkageTools.matchesTargetSkill(['苍蓝圣诞的静谧'], violet), false);
  assert.equal(linkageTools.matchesTargetSkill(['圣诞老人今年没来'], violet), false);
  assert.equal(linkageTools.matchesTargetSkill(['亿万心愿的平安夜'], { name: '亿万心愿的平安夜（零点版）' }), true);
  assert.equal(
    linkageTools.matchesTargetSkill(['火球术'], { name: '大火球术' }, { catalog: { skills: [{ name: '火球术' }] } }),
    false,
    '另一个完整技能名不能靠短子串误命中',
  );
  assert.equal(linkageTools.matchesTargetSkill(['火球'], { name: '大火球术' }), true, '非完整技能名的短特征词仍可正向匹配');
  assert.equal(linkageTools.matchesTargetSkill(['火焰'], { name: '普通法术', fields: { '特征': '元素、火焰' } }), true);
  assert.equal(linkageTools.matchesTargetSkill(['火焰'], { name: '普通法术', fields: { '特征': '火' } }), false, '绝不反向 needle.includes(tag)');
  assert.equal(linkageTools.matchesTargetSkill(['碎律灵术'], { name: '裂解', professionCode: 'yineng', fields: { '学派': '碎律灵术' } }), true);
  assert.equal(linkageTools.matchesTargetSkill(['碎律'], { name: '裂解', professionCode: 'yineng', fields: { '学派': '碎律灵术' } }), true);
  assert.equal(linkageTools.matchesTargetSkill(['碎律灵术'], { name: '裂解', professionCode: 'yineng', fields: { '学派': '碎律' } }), false);
  assert.equal(linkageTools.matchesTargetSkill(['剑'], { name: '锋锐', professionCode: 'miqi', fields: { '来源': '剑' } }), true);
  assert.equal(linkageTools.matchesTargetSkill(['力场'], { name: '护盾', professionCode: 'keji', fields: { '设备需求': '力场发生器' } }), true);
});

test('魔法师标志物：specific / global / grant 三分组与误匹配回归', () => {
  const character = makeCharacter();
  const violetResult = linkageTools.collectSkillLinkages(character, violetTarget, sharedOptions);
  const markerSpecific = violetResult.specific.filter(entry => entry.sourceType === 'marker');
  assert.deepEqual(
    markerSpecific.map(entry => entry.id).sort(),
    ['marker:core_moon:e_core_specific', 'marker:m_santa:e_specific', 'marker:m_winter:e_winter'],
    '三条圣诞检索的标志物精准命中，未装载与误配标志物均不收录',
  );
  assert.ok(markerSpecific.every(entry => entry.scope === 'specific' && entry.sourceBadge === '标志物'));
  assert.ok(markerSpecific.every(entry => !entry.targets.includes('苍蓝圣诞的静谧') && !entry.targets.includes('圣诞老人今年没来')));
  assert.equal(violetResult.grant.length, 0);
  assert.equal(violetResult.global.length, 2);
  assert.ok(violetResult.global.every(entry => entry.scope === 'global' && entry.sourceType === 'marker' && entry.sourceBadge === '施法提醒'));
  assert.deepEqual(
    violetResult.specific.find(entry => entry.id === 'marker:core_moon:e_core_specific').badges,
    ['释放难度 -25', '护盾'],
  );

  const fireResult = linkageTools.collectSkillLinkages(character, fireTarget, {
    ...sharedOptions,
    mutedIds: new Set(['item:item_fire_manual']),
    grantEntry: {
      id: 'spell_fire', name: '火球术',
      grantedBy: { kind: 'marker', id: 'm_santa', name: '冬日挂饰' },
    },
  });
  assert.deepEqual(fireResult.specific.map(entry => entry.id), [
    'item:item_fire_manual',
    'trait:trait_manual',
    'coregear:terminal:notes',
    'coregear:terminal:acc_flame',
    'trait:feat_fire',
    'skill:skill_fire_link',
  ]);
  assert.deepEqual(
    fireResult.specific.map(entry => entry.matchOrigin),
    ['manual', 'manual', 'auto', 'auto', 'auto', 'auto'],
  );
  assert.deepEqual(
    fireResult.specific.map(entry => entry.sourceType),
    ['item', 'customTrait', 'classGear', 'classGear', 'trait', 'skill'],
  );
  assert.deepEqual(fireResult.grant.map(entry => entry.id), ['marker:m_santa:e_grant'], '只有同源标志物的给予效果进入 grant');
  assert.equal(fireResult.grant[0].scope, 'grant');
  assert.equal(fireResult.grant[0].sourceType, 'grant');
  assert.deepEqual(fireResult.grant[0].expressions, ['1d6']);
  assert.equal(fireResult.global.length, 2);

  const mutedEntry = fireResult.specific.find(entry => entry.id === 'item:item_fire_manual');
  assert.equal(mutedEntry.muted, true);
  assert.equal(fireResult.mutedCount, 1);
  assert.equal(fireResult.activeCount, 8);
  assert.equal(fireResult.specific.filter(entry => !entry.muted).length, 5);
  assert.equal(fireResult.specific.filter(entry => !entry.muted).some(entry => entry.id === 'item:item_fire_manual'), false);
  assert.equal(fireResult.specific.find(entry => entry.id === 'trait:feat_fire').summary, '施放【火球术】时释放难度降低25');
});

test('统一数据模型：skill.grantedBy 自动匹配所属标志物/核心的 grant 效果（无需 opts.grantEntry）', () => {
  const character = makeCharacter();
  const markerBound = { ...fireTarget, grantedBy: { kind: 'marker', markerId: 'm_santa' } };
  const markerResult = linkageTools.collectSkillLinkages(character, markerBound, sharedOptions);
  assert.deepEqual(markerResult.grant.map(entry => entry.id), ['marker:m_santa:e_grant'], '按 markerId 精确匹配普通标志物');
  assert.equal(markerResult.grant[0].sourceBadge, '标志物给予');

  const coreBound = { ...fireTarget, grantedBy: { kind: 'core', markerId: 'core_moon' } };
  const coreResult = linkageTools.collectSkillLinkages(character, coreBound, sharedOptions);
  assert.deepEqual(coreResult.grant.map(entry => entry.id), ['marker:core_moon:e_core_grant'], '核心绑定只匹配核心标志物');
  assert.equal(coreResult.grant.some(entry => entry.id === 'marker:m_santa:e_grant'), false);

  const otherMarkerBound = { ...fireTarget, grantedBy: { kind: 'marker', markerId: 'm_other' } };
  assert.equal(linkageTools.collectSkillLinkages(character, otherMarkerBound, sharedOptions).grant.length, 0, '不误匹配其他标志物');

  const baseBound = { ...fireTarget, grantedBy: { kind: 'base' } };
  const baseResult = linkageTools.collectSkillLinkages(character, baseBound, sharedOptions);
  assert.equal(baseResult.grant.length, 0, 'base 绑定不误匹配任何标志物的 grant 效果');
});

test('三大职业：武者内功、异能者学派、超级使用者作战装甲', () => {
  const character = makeCharacter();

  const wuResult = linkageTools.collectSkillLinkages(character, wuTarget, sharedOptions);
  assert.deepEqual(wuResult.specific.map(entry => entry.id), ['trait:feat_quan', 'trait:feat_quan_sub', 'skill:skill_quan']);
  assert.ok(wuResult.specific.every(entry => entry.matchedTargets.includes('拳脚')));
  assert.equal(wuResult.specific.some(entry => entry.id === 'skill:skill_self_wu'), false, '同名技能跳过自身');
  assert.equal(wuResult.specific.some(entry => entry.sourceType === 'customTrait'), false);
  assert.deepEqual(wuResult.specific.find(entry => entry.id === 'skill:skill_quan').expressions, ['1d6']);

  const yinResult = linkageTools.collectSkillLinkages(character, yinTarget, sharedOptions);
  assert.deepEqual(yinResult.specific.map(entry => entry.id), [
    'coregear:spiritCylinder',
    'coregear:soulVessel',
    'trait:trait_school',
  ]);
  const soul = yinResult.specific.find(entry => entry.id === 'coregear:soulVessel');
  assert.equal(soul.sourceBadge, '本命秘器');
  assert.equal(soul.matchOrigin, 'auto');
  assert.ok(soul.targets.includes('碎律灵术'));
  const cylinder = yinResult.specific.find(entry => entry.id === 'coregear:spiritCylinder');
  assert.equal(cylinder.sourceBadge, '聚灵筒');
  assert.equal(cylinder.matchOrigin, 'manual');
  const schoolTrait = yinResult.specific.find(entry => entry.id === 'trait:trait_school');
  assert.equal(schoolTrait.sourceType, 'customTrait');
  assert.equal(schoolTrait.sourceBadge, '自选特性');
  assert.equal(schoolTrait.matchOrigin, 'auto');

  const powerResult = linkageTools.collectSkillLinkages(character, powerTarget, sharedOptions);
  assert.deepEqual(powerResult.specific.map(entry => entry.id), ['coregear:powerArmor']);
  const armor = powerResult.specific[0];
  assert.equal(armor.sourceBadge, '私人作战装甲');
  assert.equal(armor.matchOrigin, 'manual');
  assert.ok(armor.effectText.includes('重击伤害 +2d6，并获得护盾。'));
  assert.ok(armor.effectText.includes('仅重击联动。'));
  assert.equal(armor.summary, '重击伤害 +2d6，并获得护盾');
  assert.deepEqual(armor.badges, ['护盾']);
});

test('行囊物品：显式 linkageTargets 优先于自动识别，支持自动句式联动', () => {
  const itemCharacter = {
    inventory: {
      backpack: [
        { id: 'item_auto', name: '雪景球', effect: '施放【冰锥术】时，获得1个奖励骰。' },
        { id: 'item_manual', name: '寒晶吊坠', linkageTargets: '冰锥术', effect: '使冰锥术获得额外效果。' },
        { id: 'item_mismatch', name: '冲突物品', linkageTargets: '火球术', effect: '施放【冰锥术】时不应自动兜底。' },
      ],
      warehouse: [{ id: 'item_warehouse', name: '仓库物品', linkageTargets: '冰锥术' }],
    },
  };
  const result = linkageTools.collectSkillLinkages(itemCharacter, iceTarget, {});
  assert.deepEqual(result.specific.map(entry => entry.id), ['item:item_manual', 'item:item_auto']);
  const manual = result.specific.find(entry => entry.id === 'item:item_manual');
  const auto = result.specific.find(entry => entry.id === 'item:item_auto');
  assert.equal(manual.matchOrigin, 'manual');
  assert.equal(auto.matchOrigin, 'auto');
  assert.equal(manual.sourceType, 'item');
  assert.equal(auto.sourceType, 'item');
  assert.equal(manual.sourceBadge, '行囊装备');
  assert.equal(auto.sourceBadge, '行囊装备');
  assert.deepEqual(auto.badges, ['奖励骰']);
  assert.equal(auto.summary, '施放【冰锥术】时，获得1个奖励骰');
  assert.equal(result.specific.some(entry => entry.id === 'item:item_mismatch'), false);
  assert.equal(result.specific.some(entry => entry.id === 'item:item_warehouse'), false);
  assert.equal(result.activeCount, 2);
  assert.equal(result.mutedCount, 0);
});

test('数据模型：linkageTargets 与 mutedLinkages 稀疏往返，旧卡不新增字段', () => {
  const longItem = itemTools.normalizeInventoryItem({
    id: 'item_long', name: '长文本物品', linkageTargets: '  ' + '联'.repeat(400) + '  ',
  });
  assert.equal(longItem.linkageTargets, '联'.repeat(300));
  const blankItem = itemTools.normalizeInventoryItem({
    id: 'item_blank', name: '旧物品', linkageTargets: '   ',
  });
  assert.equal(Object.prototype.hasOwnProperty.call(blankItem, 'linkageTargets'), false);

  const raw = createBlankCharacter('联动往返');
  raw.skills = [{
    id: 'skill_link', name: '联动技能', professionCode: 'mofa', equipped: true,
    fields: { '特征': '元素', '效果': '施放【火球术】时获得护盾。' },
    linkageTargets: '  火球术、冰锥术  ',
    mutedLinkages: ['marker:m1:e1', ' item:i1 ', 'marker:m1:e1', '', 42],
    bonusEnabled: false,
  }];
  raw.customTraits = [
    { id: 'trait_link', name: '联动特性', effect: '强化碎律灵术。', note: '', linkageTargets: '  碎律灵术  ' },
    { id: 'trait_blank', name: '空白特性', effect: '', note: '', linkageTargets: '   ' },
  ];
  raw.inventory.backpack = [
    { id: 'item_link', name: '联动物品', description: '旧描述保留。', linkageTargets: '  火球术  ' },
    { id: 'item_plain', name: '旧物品', description: '旧描述保留。', linkageTargets: '' },
  ];
  raw.classGear.powerArmor.linkageTargets = '  重击  ';
  raw.skillSettings.magicBaseSpells = [
    {
      id: 'grant_base', source: 'custom', name: '底盘给予', fields: { '特征': '元素' },
      linkageTargets: '火球术', mutedLinkages: ['marker:m1:e1'],
    },
    { id: 'grant_plain', source: 'custom', name: '无联动给予', fields: { '特征': '元素' } },
  ];
  raw.skillSettings.magicCore = {
    id: 'core_link', name: '核心', equipped: true,
    addedSpells: [{
      id: 'grant_core', source: 'custom', name: '核心给予', fields: { '特征': '元素' },
      linkageTargets: '冰锥术', mutedLinkages: ['item:i1'],
    }],
    enhancements: [],
  };
  raw.skillSettings.magicMarkers = [{
    id: 'm_link', name: '联动标志物', equipped: true,
    addedSpells: [{
      id: 'grant_marker', source: 'custom', name: '标志物给予', fields: { '特征': '元素' },
      linkageTargets: '碎律灵术', mutedLinkages: ['skill:s1'],
    }],
    enhancements: [],
  }];

  const normalized = normalizeCharacter(raw);
  const skill = normalized.skills.find(entry => entry.id === 'skill_link');
  assert.equal(skill.linkageTargets, '火球术、冰锥术');
  assert.deepEqual(skill.mutedLinkages, ['marker:m1:e1', 'item:i1']);
  assert.equal(skill.bonusEnabled, false, '原有技能效果状态仍保留');

  const linkedTrait = normalized.customTraits.find(entry => entry.id === 'trait_link');
  const blankTrait = normalized.customTraits.find(entry => entry.id === 'trait_blank');
  assert.equal(linkedTrait.linkageTargets, '碎律灵术');
  assert.equal(Object.prototype.hasOwnProperty.call(blankTrait, 'linkageTargets'), false);

  const linkedItem = normalized.inventory.backpack.find(entry => entry.id === 'item_link');
  const plainItem = normalized.inventory.backpack.find(entry => entry.id === 'item_plain');
  assert.equal(linkedItem.linkageTargets, '火球术');
  assert.equal(linkedItem.description, '旧描述保留。');
  assert.equal(Object.prototype.hasOwnProperty.call(plainItem, 'linkageTargets'), false);
  assert.equal(normalized.classGear.powerArmor.linkageTargets, '重击');

  assert.equal(normalized.skillSettings.magicBaseSpells.length, 0);
  assert.equal(normalized.skillSettings.magicCore.addedSpells.length, 0);
  assert.equal(normalized.skillSettings.magicMarkers[0].addedSpells.length, 0);
  const baseGrant = normalized.skills.find(entry => entry.id === 'grant_base');
  const plainGrant = normalized.skills.find(entry => entry.id === 'grant_plain');
  const coreGrant = normalized.skills.find(entry => entry.id === 'grant_core');
  const markerGrant = normalized.skills.find(entry => entry.id === 'grant_marker');
  assert.ok(baseGrant && plainGrant && coreGrant && markerGrant, '历史给予法术全部迁入标准技能');
  assert.deepEqual(baseGrant.grantedBy, { kind: 'base' });
  assert.deepEqual(coreGrant.grantedBy, { kind: 'core', markerId: 'core_link' });
  assert.deepEqual(markerGrant.grantedBy, { kind: 'marker', markerId: 'm_link' });
  assert.equal(baseGrant.linkageTargets, '火球术');
  assert.deepEqual(baseGrant.mutedLinkages, ['marker:m1:e1']);
  assert.equal(coreGrant.linkageTargets, '冰锥术');
  assert.deepEqual(coreGrant.mutedLinkages, ['item:i1']);
  assert.equal(markerGrant.linkageTargets, '碎律灵术');
  assert.deepEqual(markerGrant.mutedLinkages, ['skill:s1']);
  assert.equal(Object.prototype.hasOwnProperty.call(plainGrant, 'linkageTargets'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(plainGrant, 'mutedLinkages'), false);

  assert.deepEqual(normalizeCharacter(normalized), normalized, '规范化幂等');

  const legacy = createBlankCharacter('旧卡');
  legacy.skills = [{
    id: 'legacy_skill', name: '旧技能', professionCode: 'mofa', equipped: true,
    fields: { '特征': '元素', '效果': '施放【火球术】时获得护盾。' },
  }];
  legacy.customTraits = [{ id: 'legacy_trait', name: '旧特性', effect: '普通效果。', note: '' }];
  legacy.inventory.backpack = [{ id: 'legacy_item', name: '旧物品', description: '旧描述。' }];
  legacy.skillSettings.magicBaseSpells = [{
    id: 'legacy_grant', source: 'custom', name: '旧给予', fields: { '特征': '元素' },
  }];
  legacy.skillSettings.magicMarkers = [{
    id: 'legacy_marker', name: '旧标志物', equipped: true,
    addedSpells: [{ id: 'legacy_marker_grant', source: 'custom', name: '旧标志物给予', fields: { '特征': '元素' } }],
    enhancements: [],
  }];
  const old = normalizeCharacter(legacy);
  const oldSkill = old.skills.find(entry => entry.id === 'legacy_skill');
  const oldTrait = old.customTraits.find(entry => entry.id === 'legacy_trait');
  const oldItem = old.inventory.backpack.find(entry => entry.id === 'legacy_item');
  const oldGrant = old.skills.find(entry => entry.id === 'legacy_grant');
  const oldMarkerGrant = old.skills.find(entry => entry.id === 'legacy_marker_grant');
  assert.ok(oldGrant && oldMarkerGrant, '旧卡历史给予法术迁入标准技能');
  assert.deepEqual(oldGrant.grantedBy, { kind: 'base' });
  assert.deepEqual(oldMarkerGrant.grantedBy, { kind: 'marker', markerId: 'legacy_marker' });
  assert.equal(Object.prototype.hasOwnProperty.call(oldSkill, 'linkageTargets'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(oldSkill, 'mutedLinkages'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(oldTrait, 'linkageTargets'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(oldItem, 'linkageTargets'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(oldGrant, 'linkageTargets'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(oldGrant, 'mutedLinkages'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(oldMarkerGrant, 'linkageTargets'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(oldMarkerGrant, 'mutedLinkages'), false);
});

test('摘要优化：首句纯风味时跳过，选第一条含机制信号的后句', () => {
  const flavorFirst = '你能一眼看清谁睡着、谁醒着、谁怀有恶意。你施展“圣诞”特征法术及【圣诞老人今年没来】时无视目标的常规隐蔽与视觉伪装；目标为敌对的“坏孩子”或恶人时，你在与其进行的相关法术对抗中获得一个奖励骰。';
  assert.equal(
    linkageTools.makeLinkageSummary(flavorFirst, 200),
    '你施展“圣诞”特征法术及【圣诞老人今年没来】时无视目标的常规隐蔽与视觉伪装；目标为敌对的“坏孩子”或恶人时，你在与其进行的相关法术对抗中获得一个奖励骰',
  );
  const short = linkageTools.makeLinkageSummary(flavorFirst);
  assert.ok(short.startsWith('你施展“圣诞”特征法术'), '默认长度下仍优先机制句并截断');
  assert.ok(!short.includes('一眼看清'), '不得保留纯风味首句');
  assert.equal(
    linkageTools.makeLinkageSummary('【炽焰共鸣】：施放【火球术】时释放难度降低25。随后造成额外伤害。'),
    '施放【火球术】时释放难度降低25',
    '首句已含机制信号时仍取首句',
  );
  assert.equal(linkageTools.makeLinkageSummary('今天天气很好。明天也会很好。'), '今天天气很好', '全文无机制信号时保持取首句');
});

test('自定义摘要：linkageSummaries 覆盖 summary 并保留 autoSummary 与标记', () => {
  const character = makeCharacter();
  character.linkageSummaries = {
    'trait:feat_fire': '  火焰共鸣：施放火球术时释放难度更低  ',
    'trait:trait_manual': '   ',
  };
  let result = linkageTools.collectSkillLinkages(character, fireTarget, sharedOptions);
  const feat = result.specific.find(entry => entry.id === 'trait:feat_fire');
  assert.equal(feat.summary, '火焰共鸣：施放火球术时释放难度更低');
  assert.equal(feat.autoSummary, '施放【火球术】时释放难度降低25');
  assert.equal(feat.summaryCustomized, true);
  const plain = result.specific.find(entry => entry.id === 'trait:trait_manual');
  assert.equal(plain.summaryCustomized, false, '空白自定义值回退自动摘要');
  assert.equal(plain.summary, plain.autoSummary);
  assert.ok(plain.autoSummary.length > 0);

  result = linkageTools.collectSkillLinkages(character, fireTarget, {
    ...sharedOptions,
    linkageSummaries: { 'trait:feat_fire': '  选项中的自定义摘要  ' },
  });
  const overridden = result.specific.find(entry => entry.id === 'trait:feat_fire');
  assert.equal(overridden.summary, '选项中的自定义摘要', 'options.linkageSummaries 优先于角色上的映射');
  assert.equal(overridden.autoSummary, '施放【火球术】时释放难度降低25');
  assert.equal(overridden.summaryCustomized, true);
});

test('数据模型：linkageSummaries 稀疏保留并裁剪，非法与空值丢弃', () => {
  const raw = createBlankCharacter('摘要往返');
  raw.linkageSummaries = {
    ' trait:feat_fire ': '  自定义摘要  ',
    blank: '   ',
    nonString: 42,
    ['k'.repeat(201)]: '键过长',
    longValue: '值'.repeat(161),
    ' item:i1 ': '  吊坠摘要 ',
  };
  for (let i = 0; i < 205; i += 1) raw.linkageSummaries['extra_' + i] = '摘要' + i;
  const normalized = normalizeCharacter(raw);
  assert.equal(normalized.linkageSummaries['trait:feat_fire'], '自定义摘要');
  assert.equal(normalized.linkageSummaries['item:i1'], '吊坠摘要');
  assert.equal(Object.prototype.hasOwnProperty.call(normalized.linkageSummaries, 'blank'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(normalized.linkageSummaries, 'nonString'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(normalized.linkageSummaries, 'longValue'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(normalized.linkageSummaries, 'k'.repeat(201)), false);
  assert.equal(Object.keys(normalized.linkageSummaries).length, 200, '最多保留 200 条');
  assert.deepEqual(normalizeCharacter(normalized), normalized, '规范化幂等');

  const blank = normalizeCharacter(createBlankCharacter('无摘要'));
  assert.equal(Object.prototype.hasOwnProperty.call(blank, 'linkageSummaries'), false);
  const emptyRaw = createBlankCharacter('空摘要');
  emptyRaw.linkageSummaries = { '   ': '值', bad: '' };
  assert.equal(Object.prototype.hasOwnProperty.call(normalizeCharacter(emptyRaw), 'linkageSummaries'), false, '无有效条目时不挂字段');
  const arrayRaw = createBlankCharacter('数组摘要');
  arrayRaw.linkageSummaries = ['a'];
  assert.equal(Object.prototype.hasOwnProperty.call(normalizeCharacter(arrayRaw), 'linkageSummaries'), false, '数组不被接受');
});
