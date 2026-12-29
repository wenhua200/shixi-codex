import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import skillTools from '../../src/skill-tools.js';
import formulaTools from '../../src/formula-tools.js';
import magicTools from '../../src/magic-tools.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(here, '..', '..');
const snapshot = JSON.parse(fs.readFileSync(path.resolve(here, '..', 'data', 'official-skills.snapshot.json'), 'utf8'));
const schema = JSON.parse(fs.readFileSync(path.join(appRoot, 'src', 'skill-schema.json'), 'utf8').replace(/^\uFEFF/, ''));
const byName = name => snapshot.skills.find(skill => skill.name === name);

const norm = value => String(value ?? '').replace(/\s+/g, '').replace(/[。！？!?]+$/, '');
const tagSet = value => new Set(String(value ?? '').split(/[,，、;；]+/).map(part => part.trim().replace(/[。.]$/, '')).filter(Boolean));
const stripLead = (value, re) => String(value ?? '').replace(re, '');
const stripNotesLabel = value => String(value ?? '').replace(/^【?\s*(?:备注|ps|PS|Ps)\s*[：:]\s*/, '').replace(/】$/, '');

// The hand-maintained raw-text column of the online sheet does not always match its
// own structured columns. Every exception below was checked against the original.
const SOURCE_QUIRKS = {
  '水上漂': { why: '原文把「依然具有〖轻功〗的全部效果」写在主动效果末尾，表中在被动效果', check(parsed) {
    if (!/^体重可以在任意你需要的时候下调2级/.test(parsed.fields['被动效果'])) return '被动效果首句不符';
    if (!/依然具有〖轻功〗的全部效果$/.test(parsed.fields['主动效果'])) return '主动效果末句不符';
    return '';
  } },
  '同行': { why: '表中描述栏缺少原文最后一句', prefix: ['描述'] },
  '罪恶侦测': { why: '表中描述栏缺少原文最后一句', prefix: ['描述'] },
  '咒骂': { why: '原文没有表中的相关法术备注', absent: ['相关法术&备注'] },
  '祝福': { why: '原文没有表中的相关法术备注', absent: ['相关法术&备注'] },
  '水上行走': { why: '表中效果栏末尾带着备注行', effectIncludesNotes: true },
  '水下呼吸': { why: '表中效果栏末尾带着备注行', effectIncludesNotes: true },
  '水上呼吸': { why: '表中效果栏末尾带着备注行', effectIncludesNotes: true },
  '感到悲伤': { why: '表中效果栏末尾带着 ps 行', effectIncludesNotes: true },
  '电！': { why: '原文效果以「主动：」开头，表中没有这个标签', stripParsed: { '效果': /^主动\s*[：:]\s*/ } },
  '镜像': { why: '原文写「意志力超过100」，表中写「意志超过100」', skip: ['学习条件'] },
  '松懈': { why: '原文比表中多一个「当」字', skip: ['主动效果'] },
  '饮血': { why: '原文写「流失理智」，表中写「流失精神值」', skip: ['效果'] },
  '噬魂': { why: '原文写「流失理智」，表中写「流失精神值」', skip: ['效果'] },
  '超级力量': { why: '原文没有表中「专注」的通用说明', absent: ['ps'] },
  '风驰电掣': { why: '原文没有表中「专注」的通用说明', absent: ['ps'] },
  '窥视': { why: '原文没有表中「专注」的通用说明', absent: ['ps'] },
  '音超速': { why: '原文没有表中「专注」的通用说明', absent: ['ps'] },
  '光超限': { why: '原文没有表中「专注」的通用说明', absent: ['ps'] },
  '隔墙有耳': { why: '原文没有表中「专注」的通用说明', absent: ['ps'] },
};

test('共用模块内置的六职业栏目与 skill-schema.json 一致', () => {
  assert.deepEqual(skillTools.DEFAULT_PROFESSIONS.map(profession => ({
    code: profession.code, name: profession.name, skillType: profession.skillType,
    fields: profession.fields.map(field => [field.key, field.role]),
  })), schema.professions.map(profession => ({
    code: profession.code, name: profession.name, skillType: profession.skillType,
    fields: profession.fields.map(field => [field.key, field.role]),
  })));
  for (const profession of schema.professions) {
    assert.deepEqual(Object.keys(skillTools.emptySkillFields(profession.code, schema.professions)), profession.fields.map(field => field.key));
  }
});

test('技能原文解析：官方 91 条逐条得到名称与原表栏目（已登记的原文差异除外）', () => {
  assert.equal(snapshot.skills.length, 91);
  const warned = {};
  for (const skill of snapshot.skills) {
    const quirk = SOURCE_QUIRKS[skill.name] || {};
    const parsed = skillTools.parseSkillText(skill.rawText, skill.professionCode, schema.professions);
    assert.equal(parsed.name, skill.name, '名称：' + skill.name);
    assert.deepEqual(Object.keys(parsed.fields), skillTools.DEFAULT_PROFESSIONS.find(p => p.code === skill.professionCode).fields.map(field => field.key));
    if (parsed.warnings.length) warned[skill.name] = parsed.warnings;
    if (quirk.check) { assert.equal(quirk.check(parsed), '', skill.name + '：' + quirk.why); continue; }
    for (const field of skillTools.DEFAULT_PROFESSIONS.find(p => p.code === skill.professionCode).fields) {
      const official = String(skill.fields[field.key] ?? '').trim();
      if (!official) continue;
      let mine = String(parsed.fields[field.key] ?? '').trim();
      if ((quirk.absent || []).includes(field.key)) { assert.equal(mine, '', skill.name + ' ' + field.key + '：' + quirk.why); continue; }
      if ((quirk.skip || []).includes(field.key)) continue;
      if (field.key === '需求' && !/^(?:学习条件|需求)\s*[:：]/m.test(skill.rawText)) continue; // 表里默认「无」，原文没写
      if ((quirk.prefix || []).includes(field.key)) { assert.ok(norm(mine).startsWith(norm(official)), skill.name + ' ' + field.key + '：' + quirk.why); continue; }
      if (quirk.effectIncludesNotes && field.key === '效果') {
        assert.ok(norm(official).startsWith(norm(mine)), skill.name + ' 效果应以解析正文开头');
        assert.ok(norm(official).endsWith(norm(parsed.fields['相关法术&备注'])), skill.name + ' 效果应以解析出的备注结尾');
        continue;
      }
      if (quirk.stripParsed && quirk.stripParsed[field.key]) mine = stripLead(mine, quirk.stripParsed[field.key]);
      assert.ok(mine, `${skill.name} 的「${field.key}」应识别到内容`);
      if (field.role === 'tags') { assert.deepEqual([...tagSet(mine)].sort(), [...tagSet(official)].sort(), skill.name + ' 特征'); continue; }
      let expected = official;
      if (field.key === 'ps' || field.key === '相关法术&备注') expected = stripNotesLabel(expected);
      if (field.key === '主动效果') expected = stripLead(expected, /^主动效果\s*[：:]\s*/);
      if (field.key === '铸造魂力') expected = stripLead(expected, /^魂力\s*[：:]\s*/);
      assert.equal(norm(mine), norm(expected), `${skill.name} 的「${field.key}」`);
    }
  }
  assert.deepEqual(warned, {
    '自动瞄准': ['检测到第 2 条技能原文的开头，只解析了第一条。'],
    '电！': ['有 1 行「标签：内容」未能归入任何栏目，已保留在正文里。'],
  }, '只有这两条官方原文带提示');
});

test('职业识别：官方原文全部识别正确，模糊写法不当作确定', () => {
  for (const skill of snapshot.skills) {
    const detected = skillTools.detectProfession(skill.rawText);
    assert.equal(detected.code, skill.professionCode, skill.name);
  }
  assert.equal(skillTools.detectProfession('【火球术】\n传承、元素\n施法时间：1动作\n释放难度：22').confident, true);
  const ambiguous = skillTools.detectProfession('【某技能】\n被动效果：力量+1\n主动效果：力量+2');
  assert.equal(ambiguous.confident, false, '没有学派行时武者与异能者无法区分');
  assert.equal(skillTools.detectProfession('随便一段没有任何标签的文字。').code, '');
  assert.equal(skillTools.detectProfession('').code, '');
});

test('技能原文解析：个人写法变体（无括号名称、别名标签、效果N、括号备注）', () => {
  const wuzhe = skillTools.parseSkillText([
    '身披角色·测试（无括号名称）', '内功、基础', '这是一段没有标签的描述。', '学习条件：力量不小于10',
    '被动效果：力量+2', '主动效果：', '消耗一个动作。', '效果1：额外造成伤害', '效果2：再追加一次', 'ps：个人备注',
  ].join('\n'), 'wuzhe', schema.professions);
  assert.equal(wuzhe.name, '身披角色·测试（无括号名称）');
  assert.equal(wuzhe.fields['特征'], '内功、基础');
  assert.equal(wuzhe.fields['描述'], '这是一段没有标签的描述。');
  assert.equal(wuzhe.fields['需求'], '力量不小于10');
  assert.equal(wuzhe.fields['被动效果'], '力量+2');
  assert.equal(wuzhe.fields['主动效果'], '消耗一个动作。\n效果1：额外造成伤害\n效果2：再追加一次');
  assert.equal(wuzhe.fields['ps'], '个人备注');
  assert.deepEqual(wuzhe.warnings, []);

  const keji = skillTools.parseSkillText([
    '【测试序列】', 'lv2', '〖自身需求〗：生命值上限100', '〖设备需求〗：无', '〖效果〗：', '第一行效果', '第二行效果', '〖备注：这是备注内容〗',
  ].join('\n'), 'keji', schema.professions);
  assert.deepEqual(keji.fields, { '等级': 'lv2', '自身需求': '生命值上限100', '设备需求': '无', '效果': '第一行效果\n第二行效果', 'ps': '这是备注内容' });
  assert.deepEqual(keji.warnings, []);

  const qiyue = skillTools.parseSkillText('【测试契约】\n代偿：25精神力\n约束：无\n效果：契约效果正文', 'qiyue', schema.professions);
  assert.deepEqual(qiyue.fields, { '代偿': '25精神力', '约束': '无', '描述': '契约效果正文', 'ps': '' });

  const yineng = skillTools.parseSkillText('〖测试灵术〗\n通用、基础\n学习条件：无\n「创生灵术」\n被动效果：感知+1\n主动效果：主动正文', 'yineng', schema.professions);
  assert.equal(yineng.fields['学派'], '创生灵术');
  assert.equal(yineng.fields['被动效果'], '感知+1');
  assert.equal(yineng.fields['主动效果'], '主动正文');

  const miqi = skillTools.parseSkillText('【测试魂技】\n品质：蓝\n特征：杀伐\n来源：剑\n铸造魂力：900\n铸造生命：100\n消耗：无\n冷却：3回合\n效果：魂技正文', 'miqi', schema.professions);
  assert.equal(miqi.fields['铸造魂力'], '900\n生命：100', '「铸造生命」并入铸造魂力并写成可识别的代价文字');
  assert.equal(miqi.fields['效果'], '魂技正文');

  const untitled = skillTools.parseSkillText('施法时间：1动作\n释放难度：10\n效果：没有名称的法术', 'mofa', schema.professions);
  assert.equal(untitled.name, '');
  assert.ok(untitled.warnings.some(text => text.includes('技能名称')));

  const parenTagMage = skillTools.parseSkillText([
    '全村最好的剑',
    '信仰、传说、冒险、解构、民俗（？）、剑',
    '施法时间：1次要动作',
    '施法距离：触及距离',
    '施法难度：30',
    '持续时间：24小时',
    '临时制造一把村·好·剑。',
  ].join('\n'), 'mofa', schema.professions);
  assert.equal(parenTagMage.name, '全村最好的剑');
  assert.equal(parenTagMage.fields['特征'], '信仰、传说、冒险、解构、民俗（？）、剑');
  assert.equal(parenTagMage.fields['效果'], '临时制造一把村·好·剑。');
  assert.deepEqual(parenTagMage.warnings, []);

  const spaceAndAliasMage = skillTools.parseSkillText([
    '【星辉束缚】',
    '法术特征：传承 元素 控制 领域 束缚 仪式',
    '施法时间：1动作',
    '施法距离：30米',
    '释放难度：20',
    '持续时间：3回合',
    '以星光锁链束缚目标。',
  ].join('\n'), 'mofa', schema.professions);
  assert.equal(spaceAndAliasMage.fields['特征'], '传承、元素、控制、领域、束缚、仪式');
  assert.equal(spaceAndAliasMage.fields['效果'], '以星光锁链束缚目标。');

  const spaceLineMage = skillTools.parseSkillText([
    '【测试星坠】',
    '传承 元素 火焰 范围 爆发 仪式',
    '施法时间：1动作',
    '释放难度：25',
    '召唤流星。',
  ].join('\n'), 'mofa', schema.professions);
  assert.equal(spaceLineMage.fields['特征'], '传承、元素、火焰、范围、爆发、仪式');
  assert.equal(spaceLineMage.fields['效果'], '召唤流星。');
  const unknown = skillTools.parseSkillText('【未知职业】', 'nope', schema.professions);
  assert.ok(unknown.warnings.length);
  for (const code of ['wuzhe', 'keji', 'qiyue', 'mofa', 'yineng', 'miqi']) {
    assert.ok(skillTools.parseSkillText('   \n ', code, schema.professions).warnings.length, code + ' 空原文应给提示');
  }
});

test('法师解析委托给共用解析器，返回结构不变', () => {
  const sample = magicTools.parseMageSpellText([
    '【苍蓝圣诞的静谧】', '信仰、解构、现代、圣诞、静谧、寒冰、静止', '施法时间：1 附带动作', '施法距离：60米内任意可见空点',
    '其他条件：无', '施法难度：195', '持续时间：3 回合', '效果：你在目标点展开半径 5 米的“苍蓝雪景”。', '对抗失败者陷入“凝滞”状态，反应动作数减半。', '备注：仅作原文记录。',
  ].join('\n'));
  assert.deepEqual(Object.keys(sample).sort(), ['fields', 'name', 'raw', 'warnings']);
  assert.equal(sample.name, '苍蓝圣诞的静谧');
  assert.deepEqual(sample.fields, {
    '特征': '信仰、解构、现代、圣诞、静谧、寒冰、静止', '施法时间': '1 附带动作', '施法距离': '60米内任意可见空点',
    '其他条件': '无', '释放难度': '195', '持续时间': '3 回合', '效果': '你在目标点展开半径 5 米的“苍蓝雪景”。\n对抗失败者陷入“凝滞”状态，反应动作数减半。',
    '相关法术&备注': '仅作原文记录。',
  });
  assert.deepEqual(sample.warnings, []);
  const direct = skillTools.parseSkillText('【火球术】\n传承、元素、信仰\n施法时间：1动作\n释放难度：22\n效果：8d6', 'mofa', schema.professions);
  assert.deepEqual(direct.fields, magicTools.parseMageSpellText('【火球术】\n传承、元素、信仰\n施法时间：1动作\n释放难度：22\n效果：8d6').fields);
});

const probeCharacter = { profile: { cls: '', level: 5 }, customAttrs: [], resources: [{ id: 'inspiration', name: '灵感', entries: [] }] };
const catalog = formulaTools.buildCatalog(probeCharacter);
const effectsOf = name => {
  const skill = byName(name);
  return skillTools.resolveSkillEffects({ professionCode: skill.professionCode, fields: skill.fields }, schema.professions, { catalog, extraNames: [{ name: '灵感', key: 'resource.inspiration' }] });
};

test('属性加成识别：只有被动效果里写自身且无条件的句子自动生效，其余只作候选', () => {
  const found = [];
  for (const skill of snapshot.skills) {
    for (const row of effectsOf(skill.name).bonuses) found.push([skill.name, row.targetLabel, row.formula, row.confidence]);
  }
  assert.deepEqual(found.sort(), [
    ['想象强壮', '力量', '等级', 'high'],
    ['想象强壮', '力量', '意志', 'candidate'],
    ['想象迅速', '敏捷', '等级', 'high'],
    ['想象迅速', '敏捷', '意志', 'candidate'],
    ['屏障', '全能减伤', '等级', 'candidate'],
    ['屏障', '抗性', '5', 'high'],
    ['定身术', '命中', '10', 'candidate'],
    ['催眠', '精神减伤', '10', 'high'],
    ['贞洁', '力量', '精神上限', 'candidate'],
    ['硬功', '护甲', '等级', 'high'],
    ['社畜术', '力量', '5', 'candidate'], ['社畜术', '敏捷', '5', 'candidate'], ['社畜术', '体质', '5', 'candidate'],
    ['社畜术', '智力', '5', 'candidate'], ['社畜术', '气质', '5', 'candidate'], ['社畜术', '意志', '5', 'candidate'], ['社畜术', '感知', '5', 'candidate'],
    ['窥视', '感知', '10', 'high'],
    ['练气法', '气上限', '1', 'high'],
    ['超级力量', '力量', '等级', 'candidate'],
    ['自动瞄准', '命中', '20', 'candidate'],
    ['轻功', '敏捷', '等级', 'high'],
    ['长眠', '精神减伤', '30', 'high'],
    ['预知', '感知', '等级', 'high'],
    ['风驰电掣', '敏捷', '等级', 'candidate'],
    ['变容', '气质', '5', 'high'],
  ].sort());
  const qualified = effectsOf('定身术').bonuses[0];
  assert.deepEqual(qualified.reasons, ['带限定词']);
  const temporary = effectsOf('想象强壮').bonuses.find(row => row.formula === '意志');
  assert.ok(temporary.reasons.includes('含条件、时限或消耗') && temporary.reasons.includes('不在「被动效果」栏'));
  assert.ok(temporary.snippet.includes('力量暂时上升意志的数值'));
  // 练气法「增加1点气上限」已接入自动加成；代价栏与非加成条目不会误生成。
  assert.deepEqual(effectsOf('练气法').bonuses.map(r => [r.target, r.formula, r.confidence, r.enabled]), [['qi.max', '1', 'high', true]]);
  assert.deepEqual(effectsOf('气力灌注').bonuses, []);
  const otherTarget = effectsOf('贞洁').bonuses;
  assert.equal(otherTarget.length, 1);
  assert.ok(otherTarget[0].reasons.includes('句子指向其他对象') && otherTarget[0].enabled === false);
});

test('算式识别：常见句式换算成可计算的算式，解析不通的不生成', () => {
  const found = [];
  for (const skill of snapshot.skills) {
    for (const row of effectsOf(skill.name).calcs) found.push([skill.name, row.formula]);
  }
  assert.deepEqual(found.sort(), [
    ['想象强壮', '力量+体质'], ['想象迅速', '敏捷+感知'],
    ['屏障', '意志*5'], ['硬功', '护甲*3'], ['枪指', '意志+气质'], ['鼓舞', '气质*1/10'],
    ['水上行走', '智力/10*10'], ['水下呼吸', '智力/10*10'], ['水上呼吸', '智力/10*10'],
    ['究极炸弹', '等级*100'], ['鬼车术', '意志/20*1000'], ['聚灵成祟', '感知/2'],
    ['被召唤术', '精神上限/50*1'], ['凡有念，必被知', '精神上限/50*1'],
    ['超级力量', '(力量+意志)*5'], ['超级力量', '力量/2'], ['风驰电掣', '意志*2'],
    ['外卖术', '精神上限*10/100'], ['社畜术', '精神上限*5/100'],
  ].sort());
  // 骰子、未知数值与纯提及不生成算式。
  assert.deepEqual(effectsOf('魔法护盾').calcs, []);
  assert.deepEqual(effectsOf('气力灌注').calcs, []);
  assert.deepEqual(effectsOf('火球术').calcs, []);
});

test('数值提及：属性、等级、特殊属性、资源都会列出，未记录的不列出', () => {
  const light = effectsOf('轻功').mentions;
  assert.deepEqual(light.map(item => item.label).sort(), ['等级', '敏捷'].sort());
  const barrier = effectsOf('屏障').mentions.map(item => item.label);
  assert.ok(barrier.includes('意志') && barrier.includes('等级') && barrier.includes('抗性') && barrier.includes('全能减伤') && barrier.includes('精神上限'));
  assert.ok(effectsOf('窥视').mentions.some(item => item.label === '灵感'), '资源按显示名提及');
  assert.ok(effectsOf('练气法').mentions.some(item => item.label === '气上限'), '已接入的武者气上限应被列出');
  assert.ok(!effectsOf('练气法').mentions.some(item => item.label.includes('移动速度')), '卡上没有的数值不列出');
  const level = effectsOf('轻功').mentions.find(item => item.label === '等级');
  assert.ok(level.variants.includes('武者等级') && level.fields.includes('被动效果'));
});

test('玩家修改：覆盖、手动条目与总开关的规范化', () => {
  assert.deepEqual(skillTools.normalizeEffectState(undefined), {});
  assert.deepEqual(skillTools.normalizeEffectState({}), {});
  assert.deepEqual(skillTools.normalizeEffectState({ bonusEnabled: true, effectOverrides: {}, manualEffects: [] }), {}, '默认值不写入角色');
  const state = skillTools.normalizeEffectState({
    bonusEnabled: false,
    effectOverrides: {
      '被动效果|bonus|attr.agility|敏捷属性提升自身武者等级': { formula: ' 等级*2 ', enabled: false },
      '坏键': { formula: 'x'.repeat(501) },
      '只有开关': { enabled: true },
      '空': {},
      '不是对象': 'x',
    },
    manualEffects: [
      { id: 'm1', kind: 'bonus', target: 'attr.strength', formula: '等级', enabled: true, label: '自填' },
      { id: 'm1', kind: 'calc', formula: '意志*5' },
      { kind: 'bonus', target: 'attr.nope', formula: '1' },
      { kind: 'bonus', target: 'custom.3', formula: '2' },
      { kind: 'other', formula: '3' },
      { kind: 'calc', formula: '' },
      null,
    ],
  });
  assert.deepEqual(state, {
    bonusEnabled: false,
    effectOverrides: {
      '被动效果|bonus|attr.agility|敏捷属性提升自身武者等级': { formula: '等级*2', enabled: false },
      '只有开关': { enabled: true },
    },
    manualEffects: [
      { id: 'm1', kind: 'bonus', target: 'attr.strength', formula: '等级', enabled: true, label: '自填' },
      { id: 'manual_1_1', kind: 'calc', target: '', formula: '意志*5', enabled: true },
      { id: 'manual_3_2', kind: 'bonus', target: 'custom.3', formula: '2', enabled: true },
    ],
  });
  assert.deepEqual(skillTools.normalizeEffectState(state), state, '规范化幂等');
  assert.ok(skillTools.bonusTargetOptions().some(option => option.target === 'special.dr_mental' && option.label === '精神减伤'));
  assert.equal(skillTools.targetLabel('attr.intelligence'), '智力');
  assert.equal(skillTools.targetLabel('special.db_magic'), '魔法增伤');
  assert.equal(skillTools.targetLabel('hp.max'), '生命上限');
});

test('玩家修改参与识别结果：改算式、关单条、手动条目与失效修改', () => {
  const skill = byName('轻功');
  const base = { professionCode: skill.professionCode, fields: skill.fields };
  const auto = effectsOf('轻功').bonuses[0];
  assert.equal(auto.enabled, true);
  assert.equal(auto.origin, 'auto');
  const edited = skillTools.resolveSkillEffects({
    ...base, bonusEnabled: false,
    effectOverrides: {
      [auto.key]: { formula: '等级*2', enabled: false },
      '被动效果|bonus|attr.agility|已经不存在的句子': { formula: '1' },
    },
    manualEffects: [{ id: 'm1', kind: 'calc', formula: '力量+体质', label: '学习条件' }],
  }, schema.professions, { catalog });
  assert.equal(edited.bonuses[0].formula, '等级*2');
  assert.equal(edited.bonuses[0].autoFormula, '等级');
  assert.equal(edited.bonuses[0].enabled, false);
  assert.equal(edited.bonuses[0].origin, 'edited');
  assert.deepEqual(edited.orphans.map(item => item.key), ['被动效果|bonus|attr.agility|已经不存在的句子']);
  assert.deepEqual(edited.calcs.map(row => [row.origin, row.formula, row.snippet]), [['manual', '力量+体质', '学习条件']]);
  const broken = skillTools.resolveSkillEffects({ ...base, effectOverrides: { [auto.key]: { formula: '等级*' } } }, schema.professions, { catalog });
  assert.equal(broken.bonuses[0].valid, false);
  assert.ok(broken.bonuses[0].error);
});

test('识别结果可以改写效果文本或删除，原技能栏目不变，删除后仍可恢复', () => {
  const gh = byName('鬼车术');
  const base = { professionCode: gh.professionCode, fields: gh.fields };
  const resolveWithCatalog = skill => skillTools.resolveSkillEffects(skill, schema.professions, { catalog });
  const row = resolveWithCatalog(base).calcs[0];
  assert.equal(row.formula, '意志/20*1000');
  const originalSnippet = row.snippet;
  const edited = resolveWithCatalog({
    ...base,
    effectOverrides: { [row.key]: { snippet: '每20点意志让召唤出的车增重1000kg' } },
  });
  assert.equal(edited.calcs[0].snippet, '每20点意志让召唤出的车增重1000kg');
  assert.equal(edited.calcs[0].autoSnippet, originalSnippet);
  assert.equal(edited.calcs[0].origin, 'edited');
  assert.equal(edited.calcs[0].formula, '意志/20*1000', '只改文本不改算式');
  const deleted = resolveWithCatalog({
    ...base,
    effectOverrides: { [row.key]: { formula: '意志', snippet: '改过的文本', deleted: true } },
  });
  assert.equal(deleted.calcs.length, 1, '删除后的条目保留在列表里以便恢复');
  assert.equal(deleted.calcs[0].deleted, true);
  assert.equal(deleted.calcs[0].enabled, false);
  assert.equal(deleted.orphans.length, 0, '已删除的条目不算失效修改');
  assert.deepEqual(resolveWithCatalog(base).calcs[0].deleted, false);
  assert.deepEqual(gh.fields, byName('鬼车术').fields, '原技能栏目原文不被改写');
  // 规范化接受 snippet 与 deleted，并限制长度；false 与空文本不写入。
  const state = skillTools.normalizeEffectState({
    effectOverrides: {
      'a': { snippet: '改写的效果文本', deleted: true, formula: '1+1' },
      'b': { snippet: 'x'.repeat(201), deleted: false },
      'c': { deleted: false, snippet: '   ' },
    },
  });
  assert.deepEqual(state, { effectOverrides: { a: { formula: '1+1', deleted: true, snippet: '改写的效果文本' } } });
  assert.deepEqual(skillTools.normalizeEffectState(state), state, '规范化幂等');
  // 被删除的加成不再进入派生。
  const light = byName('轻功');
  const lightRow = resolveWithCatalog({ professionCode: light.professionCode, fields: light.fields }).bonuses[0];
  const character = {
    profile: { cls: '武者', level: 5 }, customAttrs: [], resources: [],
    skills: [{ id: 's1', name: '轻功', professionCode: 'wuzhe', fields: light.fields, equipped: true, effectOverrides: { [lightRow.key]: { deleted: true } } }],
  };
  assert.deepEqual(skillTools.collectSkillBonuses(character, schema.professions).rows, []);
  delete character.skills[0].effectOverrides;
  assert.equal(skillTools.collectSkillBonuses(character, schema.professions).rows.length, 1);
});
