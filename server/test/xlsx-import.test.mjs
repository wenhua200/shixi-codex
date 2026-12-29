import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import xlsxImport from '../../src/xlsx-import.js';
import skillTools from '../../src/skill-tools.js';
import itemTools from '../../src/item-tools.js';
import { openStore } from '../src/store.mjs';
import { createApp } from '../src/app.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(here, '..', '..');
const snapshotPath = path.resolve(here, '..', 'data', 'official-skills.snapshot.json');
const blankPath = path.resolve(appRoot, '..', '全时空领域空白角色卡正式版1.3.0.xlsx');
const parseXlsxCharacter = xlsxImport.parseXlsxCharacter || (xlsxImport.default && xlsxImport.default.parseXlsxCharacter);

// ---------------------------------------------------------------------------
// Minimal standard XLSX builder for tests (ZIP + XML + sharedStrings + formulas)
// ---------------------------------------------------------------------------

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < buffer.length; i += 1) c = CRC_TABLE[(c ^ buffer[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}

function makeZip(entries) {
  const localChunks = [];
  const centralChunks = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8');
    const raw = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(String(entry.data), 'utf8');
    const method = entry.store ? 0 : 8;
    const compressed = method === 0 ? raw : zlib.deflateRawSync(raw);
    const crc = crc32(raw);
    const flags = 0x0800 | (entry.dataDescriptor ? 0x0008 : 0);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034B50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(flags, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0x21, 12);
    local.writeUInt32LE(entry.dataDescriptor ? 0 : crc, 14);
    local.writeUInt32LE(entry.dataDescriptor ? 0 : compressed.length, 18);
    local.writeUInt32LE(entry.dataDescriptor ? 0 : raw.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);

    const parts = [local, name, compressed];
    if (entry.dataDescriptor) {
      const descriptor = Buffer.alloc(16);
      descriptor.writeUInt32LE(0x08074B50, 0);
      descriptor.writeUInt32LE(crc, 4);
      descriptor.writeUInt32LE(compressed.length, 8);
      descriptor.writeUInt32LE(raw.length, 12);
      parts.push(descriptor);
    }
    const localRecord = Buffer.concat(parts);
    localChunks.push(localRecord);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014B50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(flags, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0x21, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    centralChunks.push(central, name);

    offset += localRecord.length;
  }
  const centralDirectory = Buffer.concat(centralChunks);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054B50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDirectory.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);
  return Buffer.concat([...localChunks, centralDirectory, eocd]);
}

function xmlEsc(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function colIndex(letters) {
  let n = 0;
  for (const ch of String(letters).toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n;
}

function buildXlsx(sheetDefs) {
  const shared = [];
  const sharedMap = new Map();

  function internPlain(value) {
    const key = 'p:' + value;
    if (sharedMap.has(key)) return sharedMap.get(key);
    const index = shared.length;
    shared.push('<si><t xml:space="preserve">' + xmlEsc(value) + '</t></si>');
    sharedMap.set(key, index);
    return index;
  }

  function internRich(runs) {
    const key = 'r:' + runs.join('\u0001');
    if (sharedMap.has(key)) return sharedMap.get(key);
    const index = shared.length;
    shared.push('<si>' + runs.map(run => '<r><rPr><b/></rPr><t xml:space="preserve">' + xmlEsc(run) + '</t></r>').join('') + '</si>');
    sharedMap.set(key, index);
    return index;
  }

  function buildCellXml(spec, col, row) {
    let attrs = ' r="' + col + row + '"';
    let inner = '';
    if (spec.f !== undefined) inner += '<f>' + xmlEsc(spec.f) + '</f>';
    const value = spec.v;
    if (spec.rich) {
      attrs += ' t="s"';
      inner += '<v>' + internRich(spec.rich) + '</v>';
    } else if (spec.t === 'inlineStr') {
      attrs += ' t="inlineStr"';
      inner += '<is><t xml:space="preserve">' + xmlEsc(value == null ? '' : value) + '</t></is>';
    } else if (spec.t === 'str') {
      attrs += ' t="str"';
      inner += '<v>' + xmlEsc(value == null ? '' : value) + '</v>';
    } else if (typeof value === 'number') {
      inner += '<v>' + String(value) + '</v>';
    } else if (typeof value === 'string') {
      attrs += ' t="s"';
      inner += '<v>' + internPlain(value) + '</v>';
    } else if (value !== undefined && value !== null) {
      inner += '<v>' + xmlEsc(value) + '</v>';
    }
    return '<c' + attrs + (inner ? '>' + inner + '</c>' : '/>');
  }

  function buildSheetXml(rowsMap) {
    const rowNumbers = Object.keys(rowsMap).map(Number).sort((a, b) => a - b);
    let body = '';
    for (const row of rowNumbers) {
      const cells = rowsMap[row];
      if (!cells) continue;
      const cols = Object.keys(cells).sort((a, b) => colIndex(a) - colIndex(b));
      if (!cols.length) continue;
      body += '<row r="' + row + '">';
      for (const col of cols) {
        const rawSpec = cells[col];
        if (rawSpec === null || rawSpec === undefined) continue;
        const spec = (typeof rawSpec === 'object' && !Array.isArray(rawSpec)) ? rawSpec : { v: rawSpec };
        body += buildCellXml(spec, col, row);
      }
      body += '</row>';
    }
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>' + body + '</sheetData></worksheet>';
  }

  const sheetXmls = sheetDefs.map(def => buildSheetXml(def.rows || {}));
  const workbookXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>'
    + sheetDefs.map((def, index) => '<sheet name="' + xmlEsc(def.name) + '" sheetId="' + (index + 1) + '" r:id="rId' + (index + 1) + '"/>').join('')
    + '</sheets></workbook>';
  const relsXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
    + sheetDefs.map((def, index) => '<Relationship Id="rId' + (index + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet' + (index + 1) + '.xml"/>').join('')
    + '</Relationships>';
  const sharedXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="' + shared.length + '" uniqueCount="' + shared.length + '">' + shared.join('') + '</sst>';
  const contentTypes = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/></Types>';
  const rootRels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>';

  const entries = [
    { name: '[Content_Types].xml', data: contentTypes },
    { name: '_rels/.rels', data: rootRels },
    { name: 'xl/workbook.xml', data: workbookXml, dataDescriptor: true },
    { name: 'xl/_rels/workbook.xml.rels', data: relsXml },
    { name: 'xl/sharedStrings.xml', data: sharedXml },
    ...sheetXmls.map((xml, index) => ({ name: 'xl/worksheets/sheet' + (index + 1) + '.xml', data: xml, store: index === 0 })),
  ];
  return makeZip(entries);
}

function put(rows, row, col, value) {
  if (!rows[row]) rows[row] = {};
  rows[row][col] = value;
}

function rowsOf(sheetDefs, name) {
  const def = sheetDefs.find(item => item.name === name);
  assert.ok(def, '测试工作簿缺少工作表：' + name);
  return def.rows;
}

function createStandardSheets() {
  const basic = {
    2: { B: '姓名', G: '经历', H: '收获' },
    3: { B: { v: '测试角色 & <一>', t: 's' }, D: { rich: ['外貌：', '黑发 & 披风'] }, G: '初遇', H: '获得法杖' },
    4: { G: '旅行', H: '结识伙伴' },
    5: { B: '玩家', C: '玩家甲' },
    6: { C: '女' },
    7: { C: '精灵' },
    8: { C: '20' },
    9: { C: '异变' },
    10: { B: '职业', C: '魔法师' },
    11: { C: '元素学派' },
    12: { B: '等级', C: 4 },
    13: { C: '输出' },
    14: { C: '辅助' },
    17: { B: '背景故事\n第二行' },
  };

  const main = {
    3: { C: { f: '1+1', v: 2 } },
    9: { D: { f: '2+2', v: 4 }, G: { f: '3+3', v: 6 } },
    12: { F: { f: '4+4', v: 8 } },
    14: { F: { f: '5+5', v: 10 } },
    19: { C: { f: '6+6', v: 12 }, E: { f: '7+7', v: 14 }, G: { f: '8+8', v: 16 } },
    21: { C: { f: '9+9', v: 18 }, H: { f: '10+10', v: 20 } },
    24: { B: '知识', C: '知识等级', D: '熟练度', E: '知识', F: '知识等级', G: '熟练度' },
    25: { B: '魔法学', C: '高级', D: 75, E: '历史', F: '中级', G: 40 },
  };

  const attrs = {
    7: { B: '力量', D: '初始', E: '种族加成', F: '天赋加成' },
    8: { D: 10, E: 2, F: 1 },
    9: { D: '力量天赋', E: '装备', F: '药水' },
    10: { D: { f: 'D8+E8', v: 12 }, E: 3, F: 1 },
    11: { B: '敏捷' },
    12: { D: 8, E: 1 },
    13: { E: '敏捷装备' },
    14: { E: 2 },
    15: { B: '体质' },
    16: { D: 9 },
    19: { B: '智力' },
    20: { D: 12, E: 2 },
    23: { B: '气质' },
    24: { D: 7 },
    27: { B: '意志' },
    28: { D: 6 },
    31: { B: '感知' },
    32: { D: 5 },
    37: { B: '额外生命', D: '护符', E: '天赋' },
    38: { D: 5, E: 2 },
    39: { B: '额外精神力' },
    40: { D: 4 },
    43: { B: '护甲' },
    44: { D: 3, E: 2 },
    45: { B: '抗性' },
    46: { D: 1 },
    47: { B: '命中' },
    48: { D: 4 },
    49: { B: '全能减伤' },
    50: { D: 2 },
    51: { B: '物理减伤' },
    52: { D: 1 },
    53: { B: '能量减伤' },
    54: { D: 1 },
    55: { B: '魔法减伤' },
    56: { D: 1 },
    57: { B: '科学减伤' },
    58: { D: 1 },
    59: { B: '精神减伤' },
    60: { D: 1 },
    61: { B: '全能增伤' },
    62: { D: 2 },
    63: { B: '物理增伤' },
    64: { D: 1 },
    65: { B: '能量增伤' },
    66: { D: 1 },
    67: { B: '魔法增伤' },
    68: { D: 1 },
    69: { B: '科学增伤' },
    70: { D: 1 },
    71: { B: '精神增伤' },
    72: { D: 1 },
    75: { B: '幸运', D: '戒指', E: '基础' },
    76: { D: 7, E: 2 },
    77: { B: '自定义属性2' },
    78: { D: 3 },
  };

  const skills = {
    2: { B: '技能', C: '效果', D: '备注', E: '技能', F: '效果', G: '备注' },
    3: {
      B: '【火焰球】',
      C: '特征：火焰、远程\n施法时间：1 动作\n施法距离：30 米\n其他条件：无\n释放难度：5\n持续时间：瞬间\n效果：造成 2d6 伤害\n相关法术&备注：无',
      D: '个人备注一',
      E: '【烈焰斩】',
      F: '特征：火、近战\n需求：力量 2\n被动效果：无\n主动效果：造成 2d6 斩击伤害\nps：每轮一次',
      G: '个人备注二',
    },
    15: { B: '职业核心描述\n可以换行' },
  };

  const traits = {
    2: { B: '故乡/种族' },
    3: { B: '异变者', C: '效果文本', D: '备注', E: '再生', F: '每回合恢复', G: '备注' },
    8: {
      B: { f: '1+1', v: 2 }, C: { f: '1+1', v: 2 },
      E: { f: '1+1', v: 2 }, F: { f: '1+1', v: 2 },
    },
  };

  const inventory = {
    2: { B: '账单汇总', C: { f: '1+1', v: 2 }, E: '背包', L: '仓库' },
    3: {
      E: '治疗药水',
      H: '长剑', I: '品质：绿色\n类型：武器\n效果：攻击+1',
      L: '备用斗篷', M: '品质：蓝色\n效果：保暖',
      O: '旧箱子',
    },
    4: { E: '帐篷', F: '简介：一顶帐篷\n效果：可以露营' },
  };

  const ledger = {
    2: {
      B: '时空币账单', D: '灵感账单', F: '人脉账单', H: '怨缠账单',
      J: '奇遇账单', L: '线索账单', N: '声望账单',
      P: '命运碎片', R: '自定义资源2', T: '自定义资源3',
    },
    4: {
      B: '任务奖励', C: 100,
      D: '剧情灵感', E: 2,
      F: '结识', G: 1,
      H: '宿怨', I: -1,
      J: '奇遇', K: 1,
      L: '线索', M: 2,
      N: '声望', O: 5,
      P: '命运', Q: 3,
    },
    5: { B: '购买药水', C: -30 },
    6: { B: '项目1' },
    7: { B: '项目2' },
    8: { D: '项目1' },
  };

  const relations = {
    2: { B: '人脉', G: '怨缠' },
    4: { B: '艾琳', C: '盟友', D: '一起冒险', G: '宿敌', H: '敌对', I: '夺走宝物' },
  };

  return [
    { name: '基础', rows: basic },
    { name: '主要数据', rows: main },
    { name: '属性详细', rows: attrs },
    { name: '技能与职业核心', rows: skills },
    { name: '故乡与职业特性', rows: traits },
    { name: '背包和仓库', rows: inventory },
    { name: '账单', rows: ledger },
    { name: '人际关系', rows: relations },
    { name: '职业特性', rows: {} },
    { name: '故乡特性', rows: {} },
    { name: '自动技能', rows: {} },
    { name: '编号', rows: {} },
  ];
}

async function startTestServer() {
  const store = openStore({ dbPath: ':memory:', snapshotPath });
  const server = createApp({ store, indexPath: path.resolve(appRoot, 'index.html') });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  return {
    store,
    server,
    base,
    async close() { await new Promise(resolve => server.close(resolve)); },
  };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

test('真实空白 1.3.0 角色卡：零警告导入且基础结构完整', () => {
  assert.ok(existsSync(blankPath), '缺少基准空白角色卡：' + blankPath);
  const result = parseXlsxCharacter(readFileSync(blankPath), {
    fileName: path.basename(blankPath),
    skillTools,
    itemTools,
  });
  assert.deepEqual(result.warnings, []);
  const character = result.character;
  assert.ok(character.profile.name.length > 0);
  assert.equal(character.profile.level, null);
  assert.ok(character.attributes.strength.talentItems.length >= 1);
  assert.equal(character.attributes.strength.talentItems[0].fixed, true);
  assert.equal(character.skills.length, 0);
  assert.equal(character.customTraits.length, 0);
  assert.equal(character.inventory.backpack.length, 0);
  assert.equal(character.inventory.warehouse.length, 0);
  assert.equal(character.resources.length, 10);
  assert.equal(character.resources.every(resource => resource.entries.length === 0), true);
  assert.equal(character.relations.allies.length, 0);
  assert.equal(character.relations.grudges.length, 0);
  assert.equal(character.talentGrowth.baseLevel, 1);
  assert.equal(character.talentGrowth.choices.length, 0);
  assert.equal(result.summary.warnings, 0);
});

test('填满数据的标准 1.3.0 角色卡：逐项解析并可落库且不重复叠加升级天赋', async t => {
  const buffer = buildXlsx(createStandardSheets());
  const result = parseXlsxCharacter(buffer, { fileName: '测试标准卡.xlsx', skillTools, itemTools });
  assert.deepEqual(result.warnings, []);
  const character = result.character;

  assert.equal(character.profile.name, '测试角色 & <一>');
  assert.equal(character.profile.appearance, '外貌：黑发 & 披风');
  assert.equal(character.profile.player, '玩家甲');
  assert.equal(character.profile.gender, '女');
  assert.equal(character.profile.race, '精灵');
  assert.equal(character.profile.age, '20');
  assert.equal(character.profile.origin, '异变');
  assert.equal(character.profile.cls, '魔法师');
  assert.equal(character.profile.subclass, '元素学派');
  assert.equal(character.profile.level, 4);
  assert.equal(character.profile.role1, '输出');
  assert.equal(character.profile.role2, '辅助');
  assert.equal(character.profile.background, '背景故事\n第二行');
  assert.deepEqual(character.talentGrowth, { cls: '魔法师', baseLevel: 4, choices: [] });

  assert.deepEqual(character.journal.map(entry => [entry.event, entry.gain]), [['初遇', '获得法杖'], ['旅行', '结识伙伴']]);

  const strength = character.attributes.strength;
  assert.equal(strength.talentItems[0].fixed, true);
  assert.deepEqual(strength.talentItems.map(item => item.value), [10, 2, 1]);
  assert.deepEqual(strength.extraItems.map(item => item.value), [3, 1]);
  assert.equal(character.attributes.agility.talentItems[0].value, 8);
  assert.equal(character.attributes.agility.extraItems[0].value, 2);
  assert.equal(character.attributes.constitution.talentItems[0].value, 9);
  assert.equal(character.attributes.intelligence.talentItems[0].value, 12);
  assert.equal(character.attributes.temperament.talentItems[0].value, 7);
  assert.equal(character.attributes.willpower.talentItems[0].value, 6);
  assert.equal(character.attributes.perception.talentItems[0].value, 5);

  assert.deepEqual(character.extraHp.map(item => item.value), [5, 2]);
  assert.deepEqual(character.extraSp.map(item => item.value), [4]);
  assert.deepEqual(character.special.armor.map(item => item.value), [3, 2]);
  assert.deepEqual(character.special.resistance.map(item => item.value), [1]);
  assert.deepEqual(character.special.hit.map(item => item.value), [4]);
  assert.deepEqual(character.special.dr_all.map(item => item.value), [2]);
  assert.deepEqual(character.special.db_mental.map(item => item.value), [1]);
  assert.equal(character.customAttrs[0].name, '幸运');
  assert.deepEqual(character.customAttrs[0].items.map(item => item.value), [7, 2]);
  assert.equal(character.customAttrs[1].name, '自定义属性2');
  assert.deepEqual(character.customAttrs[1].items.map(item => item.value), [3]);
  assert.equal(character.customAttrs.length, 7);

  assert.equal(character.knowledge.length, 2);
  assert.deepEqual([character.knowledge[0].name, character.knowledge[0].level, character.knowledge[0].proficiency], ['魔法学', '高级', 75]);
  assert.deepEqual([character.knowledge[1].name, character.knowledge[1].level, character.knowledge[1].proficiency], ['历史', '中级', 40]);

  assert.equal(character.skills.length, 2);
  const mageSkill = character.skills.find(skill => skill.professionCode === 'mofa');
  const wuzheSkill = character.skills.find(skill => skill.professionCode === 'wuzhe');
  assert.ok(mageSkill, '应识别出魔法师结构化技能');
  assert.ok(wuzheSkill, '应识别出武者结构化技能');
  assert.equal(mageSkill.name, '火焰球');
  assert.equal(mageSkill.equipped, true);
  assert.equal(mageSkill.notes, '个人备注一');
  assert.equal(mageSkill.fields['施法时间'], '1 动作');
  assert.ok(mageSkill.fields['效果'].includes('造成 2d6 伤害'));
  assert.equal(wuzheSkill.name, '烈焰斩');
  assert.equal(wuzheSkill.equipped, true);
  assert.equal(wuzheSkill.notes, '个人备注二');
  assert.ok(wuzheSkill.fields['主动效果'].includes('造成 2d6 斩击伤害'));

  assert.ok(character.classCore.description.includes('职业核心描述'));
  assert.ok(character.classCore.description.includes('可以换行'));
  assert.equal(character.customTraits.length, 2);
  assert.deepEqual([character.customTraits[0].name, character.customTraits[0].effect, character.customTraits[0].note], ['异变者', '效果文本', '备注']);
  assert.deepEqual([character.customTraits[1].name, character.customTraits[1].effect], ['再生', '每回合恢复']);

  assert.equal(character.inventory.backpack.length, 3);
  assert.equal(character.inventory.warehouse.length, 2);
  const allItems = [...character.inventory.backpack, ...character.inventory.warehouse];
  const potion = allItems.find(item => item.name === '治疗药水');
  const sword = allItems.find(item => item.name === '长剑');
  const tent = allItems.find(item => item.name === '帐篷');
  const cloak = allItems.find(item => item.name === '备用斗篷');
  const box = allItems.find(item => item.name === '旧箱子');
  assert.ok(potion && sword && tent && cloak && box);
  assert.equal(potion.formatCode, 'blank');
  assert.equal(box.formatCode, 'blank');
  assert.equal(sword.quality, '绿色');
  assert.equal(sword.type, '武器');
  assert.ok(sword.effect.includes('攻击+1'));
  assert.ok(tent.effect.includes('可以露营'));
  assert.ok(cloak.effect.includes('保暖'));
  for (const item of allItems) {
    assert.ok(item.id && item.name, '物品应保持结构化模型（id 与 name 齐全）');
  }

  const byResource = Object.fromEntries(character.resources.map(resource => [resource.id, resource]));
  assert.equal(character.resources.length, 10);
  assert.deepEqual(byResource.coin.entries.map(entry => [entry.label, entry.amount]), [['任务奖励', 100], ['购买药水', -30]]);
  assert.deepEqual(byResource.inspiration.entries.map(entry => [entry.label, entry.amount]), [['剧情灵感', 2]]);
  assert.deepEqual(byResource.contacts.entries.map(entry => entry.amount), [1]);
  assert.deepEqual(byResource.grudge.entries.map(entry => entry.amount), [-1]);
  assert.deepEqual(byResource.wonder.entries.map(entry => entry.amount), [1]);
  assert.deepEqual(byResource.clue.entries.map(entry => entry.amount), [2]);
  assert.deepEqual(byResource.renown.entries.map(entry => entry.amount), [5]);
  assert.equal(byResource.custom1.name, '命运碎片');
  assert.deepEqual(byResource.custom1.entries.map(entry => [entry.label, entry.amount]), [['命运', 3]]);
  assert.equal(byResource.custom2.name, '自定义资源2');
  assert.equal(byResource.custom3.name, '自定义资源3');

  assert.equal(character.relations.allies.length, 1);
  assert.equal(character.relations.allies[0].name, '艾琳');
  assert.equal(character.relations.allies[0].relation, '盟友');
  assert.equal(character.relations.allies[0].summary, '一起冒险');
  assert.equal(character.relations.grudges.length, 1);
  assert.equal(character.relations.grudges[0].name, '宿敌');
  assert.equal(character.relations.grudges[0].relation, '敌对');
  assert.equal(character.relations.grudges[0].summary, '夺走宝物');

  assert.equal(result.summary.skills, 2);
  assert.equal(result.summary.items, 5);
  assert.equal(result.summary.resources, 8);
  assert.equal(result.summary.resourceEntries, 9);
  assert.equal(result.summary.relations, 2);
  assert.equal(result.summary.warnings, 0);

  const app = await startTestServer();
  t.after(() => app.close());
  const response = await fetch(app.base + '/api/v1/characters', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ character }),
  });
  assert.equal(response.status, 201);
  const savedJson = await response.json();
  const saved = savedJson.character;
  assert.equal(saved.profile.name, '测试角色 & <一>');
  assert.equal(saved.profile.cls, '魔法师');
  assert.equal(saved.profile.level, 4);
  assert.equal(saved.talentGrowth.baseLevel, 4);
  assert.equal(saved.talentGrowth.cls, '魔法师');
  assert.deepEqual(saved.attributes.strength.talentItems.map(item => item.value), [10, 2, 1]);
  assert.equal(saved.attributes.strength.talentItems.some(item => item.auto === true), false, '导入旧卡不应产生 1→N 级自动天赋成长');
  assert.equal(saved.attributes.strength.extraItems.some(item => item.auto === true), false);
  assert.equal(saved.skills.length, 2);
  assert.equal(saved.inventory.backpack.length, 3);
  assert.equal(saved.inventory.warehouse.length, 2);
  assert.equal(saved.resources.find(resource => resource.id === 'custom1').name, '命运碎片');
  assert.equal(saved.relations.allies.length, 1);
  assert.equal(saved.relations.grudges.length, 1);
});

test('非标准内容全部干净丢弃并报告，同时标准数据仍正常导入', () => {
  const sheets = createStandardSheets();
  const basic = rowsOf(sheets, '基础');
  put(basic, 10, 'C', '传承人');
  put(basic, 12, 'C', 3);

  const main = rowsOf(sheets, '主要数据');
  put(main, 3, 'C', 5);
  put(main, 3, 'G', 7);
  put(main, 12, 'F', 3);

  const attrs = rowsOf(sheets, '属性详细');
  put(attrs, 8, 'E', '很高');
  put(attrs, 44, 'D', '很多');

  const skills = rowsOf(sheets, '技能与职业核心');
  put(skills, 4, 'B', '【乱七八糟】');
  put(skills, 4, 'C', '这不是一段标准技能文本\n随便写写');
  put(skills, 5, 'H', '散落内容');
  put(skills, 28, 'B', '额外行');

  const traits = rowsOf(sheets, '故乡与职业特性');
  put(traits, 8, 'D', '自动备注');
  put(traits, 48, 'B', '散落特性');

  const inventory = rowsOf(sheets, '背包和仓库');
  put(inventory, 2, 'E', '行囊');
  put(inventory, 3, 'R', '非标准列');

  const ledger = rowsOf(sheets, '账单');
  put(ledger, 9, 'B', '非法金额');
  put(ledger, 9, 'C', 'abc');

  const relations = rowsOf(sheets, '人际关系');
  put(relations, 2, 'G', '仇人');
  put(relations, 4, 'L', '非标准列');

  sheets.push({ name: '玩家备注', rows: { 1: { A: '额外内容' } } });

  const result = parseXlsxCharacter(buildXlsx(sheets), { fileName: '非标准卡.xlsx', skillTools, itemTools });
  const warnings = result.warnings;
  const hasWarning = (sheet, cellPart, reasonPart) => warnings.some(item =>
    item.sheet === sheet
    && (!cellPart || item.cell.includes(cellPart))
    && (!reasonPart || item.reason.includes(reasonPart)));

  assert.ok(warnings.length > 0);
  assert.ok(hasWarning('玩家备注', '', '非标准工作表'));
  assert.ok(hasWarning('主要数据', 'C3', '公式'));
  assert.ok(hasWarning('属性详细', 'E8', '天赋数值'));
  assert.ok(hasWarning('属性详细', 'D44', '有效数字'));
  assert.ok(hasWarning('账单', 'C9', '金额'));
  assert.ok(hasWarning('技能与职业核心', 'B4', '无法识别'));
  assert.ok(hasWarning('技能与职业核心', 'H5', '超出'));
  assert.ok(hasWarning('技能与职业核心', 'B28', '超出'));
  assert.ok(hasWarning('故乡与职业特性', 'D8', '备注列'));
  assert.ok(hasWarning('故乡与职业特性', 'B48', '超出'));
  assert.ok(hasWarning('背包和仓库', 'E2', '表头'));
  assert.ok(hasWarning('背包和仓库', 'R3', '超出'));
  assert.ok(hasWarning('人际关系', 'G2', '表头'));
  assert.ok(hasWarning('人际关系', 'L4', '超出'));
  const invalidTalentWarning = warnings.find(item => item.sheet === '属性详细' && item.cell === 'E8');
  assert.equal(invalidTalentWarning.preview, '很高');
  const invalidLedgerWarning = warnings.find(item => item.sheet === '账单' && item.cell === 'C9');
  assert.equal(invalidLedgerWarning.preview, '非法金额 / abc');

  const character = result.character;
  assert.equal(character.profile.name, '测试角色 & <一>');
  assert.equal(character.profile.cls, '传承人');
  assert.equal(character.profile.level, 3);
  assert.equal(character.talentGrowth.baseLevel, 3);
  assert.equal(character.journal.length, 2);

  assert.deepEqual(character.attributes.strength.talentItems.map(item => item.value), [10, 1]);
  assert.deepEqual(character.attributes.strength.extraItems.map(item => item.value), [3, 1]);
  assert.deepEqual(character.special.armor.map(item => item.value), [2]);
  assert.equal(character.special.resistance.length, 1);
  assert.equal(character.knowledge.length, 2);

  assert.equal(character.skills.length, 2);
  assert.ok(character.skills.some(skill => skill.professionCode === 'mofa'));
  assert.ok(character.skills.some(skill => skill.professionCode === 'wuzhe'));
  assert.equal(character.skills.some(skill => String(skill.name).includes('乱七八糟')), false);
  assert.ok(character.classCore.description.includes('职业核心描述'));

  assert.equal(character.inventory.backpack.length, 0);
  assert.equal(character.inventory.warehouse.length, 2);
  assert.equal(character.relations.allies.length, 1);
  assert.equal(character.relations.grudges.length, 0);
  const coin = character.resources.find(resource => resource.id === 'coin');
  assert.deepEqual(coin.entries.map(entry => [entry.label, entry.amount]), [['任务奖励', 100], ['购买药水', -30]]);
  assert.equal(character.resources.find(resource => resource.id === 'custom1').name, '命运碎片');
  assert.equal(character.customTraits.length, 2);
  assert.equal(character.customTraits.some(trait => trait.name === '散落特性'), false);
  assert.equal(character.inventory.warehouse.some(item => item.name.includes('非标准')), false);
});

test('萧唐非标准 xlsx 冒烟：不崩溃且返回非空警告', t => {
  const candidates = [];
  for (const directory of [path.resolve(appRoot, '..'), appRoot]) {
    if (!existsSync(directory)) continue;
    let names = [];
    try { names = readdirSync(directory); } catch (error) { names = []; }
    for (const name of names) {
      if (name.endsWith('.xlsx') && name.includes('萧唐')) candidates.push(path.join(directory, name));
    }
  }
  if (!candidates.length) {
    t.skip('工作区不存在萧唐 xlsx 文件');
    return;
  }
  const filePath = candidates.find(item => path.basename(item) === '萧唐.xlsx') || candidates[0];
  const result = parseXlsxCharacter(readFileSync(filePath), { fileName: path.basename(filePath), skillTools, itemTools });
  assert.ok(result.character && result.character.profile, '应返回角色对象');
  assert.ok(result.character.profile.name.length > 0);
  assert.ok(result.warnings.length > 0, '非标准萧唐角色卡应返回丢弃提醒');
  assert.ok(result.warnings.every(item => item.sheet && item.reason));
});

test('非 XLSX 与缺失核心工作表的文件返回清晰中文错误', () => {
  const invalidPrefix = /^不是有效的《全时空领域》1\.3\.0 标准角色卡 \(\.xlsx\) 文件：/;
  assert.throws(
    () => parseXlsxCharacter(new Uint8Array([1, 2, 3, 4, 5]), { fileName: 'bad.xlsx', skillTools, itemTools }),
    error => invalidPrefix.test(error.message) && /ZIP|XLSX/.test(error.message),
  );

  const plainZip = makeZip([{ name: 'hello.txt', data: 'hello' }]);
  assert.throws(
    () => parseXlsxCharacter(plainZip, { fileName: 'plain.xlsx', skillTools, itemTools }),
    error => invalidPrefix.test(error.message) && /工作簿/.test(error.message),
  );

  const missingCore = buildXlsx([{ name: '基础', rows: { 2: { B: '姓名' } } }]);
  assert.throws(
    () => parseXlsxCharacter(missingCore, { fileName: 'missing.xlsx', skillTools, itemTools }),
    error => invalidPrefix.test(error.message) && error.message.includes('缺少核心工作表') && error.message.includes('主要数据') && error.message.includes('属性详细'),
  );
});
