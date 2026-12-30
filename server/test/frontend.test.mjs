import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readCopySource } from '../../src/copy-source.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(here, '..', '..');
const read = relativePath => readFileSync(path.join(appRoot, relativePath), 'utf8');

const appSource = read('src/app.js');
const template = read('src/template.html');
const styles = read('src/styles.css');
const bundle = read('index.html');

test('前端源码仅支持后端模式：不再包含离线存档与本地回退', () => {
  for (const removed of [
    'RUNTIME.mode', 'IS_HTTP', 'STORE_KEY', 'loadStore',
    'probeStorage', 'bootNotice', 'storageAvailable', 'saveImmediately',
    'shixi-codex:store:v1', '本机自动保存', '本机浏览器', '保存失败 · 请导出备份',
    '你现在打开的是单文件离线模式', '离线模式仍可',
  ]) {
    assert.equal(appSource.includes(removed), false, 'app.js 不应再包含离线模式代码/文案：' + removed);
  }
  assert.doesNotMatch(styles, /\.library-offline\b/, '离线库占位样式应已移除');
  assert.equal(template.includes('离线角色卡'), false, '页面 meta 不应再自称离线角色卡');
  assert.equal(template.includes('本机自动保存'), false, '默认保存状态不应再是浏览器本机保存');
  assert.equal(template.includes('数据仅保存在这台设备的浏览器中'), false);
  assert.match(template, /<span id="saveText">正在连接后端…<\/span>/);
});

test('localStorage 只用于记住上次选中的角色 ID，不保存角色数据', () => {
  const usages = [...appSource.matchAll(/localStorage\.(?:getItem|setItem)\(([^)]*)\)/g)].map(match => match[0]);
  assert.equal(usages.length, 2, 'localStorage 的读写应只剩选中角色 ID 这一项界面偏好');
  for (const usage of usages) assert.match(usage, /SERVER_ACTIVE_KEY/);
  assert.equal(appSource.includes('JSON.stringify(store)'), false, '不应再把整份角色库写入浏览器存储');
});

test('非 http(s) 页面只显示仅后端模式提示，不进入角色应用', () => {
  assert.match(appSource, /location\.protocol !== 'http:' && location\.protocol !== 'https:'\) \{ renderBackendOnlyNotice\(\); return; \}/);
  assert.match(appSource, /function renderBackendOnlyNotice\(\)/);
  assert.ok(appSource.includes('时隙卡册仅支持后端模式'));
  assert.ok(appSource.includes("uiCopy('XC-09')"));
});

test('已构建的 index.html 与仅后端模式源码同步，不再含离线模式残留', () => {
  // Markers from each changed input; a stale bundle built from the removed offline mode fails these.
  for (const required of [
    '时隙卡册仅支持后端模式',
    '仅支持 <strong>后端模式</strong> · 基准 1.3.0',
    '<span id="saveText">正在连接后端…</span>',
    '角色数据保存在本地，请注意备份。',
    '请确认时隙卡册后端已启动',
    'window.SHIXI_UI_COPY',
  ]) {
    assert.ok(bundle.includes(required), 'index.html 未包含当前源码标记（请重建前端）：' + required);
  }
  for (const removed of [
    'RUNTIME.mode', 'IS_HTTP', 'shixi-codex:store:v1', '本机自动保存', 'loadStore', 'probeStorage',
    '保存失败 · 请导出备份', '你现在打开的是单文件离线模式', '单文件离线版仍可继续双击本机 index.html 使用',
    'library-offline', '.library-offline',
  ]) {
    assert.equal(bundle.includes(removed), false, 'index.html 仍包含已移除的离线模式代码/样式/文案：' + removed);
  }
  // 自动成长、自选提醒、属性增减项与可消耗生命/精神力界面。
  for (const current of ['TALENT_GROWTH_RULES', '升级自动成长', '升级自选天赋', '属性增减项', '仅改属性值', '消耗 / 回复', 'talent-choice-reminder', 'vitalCurrentInput', 'currentHp', 'currentSp']) {
    assert.ok(appSource.includes(current), 'src/app.js 缺少自动成长/属性界面标记：' + current);
    assert.ok(bundle.includes(current), 'index.html 不是由当前源码构建，缺少：' + current);
  }
  // 魔法师生活质量：可消耗智力、可手填加值、职业核心内的标志物工坊、法术并入统一检索、标志物原文解析与三类效果。
  for (const current of ['currentIntelligence', 'short rest', 'int-rest-row', 'magicBonusInput', 'adjust-magic-bonus', 'renderMagicKitPanel', 'toggle-grant-equipped', 'grant-unavailable-banner', 'getUnifiedSpellRows', 'markerDialog', 'parseMageSpellText', 'parseMarkerText', 'renderGrantEnhancementReminders', '给魔法的效果', '加强特定特征的法术', '影响施法本身的效果', '粘贴标志物原文', 'recoverConsumedHalf']) {
    assert.ok(appSource.includes(current) || bundle.includes(current), 'src/app.js 或 magic-tools 缺少魔法师生活质量标记：' + current);
    assert.ok(bundle.includes(current), 'index.html 不是由当前源码构建，缺少：' + current);
  }
  // Wave 1 统一技能管线：双向标志物绑定与单一可编辑技能模型。
  for (const current of ['grantedBy', 'grantedSkillOwner', 'skillsGrantedBy', 'unbindSkillsFor', 'bind-existing-skill', 'unbind-marker-skill', 'change-skill-binding', 'toggle-grant-equipped', 'grant-unavailable-banner']) {
    assert.ok(appSource.includes(current), 'src/app.js 缺少统一技能管线标记：' + current);
  }
  for (const removed of ['function renderGrantSkillDetail', 'function renderReadOnlyMageGrant', 'function grantedSpellView', 'function allGrantedSpellEntries', 'function activeGrantedSpellEntries', 'function normalizeGrantedSpell', 'unlink-marker-grant', 'delete-marker-grant', '转为自填副本']) {
    assert.equal(appSource.includes(removed), false, 'src/app.js 仍残留旧双轨代码：' + removed);
  }
  // 全职业技能原文解析、属性与算式面板、属性加成开关。
  for (const current of ['SHIXI_SKILL_TOOLS', 'window.SHIXI_SKILL_TOOLS', 'detectProfession', 'parseSkillText', 'scanSkillEffects', 'resolveSkillEffects', 'collectSkillBonuses', 'normalizeEffectState', 'open-skill-parse', 'parse-skill-raw', 'confirm-skill-parse', 'skillEffectsPanel', 'data-skill-effect-formula', 'data-skill-effect-enabled', 'data-skill-effect-snippet', 'data-skill-bonus-master', 'delete-skill-effect', 'positionHelpPanel', 'hideFloatingHelp', 'uiHelpFloating', 'ui-help-floating', 'renderSkillBonusSummary', 'renderSkillBonusRows', 'renderSkillParseDialog', '粘贴技能原文，解析成技能栏目', '本技能提到的数值', '自动应用属性加成', 'AT-01', 'BN-01', 'SP-01', 'AT-14', 'AT-15', 'AT-16', 'skill-effects-panel', '.skill-effect-formula', '.skill-effect-snippet-input', '.ui-help-floating']) {
    assert.ok(appSource.includes(current) || bundle.includes(current) || read('src/skill-tools.js').includes(current), '源码或构建产物缺少技能解析/加成标记：' + current);
    assert.ok(bundle.includes(current), 'index.html 不是由当前源码构建，缺少：' + current);
  }
  const mergedCopy = readCopySource();
  const sampleCopy = mergedCopy['SP-01'] && mergedCopy['SP-01'][0];
  if (sampleCopy) assert.ok(bundle.includes(sampleCopy), '文案应随构建内联（按当前文案文件内容核对）');
  const uiCopyEntries = Object.entries(mergedCopy).filter(([id]) => id.startsWith('UI-'));
  assert.ok(uiCopyEntries.length >= 60, 'src/copy/ 应包含至少 60 条 UI-* 标题与按钮文案');
  for (const sampleId of ['UI-APP-TITLE', 'UI-NAV-OVERVIEW', 'UI-BTN-CLOSE', 'UI-OV-EDIT-PROFILE', 'UI-PR-TITLE', 'UI-IMG-CROP-TITLE', 'UI-ATTR-PAGE-TITLE', 'UI-ATTR-ADD-EXTRA', 'UI-SK-PAGE-TITLE', 'UI-SK-ADD', 'UI-SK-PARSE', 'UI-CAT-SKILL-TITLE', 'UI-CAT-ITEM-BACKPACK', 'UI-TR-PAGE-TITLE', 'UI-INV-PAGE-TITLE', 'UI-INV-ADD-ITEM', 'UI-INV-MANAGE-FORMATS', 'UI-REL-PAGE-TITLE']) {
    assert.ok(mergedCopy[sampleId] && mergedCopy[sampleId][0], '应有新增文案：' + sampleId);
    assert.ok(bundle.includes(mergedCopy[sampleId][0]), 'index.html 应内联新增 UI 文案：' + sampleId);
  }
  for (const obsolete of ['套装条件', '指定法术强化', '特征法术强化', '施法强化']) {
    assert.equal(appSource.includes(obsolete), false, 'src/app.js 仍残留已取消/脱敏的文案：' + obsolete);
    assert.equal(bundle.includes(obsolete), false, 'index.html 仍残留已取消/脱敏的文案：' + obsolete);
  }
  for (const oldCopy of ['额外属性项', '额外提升合计', '只加属性', '暂无额外提升', '添加属性项', '编辑额外来源', '生命属性</span>', '精神力属性</span>']) {
    assert.equal(appSource.includes(oldCopy), false, 'src/app.js 仍残留旧属性/生命精神力文案：' + oldCopy);
    assert.equal(bundle.includes(oldCopy), false, 'index.html 仍残留旧属性/生命精神力文案：' + oldCopy);
  }
});

test('审阅后的解释文案已嵌入构建，技能页以顶部分页切换技能列表与展开的职业核心', () => {
  assert.match(bundle, /SHIXI_UI_COPY\s*=\s*\{/);
  const core = appSource.indexOf('function renderSkills()');
  assert.ok(core > 0);
  const skillBody = appSource.slice(core, appSource.indexOf('// Official skill library', core));
  assert.ok(skillBody.indexOf('<div class="skills-tabs"') >= 0, '技能页顶部应渲染分页 Tab');
  assert.match(skillBody, /role="tablist"/);
  assert.match(skillBody, /data-action="switch-skills-tab" data-tab="list"/);
  assert.match(skillBody, /data-action="switch-skills-tab" data-tab="core"/);
  assert.match(skillBody, /skills-tab-count/);
  assert.match(skillBody, /data-class-core/);
  assert.match(skillBody, /skills-core-page/);
  assert.match(skillBody, /renderSkillRulesPanel\(\{ warningsOnly: true \}\)/);
  assert.match(skillBody, /renderSkillRulesPanel\(\{ embedded: true \}\)/);
  assert.match(skillBody, /renderSkillRulesPanel\(\{ alwaysOpen: true \}\)/);
  assert.match(skillBody, /renderMagicKitPanel\(\)/);
  assert.doesNotMatch(skillBody, /class-core-wrap magic-class-core/, '技能列表工作台下方不再藏折叠职业核心');
  assert.match(appSource, /skillsTab:\s*'list'/, '技能页默认显示技能列表分页');
  assert.match(appSource, /data-class-core/);
  assert.match(appSource, /classCoreOpen:\s*false/, '保留职业核心折叠兼容字段');
  assert.match(appSource, /data-class-core \$\{ui\.classCoreOpen \? 'open' : ''\}/, '非分页场景的职业核心只在本次停留期间保留展开状态');
  assert.match(appSource, /options\.alwaysOpen/, '职业核心支持始终展开形态渲染');
  assert.doesNotMatch(appSource, /function renderSkillRulesPanel[\s\S]{0,1000}LOADOUT &amp; COST/);
  assert.match(appSource, /function uiCopy\(id/);
  assert.match(appSource, /function uiLabel\(id/);
  assert.match(appSource, /function applyStaticCopy\(\)/);
  assert.ok(template.includes('data-copy="UI-BRAND-NAME"'), '静态外壳品牌名应接入文案同步');
  assert.ok(template.includes('data-copy-aria="UI-TOP-IMPORT"'), '顶栏导入按钮应接入 aria 文案');
  assert.ok(template.includes('data-copy-title="UI-TOP-MANAGE-CHAR"'), '顶栏角色入口应接入 title 文案');
  assert.match(appSource, /async function copyText\(text\)/);
  assert.match(appSource, /function helpDetails\(id/);
  assert.ok(bundle.includes('按名称、技能栏目、备注或特征查找；多个关键词用空格分隔。'));
  assert.ok(!bundle.includes('像查词典一样找到你要的那一项。'), '旧的冗长技能页页头已退出默认界面');
});

test('属性来源算式与当前值一次性结算已随前后端共用模块进入构建产物', () => {
  const formulaTools = read('src/formula-tools.js');
  for (const marker of ['SHIXI_FORMULA', 'deriveCharacter', 'evaluateCurrentInput', 'prepareFormula', 'normalizeFormula']) {
    assert.ok(formulaTools.includes(marker), '共用算式模块缺少：' + marker);
  }
  for (const marker of ['window.SHIXI_FORMULA', 'data-formula-input', 'applyVitalExpression', 'previewFormulaText', 'renderFormulaHelp', '实时敏捷*2']) {
    assert.ok(bundle.includes(marker), 'index.html 未包含最新算式界面（请重建前端）：' + marker);
  }
  assert.ok(bundle.includes('SHIXI_FORMULA'), '构建产物必须嵌入前后端共用的算式模块');
  assert.equal(appSource.includes('eval('), false, '前端不得用 eval 执行用户算式');
  assert.equal(formulaTools.includes('eval('), false, '共用算式模块只做受限语法求值');
  assert.equal(formulaTools.includes('new Function'), false,'共用算式模块不得动态生成代码');
});

test('绑定法术置顶只影响顺序，旧价只留标签，旧格式导入被拒绝', () => {
  assert.match(appSource, /function countEquippedSkills\(c, professionCode, category = 'general'\) \{\s*return \(\(c && c\.skills\) \|\| \[\]\)\.filter\(skill => skill && skill\.professionCode === professionCode && !skill\.grantedBy/);
  assert.match(appSource, /function autoEquipForNewSkill\(c, skill\) \{\s*if \(skill && skill\.grantedBy\) return true;/);
  assert.match(appSource, /skill\.equipped = skill\.equipped === false/);
  assert.equal(appSource.includes('function allGrantedSpellEntries'), false, '旧额外法术拼装函数应已移除');
  assert.doesNotMatch(appSource, /暂不使用/);
  assert.doesNotMatch(appSource, /已置顶取消/);
  assert.ok(appSource.includes('旧时代遗物的遗留标价') === false, '旧价长说明已从界面源码移除');
  assert.ok(appSource.includes('这份备份含有 ${legacyCount} 项旧版自由格式技能'), '含旧格式技能的备份必须明确拒绝');
  assert.match(appSource, /raw\.skills\.filter\(v => v && typeof v === 'object' && getSkillProfession\(v\.professionCode\)\)/, '浏览器只接收六职业结构化技能');
});

test('故乡特性参考数据：异变精简为必获总述 origin-71，身份特性拆为三组各 3 项，身份组故乡带额外特性分组', () => {
  const referenceSource = read('src/reference-data.js');
  const marker = 'window.TIME_SPACE_REFERENCE = ';
  const start = referenceSource.indexOf(marker);
  assert.ok(start >= 0, 'reference-data.js 应赋值 window.TIME_SPACE_REFERENCE');
  const end = referenceSource.lastIndexOf(';');
  const reference = JSON.parse(referenceSource.slice(start + marker.length, end));
  const features = reference.originFeatures || {};

  const yixian = features['异变'];
  assert.ok(Array.isArray(yixian), 'originFeatures 应包含「异变」分组');
  assert.equal(yixian.length, 1, '「异变」分组精简为仅 1 项必获总述特性');
  assert.equal(yixian[0].id, 'origin-71');
  assert.equal(yixian[0].required, true, 'origin-71 是必获特性');
  assert.equal(typeof yixian[0].name, 'string');
  assert.ok(yixian[0].name.length > 0);
  assert.equal(typeof yixian[0].effect, 'string');
  assert.ok(yixian[0].effect.length > 0);
  for (const removed of ['逃生方案', '保卫者', '伪装']) {
    assert.equal(yixian.some(item => item.name === removed), false, '「异变」分组不再直接包含身份专属特性：' + removed);
  }

  const identityGroups = [
    ['异变（平民）', 'pingmin', ['逃生方案', '隐蔽专家', '异常狂热粉']],
    ['异变（执法者）', 'zhifa', ['保卫者', '压制者', '灭绝者']],
    ['异变（变异体）', 'bianyi', ['伪装', '对决', '显化']],
  ];
  for (const [groupName, slug, expectedNames] of identityGroups) {
    const list = features[groupName];
    assert.ok(Array.isArray(list), 'originFeatures 应包含身份分组：' + groupName);
    assert.equal(list.length, 3, groupName + ' 应恰有 3 项身份特性');
    assert.deepEqual(list.map(item => item.name), expectedNames, groupName + ' 身份特性名单');
    assert.deepEqual(list.map(item => item.id), expectedNames.map((_, index) => `origin-71-${slug}-${index + 1}`));
    for (const item of list) {
      assert.equal(typeof item.effect, 'string');
      assert.ok(item.effect.length > 0, groupName + ' 的 ' + item.name + ' 应有特性文本');
      assert.equal('required' in item, false, groupName + ' 的身份特性不是必获项');
    }
  }

  for (const [groupName] of identityGroups) {
    const origin = (reference.origins || []).find(item => item.name === groupName);
    assert.ok(origin, 'origins 应包含故乡条目：' + groupName);
    assert.equal(origin.identityGroup, groupName, groupName + ' 的 identityGroup 指向自身身份组');
    assert.equal(origin.group, '异变', groupName + ' 仍归属异变大类');
    assert.deepEqual(origin.extraFeatureGroups, ['俗世', '异界'], groupName + ' 还应从俗世与异界各选 1 项特性');
  }
});

test('构建产物包含本轮新功能关键符号：异变特性参考、属性提升/告别平凡、武者【气】与增补文案', () => {
  for (const marker of [
    'getOriginReferenceSections', 'pendingAttrBoost', 'pendingFarewell',
    'renderQiSummaryCard', 'transcendent-badge', 'currentQi', 'extraQi',
    'OR-01', 'GR-01', 'QI-01',
  ]) {
    assert.ok(bundle.includes(marker), 'index.html 不是由当前源码构建，缺少新功能关键符号：' + marker);
  }
});

test('行囊升级关键符号：模板、构建注入与构建产物保持一致', () => {
  const buildSource = read('src/build.mjs');
  assert.match(template, /<dialog id="itemDialog"/, 'src/template.html 应包含物品分栏编辑弹窗 itemDialog');
  assert.ok(template.includes('/*__ITEM_TOOLS__*/'), 'src/template.html 应预留共享物品工具注入位');
  assert.ok(buildSource.includes("read('item-tools.js')"), 'src/build.mjs 应读取共享物品工具模块');
  assert.ok(buildSource.includes('/*__ITEM_TOOLS__*/'), 'src/build.mjs 应替换共享物品工具注入位');
  assert.ok(buildSource.includes('itemTools'), 'src/build.mjs 应持有物品工具内联变量');

  for (const marker of [
    'SHIXI_ITEM_TOOLS', 'itemDialog', 'BUILTIN_ITEM_FORMATS', 'STARTER_GEAR_BY_CLASS',
    'getStarterGearGuide', 'renderStarterGearReminder', 'renderItemDialog',
    'openFormatManagerDialog', 'classGear', 'powerArmor', 'soulVessel',
    'spiritCylinder', 'INV-10', 'INV-11', 'INV-12',
    'BLANK_ITEM_FORMAT', 'createBlankInventoryItem', 'resolveItemColumns', 'parseItemText',
    'detectItemFormat', 'open-item-parse', 'parse-item-raw', 'confirm-item-parse',
    'add-item-column', 'remove-item-column', 'INV-13',
    'renderResourceStrip', 'starter-gear-banner', 'switch-inventory-tab',
    'reveal-custom-resource', 'expand-starter-gear',
  ]) {
    assert.ok(bundle.includes(marker), 'index.html 未包含行囊升级关键符号（请重建前端）：' + marker);
  }
});

test('外貌图片库、圆形头像裁剪与全站移动端优化：模板和构建产物标记齐全', () => {
  assert.ok(template.includes('id="imageDialog"'), 'src/template.html 应包含外貌图片弹窗 imageDialog');
  for (const marker of [
    'imageDialog', 'openAvatarCropDialog', 'uploadAppearanceImages', 'characterAvatarUrl',
    'avatar-crop-stage', 'export-char-with-images',
    'mobile-pane-', 'mobile-detail-bar', 'attr-mobile-tabs', 'traits-mobile-tabs',
    'relations-mobile-tabs', 'profile-mobile-tabs', 'reveal-custom-attr',
    'IMG-01', 'IMG-02',
  ]) {
    assert.ok(bundle.includes(marker), 'index.html 未包含外貌图片/头像裁剪/移动端优化构建标记（请重建前端）：' + marker);
  }
});

test('云端接入：cloud-client 独立模块内联、创意工坊导航与云端同步/分享导入标记齐全', () => {
  const cloudClient = read('src/cloud-client.js');
  const buildSource = read('src/build.mjs');
  assert.ok(cloudClient.includes("DEFAULT_CLOUD_BASE = 'https://not-don-quixote.kdns.fr'"), 'cloud-client 应内置默认云端基址');
  assert.ok(cloudClient.includes('shixi-codex:cloud-session:v1'), '云端登录态应使用独立 localStorage 键');
  assert.ok(cloudClient.includes('shixi-codex:cloud-shares:v1'), '本机角色→分享码映射应使用独立 localStorage 键');
  assert.ok(cloudClient.includes('shixi_app_b1c0cbdf8c0eb52e791e1e6ea5059a0d8237'), 'cloud-client 应携带客户端标识');
  assert.ok(buildSource.includes("read('cloud-client.js')"), 'build.mjs 应读取 cloud-client.js');
  assert.ok(buildSource.includes('/*__CLOUD_CLIENT__*/'), 'build.mjs 应替换云端客户端占位符');
  assert.ok(template.includes('/*__CLOUD_CLIENT__*/'), 'template.html 应预留云端客户端注入位');
  assert.ok(template.includes('id="cloudDialog"'), 'template.html 应包含云端弹窗 cloudDialog');
  assert.ok(template.includes('id="cloudAccountBtn"'), 'template.html 应包含顶栏云端账号按钮');
  assert.ok(template.includes('data-route-link="workshop"'), 'template.html 应包含创意工坊导航');
  assert.ok(template.includes('href="#workshop"'), '创意工坊导航应指向 #workshop');

  for (const marker of [
    'window.SHIXI_CLOUD',
    'window.SHIXI_CLOUD_BASE',
    'X-Shixi-Client',
    'shixi_app_b1c0cbdf8c0eb52e791e1e6ea5059a0d8237',
    'shixi-codex:cloud-session:v1',
    'shixi-codex:cloud-shares:v1',
    'extractShareCode',
    'listWorkshop',
    'publishShare',
    'getSharedCard',
  ]) {
    assert.ok(cloudClient.includes(marker), 'cloud-client.js 缺少关键标记：' + marker);
    assert.ok(bundle.includes(marker), 'index.html 未内联云端客户端标记（请重建前端）：' + marker);
  }

  for (const marker of [
    'official-catalog/apply',
    'sync-cloud-catalog',
    'cloudAccountBtn',
    'cloudDialog',
    'renderWorkshop',
    'openCloudAccountModal',
    'openCloudShareDialog',
    'importSharedCard',
    'workshop-add-skill',
    'workshop-send-format',
    'cloud-import-submit',
    'data-route-link="workshop"',
    'data-action="sync-cloud-catalog"',
  ]) {
    assert.ok(appSource.includes(marker) || template.includes(marker), 'src/app.js 或模板缺少云端/工坊标记：' + marker);
    assert.ok(bundle.includes(marker), 'index.html 未包含云端/工坊标记（请重建前端）：' + marker);
  }

  const usages = [...appSource.matchAll(/localStorage\.(?:getItem|setItem)\(([^)]*)\)/g)].map(match => match[0]);
  assert.equal(usages.length, 2, 'src/app.js 的 localStorage 读写仍应只有 SERVER_ACTIVE_KEY 这 2 处');
  for (const usage of usages) assert.match(usage, /SERVER_ACTIVE_KEY/);
  assert.equal(cloudClient.includes('shixi-codex:server-active-id'), false, '云端登录态不得复用角色偏好存储键');

  const mergedCopy = readCopySource();
  for (const id of ['UI-NAV-WORKSHOP', 'UI-CAT-SYNC-CLOUD', 'UI-WS-TITLE', 'UI-CLOUD-SHARE-TITLE', 'UI-CLOUD-IMPORT-TITLE', 'UI-WS-PUBLISH']) {
    assert.ok(mergedCopy[id] && mergedCopy[id][0], '应有云端接入文案：' + id);
    assert.ok(bundle.includes(mergedCopy[id][0]), 'index.html 应内联云端接入文案：' + id);
  }
});

test('角色一览与跑团小队：云端接口、只读角色卡弹窗与 GM 仪表盘标记齐全', () => {
  const cloudClient = read('src/cloud-client.js');
  for (const marker of [
    'listShares', 'listParties', 'getParty', 'createParty', 'updateParty', 'deleteParty',
    'addPartyMember', 'removePartyMember', 'partyPageUrl', 'extractPartyCode',
  ]) {
    assert.ok(cloudClient.includes(marker), 'cloud-client.js 缺少角色一览/跑团小队接口：' + marker);
    assert.ok(bundle.includes(marker), 'index.html 未内联角色一览/跑团小队接口（请重建前端）：' + marker);
  }
  assert.match(cloudClient, /function partyPageUrl\(/, 'cloud-client.js 应实现 partyPageUrl');
  assert.ok(cloudClient.includes("'/p/'"), 'partyPageUrl 应指向 /p/:code 只读网页链接');
  assert.ok(cloudClient.includes("'/parties'"), 'cloud-client.js 应请求 /parties 接口');
  assert.ok(cloudClient.includes("'/members'"), 'cloud-client.js 应请求小队成员接口');

  for (const marker of [
    '#roster', 'href="#roster"', 'data-route-link="roster"', 'data-copy="UI-NAV-ROSTER"',
    'id="rosterDialog"',
  ]) {
    assert.ok(template.includes(marker), 'src/template.html 缺少角色一览标记：' + marker);
    assert.ok(bundle.includes(marker), 'index.html 缺少角色一览标记（请重建前端）：' + marker);
  }

  for (const marker of [
    'renderRoster', 'openCloudShareViewer', 'renderPartyDetailPane', 'renderPartyMemberCard',
    'loadShares', 'loadParties', 'openPartyDetail', 'ui.roster', 'computeCharacter(member.share.card)',
    'computeCharacter(share.card)', 'roster-tab', 'data-action="roster-open-share"',
    'party-add-submit', 'party-remove-member', 'roster-overwrite-share', 'roster-delete-share',
    'party-copy-link', 'party-new', 'party-open-code',
  ]) {
    assert.ok(appSource.includes(marker), 'src/app.js 缺少角色一览/跑团小队标记：' + marker);
    assert.ok(bundle.includes(marker), 'index.html 缺少角色一览/跑团小队标记（请重建前端）：' + marker);
  }
  assert.ok(appSource.includes('share.isOwner'), '只读角色卡弹窗应根据 share.isOwner 显示上传者操作');
  assert.ok(appSource.includes('member.canRemove'), 'GM 仪表盘应根据 member.canRemove 控制移出小队');
  assert.ok(appSource.includes('ui.roster.loaded = false'), '上传分享成功后应失效角色一览缓存');
  assert.ok(appSource.includes('前往角色一览'), '上传分享成功后应提供「前往角色一览」快捷按钮');

  for (const cls of ['.roster-grid', '.roster-card', '.party-grid', '.party-member-card', '.party-vitals-row', '.party-attrs-mini', '.readonly-sheet']) {
    assert.ok(styles.includes(cls), 'src/styles.css 缺少角色一览/跑团小队样式：' + cls);
    assert.ok(bundle.includes(cls), 'index.html 缺少角色一览/跑团小队样式（请重建前端）：' + cls);
  }

  const mergedCopy = readCopySource();
  for (const id of ['UI-NAV-ROSTER', 'UI-ROSTER-TAB-SHARES', 'UI-PARTY-TAB-TITLE', 'UI-ROSTER-DETAIL-TITLE', 'UI-PARTY-CREATE', 'UI-PARTY-ADD-MEMBER', 'UI-PARTY-VIEW-FULL', 'ROST-01', 'ROST-02']) {
    assert.ok(mergedCopy[id] && mergedCopy[id][0], '应有角色一览/跑团小队文案：' + id);
    assert.ok(bundle.includes(mergedCopy[id][0]), 'index.html 应内联角色一览/跑团小队文案：' + id);
  }

  const usages = [...appSource.matchAll(/localStorage\.(?:getItem|setItem)\(([^)]*)\)/g)].map(match => match[0]);
  assert.equal(usages.length, 2, '新增角色一览不得在 src/app.js 引入 localStorage 调用');
  for (const usage of usages) assert.match(usage, /SERVER_ACTIVE_KEY/);
});

test('只读角色卡与小队成员卡：合并标志物给予法术并改为可展开完整详情', () => {
  const partyStart = appSource.indexOf('function renderPartyMemberCard(member)');
  const partyEnd = appSource.indexOf('function renderPartyListPane()', partyStart);
  assert.ok(partyStart > 0 && partyEnd > partyStart, '应能定位 renderPartyMemberCard 函数');
  const partySource = appSource.slice(partyStart, partyEnd);
  assert.ok(partySource.includes('grantedSkillOwner'), 'renderPartyMemberCard 应通过 grantedSkillOwner 识别统一 skills 中的标志物法术');
  assert.ok(partySource.includes('legacyGrantedSpellEntries'), 'renderPartyMemberCard 应对旧云端快照的 addedSpells 做去重兜底');
  assert.ok(partySource.includes('readonlyGrantedOwnerLabel'), 'renderPartyMemberCard 应显示给予法术的来源');
  assert.ok(partySource.includes('readonlyGrantedStatus'), 'renderPartyMemberCard 应显示给予法术的装载/装配状态');

  const openViewerStart = appSource.indexOf('async function openCloudShareViewer(codeInput)');
  const openViewerEnd = appSource.indexOf('function openJoinPartyForm(', openViewerStart);
  assert.ok(openViewerStart > 0 && openViewerEnd > openViewerStart, '应能定位 openCloudShareViewer 函数');
  const openViewerSource = appSource.slice(openViewerStart, openViewerEnd);
  assert.ok(openViewerSource.includes('client.getSharedCard(code)'), '程序内打开只读角色卡应计入云端浏览量');
  assert.equal(openViewerSource.includes('noCount: true'), false, '程序内打开只读角色卡不应传 noCount: true 跳过浏览量计数');

  const helperStart = appSource.indexOf('function readonlyGrantedOwnerLabel(entry)');
  const viewerStart = appSource.indexOf('function renderCloudShareViewerHtml(viewer)');
  const viewerEnd = appSource.indexOf('function bindEvents()', viewerStart);
  assert.ok(helperStart > 0 && viewerStart > helperStart && viewerEnd > viewerStart, '应能定位只读辅助函数与 renderCloudShareViewerHtml');
  const viewerSource = appSource.slice(viewerStart, viewerEnd);
  const readonlyFullSource = appSource.slice(helperStart, viewerEnd);
  for (const marker of [
    'grantedSkillOwner', 'legacyGrantedSpellEntries', 'grantEffectsForSkill', 'MAGIC_TOOLS.spellTags',
    '<details class="readonly-entry', 'readonly-entry-summary', 'readonly-entry-preview',
    'readonly-entry-body', 'readonly-kv', 'readonly-badge-grant',
    'readonlyGrantedOwnerLabel', 'readonlyGrantedStatus', 'readonlySkillBodyHtml',
    'readonly-section-hint', '暂无更多详细内容',
  ]) {
    assert.ok(readonlyFullSource.includes(marker), '只读角色卡实现缺少只读展开/给予法术标记：' + marker);
  }
  for (const label of ['法术基盘底板', '核心标志物', '标志物 · ', '未装载', '未装配']) {
    assert.ok(appSource.includes(label), 'src/app.js 缺少给予法术来源/状态文案：' + label);
  }
  for (const marker of ['readonly-skill', 'readonly-trait', 'readonly-item']) {
    assert.ok(viewerSource.includes(marker), '只读角色卡应渲染 details 条目：' + marker);
  }
  for (const slicePattern of ['.slice(0, 120)', '.slice(0, 140)', '.slice(0, 90)']) {
    assert.equal(viewerSource.includes(slicePattern), false, '只读角色卡不得再使用硬截断：' + slicePattern);
    assert.equal(partySource.includes(slicePattern), false, '小队成员卡不得再使用硬截断：' + slicePattern);
  }
  for (const cls of ['.readonly-entry', '.readonly-entry-summary', '.readonly-entry-preview', '.readonly-entry-body', '.readonly-kv', '.readonly-badge-grant']) {
    assert.ok(styles.includes(cls), 'src/styles.css 缺少只读展开样式：' + cls);
  }
  assert.match(styles, /\.readonly-entry\[open\]\s+\.readonly-entry-preview\s*\{[^}]*display:\s*none/, '展开后应隐藏两行预览');
  assert.match(styles, /\.readonly-skills,\s*\.readonly-traits,\s*\.readonly-inventory\s*\{[^}]*align-items:\s*start/, '只读列表应顶部对齐，避免展开拉伸邻卡');
  const usages = [...appSource.matchAll(/localStorage\.(?:getItem|setItem)\(([^)]*)\)/g)].map(match => match[0]);
  assert.equal(usages.length, 2, '只读角色卡改动不得新增 localStorage 调用');
  for (const usage of usages) assert.match(usage, /SERVER_ACTIVE_KEY/);
});

test('旧版 1.3.0 Excel 角色卡导入：解析模块、按钮、自动分流与报告弹窗齐全', () => {
  const xlsxSource = read('src/xlsx-import.js');
  const buildSource = read('src/build.mjs');

  for (const marker of ['SHIXI_XLSX_IMPORT', 'parseXlsxCharacter', 'inflateRaw', 'parseSharedStrings', 'inlineStr', 'hasFormula']) {
    assert.ok(xlsxSource.includes(marker), 'src/xlsx-import.js 缺少关键标记：' + marker);
  }
  assert.ok(xlsxSource.includes('module.exports') && xlsxSource.includes('globalThis'), 'xlsx-import.js 应同时支持 Node 与浏览器全局');
  assert.equal(xlsxSource.includes('eval('), false, 'xlsx-import.js 不使用 eval');
  assert.equal(xlsxSource.includes('new Function'), false, 'xlsx-import.js 不使用动态代码生成');

  assert.ok(buildSource.includes("read('xlsx-import.js')"), 'build.mjs 应读取 xlsx-import.js');
  assert.ok(buildSource.includes('/*__XLSX_IMPORT__*/'), 'build.mjs 应替换 XLSX 导入模块注入位');
  assert.ok(template.includes('/*__XLSX_IMPORT__*/'), 'template.html 应预留 XLSX 导入模块注入位');
  assert.ok(template.includes('id="importXlsxFile"'), 'template.html 应包含 .xlsx 文件选择输入');
  assert.ok(template.includes('accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"'), 'XLSX 选择器应接受 .xlsx');
  assert.ok(template.includes('accept="application/json,.json,.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"'), '顶栏导入选择器应兼容 JSON 与 .xlsx');

  for (const marker of [
    'window.SHIXI_XLSX_IMPORT',
    'function importXlsxFile',
    'importXlsxFile',
    'data-action="import-char-xlsx"',
    'import-char-xlsx',
    'openXlsxImportPicker',
    'handleXlsxImportFile',
    'showXlsxImportReport',
    'xlsx-report-warnings',
    'UI-CHAR-IMPORT-XLSX',
    'UI-XLSX-REPORT-TITLE',
    '旧版 Excel 角色卡导入报告',
    'spreadsheetml',
  ]) {
    assert.ok(bundle.includes(marker), 'index.html 未内联旧版 Excel 导入标记（请重建前端）：' + marker);
  }
  assert.ok(appSource.includes('window.SHIXI_XLSX_IMPORT'), 'app.js 应读取 XLSX 导入模块');
  assert.ok(appSource.includes('function importXlsxFile'), 'app.js 应实现 importXlsxFile');
  assert.ok(appSource.includes("target.id === 'importXlsxFile'"), 'app.js 应绑定首个 .xlsx 文件选择器');
  assert.ok(appSource.includes("data-action=\"import-char-xlsx\""), 'app.js 角色管理弹窗应包含旧版 Excel 导入按钮');
  assert.ok(appSource.includes("target.id === 'importFile'"), 'app.js 顶栏导入应继续处理 importFile');
  assert.ok(appSource.includes("spreadsheetml"), 'app.js 顶栏导入选择 .xlsx 时应自动分流');

  for (const cls of ['.xlsx-import-btn', '.xlsx-report-warnings', '.xlsx-report-stats', '.xlsx-report-clean']) {
    assert.ok(styles.includes(cls), 'src/styles.css 缺少旧版 Excel 导入报告样式：' + cls);
    assert.ok(bundle.includes(cls), 'index.html 缺少旧版 Excel 导入报告样式：' + cls);
  }

  const mergedCopy = readCopySource();
  for (const id of ['UI-CHAR-IMPORT-XLSX', 'UI-XLSX-REPORT-EYEBROW', 'UI-XLSX-REPORT-TITLE', 'UI-XLSX-REPORT-DONE', 'UI-XLSX-REPORT-WARNINGS', 'UI-XLSX-REPORT-CLEAN']) {
    assert.ok(mergedCopy[id] && mergedCopy[id][0], '应有旧版 Excel 导入文案：' + id);
    assert.ok(bundle.includes(mergedCopy[id][0]), 'index.html 应内联旧版 Excel 导入文案：' + id);
  }

  const usages = [...appSource.matchAll(/localStorage\.(?:getItem|setItem)\(([^)]*)\)/g)].map(match => match[0]);
  assert.equal(usages.length, 2, '旧版 Excel 导入不得在 src/app.js 新增 localStorage 调用');
  for (const usage of usages) assert.match(usage, /SERVER_ACTIVE_KEY/);
});

test('前端热更新：清单检查、自动健康确认、更新横幅与大版本提醒标记齐全', () => {
  const cloudClient = read('src/cloud-client.js');
  const buildSource = read('src/build.mjs');
  const mergedCopy = readCopySource();

  // 构建时版本注入：packaging/package.json 优先，SHIXI_HOTFIX_VERSION 可覆盖。
  assert.ok(buildSource.includes("readFileSync(path.join(here, '..', 'packaging', 'package.json'), 'utf8')"), 'build.mjs 应尝试读取 packaging/package.json 的版本');
  assert.ok(buildSource.includes('SHIXI_HOTFIX_VERSION'), 'build.mjs 应支持 SHIXI_HOTFIX_VERSION 覆盖版本');
  assert.ok(buildSource.includes('window.SHIXI_APP_VERSION = '), 'build.mjs 应在构建时注入 SHIXI_APP_VERSION');
  assert.ok(buildSource.includes("version = '0.5.0'"), 'build.mjs 应提供 0.5.0 兜底版本');
  assert.match(bundle, /window\.SHIXI_APP_VERSION\s*=\s*"[^"]+"/, 'index.html 应内联 window.SHIXI_APP_VERSION');
  assert.ok(appSource.includes('window.SHIXI_APP_VERSION'), 'src/app.js 应读取 window.SHIXI_APP_VERSION');

  // 云端客户端：版本比较、清单拉取、热更下载校验与安装包忽略记录。
  for (const marker of [
    'compareVersions', 'fetchUpdateManifest', 'downloadHotfixHtml',
    'getDismissedInstallerVersion', 'setDismissedInstallerVersion',
    '/updates/manifest.json', "cache: 'no-store'", 'crypto.subtle.digest',
    'TextDecoder', 'shixi-codex:dismissed-installer:v1', 'resolveHotfixUrl',
  ]) {
    assert.ok(cloudClient.includes(marker), 'src/cloud-client.js 缺少热更新标记：' + marker);
    assert.ok(bundle.includes(marker), 'index.html 未内联热更新标记（请重建前端）：' + marker);
  }
  assert.match(cloudClient, /function compareVersions\(a, b\)/, 'cloud-client.js 应实现 compareVersions');
  assert.match(cloudClient, /async function fetchUpdateManifest\(/, 'cloud-client.js 应实现 fetchUpdateManifest');
  assert.match(cloudClient, /async function downloadHotfixHtml\(/, 'cloud-client.js 应实现 downloadHotfixHtml');
  assert.match(cloudClient, /function getDismissedInstallerVersion\(/, 'cloud-client.js 应实现 getDismissedInstallerVersion');
  assert.match(cloudClient, /function setDismissedInstallerVersion\(/, 'cloud-client.js 应实现 setDismissedInstallerVersion');
  assert.ok(cloudClient.includes('compareVersions,\n    fetchUpdateManifest,') || cloudClient.includes('compareVersions,\r\n    fetchUpdateManifest,'), 'cloud-client.js 应导出更新相关接口');
  assert.ok(cloudClient.includes('UPDATE_TIMEOUT_MS = 10000'), '更新清单与热更下载应使用 10 秒超时');

  // 界面骨架：更新横幅位于顶栏与主内容之间，侧栏底部有版本入口。
  for (const marker of ['id="updateBanner"', 'class="update-banner"', 'role="status"', 'id="appVersionBtn"', 'data-action="open-update-dialog"', 'id="appVersionText"']) {
    assert.ok(template.includes(marker), 'src/template.html 缺少更新界面标记：' + marker);
    assert.ok(bundle.includes(marker), 'index.html 缺少更新界面标记（请重建前端）：' + marker);
  }
  const bannerIndex = template.indexOf('id="updateBanner"');
  const mainIndex = template.indexOf('<main id="main"');
  const headerIndex = template.indexOf('<header class="topbar">');
  assert.ok(bannerIndex > headerIndex && bannerIndex < mainIndex, '更新横幅应位于 header.topbar 与 main#main 之间');
  assert.match(template, /id="updateBanner" class="update-banner" role="status" hidden/, '更新横幅默认应隐藏');

  // 应用层：原生壳可选方法安全判空、自动确认、静默检查与安装包忽略。
  for (const marker of [
    'window.SHIXI_APP_VERSION', 'checkAppUpdates', 'ackHotfixIfSupported', 'ackHotfix',
    'getUpdateStatus', 'installHotfix', 'reloadHotfix', 'clearHotfix', 'ackHotfix',
    'updateBanner', 'appVersionBtn', 'fetchUpdateManifest', 'downloadHotfixHtml', 'compareVersions',
    'getDismissedInstallerVersion', 'setDismissedInstallerVersion', 'renderUpdateBanner',
    'renderUpdateDialogHtml', 'open-update-dialog', 'update-check', 'update-reload',
    'update-banner-dismiss', 'update-ignore-installer', 'update-rollback',
    '2200', '{ silent: true }', '新补丁已就绪', '立即刷新生效', '稍后', '发现新安装包',
    '前往下载', '忽略', '立即检查更新', '回退到安装包内置版本（清除热更）',
  ]) {
    assert.ok(appSource.includes(marker), 'src/app.js 缺少热更新标记：' + marker);
    assert.ok(bundle.includes(marker), 'index.html 未内联热更新标记（请重建前端）：' + marker);
  }
  assert.match(appSource, /const APP_VERSION = \(typeof window\.SHIXI_APP_VERSION === 'string'/, 'app.js 应安全读取构建注入的版本');
  assert.match(appSource, /async function checkAppUpdates\(\{ silent = false \} = \{\}\)/, 'app.js 应实现 checkAppUpdates({ silent = false })');
  assert.match(appSource, /window\.ShixiPlatform\?\.ackHotfix\?\.\(\)|typeof api\.ackHotfix === 'function'/, 'app.js 应安全调用 ShixiPlatform.ackHotfix');
  assert.ok(appSource.includes("ackHotfixIfSupported();"), 'init() 应立刻静默调用 ackHotfixIfSupported()');
  assert.ok(appSource.includes('checkAppUpdates({ silent: true }).catch(() => {});'), 'init() 应静默执行 checkAppUpdates({ silent: true })');
  assert.ok(appSource.includes('}, 2200);'), 'init() 应延迟 2.2 秒检查更新');
  assert.ok(appSource.includes("loadPlatformUpdateStatus().catch(() => {});"), 'init() 应刷新当前运行前端版本');

  // 样式：更新横幅、版本入口与版本管理弹窗。
  for (const cls of ['.update-banner', '.update-banner-inner', '.update-banner-actions', '.version-chip', '.update-card', '.update-version-grid', '.update-actions', '.update-rollback-btn']) {
    assert.ok(styles.includes(cls), 'src/styles.css 缺少热更新样式：' + cls);
    assert.ok(bundle.includes(cls), 'index.html 缺少热更新样式（请重建前端）：' + cls);
  }

  // 文案：新增 UI-UPD-* 与 UPD-*（重复 ID 会被 readCopySource 拒绝）。
  for (const id of [
    'UI-UPD-TITLE', 'UI-UPD-CHECK', 'UI-UPD-RELOAD', 'UI-UPD-LATER', 'UI-UPD-DOWNLOAD',
    'UI-UPD-IGNORE', 'UI-UPD-ROLLBACK', 'UI-UPD-BANNER-HOTFIX', 'UI-UPD-BANNER-INSTALLER',
    'UI-UPD-BUTTON-TITLE', 'UPD-01', 'UPD-02', 'UPD-03', 'UPD-04',
  ]) {
    assert.ok(mergedCopy[id] && mergedCopy[id][0], '应有版本与热更新文案：' + id);
    assert.ok(bundle.includes(mergedCopy[id][0]), 'index.html 应内联版本与热更新文案：' + id);
  }

  const usages = [...appSource.matchAll(/localStorage\.(?:getItem|setItem)\(([^)]*)\)/g)].map(match => match[0]);
  assert.equal(usages.length, 2, '前端热更新不得在 src/app.js 新增 localStorage 调用，忽略记录应封装在 cloud-client.js');
  for (const usage of usages) assert.match(usage, /SERVER_ACTIVE_KEY/);
});

test('第一批 UI/UX 优化：侧边栏三组导航、顶栏保存状态与窄屏更多菜单标记齐全', () => {
  const shellSource = read('src/copy/shell.md');
  const mergedCopy = readCopySource();
  const newCopy = {
    'UI-NAV-GROUP-CHAR': '当前角色',
    'UI-NAV-GROUP-LIBRARY': '官方资料库',
    'UI-NAV-GROUP-CLOUD': '云端广场',
    'UI-TOP-MORE': '更多操作',
    'UI-TOP-SAVE-STATUS': '保存状态',
  };
  for (const [id, text] of Object.entries(newCopy)) {
    assert.match(shellSource, new RegExp('^- `' + id + '`：' + text + '$', 'm'), 'src/copy/shell.md 应包含新增文案：' + id);
    assert.equal(mergedCopy[id] && mergedCopy[id][0], text, '解析后的文案应与 shell.md 一致：' + id);
  }

  const navStart = template.indexOf('<nav class="nav"');
  const navEnd = template.indexOf('</nav>', navStart);
  assert.ok(navStart > 0 && navEnd > navStart, 'src/template.html 应包含主导航');
  const nav = template.slice(navStart, navEnd);
  assert.equal((nav.match(/class="nav-group"/g) || []).length, 3, '侧边栏导航应重排为 3 个 .nav-group');
  assert.equal((nav.match(/class="nav-group-label"/g) || []).length, 3, '每个导航分组应有 .nav-group-label');
  assert.equal((nav.match(/class="nav-item"/g) || []).length, 11, '原有 11 个角色卡分区链接应全部保留');
  for (const id of ['UI-NAV-GROUP-CHAR', 'UI-NAV-GROUP-LIBRARY', 'UI-NAV-GROUP-CLOUD']) {
    assert.ok(nav.includes('data-copy="' + id + '"'), '导航分组标题缺少文案绑定：' + id);
  }
  const navOrder = ['overview', 'profile', 'attributes', 'skills', 'traits', 'inventory', 'relations', 'library', 'items', 'workshop', 'roster'];
  let lastIndex = -1;
  for (const route of navOrder) {
    const index = nav.indexOf('data-route-link="' + route + '"');
    assert.ok(index > lastIndex, '导航项顺序应符合三组重排：' + route);
    lastIndex = index;
  }
  for (const badge of ['navSkills', 'navLibrary', 'navItems']) {
    assert.ok(nav.includes('data-live="' + badge + '"'), '导航徽标应保留：' + badge);
  }

  assert.ok(template.includes('id="topSaveStatus"'), 'src/template.html 应包含顶栏保存状态按钮 #topSaveStatus');
  assert.ok(template.includes('class="top-save-status"'), '保存状态按钮应使用 .top-save-status');
  assert.ok(template.includes('data-copy-aria="UI-TOP-SAVE-STATUS"'), '保存状态按钮应绑定文案 aria');
  assert.ok(template.includes('id="topSaveLabel"'), 'src/template.html 应包含保存状态文案节点 #topSaveLabel');
  assert.ok(template.includes('id="topMoreMenu"'), 'src/template.html 应包含窄屏更多菜单 #topMoreMenu');
  assert.equal((template.match(/class="icon-btn topbar-desktop-tool"/g) || []).length, 3, '原有导入/导出/打印按钮应加 topbar-desktop-tool');
  assert.ok(template.includes('data-copy-aria="UI-TOP-MORE"'), '更多菜单触发器应绑定 UI-TOP-MORE');
  assert.ok(template.includes('id="i-more"'), '模板应内置三点省略 SVG 图标');
  for (const action of ['top-menu-import', 'top-menu-export', 'top-menu-print']) {
    assert.ok(template.includes('data-action="' + action + '"'), '更多菜单缺少动作按钮：' + action);
  }
  for (const label of ['导入角色备份 JSON / XLSX', '导出当前角色备份', '打印当前页面']) {
    assert.ok(template.includes(label), '更多菜单应显示完整中文文案：' + label);
  }
});

test('第一批 UI/UX 优化：弹窗清态防误触、路由保态与快捷搜索覆盖，且 localStorage 用法不变', () => {
  assert.match(appSource, /function cleanupDialogState\(dialog\) \{/, 'src/app.js 应新增 cleanupDialogState');
  const cleanupStart = appSource.indexOf('function cleanupDialogState(dialog)');
  const cleanupEnd = appSource.indexOf('function bindEvents()', cleanupStart);
  assert.ok(cleanupStart > 0 && cleanupEnd > cleanupStart, '应能定位 cleanupDialogState');
  const cleanupSource = appSource.slice(cleanupStart, cleanupEnd);
  for (const marker of [
    "dialog.id === 'attrDialog'", 'ui.attrEditor = null',
    "dialog.id === 'statDialog'", 'ui.statEditor = null',
    "dialog.id === 'ledgerDialog'", 'ui.ledgerEditor = null',
    "dialog.id === 'skillDialog'", 'ui.skillParse = null',
    "dialog.id === 'markerDialog'", 'ui.markerDialog = null',
    "dialog.id === 'itemDialog'", 'ui.itemEditor = null',
    "dialog.id === 'imageDialog'", 'ui.imageDialog = null', 'image-modal-wide',
    "dialog.id === 'cloudDialog'", 'ui.cloud.dialog = null',
    "dialog.id === 'rosterDialog'", 'ui.roster.viewer = null',
    'hideFloatingHelp()',
  ]) {
    assert.ok(cleanupSource.includes(marker), 'cleanupDialogState 缺少清态映射：' + marker);
  }
  assert.ok(appSource.includes("$$('dialog.modal').forEach(dialog => {"), '应为所有 dialog.modal 逐个绑定 close 监听');
  assert.ok(appSource.includes("dialog.addEventListener('close', () => cleanupDialogState(dialog));"), 'close 事件应统一走 cleanupDialogState');

  for (const marker of [
    "dialog.id === 'itemDialog' && ui.itemEditor",
    "dialog.id === 'skillDialog' && ui.skillParse",
    "dialog.id === 'markerDialog' && ui.markerDialog",
    "toast('编辑窗口请点「取消」或「保存 / 完成」关闭，避免误触丢失内容', 'info', 2400)",
    "dialog.close('dismiss')",
  ]) {
    assert.ok(appSource.includes(marker), '编辑弹窗防误触缺少标记：' + marker);
  }

  assert.ok(appSource.includes("main.querySelectorAll('details[open]')"), 'renderRoute 应快照已展开的 details[open]');
  for (const marker of [
    'data-persist-open',
    'summaryText.trim().slice(0, 80)',
    "'.skill-list-panel', '.library-list-panel', '.item-library-list', '[data-persist-scroll]'",
    'scrollTop: container.scrollTop',
    'container.scrollTop = saved.scrollTop',
    'details.open = true',
  ]) {
    assert.ok(appSource.includes(marker), 'renderRoute 保态缺少：' + marker);
  }

  const shortcutStart = appSource.indexOf("(event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k'");
  const shortcutEnd = appSource.indexOf("if (event.key === 'Escape')", shortcutStart);
  assert.ok(shortcutStart > 0 && shortcutEnd > shortcutStart, '应能定位 Ctrl/Cmd + K 处理');
  const shortcutSource = appSource.slice(shortcutStart, shortcutEnd);
  for (const marker of [
    "activeRoute === 'workshop'",
    "activeRoute === 'roster'",
    "ui.roster.tab === 'parties'",
    "'#workshopSearch'", "'#rosterSearch'", "'#partySearch'",
  ]) {
    assert.ok(shortcutSource.includes(marker), 'Ctrl/Cmd + K 快捷搜索缺少覆盖：' + marker);
  }

  for (const marker of [
    'topSaveStatus', 'topSaveLabel',
    "topStatus.classList.toggle('is-saving'", "topStatus.classList.toggle('is-error'", "topStatus.classList.toggle('is-saved'",
    "lastSaveError || uiCopy('XC-13')",
    "action === 'top-menu-import'", "$('#importBtn')?.click()",
    "action === 'top-menu-export'", "$('#exportBtn')?.click()",
    "$('#printBtn')?.click()",
    "target.closest('#topMoreMenu')",
  ]) {
    assert.ok(appSource.includes(marker), '顶栏保存状态/更多菜单交互缺少：' + marker);
  }

  const usages = [...appSource.matchAll(/localStorage\.(?:getItem|setItem)\(([^)]*)\)/g)].map(match => match[0]);
  assert.equal(usages.length, 2, '本轮 UI/UX 优化不得改变 localStorage 调用数量');
  for (const usage of usages) assert.match(usage, /SERVER_ACTIVE_KEY/);
});

test('第一批 UI/UX 优化：分组导航、保存状态、动态视口、安全区与窄屏弹窗样式齐全', () => {
  for (const marker of [
    '.nav-group', '.nav-group-label', '.top-save-status', '.top-more-menu', '.topbar-desktop-tool',
    '100dvh', '88dvh', 'safe-area-inset-bottom', 'max-width: 680px',
    '.is-saving', '.is-error', '.is-saved',
    'calc(100dvh - 20px)', 'calc(100vw - 16px)',
  ]) {
    assert.ok(styles.includes(marker), 'src/styles.css 缺少样式/回退标记：' + marker);
  }
  assert.match(styles, /\.sidebar-foot[^{]*\{[^}]*padding-bottom:\s*calc\([^)]*env\(safe-area-inset-bottom/, '.sidebar-foot 应补安全区留白');
  assert.match(styles, /\.main\s*\{[^}]*padding-bottom:\s*calc\([^)]*env\(safe-area-inset-bottom/, '.main 应补安全区留白');
  assert.match(styles, /\.modal-foot\s*\{[^}]*padding-bottom:\s*calc\([^)]*env\(safe-area-inset-bottom/, '.modal-foot 应补安全区留白');
  assert.match(styles, /\.toast-region\s*\{[^}]*bottom:\s*calc\([^)]*env\(safe-area-inset-bottom/, '.toast-region 应补安全区留白');
  assert.match(styles, /\.sidebar\s*\{[^}]*overflow-y:\s*auto/, '侧栏应可纵向滚动');
  assert.match(styles, /\.topbar \.icon-btn\s*\{\s*width:\s*38px;\s*height:\s*38px;\s*\}/, '≤680px 顶栏图标按钮至少 36×36px');
  assert.match(styles, /dialog\.modal\s*\{[^}]*min\(88dvh, 820px\)/, 'dialog.modal 应补 88dvh 回退');
  assert.match(styles, /\.modal-card\s*\{[^}]*max-height:\s*88vh;\s*max-height:\s*88dvh;/, '.modal-card 应补 88dvh 回退');
});

test('第二批 UI/UX 优化：手机底栏、物品更多菜单、概览快调与技能展开标记齐全，且 localStorage 用法不变', () => {
  const shellSource = read('src/copy/shell.md');
  const newCopy = {
    'UI-BNAV-OVERVIEW': '概览',
    'UI-BNAV-ATTRIBUTES': '属性',
    'UI-BNAV-SKILLS': '技能',
    'UI-BNAV-INVENTORY': '行囊',
    'UI-BNAV-MORE': '更多',
  };
  for (const [id, text] of Object.entries(newCopy)) {
    assert.match(shellSource, new RegExp('^- `' + id + '`：' + text + '$', 'm'), 'src/copy/shell.md 应包含新增底栏文案：' + id);
  }

  const bottomNavStart = template.indexOf('<nav class="mobile-bottom-nav" id="mobileBottomNav"');
  const bottomNavEnd = template.indexOf('</nav>', bottomNavStart);
  assert.ok(bottomNavStart > 0 && bottomNavEnd > bottomNavStart, 'src/template.html 应包含手机底部快捷导航 #mobileBottomNav');
  const bottomNav = template.slice(bottomNavStart, bottomNavEnd);
  assert.ok(bottomNav.includes('aria-label="快捷导航"'), '底栏应带快捷导航无障碍标签');
  assert.equal((bottomNav.match(/class="mobile-bnav-item"/g) || []).length, 5, '底栏应包含 4 个路由链接与 1 个更多按钮');
  for (const route of ['overview', 'attributes', 'skills', 'inventory']) {
    assert.ok(bottomNav.includes('href="#' + route + '" class="mobile-bnav-item" data-route-link="' + route + '"'), '底栏缺少快捷路由链接：' + route);
    assert.ok(bottomNav.includes('data-copy="UI-BNAV-' + route.toUpperCase() + '"'), '底栏链接缺少短文案绑定：' + route);
  }
  assert.ok(bottomNav.includes('id="mobileBottomMore"'), '底栏应包含更多按钮 #mobileBottomMore');
  assert.ok(bottomNav.includes('data-action="open-mobile-nav"'), '更多按钮应使用 open-mobile-nav 动作');
  assert.ok(bottomNav.includes('aria-label="展开全部导航"'), '更多按钮应带展开全部导航标签');
  assert.ok(bottomNav.includes('data-copy="UI-BNAV-MORE"'), '更多按钮应绑定短文案 UI-BNAV-MORE');

  for (const marker of [
    'open-mobile-nav', 'item-more-menu', 'item-desktop-action',
    'stat-quick-steps', 'data-overview-vital-step',
    '<details class="glance-skill-card', 'data-kind="extraHp"', 'data-kind="extraSp"',
    'data-key="armor"', 'data-key="hit"',
  ]) {
    assert.ok(appSource.includes(marker), 'src/app.js 缺少第二批优化标记：' + marker);
  }

  for (const marker of ['.mobile-bottom-nav', '.item-more-menu', '.stat-quick-steps', '.glance-skill-card']) {
    assert.ok(styles.includes(marker), 'src/styles.css 缺少第二批优化样式：' + marker);
  }

  const usages = [...appSource.matchAll(/localStorage\.(?:getItem|setItem)\(([^)]*)\)/g)].map(match => match[0]);
  assert.equal(usages.length, 2, '第二批 UI/UX 优化不得改变 localStorage 调用数量');
  for (const usage of usages) assert.match(usage, /SERVER_ACTIVE_KEY/, 'localStorage 仍只用于记住上次选中的角色 ID');
});

test('属性成长知识系统：故乡初始知识可点击加入与职业学识升级增长', () => {
  for (const marker of [
    'parseOriginKnowledgeGuide',
    'parseKnowledgeLevelNum',
    'formatKnowledgeLevel',
    'findKnowledgeEntry',
    'upsertKnowledgeWithMode',
    'addKnowledgeProficiency',
    'CLASS_KNOWLEDGE_GROWTH_RULES',
    'readKnowledgeGrowth',
    'writeKnowledgeGrowth',
    'reconcileKnowledgeGrowth',
    'pendingKnowledgeGrowth',
    'isOriginKnowledgePickerActive',
    'renderKnowledgeGrowthReminder',
    '__knowledgeGrowth',
    'apply-origin-default-knowledge',
    'pick-origin-knowledge',
    'add-origin-custom-knowledge',
    'set-origin-knowledge-mode',
    'dismiss-origin-knowledge-picker',
    'reopen-origin-knowledge-picker',
    'choose-knowledge-growth',
    'skip-knowledge-growth',
  ]) {
    assert.ok(appSource.includes(marker), 'src/app.js 缺少知识系统标记：' + marker);
  }
  assert.equal(appSource.includes('pick-class-knowledge'), false, '右侧职业学识参考栏不应常驻白嫖点击按钮，应仅在升级待选时点选');
  for (const marker of [
    '.knowledge-pick-grid',
    '.knowledge-pick-chip',
    '.knowledge-pick-chip.is-owned',
    '.knowledge-mode-bar',
    '.knowledge-custom-add',
    '.knowledge-growth-reminder',
    '.kg-step-pills',
    '.kg-choice-grid',
  ]) {
    assert.ok(styles.includes(marker), 'src/styles.css 缺少知识系统样式：' + marker);
  }
  const usages = [...appSource.matchAll(/localStorage\.(?:getItem|setItem)\(([^)]*)\)/g)].map(match => match[0]);
  assert.equal(usages.length, 2, '知识系统不得改变 localStorage 用法与调用次数');
  for (const usage of usages) assert.match(usage, /SERVER_ACTIVE_KEY/, 'localStorage 仍只用于记住上次选中的角色 ID');
});

test('第三批 UI/UX 优化：语义变量、云端离线提示与骨架样式齐全', () => {
  for (const marker of [
    '--ok:', '--ok-soft:', '--ok-border:', '--warn:', '--warn-soft:', '--warn-border:',
    '--danger:', '--danger-deep:', '--danger-soft:', '--danger-border:',
    '--info:', '--info-soft:', '--info-border:', '--radius-xs:', '--radius-pill:',
    '--skeleton-base:', '--skeleton-shine:',
    '.cloud-offline-banner', '.cloud-state-panel', '.cloud-state-hint',
    '.cloud-state-panel.is-offline', '.cloud-state-panel.is-error', '.cloud-state-panel.is-empty',
    '.cloud-skeleton-grid', '.cloud-skeleton-card', '.cloud-skeleton-head',
    '.cloud-skeleton-avatar', '.cloud-skeleton-line', '.cloud-skeleton-line.w-sm',
    '.cloud-skeleton-line.w-md', '.cloud-skeleton-line.w-lg',
    '.cloud-skeleton-grid.is-detail', '.cloud-skeleton-grid.is-catalog',
    '@keyframes cloudShimmer', 'prefers-reduced-motion',
  ]) {
    assert.ok(styles.includes(marker), 'src/styles.css 缺少第三批 UI/UX 样式标记：' + marker);
  }
  for (const pattern of [
    /\.cloud-error\s*\{[^}]*var\(--danger\)/,
    /\.cloud-note\s*\{[^}]*var\(--info-soft\)/,
    /\.cloud-empty\s*\{[^}]*var\(--warn-soft\)/,
    /\.toast\.error\s*\{[^}]*var\(--danger-deep\)/,
    /\.update-banner\s*\{[^}]*var\(--warn-soft\)/,
    /\.readonly-notice\s*\{[^}]*var\(--info-soft\)/,
    /\.kg-ref-status\.is-pending\s*\{[^}]*var\(--warn\)/,
    /\.cloud-offline-banner\s*\{[^}]*var\(--warn-soft\)/,
    /\.cloud-skeleton-avatar[^{]*\{[^}]*animation:\s*cloudShimmer/,
    /@media \(prefers-reduced-motion: reduce\)\s*\{\s*\.cloud-skeleton-avatar/,
  ]) {
    assert.match(styles, pattern, 'src/styles.css 语义色/动画规则未按要求收敛：' + pattern);
  }
});

test('第三批 UI/UX 优化：网络感知、云端骨架与离线降级统一接入，且 localStorage 用法不变', () => {
  const sliceBetween = (startMarker, endMarker) => {
    const start = appSource.indexOf(startMarker);
    const end = appSource.indexOf(endMarker, start + startMarker.length);
    assert.ok(start > 0 && end > start, '应能定位源码区间：' + startMarker);
    return appSource.slice(start, end);
  };
  const checkSlice = (label, source, markers) => {
    for (const marker of markers) assert.ok(source.includes(marker), label + ' 缺少接入标记：' + marker);
  };

  for (const marker of [
    "networkOnline: typeof navigator === 'undefined' ? true : navigator.onLine !== false",
    'function isOfflineNow()',
    'function isNetworkLikeError(message)',
    "function renderCloudOfflineBanner(retryAction, retryLabel = '重新连接')",
    "function renderCloudSkeleton(variant = 'cards', count = 6)",
    "function renderCloudStatePanel({ variant = 'error', iconName = 'info', title, message, retryAction = '', retryLabel = '重试', extraHtml = '', offlineHint = false })",
    'aria-busy="true" aria-label="正在加载云端内容"',
    '当前处于离线状态，本地角色卡与已缓存官方库仍可离线正常使用；恢复联网后点击刷新即可同步云端。',
    '离线或弱网下，你的本地角色卡与离线官方库仍可照常使用；网络恢复后点击下方按钮即可重试。',
  ]) {
    assert.ok(appSource.includes(marker), 'src/app.js 缺少云端加载/离线辅助标记：' + marker);
  }
  assert.match(appSource, /const friendlyOffline = variant === 'error' && \(isOfflineNow\(\) \|\| isNetworkLikeError\(message\) \|\| offlineHint\);/);
  const helperSource = sliceBetween('function isOfflineNow()', 'function toast(');
  for (const token of ['无法连接', '网络', '超时', '离线', 'Failed to fetch', 'NetworkError', 'ECONN', '502', '503', '504']) {
    assert.ok(helperSource.includes(token), 'isNetworkLikeError 应识别弱网/断网提示：' + token);
  }

  checkSlice('创意工坊', sliceBetween('function renderWorkshop()', 'function renderWorkshopCard('), [
    "renderCloudOfflineBanner('workshop-reload', '重新连接')",
    "renderCloudSkeleton('cards', 6)",
    'renderCloudStatePanel({',
    "retryAction: 'workshop-reload'",
    'UI-WS-ERROR',
    'UI-WS-RELOAD',
  ]);
  checkSlice('角色一览', sliceBetween('function renderRosterSharesPane()', 'function renderPartyCard('), [
    "renderCloudOfflineBanner('roster-reload', '重新连接')",
    "renderCloudSkeleton('cards', 6)",
    'renderCloudStatePanel({',
    "retryAction: 'roster-reload'",
    'UI-ROSTER-ERROR',
    'UI-ROSTER-RELOAD',
  ]);
  checkSlice('小队列表', sliceBetween('function renderPartyListPane()', 'function renderPartyDetailPane('), [
    "renderCloudOfflineBanner('party-reload', '重新连接')",
    "renderCloudSkeleton('cards', 4)",
    'renderCloudStatePanel({',
    "retryAction: 'party-reload'",
    'UI-PARTY-ERROR',
    'UI-PARTY-RELOAD',
  ]);
  checkSlice('小队详情', sliceBetween('function renderPartyDetailPane()', 'function renderRoster()'), [
    "renderCloudSkeleton('detail')",
    'renderCloudStatePanel({',
    "retryAction: 'party-detail-refresh'",
    'UI-PARTY-ERROR',
    'UI-PARTY-REFRESH',
  ]);
  checkSlice('只读角色卡弹窗', sliceBetween('function renderCloudShareViewerHtml(viewer)', 'function bindEvents()'), [
    "renderCloudSkeleton('detail')",
    'renderCloudStatePanel({',
    'data-action="roster-open-share" data-code="${esc(viewer.code || \'\')}"',
    '重试读取',
    'data-action="close-dialog"',
    'offlineHint: true',
  ]);
  checkSlice('官方技能库', sliceBetween('function renderOfficialLibrary()', 'async function adoptOfficialSkill('), [
    "renderCloudOfflineBanner('reload-library', '重新连接')",
    "renderCloudSkeleton('catalog')",
    'renderCloudStatePanel({',
    "retryAction: 'reload-library'",
    'UI-CAT-ERROR-SKILL',
    'UI-CAT-RELOAD-SKILL',
  ]);
  checkSlice('官方物品库', sliceBetween('function renderOfficialItems()', 'async function adoptOfficialItem('), [
    "renderCloudOfflineBanner('reload-items', '重新连接')",
    "renderCloudSkeleton('catalog')",
    'renderCloudStatePanel({',
    "retryAction: 'reload-items'",
    'UI-CAT-ERROR-ITEM',
    'UI-CAT-RELOAD-ITEM',
  ]);

  const bindSource = sliceBetween('function bindEvents()', 'async function init()');
  for (const marker of [
    "window.addEventListener('offline'",
    "window.addEventListener('online'",
    'ui.networkOnline = false;',
    'ui.networkOnline = true;',
    "['workshop', 'roster', 'library', 'items']",
    'renderRoute({ keepScroll: true })',
    '网络已恢复，正在重新连接云端…',
    'loadWorkshop()',
    'loadShares()',
    'loadParties()',
  ]) {
    assert.ok(bindSource.includes(marker), 'bindEvents 缺少网络状态接入：' + marker);
  }
  assert.match(bindSource, /window\.addEventListener\('offline',[\s\S]*?ui\.networkOnline = false;[\s\S]*?renderRoute\(\{ keepScroll: true \}\);/);
  assert.match(bindSource, /window\.addEventListener\('online',[\s\S]*?ui\.networkOnline = true;[\s\S]*?网络已恢复，正在重新连接云端…[\s\S]*?loadWorkshop\(\);[\s\S]*?loadShares\(\);[\s\S]*?loadParties\(\);/);

  const usages = [...appSource.matchAll(/localStorage\.(?:getItem|setItem)\(([^)]*)\)/g)].map(match => match[0]);
  assert.equal(usages.length, 2, '第三批 UI/UX 优化不得改变 localStorage 用法与调用次数');
  for (const usage of usages) assert.match(usage, /SERVER_ACTIVE_KEY/, 'localStorage 仍只用于记住上次选中的角色 ID');
});

test('行囊同步标志物、法术基盘与普通物品：默认可折叠收起并在重绘时保留展开态', () => {
  assert.ok(appSource.includes('<details class="core-gear-card magic-base-gear" data-persist-open="core-gear:magic-base">'), '行囊中同步的法术基盘应可折叠且带状态保持');
  assert.ok(appSource.includes('<details class="core-gear-card magic-marker-gear'), '行囊中同步的标志物卡应使用可折叠 details 面板');
  assert.ok(appSource.includes('data-persist-open="core-gear:marker:'), '行囊中同步的标志物卡应支持重绘保持展开态');
  assert.equal(appSource.includes('<article class="core-gear-card magic-marker-gear'), false, '行囊标志物卡不应再使用不可折叠的 article');
  assert.ok(appSource.includes('data-action="toggle-inventory-item"'), '行囊普通物品卡应支持点击展开/收起详情');
  assert.ok(appSource.includes('openInventoryItems'), '行囊普通物品展开状态应在重绘时保留');
  assert.ok(styles.includes('.item-card-toggle') && styles.includes('.item-card-preview'), 'src/styles.css 应包含普通物品折叠展开样式');
});

test('v0.5.0 技能工作台、骰子引擎与全职业联动关键符号已随源码进入构建产物', () => {
  const buildSource = read('src/build.mjs');
  assert.ok(template.includes('/*__DICE_TOOLS__*/'), 'src/template.html 应预留骰子工具注入位');
  assert.ok(template.includes('/*__LINKAGE_TOOLS__*/'), 'src/template.html 应预留联动工具注入位');
  assert.ok(buildSource.includes("read('dice-formula-tools.js')"), 'src/build.mjs 应读取 dice-formula-tools.js');
  assert.ok(buildSource.includes('/*__DICE_TOOLS__*/'), 'src/build.mjs 应替换骰子工具注入位');
  assert.ok(buildSource.includes("read('linkage-tools.js')"), 'src/build.mjs 应读取 linkage-tools.js');
  assert.ok(buildSource.includes('/*__LINKAGE_TOOLS__*/'), 'src/build.mjs 应替换联动工具注入位');

  for (const marker of [
    'SHIXI_DICE_TOOLS', 'SHIXI_LINKAGE_TOOLS', 'collectSkillLinkages',
    'toggle-skill-edit', 'copy-dice-command', 'roll-skill-dice', 'toggle-mute-linkage',
    'play-settlement-panel', 'play-linkage-panel', 'play-meta-grid',
    'linkageTargets', 'mutedLinkages',
  ]) {
    assert.ok(appSource.includes(marker), 'src/app.js 缺少 v0.5.0 技能工作台/联动关键符号：' + marker);
    assert.ok(bundle.includes(marker), 'index.html 未包含 v0.5.0 技能工作台/联动关键符号（请重建前端）：' + marker);
  }
  for (const marker of [
    'linkageSummaries', 'save-linkage-summary', 'reset-linkage-summary',
    'skillsTab', 'switch-skills-tab', 'skillSortTier', 'skill-group-sep',
  ]) {
    assert.ok(appSource.includes(marker), 'src/app.js 缺少 v0.5.0 分页/检索/联动摘要关键符号：' + marker);
  }
  for (const marker of [
    '.skills-tabs', '.skills-tab-count', '.skills-tab-warn', '.skills-core-page',
    '.skill-item-sub', '.skill-group-sep', '.linkage-summary-editor',
    '.linkage-summary-label', '.linkage-summary-input', '.linkage-summary-text.is-custom',
  ]) {
    assert.ok(styles.includes(marker), 'src/styles.css 缺少 v0.5.0 分页/检索/联动摘要样式：' + marker);
  }
});

test('v0.5.0 技能字段：meta 统一收在顶部一组，描述/效果/备注按顺序渲染', () => {
  const officialStart = appSource.indexOf('function renderOfficialSkillFields(item, def, terms)');
  const officialEnd = appSource.indexOf('function officialSearchHaystack(item)', officialStart);
  assert.ok(officialStart >= 0 && officialEnd > officialStart, 'src/app.js 应保留 renderOfficialSkillFields');
  const officialBody = appSource.slice(officialStart, officialEnd);
  assert.equal(officialBody.includes('flushMeta'), false, 'renderOfficialSkillFields 不应再边遍历边 flushMeta');
  assert.equal((officialBody.match(/item-spec-grid skill-spec-grid/g) || []).length, 1, '官方技能 meta 应只生成顶部唯一一组 skill-spec-grid');
  const officialMetaAt = officialBody.indexOf("if (field.role === 'meta')");
  const officialDescAt = officialBody.indexOf("if (field.role === 'description')");
  const officialMetaGridAt = officialBody.indexOf('<dl class="item-spec-grid skill-spec-grid">');
  const officialReturnAt = officialBody.indexOf('${metaHtml + body.join(\'\')');
  assert.ok(officialMetaAt >= 0 && officialDescAt > officialMetaAt, 'renderOfficialSkillFields 应先收集 meta 再处理描述等正文');
  assert.ok(officialMetaGridAt >= 0 && officialReturnAt > officialMetaGridAt, 'renderOfficialSkillFields 应把顶部唯一 meta 组拼在正文之前');
  for (const branch of ['skill-desc-section', 'skill-note-section', 'item-effect-section skill-effect-section']) {
    assert.ok(officialBody.includes('body.push(`<section class="item-copy-section ' + branch), 'renderOfficialSkillFields 的描述/效果/备注应按字段顺序进入正文：' + branch);
  }

  const structuredStart = appSource.indexOf('function renderStructuredSkillFields(skill, index, def, options = {})');
  const structuredEnd = appSource.indexOf('function resetSkillDetailViewState()', structuredStart);
  assert.ok(structuredStart >= 0 && structuredEnd > structuredStart, 'src/app.js 应保留 renderStructuredSkillFields');
  const structuredBody = appSource.slice(structuredStart, structuredEnd);
  assert.equal(structuredBody.includes('flushMeta'), false, 'renderStructuredSkillFields 不应再边遍历边 flushMeta');
  assert.equal((structuredBody.match(/class="skill-meta-grid"/g) || []).length, 1, '结构化技能字段应只生成顶部唯一一组 skill-meta-grid');
  const structuredTagsAt = structuredBody.indexOf('parts.push(...tags)');
  const structuredMetaAt = structuredBody.indexOf('if (meta.length) parts.push(`<div class="skill-meta-grid">');
  const structuredBodyAt = structuredBody.indexOf('parts.push(...body)');
  assert.ok(structuredTagsAt >= 0 && structuredMetaAt > structuredTagsAt && structuredBodyAt > structuredMetaAt, 'renderStructuredSkillFields 应按 tags → meta/badge → description/effect/notes 的顺序输出');
  assert.ok(structuredBody.includes('tags.push(') && structuredBody.includes('meta.push('), '结构化技能字段应分别收集 tags 与 meta/badge');
  assert.ok(structuredBody.indexOf('body.push(`<div class="field skill-structured-field skill-field-${field.role}">') > structuredBody.indexOf('const hint = skillFieldHint(field.role);'), '结构化技能字段的描述/效果/备注文本域应进入 body 依次渲染');
});
