import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readCopySource, parseCopyMarkdown, DEFAULT_COPY_DIR } from '../../src/copy-source.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(here, '..', '..');

test('src/copy/ 目录是唯一文案源：原有说明文案完整，新增 UI-* 标题与按钮文案', () => {
  assert.ok(fs.statSync(DEFAULT_COPY_DIR).isDirectory(), '默认文案源应指向 src/copy 目录');
  assert.equal(DEFAULT_COPY_DIR, path.join(appRoot, 'src', 'copy'));
  const copy = readCopySource();
  const ids = Object.keys(copy);
  const legacyIds = ids.filter(id => !id.startsWith('UI-'));
  const uiIds = ids.filter(id => id.startsWith('UI-'));
  assert.ok(legacyIds.length >= 228, '原「说明与提示」条目应完整保留（至少 228 条），实际 ' + legacyIds.length);
  assert.ok(uiIds.length >= 60, '「标题与按钮」应至少有 60 条 UI-* 文案，实际 ' + uiIds.length);
  assert.deepEqual(copy['B-04'], [''], '用户明确删去的智力规则长文不输出');
  assert.equal(copy['PG-04'][0], '', '旧的左侧重复空状态已删除');
  for (const id of ['DT-02', 'DT-05', 'MAG-07', 'OR-01', 'SP-01']) {
    assert.ok(Array.isArray(copy[id]) && copy[id].length > 0, id + ' 应完整保留');
  }
  for (const [id, blocks] of Object.entries(copy)) {
    for (const block of blocks) assert.equal(block.includes('【删除】'), false, id + ' 不应残留删除标记');
  }
  for (const expected of [
    ['UI-APP-TITLE', '时隙卡册 · 全时空领域角色卡'],
    ['UI-NAV-OVERVIEW', '概览'],
    ['UI-BTN-ADD', '添加'],
    ['UI-OV-EDIT-PROFILE', '编辑基础档案'],
    ['UI-PR-TITLE', '基础档案'],
    ['UI-IMG-CROP-TITLE', '裁剪角色头像'],
    ['UI-ATTR-PAGE-TITLE', '属性成长'],
    ['UI-ATTR-ADD-EXTRA', '添加属性增减项'],
    ['UI-SK-PAGE-TITLE', '技能列表'],
    ['UI-SK-ADD', '添加技能'],
    ['UI-SK-PARSE', '粘贴技能原文解析'],
    ['UI-CAT-SKILL-TITLE', '官方技能库'],
    ['UI-CAT-ITEM-BACKPACK', '加入背包'],
    ['UI-TR-PAGE-TITLE', '特性能力'],
    ['UI-INV-PAGE-TITLE', '行囊账本'],
    ['UI-INV-ADD-ITEM', '添加物品'],
    ['UI-INV-MANAGE-FORMATS', '管理格式'],
    ['UI-REL-PAGE-TITLE', '人际关系'],
  ]) {
    assert.equal(copy[expected[0]] && copy[expected[0]][0], expected[1], expected[0] + ' 文案应可读取');
  }
});

test('用户确认的标点规则只作用于句末分号，不改动文字', () => {
  const copy = readCopySource();
  for (const id of ['DT-02', 'DT-06', 'A-14', 'LD-01', 'IT-01', 'INV-04']) {
    for (const block of copy[id] || []) assert.doesNotMatch(block, /；(?=\s*$)/, id + ' 句末分号应收为句号');
  }
  assert.match(copy['DT-02'][0], /点击取消置顶。\n点击置顶。/);
  const draft = parseCopyMarkdown('### T-01 测试\n\n**你的定稿**：\n\n```text\n保留；\n```\n');
  assert.deepEqual(draft['T-01'], ['保留；'], '旧审阅稿的定稿围栏应向下兼容解析');
  const periodDraft = parseCopyMarkdown('### DT-02 测试\n\n**定稿**：\n\n```text\n句子；\n```\n');
  assert.deepEqual(periodDraft['DT-02'], ['句子。'], '句末分号规则仍只作用于原有条目');
});

test('多行定稿中的删除只删除对应行', () => {
  const copy = readCopySource();
  assert.equal(copy['DT-05'][0].includes('它的栏目'), false);
  assert.match(copy['DT-05'][0], /未装载/);
  assert.equal(copy['MAG-07'][0].split('\n').includes('【删除】'), false);
});

test('标题与按钮：单行短文案、四级标题多块解析与重复 ID 校验', () => {
  const single = parseCopyMarkdown('## 标题与按钮\n\n- `UI-A`：中文冒号\n- `UI-B`: 英文冒号\n');
  assert.deepEqual(single['UI-A'], ['中文冒号']);
  assert.deepEqual(single['UI-B'], ['英文冒号']);

  const multi = parseCopyMarkdown('### M-01 示例\n\n#### 1\n第一段\n\n#### 2\n第二段\n');
  assert.deepEqual(multi['M-01'], ['第一段', '第二段']);

  assert.throws(
    () => parseCopyMarkdown('## 标题与按钮\n\n- `UI-DUP`：一\n- `UI-DUP`：二\n'),
    /Duplicate copy id: UI-DUP/,
    '同文件重复 ID 应抛错',
  );

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shixi-copy-'));
  try {
    fs.writeFileSync(path.join(dir, 'a.md'), '## 标题与按钮\n\n- `UI-DUP`：一\n');
    fs.writeFileSync(path.join(dir, 'b.md'), '## 标题与按钮\n\n- `UI-DUP`：二\n');
    assert.throws(
      () => readCopySource(dir),
      /Duplicate copy id "UI-DUP" in b\.md/,
      '跨文件重复 ID 应抛错',
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
