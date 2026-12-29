import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import itemTools from '../../src/item-tools.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const snapshot = JSON.parse(fs.readFileSync(path.resolve(here, '..', 'data', 'official-items.snapshot.json'), 'utf8').replace(/^\uFEFF/, ''));
const officialByName = name => {
  const entry = snapshot.items.find(item => item.name === name);
  assert.ok(entry, '官方快照应包含物品：' + name);
  return entry;
};

test('BUILTIN_ITEM_FORMATS：8 套标准格式与专属栏目完整', () => {
  assert.deepEqual(itemTools.BUILTIN_ITEM_FORMATS, [
    { code: 'general', name: '通用物品', fields: [] },
    { code: 'consumables', name: '消耗品', fields: [] },
    { code: 'armor', name: '装备 · 防具', fields: ['装备条件', '增益', '弱点率'] },
    { code: 'weapon', name: '装备 · 武器', fields: ['武器分类/词条', '专精需求', '坚固度', '攻击伤害'] },
    { code: 'firearms', name: '装备 · 枪械', fields: ['专精需求', '属性需求', '基础命中率', '伤害', '装弹量', '射程'] },
    { code: 'accessories', name: '装备 · 饰品', fields: ['坚固度', '攻击伤害'] },
    { code: 'focuses', name: '装备 · 法器', fields: ['坚固度', '攻击伤害'] },
    { code: 'spell-focus', name: '法术标志物', fields: [] },
  ]);
});

test('qualityTone：品质文本返回对应色系，未知文本回退 neutral', () => {
  const cases = [
    ['白色', 'white'],
    ['绿色', 'green'],
    ['绿色顶级', 'green'],
    ['蓝色', 'blue'],
    ['蓝色顶级', 'blue'],
    ['紫色', 'purple'],
    ['金色', 'gold'],
    ['金橙色', 'gold'],
    ['橙色', 'gold'],
    ['红色', 'red'],
    ['非卖品-不可交易-无价格定位', 'neutral'],
    ['未知文本', 'neutral'],
    ['', 'neutral'],
    [null, 'neutral'],
    [undefined, 'neutral'],
  ];
  for (const [quality, tone] of cases) {
    assert.equal(itemTools.qualityTone(quality), tone, '品质文本「' + quality + '」应返回 ' + tone);
  }
});

test('normalizeCustomItemFormat：去空、去重、上限裁剪、缺失名称返回 null', () => {
  for (const bad of [null, undefined, [], '格式', { name: '   ' }, { fields: ['缺名称'] }]) {
    assert.equal(itemTools.normalizeCustomItemFormat(bad), null);
  }

  const longField = '栏'.repeat(25);
  const manyFields = Array.from({ length: 40 }, (_, index) => `字段${index}`);
  const format = itemTools.normalizeCustomItemFormat({
    id: 'fmt_alpha',
    name: '  ' + '长'.repeat(35) + '  ',
    fields: [
      '  甲   栏目  ',
      '',
      '   ',
      '甲 栏目',
      { key: '  乙  栏目 ' },
      { name: '丙栏目' },
      { key: '   ' },
      null,
      longField,
      ...manyFields,
    ],
    evil: 'drop',
  }, () => 'unused');

  assert.deepEqual(Object.keys(format).sort(), ['fields', 'id', 'name']);
  assert.equal(format.id, 'fmt_alpha');
  assert.equal(format.name, '长'.repeat(30));
  assert.equal(format.name.length, 30);
  assert.equal(format.fields.length, 30);
  assert.equal(format.fields[0], '甲 栏目');
  assert.equal(format.fields[1], '乙 栏目');
  assert.equal(format.fields[2], '丙栏目');
  assert.equal(format.fields[3], longField.slice(0, 20));
  assert.equal(format.fields[4], '字段0');
  assert.ok(format.fields.every(field => typeof field === 'string' && field.length > 0 && field.length <= 20));
  assert.equal(new Set(format.fields).size, format.fields.length);

  const withFactory = itemTools.normalizeCustomItemFormat({ id: 'bad id!', name: '无编号格式', fields: ['甲'] }, prefix => prefix + '_factory');
  assert.equal(withFactory.id, 'format_factory');
  assert.equal(withFactory.name, '无编号格式');
  assert.deepEqual(withFactory.fields, ['甲']);

  const generated = itemTools.normalizeCustomItemFormat({ name: '自动编号格式', fields: [] });
  assert.match(generated.id, /^format_[a-z0-9]+$/);
});

test('allItemFormats 与 findItemFormat：合并去重、空串对齐 blank、未知 code 回退 general', () => {
  const builtins = itemTools.allItemFormats();
  assert.equal(builtins.length, 8);
  assert.deepEqual(builtins.map(format => format.code), itemTools.BUILTIN_ITEM_FORMATS.map(format => format.code));
  assert.ok(builtins.every(format => format.builtin === true && Array.isArray(format.fields)));
  assert.equal(itemTools.allItemFormats(null).length, 8);

  const custom = [
    { id: 'fmt_pill', name: '丹瓶', fields: ['配方', '剂量'] },
    { id: 'general', name: '与内置冲突', fields: ['不应保留'] },
    { id: 'fmt_pill', name: '重复编号', fields: ['重复'] },
    null,
    { id: 'fmt_blank', name: '   ', fields: ['空名称应丢弃'] },
    { id: 'fmt_unique', name: '自定义二', fields: [' 甲 ', '甲', ''] },
    { name: '无编号', fields: 'bad' },
  ];
  const all = itemTools.allItemFormats(custom);
  assert.equal(all.length, 11);
  assert.deepEqual(all.slice(8), [
    { id: 'fmt_pill', name: '丹瓶', fields: ['配方', '剂量'], builtin: false },
    { id: 'fmt_unique', name: '自定义二', fields: ['甲'], builtin: false },
    { id: 'format_7', name: '无编号', fields: [], builtin: false },
  ]);

  const armor = itemTools.findItemFormat('armor');
  assert.equal(armor.code, 'armor');
  assert.equal(armor.builtin, true);
  assert.deepEqual(armor.fields, itemTools.BUILTIN_ITEM_FORMATS.find(format => format.code === 'armor').fields);

  const customHit = itemTools.findItemFormat('fmt_pill', custom);
  assert.equal(customHit.id, 'fmt_pill');
  assert.equal(customHit.name, '丹瓶');
  assert.deepEqual(customHit.fields, ['配方', '剂量']);
  assert.equal(customHit.builtin, false);

  assert.equal(itemTools.findItemFormat('unknown', custom).code, 'general');
  assert.equal(itemTools.findItemFormat('unknown-code', custom).code, 'general');
  for (const blankCode of ['', 'blank']) {
    const blank = itemTools.findItemFormat(blankCode, custom);
    assert.equal(blank.code, 'blank', 'findItemFormat(' + JSON.stringify(blankCode) + ') 应返回空白格式');
    assert.equal(blank, itemTools.BLANK_ITEM_FORMAT);
  }
  assert.equal(itemTools.findItemFormat(undefined, custom).code, 'general');
});

test('BLANK_ITEM_FORMAT 与 createBlankInventoryItem：空白物品默认只有名称、不预置任何显示栏目', () => {
  assert.equal(itemTools.BLANK_ITEM_FORMAT.code, 'blank');
  assert.equal(itemTools.BLANK_ITEM_FORMAT.builtin, true);
  assert.deepEqual(itemTools.BLANK_ITEM_FORMAT.fields, []);
  assert.deepEqual(itemTools.BLANK_ITEM_FORMAT.columns, []);

  const blank = itemTools.createBlankInventoryItem();
  assert.equal(blank.formatCode, 'blank');
  assert.deepEqual(blank.activeColumns, []);
  assert.deepEqual(blank.fields, []);
  assert.equal(blank.name, '');
  assert.equal(blank.quantity, 1);
  assert.deepEqual(itemTools.resolveItemColumns(blank, []), []);

  const namedBlank = { ...blank, name: '只有名称的物品' };
  assert.deepEqual(itemTools.resolveItemColumns(namedBlank, []), [], '除名称外不应出现任何默认显示栏目');
});

test('resolveItemColumns 与按模板按需显示：内置模板、自定义模板、切回 blank 与显式移除栏目', () => {
  const builtinCases = [
    ['consumables', ['数量', '品质', '类型', '售价', '简介', '效果', 'PS']],
    ['firearms', ['品质', '类型', '专精需求', '属性需求', '基础命中率', '伤害', '装弹量', '射程', '售价', '简介', '效果']],
    ['armor', ['品质', '类型', '售价', '装备条件', '增益', '弱点率', '简介', '效果']],
  ];
  for (const [formatCode, expectedColumns] of builtinCases) {
    const format = itemTools.findItemFormat(formatCode);
    assert.deepEqual(format.columns, expectedColumns, formatCode + ' 内置模板栏目');
    const item = itemTools.normalizeInventoryItem({ name: '模板物品', formatCode });
    assert.deepEqual(
      itemTools.resolveItemColumns(item, []),
      expectedColumns,
      formatCode + ' 只应返回该内置模板的栏目'
    );
  }

  const customFormats = [{ id: 'fmt_vehicle', name: '载具', fields: ['载客量', '能源消耗', '副作用'] }];
  const vehicle = itemTools.normalizeInventoryItem({ name: '测试载具', formatCode: 'fmt_vehicle' });
  const vehicleColumns = itemTools.resolveItemColumns(vehicle, customFormats);
  assert.deepEqual(vehicleColumns, ['载客量', '能源消耗', '副作用']);
  for (const forced of ['品质', '售价', '简介']) {
    assert.equal(vehicleColumns.includes(forced), false, '自定义模板不应强塞栏目：' + forced);
  }

  const armored = itemTools.normalizeInventoryItem({
    name: '切回空白测试物品',
    formatCode: 'armor',
    quality: '绿色',
    type: '防具',
    fields: [
      { key: '装备条件', value: '力量10' },
      { key: '增益', value: '护甲+40' },
      { key: '弱点率', value: '' },
    ],
  });
  const blanked = itemTools.syncItemFieldsForFormat(armored, 'blank', customFormats);
  assert.equal(blanked.formatCode, 'blank');
  assert.deepEqual(blanked.activeColumns, ['品质', '类型', '装备条件', '增益']);
  assert.deepEqual(itemTools.resolveItemColumns(blanked, customFormats), ['品质', '类型', '装备条件', '增益']);
  assert.equal(itemTools.resolveItemColumns(blanked, customFormats).includes('弱点率'), false, '空白项不应显示');

  const handcrafted = itemTools.normalizeInventoryItem({
    name: '显式栏目测试物品',
    formatCode: 'blank',
    activeColumns: ['品质', '效果', '武器分类'],
    quality: '绿色',
    effect: '造成10点伤害',
    fields: [{ key: '武器分类', value: '单手剑' }],
  });
  assert.deepEqual(itemTools.resolveItemColumns(handcrafted, []), ['品质', '效果', '武器分类']);

  const withoutEffect = itemTools.normalizeInventoryItem({
    ...handcrafted,
    activeColumns: handcrafted.activeColumns.filter(column => column !== '效果'),
    effect: '',
  });
  assert.deepEqual(itemTools.resolveItemColumns(withoutEffect, []), ['品质', '武器分类']);
  assert.equal(itemTools.resolveItemColumns(withoutEffect, []).includes('效果'), false);

  const withoutWeaponColumn = itemTools.normalizeInventoryItem({
    ...withoutEffect,
    activeColumns: withoutEffect.activeColumns.filter(column => column !== '武器分类'),
    fields: [{ key: '武器分类', value: '' }],
  });
  assert.deepEqual(itemTools.resolveItemColumns(withoutWeaponColumn, []), ['品质']);
  assert.equal(itemTools.resolveItemColumns(withoutWeaponColumn, []).includes('武器分类'), false);
});

test('detectItemFormat 与 parseItemText：全量官方 27 条物品原文识别、名称与栏目一致', () => {
  assert.equal(snapshot.items.length, 27, '官方快照应包含 27 条物品');
  for (const entry of snapshot.items) {
    const label = '官方物品「' + entry.name + '」';
    const detected = itemTools.detectItemFormat(entry.rawText);
    assert.equal(detected.code, entry.sheetCode, label + ' 应被 detectItemFormat 识别为 ' + entry.sheetCode);
    const parsed = itemTools.parseItemText(entry.rawText);
    assert.equal(parsed.formatCode, entry.sheetCode, label + ' 的 formatCode 应为 ' + entry.sheetCode);
    assert.equal(parsed.item.formatCode, entry.sheetCode, label + ' 的 item.formatCode 应为 ' + entry.sheetCode);
    assert.equal(parsed.item.name, entry.name, label + ' 应准确提取名称');
    assert.ok(Array.isArray(parsed.columns) && parsed.columns.length > 0, label + ' 应产出非空 columns');
    assert.deepEqual(parsed.columns, parsed.item.activeColumns, label + ' 的 columns 应与 item.activeColumns 一致');
  }
});

test('parseItemText：官方重点物品的品质、类型、自定义栏、价格状态与简介/效果拆分', () => {
  const smallEntry = officialByName('小还丹');
  const smallParsed = itemTools.parseItemText(smallEntry.rawText);
  assert.equal(smallParsed.formatCode, 'consumables');
  assert.equal(smallParsed.item.quality, '绿色');
  assert.equal(smallParsed.item.type, '丹药');
  assert.equal(smallParsed.item.summary, smallEntry.summary);
  assert.equal(smallParsed.item.effect, '服用后恢复1点气');
  assert.equal(smallParsed.item.summary.includes('服用后恢复1点气'), false, '简介不应混入隐式效果');
  assert.equal(smallParsed.item.effect.includes('常见且著名的丹药'), false, '效果不应混入简介');

  const ningEntry = officialByName('凝神丹');
  const ningParsed = itemTools.parseItemText(ningEntry.rawText);
  assert.equal(ningParsed.formatCode, 'consumables');
  assert.equal(ningParsed.item.quality, '绿色');
  assert.equal(ningParsed.item.type, '丹药');
  assert.equal(ningParsed.item.price, '7');
  assert.deepEqual(ningParsed.item.fields, [{ key: '容量', value: '10枚一瓶' }]);
  assert.ok(ningParsed.columns.includes('容量'), '凝神丹的 columns 应保留独立自定义栏「容量」');
  assert.ok(ningParsed.item.summary.includes('凝神丹虽然不太出名'));
  assert.ok(ningParsed.item.effect.startsWith('服用后，可以恢复20点精神力'));

  const yaoEntry = officialByName('药王金丹');
  const yaoParsed = itemTools.parseItemText(yaoEntry.rawText);
  assert.equal(yaoParsed.formatCode, 'consumables');
  assert.equal(yaoParsed.item.priceStatus, 'non_monetary');
  assert.equal(yaoParsed.item.priceNote, '非卖品-不可交易-无价格定位');
  assert.deepEqual(yaoParsed.item.fields.map(field => field.key), ['容量', '获取途径']);
  const yaoFields = Object.fromEntries(yaoParsed.item.fields.map(field => [field.key, field.value]));
  assert.equal(yaoFields['容量'], '1枚');
  assert.ok(yaoFields['获取途径'].startsWith('在青纹界域具有公民身份的暗劲以上修为的武者每个月可以拿到一颗'));
  assert.ok(yaoFields['获取途径'].includes('作为奖品发放'));
  assert.ok(yaoParsed.columns.includes('容量'));
  assert.ok(yaoParsed.columns.includes('获取途径'));

  const barrettEntry = officialByName('“巴雷特”');
  const barrettParsed = itemTools.parseItemText(barrettEntry.rawText);
  assert.equal(barrettParsed.formatCode, 'firearms');
  assert.equal(barrettParsed.item.name, '“巴雷特”');
  assert.equal(barrettParsed.item.quality, '绿色顶级');
  assert.equal(barrettParsed.item.type, '枪械·狙击枪');
  assert.equal(barrettParsed.item.price, '500时空币');
  assert.deepEqual(barrettParsed.item.fields, [
    { key: '专精需求', value: '步枪专精' },
    { key: '基础命中率', value: '70％' },
    { key: '伤害', value: '3d100' },
    { key: '装弹量', value: '15' },
    { key: '射程', value: '3000（每超出1000减少一个1d100的伤害）' },
  ]);
  const normalizeSpace = value => String(value).replace(/\s+/g, ' ').trim();
  assert.equal(normalizeSpace(barrettParsed.item.summary), normalizeSpace(barrettEntry.summary));
  assert.equal(normalizeSpace(barrettParsed.item.effect), normalizeSpace(barrettEntry.effect));
  for (const column of ['专精需求', '基础命中率', '伤害', '装弹量', '射程', '售价', '简介', '效果']) {
    assert.ok(barrettParsed.columns.includes(column), '“巴雷特”的 columns 应包含：' + column);
  }
  assert.equal(barrettParsed.columns.includes('属性需求'), false, '原文没有的属性需求不应被强塞进栏目');

  const pisaEntry = officialByName('比萨斜塔的两枚铁球');
  const pisaParsed = itemTools.parseItemText(pisaEntry.rawText);
  assert.equal(pisaParsed.formatCode, 'spell-focus');
  assert.equal(pisaParsed.item.quality, '蓝色');
  assert.equal(pisaParsed.item.type, '法术标志物');
  assert.equal(pisaParsed.item.summary, pisaEntry.summary);
  assert.equal(pisaParsed.item.effect, pisaEntry.effect);
  for (const column of ['品质', '类型', '简介', '效果']) {
    assert.ok(pisaParsed.columns.includes(column), '比萨斜塔的两枚铁球 columns 应包含：' + column);
  }
});

test('parseItemText：玩家自创栏名独立保留、数量拆解准确且不强行补空白栏', () => {
  const rawText = [
    '【星际滑板】',
    '数量：2块',
    '能源消耗：1格电池/小时',
    '承重上限：150kg',
    '副作用：雨天打滑',
  ].join('\n');
  const parsed = itemTools.parseItemText(rawText);
  assert.equal(parsed.formatCode, 'blank');
  assert.equal(parsed.item.name, '星际滑板');
  assert.equal(parsed.item.quantity, 2);
  assert.equal(parsed.item.unit, '块');
  assert.deepEqual(parsed.item.fields, [
    { key: '能源消耗', value: '1格电池/小时' },
    { key: '承重上限', value: '150kg' },
    { key: '副作用', value: '雨天打滑' },
  ]);
  assert.deepEqual(parsed.columns, ['数量', '能源消耗', '承重上限', '副作用']);
  assert.deepEqual(parsed.item.activeColumns, parsed.columns);
  for (const blankColumn of ['品质', '类型', '售价', '简介', '效果', 'PS']) {
    assert.equal(parsed.columns.includes(blankColumn), false, '自创栏原文没有的栏目不应出现：' + blankColumn);
  }
});

test('normalizeInventoryItem：兼容旧物品并完整保留结构化字段', () => {
  const legacy = itemTools.normalizeInventoryItem({
    id: 'legacy_item_1',
    name: '  旧物品  ',
    description: '第一行\n第二行',
    officialItemId: 'official_legacy_1',
    evil: 'ignored',
  });
  assert.deepEqual(legacy, {
    id: 'legacy_item_1',
    name: '旧物品',
    description: '第一行\n第二行',
    formatCode: 'general',
    quantity: 1,
    unit: '',
    quality: '',
    type: '',
    price: '',
    summary: '',
    effect: '',
    notes: '',
    fields: [],
    officialItemId: 'official_legacy_1',
  });

  const structured = itemTools.normalizeInventoryItem({
    id: 'custom_item_1',
    name: '  结构化物品  ',
    description: '完整说明第一行\n完整说明第二行',
    formatCode: 'fmt_mine',
    quantity: 3.5,
    unit: '瓶',
    quality: '紫色',
    type: '丹药',
    price: '20时空币',
    summary: '简介内容',
    effect: '效果内容',
    notes: '备注内容',
    fields: [
      { key: ' 配方 ', value: ' 秘传 ' },
      { key: '剂量', value: '半瓶' },
    ],
    priceStatus: 'non_monetary',
    priceNote: '非货币价格说明',
    officialItemId: 'official_custom_1',
    sourceNote: '自建来源',
    evil: 'ignored',
  });
  assert.deepEqual(structured, {
    id: 'custom_item_1',
    name: '结构化物品',
    description: '完整说明第一行\n完整说明第二行',
    formatCode: 'fmt_mine',
    quantity: 3.5,
    unit: '瓶',
    quality: '紫色',
    type: '丹药',
    price: '20时空币',
    summary: '简介内容',
    effect: '效果内容',
    notes: '备注内容',
    fields: [
      { key: '配方', value: '秘传' },
      { key: '剂量', value: '半瓶' },
    ],
    priceStatus: 'non_monetary',
    priceNote: '非货币价格说明',
    officialItemId: 'official_custom_1',
    sourceNote: '自建来源',
  });

  const fallback = itemTools.normalizeInventoryItem({ quantity: '', formatCode: '', fields: null });
  assert.equal(fallback.quantity, 1);
  assert.equal(fallback.formatCode, 'general');
  assert.deepEqual(fallback.fields, []);
});

test('syncItemFieldsForFormat：切换格式补齐新模板栏目并保留玩家已填内容', () => {
  const customFormats = [{ id: 'fmt_notes', name: '记录格式', fields: ['记录一', '记录二'] }];
  const original = itemTools.normalizeInventoryItem({
    id: 'sync_item_1',
    name: '同步测试物品',
    formatCode: 'armor',
    fields: [
      { key: '装备条件', value: '力量7' },
      { key: '增益', value: '护甲+40' },
      { key: '自定义栏目', value: '必须保留' },
      { key: '弱点率', value: '' },
      { key: '空栏目', value: '' },
      { key: '', value: '无键值' },
    ],
  });

  const toFirearms = itemTools.syncItemFieldsForFormat(original, 'firearms', customFormats);
  assert.equal(toFirearms.id, 'sync_item_1');
  assert.equal(toFirearms.name, '同步测试物品');
  assert.equal(toFirearms.formatCode, 'firearms');
  assert.deepEqual(toFirearms.fields, [
    { key: '专精需求', value: '' },
    { key: '属性需求', value: '' },
    { key: '基础命中率', value: '' },
    { key: '伤害', value: '' },
    { key: '装弹量', value: '' },
    { key: '射程', value: '' },
    { key: '装备条件', value: '力量7' },
    { key: '增益', value: '护甲+40' },
    { key: '自定义栏目', value: '必须保留' },
    { key: '', value: '无键值' },
  ]);
  assert.deepEqual(original.fields.map(field => field.key), ['装备条件', '增益', '自定义栏目', '弱点率', '空栏目', '']);

  const toCustom = itemTools.syncItemFieldsForFormat(toFirearms, 'fmt_notes', customFormats);
  assert.equal(toCustom.formatCode, 'fmt_notes');
  assert.deepEqual(toCustom.fields, [
    { key: '记录一', value: '' },
    { key: '记录二', value: '' },
    { key: '装备条件', value: '力量7' },
    { key: '增益', value: '护甲+40' },
    { key: '自定义栏目', value: '必须保留' },
    { key: '', value: '无键值' },
  ]);
  assert.deepEqual(toCustom.fields.find(field => field.key === '自定义栏目'), { key: '自定义栏目', value: '必须保留' });
});

test('structuredFromOfficialEntry：官方快照六类工作表样本的格式、价格、专属栏目与多行说明', () => {
  const cases = [
    {
      name: '小还丹',
      formatCode: 'consumables',
      quality: '绿色',
      type: '丹药',
      price: '5时空币/一瓶10枚',
      priceStatus: 'current',
      fields: [],
      descriptionParts: ['售价：5时空币/一瓶10枚', '效果：服用后恢复1点气'],
    },
    {
      name: '百兵七品轻甲',
      formatCode: 'armor',
      quality: '绿色',
      type: '坚固防具·轻型',
      price: '400时空币',
      priceStatus: 'legacy_era',
      fields: [
        { key: '装备条件', value: '力量10，体质10' },
        { key: '增益', value: '护甲+200，增伤+10，\n力量+5，体质+5' },
        { key: '弱点率', value: '40％' },
      ],
      descriptionParts: ['装备条件：力量10，体质10', '增益：护甲+200，增伤+10，\n力量+5，体质+5', '弱点率：40％'],
    },
    {
      name: '圣光十字',
      formatCode: 'accessories',
      quality: '绿色',
      type: '魔法饰品',
      price: '60时空币',
      priceStatus: 'legacy_era',
      fields: [
        { key: '坚固度', value: '2' },
        { key: '攻击伤害', value: '0' },
      ],
      descriptionParts: ['坚固度：2', '攻击伤害：0'],
    },
    {
      name: '“巴雷特”',
      formatCode: 'firearms',
      quality: '绿色顶级',
      type: '枪械·狙击枪',
      price: '500时空币',
      priceStatus: 'legacy_era',
      fields: [
        { key: '专精需求', value: '步枪专精' },
        { key: '基础命中率', value: '70％' },
        { key: '伤害', value: '3d100' },
        { key: '装弹量', value: '15' },
        { key: '射程', value: '3000（每超出1000减少一个1d100的伤害）' },
      ],
      descriptionParts: ['专精需求：步枪专精', '基础命中率：70％', '伤害：3d100', '装弹量：15', '射程：3000'],
    },
    {
      name: '双柄剑',
      formatCode: 'focuses',
      quality: '绿色',
      type: '法器',
      price: '80时空币',
      priceStatus: 'legacy_era',
      fields: [
        { key: '坚固度', value: '5' },
        { key: '攻击伤害', value: '1d6' },
      ],
      descriptionParts: ['坚固度：5', '攻击伤害：1d6'],
    },
    {
      name: '比萨斜塔的两枚铁球',
      formatCode: 'spell-focus',
      quality: '蓝色',
      type: '「法术标志物」',
      price: '550时空币',
      priceStatus: 'current',
      fields: [],
      descriptionParts: ['售价：550时空币'],
    },
  ];

  for (const expected of cases) {
    const entry = officialByName(expected.name);
    const item = itemTools.structuredFromOfficialEntry(entry);
    assert.ok(item, expected.name + ' 应转换为结构化物品');
    assert.equal(item.name, expected.name);
    assert.equal(item.officialItemId, entry.id);
    assert.equal(item.sourceNote, '腾讯文档《物品列表》· ' + entry.sheetName);
    assert.equal(item.formatCode, expected.formatCode);
    assert.equal(item.quality, expected.quality);
    assert.equal(item.type, expected.type);
    assert.equal(item.price, expected.price);
    assert.equal(item.priceStatus, expected.priceStatus);
    assert.equal(item.quantity, 1);
    assert.deepEqual(item.fields, expected.fields);
    assert.ok(item.description.startsWith('【' + entry.name + '】\n'), expected.name + ' 的说明应以标题行开头');
    assert.ok(item.description.split('\n').length > 3, expected.name + ' 应保留多行 description');
    for (const part of expected.descriptionParts) {
      assert.ok(item.description.includes(part), expected.name + ' 的说明缺少：' + part);
    }
    assert.ok(item.description.includes('效果：' + entry.effect), expected.name + ' 的说明应包含效果原文');
    assert.ok(item.description.includes('—— 来源：腾讯文档《物品列表》· ' + entry.sheetName + '。'));
    if (expected.priceStatus === 'legacy_era') {
      assert.equal(item.priceNote, '这是旧时代遗物的遗留标价；新价格有待商议，不代表现价，不用于自动结算。');
      assert.ok(item.description.includes('※ ' + item.priceNote));
      assert.ok(item.description.includes('官方标价（旧时代标价 · 新价格有待商议）：' + expected.price));
    } else {
      assert.equal(item.priceNote, undefined);
      assert.ok(item.description.includes('售价：' + expected.price));
    }
  }

  assert.equal(itemTools.structuredFromOfficialEntry(null), null);
});

test('STARTER_GEAR_BY_CLASS：八职业覆盖、各组选择数与超级使用者六职业来源', () => {
  const expectedMeta = {
    '武者': { groups: 5, pickCount: 2, pickMode: 'choose' },
    '异能者': { groups: 5, pickCount: 2, pickMode: 'choose' },
    '魔法师': { groups: 6, pickCount: 2, pickMode: 'choose' },
    '科技战士': { groups: 6, pickCount: 2, pickMode: 'choose' },
    '契约人': { groups: 6, pickCount: 2, pickMode: 'choose' },
    '秘器师': { groups: 6, pickCount: 2, pickMode: 'choose' },
    '传承人': { groups: 4, pickCount: 2, pickMode: 'choose' },
    '超级使用者': { groups: 6, pickCount: 6, pickMode: 'all' },
  };
  assert.deepEqual(Object.keys(itemTools.STARTER_GEAR_BY_CLASS).sort(), Object.keys(expectedMeta).sort());

  for (const [cls, meta] of Object.entries(expectedMeta)) {
    const guide = itemTools.STARTER_GEAR_BY_CLASS[cls];
    assert.equal(guide.pickCount, meta.pickCount, cls + ' 的 pickCount');
    assert.equal(guide.pickMode, meta.pickMode, cls + ' 的 pickMode');
    assert.equal(guide.groups.length, meta.groups, cls + ' 的分组数');
    assert.equal(new Set(guide.groups.map(group => group.id)).size, guide.groups.length, cls + ' 的分组编号应唯一');
    if (meta.pickMode === 'choose') {
      assert.ok(guide.ruleText.includes(meta.groups + ' 选 ' + meta.pickCount), cls + ' 的规则文案应说明选择数');
      assert.ok(guide.groups.every(group => Array.isArray(group.items) && group.items.length > 0), cls + ' 每个选项都应有可领取物品');
    }
  }
  assert.deepEqual(itemTools.STARTER_GEAR_BY_CLASS['超级使用者'].fromClasses, ['武者', '魔法师', '科技战士', '异能者', '契约人', '秘器师']);
  assert.equal(itemTools.STARTER_GEAR_BY_CLASS['超级使用者'].groups.length, 6);
});

test('getStarterGearGuide：按职业返回清单并按特性匹配初始物品与故乡身份附加物', () => {
  for (const cls of Object.keys(itemTools.STARTER_GEAR_BY_CLASS)) {
    const guide = itemTools.getStarterGearGuide({ profile: { cls } });
    assert.equal(guide.cls, cls);
    assert.equal(guide.classGuide, itemTools.STARTER_GEAR_BY_CLASS[cls]);
    assert.deepEqual(guide.originTraitItems, []);
    assert.ok(guide.generalNote.includes('随身生活用品'));
  }

  const unknown = itemTools.getStarterGearGuide({ profile: { cls: '未知职业' }, customTraits: [] });
  assert.equal(unknown.cls, '未知职业');
  assert.equal(unknown.classGuide, null);
  assert.deepEqual(unknown.originTraitItems, []);
  assert.deepEqual(itemTools.getStarterGearGuide(null).originTraitItems, []);

  const noble = itemTools.getStarterGearGuide({
    profile: { cls: '武者', origin: '异界（贵族）' },
    customTraits: [
      { name: '有备无患', effect: '特性正文' },
      '有备无患（异界·贵族）',
      '一器傍身',
      { name: '一器傍身' },
      '智能助手',
      { name: '不相关特性' },
    ],
  });

  assert.deepEqual(noble.originTraitItems.map(trait => trait.name), ['有备无患', '一器傍身', '智能助手']);
  const prepared = noble.originTraitItems[0];
  assert.equal(prepared.origin, '异界');
  assert.ok(prepared.summary.includes('冒险行囊'));
  assert.deepEqual(prepared.items.map(item => [item.name, item.quantity, item.unit]), [
    ['治疗药水', 3, '瓶'],
    ['解毒剂', 1, '份'],
    ['提灯', 1, '盏'],
    ['绷带', 1, '卷'],
  ]);
  assert.deepEqual(prepared.byIdentity['平民'].map(item => item.name), ['采集工具']);
  assert.deepEqual(prepared.byIdentity['冒险者'].map(item => item.name), ['烟幕弹']);
  assert.deepEqual(prepared.byIdentity['贵族'].map(item => item.name), ['魔法卷轴']);
  assert.equal(prepared.byIdentity['贵族'][0].quantity, 1);
  assert.equal(prepared.byIdentity['贵族'][0].unit, '卷');
  assert.ok(prepared.byIdentity['贵族'][0].summary.includes('贵族'));
  assert.deepEqual(noble.originTraitItems[1].items.map(item => item.name), ['武器']);
  assert.deepEqual(noble.originTraitItems[2].items.map(item => item.name), ['智能机械助手']);
});

test('normalizeStarterGear 与 normalizeClassGear：默认结构、完整字段与异常输入兜底', () => {
  assert.deepEqual(itemTools.normalizeStarterGear(), { claimedIds: [], dismissed: false });
  for (const bad of [null, [], 'bad', 42]) {
    assert.deepEqual(itemTools.normalizeStarterGear(bad), { claimedIds: [], dismissed: false });
  }
  assert.deepEqual(itemTools.normalizeStarterGear({
    claimedIds: ['wuzhe-1', ' wuzhe-1 ', '', 42, null, 'keji-5'],
    dismissed: 1,
    extra: 'drop',
  }), { claimedIds: ['wuzhe-1', '42', 'keji-5'], dismissed: true });
  assert.deepEqual(itemTools.normalizeStarterGear({ claimedIds: 'not-array', dismissed: 0 }), { claimedIds: [], dismissed: false });

  const defaults = {
    terminal: { name: '', quality: '', summary: '', features: '', notes: '', accessories: [] },
    soulVessel: { name: '', quality: '', prototype: '', form: '', durability: '', effect: '', ruleAbility: '', notes: '', fields: [] },
    spiritCylinder: { name: '', quality: '', currentFragments: 0, notes: '' },
    powerArmor: { name: '', quality: '', prototype: '', armorBonus: '', boostedSkills: '', appearance: '', notes: '', fields: [] },
  };
  assert.deepEqual(itemTools.normalizeClassGear(), defaults);
  assert.deepEqual(itemTools.normalizeClassGear(null), defaults);
  assert.deepEqual(itemTools.normalizeClassGear({
    terminal: [],
    soulVessel: 'bad',
    spiritCylinder: null,
    powerArmor: 42,
    extra: 'drop',
  }), defaults);

  const normalized = itemTools.normalizeClassGear({
    terminal: {
      name: ' 个人终端 ',
      quality: '绿色',
      summary: ' 终端摘要 ',
      features: [' 扫描 ', '通讯', ''],
      notes: ' 终端备注 ',
      accessories: [
        null,
        'bad',
        { id: 'acc_existing', name: ' 扫描仪 ', quality: '蓝色', type: ' 配件 ', effect: ' 效果 ', equipped: 1, notes: ' 配件备注 ', extra: 'drop' },
        { id: 'bad id', name: '自动编号配件', quality: '', type: '', effect: '', equipped: 0, notes: '' },
      ],
      extra: 'drop',
    },
    soulVessel: {
      name: ' 本命秘器 ',
      quality: '紫色',
      prototype: ' 原型 ',
      form: ' 形态 ',
      durability: ' 坚固 ',
      effect: ' 效果 ',
      ruleAbility: ' 规则能力 ',
      notes: ' 秘器备注 ',
      fields: [{ key: ' 器灵 ', value: ' 沉睡 ' }, { key: '', value: '仅值' }, { key: '', value: '' }],
      extra: 'drop',
    },
    spiritCylinder: { name: ' 铸灵筒 ', quality: '蓝色', currentFragments: '7.5', notes: ' 筒备注 ', extra: 'drop' },
    powerArmor: {
      name: ' 专属作战装甲 ',
      quality: '金色',
      prototype: ' 原型 ',
      armorBonus: ' 护甲+10 ',
      boostedSkills: [' 力量 ', '体质', ''],
      appearance: ' 外观 ',
      notes: ' 装甲备注 ',
      fields: { 能量: '20', 重量: ' 重 ' },
      extra: 'drop',
    },
    extra: 'drop',
  }, () => 'acc_generated');

  assert.deepEqual(normalized, {
    terminal: {
      name: '个人终端',
      quality: '绿色',
      summary: '终端摘要',
      features: '扫描、通讯',
      notes: '终端备注',
      accessories: [
        { id: 'acc_existing', name: '扫描仪', quality: '蓝色', type: '配件', effect: '效果', equipped: true, notes: '配件备注' },
        { id: 'acc_generated', name: '自动编号配件', quality: '', type: '', effect: '', equipped: false, notes: '' },
      ],
    },
    soulVessel: {
      name: '本命秘器',
      quality: '紫色',
      prototype: '原型',
      form: '形态',
      durability: '坚固',
      effect: '效果',
      ruleAbility: '规则能力',
      notes: '秘器备注',
      fields: [{ key: '器灵', value: '沉睡' }, { key: '', value: '仅值' }],
    },
    spiritCylinder: { name: '铸灵筒', quality: '蓝色', currentFragments: 7.5, notes: '筒备注' },
    powerArmor: {
      name: '专属作战装甲',
      quality: '金色',
      prototype: '原型',
      armorBonus: '护甲+10',
      boostedSkills: '力量、体质',
      appearance: '外观',
      notes: '装甲备注',
      fields: [{ key: '能量', value: '20' }, { key: '重量', value: '重' }],
    },
  });

  assert.equal(itemTools.normalizeClassGear({ spiritCylinder: { currentFragments: -3 } }).spiritCylinder.currentFragments, 0);
  assert.equal(itemTools.normalizeClassGear({ spiritCylinder: { currentFragments: 'not-number' } }).spiritCylinder.currentFragments, 0);
  assert.equal(itemTools.normalizeClassGear({ spiritCylinder: { currentFragments: Infinity } }).spiritCylinder.currentFragments, 0);
});
